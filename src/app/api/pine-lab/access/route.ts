/**
 * ============================================================
 * GET /api/pine-lab/access — cek gate + kuota tier untuk halaman /pine-lab
 * ============================================================
 * 401 = belum login; 200 = boleh (semua user login, 7 Des 2026).
 * quotas: null = tanpa batas (PRO).
 * ============================================================
 */

import { NextRequest, NextResponse } from 'next/server'
import { requirePineLab } from '@/lib/pine-lab/access'
import { PINE_LAB_CONFIG } from '@/lib/pine-lab/config'
import {
  activeScriptLimitFor,
  countSignalsThisWeek,
  getPineLabTier,
  signalLimitFor,
  totalScriptLimitFor,
} from '@/lib/pine-lab/limits'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const gate = await requirePineLab(request)
  if (gate instanceof NextResponse) return gate
  const { user, admin } = gate
  const tier = await getPineLabTier(user.id, user.email)
  const signalsUsedThisWeek = await countSignalsThisWeek(admin, user.id)
  return NextResponse.json({
    allowed: true,
    email: gate.user.email,
    tier,
    quotas: {
      maxActiveScripts: activeScriptLimitFor(tier),
      maxTotalScripts: totalScriptLimitFor(tier),
      maxManualRunsPerHour: PINE_LAB_CONFIG.MAX_MANUAL_RUNS_PER_HOUR,
      maxSourceKb: PINE_LAB_CONFIG.MAX_SOURCE_KB,
      signalsUsedThisWeek,
      signalsPerWeek: signalLimitFor(tier),
    },
    symbols: PINE_LAB_CONFIG.ALLOWED_SYMBOLS,
  })
}
