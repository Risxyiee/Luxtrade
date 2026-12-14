import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin-alt'
import { pushToUser } from '@/lib/push-notify'
import { makeEventId } from '@/lib/pine-lab/runner'
import { canPushSignal, getPineLabTier } from '@/lib/pine-lab/limits'
import { getSecret } from '@/lib/supabase/admin'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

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
 * ENTRY-ONLY (keputusan Bos 9 Des 12:04 WIB, ditegaskan lagi 14 Des):
 * web hanya kirim sinyal ENTRY. SIGNAL (pending dipasang) bukan sinyal
 * yang bisa dieksekusi manual — diabaikan total: tidak disimpan,
 * tidak makan jatah Free, tidak dipush. SL_HIT/TP_HIT/CLOSE disimpan
 * sebagai riwayat di /sinyal tapi tidak dipush. Cap Free 5/minggu
 * dihitung dari ENTRY saja. Judul notif berawalan "VPS ·" supaya beda
 * dari notif Pine Lab web ("Pine Lab ·") — dua jalur jalan bareng
 * sampai jalur web benar-benar terbukti (Bos 14 Des).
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
  const secret = (await getSecret('PINE_WEBHOOK_SECRET') ?? '').trim()
  const header = String(req.headers.get('x-webhook-secret') || '').trim()
  if (!secret || !header || header !== secret) {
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
  if (!admin) {
    return NextResponse.json({ ok: false, error: 'server_config' }, { status: 500 })
  }
  const { data: script, error: scriptErr } = await admin
    .from('pine_scripts')
    .select('id, user_id, name, symbol, active')
    .eq('id', scriptId)
    .single()
  if (scriptErr || !script) {
    return NextResponse.json({ ok: false, error: 'script_not_found' }, { status: 404 })
  }

  const userId = String(script.user_id)
  const scriptName = String(script.name || scriptId).slice(0, 60)
  const eventId = makeEventId(scriptId, { time: eventMs, title })

  // ENTRY-ONLY (Bos 9 Des 12:04 WIB, ditegaskan lagi 14 Des): web hanya
  // kirim sinyal ENTRY. SIGNAL (pending dipasang) bukan sinyal yang bisa
  // dieksekusi manual — abaikan total: tidak disimpan, tidak makan
  // jatah Free, tidak dipush.
  if (event === 'SIGNAL') {
    return NextResponse.json({ ok: true, pushed: false, reason: 'entry_only' })
  }

  // Cap ENTRY Free (5/minggu, rolling — hanya ENTRY yang dihitung)
  // — hitung SEBELUM dedupe (canPushSignal: used = ENTRY tercatat
  // SEBELUM event ini).
  const { data: owner } = await admin.auth.admin.getUserById(userId)
  const tier = await getPineLabTier(userId, owner?.user?.email ?? null)
  let usedThisWeek = 0
  if (tier !== 'pro') {
    const sevenDaysAgo = new Date(now - 7 * 24 * 3600 * 1000).toISOString()
    const { count } = await admin
      .from('trade_signals')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('event', 'ENTRY')
      .gte('created_at', sevenDaysAgo)
    usedThisWeek = count ?? 0
  }
  const allowed = canPushSignal(tier, usedThisWeek)

  // Simpan (dedupe: kiriman ulang cBot tidak dobel).
  const { data: inserted, error: insErr } = await admin
    .from('trade_signals')
    .upsert(
      [{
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
      }],
      { onConflict: 'user_id,script_id,event_id', ignoreDuplicates: true },
    )
    .select('id')
  if (insErr) {
    // Tabel belum ada (migrasi belum dijalankan) — beri tahu dengan jelas.
    const msg = String((insErr as any)?.message || insErr)
    if (msg.includes('trade_signals') && (msg.includes('does not exist') || msg.includes('relation'))) {
      return NextResponse.json({ ok: false, error: 'table_missing' }, { status: 500 })
    }
    return NextResponse.json({ ok: false, error: 'db_error' }, { status: 500 })
  }
  if (!inserted || inserted.length === 0) {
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
  // Hasil trade disimpan sebagai riwayat di /sinyal, tapi tidak dipush —
  // yang dikirim ke HP hanya ENTRY (keputusan Bos 9 Des, ditegaskan 14 Des).
  if (event !== 'ENTRY') {
    return NextResponse.json({
      ok: true,
      event_id: eventId,
      pushed: false,
      sent: 0,
      duplicate: false,
      reason: 'outcome_stored',
    })
  }
  if (!allowed) {
    return NextResponse.json({
      ok: true,
      event_id: eventId,
      pushed: false,
      sent: 0,
      duplicate: false,
      reason: 'weekly_limit',
    })
  }

  // Push ke pemilik script (pola persis pine-signal).
  const res = await pushToUser(
    admin,
    userId,
    {
      title: `VPS · ${scriptName}`,
      body: `[${symbol} ${timeframe}] ${title}: ${message}`.slice(0, 220),
      tag: 'v11-signal',
      url: '/sinyal',
      type: 'pine-lab',
    },
    { dedupe: false }, // dedupe SUDAH oleh trade_signals DB-level
  )

  if (res.skipped === 'no-subs') {
    return NextResponse.json({
      ok: true,
      event_id: eventId,
      pushed: false,
      sent: 0,
      duplicate: false,
      reason: 'no-subs',
    })
  }
  return NextResponse.json({
    ok: true,
    event_id: eventId,
    pushed: res.sent > 0,
    sent: res.sent,
    duplicate: false,
  })
}
