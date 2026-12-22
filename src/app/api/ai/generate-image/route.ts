import { NextRequest, NextResponse } from 'next/server'
import { rateLimitByUser } from '@/lib/rate-limit'
import { generateImageWithZAI } from '@/lib/zai-image'
import { createClientForApi } from '@/lib/supabase/server'
import { isUserPro } from '@/lib/pro-check'

export async function POST(request: NextRequest) {
  try {
    // Auth check
    const result = await createClientForApi(request)
    const supabase = result.supabase
    if (!supabase) {
      return NextResponse.json({ error: 'Server configuration error' }, { status: 500 })
    }
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Rate limit per user (audit 22 Des 2026, pola ai/chat 10/menit):
    // cegah satu akun menghabiskan kuota/biaya provider AI via loop.
    const rl = rateLimitByUser('ai-generate-image', user.id, {
      maxRequests: 5,
      windowMs: 60_000,
      message: 'Terlalu banyak permintaan AI. Tunggu sebentar.',
    })
    if (rl) return rl

    const pro = await isUserPro(user.id)
    if (!pro) {
      return NextResponse.json({
        error: 'Fitur ini hanya untuk pengguna PRO. Upgrade ke PRO untuk akses!',
        code: 'PRO_REQUIRED',
        requiresUpgrade: true
      }, { status: 403 })
    }

    const { prompt, size = '1024x1024' } = await request.json()

    if (!prompt) {
      return NextResponse.json(
        { error: 'Prompt is required' },
        { status: 400 }
      )
    }

    const imageUrl = await generateImageWithZAI(prompt, { size })

    return NextResponse.json({
      success: true,
      image: imageUrl
    })
  } catch (error: any) {
    console.error('[AI /generate-image] Error:', error)
    return NextResponse.json(
      { error: 'Failed to generate image' },
      { status: 500 }
    )
  }
}