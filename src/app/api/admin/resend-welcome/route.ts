import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin-auth'
import { getSupabaseAdmin } from '@/lib/supabase-admin-alt'
import { sendProWelcome } from '@/lib/pro-welcome'

/**
 * POST /api/admin/resend-welcome — kirim ulang sambutan PRO (email + push)
 * ke satu user. Dipakai dari Admin Panel, mis. untuk user yang sudah PRO
 * sebelum fitur sambutan ada (tidak dapat sambutan otomatis).
 * Body: { userId: string }
 */
export async function POST(request: NextRequest) {
  try {
    const { error: authError } = await requireAdmin(request)
    if (authError) return authError

    const body = await request.json()
    const { userId } = body as { userId?: string }
    if (!userId) {
      return NextResponse.json({ error: 'userId is required' }, { status: 400 })
    }

    const admin = getSupabaseAdmin()
    if (!admin) {
      return NextResponse.json({ error: 'Server not configured — missing Supabase service role key' }, { status: 500 })
    }

    const { data: profile } = await admin
      .from('profiles')
      .select('email, full_name, plan, subscription_until')
      .eq('id', userId)
      .single()

    if (!profile?.email) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    const planName = profile.plan === 'LIFETIME' ? 'PRO Lifetime' : 'PRO'
    const welcome = await sendProWelcome({
      admin,
      userId,
      email: profile.email as string,
      name: profile.full_name as string | null,
      planName,
      validUntilIso: (profile.subscription_until as string | null) || null,
    })

    return NextResponse.json({
      success: true,
      emailSent: welcome.emailSent,
      pushSent: welcome.pushSent,
      isAffiliate: welcome.isAffiliate,
      error: welcome.error || null,
    })
  } catch (error) {
    console.error('❌ [resend-welcome] Error:', error)
    return NextResponse.json(
      { error: 'Failed to resend welcome', details: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    )
  }
}
