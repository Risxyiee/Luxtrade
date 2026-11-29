import { NextRequest, NextResponse } from 'next/server'
import { getMidtransConfig } from '@/lib/payment/midtrans'
import { getPlanPrice, type PricingPlan } from '@/lib/pricing'
import { checkRateLimit } from '@/lib/rate-limit'
import { edgeCrypto } from '@/lib/edge-crypto'
import { getSupabaseAdmin } from '@/lib/supabase-admin-alt'
import { isUserPro } from '@/lib/pro-check'

export const dynamic = 'force-dynamic'

/**
 * POST /api/midtrans/create-transaction-unverified
 *
 * ⚠️ SECURITY WARNING: This endpoint creates payment transactions WITHOUT
 * full authentication (no verified session required). It relies on:
 *   - Rate limiting (5 req / 5 min)
 *   - Profile lookup + email match verification
 *   - 30-minute account age restriction
 * These mitigations may be insufficient for production. Consider:
 *   - Adding CAPTCHA or email OTP verification before allowing transactions
 *   - Tightening the 30-minute window
 *   - Requiring at least email verification before payment
 *   - Adding server-side abuse monitoring/alerting
 *
 * Allows creating a Midtrans transaction for a user who just signed up
 * but hasn't verified their email yet (no active session).
 * Uses Supabase only — no Prisma (CF Workers compatible).
 */
export async function POST(request: NextRequest) {
  try {
    const rl = checkRateLimit(request, 'create-transaction-unverified', {
      maxRequests: 5,
      windowMs: 5 * 60 * 1000,
      message: 'Terlalu banyak permintaan. Tunggu 5 menit.',
    })
    if (rl) return rl

    const body = await request.json()
    const { userId, email, fullName, plan } = body as {
      userId: string
      email: string
      fullName?: string
      plan: PricingPlan
    }

    if (!userId || !email || !plan) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
    }

    if (!['PRO_30_DAYS', 'PRO_ANNUAL', 'PRO_LIFETIME', 'PRO_180_DAYS', 'BACKTEST_EXTRA'].includes(plan)) {
      return NextResponse.json({ error: 'Invalid plan' }, { status: 400 })
    }

    // BACKTEST_EXTRA = one-off 1 tes backtest (Rp75.000), bukan langganan.
    const isBacktestExtra = plan === 'BACKTEST_EXTRA'

    // Verify user exists in Supabase profiles
    const adminClient = getSupabaseAdmin()
    if (!adminClient) {
      return NextResponse.json({ error: 'Server not configured' }, { status: 503 })
    }

    const { data: profile } = await adminClient
      .from('profiles')
      .select('id, email, full_name, created_at')
      .eq('id', userId)
      .single()

    if (!profile) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    if (profile.email?.toLowerCase() !== email.toLowerCase()) {
      return NextResponse.json({ error: 'Email mismatch' }, { status: 403 })
    }

    // Only allow if user was created within the last 30 minutes
    const createdAt = new Date(profile.created_at)
    const minutesAgo = (Date.now() - createdAt.getTime()) / (1000 * 60)
    if (minutesAgo > 30) {
      return NextResponse.json({ error: 'Session expired. Please login and try again.' }, { status: 410 })
    }

    // Use canonical isUserPro() which checks is_pro + expiry (subscription_until || pro_expiry)
    const alreadyPro = await isUserPro(userId)
    if (alreadyPro && !isBacktestExtra) {
      return NextResponse.json({ error: 'Akun kamu sudah PRO aktif.' }, { status: 400 })
    }

    const midtransConfig = getMidtransConfig()
    if (!midtransConfig.configured) {
      return NextResponse.json({ error: 'Payment gateway not configured' }, { status: 503 })
    }

    let grossAmount = getPlanPrice(plan)
    let durationMonths = isBacktestExtra ? 0 : plan === 'PRO_LIFETIME' ? 60 : plan === 'PRO_ANNUAL' ? 12 : plan === 'PRO_180_DAYS' ? 6 : 1
    if (grossAmount < 1) grossAmount = 1

    const orderId = `LUX-${plan}-${Date.now()}-${edgeCrypto.randomBytesHex(4).toUpperCase()}`
    const customerName = fullName || profile.full_name || email.split('@')[0] || 'Customer'

    const planLabel: Record<string, string> = {
      PRO_30_DAYS: 'LuxTradee PRO 30 Hari',
      PRO_ANNUAL: 'LuxTradee PRO Annual',
      PRO_180_DAYS: 'LuxTradee PRO 180 Hari',
      PRO_LIFETIME: 'LuxTradee Lifetime',
      BACKTEST_EXTRA: 'Uji Strategi — Tes Backtest Tambahan',
    }

    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://luxtradee.web.id'

    const parameter = {
      transaction_details: {
        order_id: orderId,
        gross_amount: grossAmount,
      },
      item_details: [
        {
          id: plan,
          price: grossAmount,
          quantity: 1,
          name: planLabel[plan] || plan,
          category: isBacktestExtra ? 'Backtest' : 'Subscription',
          merchant_name: 'LuxTradee',
        },
      ],
      customer_details: {
        first_name: customerName.split(' ')[0],
        last_name: customerName.split(' ').slice(1).join(' ') || '',
        email,
        phone: '08123456789',
      },
      callbacks: {
        finish: `${baseUrl}/auth/checkout?plan=${plan}&payment=success`,
        error: `${baseUrl}/auth/checkout?plan=${plan}&payment=error`,
        pending: `${baseUrl}/auth/checkout?plan=${plan}&payment=pending`,
      },
      custom_field1: userId,
      custom_field2: plan,
      custom_field3: String(durationMonths),
    }

    const isProduction = process.env.MIDTRANS_IS_PRODUCTION === 'true'
    const snapBaseUrl = isProduction
      ? 'https://app.midtrans.com/snap/v1/transactions'
      : 'https://app.sandbox.midtrans.com/snap/v1/transactions'

    const authString = edgeCrypto.base64Encode(process.env.MIDTRANS_SERVER_KEY! + ':')

    const snapRes = await fetch(snapBaseUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Basic ${authString}`,
      },
      body: JSON.stringify(parameter),
    })

    if (!snapRes.ok) {
      const errText = await snapRes.text()
      console.error('[Midtrans Unverified] Snap API error:', snapRes.status, errText)
      return NextResponse.json({ error: 'Gagal membuat transaksi' }, { status: 500 })
    }

    const snapData = await snapRes.json()

    try {
      await adminClient.from('payment_orders').insert({
        user_id: userId,
        invoice_number: orderId,
        amount: grossAmount,
        plan: plan === 'PRO_LIFETIME' ? 'LIFETIME' : isBacktestExtra ? 'BACKTEST_EXTRA' : 'PRO',
        duration_months: durationMonths,
        status: 'PENDING',
        customer_name: customerName,
        customer_email: email,
        payment_method: 'MIDTRANS',
        expired_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      })
    } catch { /* non-critical */ }

    return NextResponse.json({
      success: true,
      token: snapData.token,
      redirectUrl: snapData.redirect_url,
      orderId,
    })
  } catch (error: any) {
    console.error('[Midtrans Unverified] Error:', error)
    return NextResponse.json({ error: 'Gagal membuat transaksi' }, { status: 500 })
  }
}
