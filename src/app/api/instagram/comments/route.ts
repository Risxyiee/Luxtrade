import { NextRequest, NextResponse } from 'next/server'
import { getCronAdmin } from '@/lib/cron-supabase'
import {
  getIgConfig,
  listRecentMedia,
  fetchMediaComments,
  replyToComment,
} from '@/lib/instagram'

/**
 * /api/instagram/comments — Baca + balas komen IG @luxtradee (untuk Sinta).
 *
 * GET  ?limit=5  → 5 media terbaru + komen-komennya (baca saja).
 * POST { commentId, message } → balas satu komen dengan pesan itu.
 *
 * Auth: CRON_SECRET (Bearer) — sama seperti rute cron lain. Sinta
 * (ceo-agent) memanggil rute ini dengan secret yang sama.
 *
 * Baca komen: izin instagram_basic (token sudah punya).
 * Balas komen: butuh izin instagram_manage_comments di token — kalau
 * belum ada, POST balik error izin yang jelas (baca tetap jalan).
 */
export const dynamic = 'force-dynamic'

function isAuthorized(request: NextRequest): boolean {
  const authHeader = request.headers.get('authorization') || ''
  const cronSecret = process.env.CRON_SECRET || ''
  return Boolean(cronSecret) && authHeader === `Bearer ${cronSecret}`
}

export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const url = new URL(request.url)
  const limit = Math.max(1, Math.min(10, Number(url.searchParams.get('limit') || 5) || 5))

  const admin = await getCronAdmin()
  if (!admin) {
    return NextResponse.json({ ok: false, error: 'Supabase admin tidak tersedia' }, { status: 500 })
  }
  const cfg = await getIgConfig(admin)
  if (!cfg) {
    return NextResponse.json({ ok: false, error: 'Konfigurasi IG tidak ditemukan' })
  }

  const media = await listRecentMedia(cfg, limit)
  const items = []
  for (const m of media) {
    const comments = await fetchMediaComments(cfg, m.id).catch(() => [])
    items.push({ ...m, comments })
  }
  return NextResponse.json({ ok: true, items })
}

export async function POST(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const body = (await request.json().catch(() => ({}))) as { commentId?: string; message?: string }
  const commentId = String(body.commentId || '').trim()
  const message = String(body.message || '').trim()
  if (!commentId || !message) {
    return NextResponse.json({ ok: false, error: 'commentId dan message wajib diisi' }, { status: 400 })
  }

  const admin = await getCronAdmin()
  if (!admin) {
    return NextResponse.json({ ok: false, error: 'Supabase admin tidak tersedia' }, { status: 500 })
  }
  const cfg = await getIgConfig(admin)
  if (!cfg) {
    return NextResponse.json({ ok: false, error: 'Konfigurasi IG tidak ditemukan' })
  }

  const rep = await replyToComment(cfg, commentId, message)
  if (!rep.ok) {
    return NextResponse.json({ ok: false, error: rep.error || 'Gagal membalas komen' })
  }
  return NextResponse.json({ ok: true, replyId: rep.replyId })
}
