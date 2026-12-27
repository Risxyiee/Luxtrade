/**
 * ============================================================
 * GET/POST /api/cron/pine-lab — SIKLUS JAM-AN PINE LAB
 * ============================================================
 * Spek item 6 (scheduler):
 *   - Candle H1 ditarik SEKALI per simbol per siklus (dedupe simbol),
 *     siklus penuh jalan TIAP tick cron 5-menit (bukan sekali per jam)
 *     — supaya entry yang baru terlihat (cache candle 5 menit) langsung
 *     dipush tanpa nunggu jam berikutnya dan tanpa bergantung ke
 *     watcher VPS. Bar yang masih terbentuk dibuang dulu (closedBars)
 *     supaya sinyal tidak repaint; dedupe DB membuat tiap event
 *     dipush maksimal sekali walau siklus jalan 12x/jam.
 *   - Ringkasan Discord admin TIDAK dikirim tiap siklus (biar tidak
 *     spam 12x/jam): hanya saat ada sinyal baru / masalah, plus
 *     1 heartbeat per jam (menit 0-4).
 *   - Jalankan SEMUA script aktif dari SEMUA user (7 Des 2026 —
 *     flag pine_lab manual TIDAK dipakai lagi; semua user login
 *     boleh pakai, Free dibatasi 1 script + 5 sinyal/minggu).
 *   - Tiap script dieksekusi dalam sandbox Lux Engine (deadline 2 dtk,
 *     cap bar/event) + try/catch per script — SATU script gagal TIDAK
 *     menghentikan yang lain.
 *   - Hanya event BARU yang dipush (dedupe DB pine_events_sent,
 *     unique index user+script+event_id) — ke subscription milik
 *     PEMILIK script (pushToUser per user_id).
 *   - Durasi run per script dicatat (pine_runs + last_run_* di script).
 *   - Log run > 7 hari dibuang.
 *   - NOTIF ADMIN: tiap siklus yang benar-benar menjalankan script
 *     kirim ringkasan COMPACT ke Discord admin (sendAdminNotification) —
 *     bukti hidup "Pine Lab beneran jalan" + jumlah sinyal + daftar
 *     script gagal. Matikan via env PINE_LAB_ADMIN_NOTIFY=0.
 *   - BYPASS AKUN ADMIN: cron tidak lagi tergantung seed manual
 *     user_flags — email di ADMIN_EMAILS di-resolve ke user ID via
 *     Supabase auth admin (listUsers) dan ikut dijalankan. Pola sama
 *     dengan gerbang halaman (access.ts) — FIX cron skip senyap.
 *
 * Auth: Bearer/x-cron-secret (pola price-alerts).
 * ============================================================
 */

import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { getSupabaseAdmin } from '@/lib/supabase-admin-alt'
import { pushToUser } from '@/lib/push-notify'
import { sendAdminNotification } from '@/lib/admin-notify'
import { ADMIN_EMAILS } from '@/lib/admin-auth'
import { PINE_LAB_CONFIG } from '@/lib/pine-lab/config'
import { canPushSignal, countSignalsThisWeek } from '@/lib/pine-lab/limits'
import type { PineLabTier } from '@/lib/pine-lab/limits'
import { isUserPro } from '@/lib/pro-check'
import { closedBars, fetchCandles, makeEventId } from '@/lib/pine-lab/runner'
import { runLuxScript } from '@/engine/lux'
import type { LuxCandle } from '@/engine/lux'

/** Jam WIB "HH.MM" untuk stempel waktu ringkasan admin. */
function wibStamp(): string {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Jakarta',
    }).format(new Date())
  } catch {
    return new Date().toISOString().slice(11, 16)
  }
}

/**
 * Notifikasi admin via Discord — SELALU non-kritis (gagal dikirim =
 * console.warn saja, siklus cron tidak boleh kena). Bisa dimatikan
 * dengan env PINE_LAB_ADMIN_NOTIFY=0 (default ON).
 */
async function notifyAdmin(body: string): Promise<void> {
  const toggle = String(process.env.PINE_LAB_ADMIN_NOTIFY ?? '1').trim().toLowerCase()
  if (toggle === '0' || toggle === 'off' || toggle === 'false') return
  try {
    await sendAdminNotification(body)
  } catch (e) {
    console.warn('[cron/pine-lab] notif admin gagal (non-kritis):', e)
  }
}

/**
 * Resolve email admin (ADMIN_EMAILS) → user ID Supabase via auth admin
 * API. Dipakai untuk tier PRO akun admin di cron (cron tidak punya
 * session login, jadi cek email di getPineLabTier tidak bisa dipakai
 * langsung — email harus dipetakan ke user ID dulu). Gagal resolve = []
 * (non-kritis; akun admin yang gagal resolve jatuh ke isUserPro).
 */
async function resolveAdminUserIds(
  admin: SupabaseClient
): Promise<string[]> {
  if (!ADMIN_EMAILS.length) return []
  const wanted = new Set(ADMIN_EMAILS.map((e) => e.toLowerCase().trim()))
  const ids: string[] = []
  try {
    // userbase kecil — 1 halaman 1000 cukup; loop tahan sampai 3 halaman
    for (let page = 1; page <= 3; page++) {
      const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 })
      if (error) {
        console.warn('[cron/pine-lab] resolveAdminUserIds gagal:', error.message)
        return ids
      }
      for (const u of data?.users ?? []) {
        const email = (u.email ?? '').toLowerCase().trim()
        if (email && wanted.has(email)) ids.push(String(u.id))
      }
      if ((data?.users?.length ?? 0) < 1000) break
    }
  } catch (e) {
    console.warn('[cron/pine-lab] resolveAdminUserIds error (non-kritis):', e)
  }
  return ids
}

export const dynamic = 'force-dynamic'
export const maxDuration = 120

async function isAuthorized(request: NextRequest): Promise<boolean> {
  const provided = String(
    request.headers.get('authorization')?.replace('Bearer ', '') ||
      request.headers.get('x-cron-secret') ||
      ''
  ).trim()
  const validSecrets = [
    String(process.env.PINE_ALERT_CRON_SECRET || '').trim(),
    String(process.env.CRON_SECRET || '').trim(),
  ].filter(Boolean)
  if (!validSecrets.length) return process.env.NODE_ENV === 'development'
  if (provided && validSecrets.includes(provided)) return true
  return process.env.NODE_ENV === 'development'
}

export async function POST(request: NextRequest) {
  if (!(await isAuthorized(request))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  return runCycle()
}

export async function GET(request: NextRequest) {
  if (!(await isAuthorized(request))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  return runCycle()
}

async function runCycle(): Promise<NextResponse> {
  const admin = getSupabaseAdmin()
  if (!admin) {
    return NextResponse.json({ error: 'Server configuration error' }, { status: 500 })
  }

  // ── 0) Cadensi: siklus penuh jalan TIAP tick cron 5-menit (30 Nov
  // 2026 — dulu hanya menit 0-4/jam, sehingga entry bar 20:00 yang
  // baru terlihat setelah cache candle refresh (~21:05) harus nunggu
  // siklus 22:01, dan user tidak dapat notif. Menit dipakai untuk
  // heartbeat ringkasan admin di langkah 8 (1x/jam, menit 0-4).)
  // (Offset zona selalu bulat jam → menit-of-jam sama di WIB maupun UTC.)
  const minuteNow = Math.floor(Date.now() / 60_000) % 60

  const t0 = Date.now()
  const summary: Record<string, unknown> = { scripts: 0, ok: 0, failed: 0, eventsNew: 0, pushed: 0, limited: 0 }
  const failures: string[] = []

  // Kuota per user selama 1 siklus (tier + pemakaian minggu ini) —
  // di-cache supaya 1 user dgn banyak script tidak dihitung berulang.
  const userQuota = new Map<string, { tier: PineLabTier; used: number }>()

  try {
    // ── 1) Semua user login boleh pakai Pine Lab (7 Des 2026 — flag
    //    pine_lab manual TIDAK dipakai lagi). Akun admin di-resolve
    //    ke user ID untuk tier PRO (bebas cap) di langkah 6. ──
    const adminIds = new Set(await resolveAdminUserIds(admin))

    // ── 2) Semua script AKTIF (semua user) ──
    const { data: scripts, error: sErr } = await admin
      .from('pine_scripts')
      .select('id, user_id, name, symbol, source')
      .eq('active', true)
    if (sErr) {
      await notifyAdmin(`🚨 Pine Lab · ${wibStamp()} WIB — siklus GAGAL: tabel pine_scripts bermasalah: ${String(sErr.message).slice(0, 150)}`)
      return NextResponse.json({ error: `pine_scripts belum siap: ${sErr.message}` }, { status: 500 })
    }
    const mine = scripts ?? []
    summary.scripts = mine.length
    if (!mine.length) return NextResponse.json({ ...summary, skipped: 'tidak ada script aktif' })

    // ── 3) Tarik candle H1 SEKALI per simbol ──
    const candlesBySymbol = new Map<string, LuxCandle[]>()
    const symbols = [...new Set(mine.map((s) => String(s.symbol || PINE_LAB_CONFIG.DEFAULT_SYMBOL)))]
    await Promise.all(
      symbols.map(async (sym) => {
        const rows = await fetchCandles(sym, PINE_LAB_CONFIG.CRON_CANDLE_LIMIT)
        if (rows.length) candlesBySymbol.set(sym, rows)
      })
    )
    // Buang bar yang masih terbentuk (forming bar) — hanya bar TERTUTUP
    // yang boleh menghasilkan event push (anti-repaint; sama dengan
    // watcher VPS). Tanpa ini, siklus 5-menit bisa mempush sinyal dari
    // bar jam 55-59 yang masih bisa hilang sebelum close.
    const nowSec = Math.floor(Date.now() / 1000)
    for (const [sym, rows] of candlesBySymbol) {
      candlesBySymbol.set(sym, closedBars(rows, nowSec))
    }

    // ── 4) Jalankan tiap script — isolasi penuh per script ──
    for (const script of mine) {
      const sym = String(script.symbol || PINE_LAB_CONFIG.DEFAULT_SYMBOL)
      const candles = candlesBySymbol.get(sym)
      let ok = false
      let durationMs = 0
      let eventsCount = 0
      let errorCode: string | null = null
      let errorMessage: string | null = null
      let events: { time: number; title: string; message: string }[] = []

      try {
        if (!candles || !candles.length) {
          errorCode = 'NO_DATA'
          errorMessage = 'Candle tidak tersedia siklus ini'
        } else {
          const run = runLuxScript(script.source, candles, {
            deadlineMs: PINE_LAB_CONFIG.ENGINE_DEADLINE_MS_CRON,
            maxBars: PINE_LAB_CONFIG.CRON_CANDLE_LIMIT,
            maxEvents: PINE_LAB_CONFIG.MAX_EVENTS_PER_RUN,
          })
          durationMs = run.durationMs
          eventsCount = run.events.length
          ok = run.ok
          if (!run.ok) {
            errorCode = run.errorCode ?? 'RUNTIME_ERROR'
            errorMessage = run.error ?? 'Error tidak diketahui'
          } else {
            events = run.events
          }
        }
      } catch (e) {
        // Engine TIDAK seharusnya melempar — tameng terakhir agar
        // satu script gagal tidak menghentikan script lain.
        ok = false
        errorCode = 'RUNTIME_ERROR'
        errorMessage = e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200)
      }

      // ── 5) Catat run + status script ──
      await admin.from('pine_runs').insert({
        user_id: script.user_id,
        script_id: script.id,
        trigger: 'cron',
        ok,
        duration_ms: Math.round(durationMs),
        bars: candles?.length ?? 0,
        events: eventsCount,
        error_code: errorCode,
        error_message: errorMessage,
      })
      await admin
        .from('pine_scripts')
        .update({
          last_run_at: new Date().toISOString(),
          last_run_ms: Math.round(durationMs),
          last_error: ok ? null : (errorMessage ?? 'Error'),
        })
        .eq('id', script.id)
        .eq('user_id', script.user_id)

      if (ok) summary.ok = ((summary.ok as number) ?? 0) + 1
      else {
        summary.failed = ((summary.failed as number) ?? 0) + 1
        failures.push(
          `${String(script.name || script.id).slice(0, 40)} (${sym}): [${errorCode}] ${String(errorMessage ?? '').slice(0, 120)}`
        )
      }

      // ── 6) Event BARU saja → dedupe DB → push ke pemilik ──
      // Cap sinyal Free (5/minggu, rolling): tier + pemakaian dihitung
      // SEBELUM upsert — tiap event fresh menambah 1 baris dedupe,
      // jadi `used` dinaikkan per event yang diproses (push atau skip).
      // Event kena cap tetap tercatat di dedupe (tidak dipush, tidak
      // muncul lagi siklus berikut) — sama seperti script nonaktif.
      if (events.length) {
        const uid = String(script.user_id)
        let q = userQuota.get(uid)
        if (!q) {
          const tier: PineLabTier =
            adminIds.has(uid) || (await isUserPro(uid)) ? 'pro' : 'free'
          const used = tier === 'pro' ? 0 : await countSignalsThisWeek(admin, uid)
          q = { tier, used }
          userQuota.set(uid, q)
        }
        const rows = events.map((ev) => ({
          user_id: script.user_id,
          script_id: script.id,
          event_id: makeEventId(script.id, ev),
        }))
        // upsert + ignoreDuplicates (INSERT ... ON CONFLICT DO NOTHING) —
        // WAJIB lewat .upsert(): .insert() tidak mendukung ignoreDuplicates.
        // unique index (user, script, event_id) dibuat di 20261113_pine_lab_fix.sql;
        // yang balik HANYA baris benar-benar baru → itu yang dipush.
        const { data: inserted } = await admin
          .from('pine_events_sent')
          .upsert(rows, { ignoreDuplicates: true, onConflict: 'user_id,script_id,event_id' })
          .select('event_id')
        const newIds = new Set((inserted ?? []).map((r) => r.event_id))
        const fresh = events.filter((ev) => newIds.has(makeEventId(script.id, ev)))
        summary.eventsNew = ((summary.eventsNew as number) ?? 0) + fresh.length

        // Riwayat /sinyal membaca trade_signals, yang selama ini hanya
        // ditulis webhook cBot VPS — sinyal Pine Lab web tidak pernah
        // muncul di riwayat (laporan user 27 Des 2026). Catat event
        // baru sebagai ENTRY (dedupe sama: user+script+event_id).
        // Best-effort: gagal catat tidak boleh mengganggu push.
        if (fresh.length) {
          try {
            await admin.from('trade_signals').upsert(
              fresh.map((ev) => ({
                user_id: script.user_id,
                script_id: script.id,
                event_id: makeEventId(script.id, ev),
                event: 'ENTRY',
                direction: null,
                symbol: sym,
                timeframe: 'H1',
                signal_time: new Date(ev.time < 1e12 ? ev.time * 1000 : ev.time).toISOString(),
                entry: null,
                sl: null,
                tp: null,
                title: ev.title,
                message: ev.message,
                source: 'pine-lab',
              })),
              { onConflict: 'user_id,script_id,event_id', ignoreDuplicates: true },
            )
          } catch { /* riwayat saja, push tetap jalan */ }
        }

        // ══ FIX "sinyal BUY baru kok ga ada notif?" (laporan Bos 26-11,
        //    Sprint v11 Univ @ 3656) ══════════════════════════════════════
        // DULU: fresh chronological → fresh.slice(0, 3) mempush 3 event
        // paling LAMA (sisa histori/sisa antrean setelah cron down),
        // sementara sinyal LIVE terbaru bisa jadi #4+ → sudah ditandai
        // "terkirim" di pine_events_sent tapi TIDAK PERNAH di-push
        // (silent drop — event hilang selamanya, ringkasan admin pun
        // tidak menunjukkan apa-apa).
        // KINI: urut TERBARU dulu (time DESC) → sinyal live selalu
        // kebagian push; histori lama yang kepotong kapasitas memang
        // tidak layak di-push (kelihatan di Histori Sinyal UI).
        const freshNewestFirst = [...fresh].sort((a, b) => b.time - a.time)
        let pushNoSubs = 0
        let pushFailed = 0
        let pushLimited = 0
        for (const ev of freshNewestFirst.slice(0, 3)) {
          // maks 3 push per script per siklus (anti-spam) — TERBARU
          // diprioritaskan; tiap event tetap dipush maksimal sekali
          // seumur hidup (dedupe pine_events_sent), jadi siklus 5-menit
          // tidak menambah volume push, hanya mempercepat deteksi.
          // Sisanya TIDAK ditandai hilang diam-diam: dihitung &
          // dilaporkan ke ringkasan admin di langkah 8.
          // Cap Free: `used` = sinyal tercatat SEBELUM event ini.
          // Event ini menambah 1 baris dedupe apa pun hasilnya.
          const allowed = canPushSignal(q.tier, q.used)
          q.used += 1
          if (!allowed) {
            pushLimited++
            continue
          }
          const res = await pushToUser(
            admin,
            String(script.user_id),
            {
              title: `Pine Lab · ${String(script.name).slice(0, 60)}`,
              body: `[${sym} H1] ${ev.title}: ${ev.message}`.slice(0, 220),
              tag: 'pine-lab',
              url: '/pine-lab',
              type: 'pine-lab',
            },
            { dedupe: false } // dedupe SUDAH oleh pine_events_sent DB-level
          )
          summary.pushed = ((summary.pushed as number) ?? 0) + (res.sent || 0)
          if (res.skipped === 'no-subs') pushNoSubs++
          else if (res.error) pushFailed++
        }
        const pushedCount = Math.min(fresh.length, 3)
        if (fresh.length > pushedCount) {
          summary.pushDropped =
            ((summary.pushDropped as number) ?? 0) + (fresh.length - pushedCount)
        }
        if (pushNoSubs > 0) {
          summary.pushNoSubs = ((summary.pushNoSubs as number) ?? 0) + pushNoSubs
        }
        if (pushFailed > 0) {
          summary.pushFailed = ((summary.pushFailed as number) ?? 0) + pushFailed
        }
        if (pushLimited > 0) {
          summary.limited = ((summary.limited as number) ?? 0) + pushLimited
        }
      }
    }

    // ── 7) Housekeeping: log run > retensi dibuang ──
    const cutoff = new Date(Date.now() - PINE_LAB_CONFIG.RUN_LOG_RETENTION_DAYS * 24 * 3600 * 1000).toISOString()
    await admin.from('pine_runs').delete().lt('created_at', cutoff)

    summary.durationMs = Date.now() - t0

    // ── 8) NOTIF ADMIN — bukti hidup (compact, 1 pesan) ──
    // Siklus jalan tiap 5 menit, jadi ringkasan TIDAK dikirim tiap
    // siklus (spam Discord 12x/jam). Kirim hanya bila: ada sinyal
    // baru / push / masalah, ATAU heartbeat 1x/jam (menit 0-4).
    // Skipped "tidak ada script" tidak diberitahu — bukan kegagalan.
    const hasSignal = ((summary.eventsNew as number) ?? 0) > 0 || ((summary.pushed as number) ?? 0) > 0
    const hasProblem =
      ((summary.failed as number) ?? 0) > 0 ||
      ((summary.pushDropped as number) ?? 0) > 0 ||
      ((summary.pushNoSubs as number) ?? 0) > 0 ||
      ((summary.pushFailed as number) ?? 0) > 0
    const isHourlyHeartbeat = minuteNow < 5
    if ((summary.scripts as number) > 0 && (hasSignal || hasProblem || isHourlyHeartbeat)) {
      const lines: string[] = [
        `⚙️ Pine Lab · ${wibStamp()} WIB`,
        `Script jalan: ${summary.scripts} → ✅ ${summary.ok} · ❌ ${summary.failed}`,
      ]
      if ((summary.eventsNew as number) > 0) {
        let line = `🔔 Sinyal baru: ${summary.eventsNew} · Push terkirim: ${summary.pushed}`
        // Transparansi penuh — dulu sinyal yang tidak kebagian push hilang
        // SENYAP (Bos 26-11: "sinyal BUY @ 3656 kok ga ada notif?").
        if ((summary.pushDropped as number) > 0) {
          line += ` · ⏭️ ${summary.pushDropped} sinyal lama tidak di-push (kap 3/script/siklus — terbaru diprioritaskan)`
        }
        if ((summary.pushNoSubs as number) > 0) {
          line += ` · ⚠️ ${summary.pushNoSubs} push GAGAL: tidak ada device push terdaftar (aktifkan notifikasi di /pine-lab)`
        }
        if ((summary.pushFailed as number) > 0) {
          line += ` · ❌ ${summary.pushFailed} push gagal kirim (cek log CF)`
        }
        if ((summary.limited as number) > 0) {
          line += ` · ⏭️ ${summary.limited} sinyal tidak di-push (batas Free 5/minggu — upgrade PRO)`
        }
        lines.push(line)
      }
      if (failures.length) {
        lines.push('Gagal:')
        for (const f of failures.slice(0, 5)) lines.push(`• ${f}`)
        if (failures.length > 5) lines.push(`… +${failures.length - 5} script gagal lainnya`)
      }
      await notifyAdmin(lines.join('\n').slice(0, 1900))
    }

    return NextResponse.json({ ok: true, ...summary })
  } catch (e) {
    const msg = e instanceof Error ? e.message.slice(0, 200) : String(e).slice(0, 200)
    console.error('[cron/pine-lab]', e)
    await notifyAdmin(`🚨 Pine Lab · ${wibStamp()} WIB — siklus error internal: ${msg}`)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
