import { NextRequest, NextResponse } from 'next/server'
// Pola intake: tiru /api/contact (validasi + rate limit + honeypot +
// simpan via service role). Bedanya: ini intake Uji Strategi, bukan
// kontak umum.
import { getSupabaseAdminAsync } from '@/lib/supabase-admin-alt'
import { rateLimitByEmail } from '@/lib/rate-limit'
import { callGeminiOnly, callLLM } from '@/lib/ai-llm'
import { sendDiscordNotification } from '@/lib/discord'
import {
  BACKTEST_DEFAULT_SIZE,
  addPendingBacktestJob,
  dispatchToVps,
  getVpsConfig,
  saveBacktestJob,
} from '@/lib/backtest-vps'

/**
 * POST /api/backtest-request — intake rules Uji Strategi (29 Nov 2026).
 *
 * KEPUTUSAN USER 29 Nov 20:32 WIB: rules TIDAK lagi dikirim ke WA pribadi
 * ("kirim rules ke ai aja jangan kesaya diwa ganggu itu", "hapus wa saya
 * disitu"). Alur baru: pembeli isi form di /uji-strategi → AI membaca
 * rules dulu → request tersimpan → lux-agent menjalankan backtest
 * (engine Python + Dukascopy) dan mengirim laporan dalam beberapa
 * menit via email. [KOREKSI 4 Des 2026: dulu "3-5 hari kerja", pipeline
 * kini otomatis — lihat /uji-strategi.]
 *
 * GATE GEMINI (user 30 Nov 19:28 WIB): rules HARUS ditangani Gemini —
 * user isi strategi sampai lengkap, Gemini yang menilai + menstrukturkan,
 * kalau sudah pas BARU dikirim ke VPS. Kalau Gemini bilang KURANG,
 * request DITOLAK (422) dengan daftar yang kurang — tidak disimpan,
 * tidak masuk Discord, user perbaiki lalu kirim ulang. Kalau Gemini
 * down/timeout, request tetap tersimpan dengan aiCheck: null dan
 * lux-agent mengecek manual seperti biasa (jangan blokir user gara-gara
 * AI mati). Rules terstruktur (JSON) ikut disimpan di pesan — itu kontrak
 * yang nanti dimakan engine generik di VPS (scope FULL, rules bebas).
 *
 * TIDAK ada tabel baru: request disimpan ke contact_messages (subject
 * '[Uji Strategi] <tier>') — admin inbox sudah menampilkan tabel itu,
 * jadi tidak perlu migrasi Supabase. Tabel khusus backtest_requests
 * adalah cleanup nanti, bukan syarat fitur ini jalan.
 *
 * Body: { email, tier: 'lite'|'pro'|'extra', rules, orderRef?, name?,
 *   website? } ← website = honeypot anti-spam (bot mengisi → pura-pura
 *   sukses, persis /api/contact).
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const TIERS = ['lite', 'pro', 'extra'] as const
type Tier = (typeof TIERS)[number]

const TIER_LABEL: Record<Tier, string> = {
  lite: 'Lite (gratis 1x)',
  pro: 'PRO (jatah bulanan)',
  extra: 'Tes Tambahan (Rp75.000)',
}

/** Rules terstruktur hasil Gemini — kontrak untuk engine generik VPS.
 *  Nilai "tidak disebut" diisi null, bukan dikarang. extra menampung
 *  filter/aturan lain (sesi, max loss/hari, dll) sebagai teks bebas. */
interface StructuredRules {
  pair: string | null
  timeframe: string | null
  entry: string | null
  stopLoss: string | null
  takeProfit: string | null
  riskPerTrade: string | null
  extra: string | null
}

interface AiCheck {
  lengkap: boolean
  kurang: string[]
  catatan: string
  terstruktur: StructuredRules | null
}

/** Cek kelengkapan + strukturkan rules via GEMINI SAJA (callGeminiOnly).
 *  Lengkap = ada entry, stop loss, take profit, pair, timeframe, dan
 *  risk per trade. Kalau ada yang ambigu atau tidak disebut, sebutkan
 *  di "kurang" — JANGAN menebak isinya. Gagal/parse error → null
 *  (caller jatuh ke jalur manual, bukan memblokir user). */
async function checkRulesWithAI(rules: string): Promise<AiCheck | null> {
  try {
    // Gemini utama; tumbang (overload 503, 22 Des 2026) → rantai AI
    // gratis, supaya request tidak jatuh jalur manual tanpa email.
    let res = await callGeminiOnly(
      'Kamu asisten backtest Luxtradee. Tugasmu: (1) menilai apakah rules strategi trading berikut cukup lengkap untuk diuji di data historis, (2) menstrukturkannya. Jawab HANYA JSON valid tanpa teks lain: {"lengkap": true/false, "kurang": ["..."], "catatan": "...", "terstruktur": {"pair": "..."/null, "timeframe": "..."/null, "entry": "..."/null, "stopLoss": "..."/null, "takeProfit": "..."/null, "riskPerTrade": "..."/null, "extra": "..."/null}}. Lengkap = ada entry, stop loss, take profit, pair, timeframe, dan risk per trade. Kalau ada yang ambigu atau tidak disebut, sebutkan di "kurang" dan isi null di "terstruktur" — JANGAN menebak atau mengarang nilai. "catatan" maksimal 1 kalimat Bahasa Indonesia.',
      rules.slice(0, 4000),
      600,
      12_000,
    )
    if (!res?.text) {
      res = await callLLM(
        'Kamu asisten backtest Luxtradee. Tugasmu: (1) menilai apakah rules strategi trading berikut cukup lengkap untuk diuji di data historis, (2) menstrukturkannya. Jawab HANYA JSON valid tanpa teks lain: {"lengkap": true/false, "kurang": ["..."], "catatan": "...", "terstruktur": {"pair": "..."/null, "timeframe": "..."/null, "entry": "..."/null, "stopLoss": "..."/null, "takeProfit": "..."/null, "riskPerTrade": "..."/null, "extra": "..."/null}}. Lengkap = ada entry, stop loss, take profit, pair, timeframe, dan risk per trade. Kalau ada yang ambigu atau tidak disebut, sebutkan di "kurang" dan isi null di "terstruktur" — JANGAN menebak atau mengarang nilai. "catatan" maksimal 1 kalimat Bahasa Indonesia.',
        rules.slice(0, 4000),
        600,
        { skipMortera: true, timeoutMs: 20_000 },
      )
    }
    if (!res?.text) return null
    const cleaned = res.text.replace(/```json|```/g, '').trim()
    const parsed = JSON.parse(cleaned) as Partial<AiCheck> & { terstruktur?: Partial<StructuredRules> }
    if (typeof parsed.lengkap !== 'boolean') return null
    const t = parsed.terstruktur && typeof parsed.terstruktur === 'object' ? parsed.terstruktur : null
    const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 500) : null)
    return {
      lengkap: parsed.lengkap,
      kurang: Array.isArray(parsed.kurang) ? parsed.kurang.map(String).slice(0, 6) : [],
      catatan: String(parsed.catatan || '').slice(0, 200),
      terstruktur: t
        ? {
            pair: str(t.pair),
            timeframe: str(t.timeframe),
            entry: str(t.entry),
            stopLoss: str(t.stopLoss),
            takeProfit: str(t.takeProfit),
            riskPerTrade: str(t.riskPerTrade),
            extra: str(t.extra),
          }
        : null,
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

    // GATE GEMINI: rules dibaca Gemini dulu. KURANG → tolak (422),
    // jangan simpan, jangan notif Discord — user perbaiki lalu kirim
    // ulang. Gemini down (aiCheck null) → lanjut jalur manual.
    const aiCheck = await checkRulesWithAI(rules)
    if (aiCheck && !aiCheck.lengkap) {
      return NextResponse.json(
        {
          error: 'Rules belum lengkap — lengkapi dulu sebelum dikirim.',
          kurang: aiCheck.kurang,
          aiCheck,
        },
        { status: 422 },
      )
    }

    const admin = await getSupabaseAdminAsync()
    if (!admin) {
      return NextResponse.json({ error: 'Server configuration error' }, { status: 500 })
    }

    const aiNote = aiCheck
      ? '[Gemini: rules LENGKAP — siap kirim VPS]'
      : '[AI check: dilewati (Gemini tidak tersedia)]'

    // Backtest pertama GRATIS — 50 pendaftar PRO pertama (Business plan
    // founder 30 Nov 2026, Bonus 1). Tandai request ini supaya founder bisa
    // menghitung klaimnya (fulfillment otomatis, laporan dalam beberapa
    // menit, kuota 2/bln TIDAK ditegakkan kode — jadi penanda ini yang
    // jadi hitungannya).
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
      aiCheck?.catatan ? `Catatan Gemini: ${aiCheck.catatan}` : null,
      aiCheck?.terstruktur ? `Rules terstruktur (Gemini): ${JSON.stringify(aiCheck.terstruktur)}` : null,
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

    // Dispatch otomatis ke VPS (30 Nov 2026) — HANYA bila Gemini bilang
    // LENGKAP (ada rules terstruktur) DAN secret VPS sudah diset.
    // Best-effort total: gagal dispatch / VPS belum diset = jalur manual
    // seperti biasa (Discord di atas sudah terkirim), request TETAP sukses.
    // Gemini down (aiCheck null) → tidak ada rules terstruktur → manual.
    let dispatchedJobId: string | null = null
    if (aiCheck?.lengkap && aiCheck.terstruktur && getVpsConfig()) {
      try {
        const t = aiCheck.terstruktur
        const rulesSummary = [t.pair, t.timeframe, t.entry]
          .filter((x): x is string => typeof x === 'string' && !!x)
          .join(' · ')
          .slice(0, 200)
        const dispatched = await dispatchToVps(
          aiCheck.terstruktur as unknown as Record<string, unknown>,
          email,
          BACKTEST_DEFAULT_SIZE,
          orderRef || email,
        )
        if (dispatched?.jobId) {
          dispatchedJobId = dispatched.jobId
          await saveBacktestJob({
            jobId: dispatched.jobId,
            email,
            tier,
            rulesSummary: rulesSummary || rules.slice(0, 200),
            createdAt: new Date().toISOString(),
            status: 'queued',
          })
          await addPendingBacktestJob(dispatched.jobId)
        }
      } catch (e) {
        console.warn('[backtest-request] dispatch VPS gagal (manual fallback):', e instanceof Error ? e.message : String(e))
      }
    }

    return NextResponse.json({
      success: true,
      message: dispatchedJobId
        ? 'Rules diterima! Backtest sedang berjalan — laporan lengkap dikirim via email dalam beberapa menit.'
        : 'Rules diterima! Laporan lengkap dikirim via email setelah backtest selesai.',
      aiCheck,
      dispatched: !!dispatchedJobId,
    })
  } catch (err) {
    console.error('[backtest-request] Error:', err)
    return NextResponse.json({ error: 'Terjadi kesalahan pada server.' }, { status: 500 })
  }
}
