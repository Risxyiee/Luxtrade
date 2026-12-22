import { NextRequest, NextResponse } from 'next/server'
import { sendEmail } from '@/lib/email'
import { getEnvVar } from '@/lib/cloudflare-bindings'
import {
  getReEngagementNoTradeHtml,
  getReEngagementHasTradeHtml,
  getReEngagementDay7Html,
  getColdWinbackHtml,
} from '@/lib/email'
import { getCronAdmin, fetchAllRows, isMissingTableError, chunk } from '@/lib/cron-supabase'
import { signUnsubscribeToken } from '@/lib/unsubscribe-token'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * GET/POST /api/cron/re-engage
 * Cron job: drips re-engagement emails (FASE 5B) — EMPAT langkah:
 *
 *   STEP D+1 (24-48 jam setelah daftar, belum pernah balik):
 *     - no_trade: user has 0 trades → "upload 1 trade, get 1 day PRO free"
 *     - has_trade: user has ≥1 trades → "your first trade is saved, add more"
 *   STEP D+7 (daftar 7-8 hari lalu, MASIH 0 trade):
 *     - day7_autoimport → pitch "cara otomatis" (screenshot AI /
 *       auto-import FXBlue/MyFxBook) — dulu user ini hilang selamanya.
 *   STEP D+14 (daftar 14-15 hari lalu, MASIH 0 trade) — baru 29 Nov:
 *     - day14_autoimport → pengingat kedua cara otomatis.
 *   STEP D+30 (daftar 30-31 hari lalu, MASIH 0 trade) — baru 29 Nov:
 *     - day30_final → sentuhan terakhir sebelum diam selamanya.
 *
 * Tracking: re_engagement_emails unik per (user_id, email_type) — SQL 036.
 * Satu user bisa terima maksimal 1 email per langkah.
 * Supports ?dry=true for preview without sending.
 *
 * Cron: runs daily at 10:00 AM WIB (03:00 UTC) via Cloudflare Workers cron trigger
 *
 * ONE-TIME COLD WIN-BACK (30 Nov 2026): ?cohort=cold menarget user daftar
 * >31 hari lalu dengan 0 trade — mereka jatuh di luar semua window drip di
 * atas ("dead zone" audit aktivasi). HANYA jalan kalau ?cohort=cold disebut
 * eksplisit (cron harian TIDAK mengirimnya); dedup via email_type
 * 'cold_winback' + filter unsubscribe yang sama seperti drip.
 */
export const dynamic = 'force-dynamic'

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://luxtradee.web.id'

interface TargetUser {
  user_id: string
  email: string
  full_name: string | null
  created_at: string
  last_sign_in_at: string | null
  trade_count: number
  email_type: 'no_trade' | 'has_trade' | 'day7_autoimport' | 'day14_autoimport' | 'day30_final' | 'cold_winback'
  /** langkah drip asal kandidat: d1 = 24-48 jam, d7 = 7-8 hari, d14 = 14-15 hari, d30 = 30-31 hari, cold = >31 hari (win-back sekali kirim) */
  step: 'd1' | 'd7' | 'd14' | 'd30' | 'cold'
}

/**
 * Target users via Supabase (Prisma cannot run on CF Workers — its engine
 * calls fs.readdir which unenv throws on).
 *
 * auth.users is NOT exposed via PostgREST — use the admin Auth API listUsers()
 * pagination instead, then filter in JS. Trade counts come from public.trades.
 */
async function getTargetUsers(admin: SupabaseClient, force: boolean, cohort?: string): Promise<TargetUser[]> {
  const now = Date.now()
  const isCold = cohort === 'cold'
  // STEP D+1: daftar 24-48 jam lalu & tidak pernah balik setelah hari daftar
  const freshStart = new Date(now - 48 * 3600 * 1000)
  const freshEnd = new Date(now - 24 * 3600 * 1000)
  // STEP D+7: daftar 7-8 hari lalu (tetap dikirim walau pernah balik —
  // yang jadi syarat adalah jurnal masih NOL trade, dicek di bawah)
  const weekStart = new Date(now - 8 * 86400_000)
  const weekEnd = new Date(now - 7 * 86400_000)
  // STEP D+14: daftar 14-15 hari lalu (masih 0 trade) — pengingat kedua
  const d14Start = new Date(now - 15 * 86400_000)
  const d14End = new Date(now - 14 * 86400_000)
  // STEP D+30: daftar 30-31 hari lalu (masih 0 trade) — sentuhan terakhir
  const d30Start = new Date(now - 31 * 86400_000)
  const d30End = new Date(now - 30 * 86400_000)

  // 1. List all auth users (paginated, 200/page)
  const candidates: TargetUser[] = []
  const perPage = 200
  for (let page = 1; page <= 100; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage })
    if (error) throw error
    const users = data?.users || []
    for (const u of users) {
      if (!u.email || !(u as any).email_confirmed_at) continue
      const createdAt = new Date(u.created_at || 0)
      const base = {
        user_id: u.id,
        email: u.email,
        full_name: (u.user_metadata as any)?.full_name || u.email?.split('@')[0] || 'Trader',
        created_at: u.created_at || '',
        last_sign_in_at: u.last_sign_in_at || null,
        trade_count: 0,
      }
      if (isCold) {
        // ONE-TIME cold win-back: daftar >31 hari lalu (di luar semua window
        // drip). 0-trade + unsubscribe + dedup dicek di bawah seperti drip.
        const coldCutoff = new Date(now - 31 * 86400_000)
        if (createdAt < coldCutoff) {
          candidates.push({ ...base, email_type: 'cold_winback', step: 'cold' })
        }
        continue
      }
      if (force) {
        // mode tes: semua user terkonfirmasi = kandidat D+1 ( perilaku lama )
        candidates.push({ ...base, email_type: 'no_trade', step: 'd1' })
        continue
      }
      if (createdAt >= freshStart && createdAt <= freshEnd) {
        // D+1 hanya untuk yang TIDAK pernah balik setelah hari daftar
        const lastSignIn = u.last_sign_in_at ? new Date(u.last_sign_in_at) : null
        if (!lastSignIn || lastSignIn.toISOString().slice(0, 10) === createdAt.toISOString().slice(0, 10)) {
          candidates.push({ ...base, email_type: 'no_trade', step: 'd1' })
        }
        continue
      }
      if (createdAt >= weekStart && createdAt <= weekEnd) {
        candidates.push({ ...base, email_type: 'day7_autoimport', step: 'd7' })
      }
      if (createdAt >= d14Start && createdAt <= d14End) {
        candidates.push({ ...base, email_type: 'day14_autoimport', step: 'd14' })
      }
      if (createdAt >= d30Start && createdAt <= d30End) {
        candidates.push({ ...base, email_type: 'day30_final', step: 'd30' })
      }
    }
    if (users.length < perPage) break
  }
  if (candidates.length === 0) return []

  // 2. Skip pasangan (user, email_type) yang sudah pernah terkirim
  //    (log table may be missing — degrade gracefully)
  const emailedSet = new Set<string>()
  try {
    const emailedRows = await fetchAllRows<any>((from, to) =>
      admin.from('re_engagement_emails').select('user_id, email_type').range(from, to)
    )
    emailedRows.forEach((r: any) => emailedSet.add(`${r.user_id}|${r.email_type || 'no_trade'}`))
  } catch (err: any) {
    if (!isMissingTableError(err)) console.warn('[re-engage] log query failed:', err.message)
  }

  // FIX audit CEO #3 (30 Nov 2026): hormati unsubscribe — user yang minta
  // berhenti di-email (re_engagement_emails.unsubscribed) JANGAN dikirimi
  // drip lagi. Query terpisah + try/catch sendiri supaya kegagalan di sini
  // TIDAK merusak dedup di atas (fail-open: kirim seperti biasa).
  const unsubSet = new Set<string>()
  try {
    const unsubRows = await fetchAllRows<any>((from, to) =>
      admin.from('re_engagement_emails').select('user_id').eq('unsubscribed', true).range(from, to)
    )
    unsubRows.forEach((r: any) => { if (r.user_id) unsubSet.add(r.user_id) })
  } catch (err: any) {
    if (!isMissingTableError(err)) console.warn('[re-engage] unsubscribed query failed:', err.message)
  }

  // 3. Count trades per candidate (chunked)
  const tradeCounts = new Map<string, number>()
  for (const c of chunk(candidates.map(f => f.user_id), 100)) {
    const rows = await fetchAllRows<any>((from, to) =>
      admin.from('trades').select('user_id').in('user_id', c).range(from, to)
    )
    rows.forEach((r: any) => tradeCounts.set(r.user_id, (tradeCounts.get(r.user_id) || 0) + 1))
  }

  // 4. Final: D+1 → no_trade/has_trade; D+7/D+14/D+30/cold → HANYA yang masih 0 trade
  return candidates
    .filter(c => c.step === 'd1' || (tradeCounts.get(c.user_id) || 0) === 0)
    .filter(c => !unsubSet.has(c.user_id))
    .map(c => ({
      ...c,
      trade_count: tradeCounts.get(c.user_id) || 0,
      email_type: c.step === 'd1'
        ? ((tradeCounts.get(c.user_id) || 0) > 0
          ? ('has_trade' as const)
          : ('no_trade' as const))
        : c.email_type,
    }))
    .filter(c => !emailedSet.has(`${c.user_id}|${c.email_type}`))
}

async function sendReEngagementEmail(user: TargetUser): Promise<boolean> {
  const name = user.full_name || 'Trader'
  const ctaUrl = `${SITE_URL}/dashboard`
  const unsubToken = await signUnsubscribeToken(user.user_id, 're-engage')
  const unsubUrl = `${SITE_URL}/api/cron/re-engage/unsubscribe?uid=${user.user_id}&token=${unsubToken}`

  let html: string
  let subject: string

  if (user.email_type === 'has_trade') {
    html = getReEngagementHasTradeHtml(name, user.trade_count, ctaUrl, unsubUrl)
    subject = `Trade pertamamu udah tersimpan! 📊 — Yuk lanjutin di LuxTradee`
  } else if (user.email_type === 'day7_autoimport') {
    html = getReEngagementDay7Html(name, ctaUrl, unsubUrl)
    subject = `Jurnal masih kosong? Coba cara otomatisnya 📸 — LuxTradee`
  } else if (user.email_type === 'day14_autoimport') {
    // Isi sama dengan D+7 (pitch cara otomatis) — subjek beda biar tidak
    // terasa seperti kiriman ulang.
    html = getReEngagementDay7Html(name, ctaUrl, unsubUrl)
    subject = `2 minggu berlalu — jurnal masih kosong? Coba cara otomatisnya 📸 — LuxTradee`
  } else if (user.email_type === 'day30_final') {
    // Sentuhan terakhir (D+30) — isi tetap pitch cara otomatis.
    html = getReEngagementDay7Html(name, ctaUrl, unsubUrl)
    subject = `Sebulan lalu kamu daftar — 1 menit buat mulai 📸 — LuxTradee`
  } else if (user.email_type === 'cold_winback') {
    html = getColdWinbackHtml(name, ctaUrl, unsubUrl)
    subject = `Daftar sebulan lalu, jurnal masih kosong — coba cara 1 menit ini`
  } else {
    html = getReEngagementNoTradeHtml(name, ctaUrl, unsubUrl)
    subject = `Yuk Coba LuxTradee! 👑 — Upload 1 trade, dapat 1 hari PRO gratis`
  }

  const result = await sendEmail({ to: user.email, subject, html })
  return result.success
}

async function logSentEmail(user: TargetUser, success: boolean): Promise<void> {
  const admin = await getCronAdmin()
  if (!admin) return
  try {
    const { error } = await admin.from('re_engagement_emails').upsert(
      {
        user_id: user.user_id,
        email: user.email,
        email_type: user.email_type,
        sent_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,email_type', ignoreDuplicates: false }
    )
    if (error && !isMissingTableError(error)) {
      console.warn(`[re-engage] Failed to log email for ${user.user_id}:`, error.message)
    }
  } catch (err: any) {
    if (!isMissingTableError(err)) {
      console.warn(`[re-engage] Failed to log email for ${user.user_id}:`, err.message)
    }
  }
}

export async function GET(request: NextRequest) {
  return handleRequest(request)
}

export async function POST(request: NextRequest) {
  return handleRequest(request)
}

async function handleRequest(request: NextRequest) {
  const startTime = Date.now()
  const { searchParams } = new URL(request.url)
  const dry = searchParams.get('dry') === 'true'
  const force = searchParams.get('force') === 'true'
  const cohort = searchParams.get('cohort') || ''

  // Auth check (getEnvVar reads CF bindings/secrets reliably on Workers)
  // NOTE: ?force=true no longer bypasses auth.
  // P0 hardening: FAIL-CLOSED — tanpa CRON_SECRET, DITOLAK di produksi (dulu: allow).
  const cronSecret = request.headers.get('authorization')?.replace('Bearer ', '')
  const expectedSecret = (await getEnvVar('CRON_SECRET')) || process.env.CRON_SECRET
  if (!expectedSecret) {
    if (process.env.NODE_ENV !== 'development') {
      return NextResponse.json({ error: 'CRON_SECRET not configured — endpoint disabled (fail-closed)' }, { status: 403 })
    }
  } else if (cronSecret !== expectedSecret) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const admin = await getCronAdmin()
    if (!admin) {
      return NextResponse.json({ error: 'Database not available', sent: 0 })
    }
    let users = await getTargetUsers(admin, force, cohort)

    if (users.length === 0) {
      return NextResponse.json({
        message: 'No users to re-engage',
        sent: 0,
        elapsed_ms: Date.now() - startTime,
      })
    }

    // Dry run: just report, don't send
    if (dry) {
      return NextResponse.json({
        message: `DRY RUN — would send ${users.length} emails`,
        sent: 0,
        users: users.map(u => ({
          user_id: u.user_id,
          email: u.email,
          name: u.full_name,
          type: u.email_type,
          trade_count: u.trade_count,
        })),
        elapsed_ms: Date.now() - startTime,
      })
    }

    // Send emails with 500ms delay between each (Resend rate limit)
    let sentCount = 0
    let failCount = 0
    const results: { email: string; success: boolean; type: string }[] = []

    for (const user of users) {
      try {
        const success = await sendReEngagementEmail(user)
        // Hanya log yang BERHASIL — gagal kirim (mis. Resend 429) TIDAK
        // dicatat, jadi tetap bisa di-retry. Sebelumnya gagal pun ter-log
        // sehingga 6 user cold_winback 30 Nov tidak bisa dikirim ulang.
        if (success) await logSentEmail(user, success)

        if (success) {
          sentCount++
          console.log(`✅ [re-engage] Sent ${user.email_type} to user=${user.user_id} (${user.email})`)
        } else {
          failCount++
          console.warn(`⚠️ [re-engage] Failed to send to user=${user.user_id} (${user.email})`)
        }

        results.push({ email: user.email, success, type: user.email_type })

        // Delay to avoid Resend rate limit (1 req/sec free tier) — dulu
        // 500ms (= 2/detik) lebih cepat dari batas, 6 kirim cold_winback
        // 30 Nov kemungkinan gagal karena ini.
        if (users.indexOf(user) < users.length - 1) {
          await new Promise(resolve => setTimeout(resolve, 1100))
        }
      } catch (err: any) {
        failCount++
        console.error(`❌ [re-engage] Error for user=${user.user_id}:`, err.message)
        results.push({ email: user.email, success: false, type: user.email_type })
      }
    }

    return NextResponse.json({
      message: `Re-engagement: sent ${sentCount} emails, ${failCount} failed`,
      sent: sentCount,
      failed: failCount,
      total: users.length,
      results,
      elapsed_ms: Date.now() - startTime,
    })
  } catch (error: any) {
    console.error('[cron/re-engage] Fatal error:', error)
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
}
