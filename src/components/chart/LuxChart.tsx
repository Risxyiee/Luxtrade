'use client'

/**
 * ============================================================
 * LuxChart — chart candlestick bermerek Luxtradee (ganti penuh
 * widget TradingView di dashboard, 30 Nov 2026).
 * ============================================================
 * Lightweight Charts v5.3.0 (sudah di package.json) + datafeed
 * internal /api/candles (TV WS → TwelveData → Dukascopy). Tanpa
 * iframe, tanpa script eksternal, tanpa branding TradingView.
 *
 * v1 (30 Nov): candlestick + volume + SMA 20 + EMA 50 (toggle),
 * crosshair + legenda OHLC, zoom/pan, watermark "Luxtradee",
 * live update (poll 10 dtk), loading / error jujur.
 *
 * v2 (1 Des — permintaan user dari screenshot 08:37):
 *  - Logo "TV" dijamin hilang: attributionLogo:false (sudah ada
 *    sejak 5aee64d0 — logo di screenshot user = bundle LAMA yang
 *    masih di-cache HP-nya) + CSS safety net #tv-attr-logo.
 *  - Fit harga KETAT: priceScale.setVisibleRange dari min/max bar
 *    yang terlihat (+6% padding) + refit tiap range waktu berubah
 *    (dulu autoScale bikin sumbu 3460–3730 padahal data cuma
 *    3591–3704 → candle kelihatan kecil, garis indikator dominan).
 *  - VISIBLE_BARS 120 → 90 (candle lebih besar), watermark 64 → 48.
 *  - Indikator baru: Bollinger Bands (overlay), RSI 14 (pane),
 *    MACD (12,26,9, pane). Toggle chips; pilihan tersimpan di
 *    localStorage (tetap nyala ganti simbol).
 *  - Gambar trendline: tombol Trendline → ketuk 2 titik di chart →
 *    garis diperpanjang se-lebar chart (primitive kustom v5),
 *    tersimpan per simbol di localStorage, tombol Hapus garis.
 * ============================================================
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createTextWatermark,
  type IChartApi,
  type IPaneApi,
  type IPanePrimitive,
  type IPanePrimitivePaneView,
  type IPrimitivePaneRenderer,
  type ISeriesApi,
  type MouseEventParams,
  type UTCTimestamp,
} from 'lightweight-charts'

/** Satu bar OHLCV dari /api/candles (time = epoch detik UTC). */
interface Candle {
  time: number
  open: number
  high: number
  low: number
  close: number
  volume?: number
}

/** Desimal harga per simbol (sama dengan src/lib/market/symbols.ts). */
const DECIMALS: Record<string, number> = {
  XAUUSD: 2,
  XAGUSD: 3,
  EURUSD: 5,
  GBPUSD: 5,
  USDJPY: 3,
  GBPJPY: 3,
  AUDUSD: 5,
  US100: 1,
  BTCUSDT: 2,
  ETHUSDT: 2,
  SOLUSDT: 2,
}

const SMA_PERIOD = 20
const EMA_PERIOD = 50
const BB_PERIOD = 20
const BB_MULT = 2
const RSI_PERIOD = 14
const MACD_FAST = 12
const MACD_SLOW = 26
const MACD_SIGNAL = 9
const INITIAL_LIMIT = 300
const LIVE_POLL_MS = 10_000
const VISIBLE_BARS = 90

const TRENDLINE_COLORS = ['#f472b6', '#38bdf8', '#a3e635', '#fbbf24', '#c084fc']
const INDICATOR_STORE_KEY = 'lux:chart-indicators'
const trendlineKey = (symbol: string) => `lux:trendlines:${symbol.toUpperCase()}`

interface Trendline {
  id: string
  t1: number
  p1: number
  t2: number
  p2: number
  color: string
}
interface Anchor {
  t: number
  p: number
}

/* ── Fibonacci retracement (1 Des, permintaan user: tools garis fibo) ── */
const FIBO_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]
const FIBO_COLOR = '#10b981'
const fiboKey = (symbol: string) => `lux:fibos:${symbol.toUpperCase()}`

interface Fibo {
  id: string
  t1: number
  p1: number
  t2: number
  p2: number
}
type DrawMode = 'off' | 'trendline' | 'fibo'

/* ── Matematika indikator (murni, tanpa dependensi) ─────────────────── */

function sma(values: number[], period: number): Array<{ time: number; value: number }> {
  const out: Array<{ time: number; value: number }> = []
  let sum = 0
  for (let i = 0; i < values.length; i++) {
    sum += values[i]
    if (i >= period) sum -= values[i - period]
    if (i >= period - 1) out.push({ time: 0, value: sum / period })
  }
  return out
}

function ema(values: number[], period: number): Array<{ time: number; value: number }> {
  const out: Array<{ time: number; value: number }> = []
  const k = 2 / (period + 1)
  let prev: number | null = null
  for (let i = 0; i < values.length; i++) {
    if (i < period - 1) continue
    if (prev === null) {
      let sum = 0
      for (let j = 0; j < period; j++) sum += values[i - period + 1 + j]
      prev = sum / period
    } else {
      prev = values[i] * k + prev * (1 - k)
    }
    out.push({ time: 0, value: prev })
  }
  return out
}

/** Bollinger Bands — mulai dari bar ke-(period-1), sama seperti SMA. */
function bollinger(values: number[], period = BB_PERIOD, mult = BB_MULT) {
  const upper: Array<{ time: number; value: number }> = []
  const middle: Array<{ time: number; value: number }> = []
  const lower: Array<{ time: number; value: number }> = []
  for (let i = period - 1; i < values.length; i++) {
    let sum = 0
    for (let j = i - period + 1; j <= i; j++) sum += values[j]
    const mean = sum / period
    let sq = 0
    for (let j = i - period + 1; j <= i; j++) sq += (values[j] - mean) ** 2
    const sd = Math.sqrt(sq / period)
    upper.push({ time: 0, value: mean + mult * sd })
    middle.push({ time: 0, value: mean })
    lower.push({ time: 0, value: mean - mult * sd })
  }
  return { upper, middle, lower }
}

/** RSI Wilder — nilai pertama di bar ke-`period` (butuh `period` perubahan harga). */
function rsi(values: number[], period = RSI_PERIOD): Array<{ time: number; value: number }> {
  const out: Array<{ time: number; value: number }> = []
  if (values.length <= period) return out
  let gain = 0
  let loss = 0
  for (let i = 1; i <= period; i++) {
    const d = values[i] - values[i - 1]
    if (d > 0) gain += d
    else loss -= d
  }
  let avgGain = gain / period
  let avgLoss = loss / period
  const calc = () => (avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss))
  out.push({ time: 0, value: calc() })
  for (let i = period + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1]
    const g = d > 0 ? d : 0
    const l = d < 0 ? -d : 0
    avgGain = (avgGain * (period - 1) + g) / period
    avgLoss = (avgLoss * (period - 1) + l) / period
    out.push({ time: 0, value: calc() })
  }
  return out
}

/** EMA penuh (null selama warmup) — dipakai MACD supaya indeks sejajar bar. */
function emaFull(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null)
  if (values.length < period) return out
  let sum = 0
  for (let j = 0; j < period; j++) sum += values[j]
  let prev = sum / period
  out[period - 1] = prev
  const k = 2 / (period + 1)
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k)
    out[i] = prev
  }
  return out
}

/** MACD — garis mulai bar ke-(slow-1), sinyal/histogram mulai slow-1+signal-1. */
function macd(values: number[], fast = MACD_FAST, slow = MACD_SLOW, signalP = MACD_SIGNAL) {
  const eFast = emaFull(values, fast)
  const eSlow = emaFull(values, slow)
  const macdLine: Array<{ time: number; value: number }> = []
  const macdVals: number[] = []
  for (let i = slow - 1; i < values.length; i++) {
    const f = eFast[i]
    const s = eSlow[i]
    if (f === null || s === null) continue
    const v = f - s
    macdLine.push({ time: 0, value: v })
    macdVals.push(v)
  }
  const signal: Array<{ time: number; value: number }> = []
  const hist: Array<{ time: number; value: number }> = []
  if (macdVals.length >= signalP) {
    let sum = 0
    for (let j = 0; j < signalP; j++) sum += macdVals[j]
    let prev = sum / signalP
    const k = 2 / (signalP + 1)
    signal.push({ time: 0, value: prev })
    hist.push({ time: 0, value: macdVals[signalP - 1] - prev })
    for (let j = signalP; j < macdVals.length; j++) {
      prev = macdVals[j] * k + prev * (1 - k)
      signal.push({ time: 0, value: prev })
      hist.push({ time: 0, value: macdVals[j] - prev })
    }
  }
  return { macd: macdLine, signal, hist, macdStart: slow - 1, signalStart: slow - 1 + signalP - 1 }
}

async function fetchCandles(
  symbol: string,
  interval: string,
  limit: number,
  nocache: boolean,
): Promise<Candle[]> {
  const qs = new URLSearchParams({
    symbol,
    interval,
    limit: String(limit),
    ...(nocache ? { nocache: 'true' } : {}),
  })
  /* Timeout 15 dtk — tanpa ini, fetch yang menggantung bikin chart mentok
     "Memuat…" selamanya (laporan 1 Des 00:33). Timeout → error jujur +
     tombol "Coba Lagi", bukan loading abadi. */
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 15_000)
  let res: Response
  try {
    res = await fetch(`/api/candles?${qs.toString()}`, { signal: ctrl.signal })
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') {
      throw new Error(`Data candle ${symbol} ${interval} kelamaan (>15 dtk) — coba lagi.`)
    }
    throw e
  } finally {
    clearTimeout(timer)
  }
  const json = (await res.json().catch(() => null)) as {
    success?: boolean
    data?: Candle[]
    error?: string
  } | null
  if (!res.ok || !json?.success || !Array.isArray(json.data) || !json.data.length) {
    throw new Error(json?.error || `Data candle ${symbol} ${interval} tidak tersedia (HTTP ${res.status})`)
  }
  return json.data
    .filter((b) => Number.isFinite(b?.time) && Number.isFinite(b?.close))
    .map((b) => ({
      time: Number(b.time),
      open: Number(b.open),
      high: Number(b.high),
      low: Number(b.low),
      close: Number(b.close),
      volume: b.volume !== undefined ? Number(b.volume) : undefined,
    }))
    .sort((a, b) => a.time - b.time)
}

/* ── Primitive trendline (Lightweight Charts v5) ──────────────────────── */
/* Digambar di canvas pane utama (bukan series) supaya garis memanjang
   selebar chart walau user pan/zoom — dihitung ulang tiap render dari
   persamaan garis kedua anchor. Data dibaca lewat getter (ref) supaya
   primitive tidak perlu dibuat ulang tiap garis berubah. */

interface TrendlineGetter {
  chart: () => IChartApi | null
  series: () => ISeriesApi<'Candlestick'> | null
  bars: () => Candle[]
  lines: () => Trendline[]
  pending: () => Anchor | null
}

class TrendlineRenderer implements IPrimitivePaneRenderer {
  constructor(private _get: TrendlineGetter) {}

  draw(target: Parameters<IPrimitivePaneRenderer['draw']>[0]): void {
    const { chart, series, bars, lines, pending } = {
      chart: this._get.chart(),
      series: this._get.series(),
      bars: this._get.bars(),
      lines: this._get.lines(),
      pending: this._get.pending(),
    }
    if (!chart || !series || !bars.length) return
    if (!lines.length && !pending) return
    const timeScale = chart.timeScale()
    const logical = timeScale.getVisibleLogicalRange()
    const fromIdx = logical ? Math.max(0, Math.floor(logical.from)) : 0
    const toIdx = logical ? Math.min(bars.length - 1, Math.ceil(logical.to)) : bars.length - 1
    if (toIdx <= fromIdx) return
    const leftTime = bars[fromIdx].time
    const rightTime = bars[toIdx].time

    target.useBitmapCoordinateSpace(({ context, horizontalPixelRatio, verticalPixelRatio }) => {
      const X = (t: number): number | null => {
        const c = timeScale.timeToCoordinate(t as UTCTimestamp)
        return c === null ? null : c * horizontalPixelRatio
      }
      const Y = (p: number): number | null => {
        const c = series.priceToCoordinate(p)
        return c === null ? null : c * verticalPixelRatio
      }
      const xL = X(leftTime)
      const xR = X(rightTime)
      if (xL === null || xR === null) return
      context.lineCap = 'round'
      for (const line of lines) {
        if (line.t2 === line.t1) continue
        const slope = (line.p2 - line.p1) / (line.t2 - line.t1)
        const pL = line.p1 + slope * (leftTime - line.t1)
        const pR = line.p1 + slope * (rightTime - line.t1)
        const yL = Y(pL)
        const yR = Y(pR)
        if (yL === null || yR === null) continue
        context.strokeStyle = line.color
        context.lineWidth = 1.5 * horizontalPixelRatio
        context.beginPath()
        context.moveTo(xL, yL)
        context.lineTo(xR, yR)
        context.stroke()
        for (const [t, p] of [
          [line.t1, line.p1],
          [line.t2, line.p2],
        ] as const) {
          const x = X(t)
          const y = Y(p)
          if (x === null || y === null) continue
          context.fillStyle = line.color
          context.beginPath()
          context.arc(x, y, 4 * horizontalPixelRatio, 0, Math.PI * 2)
          context.fill()
        }
      }
      if (pending) {
        const x = X(pending.t)
        const y = Y(pending.p)
        if (x !== null && y !== null) {
          context.fillStyle = '#ffffff'
          context.beginPath()
          context.arc(x, y, 4 * horizontalPixelRatio, 0, Math.PI * 2)
          context.fill()
          context.strokeStyle = 'rgba(255,255,255,0.7)'
          context.lineWidth = 1 * horizontalPixelRatio
          context.stroke()
        }
      }
    })
  }
}

class TrendlineView implements IPanePrimitivePaneView {
  private _renderer: TrendlineRenderer
  constructor(getter: TrendlineGetter) {
    this._renderer = new TrendlineRenderer(getter)
  }
  renderer(): IPrimitivePaneRenderer {
    return this._renderer
  }
}

class TrendlinePrimitive implements IPanePrimitive {
  private _views: IPanePrimitivePaneView[]
  constructor(getter: TrendlineGetter) {
    this._views = [new TrendlineView(getter)]
  }
  paneViews(): readonly IPanePrimitivePaneView[] {
    return this._views
  }
  updateAllViews(): void {
    /* Renderer membaca data segar tiap draw — tidak ada yang perlu dihitung di sini. */
  }
}

/* ── Primitive Fibonacci (level horizontal 0–100%, memanjang ke kanan) ── */

interface FiboGetter {
  chart: () => IChartApi | null
  series: () => ISeriesApi<'Candlestick'> | null
  bars: () => Candle[]
  fibos: () => Fibo[]
  pending: () => Anchor | null
  format: (p: number) => string
}

class FiboRenderer implements IPrimitivePaneRenderer {
  constructor(private _get: FiboGetter) {}

  draw(target: Parameters<IPrimitivePaneRenderer['draw']>[0]): void {
    const { chart, series, bars, fibos, pending, format } = {
      chart: this._get.chart(),
      series: this._get.series(),
      bars: this._get.bars(),
      fibos: this._get.fibos(),
      pending: this._get.pending(),
      format: this._get.format,
    }
    if (!chart || !series || !bars.length) return
    if (!fibos.length && !pending) return
    /* Jangan biarkan error di primitive ini meruntuhkan render pane
       (gejala 1 Des: candle hilang begitu Fibo digambar). */
    try {
    const timeScale = chart.timeScale()
    const logical = timeScale.getVisibleLogicalRange()
    const fromIdx = logical ? Math.max(0, Math.floor(logical.from)) : 0
    const toIdx = logical ? Math.min(bars.length - 1, Math.ceil(logical.to)) : bars.length - 1
    if (toIdx <= fromIdx) return
    const rightTime = bars[toIdx].time

    target.useBitmapCoordinateSpace(({ context, horizontalPixelRatio, verticalPixelRatio }) => {
      const X = (t: number): number | null => {
        const c = timeScale.timeToCoordinate(t as UTCTimestamp)
        return c === null ? null : c * horizontalPixelRatio
      }
      const Y = (p: number): number | null => {
        const c = series.priceToCoordinate(p)
        return c === null ? null : c * verticalPixelRatio
      }
      const drawOne = (t1: number, p1: number, t2: number, p2: number) => {
        const x1 = X(t1)
        const xR = X(rightTime)
        if (x1 === null || xR === null) return
        for (const level of FIBO_LEVELS) {
          const price = p1 + (p2 - p1) * level
          const y = Y(price)
          if (y === null) continue
          context.strokeStyle = FIBO_COLOR
          context.lineWidth = 1 * horizontalPixelRatio
          /* Level 0% dan 100% garis penuh, sisanya putus-putus. */
          context.setLineDash(level === 0 || level === 1 ? [] : [4 * horizontalPixelRatio, 4 * horizontalPixelRatio])
          context.beginPath()
          context.moveTo(x1, y)
          context.lineTo(xR, y)
          context.stroke()
          context.setLineDash([])
          const pct = (level * 100).toFixed(1).replace(/\.0$/, '')
          const label = `${pct}% · ${format(price)}`
          context.font = `${11 * verticalPixelRatio}px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`
          context.fillStyle = level === 0.618 ? '#fbbf24' : '#a7f3d0'
          context.textAlign = 'right'
          context.textBaseline = 'bottom'
          context.fillText(label, xR - 4 * horizontalPixelRatio, y - 3 * verticalPixelRatio)
        }
        for (const [t, pr] of [[t1, p1], [t2, p2]] as const) {
          const x = X(t)
          const y = Y(pr)
          if (x === null || y === null) continue
          context.fillStyle = FIBO_COLOR
          context.beginPath()
          context.arc(x, y, 4 * horizontalPixelRatio, 0, Math.PI * 2)
          context.fill()
        }
      }
      for (const f of fibos) {
        if (f.t2 === f.t1) continue
        drawOne(f.t1, f.p1, f.t2, f.p2)
      }
      if (pending) {
        const x = X(pending.t)
        const y = Y(pending.p)
        if (x !== null && y !== null) {
          context.fillStyle = '#ffffff'
          context.beginPath()
          context.arc(x, y, 4 * horizontalPixelRatio, 0, Math.PI * 2)
          context.fill()
          context.strokeStyle = 'rgba(255,255,255,0.7)'
          context.lineWidth = 1 * horizontalPixelRatio
          context.stroke()
        }
      }
    })
    } catch (e) {
      console.error('[LuxChart] FiboRenderer draw error', e)
    }
  }
}

class FiboView implements IPanePrimitivePaneView {
  private _renderer: FiboRenderer
  constructor(getter: FiboGetter) {
    this._renderer = new FiboRenderer(getter)
  }
  renderer(): IPrimitivePaneRenderer {
    return this._renderer
  }
}

class FiboPrimitive implements IPanePrimitive {
  private _views: IPanePrimitivePaneView[]
  constructor(getter: FiboGetter) {
    this._views = [new FiboView(getter)]
  }
  paneViews(): readonly IPanePrimitivePaneView[] {
    return this._views
  }
  updateAllViews(): void {}
}

/* ── Komponen ─────────────────────────────────────────────────────────── */

interface LuxChartProps {
  symbol?: string
  interval?: string
  className?: string
}

function loadIndicatorPrefs(): { sma: boolean; ema: boolean; bb: boolean; rsi: boolean; macd: boolean } {
  const fallback = { sma: true, ema: true, bb: false, rsi: false, macd: false }
  try {
    const raw = window.localStorage.getItem(INDICATOR_STORE_KEY)
    if (!raw) return fallback
    const p = JSON.parse(raw) as Partial<typeof fallback>
    return { ...fallback, ...p }
  } catch {
    return fallback
  }
}

function loadFibos(symbol: string): Fibo[] {
  try {
    const raw = window.localStorage.getItem(fiboKey(symbol))
    if (!raw) return []
    const arr = JSON.parse(raw) as Fibo[]
    return Array.isArray(arr) ? arr.filter((f) => f && f.t1 !== f.t2) : []
  } catch {
    return []
  }
}

function loadTrendlines(symbol: string): Trendline[] {
  try {
    const raw = window.localStorage.getItem(trendlineKey(symbol))
    if (!raw) return []
    const arr = JSON.parse(raw) as Trendline[]
    return Array.isArray(arr) ? arr.filter((l) => l && l.t1 !== l.t2) : []
  } catch {
    return []
  }
}

export default function LuxChart({
  symbol = 'XAUUSD',
  interval = '15m',
  className = '',
}: LuxChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const candleRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const volumeRef = useRef<ISeriesApi<'Histogram'> | null>(null)
  const smaRef = useRef<ISeriesApi<'Line'> | null>(null)
  const emaRef = useRef<ISeriesApi<'Line'> | null>(null)
  const bbUpperRef = useRef<ISeriesApi<'Line'> | null>(null)
  const bbMiddleRef = useRef<ISeriesApi<'Line'> | null>(null)
  const bbLowerRef = useRef<ISeriesApi<'Line'> | null>(null)
  const rsiPaneRef = useRef<IPaneApi | null>(null)
  const rsiRef = useRef<ISeriesApi<'Line'> | null>(null)
  const rsiLowRef = useRef<ISeriesApi<'Line'> | null>(null)
  const rsiHighRef = useRef<ISeriesApi<'Line'> | null>(null)
  const macdPaneRef = useRef<IPaneApi | null>(null)
  const macdRef = useRef<ISeriesApi<'Line'> | null>(null)
  const macdSignalRef = useRef<ISeriesApi<'Line'> | null>(null)
  const macdHistRef = useRef<ISeriesApi<'Histogram'> | null>(null)
  const barsRef = useRef<Candle[]>([])
  const hoveringRef = useRef(false)
  const primitiveRef = useRef<TrendlinePrimitive | null>(null)
  const fiboPrimitiveRef = useRef<FiboPrimitive | null>(null)

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [ohlc, setOhlc] = useState<Candle | null>(null)
  const [prefs, setPrefs] = useState(loadIndicatorPrefs)
  const [drawMode, setDrawMode] = useState<DrawMode>('off')
  const [lines, setLines] = useState<Trendline[]>(() => loadTrendlines(symbol))
  const [fibos, setFibos] = useState<Fibo[]>(() => loadFibos(symbol))
  const [pendingAnchor, setPendingAnchor] = useState<Anchor | null>(null)
  const [reloadTick, setReloadTick] = useState(0)

  /* Ref cermin (closure click-handler yang dipasang sekali saat mount). */
  const drawModeRef = useRef(drawMode)
  const linesRef = useRef(lines)
  const fibosRef = useRef(fibos)
  const pendingRef = useRef<Anchor | null>(null)
  useEffect(() => {
    drawModeRef.current = drawMode
  }, [drawMode])
  useEffect(() => {
    linesRef.current = lines
  }, [lines])
  useEffect(() => {
    fibosRef.current = fibos
  }, [fibos])
  useEffect(() => {
    pendingRef.current = pendingAnchor
  }, [pendingAnchor])

  const decimals = DECIMALS[symbol?.toUpperCase() ?? ''] ?? 2
  const fmt = useCallback(
    (n: number | undefined | null) =>
      typeof n === 'number' && Number.isFinite(n)
        ? n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
        : '—',
    [decimals],
  )

  /* Simpan preferensi indikator + garis (localStorage). */
  useEffect(() => {
    try {
      window.localStorage.setItem(INDICATOR_STORE_KEY, JSON.stringify(prefs))
    } catch { /* abaikan */ }
  }, [prefs])
  useEffect(() => {
    try {
      window.localStorage.setItem(trendlineKey(symbol), JSON.stringify(lines))
    } catch { /* abaikan */ }
  }, [lines, symbol])
  useEffect(() => {
    try {
      window.localStorage.setItem(fiboKey(symbol), JSON.stringify(fibos))
    } catch { /* abaikan */ }
  }, [fibos, symbol])

  const requestPrimitiveRedraw = useCallback(() => {
    /* applyOptions kosong = paksa chart render ulang (termasuk primitive). */
    chartRef.current?.applyOptions({})
  }, [])

  /* ── Fit harga ketat ke bar yang terlihat (ganti autoScale yang longgar) ── */
  const fitPriceRange = useCallback(() => {
    const chart = chartRef.current
    const bars = barsRef.current
    if (!chart || !bars.length) return
    const range = chart.timeScale().getVisibleLogicalRange()
    /* Kalau time scale belum settle (range null) JANGAN fit seluruh data —
       pakai VISIBLE_BARS bar terakhir, sesuai yang tampil di layar. */
    const from = range ? Math.max(0, Math.floor(range.from)) : Math.max(0, bars.length - VISIBLE_BARS)
    const to = range ? Math.min(bars.length - 1, Math.ceil(range.to)) : bars.length - 1
    let lo = Infinity
    let hi = -Infinity
    for (let i = from; i <= to; i++) {
      const b = bars[i]
      if (!b) continue
      if (b.low < lo) lo = b.low
      if (b.high > hi) hi = b.high
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return
    const pad = (hi - lo) * 0.06
    chart.priceScale('right').setVisibleRange({ from: lo - pad, to: hi + pad })
  }, [])

  /* ── Isi data indikator overlay (SMA/EMA/BB) dari barsRef ───────────── */
  const updateOverlayIndicators = useCallback(() => {
    const bars = barsRef.current
    if (!bars.length) return
    const closes = bars.map((b) => b.close)
    const mapWithStart = (
      pts: Array<{ time: number; value: number }>,
      startIdx: number,
    ): Array<{ time: UTCTimestamp; value: number }> =>
      pts.map((p, i) => ({ time: bars[i + startIdx].time as UTCTimestamp, value: p.value }))
    smaRef.current?.setData(mapWithStart(sma(closes, SMA_PERIOD), SMA_PERIOD - 1))
    emaRef.current?.setData(mapWithStart(ema(closes, EMA_PERIOD), EMA_PERIOD - 1))
    const bb = bollinger(closes)
    bbUpperRef.current?.setData(mapWithStart(bb.upper, BB_PERIOD - 1))
    bbMiddleRef.current?.setData(mapWithStart(bb.middle, BB_PERIOD - 1))
    bbLowerRef.current?.setData(mapWithStart(bb.lower, BB_PERIOD - 1))
  }, [])

  /* ── Isi data indikator pane (RSI/MACD) — hanya kalau pane-nya ada ──── */
  const updatePaneIndicators = useCallback(() => {
    const bars = barsRef.current
    if (!bars.length) return
    const closes = bars.map((b) => b.close)
    const mapWithStart = (
      pts: Array<{ time: number; value: number }>,
      startIdx: number,
    ): Array<{ time: UTCTimestamp; value: number }> =>
      pts.map((p, i) => ({ time: bars[i + startIdx].time as UTCTimestamp, value: p.value }))
    if (rsiRef.current) {
      rsiRef.current.setData(mapWithStart(rsi(closes), RSI_PERIOD))
      const ref30 = bars.map((b) => ({ time: b.time as UTCTimestamp, value: 30 }))
      const ref70 = bars.map((b) => ({ time: b.time as UTCTimestamp, value: 70 }))
      rsiLowRef.current?.setData(ref30)
      rsiHighRef.current?.setData(ref70)
    }
    if (macdRef.current) {
      const m = macd(closes)
      macdRef.current.setData(mapWithStart(m.macd, m.macdStart))
      macdSignalRef.current?.setData(mapWithStart(m.signal, m.signalStart))
      macdHistRef.current?.setData(
        mapWithStart(m.hist, m.signalStart).map((d) => ({
          time: d.time,
          value: d.value,
          color: d.value >= 0 ? 'rgba(38,166,154,0.6)' : 'rgba(239,83,80,0.6)',
        })),
      )
    }
  }, [])

  /* ── Buat chart SEKALI (mount) ─────────────────────────────────────── */
  useEffect(() => {
    const container = containerRef.current
    if (!container) return

    const chart = createChart(container, {
      layout: {
        background: { type: ColorType.Solid, color: '#0b0b12' },
        textColor: 'rgba(255,255,255,0.55)',
        fontFamily: `-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`,
        fontSize: 11,
      },
      grid: {
        vertLines: { color: 'rgba(255,255,255,0.06)' },
        horzLines: { color: 'rgba(255,255,255,0.06)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: 'rgba(255,255,255,0.35)', labelBackgroundColor: '#10b981' },
        horzLine: { color: 'rgba(255,255,255,0.35)', labelBackgroundColor: '#10b981' },
      },
      rightPriceScale: { borderColor: 'rgba(255,255,255,0.10)' },
      timeScale: { borderColor: 'rgba(255,255,255,0.10)', timeVisible: true, secondsVisible: false },
      localization: { locale: 'id-ID' },
      /* Hilangkan logo "TV" TradingView di pojok kiri bawah (attribution
         bawaan Lightweight Charts — library-nya buatan TradingView).
         + CSS safety net #tv-attr-logo di JSX (jaga-jaga opsi dilewati). */
      attributionLogo: false,
    })
    chartRef.current = chart

    const candles = chart.addSeries(CandlestickSeries, {
      upColor: '#26a69a',
      downColor: '#ef5350',
      wickUpColor: '#26a69a',
      wickDownColor: '#ef5350',
      borderVisible: false,
      priceFormat: { type: 'price', precision: decimals, minMove: Math.pow(10, -decimals) },
      priceLineVisible: true,
      lastValueVisible: true,
    })
    candleRef.current = candles

    const volume = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: '',
      lastValueVisible: false,
      priceLineVisible: false,
    })
    volume.applyOptions({ scaleMargins: { top: 0.85, bottom: 0 } })
    candles.applyOptions({ scaleMargins: { top: 0.05, bottom: 0.05 } })
    volumeRef.current = volume

    const smaLine = chart.addSeries(LineSeries, {
      color: '#3b82f6',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    })
    smaRef.current = smaLine

    const emaLine = chart.addSeries(LineSeries, {
      color: '#f59e0b',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    })
    emaRef.current = emaLine

    const bbU = chart.addSeries(LineSeries, {
      color: 'rgba(167,139,250,0.85)',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
      visible: false,
    })
    const bbM = chart.addSeries(LineSeries, {
      color: 'rgba(148,163,184,0.7)',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
      visible: false,
    })
    const bbL = chart.addSeries(LineSeries, {
      color: 'rgba(167,139,250,0.85)',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
      visible: false,
    })
    bbUpperRef.current = bbU
    bbMiddleRef.current = bbM
    bbLowerRef.current = bbL

    /* Watermark DIHAPUS (1 Des): teks besar di tengah chart dikomplain
       menutupi candle — branding cukup dari judul + legenda OHLC. */
    /* Primitive trendline (digambar di pane utama). */
    const primitive = new TrendlinePrimitive({
      chart: () => chartRef.current,
      series: () => candleRef.current,
      bars: () => barsRef.current,
      lines: () => linesRef.current,
      pending: () => pendingRef.current,
    })
    primitiveRef.current = primitive
    chart.panes()[0].attachPrimitive(primitive)

    /* Primitive Fibonacci (digambar di pane utama, di samping trendline). */
    const fiboPrimitive = new FiboPrimitive({
      chart: () => chartRef.current,
      series: () => candleRef.current,
      bars: () => barsRef.current,
      fibos: () => fibosRef.current,
      pending: () => pendingRef.current,
      format: (pr: number) => fmt(pr),
    })
    fiboPrimitiveRef.current = fiboPrimitive
    chart.panes()[0].attachPrimitive(fiboPrimitive)

    /* Klik = pasang anchor (trendline atau fibo, sesuai mode gambar aktif). */
    const onClick = (param: MouseEventParams) => {
      const mode = drawModeRef.current
      if (mode === 'off') return
      if (!param || !param.point || typeof param.time !== 'number') return
      const mainPane = chartRef.current?.panes()[0]
      if (mainPane && param.point.y > mainPane.getHeight()) return /* ketuk di pane RSI/MACD — abaikan */
      const price = candleRef.current?.coordinateToPrice(param.point.y)
      if (price === null || price === undefined || !Number.isFinite(price)) return
      const anchor: Anchor = { t: param.time as number, p: price }
      const pending = pendingRef.current
      if (!pending) {
        pendingRef.current = anchor
        setPendingAnchor(anchor)
        requestPrimitiveRedraw()
        return
      }
      if (pending.t === anchor.t) return /* titik kedua di bar yang sama — abaikan */
      if (mode === 'fibo') {
        const next: Fibo[] = [
          ...fibosRef.current,
          { id: `${Date.now()}-${fibosRef.current.length}`, t1: pending.t, p1: pending.p, t2: anchor.t, p2: anchor.p },
        ]
        fibosRef.current = next
        pendingRef.current = null
        setFibos(next)
        setPendingAnchor(null)
        requestPrimitiveRedraw()
        return
      }
      const color = TRENDLINE_COLORS[linesRef.current.length % TRENDLINE_COLORS.length]
      const next: Trendline[] = [
        ...linesRef.current,
        { id: `${Date.now()}-${linesRef.current.length}`, t1: pending.t, p1: pending.p, t2: anchor.t, p2: anchor.p, color },
      ]
      linesRef.current = next
      pendingRef.current = null
      setLines(next)
      setPendingAnchor(null)
      requestPrimitiveRedraw()
    }
    chart.subscribeClick(onClick)

    chart.subscribeCrosshairMove((param) => {
      if (!param || !param.time) {
        hoveringRef.current = false
        const last = barsRef.current[barsRef.current.length - 1]
        if (last) setOhlc(last)
        return
      }
      hoveringRef.current = true
      const bar = barsRef.current.find((b) => b.time === (param.time as number))
      if (bar) setOhlc(bar)
    })

    /* Refit harga tiap range waktu berubah (pan/zoom/scroll + bar baru). */
    chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
      fitPriceRange()
    })

    const resize = () => {
      if (!containerRef.current) return
      chart.applyOptions({
        width: containerRef.current.clientWidth,
        height: containerRef.current.clientHeight,
      })
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(container)

    return () => {
      ro.disconnect()
      chart.unsubscribeClick(onClick)
      chart.remove()
      chartRef.current = null
      candleRef.current = null
      volumeRef.current = null
      smaRef.current = null
      emaRef.current = null
      bbUpperRef.current = null
      bbMiddleRef.current = null
      bbLowerRef.current = null
      rsiPaneRef.current = null
      rsiRef.current = null
      rsiLowRef.current = null
      rsiHighRef.current = null
      macdPaneRef.current = null
      macdRef.current = null
      macdSignalRef.current = null
      macdHistRef.current = null
      primitiveRef.current = null
      fiboPrimitiveRef.current = null
      barsRef.current = []
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /* ── Desimal berubah (ganti simbol) → format harga ikut ───────────── */
  useEffect(() => {
    candleRef.current?.applyOptions({
      priceFormat: { type: 'price', precision: decimals, minMove: Math.pow(10, -decimals) },
    })
  }, [decimals])

  /* ── Toggle indikator overlay ─────────────────────────────────────── */
  useEffect(() => {
    smaRef.current?.applyOptions({ visible: prefs.sma })
  }, [prefs.sma])
  useEffect(() => {
    emaRef.current?.applyOptions({ visible: prefs.ema })
  }, [prefs.ema])
  useEffect(() => {
    const v = prefs.bb
    bbUpperRef.current?.applyOptions({ visible: v })
    bbMiddleRef.current?.applyOptions({ visible: v })
    bbLowerRef.current?.applyOptions({ visible: v })
  }, [prefs.bb])

  /* ── Pane RSI (buat/hapus sesuai toggle) ──────────────────────────── */
  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    if (prefs.rsi && !rsiPaneRef.current) {
      const pane = chart.addPane()
      pane.setStretchFactor(0.3)
      const rsiLine = pane.addSeries(LineSeries, {
        color: '#c084fc',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      })
      const low = pane.addSeries(LineSeries, {
        color: 'rgba(255,255,255,0.25)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      })
      const high = pane.addSeries(LineSeries, {
        color: 'rgba(255,255,255,0.25)',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      })
      rsiPaneRef.current = pane
      rsiRef.current = rsiLine
      rsiLowRef.current = low
      rsiHighRef.current = high
      /* Skala RSI tetap 0–100 (bukan auto). */
      rsiLine.priceScale().setVisibleRange({ from: 0, to: 100 })
      updatePaneIndicators()
    } else if (!prefs.rsi && rsiPaneRef.current) {
      chart.removePane(rsiPaneRef.current.paneIndex())
      rsiPaneRef.current = null
      rsiRef.current = null
      rsiLowRef.current = null
      rsiHighRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs.rsi])

  /* ── Pane MACD (buat/hapus sesuai toggle) ─────────────────────────── */
  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    if (prefs.macd && !macdPaneRef.current) {
      const pane = chart.addPane()
      pane.setStretchFactor(0.35)
      const hist = pane.addSeries(HistogramSeries, {
        priceFormat: { type: 'volume' },
        priceLineVisible: false,
        lastValueVisible: false,
      })
      const macdLine = pane.addSeries(LineSeries, {
        color: '#3b82f6',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      })
      const sigLine = pane.addSeries(LineSeries, {
        color: '#f59e0b',
        lineWidth: 1,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
      })
      macdPaneRef.current = pane
      macdHistRef.current = hist
      macdRef.current = macdLine
      macdSignalRef.current = sigLine
      updatePaneIndicators()
    } else if (!prefs.macd && macdPaneRef.current) {
      chart.removePane(macdPaneRef.current.paneIndex())
      macdPaneRef.current = null
      macdRef.current = null
      macdSignalRef.current = null
      macdHistRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs.macd])

  /* ── Muat data saat simbol/TF berubah atau retry ───────────────────── */
  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    fetchCandles(symbol, interval, INITIAL_LIMIT, false)
      .then((bars) => {
        if (cancelled) return
        barsRef.current = bars
        const candleData = bars.map((b) => ({
          time: b.time as UTCTimestamp,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
        }))
        candleRef.current?.setData(candleData)
        volumeRef.current?.setData(
          bars.map((b) => ({
            time: b.time as UTCTimestamp,
            value: b.volume ?? 0,
            color: b.close >= b.open ? 'rgba(38,166,154,0.45)' : 'rgba(239,83,80,0.45)',
          })),
        )
        updateOverlayIndicators()
        updatePaneIndicators()
        const last = bars[bars.length - 1]
        if (last) setOhlc(last)
        /* Terapkan view 90 bar terakhir + fit rapat — diulang beberapa
           kali karena setVisibleLogicalRange saat load sering tidak
           nempel (time scale belum settle / setData me-reset view;
           bukti re-tes 1 Des 17:23: sumbu tetap $140). */
        const applyView = () => {
          chartRef.current
            ?.timeScale()
            .setVisibleLogicalRange({ from: Math.max(0, bars.length - VISIBLE_BARS), to: bars.length })
          fitPriceRange()
        }
        applyView()
        requestAnimationFrame(applyView)
        window.setTimeout(() => { if (!cancelled) applyView() }, 300)
        window.setTimeout(() => { if (!cancelled) applyView() }, 1000)
        setLoading(false)
      })
      .catch((e) => {
        if (cancelled) return
        setError(e instanceof Error ? e.message : 'Gagal memuat data candle.')
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, interval, reloadTick])

  /* ── Live update: poll 3 bar terakhir tiap 10 dtk ─────────────────── */
  useEffect(() => {
    if (loading || error) return
    const id = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return
      fetchCandles(symbol, interval, 3, true)
        .then((fresh) => {
          if (!fresh.length || !barsRef.current.length) return
          const bars = barsRef.current
          let appended = false
          for (const b of fresh) {
            const idx = bars.findIndex((x) => x.time === b.time)
            if (idx >= 0) bars[idx] = b
            else if (b.time > bars[bars.length - 1].time) {
              bars.push(b)
              appended = true
            }
          }
          barsRef.current = bars
          const candleSeries = candleRef.current
          const volumeSeries = volumeRef.current
          if (!candleSeries || !volumeSeries) return
          for (const b of fresh) {
            candleSeries.update({
              time: b.time as UTCTimestamp,
              open: b.open,
              high: b.high,
              low: b.low,
              close: b.close,
            })
            volumeSeries.update({
              time: b.time as UTCTimestamp,
              value: b.volume ?? 0,
              color: b.close >= b.open ? 'rgba(38,166,154,0.45)' : 'rgba(239,83,80,0.45)',
            })
          }
          updateOverlayIndicators()
          updatePaneIndicators()
        /* Kalau view kembali melebar ke seluruh data (setData me-reset),
           terapkan lagi view 90 bar — kecuali user sedang melihat histori
           (range.to belum sampai bar terakhir). */
        {
          const c = chartRef.current
          const b = barsRef.current
          const r = c?.timeScale().getVisibleLogicalRange()
          if (c && b.length && r && r.to >= b.length - 1 && r.to - r.from > VISIBLE_BARS + 10) {
            c.timeScale().setVisibleLogicalRange({ from: Math.max(0, b.length - VISIBLE_BARS), to: b.length })
            fitPriceRange()
          }
        }
        if (appended) fitPriceRange()
          if (!hoveringRef.current) {
            const last = bars[bars.length - 1]
            if (last) setOhlc(last)
          }
        })
        .catch(() => { /* poll gagal sekali = diam, coba lagi 10 dtk berikut */ })
    }, LIVE_POLL_MS)
    return () => window.clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, interval, loading, error])

  const changePct =
    ohlc && barsRef.current.length > 1
      ? ((ohlc.close - barsRef.current[0].open) / barsRef.current[0].open) * 100
      : null

  const togglePref = (key: 'sma' | 'ema' | 'bb' | 'rsi' | 'macd') =>
    setPrefs((p) => ({ ...p, [key]: !p[key] }))

  const clearLines = () => {
    linesRef.current = []
    pendingRef.current = null
    setLines([])
    setPendingAnchor(null)
    requestPrimitiveRedraw()
  }

  const clearFibos = () => {
    fibosRef.current = []
    pendingRef.current = null
    setFibos([])
    setPendingAnchor(null)
    requestPrimitiveRedraw()
  }

  const chip = (active: boolean, activeCls: string) =>
    `rounded-md px-2 py-1 text-[11px] font-semibold border transition-colors cursor-pointer shrink-0 ${
      active ? activeCls : 'bg-black/50 border-white/15 text-white/50 hover:text-white/80'
    }`

  return (
    <div className={`relative w-full h-full ${className}`} aria-label={`Chart Luxtradee ${symbol}`}>
      {/* Safety net: sembunyikan logo attribution TradingView apa pun yang terjadi. */}
      <style>{'#tv-attr-logo{display:none!important}'}</style>
      <div ref={containerRef} className="relative z-0 w-full h-full" />

      {/* Legenda OHLC + toolbar indikator/gambar */}
      <div className="absolute top-2 left-2 right-2 z-20 flex flex-col gap-1.5 pointer-events-none">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="bg-black/50 backdrop-blur-sm rounded-lg px-2.5 py-1.5 text-[11px] leading-4 text-white/80 min-w-0">
            <span className="font-bold text-white">{symbol}</span>
            <span className="text-white/50"> · {interval} · </span>
            <span className="text-white/60">O</span> {fmt(ohlc?.open)}{' '}
            <span className="text-white/60">H</span> {fmt(ohlc?.high)}{' '}
            <span className="text-white/60">L</span> {fmt(ohlc?.low)}{' '}
            <span className="text-white/60">C</span>{' '}
            <span className={ohlc && ohlc.close >= ohlc.open ? 'text-emerald-400 font-semibold' : 'text-red-400 font-semibold'}>
              {fmt(ohlc?.close)}
            </span>
            {changePct !== null && (
              <span className={changePct >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                {' '}({changePct >= 0 ? '+' : ''}{changePct.toFixed(2)}%)
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              setDrawMode((v) => (v === 'trendline' ? 'off' : 'trendline'))
              setPendingAnchor(null)
              pendingRef.current = null
              requestPrimitiveRedraw()
            }}
            aria-pressed={drawMode === 'trendline'}
            className={`rounded-md px-2 py-1 text-[11px] font-semibold border transition-colors cursor-pointer shrink-0 pointer-events-auto ${
              drawMode === 'trendline'
                ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200'
                : 'bg-black/50 border-white/15 text-white/70 hover:text-white'
            }`}
          >
            Trendline
          </button>
          <button
            type="button"
            onClick={() => {
              setDrawMode((v) => (v === 'fibo' ? 'off' : 'fibo'))
              setPendingAnchor(null)
              pendingRef.current = null
              requestPrimitiveRedraw()
            }}
            aria-pressed={drawMode === 'fibo'}
            className={`rounded-md px-2 py-1 text-[11px] font-semibold border transition-colors cursor-pointer shrink-0 pointer-events-auto ${
              drawMode === 'fibo'
                ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200'
                : 'bg-black/50 border-white/15 text-white/70 hover:text-white'
            }`}
          >
            Fibo
          </button>
        </div>
        <div className="flex gap-1.5 overflow-x-auto pointer-events-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <button type="button" onClick={() => togglePref('sma')} aria-pressed={prefs.sma} className={chip(prefs.sma, 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200')}>
            SMA 20
          </button>
          <button type="button" onClick={() => togglePref('ema')} aria-pressed={prefs.ema} className={chip(prefs.ema, 'bg-amber-500/25 border-amber-400/50 text-amber-200')}>
            EMA 50
          </button>
          <button type="button" onClick={() => togglePref('bb')} aria-pressed={prefs.bb} className={chip(prefs.bb, 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200')}>
            Bollinger
          </button>
          <button type="button" onClick={() => togglePref('rsi')} aria-pressed={prefs.rsi} className={chip(prefs.rsi, 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200')}>
            RSI 14
          </button>
          <button type="button" onClick={() => togglePref('macd')} aria-pressed={prefs.macd} className={chip(prefs.macd, 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200')}>
            MACD
          </button>
          {lines.length > 0 && (
            <button
              type="button"
              onClick={clearLines}
              className="rounded-md px-2 py-1 text-[11px] font-semibold border transition-colors cursor-pointer shrink-0 bg-red-500/20 border-red-400/40 text-red-200"
            >
              Hapus garis ({lines.length})
            </button>
          )}
          {fibos.length > 0 && (
            <button
              type="button"
              onClick={clearFibos}
              className="rounded-md px-2 py-1 text-[11px] font-semibold border transition-colors cursor-pointer shrink-0 bg-red-500/20 border-red-400/40 text-red-200"
            >
              Hapus fibo ({fibos.length})
            </button>
          )}
        </div>
      </div>

      {drawMode !== 'off' && (
        <div className="absolute bottom-2 left-1/2 -translate-x-1/2 z-20 bg-emerald-500/25 border border-emerald-400/50 backdrop-blur-sm rounded-lg px-3 py-1.5 text-[11px] font-medium text-emerald-100 whitespace-nowrap pointer-events-none">
          {pendingAnchor
            ? 'Titik pertama dipasang — ketuk titik kedua'
            : drawMode === 'fibo'
              ? 'Ketuk 2 titik (swing high/low) untuk menggambar Fibonacci'
              : 'Ketuk 2 titik di chart untuk menggambar garis tren'}
        </div>
      )}

      {loading && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#0b0b12]/80">
          <div className="flex flex-col items-center gap-2">
            <div className="w-6 h-6 border-2 border-emerald-400 border-t-transparent rounded-full animate-spin" />
            <span className="text-white/40 text-xs">Memuat chart Luxtradee…</span>
          </div>
        </div>
      )}

      {error && !loading && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#0b0b12]">
          <div className="text-center px-6">
            <p className="text-white/70 text-sm font-medium">Chart Luxtradee gagal dimuat</p>
            <p className="text-white/40 text-xs mt-1 max-w-xs mx-auto">{error}</p>
            <button
              type="button"
              onClick={() => setReloadTick((t) => t + 1)}
              className="mt-4 px-4 py-2 bg-emerald-500/20 border border-emerald-400/40 rounded-lg text-xs font-semibold text-emerald-200 hover:bg-emerald-500/30 transition-colors cursor-pointer"
            >
              Coba Lagi
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
