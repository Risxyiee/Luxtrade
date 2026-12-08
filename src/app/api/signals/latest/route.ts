import { NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/server/supabase-admin'
import { requirePineLab } from '@/lib/server/pine-lab-auth'

export const runtime = 'nodejs'

/* GET /api/signals/latest — sinyal v11 terbaru milik user yang login.
 * Dibaca halaman /sinyal. Hanya sinyal milik sendiri (filter user_id);
 * tidak ada data user lain di sini.
 * Status per event: SIGNAL → Sinyal, ENTRY → Aktif, SL_HIT → SL Hit,
 * TP_HIT → TP Hit, CLOSE → Tutup.
 */

const STATUS_LABEL: Record<string, string> = {
  SIGNAL: 'Sinyal',
  ENTRY: 'Aktif',
  SL_HIT: 'SL Hit',
  TP_HIT: 'TP Hit',
  CLOSE: 'Tutup',
}

export async function GET() {
  const auth = await requirePineLab()
  if ('error' in auth) {
    return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status })
  }
  const { user } = auth

  const admin = getSupabaseAdmin()
  const { data, error } = await admin
    .from('trade_signals')
    .select('id, script_id, event, direction, symbol, timeframe, signal_time, entry, sl, tp, title, message, created_at')
    .eq('user_id', user.id)
    .order('created_at', { ascending: false })
    .limit(30)
  if (error) {
    const msg = String((error as any)?.message || error)
    if (msg.includes('trade_signals') && (msg.includes('does not exist') || msg.includes('relation'))) {
      return NextResponse.json({ ok: false, error: 'table_missing' }, { status: 500 })
    }
    return NextResponse.json({ ok: false, error: 'db_error' }, { status: 500 })
  }

  const rows = data ?? []
  const scriptIds = [...new Set(rows.map((r: any) => r.script_id).filter(Boolean))]
  let names: Record<string, string> = {}
  if (scriptIds.length > 0) {
    const { data: scripts } = await admin
      .from('pine_scripts')
      .select('id, name')
      .in('id', scriptIds)
    for (const s of scripts ?? []) names[s.id as string] = (s.name as string) || ''
  }

  const items = rows.map((r: any) => ({
    id: r.id,
    event: r.event,
    status: STATUS_LABEL[r.event as string] ?? r.event,
    direction: r.direction,
    symbol: r.symbol,
    timeframe: r.timeframe,
    signal_time: r.signal_time,
    entry: r.entry,
    sl: r.sl,
    tp: r.tp,
    title: r.title,
    message: r.message,
    created_at: r.created_at,
    script_name: names[r.script_id as string] ?? '',
  }))

  return NextResponse.json({ ok: true, items })
}
