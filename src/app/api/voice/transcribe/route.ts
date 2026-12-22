import { NextRequest, NextResponse } from 'next/server'
import { rateLimitByUser } from '@/lib/rate-limit'
import { createClientForApi } from '@/lib/supabase/server'

/**
 * Voice Transcription API
 * Converts audio to text for journal entries
 */

export async function POST(req: Request) {
  try {
    // Auth check
    const { supabase } = await createClientForApi(req as NextRequest)
    if (!supabase) {
      return NextResponse.json({ error: 'Authentication unavailable' }, { status: 503 })
    }
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    // Rate limit per user (audit 22 Des 2026, pola ai/chat 10/menit):
    // cegah satu akun menghabiskan kuota/biaya provider AI via loop.
    const rl = rateLimitByUser('voice-transcribe', user.id, {
      maxRequests: 5,
      windowMs: 60_000,
      message: 'Terlalu banyak permintaan AI. Tunggu sebentar.',
    })
    if (rl) return rl

    const { audio } = await req.json()

    if (!audio) {
      return NextResponse.json(
        { error: 'Audio data is required' },
        { status: 400 }
      )
    }

    // Note: In production, integrate with ASR skill or external service
    // For now, return a placeholder response
    return NextResponse.json({
      success: true,
      transcription: "Voice transcription would be processed here",
      text: "Voice transcription would be processed here",
      note: "Integrate with ASR skill or external service for actual transcription"
    })
  } catch (error: any) {
    // Voice transcribe error
    return NextResponse.json(
      { error: 'Failed to transcribe audio' },
      { status: 500 }
    )
  }
}
