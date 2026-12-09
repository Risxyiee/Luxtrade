import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin-alt'
import { getAuthenticatedUser } from '@/lib/api-auth'
import { rateLimitByUser } from '@/lib/rate-limit'
import { sendAdminNotification } from '@/lib/admin-notify'

const MIN_WITHDRAWAL = 100000 // Rp100.000

// ── Notif admin saat ada request penarikan (9 Des 2026) ──
// Best-effort: gagal/kirim lambat TIDAK BOLEH menggagalkan penarikan.
// Jalur yang sama dengan notif komisi (Discord webhook admin).
async function notifyAdminWithdrawal(
  admin: ReturnType<typeof getSupabaseAdmin> & NonNullable<ReturnType<typeof getSupabaseAdmin>>,
  affiliate: { user_id: string; referral_code?: string | null },
  amount: number,
  bankAccountInfo: string,
  withdrawalId?: string | null,
) {
  try {
    const { data: profile } = await admin.from('profiles').select('full_name, email').eq('id', affiliate.user_id).maybeSingle()
    const name = profile?.full_name || affiliate.referral_code || affiliate.user_id
    const email = profile?.email || '-'
    const formatted = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', minimumFractionDigits: 0 }).format(amount)
    await sendAdminNotification(
      `🏦 <b>REQUEST PENARIKAN AFILIASI</b>\n\n` +
      `👤 Affiliate: ${name}\n` +
      `📧 Email: ${email}\n` +
      `🏷️ Kode: ${affiliate.referral_code || '-'}\n` +
      `💵 Jumlah: <b>${formatted}</b>\n` +
      `🏦 Rekening: <code>${bankAccountInfo}</code>\n` +
      `🆔 Withdrawal: <code>${withdrawalId || '-'}</code>\n\n` +
      `⏰ ${new Date().toLocaleString('id-ID')}\n\n` +
      `<i>Transfer manual, lalu tandai lunas di Admin Panel.</i>`,
    )
  } catch { /* notifikasi gagal = diam, penarikan tetap jalan */ }
}

// POST /api/affiliate/withdraw - Request a withdrawal
export async function POST(request: NextRequest) {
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

    // Rate limit: operasi uang — 5 permintaan / 10 menit per user
    // (penarikan wajar jarang; mencegah spam request withdraw)
    const limited = rateLimitByUser('affiliate-withdraw', authUser.id, { maxRequests: 5, windowMs: 10 * 60_000 })
    if (limited) return limited

    const body = await request.json()
    const { amount, bankAccountInfo } = body as {
      amount: number
      bankAccountInfo: string
    }

    // Validate input
    if (!amount || typeof amount !== 'number' || amount <= 0) {
      return NextResponse.json(
        { error: 'Invalid withdrawal amount' },
        { status: 400 }
      )
    }

    if (!bankAccountInfo || typeof bankAccountInfo !== 'string' || bankAccountInfo.trim().length === 0) {
      return NextResponse.json(
        { error: 'Bank account information is required' },
        { status: 400 }
      )
    }

    // Find the affiliate record
    const { data: affiliate } = await admin.from('affiliates').select('*').eq('user_id', authUser.id).single()

    if (!affiliate) {
      return NextResponse.json(
        { error: 'No affiliate account found' },
        { status: 404 }
      )
    }

    // Validate minimum withdrawal
    if (amount < MIN_WITHDRAWAL) {
      return NextResponse.json(
        { error: `Minimum withdrawal is Rp${MIN_WITHDRAWAL.toLocaleString('id-ID')}` },
        { status: 400 }
      )
    }

    // 💱 PENUTUP P3 (TEMUAN #5 audit): coba RPC ATOMIK dulu (migrasi 023 —
    // request_affiliate_withdrawal): SELECT ... FOR UPDATE + cek stack +
    // potong saldo + insert withdrawal dalam SATU transaksi. Menutup
    // lost-update halus: dua request paralel yang menghitung potongan dari
    // saldo basi bisa saling timpa (bukan negatif, tapi potongan kurang).
    // Bila fungsi belum ada (migrasi belum jalan) → fallback CAS inline
    // di bawah (proteksi FIX #1). RPC itu all-or-nothing, jadi error RPC
    // tidak pernah meninggalkan saldo setengah terpotong.
    try {
      const { data: rpc, error: rpcError } = await admin.rpc('request_affiliate_withdrawal', {
        p_affiliate_id: affiliate.id,
        p_amount: amount,
        p_bank_account_info: bankAccountInfo.trim(),
        p_min_withdrawal: MIN_WITHDRAWAL,
      })

      if (!rpcError && rpc && typeof rpc === 'object' && 'ok' in (rpc as Record<string, unknown>)) {
        const res = rpc as {
          ok: boolean
          code?: string
          balance?: number
          minimum?: number
          withdrawal_id?: string
          amount?: number
          requested_at?: string
        }

        if (!res.ok) {
          if (res.code === 'affiliate_not_found') {
            return NextResponse.json({ error: 'No affiliate account found' }, { status: 404 })
          }
          if (res.code === 'pending_exists') {
            return NextResponse.json(
              { error: 'Kamu masih punya pengajuan penarikan yang menunggu diproses. Tunggu sampai diproses dulu ya.' },
              { status: 400 }
            )
          }
          if (res.code === 'below_minimum') {
            return NextResponse.json(
              { error: `Minimum withdrawal is Rp${Number(res.minimum ?? MIN_WITHDRAWAL).toLocaleString('id-ID')}` },
              { status: 400 }
            )
          }
          if (res.code === 'insufficient_balance') {
            return NextResponse.json(
              { error: `Insufficient balance. Current balance: Rp${Number(res.balance ?? 0).toLocaleString('id-ID')}` },
              { status: 400 }
            )
          }
          console.error('[withdraw] RPC unknown error code:', res.code)
          return NextResponse.json({ error: 'Failed to create withdrawal' }, { status: 500 })
        }

        await notifyAdminWithdrawal(admin, affiliate, res.amount ?? amount, bankAccountInfo.trim(), res.withdrawal_id)

        return NextResponse.json({
          success: true,
          withdrawal: {
            id: res.withdrawal_id,
            amount: res.amount ?? amount,
            status: 'REQUESTED',
            requestedAt: res.requested_at || new Date().toISOString(),
          },
        })
      }

      if (rpcError) {
        console.warn('[withdraw] RPC request_affiliate_withdrawal belum tersedia (migrasi 023 belum jalan?) — fallback CAS inline:', rpcError.message)
      }
    } catch (rpcOuterErr) {
      console.warn('[withdraw] RPC call threw — fallback CAS inline:', rpcOuterErr)
    }

    // ══ FALLBACK (migrasi 023 belum jalan): proteksi FIX #1 lama ══

    // Validate sufficient balance
    // ⚠️ KOLOM SALDO YANG BENAR = current_balance (kolom `balance` TIDAK ADA —
    // probe produksi 42703; audit worklog 2026-10-30). Komisi selalu masuk ke
    // current_balance, jadi cek saldo HARUS pakai kolom yang sama.
    const currentBalance = Number(affiliate.current_balance ?? 0)
    if (amount > currentBalance) {
      return NextResponse.json(
        { error: `Insufficient balance. Current balance: Rp${currentBalance.toLocaleString('id-ID')}` },
        { status: 400 }
      )
    }

    // 🛡️ Anti double-spend: hanya BOLEH ada SATU pengajuan REQUESTED per
    // affiliate. Tanpa ini, N request paralel semuanya lolos cek saldo.
    const { data: pendingDup } = await admin
      .from('affiliate_withdrawals')
      .select('id')
      .eq('affiliate_id', affiliate.id)
      .eq('status', 'REQUESTED')
      .limit(1)
    if (pendingDup && pendingDup.length > 0) {
      return NextResponse.json(
        { error: 'Kamu masih punya pengajuan penarikan yang menunggu diproses. Tunggu sampai diproses dulu ya.' },
        { status: 400 }
      )
    }

    // 💰 POTONG SALDO DULU (CAS atomik di level DB): UPDATE ... WHERE
    // current_balance >= amount. Kalau baris kosong = saldo berubah di
    // antara read & write (race) → tolak. Supabase JS tak dukung transaksi,
    // tapi UPDATE tunggal dgn filter PostgREST ini atomik per baris.
    const { data: deducted, error: deductError } = await admin
      .from('affiliates')
      .update({ current_balance: currentBalance - amount })
      .eq('id', affiliate.id)
      .gte('current_balance', amount)
      .select('current_balance')

    if (deductError) {
      console.error('Failed to deduct balance:', deductError)
      return NextResponse.json({ error: 'Gagal memotong saldo, coba lagi' }, { status: 500 })
    }
    if (!deducted || deducted.length === 0) {
      return NextResponse.json(
        { error: 'Insufficient balance. Current balance: Rp' + currentBalance.toLocaleString('id-ID') },
        { status: 400 }
      )
    }

    // Create withdrawal record (saldo sudah terpotong — kalau ini gagal,
    // REFUND saldo biar duit user tidak hilang)
    const { data: withdrawal, error: withdrawError } = await admin.from('affiliate_withdrawals').insert({
      affiliate_id: affiliate.id,
      amount,
      bank_account_info: bankAccountInfo.trim(),
      status: 'REQUESTED',
    }).select().single()

    if (withdrawError) {
      console.error('Failed to create withdrawal (refund saldo):', withdrawError)
      await admin
        .from('affiliates')
        .update({ current_balance: currentBalance })
        .eq('id', affiliate.id)
      return NextResponse.json({ error: 'Failed to create withdrawal' }, { status: 500 })
    }

    await notifyAdminWithdrawal(admin, affiliate, amount, bankAccountInfo.trim(), withdrawal.id)

    return NextResponse.json({
      success: true,
      withdrawal: {
        id: withdrawal.id,
        amount: withdrawal.amount,
        status: withdrawal.status,
        requestedAt: withdrawal.requested_at,
      },
    })
  } catch (error) {
    console.error('Affiliate withdraw POST error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// GET /api/affiliate/withdraw - Get user's withdrawal history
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

    // Find the affiliate record
    const { data: affiliate } = await admin.from('affiliates').select('id').eq('user_id', authUser.id).maybeSingle()

    if (!affiliate) {
      return NextResponse.json({ withdrawals: [] })
    }

    // Get withdrawals for this affiliate (with limit)
    const searchParams = request.nextUrl.searchParams
    const limit = Math.min(parseInt(searchParams.get('limit') || '50') || 50, 200)

    // ⚠️ Kolom waktu = requested_at (kolom `created_at` TIDAK ADA — probe
    // produksi 42703; tanpa ini seluruh riwayat withdraw 42703).
    const { data: withdrawals } = await admin.from('affiliate_withdrawals')
      .select('*')
      .eq('affiliate_id', affiliate.id)
      .order('requested_at', { ascending: false })
      .limit(limit)

    return NextResponse.json({
      withdrawals: (withdrawals || []).map((w) => ({
        id: w.id,
        amount: w.amount,
        status: w.status,
        bankAccountInfo: w.bank_account_info,
        requestedAt: w.requested_at,
        paidAt: w.paid_at,
      })),
    })
  } catch (error) {
    console.error('Affiliate withdraw GET error:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}