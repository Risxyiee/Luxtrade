import { NextRequest, NextResponse } from 'next/server'
import { getSecret } from '@/lib/server/secrets'
import { getSupabaseAdmin } from '@/lib/server/supabase-admin'
import { getSupabaseUser } from '@/lib/server/supabase'
import { pushToUser } from '@/lib/server/push'
import { getPineLabTier, canPushSignal } from '@/lib/pine-lab/limits'
import { makeEventId } from '@/lib/server/pine-cron'

export const runtime = 'nodejs'

/* POST /api/webhooks/v11-signal — terima sinyal realtime dari cBot v11.
 * Dipakai cBot (VPS) untuk tiap event lifecycle: SIGNAL (setup
 * terkonfirmasi, pending dipasang) / ENTRY (posisi kebuka) / SL_HIT /
 * TP_HIT / CLOSE. Payload:
 *   { script_id, time, event, direction, symbol, timeframe, signal_time,
 *     entry, sl, tp, title, message, price, source }
 * Secret: header x-webhook-secret = PINE_WEBHOOK_SECRET (sama seperti
 * /api/webhooks/pine-signal — tidak ada secret baru).
 *
 * Event disimpan ke public.trade_signals (dedupe per user+script+event_id),
 * lalu dipush ke pemilik script — kecuali script tidak aktif atau jatah
 * sinyal mingguan Free sudah habis (aturan yang sama seperti Pine Lab:
 * Free 5 sinyal / 7 hari, PRO tanpa batas).
 *
 * JANGAN ubah validasi/secret tanpa mengubah cBot juga (source:
 * ~/workspace/trading-backtest/ctrader-build/LuxtradeV11Universal/).
 */

const ALLOWED_EVENTS = new Set(['SIGNAL', 'ENTRY', 'SL_HIT', 'TP_HIT', 'CLOSE'])

function parseUuid(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const s = v.trim().toLowerCase()
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(s) ? s : null
}

function asNumber(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  return null
}

function asText(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null
  const s = v.trim()
  if (!s || s.length > max) return null
  return s
}

export async function POST(req: NextRequest) {
  const secret = await getSecret('PINE_WEBHOOK_SECRET')
  const header = req.headers.get('x-webhook-secret')?.trim()
  if (!secret || header !== secret) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })
  }

  let body: any
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ ok: false, error: 'invalid_json' }, { status: 400 })
  }

  const scriptId = parseUuid(body?.script_id)
  const event = typeof body?.event === 'string' ? body.event.trim().toUpperCase() : ''
  const direction = typeof body?.direction === 'string' ? body.direction.trim().toUpperCase() : null
  const title = asText(body?.title, 120)
  const message = asText(body?.message, 500)
  const timeRaw = body?.time
  const signalTimeRaw = body?.signal_time
  if (!scriptId || !ALLOWED_EVENTS.has(event) || !title || !message
    || typeof timeRaw !== 'number' || !Number.isFinite(timeRaw)) {
    return NextResponse.json({ ok: false, error: 'invalid_payload' }, { status: 400 })
  }
  if (direction !== null && direction !== 'BUY' && direction !== 'SELL') {
    return NextResponse.json({ ok: false, error: 'invalid_payload' }, { status: 400 })
  }
  const symbol = asText(body?.symbol, 16) ?? 'XAUUSD'
  const timeframe = asText(body?.timeframe, 8) ?? 'H1'
  const source = asText(body?.source, 64) ?? 'cbot-v11'
  const entry = asNumber(body?.entry)
  const sl = asNumber(body?.sl)
  const tp = asNumber(body?.tp)

  const now = Date.now()
  const eventMs = Math.floor(timeRaw) * 1000
  if (eventMs < now - 24 * 3600 * 1000 || eventMs > now + 3600 * 1000) {
    return NextResponse.json({ ok: false, error: 'time_out_of_range' }, { status: 400 })
  }
  const signalMs = typeof signalTimeRaw === 'number' && Number.isFinite(signalTimeRaw)
    ? Math.floor(signalTimeRaw) * 1000
    : eventMs

  const admin = getSupabaseAdmin()
  const { data: script, error: scriptErr } = await admin
    .from('pine_scripts')
    .select('id, user_id, name, symbol, active')
    .eq('id', scriptId)
    .maybeSingle()
  if (scriptErr) {
    return NextResponse.json({ ok: false, error: 'db_error' }, { status: 500 })
  }
  if (!script) {
    return NextResponse.json({ ok: false, error: 'script_not_found' }, { status: 404 })
  }

  const userId = script.user_id as string
  const eventId = makeEventId(scriptId, { time: eventMs, title })

  // Jatah sinyal mingguan (Free 5 / 7 hari) — dihitung SEBELUM insert,
  // supaya event ini tidak ikut terhitung (pola yang sama seperti
  // /api/webhooks/pine-signal).
  const tier = await getPineLabTier(userId, false)
  const sevenDaysAgo = new Date(now - 7 * 24 * 3600 * 1000).toISOString()
  const { count: usedCount } = await admin
    .from('trade_signals')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId)
    .gte('created_at', sevenDaysAgo)
  const used = typeof usedCount === 'number' ? usedCount : 0

  // Simpan (dedupe: kiriman ulang cBot tidak dobel).
  const { data: inserted, error: insErr } = await admin
    .from('trade_signals')
    .upsert(
      {
        user_id: userId,
        script_id: scriptId,
        event_id: eventId,
        event,
        direction,
        symbol,
        timeframe,
        signal_time: new Date(signalMs).toISOString(),
        entry,
        sl,
        tp,
        title,
        message,
        source,
      },
      { onConflict: 'user_id,script_id,event_id', ignoreDuplicates: true },
    )
    .select('id')
    .maybeSingle()
  if (insErr) {
    // Tabel belum ada (migrasi belum dijalankan) — beri tahu dengan jelas.
    const msg = String((insErr as any)?.message || insErr)
    if (msg.includes('trade_signals') && (msg.includes('does not exist') || msg.includes('relation'))) {
      return NextResponse.json({ ok: false, error: 'table_missing' }, { status: 500 })
    }
    return NextResponse.json({ ok: false, error: 'db_error' }, { status: 500 })
  }
  if (!inserted) {
    return NextResponse.json({ ok: true, pushed: false, duplicate: true })
  }

  // Catat run (observabilitas, pola yang sama seperti pine-signal).
  try {
    await admin.from('pine_runs').insert({
      user_id: userId,
      script_id: scriptId,
      trigger: 'webhook-v11',
      ok: true,
      duration_ms: null,
      bars: null,
      events: 1,
      error_code: null,
      error_message: null,
    })
  } catch { /* observabilitas saja */ }

  if (!script.active) {
    return NextResponse.json({ ok: true, pushed: false, reason: 'script_inactive' })
  }
  if (!canPushSignal(tier, used)) {
    return NextResponse.json({ ok: true, pushed: false, reason: 'weekly_limit' })
  }

  // Push ke pemilik script (pola yang sama seperti pine-signal).
  const scriptName = typeof script.name === 'string' && script.name.trim()
    ? script.name.trim()
    : 'Sinyal v11'
  const pushBody = `[${symbol} ${timeframe}] ${title}: ${message}`
  let sent = false
  try {
    const userRes = await getSupabaseUser(admin, userId)
    const email = (userRes as any)?.data?.user?.email as string | undefined
    sent = await pushToUser(userId, email, `Lux Lab · ${scriptName}`, pushBody)
  } catch {
    sent = false
  }
  return NextResponse.json({ ok: true, pushed: true, sent })
}
