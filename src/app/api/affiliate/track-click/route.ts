import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin-alt'

// POST /api/affiliate/track-click — catat 1 klik link referral (beacon publik).
// Dipanggil fire-and-forget oleh SourceCapture (1x per sesi tab) kalau URL
// membawa ?ref=KODE. Selalu jawab 200 — jangan pernah ganggu pengunjung.
// Kode tidak dikenal / tabel belum ada (migrasi belum jalan) → abaikan diam-diam.
export async function POST(request: NextRequest) {
  try {
    const { code } = (await request.json().catch(() => ({}))) as { code?: unknown }
    const refCode = typeof code === 'string' ? code.trim().toUpperCase() : ''
    if (!refCode || !/^[A-Z0-9_-]{3,32}$/.test(refCode)) {
      return NextResponse.json({ ok: true })
    }
    const admin = getSupabaseAdmin()
    if (!admin) return NextResponse.json({ ok: true })
    // Hanya catat kalau kode memang milik seorang affiliate.
    const { data: aff } = await admin.from('affiliates').select('id').eq('referral_code', refCode).maybeSingle()
    if (!aff) return NextResponse.json({ ok: true })
    await admin.from('affiliate_clicks').insert({ referral_code: refCode })
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ ok: true })
  }
}
