import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/api-auth'
import { getSupabaseAdmin } from '@/lib/supabase-admin-alt'
import { rateLimitByUser } from '@/lib/rate-limit'
import { invalidateUserProCache } from '@/lib/pro-check'

// Bonus PRO 7 hari untuk user baru via kode afiliasi VALID — sama seperti
// /api/auth/signup (REFERRAL GANDA SISI). Berlaku juga untuk signup Google:
// callback teruskan kode dari cookie lx_ref ke sini.
const REFERRAL_PRO_BONUS_DAYS = 7

function generateReferralCode(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  let code = 'LUX'
  for (let i = 0; i < 6; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length))
  }
  return code
}

export async function POST(request: NextRequest) {
  try {
    // SECURITY: Require authentication
    const authResult = await requireAuth(request)
    const response = authResult.response
    const user = authResult.user
    if (response) return response

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Rate limit: cukup 10x/menit per user (dipanggil sekali saat onboarding)
    const limited = rateLimitByUser('auth-ensure-profile', user.id, { maxRequests: 10, windowMs: 60_000 })
    if (limited) return limited

    const body = await request.json()
    const { userId, email, fullName, referralCode } = body

    if (!userId) {
      return NextResponse.json(
        { error: 'userId is required' },
        { status: 400 }
      )
    }

    // SECURITY: Only allow creating profile for the authenticated user
    if (userId !== user.id) {
      return NextResponse.json(
        { error: 'Forbidden: cannot create profile for another user' },
        { status: 403 }
      )
    }

    const admin = getSupabaseAdmin()
    if (!admin) {
      return NextResponse.json(
        { error: 'Server not configured' },
        { status: 500 }
      )
    }

    // Check if profile already exists
    const { data: existingProfile, error: findErr } = await admin
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .single()

    if (!findErr && existingProfile) {
      return NextResponse.json({ profile: existingProfile, created: false })
    }

    // ── Referral (Google OAuth, 10 Des) ──
    // Validasi kode terhadap tabel affiliates. Kode tidak valid tetap
    // disimpan di referred_by_code (sama seperti /api/auth/signup);
    // hanya kode VALID yang memicu bonus PRO 7 hari.
    let validatedReferralCode: string | null = null
    let referrerAffiliateUserId: string | null = null
    if (referralCode && typeof referralCode === 'string' && referralCode.trim().length > 0) {
      const normalizedCode = referralCode.trim().toUpperCase()
      try {
        const { data: affiliate, error: affErr } = await admin
          .from('affiliates')
          .select('referral_code, user_id')
          .eq('referral_code', normalizedCode)
          .single()
        if (affErr || !affiliate) {
          console.warn(`[ensure-profile] Referral code "${normalizedCode}" not found in affiliates — saving anyway`)
          validatedReferralCode = normalizedCode
        } else {
          validatedReferralCode = normalizedCode
          referrerAffiliateUserId = (affiliate as any).user_id || null
        }
      } catch (refErr) {
        console.warn('[ensure-profile] Referral validation failed (non-blocking):', refErr)
        validatedReferralCode = normalizedCode
      }
    }

    // Create new profile using Supabase
    const profileData = {
      id: userId,
      email: email || (user?.email || null),
      full_name: fullName || null,
      plan: 'FREE',
      is_pro: false,
      role: 'USER',
      my_referral_code: generateReferralCode(),
      referred_by_code: validatedReferralCode,
      streak_count: 0,
      best_streak: 0,
      achievements: '[]',
    }

    const { data: newProfile, error: createErr } = await admin
      .from('profiles')
      .insert(profileData)
      .single()

    if (createErr) {
      console.error('❌ Failed to create profile:', createErr.message)
      return NextResponse.json(
        { error: 'Failed to create profile' },
        { status: 500 }
      )
    }

    // ── Bonus PRO 7 hari untuk kode afiliasi VALID (non-blocking) ──
    if (referrerAffiliateUserId) {
      try {
        const nowIso = new Date().toISOString()
        const bonusEnd = new Date(Date.now() + REFERRAL_PRO_BONUS_DAYS * 24 * 60 * 60 * 1000)
        bonusEnd.setHours(23, 59, 59, 999)
        const bonusEndIso = bonusEnd.toISOString()

        const { error: bonusSubErr } = await admin.from('user_subscriptions').insert({
          user_id: userId,
          plan: 'PRO',
          status: 'active',
          start_date: nowIso,
          end_date: bonusEndIso,
          created_at: nowIso,
          updated_at: nowIso,
        })
        if (bonusSubErr) throw new Error(`user_subscriptions: ${bonusSubErr.message}`)

        const { error: bonusProfErr } = await admin.from('profiles').update({
          plan: 'PRO',
          is_pro: true,
          subscription_status: 'active',
          pro_status: 'active',
          subscription_until: bonusEndIso,
          pro_expiry: bonusEndIso,
          has_ever_been_pro: true,
          updated_at: nowIso,
        }).eq('id', userId)
        if (bonusProfErr) throw new Error(`profiles: ${bonusProfErr.message}`)

        invalidateUserProCache(userId)

        try {
          await (admin as any).auth.admin.updateUserById(userId, {
            user_metadata: {
              is_pro: true,
              subscription_status: 'active',
              subscription_until: bonusEndIso,
              has_ever_been_pro: true,
              updated_at: nowIso,
            },
          })
        } catch (bonusMetaErr: any) {
          console.warn('[ensure-profile] Bonus auth metadata sync failed (non-critical):', bonusMetaErr?.message?.slice(0, 80))
        }

        console.log(`🎁 [ensure-profile] Referral bonus: ${REFERRAL_PRO_BONUS_DAYS} hari Pro untuk user baru dari afiliasi ${referrerAffiliateUserId}`)
      } catch (bonusErr: any) {
        console.warn('[ensure-profile] Referral Pro bonus gagal (non-blocking):', bonusErr?.message?.slice(0, 100))
      }
    }

    return NextResponse.json({ profile: newProfile, created: true })
  } catch (error: any) {
    console.error('❌ Ensure profile error:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
