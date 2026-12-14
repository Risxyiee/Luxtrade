/**
 * ============================================================
 * POST /api/webhooks/pine-run — TRIGGER REALTIME DARI VPS
 * ============================================================
 * Permintaan Bos (27-11): "biar saya bisa hubungin ke VPS untuk
 * narik harga realtime dan dapet notif."
 *
 * Konsep: VPS TIDAK PERLU punya datafeed harga / copy engine.
 * VPS cukup jadi Pemicu (trigger) — sekali panggil per menit — dan
 * server ini yang mengerjakan semuanya dengan pipeline yang SAMA
 * dengan cron jam-an (hasil identik, tidak ada duplikasi notif):
 *
 *   1. cek header x-webhook-secret == env PINE_WEBHOOK_SECRET
 *      (secret yang SAMA sudah ada di /root/pine-watcher/.env VPS)
 *   2. cari script via script_id (UUID) ATAU script_name
 *      — script_name = nama persis script di Pine Lab, jadi Bos
 *        TIDAK perlu copy UUID kalau tidak mau
 *   3. tarik candle H1 realtime (TradingView WS → TwelveData)
 *   4. jalankan Lux Engine (sandbox, guardrail penuh)
 *   5. event BARU saja (dedupe DB pine_events_sent — sama dengan
 *      cron, jadi cron jam-an + trigger VPS TIDAK akan dobel push)
 *   6. push notif ke HP pemilik (ENTRY / SL HIT / TP HIT)
 *   7. catat pine_runs trigger='webhook-run'
 *
 * Trottling: kalau script terakhir jalan < 45 dtk lalu → dilewati
 * (response throttled:true) — aman untuk cron per-menit di VPS dan
 * mencegah orang iseng membanjiri datafeed harga.
 *
 * Kode status:
 *   200 = jalan (lihat field ok/throttled/script_inactive/pushed)
 *   400 = payload tidak valid · 401 = secret salah ·
 *   404 = script tidak ditemukan · 409 = nama ambigu (>1 script
 *         dengan nama sama — pakai script_id UUID) ·
 *   500 = server belum ber-secret / error internal
 *
 * Contoh di VPS (crontab -e, tiap 1 menit):
 *   * * * * * curl -s -X POST https://luxtradee.web.id/api/webhooks/pine-run \
 *     -H "x-webhook-secret: $PINE_WEBHOOK_SECRET" \
 *     -H "Content-Type: application/json" \
 *     -d '{"script_name":" v11 Close"}' >> /root/pine-watcher/run.log 2>&1
 * ============================================================
 */

import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin-alt'
import { pushToUser } from '@/lib/push-notify'
import { runOneScript, makeEventId } from '@/lib/pine-lab/runner'
import { PINE_LAB_CONFIG } from '@/lib/pine-lab/config'
import { getSecret } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/* id pine_scripts selalu UUID */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Jarak minimum antar-run per script (dtk) — cocok untuk cron per-menit. */
const MIN_INTERVAL_S = 45

async function isAuthorized(request: NextRequest): Promise<boolean> {
  /* FIX (27-11): jangan cuma process.env — di CF Workers secret dari
   * dashboard sering HANYA ada di CF ctx.env (pola getSecret di
   * supabase/admin.ts). Dulu pine-signal selalu 500 "kosong" walau
   * Bos sudah ngeset secret di Cloudflare — penyebab chain VPS mati. */
  const secret = (await getSecret('PINE_WEBHOOK_SECRET') ?? '').trim()
  if (!secret) return false
  const provided = String(request.headers.get('x-webhook-secret') || '').trim()
  return provided.length > 0 && provided === secret
}

interface PineRunBody {
  script_id?: unknown
  script_name?: unknown
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    route: 'pine-run',
    usage:
      'POST {script_id} ATAU {script_name} + header x-webhook-secret — server tarik candle realtime, jalankan engine, push notif ke pemilik script',
  })
}

export async function POST(request: NextRequest) {
  // ── 0) Secret belum diset di Cloudflare = salah konfigurasi ──
  const configuredSecret = (await getSecret('PINE_WEBHOOK_SECRET') ?? '').trim()
  if (!configuredSecret) {
    return NextResponse.json(
      { error: 'Webhook belum dikonfigurasi (PINE_WEBHOOK_SECRET kosong)' },
      { status: 500 },
    )
  }
  if (!(await isAuthorized(request))) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  // ── 1) Validasi payload ──
  let body: PineRunBody
  try {
    body = (await request.json()) as PineRunBody
  } catch {
    return NextResponse.json({ error: 'Body bukan JSON valid' }, { status: 400 })
  }

  const admin = getSupabaseAdmin()
  if (!admin) {
    return NextResponse.json({ error: 'Server configuration error' }, { status: 500 })
  }

  // ── 2) Tentukan script: script_id (UUID) ATAU script_name ──
  const rawId = String(body?.script_id ?? '').trim()
  const rawName = String(body?.script_name ?? '').trim()
  if (!rawId && !rawName) {
    return NextResponse.json(
      { error: 'Kirim script_id (UUID) ATAU script_name (nama persis di Pine Lab)' },
      { status: 400 },
    )
  }
  if (rawId && !UUID_RE.test(rawId)) {
    return NextResponse.json({ error: 'script_id tidak valid (harus UUID)' }, { status: 400 })
  }

  let scriptId = rawId
  if (!scriptId) {
    // Resolusi nama: bandingkan TRIM + case-insensitive supaya " v11 Close"
    // dan "v11 close" sama-sama ketemu. pine_scripts kecil (kuota 10/user).
    const wanted = rawName.toLowerCase()
    const { data: candidates, error: cErr } = await admin
      .from('pine_scripts')
      .select('id, user_id, name, symbol, active, last_run_at')
    if (cErr) {
      console.error('[webhook/pine-run] resolusi nama gagal:', cErr.message)
      return NextResponse.json({ error: 'Gagal mencari script' }, { status: 500 })
    }
    const matches = (candidates ?? []).filter(
      (s) => String(s.name ?? '').trim().toLowerCase() === wanted,
    )
    if (matches.length === 0) {
      return NextResponse.json(
        { error: `Tidak ada script bernama "${rawName.slice(0, 80)}"` },
        { status: 404 },
      )
    }
    if (matches.length > 1) {
      return NextResponse.json(
        {
          error: `Nama ambigu: ${matches.length} script bernama sama. Pakai script_id UUID salah satu dari:`,
          matches: matches.map((m) => ({ id: m.id, name: m.name, active: m.active })),
        },
        { status: 409 },
      )
    }
    scriptId = String(matches[0].id)
  }

  // ── 3) Muat script penuh (pemilik + source + status) ──
  const { data: script, error: sErr } = await admin
    .from('pine_scripts')
    .select('id, user_id, name, symbol, active, source, last_run_at')
    .eq('id', scriptId)
    .single()
  if (sErr || !script) {
    return NextResponse.json({ error: 'script_id tidak dikenal' }, { status: 404 })
  }

  const userId = String(script.user_id)
  const symbol = String(script.symbol || PINE_LAB_CONFIG.DEFAULT_SYMBOL)
  const scriptName = String(script.name || scriptId).slice(0, 60)

  // ── 4) Script nonaktif: tolak dengan jelas (pemilik sengaja mematikan) ──
  if (!script.active) {
    return NextResponse.json({
      ok: false,
      reason: 'script_inactive',
      script_id: script.id,
      script_name: scriptName,
      message: 'Script NONAKTIF di Pine Lab — nyalakan (AKTIF) dulu supaya trigger VPS diproses.',
    })
  }

  // ── 5) Throttle: terakhir jalan < 45 dtk lalu → skip TANPA update
  //        last_run_at (kalau di-update, cron per-menit jadi tidak pernah jalan).
  const lastRunMs = script.last_run_at ? Date.parse(String(script.last_run_at)) : NaN
  if (Number.isFinite(lastRunMs) && Date.now() - lastRunMs < MIN_INTERVAL_S * 1000) {
    return NextResponse.json({
      ok: true,
      throttled: true,
      script_id: script.id,
      script_name: scriptName,
      reason: `run terakhir < ${MIN_INTERVAL_S} dtk lalu — dilewati (cron per-menit aman)`,
    })
  }

  // ── 6) Tarik candle realtime + jalankan engine (pipeline sama cron) ──
  const one = await runOneScript(
    { id: script.id, symbol, source: String(script.source ?? '') },
    PINE_LAB_CONFIG.CRON_CANDLE_LIMIT,
    PINE_LAB_CONFIG.MAX_EVENTS_PER_RUN,
  )
  const run = one.run
  const ok = run.ok
  const durationMs = Math.round(one.durationMs)

  // ── 7) Catat run + status script (best-effort) ──
  try {
    await admin.from('pine_runs').insert({
      user_id: userId,
      script_id: script.id,
      trigger: 'webhook-run',
      ok,
      duration_ms: durationMs,
      bars: one.candleCount,
      events: run.events.length,
      error_code: ok ? null : (run.errorCode ?? 'RUNTIME_ERROR'),
      error_message: ok ? null : (run.error ?? 'Error tidak diketahui'),
    })
    await admin
      .from('pine_scripts')
      .update({
        last_run_at: new Date().toISOString(),
        last_run_ms: durationMs,
        last_error: ok ? null : (run.error ?? 'Error'),
      })
      .eq('id', script.id)
      .eq('user_id', userId)
  } catch (e) {
    console.warn('[webhook/pine-run] catat run gagal (non-kritis):', e)
  }

  if (!ok) {
    return NextResponse.json(
      {
        ok: false,
        script_id: script.id,
        script_name: scriptName,
        symbol,
        bars: one.candleCount,
        error: run.error ?? 'Engine gagal',
        error_code: run.errorCode ?? 'RUNTIME_ERROR',
      },
      { status: 200 },
    )
  }

  // ── 8) Event BARU saja → dedupe DB (sama cron) → push ke pemilik ──
  let pushed = 0
  let duplicates = 0
  const freshTitles: string[] = []
  if (run.events.length) {
    const rows = run.events.map((ev) => ({
      user_id: userId,
      script_id: script.id,
      event_id: makeEventId(script.id, ev),
    }))
    const { data: inserted } = await admin
      .from('pine_events_sent')
      .upsert(rows, { ignoreDuplicates: true, onConflict: 'user_id,script_id,event_id' })
      .select('event_id')
    const newIds = new Set((inserted ?? []).map((r) => r.event_id))
    const fresh = run.events.filter((ev) => newIds.has(makeEventId(script.id, ev)))
    duplicates = run.events.length - fresh.length

    // TERBARU dulu, maks 3 push (anti-spam, pola cron).
    const freshNewestFirst = [...fresh].sort((a, b) => b.time - a.time)
    for (const ev of freshNewestFirst.slice(0, 3)) {
      const res = await pushToUser(
        admin,
        userId,
        {
          title: `Pine Lab · ${scriptName}`,
          body: `[${symbol} H1] ${ev.title}: ${ev.message}`.slice(0, 220),
          tag: 'pine-lab',
          url: '/pine-lab',
          type: 'pine-lab',
        },
        { dedupe: false }, // dedupe SUDAH oleh pine_events_sent DB-level
      )
      pushed += res.sent || 0
      freshTitles.push(ev.title)
    }
  }

  return NextResponse.json({
    ok: true,
    script_id: script.id,
    script_name: scriptName,
    symbol,
    bars: one.candleCount,
    dataTo: one.dataTo,
    eventsTotal: run.events.length,
    eventsNew: run.events.length - duplicates,
    pushed,
    duplicates,
    ...(freshTitles.length ? { pushedTitles: freshTitles } : {}),
    durationMs,
  })
}
