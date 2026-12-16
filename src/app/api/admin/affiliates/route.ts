import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin-auth'
import { createClient } from '@supabase/supabase-js'

function getSupabaseAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createClient(url, key)
}

// GET /api/admin/affiliates - Supabase direct (NO Prisma N+1)
export async function GET(request: NextRequest) {
  try {
    const { error: authError } = await requireAdmin(request)
    if (authError) return authError

    const svc = getSupabaseAdmin()
    if (!svc) {
      return NextResponse.json({ affiliates: [] })
    }

    const { data: affiliates, error } = await svc
      .from('affiliates')
      .select('*, affiliate_referrals(count)')
      .order('created_at', { ascending: false })

    if (error || !affiliates) {
      return NextResponse.json({ affiliates: [] })
    }

    // Get all user emails in a single batch
    const userIds = affiliates.map((a: any) => a.user_id).filter(Boolean)
    let emailMap = new Map<string, string>()
    if (userIds.length > 0) {
      try {
        const { data: profiles } = await svc
          .from('profiles')
          .select('id, email')
          .in('id', userIds)
        if (profiles) {
          emailMap = new Map(profiles.map((p: any) => [p.id, p.email]))
        }
      } catch (emailMapErr) {
        console.warn('[admin/affiliates] Failed to build email map:', emailMapErr)
      }
    }

    // Pantau afiliasi (16 Des 2026): klik link + pendaftar per kode
    // referral, plus riwayat withdrawal per afiliasi. Semua fail-open —
    // tabel/kolom belum ada = angka 0, halaman tetap jalan.
    const codes = affiliates.map((a: any) => a.referral_code).filter(Boolean)
    const clickCount = new Map<string, number>()
    const signupCount = new Map<string, number>()
    if (codes.length > 0) {
      try {
        const { data: clicks } = await svc
          .from('affiliate_clicks')
          .select('referral_code')
          .in('referral_code', codes)
          .limit(50000)
        for (const c of clicks ?? []) {
          clickCount.set(c.referral_code, (clickCount.get(c.referral_code) ?? 0) + 1)
        }
      } catch (e) {
        console.warn('[admin/affiliates] clicks gagal:', e)
      }
      try {
        const { data: signups } = await svc
          .from('profiles')
          .select('referred_by_code')
          .in('referred_by_code', codes)
          .limit(50000)
        for (const s of signups ?? []) {
          signupCount.set(s.referred_by_code, (signupCount.get(s.referred_by_code) ?? 0) + 1)
        }
      } catch (e) {
        console.warn('[admin/affiliates] signups gagal:', e)
      }
    }

    const withdrawalsByAffiliate = new Map<string, any[]>()
    const affiliateIds = affiliates.map((a: any) => a.id).filter(Boolean)
    if (affiliateIds.length > 0) {
      try {
        const { data: wds } = await svc
          .from('affiliate_withdrawals')
          .select('id, affiliate_id, amount, status, bank_account_info, requested_at')
          .in('affiliate_id', affiliateIds)
          .order('requested_at', { ascending: false })
        for (const w of wds ?? []) {
          const list = withdrawalsByAffiliate.get(w.affiliate_id) ?? []
          list.push({
            id: w.id,
            amount: w.amount,
            status: w.status,
            bankInfo: w.bank_account_info ?? '',
            createdAt: w.requested_at,
          })
          withdrawalsByAffiliate.set(w.affiliate_id, list)
        }
      } catch (e) {
        console.warn('[admin/affiliates] withdrawals gagal:', e)
      }
    }

    const formatted = affiliates.map((a: any) => {
      const customRate =
        typeof a.commission_rate === 'number' && a.commission_rate > 0 && a.commission_rate <= 1
          ? a.commission_rate
          : null
      const referralCount = a.affiliate_referrals?.[0]?.count || 0
      return {
        // Field lama (kompatibilitas)
        userId: a.user_id,
        email: emailMap.get(a.user_id) || null,
        referralCode: a.referral_code,
        totalEarned: a.total_earned,
        totalPaid: a.total_paid,
        currentBalance: a.current_balance,
        referralCount,
        // Field yang dibaca halaman Admin Affiliate
        id: a.id,
        totalReferrals: referralCount,
        balance: a.current_balance ?? 0,
        withdrawals: withdrawalsByAffiliate.get(a.id) ?? [],
        // Pantau: klik, pendaftar, rate efektif (custom atau standar 20%)
        clicks: clickCount.get(a.referral_code) ?? 0,
        signups: signupCount.get(a.referral_code) ?? 0,
        commissionRate: customRate ?? 0.2,
        isCustomRate: customRate !== null,
      }
    })

    return NextResponse.json({ affiliates: formatted })
  } catch (error) {
    console.error('Admin affiliates GET error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}