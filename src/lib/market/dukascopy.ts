/**
 * ============================================================
 * dukascopy — klien Dukascopy freeserv (SERVER-ONLY)
 * ============================================================
 * Sumber candle SPOT-grade Dukascopy (BID) lewat endpoint publik
 * freeserv chart/json3 — TANPA API key, TANPA akun. Dipakai
 * sebagai cadangan KETIGA di /api/candles (setelah TradingView
 * dan TwelveData), khusus untuk simbol yang TIDAK dicover sumber
 * gratis lain:
 *   XAGUSD → XAG/USD (perak): TwelveData paket gratis tidak
 *             mencakupnya, TradingView WS ditolak IP datacenter.
 *             Dukascopy TERVERIFIKASI 30 Nov 2026: 71 bar 15m,
 *             close terakhir ~$42,92 (harga perak yang benar).
 *   XAUUSD → XAU/USD (emas): cadangan tambahan bila TwelveData
 *             gagal; skala BID spot sama.
 *   US100  → TIDAK ADA di Dukascopy (API v1 tolak: "Unsupported
 *             data feed version: 1") — chip US100 disembunyikan
 *             di ChartTab sampai ada sumber gratisnya.
 *
 * Endpoint (direkayasa balik dari dukascopy_python v1, yang
 * dipakai engine backtest — format terverifikasi via curl
 * 30 Nov 2026):
 *   GET https://freeserv.dukascopy.com/2.0/index.php
 *     ?path=chart/json3&splits=true&stocks=true
 *     &time_direction=N&jsonp=_callbacks____<acak>
 *     &last_update=<epoch ms awal>&offer_side=B
 *     &instrument=XAG/USD&interval=15MIN&limit=300
 *   Header: User-Agent browser + Referer chart Dukascopy.
 *   Respons: JSONP `_callbacks____xxx(<json>);` — dibungkus
 *   callback acak, harus di-strip sebelum JSON.parse.
 *   Baris: [timestamp_ms, open, high, low, close, volume].
 *
 * Interval v1 yang didukung: MINUTE {1,5,10,15,30}, HOUR {1,4},
 * DAY {1}, WEEK {1}, MONTH {1}. TF 2h TIDAK didukung (HOUR hanya
 * {1,4}) → return null (route balas "unavailable", jujur).
 *
 * SEMUA kegagalan → null (JANGAN pernah mock data).
 */

import type { LuxCandle } from './server-candles'

const DK_BASE = 'https://freeserv.dukascopy.com/2.0/index.php'
const DK_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36 Edg/135.0.0.0'
const DK_REFERER =
  'https://freeserv.dukascopy.com/2.0/?path=chart/index&instrument=XAG/USD&period=15&offerSide=BID'

/* ---------- Pemetaan simbol ---------- */
const DK_SYMBOLS: Record<string, string> = {
  XAGUSD: 'XAG/USD',
  XAUUSD: 'XAU/USD',
  /* Forex mayor ditambah 1 Des 2026 — Dukascopy gratis tanpa key, jadi
     cadangan saat TradingView WS 403 + TwelveData kena limiter 7/menit
     (penyebab EURUSD 503). Semua terverifikasi live via JSONP API. */
  EURUSD: 'EUR/USD',
  GBPUSD: 'GBP/USD',
  USDJPY: 'USD/JPY',
  AUDUSD: 'AUD/USD',
  GBPJPY: 'GBP/JPY',
}

/* ---------- Pemetaan interval ---------- */
const DK_INTERVALS: Record<string, string> = {
  '5m': '5MIN',
  '15m': '15MIN',
  '30m': '30MIN',
  '1h': '1HOUR',
  '4h': '4HOUR',
  '1d': '1DAY',
  '1w': '1WEEK',
  /* '2h' TIDAK ada di API v1 (HOUR hanya {1,4}) */
}

const DK_INTERVAL_MS: Record<string, number> = {
  '5m': 5 * 60 * 1000,
  '15m': 15 * 60 * 1000,
  '30m': 30 * 60 * 1000,
  '1h': 60 * 60 * 1000,
  '4h': 4 * 60 * 60 * 1000,
  '1d': 24 * 60 * 60 * 1000,
  '1w': 7 * 24 * 60 * 60 * 1000,
}

/** Simbol ini didukung Dukascopy? */
export function dkSupports(symbol: string): boolean {
  return Boolean(DK_SYMBOLS[symbol.toUpperCase()])
}

/** Interval kanonik didukung Dukascopy v1? */
export function dkSupportsInterval(interval: string): boolean {
  return Boolean(DK_INTERVALS[interval])
}

/* ============================================================
   FETCH utama — return null pada SEMUA kegagalan
   ============================================================ */
export async function fetchDukascopyCandles(
  symbol: string,
  interval: string,
  limit: number,
): Promise<LuxCandle[] | null> {
  const sym = symbol.toUpperCase()
  const dkSym = DK_SYMBOLS[sym]
  const dkIv = DK_INTERVALS[interval]
  const ivMs = DK_INTERVAL_MS[interval]
  if (!dkSym || !dkIv || !ivMs) return null

  const want = Math.min(Math.max(limit, 1), 5000)
  const nowMs = Date.now()
  /* last_update = awal jendela: API kembalikan bar DARI waktu ini
     (maks `limit` bar, terurut lama→baru). Tanpa buffer akhir
     pekan: bila pasar tutup di tengah jendela, bar yang kembali
     lebih sedikit dari `limit` tapi tetap yang TERBARU. */
  const lastUpdate = nowMs - want * ivMs
  const jsonp = `_callbacks____${Math.random().toString(36).slice(2, 11)}`
  const qs = new URLSearchParams({
    path: 'chart/json3',
    splits: 'true',
    stocks: 'true',
    time_direction: 'N',
    jsonp,
    last_update: String(lastUpdate),
    offer_side: 'B', // BID
    instrument: dkSym,
    interval: dkIv,
    limit: String(want),
  })

  let text: string
  try {
    const controller = new AbortController()
    const tid = setTimeout(() => controller.abort(), 10_000)
    const res = await fetch(`${DK_BASE}?${qs.toString()}`, {
      signal: controller.signal,
      cache: 'no-store',
      headers: { 'User-Agent': DK_UA, Referer: DK_REFERER },
    })
    clearTimeout(tid)
    if (!res.ok) return null
    text = await res.text()
  } catch {
    return null
  }

  /* Strip pembungkus JSONP: _callbacks____xxx(<json>); */
  const prefix = `${jsonp}(`
  if (!text.startsWith(prefix) || !text.endsWith(');')) return null
  let rows: unknown
  try {
    rows = JSON.parse(text.slice(prefix.length, -2))
  } catch {
    return null
  }
  if (!Array.isArray(rows) || !rows.length) return null

  const seen = new Map<number, LuxCandle>()
  for (const r of rows) {
    if (!Array.isArray(r) || r.length < 5) continue
    const [tsMs, open, high, low, close, volume] = r
    const time = Math.floor(Number(tsMs) / 1000)
    if (!Number.isFinite(time) || time <= 0) continue
    const o = Number(open)
    const h = Number(high)
    const l = Number(low)
    const c = Number(close)
    if (![o, h, l, c].every(Number.isFinite) || o <= 0 || c <= 0 || h < l) continue
    const v = volume != null && volume !== '' ? Number(volume) : undefined
    seen.set(time, {
      time,
      open: o,
      high: h,
      low: l,
      close: c,
      volume: Number.isFinite(v) ? v : undefined,
    })
  }
  if (!seen.size) return null
  const out = [...seen.values()].sort((a, b) => a.time - b.time)
  return out.slice(-want)
}
