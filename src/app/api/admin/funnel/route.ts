import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin-auth'
import { createClient } from '@supabase/supabase-js'

function getSupabaseAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createClient(url, key)
}

// GET /api/admin/funnel — user berhenti di tahap mana (17 Des 2026).
// Tahap: daftar -> email terverifikasi -> pernah login -> punya jurnal
// -> punya script Pine -> pernah bayar PRO. Plus user terbaru dan
// pendaftaran 14 hari terakhir. Semua query fail-open (gagal = 0).
export async function GET(request: NextRequest) {
  try {
    const { error: authError } = await requireAdmin(request)
    if (authError) return authError

    const svc = getSupabaseAdmin()
    if (!svc) {
      return NextResponse.json({ error: 'Database not configured' }, { status: 500 })
    }

    let totalDaftar = 0
    let terverifikasi = 0
    let latestUsers: any[] = []
    let signups14d: { date: string; count: number }[] = []
    try {
      const { data: profiles } = await svc
        .from('profiles')
        .select('email, full_name, email_verified, is_pro, subscription_until, referred_by_code, created_at')
        .order('created_at', { ascending: false })
        .limit(5000)
      const rows = profiles ?? []
      totalDaftar = rows.length
      terverifikasi = rows.filter((p: any) => p.email_verified).length
      latestUsers = rows.slice(0, 10).map((p: any) => ({
        email: p.email,
        fullName: p.full_name,
        emailVerified: !!p.email_verified,
        isPro: !!p.is_pro,
        subscriptionUntil: p.subscription_until,
        referredByCode: p.referred_by_code,
        createdAt: p.created_at,
      }))
      // Bucket per hari (WIB) 14 hari terakhir
      const buckets = new Map<string, number>()
      for (let i = 13; i >= 0; i--) {
        const d = new Date(Date.now() - i * 86400000 + 7 * 3600000)
        buckets.set(d.toISOString().slice(0, 10), 0)
      }
      for (const p of rows) {
        if (!p.created_at) continue
        const day = new Date(new Date(p.created_at).getTime() + 7 * 3600000)
          .toISOString()
          .slice(0, 10)
        if (buckets.has(day)) buckets.set(day, (buckets.get(day) ?? 0) + 1)
      }
      signups14d = [...buckets.entries()].map(([date, count]) => ({ date, count }))
    } catch (e) {
      console.warn('[admin/funnel] profiles gagal:', e)
    }

    let pernahLogin = 0
    try {
      const { data } = await svc.auth.admin.listUsers({ page: 1, perPage: 1000 })
      pernahLogin = (data?.users ?? []).filter((u: any) => u.last_sign_in_at).length
    } catch (e) {
      console.warn('[admin/funnel] listUsers gagal:', e)
    }

    const distinctUsers = async (table: string, filter?: (q: any) => any) => {
      try {
        let q = svc.from(table).select('user_id').limit(50000)
        if (filter) q = filter(q)
        const { data } = await q
        return new Set((data ?? []).map((r: any) => r.user_id).filter(Boolean)).size
      } catch (e) {
        console.warn(`[admin/funnel] ${table} gagal:`, e)
        return 0
      }
    }

    const [punyaJurnal, punyaScript, pernahBayar] = await Promise.all([
      distinctUsers('trades'),
      distinctUsers('pine_scripts'),
      distinctUsers('payment_orders', (q) => q.eq('status', 'SUCCESS')),
    ])

    return NextResponse.json({
      funnel: [
        { key: 'daftar', label: 'Daftar akun', count: totalDaftar },
        { key: 'verifikasi', label: 'Email terverifikasi', count: terverifikasi },
        { key: 'login', label: 'Pernah login', count: pernahLogin },
        { key: 'jurnal', label: 'Punya jurnal trading', count: punyaJurnal },
        { key: 'script', label: 'Punya script Pine Lab', count: punyaScript },
        { key: 'bayar', label: 'Pernah bayar PRO', count: pernahBayar },
      ],
      latestUsers,
      signups14d,
    })
  } catch (error) {
    console.error('Admin funnel GET error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
