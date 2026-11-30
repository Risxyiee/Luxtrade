import { NextRequest, NextResponse } from 'next/server'
import { sendEmail } from '@/lib/email'
import { getCronAdmin, fetchAllRows, isMissingTableError } from '@/lib/cron-supabase'

/**
 * GET/POST /api/cron/evening-reminder
 * Pengingat malam — Business plan founder (30 Nov 2026, tenggat 6 Des).
 *
 * Nudge email jam 20:00 WIB ke user aktif yang BELUM upload trade hari ini.
 * Tujuannya: dorong upload harian (aktivasi — masalah utama Luxtradee:
 * 56 dari 57 user belum pernah upload 1 trade).
 *
 * TANPA slot cron baru (Workers Free sudah penuh 5 trigger — nambah 1 bikin
 * deploy gagal error 10072). Rute ini numpang slot 5-menit di worker-entry.ts
 * (FAST_5MIN) dan mengunci sendiri ke jendela 20:00–20:04 WIB. Slot 5-menit
 * nembak tiap 5 menit, jadi dalam jendela 5 menit itu hanya tick :00 yang
 * masuk — kirim sekali sehari, tanpa tabel dedup. Di luar jendela rute
 * langsung return (no-op).
 *
 * Target: user yang pernah trade (punya ≥1 trade), login ≤14 hari, tidak
 * unsubscribe, dan BELUM ada trade dengan close_time hari ini (WIB).
 * Cohort 0-trade TIDAK dikirimi (mereka sudah dapat morning reminder +
 * drip re-engage — jangan spam).
 *
 * Auth: CRON_SECRET (Bearer) — sama seperti rute cron lain.
 */
export const dynamic = 'force-dynamic'

const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL || 'https://luxtradee.web.id'

function getWibNow(): { y: number; m: number; d: number; hour: number; minute: number } {
  const now = new Date()
  const wib = new Date(now.getTime() + 7 * 60 * 60 * 1000)
  return {
    y: wib.getUTCFullYear(),
    m: wib.getUTCMonth(),
    d: wib.getUTCDate(),
    hour: wib.getUTCHours(),
    minute: wib.getUTCMinutes(),
  }
}

export async function GET(request: NextRequest) {
  return handleEveningReminder(request)
}

export async function POST(request: NextRequest) {
  return handleEveningReminder(request)
}

async function handleEveningReminder(request: NextRequest) {
  // Auth cron (Bearer CRON_SECRET) — lewati kalau dipanggil manual dengan ?dry=true
  const url = new URL(request.url)
  const isDry = url.searchParams.get('dry') === 'true'
  const authHeader = request.headers.get('authorization') || ''
  const cronSecret = process.env.CRON_SECRET || ''
  const isCron = cronSecret && authHeader === `Bearer ${cronSecret}`
  if (!isCron && !isDry) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const wib = getWibNow()
  // Jendela kirim: 20:00–20:04 WIB. Di luar itu no-op.
  if (wib.hour !== 20 || wib.minute >= 5) {
    return NextResponse.json({ ok: true, skipped: 'outside evening window', wib: `${wib.hour}:${String(wib.minute).padStart(2, '0')}` })
  }

  const admin = await getCronAdmin()
  if (!admin) {
    return NextResponse.json({ error: 'Supabase admin not available' }, { status: 500 })
  }

  const todayStr = new Date().toISOString().slice(0, 10)
  // Batas "hari ini" (WIB) untuk close_time trade
  const startTodayUTC = new Date(Date.UTC(wib.y, wib.m, wib.d) - 7 * 60 * 60 * 1000)
  const startTomorrowUTC = new Date(startTodayUTC.getTime() + 24 * 60 * 60 * 1000)

  // 1. Semua profil dengan email
  const profiles = await fetchAllRows<any>((from, to) =>
    admin.from('profiles').select('id, email, full_name, last_login_at, created_at').range(from, to)
  )
  const cutoff = new Date(Date.now() - 14 * 24 * 3600 * 1000)

  // 2. User yang pernah trade (≥1 trade)
  const anyTradeSet = new Set<string>()
  const profileIds = profiles.map((p: any) => p.id)
  for (let i = 0; i < profileIds.length; i += 100) {
    const chunkIds = profileIds.slice(i, i + 100)
    const rows = await fetchAllRows<any>((from, to) =>
      admin.from('trades').select('user_id').in('user_id', chunkIds).range(from, to)
    )
    rows.forEach((r: any) => anyTradeSet.add(r.user_id))
  }

  // 3. User yang SUDAH upload trade hari ini (close_time hari ini WIB) — jangan diingatkan
  const tradedTodaySet = new Set<string>()
  for (let i = 0; i < profileIds.length; i += 100) {
    const chunkIds = profileIds.slice(i, i + 100)
    const rows = await fetchAllRows<any>((from, to) =>
      admin.from('trades').select('user_id')
        .in('user_id', chunkIds)
        .gte('close_time', startTodayUTC.toISOString())
        .lt('close_time', startTomorrowUTC.toISOString())
        .range(from, to)
    )
    rows.forEach((r: any) => tradedTodaySet.add(r.user_id))
  }

  // 4. Unsubscribed (daily_reminder_logs)
  const unsubSet = new Set<string>()
  try {
    const unsubRows = await fetchAllRows<any>((from, to) =>
      admin.from('daily_reminder_logs').select('user_id').eq('unsubscribed', true).range(from, to)
    )
    unsubRows.forEach((r: any) => unsubSet.add(r.user_id))
  } catch (err: any) {
    if (!isMissingTableError(err)) console.warn('[evening-reminder] unsubscribed query failed:', err.message)
  }

  const targets = profiles.filter((p: any) => {
    if (!p.email) return false
    if (unsubSet.has(p.id)) return false
    if (!anyTradeSet.has(p.id)) return false // hanya yang pernah trade
    if (tradedTodaySet.has(p.id)) return false // sudah upload hari ini
    const lastLogin = p.last_login_at ? new Date(p.last_login_at).getTime() : 0
    return lastLogin >= cutoff.getTime()
  })

  if (isDry) {
    return NextResponse.json({ ok: true, dry: true, wouldSend: targets.length, totalProfiles: profiles.length })
  }

  let sent = 0
  let failed = 0
  for (const t of targets) {
    const name = t.full_name || t.email?.split('@')[0] || 'Trader'
    try {
      await sendEmail({
        to: t.email,
        subject: 'Sudah upload trade hari ini?',
        html: `<p>Halo ${name},</p><p>Pasar sudah tutup untuk hari ini. <b>Sudah upload trade kamu hari ini?</b> Satu screenshot saja — AI baca polanya dan kasih tahu kenapa kamu loss (atau menang) hari ini.</p><p style="margin:18px 0"><a href="${SITE_URL}/dashboard" style="display:inline-block;background:#2563eb;color:#ffffff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600">Upload Trade Hari Ini</a></p><p style="color:#888;font-size:12px">Kamu menerima email ini karena kamu pernah upload trade di Luxtradee dan belum upload hari ini. Bukan nasihat keuangan.</p>`,
      })
      sent++
    } catch (err: any) {
      failed++
      console.warn(`[evening-reminder] Failed to send to ${t.email}:`, err.message)
    }
  }

  return NextResponse.json({ ok: true, sent, failed, targets: targets.length, date: todayStr })
}
