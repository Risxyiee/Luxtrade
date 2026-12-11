/**
 * Sambutan PRO — email + push saat user naik PRO.
 *
 * Dipanggil (best-effort, tidak pernah menggagalkan aktivasi) dari:
 * - /api/admin/activate (aktivasi manual admin)
 * - /api/admin/subscriptions/[id]/activate (aktivasi langganan admin)
 * - /api/midtrans/webhook (pembayaran PRO lunas)
 * - /api/admin/resend-welcome (kirim ulang manual dari Admin Panel)
 *
 * Dua varian teks:
 * - Standar: user PRO biasa.
 * - Afiliator: user yang punya baris `affiliates` (kode referral) — teksnya
 *   berbeda: menyebut komisi, link referral, dan pelacak afiliasi.
 * Panggil HANYA saat transisi ke PRO (bukan perpanjangan user yang sudah
 * PRO aktif), kecuali lewat resend-welcome yang memang disengaja admin.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { sendEmail } from '@/lib/email'
import { pushToUser } from '@/lib/push-notify'

export interface ProWelcomeInput {
  admin: SupabaseClient
  userId: string
  email: string
  name?: string | null
  planName: string
  validUntilIso: string | null
}

export interface ProWelcomeResult {
  emailSent: boolean
  pushSent: boolean
  isAffiliate: boolean
  error?: string
}

/** Format tanggal berakhir PRO, zona WIB (audiens Indonesia). */
export function formatProValidUntil(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  return d.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  })
}

function firstName(name?: string | null): string {
  return (name || '').trim().split(' ')[0] || 'Trader'
}

function baseUrl(): string {
  return process.env.NEXT_PUBLIC_APP_URL || 'https://luxtradee.web.id'
}

function emailShell(inner: string): string {
  return `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#0a0c12;font-family:Arial,Helvetica,sans-serif;">
<div style="max-width:560px;margin:0 auto;padding:32px 20px;">
<div style="background:#11141d;border:1px solid #1e293b;border-radius:16px;padding:32px 28px;">
<div style="font-size:13px;font-weight:bold;letter-spacing:2px;color:#f59e0b;">LUXTRADEE</div>
${inner}
<div style="margin-top:28px;padding-top:16px;border-top:1px solid #1e293b;font-size:12px;color:#64748b;line-height:1.6;">
Luxtradee — Jurnal trading &amp; sinyal Pine Script otomatis.<br>
<a href="${baseUrl()}" style="color:#38bdf8;">luxtradee.web.id</a>
</div>
</div>
</div>
</body></html>`
}

function ctaButton(url: string, label: string): string {
  return `<div style="margin:24px 0 8px;"><a href="${url}" style="display:inline-block;background:#2563eb;color:#fff;text-decoration:none;font-weight:bold;font-size:15px;padding:13px 28px;border-radius:10px;">${label}</a></div>`
}

/** HTML email sambutan PRO standar. */
export function getProWelcomeEmailHtml(opts: {
  name?: string | null
  planName: string
  validUntilIso: string | null
}): string {
  const validUntil = formatProValidUntil(opts.validUntilIso)
  return emailShell(`
<h1 style="color:#fff;font-size:22px;margin:20px 0 8px;">Selamat datang di PRO, ${firstName(opts.name)}!</h1>
<p style="color:#cbd5e1;font-size:15px;line-height:1.7;margin:0 0 12px;">
Kamu sekarang <strong style="color:#f59e0b;">Member PRO Luxtradee</strong> — paket <strong style="color:#fff;">${opts.planName}</strong>${validUntil ? `, berlaku sampai <strong style="color:#fff;">${validUntil}</strong>` : ''}.
</p>
<p style="color:#cbd5e1;font-size:15px;line-height:1.7;margin:0 0 12px;">Yang sekarang terbuka buat kamu:</p>
<ul style="color:#cbd5e1;font-size:15px;line-height:1.9;margin:0 0 8px;padding-left:20px;">
<li><strong style="color:#fff;">Pine Lab tanpa batas</strong> — script &amp; sinyal sebanyak yang kamu mau (Free: 1 script aktif + 5 sinyal/minggu).</li>
<li><strong style="color:#fff;">Sinyal entry tanpa batas mingguan</strong> di halaman Sinyal (Free: 5 entry/minggu).</li>
</ul>
${ctaButton(`${baseUrl()}/dashboard`, 'Buka Dashboard')}
<p style="color:#94a3b8;font-size:13px;line-height:1.6;">Kartu PRO kamu (nama + tanggal berakhir) sudah tampil di dashboard — bisa di-screenshot buat dipamerin.</p>`)
}

/** HTML email sambutan PRO khusus afiliator (partner). */
export function getAffiliateWelcomeEmailHtml(opts: {
  name?: string | null
  planName: string
  validUntilIso: string | null
  referralCode: string
  commissionRate: number
}): string {
  const validUntil = formatProValidUntil(opts.validUntilIso)
  const pct = Math.round(opts.commissionRate * 100)
  const link = `${baseUrl()}/auth/signup?ref=${opts.referralCode}`
  return emailShell(`
<h1 style="color:#fff;font-size:22px;margin:20px 0 8px;">Selamat datang di PRO, ${firstName(opts.name)}!</h1>
<p style="color:#cbd5e1;font-size:15px;line-height:1.7;margin:0 0 12px;">
Kamu sekarang <strong style="color:#f59e0b;">Member PRO Luxtradee</strong> — paket <strong style="color:#fff;">${opts.planName}</strong>${validUntil ? `, berlaku sampai <strong style="color:#fff;">${validUntil}</strong>` : ''} — <strong style="color:#fff;">dan Partner Afiliasi</strong> kami.
</p>
<p style="color:#cbd5e1;font-size:15px;line-height:1.7;margin:0 0 12px;">Sebagai partner, setiap orang yang daftar PRO lewat link kamu memberi kamu komisi <strong style="color:#f59e0b;">${pct}% dari tiap perpanjangan PRO</strong> mereka.</p>
<p style="color:#cbd5e1;font-size:15px;line-height:1.7;margin:0 0 6px;">Link referral kamu:</p>
<p style="margin:0 0 12px;"><a href="${link}" style="color:#38bdf8;font-size:15px;word-break:break-all;">${link}</a></p>
<ul style="color:#cbd5e1;font-size:15px;line-height:1.9;margin:0 0 8px;padding-left:20px;">
<li>Lacak klik, pendaftar &amp; langganan di <strong style="color:#fff;">dashboard afiliasi</strong> (Pelacak Referral).</li>
<li>Penarikan komisi minimal <strong style="color:#fff;">Rp100.000</strong>, diajukan dari dashboard lalu ditransfer manual.</li>
<li>PRO kamu juga tanpa batas: Pine Lab unlimited &amp; sinyal entry tanpa batas mingguan.</li>
</ul>
${ctaButton(`${baseUrl()}/affiliate`, 'Buka Dashboard Afiliasi')}
<p style="color:#94a3b8;font-size:13px;line-height:1.6;">Kartu PRO kamu (nama + tanggal berakhir) sudah tampil di dashboard — bisa di-screenshot buat dipamerin.</p>`)
}

/**
 * Kirim sambutan PRO (email + push). Best-effort: semua kegagalan ditangkap
 * dan dilaporkan di hasil — fungsi ini TIDAK PERNAH throw.
 */
export async function sendProWelcome(input: ProWelcomeInput): Promise<ProWelcomeResult> {
  const result: ProWelcomeResult = { emailSent: false, pushSent: false, isAffiliate: false }
  try {
    if (!input.email) {
      result.error = 'no-email'
      return result
    }

    // Afiliator = punya baris affiliates (kode referral). Rate NULL = standar 20%.
    let referralCode: string | null = null
    let commissionRate = 0.2
    try {
      const { data: aff } = await input.admin
        .from('affiliates')
        .select('referral_code, commission_rate')
        .eq('user_id', input.userId)
        .maybeSingle()
      if (aff?.referral_code) {
        referralCode = aff.referral_code as string
        if (typeof aff.commission_rate === 'number' && isFinite(aff.commission_rate) && aff.commission_rate > 0) {
          commissionRate = aff.commission_rate as number
        }
        result.isAffiliate = true
      }
    } catch (affErr) {
      console.warn('[pro-welcome] affiliates lookup failed (non-blocking):', affErr)
    }

    // Fallback nama + tanggal dari Auth metadata — untuk user daftar via
    // Google, profiles.full_name / subscription_until bisa kosong sementara
    // nama + tanggalnya ada di user_metadata (Admin Panel memakai fallback
    // yang sama saat menampilkan nama/tanggal).
    let displayName = input.name || ''
    let validUntilIso = input.validUntilIso
    if (!displayName || !validUntilIso) {
      try {
        const { data: { user: authUser } } = await input.admin.auth.admin.getUserById(input.userId)
        const meta = (authUser?.user_metadata || {}) as Record<string, unknown>
        if (!displayName) {
          displayName = (meta.full_name as string) || (meta.name as string) || ''
        }
        if (!validUntilIso) {
          validUntilIso = (meta.subscription_until as string) || null
        }
      } catch (metaErr) {
        console.warn('[pro-welcome] auth metadata fallback failed (non-blocking):', metaErr)
      }
    }
    const validUntil = formatProValidUntil(validUntilIso)

    // ── Email ──
    try {
      const html = result.isAffiliate
        ? getAffiliateWelcomeEmailHtml({
            name: displayName,
            planName: input.planName,
            validUntilIso,
            referralCode: referralCode as string,
            commissionRate,
          })
        : getProWelcomeEmailHtml({
            name: displayName,
            planName: input.planName,
            validUntilIso,
          })
      const subject = result.isAffiliate
        ? 'Selamat datang di PRO + Partner Afiliasi Luxtradee!'
        : 'Selamat datang di PRO Luxtradee!'
      const sent = await sendEmail({ to: input.email, subject, html })
      result.emailSent = !!sent?.success
      if (!result.emailSent) {
        console.warn('[pro-welcome] email not sent:', (sent as { error?: string })?.error || 'unknown')
      }
    } catch (emailErr) {
      console.warn('[pro-welcome] email failed (non-blocking):', emailErr)
    }

    // ── Push ──
    try {
      const push = await pushToUser(
        input.admin,
        input.userId,
        result.isAffiliate
          ? {
              title: 'Selamat! Kamu PRO + Partner Afiliasi',
              body: `PRO aktif sampai ${validUntil || 'waktu yang tertera di dashboard'}. Komisimu ${Math.round(commissionRate * 100)}% tiap perpanjangan PRO — sebarkan link referralmu!`,
              tag: 'pro-welcome',
              url: '/affiliate',
              type: 'general',
            }
          : {
              title: 'Selamat! Kamu sekarang PRO',
              body: `PRO ${input.planName} aktif sampai ${validUntil || 'waktu yang tertera di dashboard'}. Pine Lab & sinyal entry kini tanpa batas.`,
              tag: 'pro-welcome',
              url: '/dashboard',
              type: 'general',
            }
      )
      result.pushSent = (push?.sent ?? 0) > 0
      if (!result.pushSent) {
        console.log('[pro-welcome] push not delivered:', JSON.stringify({ skipped: push?.skipped, hadSubs: push?.hadSubs }))
      }
    } catch (pushErr) {
      console.warn('[pro-welcome] push failed (non-blocking):', pushErr)
    }

    return result
  } catch (err) {
    console.warn('[pro-welcome] unexpected failure (non-blocking):', err)
    result.error = err instanceof Error ? err.message : String(err)
    return result
  }
}
