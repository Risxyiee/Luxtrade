import { NextRequest, NextResponse } from 'next/server'
import { createClientForApi } from '@/lib/supabase/server'
import { getMidtransConfig } from '@/lib/payment/midtrans'
import { PRICING, getPlanPrice, type PricingPlan } from '@/lib/pricing'
import { rateLimitByUser } from '@/lib/rate-limit'
import { edgeCrypto } from '@/lib/edge-crypto'
import { getSupabaseAdmin } from '@/lib/supabase-admin-alt'
import { isUserPro } from '@/lib/pro-check'

export const dynamic = 'force-dynamic'

/**
 * POST /api/midtrans/create-transaction
 * 
 * Body: {
 *   plan: 'PRO_30_DAYS' | 'PRO_ANNUAL' | 'PRO_LIFETIME',
 *   promoCode?: string
 * }
 * 
 * Returns: { token, redirectUrl } for Midtrans Snap
 */
export async function POST(request: NextRequest) {
  try {
    // ── 1. Auth check ──────────────────────────────────────────
    const result = await createClientForApi(request)
    const supabase = result.supabase
    if (!supabase) {
      return NextResponse.json({ error: 'Server error' }, { status: 500 })
    }

    const { data: { user }, error: authError } = await supabase.auth.getUser()

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Rate limit: 5 transaction creation attempts per 5 minutes per user
    const rl = rateLimitByUser('create-transaction', user.id, {
      maxRequests: 5,
      windowMs: 5 * 60 * 1000,
      message: 'Terlalu banyak permintaan pembayaran. Tunggu 5 menit.',
    })
    if (rl) return rl

    // ── 2. Check Midtrans config ───────────────────────────────
    const midtransConfig = getMidtransConfig()
    if (!midtransConfig.configured) {
      return NextResponse.json(
        { error: 'Payment gateway not configured. Add MIDTRANS_SERVER_KEY and MIDTRANS_CLIENT_KEY to your .env' },
        { status: 503 }
      )
    }

    // ── 3. Parse body ──────────────────────────────────────────
    const body = await request.json()
    const { plan, promoCode } = body as { plan: PricingPlan; promoCode?: string }

    if (!plan || !['PRO_30_DAYS', 'PRO_ANNUAL', 'PRO_LIFETIME', 'PRO_180_DAYS', 'BACKTEST_EXTRA'].includes(plan)) {
      return NextResponse.json({ error: 'Invalid plan' }, { status: 400 })
    }

    // BACKTEST_EXTRA = one-off 1 tes backtest (Rp75.000). Member PRO yang
    // sudah pakai jatah 2 tes/bulan boleh beli; user non-PRO juga boleh
    // (bayar 1 tes, dapat 1 tes). Bukan langganan — jadi tidak dicek
    // "sudah PRO" dan tidak kena promo/komisi.
    const isBacktestExtra = plan === 'BACKTEST_EXTRA'

    // ── 4. Check if user already PRO ───────────────────────────
    let profile: any = null
    const adminClient = getSupabaseAdmin()
    if (adminClient) {
      const { data } = await adminClient
        .from('profiles')
        .select('full_name, phone')
        .eq('id', user.id)
        .single()
      profile = data
    }
    // Use canonical isUserPro() which checks is_pro + expiry (subscription_until || pro_expiry)
    const alreadyPro = await isUserPro(user.id)
    if (alreadyPro && !isBacktestExtra) {
      return NextResponse.json({ error: 'Akun kamu sudah PRO aktif.' }, { status: 400 })
    }

    // ── 5. Calculate price & duration ──────────────────────────
    let grossAmount = getPlanPrice(plan)
    let durationMonths = isBacktestExtra ? 0 : plan === 'PRO_LIFETIME' ? 60 : plan === 'PRO_ANNUAL' ? 12 : plan === 'PRO_180_DAYS' ? 6 : 1
    let discountPercent = 0

    // ── 5b. Grandfathering (keputusan user 30 Nov 2026: "tetap 49 ribu") ──
    // HANYA untuk yang PERNAH BAYAR sebelum launching founding (30 Nov 2026).
    // Bedakan dari PRO gratis (uji coba 7 hari, bonus referral, promo, aktivasi
    // admin): semua itu TIDAK bayar, jadi TIDAK grandfathered — mereka bayar
    // founding Rp20.000 saat pertama kali beli. Cek lewat payment_orders
    // (status SUCCESS + plan PRO + paid_at/created_at < cutoff), BUKAN lewat
    // user_subscriptions — tabel itu juga diisi grant gratis (bonus referral
    // & promo/apply), jadi tidak bisa bedakan bayar vs gratis. User yang
    // pertama kali langganan sesudah cutoff bayar Rp20.000.
    // Ditaruh SEBELUM validasi promo supaya diskon (kalau ada) dihitung dari
    // harga legacy, bukan dari harga founding.
    if (plan === 'PRO_30_DAYS' && adminClient) {
      try {
        const { data: paidOrders } = await adminClient
          .from('payment_orders')
          .select('paid_at, created_at')
          .eq('user_id', user.id)
          .eq('plan', 'PRO')
          .eq('status', 'SUCCESS')
          .order('created_at', { ascending: true })
          .limit(5)
        const FOUNDING_LAUNCH = new Date('2026-11-30T00:00:00+07:00')
        const paidBeforeLaunch = (paidOrders || []).some((o: { paid_at?: string | null; created_at?: string | null }) => {
          const t = o.paid_at || o.created_at
          return t && new Date(t) < FOUNDING_LAUNCH
        })
        if (paidBeforeLaunch) {
          grossAmount = PRICING.PRO_30_DAYS_LEGACY // Rp49.000 (grandfathered)
        }
      } catch (gfErr) {
        // Gagal cek = anggap user baru (bayar founding). Jangan blokir checkout.
        console.warn('[Midtrans create-transaction] Grandfathering check failed, using founding price:', gfErr)
      }
    }

    // ── 6. Validate promo code (TRADERCEPAT etc.) ──────────────
    // Promo hanya untuk langganan PRO — tidak berlaku untuk tes one-off.
    if (promoCode && !isBacktestExtra) {
      try {
        const normalizedCode = promoCode.trim().toUpperCase()
        let promoResults: any[] = []
        if (adminClient) {
          const { data } = await adminClient
            .from('promo_codes')
            .select('code, discount_percent, duration_months, max_quota, used_quota, is_active, start_date, end_date')
            .eq('code', normalizedCode)
            .limit(1)
          promoResults = data || []
        }

        if (promoResults && promoResults.length > 0) {
          const promo = promoResults[0]
          const now = new Date()
          const isActive = promo.is_active
          const notExpired = !promo.end_date || now <= new Date(promo.end_date)
          const hasStarted = !promo.start_date || new Date(promo.start_date) <= now
          const hasQuota = Number(promo.used_quota) < Number(promo.max_quota)

          if (isActive && notExpired && hasStarted && hasQuota) {
            discountPercent = Number(promo.discount_percent)
            if (promo.duration_months) {
              durationMonths = Number(promo.duration_months)
            }
            grossAmount = Math.round(grossAmount * (1 - discountPercent / 100))
          }
        }
      } catch (promoErr) {
        console.warn('[Midtrans create-transaction] Promo validation failed, proceeding without discount:', promoErr)
      }
    }

    // Minimum Midtrans transaction is 1 IDR
    if (grossAmount < 1) grossAmount = 1

    // ── 7. Build Midtrans parameter ────────────────────────────
    const orderId = `LUX-${plan}-${Date.now()}-${edgeCrypto.randomBytesHex(4).toUpperCase()}`
    const customerName = profile?.full_name || user.user_metadata?.full_name || user.email?.split('@')[0] || 'Customer'
    const customerEmail = user.email || 'unknown@luxtradee.web.id'
    const customerPhone = profile?.phone || user.user_metadata?.phone || '08123456789'

    const planLabel: Record<string, string> = {
      PRO_30_DAYS: 'LuxTradee PRO 30 Hari',
      PRO_ANNUAL: 'LuxTradee PRO Annual',
      PRO_180_DAYS: 'LuxTradee PRO 180 Hari',
      PRO_LIFETIME: 'LuxTradee Lifetime',
      BACKTEST_EXTRA: 'Uji Strategi — Tes Backtest Tambahan',
    }

    interface ItemDetail {
      id: string
      price: number
      quantity: number
      name: string
      category: string
      merchant_name: string
    }

    const itemDetails: ItemDetail[] = [
      {
        id: plan,
        price: grossAmount,
        quantity: 1,
        name: planLabel[plan] || plan,
        category: isBacktestExtra ? 'Backtest' : 'Subscription',
        merchant_name: 'LuxTradee',
      },
    ]

    // If promo applied, add discount as separate item (Midtrans best practice)
    if (discountPercent > 0) {
      const originalPrice = getPlanPrice(plan)
      const discountAmount = originalPrice - grossAmount
      itemDetails.push({
        id: `PROMO-${promoCode}`,
        price: -discountAmount,
        quantity: 1,
        name: `Diskon ${discountPercent}% (${promoCode})`,
        category: 'Discount',
        merchant_name: 'LuxTradee',
      })
    }

    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://luxtradee.web.id'

    const parameter = {
      transaction_details: {
        order_id: orderId,
        gross_amount: grossAmount,
      },
      item_details: itemDetails,
      customer_details: {
        first_name: customerName.split(' ')[0],
        last_name: customerName.split(' ').slice(1).join(' ') || '',
        email: customerEmail,
        phone: customerPhone,
      },
      callbacks: {
        finish: `${baseUrl}/dashboard?payment=finish`,
        error: `${baseUrl}/dashboard?payment=error`,
        pending: `${baseUrl}/dashboard?payment=pending`,
      },
      custom_field1: user.id,
      custom_field2: plan,
      custom_field3: String(durationMonths),
    }

    // ── 8. Create Snap transaction via Midtrans API ────────────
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
      console.error('❌ [Midtrans] Snap API error:', snapRes.status, errText)
      let userMessage = 'Gagal membuat transaksi pembayaran'
      try {
        const errJson = JSON.parse(errText)
        if (errJson.validation_messages) {
          userMessage = `Payment error: ${Array.isArray(errJson.validation_messages) ? errJson.validation_messages.join(', ') : errJson.validation_messages}`
        } else if (errJson.status_message) {
          userMessage = errJson.status_message
        }
      } catch (parseErr) {
        console.warn('[Midtrans create-transaction] Failed to parse Snap error response:', parseErr)
      }
      return NextResponse.json(
        { error: userMessage },
        { status: 500 }
      )
    }

    const snapData = await snapRes.json()

    // ── 9. Save order to DB (Supabase, not Prisma) ─────────────
    try {
      if (adminClient) {
        await adminClient.from('payment_orders').insert({
          user_id: user.id,
          invoice_number: orderId,
          amount: grossAmount,
          plan: plan === 'PRO_LIFETIME' ? 'LIFETIME' : isBacktestExtra ? 'BACKTEST_EXTRA' : 'PRO',
          duration_months: durationMonths,
          status: 'PENDING',
          customer_name: customerName,
          customer_email: customerEmail,
          payment_method: 'MIDTRANS',
          expired_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
        })
      }
    } catch (dbErr) {
      console.warn('[Midtrans create-transaction] Failed to save payment order to DB:', dbErr)
    }

    // ── 10. Consume promo quota if applied ─────────────────────
    // AUDIT 2026-11 FIX: dulu kirim { code, userId } TANPA cookie → apply
    // selalu 401/400 (param salah + tak ter-autentikasi). Sekarang: param
    // sesuai kontrak apply (promoCode + plan) + cookie user diteruskan.
    if (promoCode && discountPercent > 0) {
      try {
        const origin = request.headers.get('origin') || process.env.NEXT_PUBLIC_APP_URL || 'https://luxtradee.web.id'
        await fetch(`${origin}/api/promo/apply`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Cookie': request.headers.get('Cookie') || '',
          },
          body: JSON.stringify({
            promoCode,
            plan: plan === 'PRO_LIFETIME' ? 'LIFETIME' : 'PRO',
          }),
        })
      } catch (consumeErr) {
        console.warn('[Midtrans create-transaction] Failed to consume promo quota:', consumeErr)
      }
    }

    return NextResponse.json({
      success: true,
      token: snapData.token,
      redirectUrl: snapData.redirect_url,
      orderId,
    })
  } catch (error: any) {
    console.error('❌ [Midtrans] Create transaction error:', error)
    return NextResponse.json(
      { error: 'Gagal membuat transaksi' },
      { status: 500 }
    )
  }
}

/**
 * GET /api/midtrans/create-transaction
 * Returns Midtrans config status + client key
 */
export async function GET() {
  const config = getMidtransConfig()
  return NextResponse.json({
    ...config,
    snapUrl: config.clientKey ? (
      process.env.MIDTRANS_IS_PRODUCTION === 'true'
        ? 'https://app.midtrans.com/snap/snap.js'
        : 'https://app.sandbox.midtrans.com/snap/snap.js'
    ) : null,
  })
}