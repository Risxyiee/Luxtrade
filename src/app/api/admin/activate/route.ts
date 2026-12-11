import { NextRequest, NextResponse } from 'next/server'
import { db, isDatabaseAvailable } from '@/lib/db'
import { requireAdmin } from '@/lib/admin-auth'
import { PRICING } from '@/lib/pricing'
import { applyActivationCommission } from '@/lib/affiliate-commission'
import { sendProWelcome } from '@/lib/pro-welcome'
import { createClient } from '@supabase/supabase-js'
import { invalidateUserProCache } from '@/lib/pro-check'

// Commission rates — dynamic from PRICING
const AFFILIATE_COMMISSION_RATE = 0.20 // 20% for recurring PRO
const AFFILIATE_LIFETIME_RATE = 0.15  // 15% one-time for Lifetime

/** Get Supabase admin client (service role, bypasses RLS) */
function getSupabaseAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createClient(url, key)
}

interface ActivateRequestBody {
  userId: string
  planType: 'PRO_30_DAYS' | 'PRO_180_DAYS' | 'PRO_LIFETIME' | 'PRO_ANNUAL'
}

// Map planType to pricing key and duration
function getPlanConfig(planType: string) {
  switch (planType) {
    case 'PRO_30_DAYS':
      return { price: PRICING.PRO_30_DAYS, days: 30, name: 'PRO 30 Hari', commissionRate: AFFILIATE_COMMISSION_RATE }
    case 'PRO_180_DAYS':
      return { price: PRICING.PRO_180_DAYS, days: 180, name: 'PRO 180 Hari', commissionRate: AFFILIATE_COMMISSION_RATE }
    case 'PRO_ANNUAL':
      return { price: PRICING.PRO_ANNUAL, days: 365, name: 'PRO Tahunan', commissionRate: AFFILIATE_COMMISSION_RATE }
    case 'PRO_LIFETIME':
      return { price: PRICING.PRO_LIFETIME, days: 365 * 5, name: 'PRO Lifetime', commissionRate: AFFILIATE_LIFETIME_RATE }
    default:
      return null
  }
}

// POST to activate user subscription
export async function POST(request: NextRequest) {
  try {
    // Auth check
    const { error: authError, user: adminUser } = await requireAdmin(request)
    if (authError) return authError

    const body: ActivateRequestBody = await request.json()
    const { userId, planType } = body

    console.log(`🚀 [ACTIVATE] Admin ${adminUser?.id} activating: userId=${userId}, planType=${planType}`) // PII redacted

    if (!userId || !planType) {
      return NextResponse.json({ error: 'userId and planType are required' }, { status: 400 })
    }

    const planConfig = getPlanConfig(planType)
    if (!planConfig) {
      return NextResponse.json(
        { error: `Invalid planType: ${planType}. Must be PRO_30_DAYS, PRO_180_DAYS, or PRO_LIFETIME` },
        { status: 400 }
      )
    }

    // Calculate subscription end date
    const isLifetime = planType === 'PRO_LIFETIME'
    let subscriptionUntil: string | null = null

    if (isLifetime) {
      subscriptionUntil = new Date(Date.now() + 10 * 365 * 24 * 60 * 60 * 1000).toISOString()
    } else {
      const endDate = new Date()
      endDate.setDate(endDate.getDate() + planConfig.days)
      subscriptionUntil = endDate.toISOString()
    }

    // ============================================
    // FIND USER — profiles table first, then Auth fallback
    // ============================================
    const supabaseAdmin = getSupabaseAdmin()
    if (!supabaseAdmin) {
      return NextResponse.json({ error: 'Server not configured — missing Supabase service role key' }, { status: 500 })
    }

    let userEmail = ''
    let userName = ''

    // Try Supabase profiles table first
    const { data: existingProfile } = await supabaseAdmin
      .from('profiles')
      .select('email, full_name, is_pro, subscription_until')
      .eq('id', userId)
      .single()

    if (existingProfile) {
      userEmail = existingProfile.email || ''
      userName = existingProfile.full_name || ''
    } else {
      // Fallback: get from Supabase Auth
      const { getAdminAuth } = await import('@/lib/supabase-admin-alt')
      const authAdmin = getAdminAuth()
      if (!authAdmin) {
        return NextResponse.json({ error: 'Server not configured — cannot access Auth admin' }, { status: 500 })
      }
      const { data: { user: authUser }, error: authErr } = await authAdmin.getUserById(userId)
      if (authErr || !authUser) {
        return NextResponse.json({ error: 'User not found in profiles or Auth', details: authErr?.message }, { status: 404 })
      }
      userEmail = authUser.email || ''
      userName = authUser.user_metadata?.full_name || authUser.user_metadata?.name || ''

      // Auto-create profile in Supabase profiles table
      console.log(`📝 Auto-creating profile for: ${userEmail}`)
      await supabaseAdmin.from('profiles').upsert({
        id: userId,
        email: userEmail,
        full_name: userName,
        plan: 'FREE',
        is_pro: false,
        subscription_status: 'FREE',
        created_at: authUser.created_at || new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }, { onConflict: 'id' })
    }

    // Sambutan PRO hanya saat transisi Free/kedaluwarsa -> PRO (bukan perpanjangan).
    const wasProActive =
      !!existingProfile?.is_pro &&
      !!existingProfile?.subscription_until &&
      new Date(existingProfile.subscription_until as string) > new Date()

    const { error: updateError } = await supabaseAdmin
      .from('profiles')
      .update({
        subscription_status: 'active',
        is_pro: true,
        plan: 'PRO',
        subscription_until: subscriptionUntil,
        pro_status: 'active',
        pro_expiry: subscriptionUntil,
        has_ever_been_pro: true,
        updated_at: new Date().toISOString()
      })
      .eq('id', userId)

    if (updateError) {
      console.error('❌ Failed to update Supabase profile:', updateError.message)
      return NextResponse.json({ error: 'Failed to update user profile', details: updateError.message }, { status: 500 })
    }

    console.log(`✅ [ACTIVATE] Profiles table updated to PRO for: ${userEmail} (${userId}) until ${subscriptionUntil}`)

    // F2: buang PRO cache — aktivasi admin harus langsung terasa di API user
    invalidateUserProCache(userId)

    // ============================================
    // UPDATE AUTH METADATA (secondary — profiles table is source of truth)
    // ============================================
    try {
      const { getAdminAuth } = await import('@/lib/supabase-admin-alt')
      const authAdmin = getAdminAuth()
      if (authAdmin) {
        // Preserve existing metadata — don't overwrite referral codes, device_id, etc.
        const { data: { user: authUser } } = await authAdmin.getUserById(userId)
        const existingMeta = authUser?.user_metadata || {}

        const { error: metaErr } = await authAdmin.updateUserById(userId, {
          user_metadata: {
            ...existingMeta,
            is_pro: true,
            subscription_status: 'active',
            plan: 'PRO',
            subscription_until: subscriptionUntil,
            has_ever_been_pro: true,
          }
        })
        if (metaErr) {
          console.error(`⚠️ [ACTIVATE] Auth metadata sync failed (non-blocking): ${metaErr.message}`)
        } else {
          console.log(`✅ [ACTIVATE] Auth metadata updated for: ${userEmail}`)
        }
      } else {
        console.warn(`⚠️ [ACTIVATE] getAdminAuth() returned null — Auth metadata NOT updated`)
      }
    } catch (metaErr) {
      console.error('⚠️ [ACTIVATE] Auth metadata sync error (non-blocking):', metaErr)
    }

    // ============================================
    // UPDATE PRISMA PROFILE (if DB available, non-blocking)
    // ============================================
    if (isDatabaseAvailable()) {
      try {
        // Try update first
        try {
          await db.profile.update({
            where: { id: userId },
            data: {
              plan: 'PRO',
              is_pro: true,
              subscription_until: subscriptionUntil ? new Date(subscriptionUntil) : null,
              proExpiry: subscriptionUntil ? new Date(subscriptionUntil) : null,
              hasEverBeenPro: true,
              updatedAt: new Date(),
            }
          })
        } catch (prismaUpdateErr) {
          console.warn('[admin/activate] Prisma profile update failed, creating new:', prismaUpdateErr)
          // Profile might not exist in Prisma yet — create it
          try {
            await db.profile.create({
              data: {
                id: userId,
                email: existingProfile?.email || userEmail,
                full_name: existingProfile?.full_name || userName,
                plan: 'PRO',
                is_pro: true,
                subscription_until: subscriptionUntil ? new Date(subscriptionUntil) : null,
                proExpiry: subscriptionUntil ? new Date(subscriptionUntil) : null,
                hasEverBeenPro: true,
              }
            })
          } catch (createErr) {
            console.error('⚠️ Prisma profile sync failed (non-blocking):', createErr)
          }
        }
      } catch (prismaErr) {
        console.error('⚠️ Prisma profile sync error (non-blocking):', prismaErr)
      }
    }

    // ============================================
    // COMMISSION — UNIFIKASI (lib bersama): ledger affiliate_referrals
    // + dedupe dobel-jalur + saldo affiliates & profiles konsisten.
    // ============================================
    const commissionAmount = Math.round(planConfig.price * planConfig.commissionRate)
    let commissionDetail = ''

    try {
      const commission = await applyActivationCommission(supabaseAdmin, {
        userId,
        planType,
        planName: planConfig.name,
        price: planConfig.price,
        commissionRate: planConfig.commissionRate,
        subscriptionUntil: subscriptionUntil || new Date().toISOString(),
      })
      commissionDetail = commission.detail || ''
      console.log(`✅ [ACTIVATE] Commission result: paid=${commission.paid}, skipped=${commission.skipped || '-'}, ledger=${commission.ledger ?? '-'}, detail=${commissionDetail}`)
    } catch (commissionError) {
      console.error('❌ Commission update error (non-blocking):', commissionError)
    }

    // ── Sambutan PRO (email + push) — hanya transisi ke PRO, best-effort ──
    if (!wasProActive) {
      const welcome = await sendProWelcome({
        admin: supabaseAdmin,
        userId,
        email: userEmail,
        name: userName,
        planName: planConfig.name,
        validUntilIso: subscriptionUntil,
      })
      console.log(`📬 [ACTIVATE] Sambutan PRO: email=${welcome.emailSent}, push=${welcome.pushSent}, affiliator=${welcome.isAffiliate}`)
    }

    return NextResponse.json({
      success: true,
      message: `${userEmail} berhasil diaktifkan ke ${planConfig.name}!`,
      planType,
      subscription_until: subscriptionUntil,
      commission: commissionAmount,
    })
  } catch (error) {
    console.error('❌ Error activating subscription:', error)
    return NextResponse.json(
      { error: 'Failed to activate subscription', details: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    )
  }
}