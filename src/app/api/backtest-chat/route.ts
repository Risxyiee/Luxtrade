import { NextRequest, NextResponse } from 'next/server'
import { rateLimitByEmail } from '@/lib/rate-limit'
import { callGeminiOnly, callLLM, type ConversationTurn } from '@/lib/ai-llm'

/**
 * POST /api/backtest-chat — chat penyusun strategi Uji Strategi.
 *
 * KEPUTUSAN USER 30 Nov 2026 19:38 WIB: bikinin chat Gemini di
 * /uji-strategi — user ngobrol sama Gemini (bukan form sekali kirim),
 * Gemini nanya yang kurang satu-satu sampai lengkap, begitu pas user
 * kirim buat diuji. Alasan: gate form (422) menolak rules yang ambigu
 * — mis. "stop loss di bawah swing terakhir" ditolak Gemini karena
 * definisi swing-nya tidak jelas (terverifikasi live 30 Nov 19:38).
 * Di chat, ambiguitas itu diselesaikan lewat tanya-jawab, bukan
 * penolakan.
 *
 * Alur: frontend kirim riwayat chat → Gemini (callGeminiOnly, kunci
 * Gemini yang SUDAH ada — TIDAK butuh API key baru) membalas JSON
 * { reply, lengkap, kurang, terstruktur } → frontend tampilkan reply
 * sebagai pesan chat. Kalau lengkap=true, frontend tampilkan ringkasan
 * + tombol kirim, yang memanggil /api/backtest-request seperti biasa
 * (gate 422 tetap jadi otoritas akhir — chat hanya membantu menyusun).
 *
 * Stateless: riwayat dikirim tiap request (maks 12 pesan terakhir),
 * tidak ada tabel baru. Rate limit 10 pesan / 15 menit per email
 * (ngobrol butuh beberapa putaran — lebih longgar dari form 3/15 mnt).
 *
 * Body: { email, messages: [{ role: 'user'|'assistant', text }] }
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

interface ChatMsg {
  role: 'user' | 'assistant'
  text: string
}

interface StructuredRules {
  pair: string | null
  timeframe: string | null
  entry: string | null
  stopLoss: string | null
  takeProfit: string | null
  riskPerTrade: string | null
  extra: string | null
}

const SYSTEM_PROMPT =
  'Kamu asisten backtest Luxtradee di chat. Tugasmu membantu user menyusun rules strategi trading sampai LENGKAP untuk diuji di data historis. Yang wajib ada (6): pair, timeframe, entry, stop loss, take profit, risk per trade. ' +
  'Aturan: (1) Tanya SATU hal yang kurang dalam satu waktu, singkat (maks 2 kalimat), Bahasa Indonesia, ramah. (2) Kalau user memberi jawaban yang ambigu (misal "di bawah swing terakhir" tanpa definisi, atau "target profit lumayan" tanpa angka), tanyakan definisi/angkanya — JANGAN ditebak, JANGAN diloloskan. (3) JANGAN mengarang nilai apa pun — yang tidak disebut user isi null. (4) Kalau semua 6 sudah ada dan jelas, tandai lengkap=true dan isi "terstruktur" selengkap mungkin. ' +
  'Jawab HANYA JSON valid tanpa teks lain: {"reply": "...", "lengkap": true/false, "kurang": ["..."], "terstruktur": {"pair": "..."/null, "timeframe": "..."/null, "entry": "..."/null, "stopLoss": "..."/null, "takeProfit": "..."/null, "riskPerTrade": "..."/null, "extra": "..."/null}, "catatan": "..."}. ' +
  '"reply" adalah pesan chat yang dilihat user — kalau belum lengkap, reply berisi pertanyaan berikutnya (satu saja); kalau lengkap, reply berisi ringkasan singkat rules + ajakan menekan tombol kirim. "kurang" berisi nama elemen yang masih kurang/ambigu, maksimal 6. "catatan" maksimal 1 kalimat.'

export async function POST(request: NextRequest) {
  try {
    let body: Record<string, unknown>
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Body JSON tidak valid' }, { status: 400 })
    }

    const email = String(body.email || '').trim().toLowerCase()
    if (!EMAIL_RE.test(email) || email.length > 200) {
      return NextResponse.json({ error: 'Email tidak valid.' }, { status: 400 })
    }

    const rawMsgs = Array.isArray(body.messages) ? body.messages : []
    const messages: ChatMsg[] = rawMsgs
      .filter(
        (m): m is Record<string, unknown> =>
          !!m && typeof m === 'object' && (m.role === 'user' || m.role === 'assistant') && typeof m.text === 'string',
      )
      .map((m) => ({ role: m.role as 'user' | 'assistant', text: String(m.text).trim().slice(0, 1000) }))
      .filter((m) => m.text.length > 0)
      .slice(-12)
    if (messages.length === 0 || messages[messages.length - 1].role !== 'user') {
      return NextResponse.json({ error: 'Kirim minimal 1 pesan.' }, { status: 400 })
    }

    // Rate limit: 10 pesan per 15 menit per email.
    const rl = rateLimitByEmail('backtest-chat', email, {
      maxRequests: 10,
      windowMs: 15 * 60 * 1000,
      message: 'Terlalu banyak pesan. Tunggu 15 menit.',
    })
    if (rl) return rl

    const turns: ConversationTurn[] = messages.map((m) => ({
      role: m.role === 'assistant' ? ('assistant' as const) : ('user' as const),
      content: m.text,
    }))

    // Gemini utama; kalau Google overload/kuota (503/429, kejadian
    // 22 Des 2026 chat mati total), jatuh ke rantai AI gratis
    // (Groq/OpenRouter, Mortera berbayar dilewati) supaya fitur
    // tidak pernah mati hanya karena satu provider tumbang.
    let res = await callGeminiOnly(SYSTEM_PROMPT, turns, 600, 15_000)
    if (!res?.text) {
      res = await callLLM(SYSTEM_PROMPT, turns, 600, { skipMortera: true, timeoutMs: 20_000 })
    }
    if (!res?.text) {
      return NextResponse.json(
        { error: 'AI lagi tidak tersedia. Coba lagi sebentar, atau isi form langsung di bawah.' },
        { status: 503 },
      )
    }
    const cleaned = res.text.replace(/```json|```/g, '').trim()
    let parsed: {
      reply?: unknown
      lengkap?: unknown
      kurang?: unknown
      terstruktur?: Partial<StructuredRules> | null
      catatan?: unknown
    }
    try {
      parsed = JSON.parse(cleaned)
    } catch {
      return NextResponse.json(
        { error: 'AI menjawab di luar format. Coba kirim ulang pesannya.' },
        { status: 502 },
      )
    }
    const reply = typeof parsed.reply === 'string' && parsed.reply.trim() ? parsed.reply.trim().slice(0, 1000) : null
    if (!reply || typeof parsed.lengkap !== 'boolean') {
      return NextResponse.json(
        { error: 'AI menjawab di luar format. Coba kirim ulang pesannya.' },
        { status: 502 },
      )
    }
    const t = parsed.terstruktur && typeof parsed.terstruktur === 'object' ? parsed.terstruktur : null
    const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 500) : null)
    return NextResponse.json({
      reply,
      lengkap: parsed.lengkap,
      kurang: Array.isArray(parsed.kurang) ? parsed.kurang.map(String).slice(0, 6) : [],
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
      catatan: String(parsed.catatan || '').slice(0, 200),
    })
  } catch (err) {
    console.error('[backtest-chat] Error:', err)
    return NextResponse.json({ error: 'Terjadi kesalahan pada server.' }, { status: 500 })
  }
}
