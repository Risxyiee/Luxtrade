/**
 * ============================================================
 * pine-lab/access.ts — GERBANG PINE LAB (spek item 2 & 7)
 * ============================================================
 * 7 Des 2026 — Pine Lab DIBUKA untuk SEMUA user login (keputusan
 * Bos: Free boleh pakai dgn batas, PRO bebas). Flag `pine_lab`
 * manual via SQL SUDAH TIDAK dipakai — jangan seed lagi.
 * Pembatasnya sekarang TIER (lib/pine-lab/limits.ts), bukan flag.
 *
 * SEMUA route pine-lab WAJIB lewat sini:
 *   const gate = await requirePineLab(request)
 *   if (gate instanceof NextResponse) return gate
 *   const { user, admin } = gate
 * ============================================================
 */

import { NextRequest, NextResponse } from 'next/server'
import { getAuthenticatedUser } from '@/lib/api-auth'
import { getSupabaseAdmin } from '@/lib/supabase-admin-alt'
import type { User, SupabaseClient } from '@supabase/supabase-js'

export interface PineLabGate {
  user: User
  /** Service-role client (bypass RLS) — SELALU filter .eq('user_id', user.id). */
  admin: SupabaseClient
}

/**
 * Auth saja — semua user login boleh masuk Pine Lab.
 * Mengembalikan NextResponse error (401/500) atau objek gate.
 */
export async function requirePineLab(
  request: NextRequest
): Promise<NextResponse | PineLabGate> {
  const { user } = await getAuthenticatedUser(request)
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized — login dulu.' }, { status: 401 })
  }

  const admin = getSupabaseAdmin()
  if (!admin) {
    return NextResponse.json({ error: 'Server configuration error' }, { status: 500 })
  }

  return { user, admin }
}
