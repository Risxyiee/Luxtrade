import { NextRequest, NextResponse } from 'next/server'
// Pola intake: tiru /api/contact (validasi + rate limit + honeypot +
// simpan via service role). Bedanya: ini intake Uji Strategi, bukan
// kontak umum.
import { getSupabaseAdminAsync } from '@/lib/supabase-admin-alt'
import { rateLimitByEmail } from '@/lib/rate-limit'
import { callLLM } from '@/lib/ai-llm'
import { sendDiscordNotification } from '@/lib/discord'

/**
 * POST /api/backtest-request — intake rules Uji Strategi (29 Nov 2026).
 *
 * KEPUTUSAN USER 29 Nov 20:32 WIB: rules TIDAK lagi dikirim ke WA pribadi
 * ("kirim rules ke ai aja jangan kesaya diwa ganggu itu", "hapus wa saya
 * disitu"). Alur baru: pembeli isi form di /uji-strategi → AI membaca
 * rules dulu (cek kelengkapan, best-effort) → request tersimpan →
 * lux-agent menjalankan backtest manual (engine Python + Dukascopy) dan
 * mengirim laporan 3–5 hari kerja via email.
 *
 * TIDAK ada tabel baru: request disimpan ke contact_messages (subject
 * '[Uji Strategi] <tier>') — admin inbox sudah menampilkan tabel itu,
 * jadi tidak perlu migrasi Supabase. Tabel khusus backtest_requests
 * adalah cleanup nanti, bukan syarat fitur ini jalan.
 *
 * Body: { email, tier: 'lite'|'pro'|'extra', rules, orderRef?, name?,
 *   website? } ← website = honeypot anti-spam (bot mengisi → pura-pura
 *   sukses, persis /api/contact).
 *
 * AI check: best-effort, TIDAK PERNAH menggagalkan request. Kalau LLM
 * down/timeout, request tetap tersimpan dengan aiCheck: null dan
 * lux-agent mengecek manual seperti biasa.
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const TIERS = ['lite', 'pro', 'extra'] as const
type Tier = (typeof TIERS)[number]

const TIER_LABEL: Record<Tier, string> = {
  lite: 'Lite (gratis 1x)',
  pro: 'PRO (jatah bulanan)',
  extra: 'Tes Tambahan (Rp75.000)',
}

interface AiCheck {
  lengkap: boolean
  kurang: string[]
  catatan: string
}

/** Cek kelengkapan rules via LLM (Groq lewat rantai callLLM). */
async function checkRulesWithAI(rules: string): Promise<AiCheck | null> {
  try {
    const res = await callLLM(
      'Kamu asisten backtest Luxtradee. Tugasmu menilai apakah rules strategi trading berikut cukup lengkap untuk diuji di data historis. Jawab HANYA JSON valid tanpa teks lain: {"lengkap": true/false, "kurang": ["..."], "catatan": "..."}. Lengkap = ada entry, stop loss, take profit, pair, timeframe, dan risk per trade. Kalau ada yang ambigu atau tidak disebut, sebutkan di "kurang". "catatan" maksimal 1 kalimat Bahasa Indonesia.',
      rules.slice(0, 4000),
      300,
      { timeoutMs: 12_000 },
    )
    if (!res?.text) return null
    const cleaned = res.text.replace(/```json|```/g, '').trim()
    const parsed = JSON.parse(cleaned) as Partial<AiCheck>
    if (typeof parsed.lengkap !== 'boolean') return null
    return {
      lengkap: parsed.lengkap,
      kurang: Array.isArray(parsed.kurang) ? parsed.kurang.map(String).slice(0, 6) : [],
      catatan: String(parsed.catatan || '').slice(0, 200),
    }
  } catch {
    return null
  }
}

export async function POST(request: NextRequest) {
  try {
    let body: Record<string, unknown>
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Body JSON tidak valid' }, { status: 400 })
    }

    // Honeypot: bot mengisi field tersembunyi "website" → pura-pura sukses
    if (String(body.website || '')) {
      return NextResponse.json({ success: true, message: 'Rules diterima.' })
    }

    const email = String(body.email || '').trim().toLowerCase()
    const tierRaw = String(body.tier || 'lite').toLowerCase()
    const tier: Tier = (TIERS as readonly string[]).includes(tierRaw) ? (tierRaw as Tier) : 'lite'
    const rules = String(body.rules || '').trim()
    const orderRef = String(body.orderRef || '').trim().slice(0, 200)
    const name = String(body.name || '').trim().slice(0, 100)

    if (!EMAIL_RE.test(email) || email.length > 200) {
      return NextResponse.json({ error: 'Email tidak valid.' }, { status: 400 })
    }
    if (rules.length < 20 || rules.length > 5000) {
      return NextResponse.json({ error: 'Rules wajib 20–5000 karakter.' }, { status: 400 })
    }

    // Rate limit: 3 request per 15 menit per email (sama seperti kontak —
    // tiap request berarti kerja manual, jadi jangan longgar).
    const rl = rateLimitByEmail('backtest-request', email, {
      maxRequests: 3,
      windowMs: 15 * 60 * 1000,
      message: 'Terlalu banyak request terkirim. Tunggu 15 menit.',
    })
    if (rl) return rl

    // AI baca rules dulu (best-effort — gagal = lanjut tanpa check).
    const aiCheck = await checkRulesWithAI(rules)

    const admin = await getSupabaseAdminAsync()
    if (!admin) {
      return NextResponse.json({ error: 'Server configuration error' }, { status: 500 })
    }

    const aiNote = aiCheck
      ? aiCheck.lengkap
        ? '[AI check: rules LENGKAP]'
        : `[AI check: KURANG — ${aiCheck.kurang.join('; ') || 'tidak jelas'}]`
      : '[AI check: dilewati (LLM tidak tersedia)]'

    // Backtest pertama GRATIS — 50 pendaftar PRO pertama (Business plan
    // founder 30 Nov 2026, Bonus 1). Tandai request ini supaya founder bisa
    // menghitung klaimnya (fulfillment manual 3–5 hari kerja, kuota 2/bln
    // TIDAK ditegakkan kode — jadi penanda ini yang jadi hitungannya).
    // Syarat klaim: tier PRO + ini request backtest PERTAMA dari email ini +
    // jumlah user PRO saat ini masih <= 50 (masih dalam 50 pendaftar pertama).
    let freeFirst = false
    if (tier === 'pro') {
      try {
        const { count: proCount } = await admin.from('profiles')
          .select('id', { count: 'exact', head: true })
          .eq('is_pro', true)
        const { data: prior } = await admin.from('contact_messages')
          .select('id')
          .eq('email', email)
          .like('subject', '[Uji Strategi]%')
          .limit(1)
        if ((proCount ?? 999) <= 50 && (!prior || prior.length === 0)) {
          freeFirst = true
        }
      } catch (ffErr) {
        // Gagal cek = anggap bukan klaim gratis (jangan blokir request).
        console.warn('[backtest-request] free-first check failed:', (ffErr as any)?.message)
      }
    }

    const message = [
      `Tier: ${TIER_LABEL[tier]}`,
      freeFirst ? 'Backtest pertama GRATIS (50 pendaftar PRO pertama)' : null,
      orderRef ? `Order ref: ${orderRef}` : null,
      aiNote,
      aiCheck?.catatan ? `Catatan AI: ${aiCheck.catatan}` : null,
      '',
      rules,
    ]
      .filter((x): x is string => x !== null)
      .join('\n')

    const { error: insertErr } = await admin.from('contact_messages').insert({
      name: name || email,
      email,
      subject: `${freeFirst ? '[GRATIS-1] ' : ''}[Uji Strategi] ${TIER_LABEL[tier]}`,
      message,
      user_agent: request.headers.get('user-agent') || '',
    })

    if (insertErr) {
      console.error('[backtest-request] insert failed:', insertErr.code, insertErr.message)
      return NextResponse.json(
        { error: 'Gagal menyimpan request. Coba lagi.' },
        { status: 500 },
      )
    }

    // Notif Discord best-effort (lux-agent yang menjalankan backtest).
    // Tidak pernah menggagalkan request kalau webhook belum diset.
    try {
      await sendDiscordNotification(
        `🧪 [Uji Strategi] ${TIER_LABEL[tier]} — ${email}\n` +
          (orderRef ? `Order: ${orderRef}\n` : '') +
          `${aiNote}\n` +
          rules.slice(0, 800),
      )
    } catch {
      /* abaikan — request sudah tersimpan */
    }

    return NextResponse.json({
      success: true,
      message: 'Rules diterima! Laporan lengkap dikirim via email dalam 3–5 hari kerja.',
      aiCheck,
    })
  } catch (err) {
    console.error('[backtest-request] Error:', err)
    return NextResponse.json({ error: 'Terjadi kesalahan pada server.' }, { status: 500 })
  }
}
