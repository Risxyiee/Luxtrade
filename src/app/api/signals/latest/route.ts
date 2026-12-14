import { NextRequest, NextResponse } from 'next/server'
import { requirePineLab } from '@/lib/pine-lab/access'
import { getPineLabTier, signalLimitFor } from '@/lib/pine-lab/limits'

export const dynamic = 'force-dynamic'

/* GET /api/signals/latest — sinyal v11 terbaru milik user yang login.
 * Dibaca halaman /sinyal. Hanya sinyal milik sendiri (filter user_id);
 * tidak ada data user lain di sini.
 * Status per event: SIGNAL → Sinyal, ENTRY → Aktif, SL_HIT → SL Hit,
 * TP_HIT → TP Hit, CLOSE → Tutup.
 *
 * ATURAN ENTRY-ONLY (keputusan Bos 9 Des 12:04 WIB, ditegaskan lagi
 * 14 Des): web hanya kirim sinyal ENTRY. SIGNAL (pending) tidak
 * disimpan webhook, jadi tidak pernah tampil di sini. Free dibatasi
 * 5 ENTRY/minggu (rolling 7 hari),
 * PRO tanpa batas. Yang ditampilkan ke Free = 5 ENTRY tertua dalam
 * jendela 7 hari (persis set yang lolos cap push) + hasil tradenya
 * (SL Hit / TP Hit / Tutup) — hasil tidak makan jatah. PRO lihat 30 terbaru.
 */

const STATUS_LABEL: Record<string, string> = {
  SIGNAL: 'Sinyal',
  ENTRY: 'Aktif',
  SL_HIT: 'SL Hit',
  TP_HIT: 'TP Hit',
  CLOSE: 'Tutup',
}

export async function GET(request: NextRequest) {
  const gate = await requirePineLab(request)
  if (gate instanceof NextResponse) return gate
  const { user, admin } = gate

  const tier = await getPineLabTier(user.id, user.email)
  const perWeek = signalLimitFor(tier) // null = PRO tanpa batas, 5 = Free

  const cols = 'id, script_id, event, direction, symbol, timeframe, signal_time, entry, sl, tp, title, message, created_at'
  let rows: any[] = []
  let usedThisWeek = 0
  if (tier === 'free' && perWeek !== null) {
    const since = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString()
    const { count } = await admin
      .from('trade_signals')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .eq('event', 'ENTRY')
      .gte('created_at', since)
    usedThisWeek = count ?? 0
    // ENTRY: 5 tertua dalam jendela = set yang lolos cap; tampilkan terbaru dulu.
    const { data: entryRows, error } = await admin
      .from('trade_signals')
      .select(cols)
      .eq('user_id', user.id)
      .eq('event', 'ENTRY')
      .gte('created_at', since)
      .order('created_at', { ascending: true })
      .limit(perWeek)
    if (error) {
      const msg = String((error as any)?.message || error)
      if (msg.includes('trade_signals') && (msg.includes('does not exist') || msg.includes('relation'))) {
        return NextResponse.json({ ok: false, error: 'table_missing' }, { status: 500 })
      }
      return NextResponse.json({ ok: false, error: 'db_error' }, { status: 500 })
    }
    // Hasil trade (SL/TP/CLOSE) dari jendela yang sama — riwayat, bukan jatah.
    const { data: outcomeRows } = await admin
      .from('trade_signals')
      .select(cols)
      .eq('user_id', user.id)
      .in('event', ['SL_HIT', 'TP_HIT', 'CLOSE'])
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(10)
    rows = [...(entryRows ?? []), ...(outcomeRows ?? [])].sort((a: any, b: any) =>
      String(b.created_at).localeCompare(String(a.created_at)))
  } else {
    const { data, error } = await admin
      .from('trade_signals')
      .select(cols)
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
    rows = data ?? []
    const since = new Date(Date.now() - 7 * 24 * 3600 * 1000).toISOString()
    const { count } = await admin
      .from('trade_signals')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id)
      .eq('event', 'ENTRY')
      .gte('created_at', since)
    usedThisWeek = count ?? 0
  }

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

  return NextResponse.json({
    ok: true,
    items,
    quota: { tier, signalsUsedThisWeek: usedThisWeek, signalsPerWeek: perWeek },
  })
}
