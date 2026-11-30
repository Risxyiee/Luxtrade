import { getSupabaseAdmin } from '@/lib/supabase-admin-alt'

/**
 * Kuota AI gratis: 10x PER BULAN (bukan seumur hidup).
 *
 * DULU: FREE_AI_QUOTA = 10 seumur hidup — counter `ai_free_quota_used`
 * cuma naik, tidak pernah reset. Akibatnya user gratis yang habis 10x
 * kekunci SELAMANYA (tidak pernah balik), padahal UI AITab sudah
 * menjanjikan "10x/bulan". Sekarang: counter reset tiap bulan berjalan
 * (WIB), dicatat di kolom `profiles.ai_free_quota_month` ('YYYY-MM').
 * PRO tetap unlimited. Satu kuota dipakai BERSAMA semua fitur AI:
 * AI chat, auto-jurnal, analyze-screenshot, journal/auto-parse.
 *
 * Kolom `ai_free_quota_month` ditambah lewat POST /api/admin/db-sync
 * (ALTER ... ADD COLUMN IF NOT EXISTS) + migrasi
 * supabase/migrations/20261130_ai_quota_monthly.sql. Sebelum db-sync
 * dijalankan, kode tetap jalan (fail-open + fallback ke hitungan
 * seumur hidup) — tidak memblokir AI.
 *
 * Fail-open: kalau service client tak tersedia, jangan blokir AI — cukup
 * log + perlakukan sebagai belum terlacak (degrade gracefully).
 */
const FREE_AI_QUOTA = 10

/** Bulan berjalan dalam WIB ('YYYY-MM') — user di Indonesia. */
function currentMonthWIB(): string {
  const wib = new Date(Date.now() + 7 * 60 * 60 * 1000)
  return wib.toISOString().slice(0, 7)
}

interface ProfileQuota {
  is_pro: boolean | null
  ai_free_quota_used: number | null
  ai_free_quota_month: string | null
  /** true bila kolom ai_free_quota_month ADA (select 3 kolom sukses).
   * false = kolom belum ada (db-sync belum jalan) -> fallback lifetime. */
  monthColumnExists: boolean
}

async function fetchProfileQuota(userId: string): Promise<ProfileQuota | null> {
  const admin = getSupabaseAdmin()
  if (!admin) {
    console.warn('[ai-quota] Supabase service client tidak tersedia — fail-open')
    return null
  }
  const { data, error } = await admin
    .from('profiles')
    .select('is_pro, ai_free_quota_used, ai_free_quota_month')
    .eq('id', userId)
    .maybeSingle()

  if (!error) {
    const row = (data as ProfileQuota) ?? null
    if (!row) return null
    return { ...row, monthColumnExists: true }
  }

  // Kolom ai_free_quota_month belum ada (db-sync belum dijalankan) →
  // fallback ke 2 kolom lama; month=null = hitungan seumur hidup.
  const fallback = await admin
    .from('profiles')
    .select('is_pro, ai_free_quota_used')
    .eq('id', userId)
    .maybeSingle()
  if (fallback.error) {
    console.warn('[ai-quota] Gagal baca profile:', fallback.error.message)
    return null
  }
  const row = (fallback.data ?? null) as { is_pro: boolean | null; ai_free_quota_used: number | null } | null
  if (!row) return null
  return { is_pro: row.is_pro, ai_free_quota_used: row.ai_free_quota_used, ai_free_quota_month: null, monthColumnExists: false }
}

/**
 * Check if user has free AI quota remaining (bulan berjalan)
 * @param userId - User ID
 * @returns { hasQuota: boolean, remaining: number, requiresUpgrade: boolean }
 */
export async function checkAIQuota(userId: string): Promise<{
  hasQuota: boolean
  remaining: number
  requiresUpgrade: boolean
}> {
  const profile = await fetchProfileQuota(userId)

  if (!profile) {
    // Fail-open: tak terlacak → izinkan (jangan blokir AI karena infra error)
    return { hasQuota: true, remaining: FREE_AI_QUOTA, requiresUpgrade: false }
  }

  // PRO users have unlimited access
  if (profile.is_pro) {
    return { hasQuota: true, remaining: 999, requiresUpgrade: false }
  }

  const current = currentMonthWIB()
  // Kolom bulan BELUM ada (db-sync belum jalan) -> hitungan seumur hidup lama.
  // Kolom ADA + month NULL (user belum pernah pakai kuota bulanan) -> FRESH (0),
  // bukan lifetime — supaya user lama yang dulu habis 10x langsung dapat 10x
  // baru di bulan berjalan, bukan kekunci selamanya (jebakan 30 Nov 2026).
  // Kolom ADA + month == current -> counter bulan ini.
  // Kolom ADA + month != current -> bulan berganti -> 0 (reset).
  const used = !profile.monthColumnExists
    ? (profile.ai_free_quota_used || 0)
    : (profile.ai_free_quota_month === null || profile.ai_free_quota_month !== current
      ? 0
      : (profile.ai_free_quota_used || 0))
  const remaining = Math.max(0, FREE_AI_QUOTA - used)

  return {
    hasQuota: remaining > 0,
    remaining,
    requiresUpgrade: remaining === 0,
  }
}

/**
 * Increment AI quota usage for free user (bulan berjalan)
 * @param userId - User ID
 * @returns success or false
 */
export async function incrementAIQuota(userId: string): Promise<boolean> {
  try {
    const profile = await fetchProfileQuota(userId)

    if (!profile) return true // fail-open: tak bisa melacak, jangan blokir
    if (profile.is_pro) return true // PRO users don't need quota tracking

    const admin = getSupabaseAdmin()
    if (!admin) return true

    const current = currentMonthWIB()
    const used = profile.ai_free_quota_used || 0

    /* FIX race (audit #21): update kondisional atomik — baris hanya ter-update
       bila kuota masih di bawah limit (atau belum pernah diisi/NULL). Bila 0
       baris ter-update → kuota sudah habis / diambil request paralel → false.
       Dulu: read-then-write absolut → request paralel saling menimpa dan
       kuota bisa dilampaui. Nilai absolut (used+1) tetap aman karena guard. */

    // Bulan berganti (atau bulan belum pernah dicatat) → reset ke 1 + set bulan.
    if (profile.ai_free_quota_month !== current) {
      const { data, error } = await admin
        .from('profiles')
        .update({ ai_free_quota_used: 1, ai_free_quota_month: current })
        .eq('id', userId)
        .or(`ai_free_quota_month.is.null,ai_free_quota_month.neq.${current}`)
        .select('id')
      if (!error) {
        if (data && data.length > 0) return true
        // 0 baris = request paralel sudah reset duluan → baca ulang lalu
        // increment biasa (bulan sekarang sudah current).
        const fresh = await fetchProfileQuota(userId)
        if (!fresh || fresh.is_pro) return true
        if (fresh.ai_free_quota_month !== current) return false
        return incrementSameMonthCount(admin, userId, current, fresh.ai_free_quota_used || 0)
      }
      // Error update (kemungkinan kolom bulan belum ada) → fallback ke
      // increment lama (hanya used, tanpa bulan).
      console.warn('[incrementAIQuota] Reset bulanan gagal, fallback lifetime:', error.message)
      return incrementLifetime(admin, userId, used)
    }

    return incrementSameMonthCount(admin, userId, current, used)
  } catch (error) {
    console.error('[incrementAIQuota] Error:', error)
    return false
  }
}

/** used+1 di bulan berjalan, guard atomik used < 10 + bulan masih current. */
async function incrementSameMonthCount(
  admin: NonNullable<ReturnType<typeof getSupabaseAdmin>>,
  userId: string,
  current: string,
  used: number,
): Promise<boolean> {
  const { data, error } = await admin
    .from('profiles')
    .update({ ai_free_quota_used: used + 1 })
    .eq('id', userId)
    .eq('ai_free_quota_month', current)
    .or(`ai_free_quota_used.is.null,ai_free_quota_used.lt.${FREE_AI_QUOTA}`)
    .select('id')
  if (error) {
    console.error('[incrementAIQuota] Gagal update:', error.message)
    return false
  }
  if (!data || data.length === 0) {
    console.warn('[incrementAIQuota] Kuota sudah penuh (guard atomik menolak)')
    return false
  }
  return true
}

/** Fallback lama (kolom bulan belum ada): used+1, guard used < 10. */
async function incrementLifetime(
  admin: NonNullable<ReturnType<typeof getSupabaseAdmin>>,
  userId: string,
  used: number,
): Promise<boolean> {
  const { data, error } = await admin
    .from('profiles')
    .update({ ai_free_quota_used: used + 1 })
    .eq('id', userId)
    .or(`ai_free_quota_used.is.null,ai_free_quota_used.lt.${FREE_AI_QUOTA}`)
    .select('id')
  if (error) {
    console.error('[incrementAIQuota] Gagal update (fallback):', error.message)
    return false
  }
  return !!data && data.length > 0
}

/**
 * Get remaining AI quota for user (bulan berjalan)
 * @param userId - User ID
 * @returns remaining quota
 */
export async function getRemainingAIQuota(userId: string): Promise<number> {
  const { remaining } = await checkAIQuota(userId)
  return remaining
}

/**
 * Get AI quota info for display (bulan berjalan)
 * @param userId - User ID
 * @returns { total: number, used: number, remaining: number, isPro: boolean }
 */
export async function getAIQuotaInfo(userId: string): Promise<{
  total: number
  used: number
  remaining: number
  isPro: boolean
}> {
  const profile = await fetchProfileQuota(userId)

  if (!profile) {
    return { total: FREE_AI_QUOTA, used: 0, remaining: FREE_AI_QUOTA, isPro: false }
  }

  if (profile.is_pro) {
    return { total: 999, used: 0, remaining: 999, isPro: true }
  }

  const current = currentMonthWIB()
  const used = profile.ai_free_quota_month === null
    ? (profile.ai_free_quota_used || 0)
    : (profile.ai_free_quota_month === current ? (profile.ai_free_quota_used || 0) : 0)
  const remaining = Math.max(0, FREE_AI_QUOTA - used)

  return {
    total: FREE_AI_QUOTA,
    used,
    remaining,
    isPro: false,
  }
}
