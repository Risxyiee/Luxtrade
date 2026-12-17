import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin-alt'
import { sendEmail, getPromotionalEmailHtml } from '@/lib/email'

/**
 * GET/POST /api/cron/pro-expiry-reminder — pengingat PRO mau habis
 * (17 Des 2026, permintaan user setelah PRO user trial kedaluwarsa
 * diam-diam tanpa pengingat).
 *
 * Mode otomatis (tanpa parameter): user PRO yang subscription_until
 * jatuh di jendela H-3 (48-72 jam dari sekarang) dikirimi email
 * perpanjang. Jendela 24 jam + cron harian = maksimal 1 email per
 * masa PRO, tanpa perlu kolom penanda.
 *
 * Mode manual (?email=...): kirim email yang sama ke satu user
 * tertentu (dipakai untuk kasus habis hari ini yang terlewat jendela).
 *
 * Auth: Bearer CRON_SECRET (pola rute cron lain). Dipicu cron harian
 * Muse (Cloudflare free tidak menjalankan scheduler).
 */

const MAX_SEND_PER_RUN = 20

function formatTanggalWib(iso: string): string {
  return new Date(iso).toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  })
}

async function sendReminder(
  email: string,
  fullName: string | null,
  untilIso: string,
  habisHariIni: boolean
): Promise<boolean> {
  const firstName = (fullName || email.split('@')[0]).split(' ')[0]
  const tanggal = formatTanggalWib(untilIso)
  const subject = habisHariIni
    ? `PRO LuxTradee kamu habis hari ini, ${firstName}`
    : `PRO LuxTradee kamu habis ${tanggal}, ${firstName}`
  const body = `
    <p>Halo ${firstName},</p>
    <p>Masa PRO akun LuxTradee kamu berakhir ${habisHariIni ? 'hari ini' : `pada <strong>${tanggal}</strong>`}. Setelah itu akunmu turun ke Free: jurnal dibatasi 30 trade/bulan, Pine Lab cuma 1 script dan 5 sinyal/minggu.</p>
    <p>Kalau jurnal AI dan notif sinyalnya kepakai, perpanjang PRO-nya <strong>Rp35.000/bulan</strong> di <a href="https://luxtradee.web.id/upgrade">luxtradee.web.id/upgrade</a> — trade dan AI tanpa batas, Pine Lab tanpa batas sinyal.</p>
    <p>Sampai ketemu di dalam,<br/>Tim LuxTradee</p>
  `
  const result = await sendEmail({
    to: email,
    subject,
    html: getPromotionalEmailHtml(firstName, subject, body),
  })
  return result.success
}

async function handle(request: NextRequest) {
  const authHeader = request.headers.get('authorization') || ''
  const cronSecret = process.env.CRON_SECRET || ''
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const admin = getSupabaseAdmin()
  if (!admin) {
    return NextResponse.json({ error: 'Server tidak dikonfigurasi dengan benar.' }, { status: 500 })
  }

  const url = new URL(request.url)
  const targetEmail = url.searchParams.get('email')?.trim().toLowerCase()
  const now = Date.now()

  if (targetEmail) {
    const { data: profile, error } = await admin
      .from('profiles')
      .select('email, full_name, subscription_until')
      .eq('email', targetEmail)
      .limit(1)
      .single()
    if (error || !profile?.subscription_until) {
      return NextResponse.json({ ok: false, error: 'user_or_subscription_not_found' }, { status: 404 })
    }
    const untilMs = new Date(profile.subscription_until).getTime()
    const habisHariIni = untilMs - now < 24 * 3600000
    const ok = await sendReminder(profile.email, profile.full_name, profile.subscription_until, habisHariIni)
    return NextResponse.json({ ok, sent: ok ? 1 : 0, mode: 'manual' })
  }

  const from = new Date(now + 48 * 3600000).toISOString()
  const to = new Date(now + 72 * 3600000).toISOString()
  const { data: candidates, error } = await admin
    .from('profiles')
    .select('email, full_name, subscription_until')
    .eq('is_pro', true)
    .gte('subscription_until', from)
    .lte('subscription_until', to)
    .order('subscription_until', { ascending: true })
    .limit(50)

  if (error) {
    console.error('[pro-expiry-reminder] query gagal:', error.message)
    return NextResponse.json({ ok: false, error: 'db_error' }, { status: 500 })
  }

  let sent = 0
  let failed = 0
  for (const profile of candidates ?? []) {
    if (sent >= MAX_SEND_PER_RUN) break
    if (!profile.email || !profile.subscription_until) continue
    const ok = await sendReminder(profile.email, profile.full_name, profile.subscription_until, false)
    if (ok) sent++
    else failed++
  }

  return NextResponse.json({ ok: true, checked: candidates?.length ?? 0, sent, failed, mode: 'h-3' })
}

export async function GET(request: NextRequest) {
  return handle(request)
}

export async function POST(request: NextRequest) {
  return handle(request)
}
