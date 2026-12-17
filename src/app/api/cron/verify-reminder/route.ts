import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin-alt'
import { sendEmailFromTemplate, getConfirmationEmailHtml } from '@/lib/email'
import { edgeCrypto } from '@/lib/edge-crypto'

/**
 * GET/POST /api/cron/verify-reminder — pengingat verifikasi otomatis
 * (17 Des 2026, permintaan user setelah user baru nyangkut di verifikasi).
 *
 * Sasaran: akun daftar 1-4 hari lalu yang emailnya belum terverifikasi.
 * Jendela 1-4 hari membatasi pengingat maksimal ~3x per user (sekali
 * sehari) dan tidak mengganggu akun lama. Token verifikasi dibuat baru
 * (berlaku 24 jam) dan email konfirmasi resmi dikirim ulang.
 * Dedup: kalau token yang ada masih segar (kedaluwarsa > 12 jam lagi,
 * artinya baru saja dikirim manual/otomatis), user dilewati.
 *
 * Auth: Bearer CRON_SECRET (pola rute cron lain). Dipicu cron harian
 * Muse (Cloudflare free tidak menjalankan scheduler).
 */

const MAX_SEND_PER_RUN = 20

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

  const now = Date.now()
  const from = new Date(now - 4 * 86400000).toISOString()
  const to = new Date(now - 86400000).toISOString()

  const { data: candidates, error } = await admin
    .from('profiles')
    .select('id, email, full_name, email_verify_exp_at, created_at')
    .eq('email_verified', false)
    .gte('created_at', from)
    .lte('created_at', to)
    .order('created_at', { ascending: true })
    .limit(50)

  if (error) {
    console.error('[verify-reminder] query gagal:', error.message)
    return NextResponse.json({ ok: false, error: 'db_error' }, { status: 500 })
  }

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://luxtradee.web.id'
  let sent = 0
  let skipped = 0
  let failed = 0

  for (const profile of candidates ?? []) {
    if (sent >= MAX_SEND_PER_RUN) break
    if (!profile.email) {
      skipped++
      continue
    }
    // Token masih segar = baru saja dikirim pengingat/resend. Lewati.
    const expAt = profile.email_verify_exp_at
      ? new Date(profile.email_verify_exp_at).getTime()
      : 0
    if (expAt > now + 12 * 3600000) {
      skipped++
      continue
    }

    try {
      const newToken = edgeCrypto.randomBytesHex(32)
      const newExpAt = new Date(now + 24 * 3600000).toISOString()
      const { error: updateErr } = await admin
        .from('profiles')
        .update({
          email_verify_token: newToken,
          email_verify_exp_at: newExpAt,
          updated_at: new Date().toISOString(),
        })
        .eq('id', profile.id)
      if (updateErr) {
        console.error('[verify-reminder] update token gagal:', updateErr.message)
        failed++
        continue
      }

      const confirmationUrl = `${siteUrl}/auth/verify?token=${newToken}`
      const name = profile.full_name || profile.email.split('@')[0]
      const emailResult = await sendEmailFromTemplate({
        to: profile.email,
        subject: 'Akun LuxTradee kamu tinggal selangkah lagi — verifikasi email',
        templateId: process.env.RESEND_TEMPLATE_CONFIRM || '',
        templateParams: { name, confirmationUrl },
        fallbackHtml: getConfirmationEmailHtml(name, confirmationUrl),
      })
      if (emailResult.success) {
        sent++
      } else {
        console.error('[verify-reminder] kirim email gagal:', emailResult.error)
        failed++
      }
    } catch (e) {
      console.error('[verify-reminder] error per user:', e)
      failed++
    }
  }

  return NextResponse.json({
    ok: true,
    checked: candidates?.length ?? 0,
    sent,
    skipped,
    failed,
  })
}

export async function GET(request: NextRequest) {
  return handle(request)
}

export async function POST(request: NextRequest) {
  return handle(request)
}
