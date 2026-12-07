/**
 * ============================================================
 * pine-lab/limits.ts — TIER FREE/PRO + CAP SINYAL MINGGUAN
 * ============================================================
 * Keputusan Bos 7 Des 2026: user FREE boleh terima sinyal tapi
 * DIBATASI (1 script aktif + 5 sinyal/minggu); PRO BEBAS
 * (script + sinyal tanpa batas).
 *
 *   - Tier PRO = profiles.is_pro (via isUserPro, ada cache 60 dtk
 *     + cek expiry) ATAU email admin (akun Bos — v11 miliknya
 *     tidak boleh kena cap apa pun).
 *   - Sinyal dihitung dari pine_events_sent (baris tercatat =
 *     sinyal sudah "dipakai" minggu ini, termasuk yang tidak
 *     ke-push karena cap/no-subs — konsisten dgn dedupe).
 *   - Jendela: rolling 7 hari, bukan kalender — adil untuk semua
 *     user tanpa peduli hari apa mereka daftar.
 *   - countSignalsThisWeek gagal (DB error) = FAIL-OPEN (return 0):
 *     cap adalah aturan bisnis, bukan batas keamanan — notif
 *     pemilik script tidak boleh mati gara-gara query hitung gagal.
 * ============================================================
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { ADMIN_EMAILS } from '@/lib/admin-auth'
import { isUserPro } from '@/lib/pro-check'
import { PINE_LAB_CONFIG } from './config'

export type PineLabTier = 'free' | 'pro'

/** Tier user: 'pro' bila is_pro aktif atau email admin; selain itu 'free'. */
export async function getPineLabTier(userId: string, email?: string | null): Promise<PineLabTier> {
  const em = (email ?? '').toLowerCase().trim()
  if (em && ADMIN_EMAILS.some((a) => a.toLowerCase().trim() === em)) return 'pro'
  return (await isUserPro(userId)) ? 'pro' : 'free'
}

/** Maks script AKTIF — null = tanpa batas (PRO). */
export function activeScriptLimitFor(tier: PineLabTier): number | null {
  return tier === 'pro' ? null : PINE_LAB_CONFIG.FREE_MAX_ACTIVE_SCRIPTS
}

/** Maks TOTAL script — null = tanpa batas (PRO). */
export function totalScriptLimitFor(tier: PineLabTier): number | null {
  return tier === 'pro' ? null : PINE_LAB_CONFIG.MAX_TOTAL_SCRIPTS
}

/** Maks sinyal push per minggu — null = tanpa batas (PRO). */
export function signalLimitFor(tier: PineLabTier): number | null {
  return tier === 'pro' ? null : PINE_LAB_CONFIG.FREE_SIGNALS_PER_WEEK
}

/** Jumlah sinyal user dalam 7 hari terakhir (rolling). */
export async function countSignalsThisWeek(
  admin: SupabaseClient,
  userId: string
): Promise<number> {
  try {
    const since = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString()
    const { count, error } = await admin
      .from('pine_events_sent')
      .select('event_id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .gte('created_at', since)
    if (error) {
      console.warn('[pine-lab/limits] hitung sinyal gagal (fail-open):', error.message)
      return 0
    }
    return count ?? 0
  } catch (e) {
    console.warn('[pine-lab/limits] hitung sinyal error (fail-open):', e)
    return 0
  }
}

/** Murni: bolehkah 1 sinyal lagi di-push? (dipakai cron + webhook). */
export function canPushSignal(tier: PineLabTier, usedThisWeek: number): boolean {
  const limit = signalLimitFor(tier)
  if (limit === null) return true
  return usedThisWeek < limit
}
