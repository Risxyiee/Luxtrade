import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/api-auth'
import { createClientForApi } from '@/lib/supabase/server'
import { createClient } from '@supabase/supabase-js'
import { isUserPro } from '@/lib/pro-check'
import { uploadScreenshot } from '@/lib/extractTradeData'
import { edgeCrypto } from '@/lib/edge-crypto'
import { checkAchievementsAfterTrade } from '@/lib/achievement-checker'
import { geminiVision, isGeminiAvailableAsync } from '@/lib/gemini'
import { buildTradeAndJournalPrompt } from '@/lib/aiml-vision'
import { runInBackground } from '@/lib/background'
import { checkAIQuota, incrementAIQuota } from '@/lib/ai-quota'
import { maybeWarnLossStreak } from '@/lib/loss-streak'

// ==================== AUTH HELPER ====================

async function getClientWithAuth(request: NextRequest) {
  const result = await createClientForApi(request)
  const cookieClient = result.supabase
  const authHeader = request.headers.get('Authorization')
  let bearerClient: ReturnType<typeof createClient> | null = null
  if (authHeader?.startsWith('Bearer ')) {
    const token = authHeader.slice(7)
    bearerClient = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
    )
    ;(bearerClient as any)._bearerToken = token
  }
  return { cookieClient, bearerClient }
}

async function getUserWithSession(request: NextRequest) {
  const { cookieClient, bearerClient } = await getClientWithAuth(request)
  if (!cookieClient) {
    return { user: null, client: null }
  }
  let { data: { user }, error } = await cookieClient.auth.getUser()
  if (user) return { user, client: cookieClient }
  if (bearerClient) {
    const token = (bearerClient as any)._bearerToken
    const result = await bearerClient.auth.getUser(token)
    if (result.data.user) return { user: result.data.user, client: bearerClient }
  }
  return { user: null, client: cookieClient }
}

// ==================== TYPES ====================

interface GeneratedJournal {
  title: string
  content: string
  mood: string
  market_condition: string
  tags: string[]
  setup_type: string
  risk_reward_ratio?: number
}

/** Combined AI response — trade data + journal in one object */
interface CombinedAIResponse {
  symbol?: string
  type?: string
  openPrice?: number
  closePrice?: number
  profitLoss?: number
  openTime?: string
  closeTime?: string
  stopLoss?: number | null
  takeProfit?: number | null
  volume?: number | null
  ticketNumber?: string | null
  journalTitle?: string
  journalContent?: string
  mood?: string
  marketCondition?: string
  tags?: string
  setupType?: string
}

// ==================== IMAGE OPTIMIZATION (no sharp) ====================

/**
 * Convert image to JPEG and resize using Canvas API (built-in, no native deps).
 * Falls back to raw base64 if canvas is unavailable.
 */
async function optimizeImage(bytes: ArrayBuffer): Promise<{ optimizedBase64: string; optimizedBuffer: Uint8Array }> {
  // canvas package not available in serverless/edge — return raw base64 directly
  return {
    optimizedBase64: edgeCrypto.base64EncodeBytes(bytes),
    optimizedBuffer: new Uint8Array(bytes),
  }
}

// ==================== AI CALL WITH RETRY + MODEL FALLBACK ====================

/** Fallback chain — Task 32b (laporan Bos 26 Okt): screenshot 404 membuktikan
 *  Google kini mematikan SELURUH keluarga Gemini 1.5 (1.5-flash polos,
 *  1.5-flash-8b, 1.5-flash-latest — semua "not found for API version v1beta").
 *  Chain lama masih memuat mayat `1.5-flash-8b` → saat 3 bucket pertama kena
 *  429, request jatuh ke model mati dan errornya 404.
 *  Chain baru 100% model hidup + alias `gemini-flash-latest` yang otomatis
 *  menunjuk model flash stabil terbaru (anti-pensiun). Bucket kuota gratis
 *  per model: 2.5-flash 10RPM/250RPD · 2.0-flash 15/200 · 2.5-flash-lite
 *  15/1000 · 2.0-flash-lite 30/1500 · flash-latest mengikuti model yang
 *  ditunjuk. Lapis terakhir: discovery dinamis ListModels (lihat bawah). */
const GEMINI_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.0-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.0-flash-lite',
  'gemini-flash-latest',
]

function isRetryableAIError(err: any): boolean {
  const msg = String(err?.message || '').toLowerCase()
  return (
    msg.includes('429') || msg.includes('quota') || msg.includes('rate') ||
    msg.includes('timeout') || msg.includes('timed out') ||
    msg.includes('503') || msg.includes('overloaded') || msg.includes('unavailable') ||
    msg.includes('fetch failed') || msg.includes('network') || msg.includes('internal error')
  )
}

type AIErrorKind = 'notfound' | 'quota' | 'other'

/** Klasifikasi error per model — dipakai untuk policy retry DAN supaya
 *  error akhir jujur: 404 model mati tidak boleh ditutupi label kuota. */
function classifyAIError(err: any): AIErrorKind {
  const msg = String(err?.message || '').toLowerCase()
  if (
    msg.includes('404') ||
    msg.includes('not found') ||
    msg.includes('is not supported for generatecontent') ||
    msg.includes('not found for api version')
  ) {
    return 'notfound'
  }
  if (msg.includes('429') || msg.includes('quota') || msg.includes('rate')) return 'quota'
  return 'other'
}

interface ModelFailure { model: string; kind: AIErrorKind; message: string }

/**
 * Task 32b — peluru terakhir anti-404 selamanya: kalau SEMUA model statis
 * gagal, Google ditanya langsung "model mana yang masih hidup?" via
 * ListModels, lalu model hidup yang belum dicoba dicoba otomatis.
 * Deprecation berikutnya tidak akan lagi mematikan auto-jurnal.
 */
async function discoverLiveGeminiModels(
  log: (emoji: string, msg: string) => void
): Promise<string[]> {
  try {
    const { getGeminiApiKeyResolved } = await import('@/lib/gemini')
    const key = await getGeminiApiKeyResolved()
    if (!key) return []
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?pageSize=100&key=${key}`,
      { signal: AbortSignal.timeout(8000) }
    )
    if (!res.ok) {
      log('⚠️', `ListModels discovery gagal: HTTP ${res.status}`)
      return []
    }
    const data: any = await res.json()
    const names: string[] = (data?.models || [])
      .filter((m: any) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m: any) => String(m.name || '').replace(/^models\//, ''))
      .filter((n: string) => /^gemini-/.test(n))
      // buang model non-teks (image/tts/audio/embedding dll) + keluarga mati 8b
      .filter((n: string) => !/(tts|image|audio|embedding|aqa|learnlm|gemma|veo|imagen|live|-8b)/.test(n))
    // Preferensi: flash dulu, versi stabil dulu, lite sesudahnya, pro belakangan
    const score = (n: string) => {
      let s = 0
      if (!n.includes('flash')) s += 20
      if (/preview|exp|\d{2}-\d{2}/.test(n)) s += 10
      if (n.includes('lite')) s += 4
      if (n.includes('latest')) s -= 2
      return s
    }
    return names.sort((a, b) => score(a) - score(b)).slice(0, 4)
  } catch (e: any) {
    log('⚠️', `ListModels discovery error: ${e?.message || e}`)
    return []
  }
}

/**
 * Call Gemini vision with per-model retry + cross-model fallback + dynamic
 * discovery. Fixes the production fast-500: quota (429) / transient Google
 * errors fail in ~300ms — a short backoff retry, a second model (different
 * quota bucket) and finally ListModels discovery rescue most failures.
 * Setiap kegagalan dicatat (model + jenis) supaya error akhir JUJUR:
 * 429 kuota vs 404 model mati tidak lagi saling menutupi (Task 31/32b).
 */
async function callGeminiWithRetry(
  prompt: string,
  base64Image: string,
  mimeType: string,
  log: (emoji: string, msg: string) => void
): Promise<string> {
  const failures: ModelFailure[] = []

  const tryModels = async (models: string[], maxAttempts: number): Promise<string | null> => {
    for (const model of models) {
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          log('🤖', `Gemini vision call: model=${model} attempt=${attempt}`)
          return await geminiVision(prompt, base64Image, mimeType, {
            model,
            temperature: 0.1,
            maxTokens: 4096,
            // FORCE valid JSON output + disable thinking:
            // gemini-2.5-flash has thinking ON by default; thinking tokens count
            // against maxOutputTokens and were truncating/emptying the JSON text
            // (root cause of "auto-jurnal tidak mengembalikan JSON").
            responseMimeType: 'application/json',
            thinkingBudget: 0,
            timeoutMs: attempt === 1 ? 40000 : 30000,
          })
        } catch (err: any) {
          const kind = classifyAIError(err)
          const retryable = isRetryableAIError(err)
          log('⚠️', `Gemini ${model} attempt ${attempt} FAILED (${kind}): ${err.message} (retryable=${retryable})`)
          failures.push({ model, kind, message: String(err?.message || String(err)) })
          if (!retryable) break // model mati (404) / error permanen → model berikutnya
          if (attempt < maxAttempts) await new Promise(r => setTimeout(r, 1500))
        }
      }
    }
    return null
  }

  // 1) Chain statis — 100% model hidup (lihat GEMINI_MODELS di atas)
  const staticResult = await tryModels(GEMINI_MODELS, 2)
  if (staticResult !== null) return staticResult

  // 2) Discovery dinamis — tanya Google model hidup yang belum dicoba
  log('🔎', `Semua ${GEMINI_MODELS.length} model statis gagal — minta daftar model hidup via ListModels...`)
  const discovered = (await discoverLiveGeminiModels(log)).filter(m => !GEMINI_MODELS.includes(m))
  if (discovered.length) {
    log('🧬', `Model hidup tambahan ditemukan: ${discovered.join(', ')} — mencoba...`)
    const dynamicResult = await tryModels(discovered, 1)
    if (dynamicResult !== null) return dynamicResult
  }

  // 3) Semua gagal → lempar error rangkuman jujur per model
  const last = failures[failures.length - 1]
  const summary = failures
    .map(f => `${f.model} [${f.kind === 'quota' ? 'kuota 429' : f.kind === 'notfound' ? 'mati 404' : f.kind}]`)
    .join(', ')
  const summaryErr: any = new Error(
    `Semua model AI gagal dicoba (${summary}). Pesan terakhir Google: ${last?.message ?? 'unknown'}`
  )
  summaryErr.code = 'ALL_MODELS_FAILED'
  summaryErr.failures = failures
  throw summaryErr
}

/**
 * Close truncated JSON by appending missing quotes/brackets (depth-based scan).
 * Last-resort rescue when the model output got cut mid-JSON.
 */
function closeTruncatedJson(s: string): string {
  let inString = false
  let escape = false
  const stack: string[] = []
  for (const ch of s) {
    if (escape) { escape = false; continue }
    if (ch === '\\') { escape = true; continue }
    if (ch === '"') { inString = !inString; continue }
    if (inString) continue
    if (ch === '{' || ch === '[') stack.push(ch)
    else if (ch === '}' || ch === ']') stack.pop()
  }
  let out = s
  if (out.endsWith(',') || out.endsWith(':')) out = out.slice(0, -1)
  if (inString) out += '"'
  while (stack.length) {
    out += stack.pop() === '{' ? '}' : ']'
  }
  return out
}

/**
 * Robust AI JSON extraction — handles markdown fences, leading/trailing prose,
 * trailing commas, and truncated JSON. Returns null only if nothing parses.
 */
export function extractAndRepairJson<T = Record<string, unknown>>(raw: string): T | null {
  if (!raw || !raw.trim()) return null
  const text = raw.trim()

  const candidates: string[] = [text]
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fence?.[1]?.trim()) candidates.push(fence[1].trim())
  const greedy = text.match(/\{[\s\S]*\}/)
  if (greedy) candidates.push(greedy[0])

  for (const cand of candidates) {
    try { return JSON.parse(cand) as T } catch { /* try next */ }
  }

  const base = (greedy?.[0] || fence?.[1] || text).trim()
  const repaired: string[] = [
    base.replace(/,\s*([}\]])/g, '$1'),            // trailing commas
    closeTruncatedJson(base.replace(/,\s*([}\]])/g, '$1')), // + truncation closure
  ]
  for (const cand of repaired) {
    try { return JSON.parse(cand) as T } catch { /* try next */ }
  }
  return null
}

// ==================== MAIN API ====================

export const dynamic = 'force-dynamic'

export async function POST(request: NextRequest) {
  const t0 = performance.now()

  const log = (emoji: string, msg: string) => {
    const elapsed = ((performance.now() - t0) / 1000).toFixed(1)
    console.log(`${emoji} [AutoJournal ${elapsed}s] ${msg}`)
  }

  try {
    log('🚀', 'POST /api/auto-journal — request received')

    // ── STEP 1: Auth ──
    log('🔐', 'Checking authentication...')
    let user: any = null
    let client: any = null
    try {
      const authResult = await getUserWithSession(request)
      user = authResult.user
      client = authResult.client
    } catch (err: any) {
      log('⛔', `AUTH step crashed: ${err.message}`)
      return NextResponse.json(
        { error: 'Gagal memverifikasi sesi login', detail: err.message, details: err.message, step: 'auth' },
        { status: 500 }
      )
    }
    if (!user) {
      log('⛔', 'AUTH FAILED')
      return NextResponse.json(
        { error: 'Unauthorized', detail: 'Tidak ada session login. Coba logout lalu login ulang.', step: 'auth' },
        { status: 401 }
      )
    }
    log('✅', `Auth OK: userId=${user.id}, email=${user.email}`)

    // ── STEP 2: PRO check ──
    log('💎', 'Checking PRO status...')
    let pro: boolean
    try {
      pro = await isUserPro(user.id)
    } catch (err: any) {
      log('⛔', `PRO CHECK CRASHED: ${err.message}`)
      return NextResponse.json(
        { error: 'PRO check gagal', detail: err.message, step: 'pro_check' },
        { status: 500 }
      )
    }

    // ── STEP 2b: FEATURE FLAG "TOGGLE_FREE_FEATURES" (Task 34 — Putri CFO) ──
    // Human-in-the-Loop: Putri mengusulkan disable saat kuota AI kritis →
    // CEO ACC di Antrean Eksekusi → flag agent_kv 'feature:auto_journal:disabled'
    // → free user ditolak sopan DI SINI (efek nyata), PRO tetap jalan penuh.
    try {
      const sbUrl2 = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/$/, '')
      /* agent_kv dikunci dari client sejak migrasi 027 (REVOKE anon) — baca
         flag wajib service_role; pakai anon dibalas 401 → flag tak pernah
         terbaca (fail-open diam-diam). */
      const srvKey2 = process.env.SUPABASE_SERVICE_ROLE_KEY || ''
      if (sbUrl2 && srvKey2 && !pro) {
        const fRes = await fetch(
          `${sbUrl2}/rest/v1/agent_kv?select=value&key=eq.${encodeURIComponent('feature:auto_journal:disabled')}&limit=1`,
          { headers: { apikey: srvKey2, Authorization: `Bearer ${srvKey2}` }, signal: AbortSignal.timeout(5000) }
        )
        if (fRes.ok) {
          const fRows = (await fRes.json()) as { value?: string }[]
          if (String(fRows?.[0]?.value || '') === '1') {
            log('⛔', 'Feature flag aktif: auto-jurnal gratis dinonaktifkan (kuota) — Putri CFO + ACC CEO')
            return NextResponse.json(
              {
                error: 'Fitur auto-jurnal gratis sedang dinonaktifkan sementara (kuota AI terbatas). Coba lagi nanti, atau upgrade ke PRO untuk akses penuh.',
                code: 'FEATURE_DISABLED',
                hint: 'Keputusan resmi: usulan Putri (CFO) telah di-ACC CEO lewat Antrean Eksekusi.',
                step: 'feature_flag',
              },
              { status: 503 }
            )
          }
        }
      }
    } catch { /* flag tidak boleh menjatuhkan auto-jurnal */ }

    /* Akun pemilik (OWNER_EMAIL, default luxtradee@gmail.com) selalu boleh —
       Bos harus bisa tes produk sendiri tanpa harus jadi PRO. */
    const ownerEmail = (process.env.OWNER_EMAIL || 'luxtradee@gmail.com').toLowerCase().trim()
    const isOwner = String(user.email || '').toLowerCase().trim() === ownerEmail

    /* Kuota AI bulanan (10x/bulan, dipakai bersama AI chat + analyze-screenshot):
       DULU free user langsung 403 PRO_REQUIRED (0x gratis) — tapi jalur tamu
       (/api/journal/auto-parse) tanpa batas, jadi pagarnya bocor. Sekarang
       free user boleh pakai selama kuota bulan ini masih ada; habis → 403
       QUOTA_EXCEEDED (upgrade). PRO/owner unlimited. Feature flag di atas
       tetap jadi rem darurat (flag aktif → free tetap ditolak). */
    if (!pro && !isOwner) {
      const q = await checkAIQuota(user.id)
      if (!q.hasQuota) {
        log('⛔', `User is NOT PRO + kuota AI bulan ini habis`)
        return NextResponse.json(
          {
            error: 'Kuota AI gratis bulan ini habis (10x/bulan). Upgrade ke PRO untuk akses unlimited!',
            code: 'QUOTA_EXCEEDED',
            requiresUpgrade: true,
            step: 'quota',
          },
          { status: 403 }
        )
      }
      log('✅', `User free, kuota AI bulan ini sisa ${q.remaining}x`)
    } else {
      log('✅', 'User is PRO')
    }

    // ── STEP 3: Parse form data ──
    log('📂', 'Parsing form data...')
    let formData: FormData
    try {
      formData = await request.formData()
    } catch (err: any) {
      log('⛔', `FormData parse error: ${err.message}`)
      return NextResponse.json(
        { error: 'Gagal membaca file upload', detail: err.message, step: 'form_parse' },
        { status: 400 }
      )
    }

    const imageFile = formData.get('image') as File
    if (!imageFile) {
      log('⛔', 'No image file in FormData')
      return NextResponse.json(
        { error: 'File gambar tidak ditemukan. Pastikan field upload bernama "image".', step: 'form_parse' },
        { status: 400 }
      )
    }
    log('📷', `Image received: ${imageFile.name}, ${imageFile.size} bytes, type=${imageFile.type || 'unknown'}`)

    // ── STEP 3b: Extract & validate account_id ──
    const accountId = formData.get('account_id') as string | null
    if (!accountId) {
      log('⛔', 'No account_id provided')
      return NextResponse.json(
        { error: 'Pilih akun trading terlebih dahulu sebelum auto-journal.', step: 'validation' },
        { status: 400 }
      )
    }
    log('✅', `account_id: ${accountId}`)

    // ── STEP 3c: Extract language preference ──
    const rawLang = (formData.get('language') as string | null)?.toLowerCase()
    const lang: 'id' | 'en' = rawLang === 'en' ? 'en' : 'id'
    log('🌐', `Journal language: ${lang}`)

    // ── STEP 4: HEIC check ──
    const fileName = imageFile.name.toLowerCase()
    const fileType = (imageFile.type || '').toLowerCase()
    const isHeic = fileName.endsWith('.heic') || fileName.endsWith('.heif')
      || fileType === 'image/heic' || fileType === 'image/heif'
      || fileType.includes('heic') || fileType.includes('heif')
    if (isHeic) {
      log('⛔', 'HEIC format detected — rejected')
      return NextResponse.json({
        error: 'Format HEIC/HEIF belum didukung. Silakan screenshot ulang atau export foto sebagai JPEG/PNG sebelum upload.',
        code: 'HEIC_NOT_SUPPORTED',
        step: 'heic_check',
      }, { status: 400 })
    }

    // ── STEP 5: Image optimization (NO sharp — uses canvas or raw fallback) ──
    log('🔧', 'Optimizing image...')
    const t1 = performance.now()
    const bytes = await imageFile.arrayBuffer()
    const { optimizedBase64: base64Image, optimizedBuffer } = await optimizeImage(bytes)
    log('✅', `Image optimized in ${(performance.now() - t1).toFixed(0)}ms, base64=${base64Image.length} chars`)

    // ── STEP 6: Fetch trading account for broker_gmt_offset ──
    log('🌐', 'Fetching trading account for broker_gmt_offset...')
    if (!client) {
      return NextResponse.json({ error: 'Server configuration error' }, { status: 500 })
    }
    const { data: tradingAccount } = await client
      .from('trading_accounts')
      .select('broker_gmt_offset')
      .eq('id', accountId)
      .single()
    const gmtOffset = tradingAccount?.broker_gmt_offset ?? 0
    log('✅', `broker_gmt_offset: ${gmtOffset}`)

    // ── STEP 7: AI call (retry + model fallback) ──
    log('🤖', 'Starting AI vision call (Gemini)...')
    const t2 = performance.now()
    let aiResultText: string
    try {
      if (!(await isGeminiAvailableAsync())) {
        log('⛔', 'GEMINI_API_KEY not configured')
        return NextResponse.json(
          { error: 'API key AI belum dikonfigurasi (GEMINI_API_KEY). Hubungi admin.', step: 'ai_call' },
          { status: 500 }
        )
      }
      const prompt = buildTradeAndJournalPrompt(lang)
      aiResultText = await callGeminiWithRetry(
        prompt,
        base64Image,
        imageFile.type || 'image/jpeg',
        log
      )
    } catch (err: any) {
      log('⛔', `AI call FAILED after ${(performance.now() - t2).toFixed(0)}ms: ${err.message}`)
      /* Task 32b: callGeminiWithRetry mencatat kegagalan tiap model
         (err.failures). Rangkuman jujur: 429 = kuota sementara, 404 = model
         dipensiunkan - keduanya tidak saling menutupi (warisan Task 31). */
      const failures: ModelFailure[] | undefined = err?.failures
      if (failures && failures.length > 0) {
        const kinds = new Set(failures.map(f => f.kind))
        const hasQuota = kinds.has('quota')
        const hasNotFound = kinds.has('notfound')
        const breakdown = failures
          .map(f => `${f.model} (${f.kind === 'quota' ? 'kuota 429' : f.kind === 'notfound' ? 'model mati 404' : f.message.slice(0, 100)})`)
          .join(' | ')
        if (hasNotFound && !hasQuota) {
          // Semua model yang dicoba 404 - JANGAN disamarkan sebagai kuota
          return NextResponse.json(
            {
              error: `Model AI tidak tersedia (404 Not Found). Pesan asli Google: ${failures[failures.length - 1].message}`,
              code: 'MODEL_NOT_FOUND',
              detail: breakdown,
              details: breakdown,
              hint: 'Semua model di daftar sudah tidak ada di Google dan discovery otomatis gagal. Coba lagi nanti.',
              step: 'ai_call',
            },
            { status: 404 }
          )
        }
        if (hasQuota) {
          const mixed = hasNotFound
          return NextResponse.json(
            {
              error: mixed
                ? `Semua model AI sudah dicoba - ${breakdown}. Yang 429 berarti kuota sementara habis; yang 404 modelnya sudah dipensiunkan Google.`
                : 'Kuota AI sedang penuh. Tunggu 1-2 menit lalu coba lagi.',
              code: mixed ? 'ALL_MODELS_FAILED' : 'QUOTA_EXHAUSTED',
              detail: breakdown,
              details: breakdown,
              hint: 'Coba lagi dalam 1-2 menit (batas per menit) atau besok (batas harian).',
              step: 'ai_call',
            },
            { status: 429 }
          )
        }
        // hanya error 'other' (mis. API key invalid) -> jatuh ke handler lama di bawah
      }
      const errMsg = String(err?.message || '').toLowerCase()
      /* Fix Task 31: 404 = model Google TIDAK ADA / sudah dipensiunkan
         (mis. gemini-1.5-flash lama) — BUKAN kuota. Wajib dilaporkan dengan
         pesan ASLI Google, jangan ditutupi "Kuota penuh" yang bikin salah
         diagnosa (Bos sempat dikira kuota habis padahal modelnya 404). */
      const isModelNotFound =
        errMsg.includes('404') ||
        errMsg.includes('not found') ||
        errMsg.includes('is not supported for generatecontent') ||
        errMsg.includes('not found for api version')
      const isRateLimit =
        !isModelNotFound &&
        (errMsg.includes('429') || errMsg.includes('quota') || errMsg.includes('rate'))
      if (isModelNotFound) {
        return NextResponse.json(
          {
            error: `Model AI tidak tersedia (404 Not Found). Pesan asli Google: ${err.message}`,
            code: 'MODEL_NOT_FOUND',
            detail: err.message,
            details: err.message,
            hint: 'Model AI Google tidak ditemukan (kemungkinan dipensiunkan). Daftar model auto-jurnal sudah diperbarui otomatis — coba lagi setelah deploy.',
            step: 'ai_call',
          },
          { status: 404 }
        )
      }
      return NextResponse.json(
        {
          error: isRateLimit
            ? 'Kuota AI sedang penuh. Tunggu 1-2 menit lalu coba lagi.'
            : 'AI gagal menganalisis screenshot',
          detail: err.message,
          details: err.message,
          hint: isRateLimit
            ? 'Semua model AI sedang rate-limited. Coba lagi dalam 1-2 menit.'
            : 'Coba lagi dalam 1 menit. Jika terus gagal, hubungi admin.',
          step: 'ai_call',
        },
        { status: isRateLimit ? 429 : 500 }
      )
    }
    log('✅', `AI responded in ${(performance.now() - t2).toFixed(0)}ms via gemini, ${aiResultText.length} chars`)

    // ── STEP 8: Parse AI JSON response (with repair for fences/truncation) ──
    log('📋', 'Parsing AI JSON response...')
    const ai = extractAndRepairJson<CombinedAIResponse>(aiResultText)
    if (!ai) {
      log('⛔', `AI did not return parseable JSON. Raw (first 200): ${aiResultText.slice(0, 200)}`)
      return NextResponse.json(
        { error: 'AI gagal mengembalikan JSON yang valid dari screenshot.', step: 'json_parse', rawPreview: aiResultText.slice(0, 300) },
        { status: 400 }
      )
    }
    log('✅', `JSON parsed OK. symbol=${ai.symbol}, type=${ai.type}, p/l=${ai.profitLoss}`)

    // ── STEP 9: Validate minimum fields ──
    const validFields = [
      ai.symbol, ai.type, ai.openPrice, ai.closePrice,
      ai.profitLoss, ai.openTime, ai.closeTime,
    ].filter(f => f != null).length
    if (validFields < 3) {
      log('⛔', `Only ${validFields} valid fields extracted (need 3+)`)
      return NextResponse.json(
        { error: 'Data trade yang terekstrak tidak cukup. Upload screenshot yang lebih jelas.', validFieldCount: validFields, step: 'validation' },
        { status: 400 }
      )
    }
    log('✅', `Validation passed: ${validFields} fields extracted`)

    // ── STEP 10: Build journal object ──
    const tradeTypeLabel = ai.type === 'sell' ? 'Short' : 'Long'
    const journal: GeneratedJournal = {
      title: ai.journalTitle || (lang === 'id'
        ? `${ai.symbol || 'Trade'} ${tradeTypeLabel} di ${ai.openPrice ?? '?'}`
        : `${ai.symbol || 'Trade'} ${tradeTypeLabel} Entry at ${ai.openPrice ?? '?'}`),
      content: ai.journalContent || (lang === 'id'
        ? `${tradeTypeLabel} ${ai.symbol || 'unknown'}. Entry di ${ai.openPrice ?? '?'}, exit di ${ai.closePrice ?? '?'}. P/L: ${ai.profitLoss ?? 0}.`
        : `${tradeTypeLabel} position on ${ai.symbol || 'unknown'}. Entry at ${ai.openPrice ?? '?'}, exit at ${ai.closePrice ?? '?'}. P/L: ${ai.profitLoss ?? 0}.`),
      mood: ai.mood || 'neutral',
      market_condition: ai.marketCondition || 'ranging',
      tags: ai.tags ? ai.tags.split(',').map(t => t.trim().toLowerCase()).filter(Boolean) : ['trade'],
      setup_type: ai.setupType || '',
    }
    if (!journal.tags.includes('trade')) journal.tags.push('trade')

    if (ai.stopLoss && ai.takeProfit && ai.openPrice) {
      const risk = Math.abs(ai.openPrice - ai.stopLoss)
      const reward = Math.abs((ai.closePrice ?? ai.openPrice) - ai.openPrice)
      journal.risk_reward_ratio = risk > 0 ? reward / risk : 0
    }

    // ── STEP 10b: Calculate session ──
    const openTime = ai.openTime ? new Date(ai.openTime) : new Date()
    const closeTime = ai.closeTime ? new Date(ai.closeTime) : new Date()

    function calculateSession(ot: Date, gmtOff: number): string {
      const utcHour = (ot.getUTCHours() + ot.getUTCMinutes() / 60) - gmtOff
      const normalizedHour = ((utcHour % 24) + 24) % 24
      if (normalizedHour >= 0 && normalizedHour < 7) return 'Asia'
      if (normalizedHour >= 7 && normalizedHour < 15) return 'London'
      if (normalizedHour >= 15 && normalizedHour < 24) return 'New York'
      return 'Unknown'
    }

    const session = calculateSession(openTime, gmtOffset)
    const tradeDuration = Math.round((closeTime.getTime() - openTime.getTime()) / 60000)
    log('✅', `Session: ${session}, Duration: ${tradeDuration}min`)

    // ── STEP 11: Save journal + trade to DB (Supabase) ──
    // Journal FIRST (parent) because trades.linked_journal_id has FK → journal_entries.id
    log('📝', 'Saving journal entry (parent first)...')
    const t4 = performance.now()

    const tradeId = edgeCrypto.randomUUID()
    const journalId = edgeCrypto.randomUUID()
    const userId = user.id

    // 🛡️ Dedup ticket (audit E2E): dulu screenshot sama di-upload 2× →
    // 2 jurnal + 2 trade duplikat (nyecrol statistik & misi). Kalau ticket
    // non-kosong dan sudah pernah dijurnal user ini → tolak SEBELUM
    // membuat apa pun (tidak ada jurnal yatim).
    const ticketNumber = ai.ticketNumber || null
    if (ticketNumber) {
      const { data: dupTrade } = await client
        .from('trades')
        .select('id')
        .eq('user_id', userId)
        .eq('ticket_number', ticketNumber)
        .limit(1)
      if (dupTrade && dupTrade.length > 0) {
        log('⛔', `Duplicate trade ticket ${ticketNumber} — sudah pernah dijurnal`)
        return NextResponse.json(
          { error: 'Trade dengan ticket ini sudah pernah dibuat jurnalnya. Cek daftar jurnal kamu ya.', step: 'duplicate_ticket' },
          { status: 409 }
        )
      }
    }

    const { data: journalRecord, error: journalErr } = await client
      .from('journal_entries')
      .insert([{
        id: journalId,
        user_id: userId,
        title: journal.title,
        content: journal.content,
        mood: journal.mood,
        market_condition: journal.market_condition,
        tags: journal.tags.join(','),
      }])
      .select()
      .single()

    if (journalErr) {
      log('⛔', `Journal create FAILED: ${journalErr.message} (code: ${journalErr.code})`)
      // Provide actionable error for RLS violations
      if (journalErr.code === '42501' || journalErr.message?.includes('row-level security') || journalErr.message?.includes('new row violates')) {
        return NextResponse.json(
          { error: 'Permission denied. Database policy needs updating — run FIX_ALL_TYPE_MISMATCHES.sql di Supabase SQL Editor.', detail: journalErr.message, step: 'journal_db' },
          { status: 403 }
        )
      }
      return NextResponse.json(
        { error: 'Gagal menyimpan journal ke database', detail: journalErr.message, step: 'journal_db' },
        { status: 500 }
      )
    }
    log('✅', `Journal saved: id=${journalId}`)

    // Insert trade (child — references journal via linked_journal_id)
    log('💾', 'Saving trade to database...')

    // Validate & normalize symbol from AI (max 12 chars, uppercase, no spaces)
    const rawSymbol = (ai.symbol || 'UNKNOWN').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12)
    const finalSymbol = rawSymbol.length >= 2 ? rawSymbol : 'UNKNOWN'
    log('🏷️', `Symbol: AI="${ai.symbol}" → normalized="${finalSymbol}"`)

    // Normalize trade type
    const rawType = (ai.type || 'buy').toUpperCase()
    const finalType = rawType === 'SELL' ? 'SELL' : 'BUY'

    // Verify account_id exists before inserting (FK constraint guard)
    const { data: accountExists } = await client
      .from('trading_accounts')
      .select('id')
      .eq('id', accountId)
      .maybeSingle()
    if (!accountExists) {
      log('⛔', `Account ${accountId} not found — FK constraint would fail`)
      return NextResponse.json(
        { error: 'Akun trading tidak ditemukan. Refresh halaman dan pilih akun lain.', detail: `account_id ${accountId} not found`, step: 'trade_db' },
        { status: 400 }
      )
    }

    const { data: tradeRecord, error: tradeErr } = await client
      .from('trades')
      .insert([{
        id: tradeId,
        user_id: userId,
        account_id: accountId,
        symbol: finalSymbol,
        type: finalType,
        open_price: ai.openPrice ?? 0,
        close_price: ai.closePrice ?? 0,
        profit_loss: ai.profitLoss ?? 0,
        open_time: openTime.toISOString(),
        close_time: closeTime.toISOString(),
        stop_loss: ai.stopLoss ?? null,
        take_profit: ai.takeProfit ?? null,
        lot_size: ai.volume ?? 0,
        ticket_number: ai.ticketNumber || null,
        emotion: journal.mood,
        setup_type: journal.setup_type,
        tags: journal.tags.join(','),
        risk_reward_ratio: journal.risk_reward_ratio,
        notes: journal.content,
        session,
        trade_duration: tradeDuration,
        linked_journal_id: journalId,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }])
      .select()
      .single()

    if (tradeErr) {
      log('⛔', `Trade create FAILED: ${tradeErr.message} (code: ${tradeErr.code})`)
      // Provide actionable error messages for common failures
      if (tradeErr.code === '23503') {
        return NextResponse.json(
          { error: 'Akun trading tidak valid. Refresh halaman dan coba lagi.', detail: tradeErr.message, step: 'trade_db' },
          { status: 400 }
        )
      }
      if (tradeErr.code === '42501' || tradeErr.message?.includes('row-level security') || tradeErr.message?.includes('new row violates')) {
        return NextResponse.json(
          { error: 'Permission denied. Run FIX_ALL_TYPE_MISMATCHES.sql di Supabase SQL Editor.', detail: tradeErr.message, step: 'trade_db' },
          { status: 403 }
        )
      }
      return NextResponse.json(
        { error: 'Gagal menyimpan trade ke database', detail: tradeErr.message, step: 'trade_db' },
        { status: 500 }
      )
    }
    log('✅', `Trade saved: id=${tradeId}`)

    log('✅', `DB save total: ${(performance.now() - t4).toFixed(0)}ms`)

    // ── STEP 12: Background tasks (PERF F2: benar-benar background via waitUntil) ──
    // Dulu: Promise.allSettled lalu DI-AWAIT sebelum response → upload screenshot
    // (ratusan KB ke Storage) ikut memblokir user. Sekarang: runInBackground
    // (ctx.waitUntil + fallback dev) — response terbang duluan, upload tetap jalan.
    runInBackground(async () => {
      const [uploadResult, achResult] = await Promise.allSettled([
        (async () => {
          if (optimizedBuffer.length > 0) {
            try {
              const url = await uploadScreenshot(optimizedBuffer, userId)
              const result = await createClientForApi(request)
              const bgClient = result.supabase
              if (bgClient) {
                await bgClient.from('trades').update({ screenshot_url: url }).eq('id', tradeId)
                console.log(`✅ [AutoJournal BG] Screenshot uploaded + linked`)
              }
            } catch (err: any) {
              console.warn(`⚠️ [AutoJournal BG] Screenshot upload failed: ${err.message}`)
            }
          }
        })(),
        (async () => {
          try {
            const achievements = await checkAchievementsAfterTrade(userId)
            if (achievements && achievements.length > 0) {
              console.log(`🏆 [AutoJournal BG] Achievements:`, achievements.map((a: any) => a.key))
            }
          } catch (achErr) {
            console.warn(`⚠️ [AutoJournal BG] Achievement check failed:`, achErr)
          }
        })(),
        // Peringatan loss beruntun (Business plan 30 Nov 2026, Bonus 2 PRO):
        // email sekali sehari saat trade ini adalah loss ke-2 hari ini.
        // PRO + owner saja; free user tidak dapat (ini benefit PRO).
        (async () => {
          if (!(pro || isOwner)) return
          try {
            const result = await createClientForApi(request)
            const bgClient = result.supabase
            if (!bgClient) return
            await maybeWarnLossStreak(bgClient, userId, user.email, ai.profitLoss)
          } catch (err: any) {
            console.warn(`⚠️ [AutoJournal BG] Loss-streak check failed:`, err.message)
          }
        })(),
      ])
      if (uploadResult.status === 'rejected') console.warn('[AutoJournal BG] upload task rejected')
      if (achResult.status === 'rejected') console.warn('[AutoJournal BG] achievement task rejected')
    })

    const totalTime = ((performance.now() - t0) / 1000).toFixed(2)
    log('🏁', `SUCCESS — total time: ${totalTime}s`)

    const responseData = {
      success: true,
      data: {
        trade: tradeRecord,
        journal: journalRecord,
        timing: {
          totalMs: Math.round(performance.now() - t0),
          aiProvider: 'gemini',
        }
      },
      message: 'Auto-journal created successfully!'
    }

    // Kuota AI bulanan: parse BERHASIL kena 1x (free user saja; PRO/owner tidak).
    if (!pro && !isOwner) {
      await incrementAIQuota(user.id)
    }

    // PERF (F2): response TIDAK menunggu background tasks lagi —
    // runInBackground sudah mendaftarkan task ke ctx.waitUntil di atas.
    return NextResponse.json(responseData)

  } catch (error: any) {
    const totalTime = ((performance.now() - t0) / 1000).toFixed(2)
    console.error(`❌ [AutoJournal ${totalTime}s] UNHANDLED ERROR:`, error)
    console.error(`❌ [AutoJournal] Error stack:`, error?.stack)
    return NextResponse.json(
      {
        error: 'Failed to create auto-journal',
        // Surface the real cause so the client toast shows WHY it failed
        detail: error?.message || String(error),
        details: error?.message || String(error),
        step: 'unhandled',
        timing: { totalMs: Math.round(performance.now() - t0) }
      },
      { status: 500 }
    )
  }
}