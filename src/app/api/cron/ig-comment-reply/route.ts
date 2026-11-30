import { NextRequest, NextResponse } from 'next/server'
import { getCronAdmin } from '@/lib/cron-supabase'
import {
  getIgConfig,
  resolveIgUserId,
  getIgUsername,
  listRecentMedia,
  fetchMediaComments,
  replyToComment,
} from '@/lib/instagram'

/**
 * GET/POST /api/cron/ig-comment-reply — Auto-balas komen IG @luxtradee.
 *
 * User 30 Nov 2026: komen "PANDUAN" di TikTok/IG harus dibalas manual dari
 * HP — capek. IG bisa otomatis: token Graph API @luxtradee sudah punya
 * izin baca komen (instagram_basic); balas butuh instagram_manage_comments
 * (kalau token belum ada izin itu, balas gagal dengan error izin yang
 * jelas — baca tetap jalan, dan user tinggal bikin token baru).
 *
 * Alur tiap jalan: ambil 5 media terbaru → baca komennya → komen yang
 * mengandung kata kunci (PANDUAN / PDF, tanpa peduli huruf besar-kecil)
 * dan BELUM dibalas akun sendiri → balas dengan link artikel panduan.
 * Dedup: agent_kv `ig-replied:<comment-id>` + cek balasan yang sudah ada
 * dari username akun sendiri.
 *
 * TANPA slot cron baru (Workers Free penuh 5 trigger). Numpang slot
 * 5-menit (FAST_5MIN di worker-entry.ts) dan mengunci sendiri: jalan
 * maksimal 1x per 15 menit via agent_kv `ig-comment-reply:last-run`.
 * Di luar itu langsung return (no-op). Best-effort: gagal baca/balas
 * tidak pernah menggagalkan cron lain.
 *
 * Auth: CRON_SECRET (Bearer) — sama seperti rute cron lain.
 * Manual: GET/POST dengan ?dry=true (tanpa auth) untuk lihat apa yang
 * AKAN dibalas, tanpa benar-benar membalas.
 */
export const dynamic = 'force-dynamic'

const ARTICLE_URL = 'https://luxtradee.web.id/blog/membangun-strategi-trading-yang-teruji'
const KEYWORDS = ['panduan', 'pdf']
const REPLY_MESSAGE =
  `Panduan gratisnya di sini ya 👉 ${ARTICLE_URL} — di artikelnya ada tombol Download PDF Gratis.`

const MIN_INTERVAL_MS = 15 * 60 * 1000
const LAST_RUN_KEY = 'ig-comment-reply:last-run'

async function kvGet(admin: any, key: string): Promise<string | null> {
  try {
    const { data } = await admin.from('agent_kv').select('value').eq('key', key).maybeSingle()
    return data?.value != null ? String(data.value) : null
  } catch {
    return null
  }
}

async function kvSet(admin: any, key: string, value: string): Promise<void> {
  try {
    await admin.from('agent_kv').upsert({ key, value }, { onConflict: 'key' })
  } catch {
    // Dedup best-effort — gagal simpan bukan fatal
  }
}

function matchesKeyword(text: string): boolean {
  const t = text.toLowerCase()
  return KEYWORDS.some((k) => t.includes(k))
}

export async function GET(request: NextRequest) {
  return handleIgCommentReply(request)
}

export async function POST(request: NextRequest) {
  return handleIgCommentReply(request)
}

async function handleIgCommentReply(request: NextRequest) {
  const url = new URL(request.url)
  const isDry = url.searchParams.get('dry') === 'true'
  const authHeader = request.headers.get('authorization') || ''
  const cronSecret = process.env.CRON_SECRET || ''
  const isCron = cronSecret && authHeader === `Bearer ${cronSecret}`
  if (!isCron && !isDry) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const admin = await getCronAdmin()
  if (!admin) {
    return NextResponse.json({ ok: false, error: 'Supabase admin tidak tersedia' }, { status: 500 })
  }

  // Self-gate: maksimal 1x per 15 menit (kecuali dry-run / manual paksa)
  const force = url.searchParams.get('force') === 'true'
  if (!isDry && !force) {
    const lastRun = await kvGet(admin, LAST_RUN_KEY)
    const lastMs = lastRun ? Number(lastRun) : 0
    if (Number.isFinite(lastMs) && Date.now() - lastMs < MIN_INTERVAL_MS) {
      return NextResponse.json({ ok: true, skipped: 'cooldown-15m' })
    }
  }
  if (!isDry) await kvSet(admin, LAST_RUN_KEY, String(Date.now()))

  const cfg = await getIgConfig(admin)
  if (!cfg) {
    return NextResponse.json({ ok: false, error: 'Konfigurasi IG tidak ditemukan (FACEBOOK_PAGE_ID / FACEBOOK_PAGE_TOKEN)' })
  }
  const igUserId = await resolveIgUserId(cfg)
  if (!igUserId) {
    return NextResponse.json({ ok: false, error: 'Akun IG profesional belum tertaut ke halaman' })
  }
  const ownUsername = (await getIgUsername(cfg)) || ''

  const media = await listRecentMedia(cfg, 5)
  const result: {
    checkedMedia: number
    checkedComments: number
    matched: Array<{ mediaId: string; commentId: string; username: string; text: string }>
    replied: string[]
    skippedAlreadyReplied: number
    errors: string[]
  } = { checkedMedia: media.length, checkedComments: 0, matched: [], replied: [], skippedAlreadyReplied: 0, errors: [] }

  for (const m of media) {
    let comments: Awaited<ReturnType<typeof fetchMediaComments>> = []
    try {
      comments = await fetchMediaComments(cfg, m.id)
    } catch (e) {
      result.errors.push(`baca komen ${m.id}: ${e instanceof Error ? e.message : String(e)}`)
      continue
    }
    result.checkedComments += comments.length

    for (const c of comments) {
      if (!matchesKeyword(c.text)) continue
      // Lewati kalau akun sendiri sudah membalas komen ini
      const alreadyRepliedByUs =
        ownUsername && (c.replies || []).some((r) => r.username.toLowerCase() === ownUsername.toLowerCase())
      if (alreadyRepliedByUs) {
        result.skippedAlreadyReplied++
        continue
      }
      // Dedup via agent_kv (tahan kalau balasan sudah terhapus dari daftar replies)
      const seen = await kvGet(admin, `ig-replied:${c.id}`)
      if (seen) {
        result.skippedAlreadyReplied++
        continue
      }
      result.matched.push({ mediaId: m.id, commentId: c.id, username: c.username, text: c.text.slice(0, 120) })
      if (isDry) continue
      const rep = await replyToComment(cfg, c.id, REPLY_MESSAGE)
      if (rep.ok) {
        result.replied.push(c.id)
        await kvSet(admin, `ig-replied:${c.id}`, '1')
      } else {
        result.errors.push(`balas ${c.id}: ${rep.error || 'gagal'}`)
      }
    }
  }

  return NextResponse.json({ ok: true, dry: isDry, ...result })
}
