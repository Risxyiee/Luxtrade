import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin-alt'
import { getAuthenticatedUser } from '@/lib/api-auth'

function generateReferralCode(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  let code = 'LUX'
  for (let i = 0; i < 6; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length))
  }
  return code
}

async function generateUniqueReferralCode(admin: ReturnType<typeof getSupabaseAdmin> & NonNullable<ReturnType<typeof getSupabaseAdmin>>): Promise<string> {
  let code = generateReferralCode()
  const { data: existing } = await admin.from('affiliates').select('id').eq('referral_code', code).maybeSingle()
  let attempts = 0
  while (existing && attempts < 10) {
    code = generateReferralCode()
    const { data: ex } = await admin.from('affiliates').select('id').eq('referral_code', code).maybeSingle()
    if (!ex) break
    attempts++
  }
  return code
}

// GET /api/affiliate/me - Get current user's affiliate data
export async function GET(request: NextRequest) {
  try {
    const admin = getSupabaseAdmin()
    if (!admin) {
      return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
    }

    const authResult = await getAuthenticatedUser(request)
    const authUser = authResult.user
    if (!authUser) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Find or create affiliate record
    const { data: affiliate } = await admin.from('affiliates').select('*').eq('user_id', authUser.id).maybeSingle()

    let finalAffiliate = affiliate

    if (!finalAffiliate) {
      const referralCode = await generateUniqueReferralCode(admin)
      // ⚠️ Kolom saldo = current_balance (kolom `balance` TIDAK ADA — probe
      // produksi 42703). Dulu insert pakai `balance: 0` → selalu gagal →
      // user baru PASTI kena 500 di halaman affiliate.
      // FIX 23502: tabel produksi TIDAK punya DEFAULT di kolom id → insert
      // tanpa id selalu gagal "null value violates not-null constraint".
      // Isi id eksplisit di sini (tetap benar setelah SQL 20261101 dipasang).
      const { data: created, error: createErr } = await admin.from('affiliates').insert({
        id: crypto.randomUUID(),
        user_id: authUser.id,
        referral_code: referralCode,
        total_earned: 0,
        total_withdrawn: 0,
        current_balance: 0,
      }).select().single()
      if (createErr || !created) {
        console.error('Failed to create affiliate record:', createErr)
        return NextResponse.json({ error: 'Gagal menyiapkan akun affiliate, coba lagi' }, { status: 500 })
      }
      finalAffiliate = created
    }

    // If for some reason the affiliate has no referral code, generate one
    if (!finalAffiliate?.referral_code) {
      const referralCode = await generateUniqueReferralCode(admin)
      const { data: updated } = await admin.from('affiliates').update({ referral_code: referralCode }).eq('id', finalAffiliate!.id).select().single()
      finalAffiliate = updated
    }

    // Link referral LANGSUNG ke halaman daftar (bukan landing page):
    // tombol Daftar di landing tidak membawa ?ref=, jadi pendaftar yang
    // klik link lalu daftar lewat tombol itu kehilangan atribusi dan
    // komisinya tidak tercatat. Halaman signup sudah membaca ?ref=.
    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://luxtradee.web.id'
    const referralLink = `${baseUrl}/auth/signup?ref=${finalAffiliate!.referral_code}`

    // ── Pelacak dashboard afiliasi: Klik / Pendaftar / Berlangganan ──
    // Fail-open: tabel affiliate_clicks belum ada (migrasi belum jalan) → 0.
    const stats = { clicks: 0, signups: 0, paid: 0 }
    try {
      const { count: clickCount } = await admin.from('affiliate_clicks')
        .select('id', { count: 'exact', head: true })
        .eq('referral_code', finalAffiliate!.referral_code)
      if (typeof clickCount === 'number') stats.clicks = clickCount
    } catch { /* tabel belum ada → 0 */ }
    try {
      const { count: signupCount } = await admin.from('profiles')
        .select('id', { count: 'exact', head: true })
        .eq('referred_by_code', finalAffiliate!.referral_code)
      if (typeof signupCount === 'number') stats.signups = signupCount
    } catch { /* abaikan → 0 */ }
    try {
      const { count: paidCount } = await admin.from('affiliate_referrals')
        .select('id', { count: 'exact', head: true })
        .eq('affiliate_id', finalAffiliate!.id)
      if (typeof paidCount === 'number') stats.paid = paidCount
    } catch { /* abaikan → 0 */ }

    return NextResponse.json({
      referralCode: finalAffiliate!.referral_code,
      totalEarned: finalAffiliate!.total_earned ?? 0,
      // total_paid di-increment admin saat mark PAID; total_withdrawn = fallback
      totalPaid: finalAffiliate!.total_paid ?? finalAffiliate!.total_withdrawn ?? 0,
      // ⚠️ Saldo dibaca dari current_balance (bukan `balance` yang tak ada)
      currentBalance: finalAffiliate!.current_balance ?? 0,
      referralLink,
      stats,
    })
  } catch (error) {
    console.error('Affiliate me GET error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}