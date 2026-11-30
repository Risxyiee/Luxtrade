'use client'

/**
 * ============================================================
 * LuxChart — chart candlestick bermerek Luxtradee (ganti penuh
 * widget TradingView di dashboard, 30 Nov 2026).
 * ============================================================
 * Lightweight Charts v5.3.0 (sudah di package.json) + datafeed
 * internal /api/candles (TV WS → TwelveData). Tanpa iframe, tanpa
 * script eksternal, tanpa branding TradingView.
 *
 * v1: candlestick + volume + SMA 20 + EMA 50 (toggle), crosshair +
 * legenda OHLC, zoom/pan, watermark "Luxtradee", live update
 * (poll candle terakhir tiap 10 dtk, nocache limit=3), loading /
 * error jujur (tanpa mock).
 *
 * TIDAK ada di v1 (sengaja): 100+ indikator, drawing tools, kotak
 * cari simbol (11 chip di ChartTab sudah mencakup simbol utama),
 * multi-chart. Itu v1.1+.
 *
 * Catatan: chart dibuat SEKALI saat mount; ganti simbol/TF hanya
 * mengganti data (setData) supaya tidak ada flicker + posisi
 * scroll user tidak hilang sia-sia.
 * ============================================================
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  createChart,
  createTextWatermark,
  type IChartApi,
  type ISeriesApi,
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
const INITIAL_LIMIT = 300
const LIVE_POLL_MS = 10_000
const VISIBLE_BARS = 120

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

interface LuxChartProps {
  symbol?: string
  interval?: string
  className?: string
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
  const barsRef = useRef<Candle[]>([])
  const hoveringRef = useRef(false)

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [ohlc, setOhlc] = useState<Candle | null>(null)
  const [showSma, setShowSma] = useState(true)
  const [showEma, setShowEma] = useState(true)
  const [reloadTick, setReloadTick] = useState(0)

  const decimals = DECIMALS[symbol?.toUpperCase() ?? ''] ?? 2
  const fmt = useCallback(
    (n: number | undefined | null) =>
      typeof n === 'number' && Number.isFinite(n)
        ? n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
        : '—',
    [decimals],
  )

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
        vertLine: { color: 'rgba(255,255,255,0.35)', labelBackgroundColor: '#3b82f6' },
        horzLine: { color: 'rgba(255,255,255,0.35)', labelBackgroundColor: '#3b82f6' },
      },
      rightPriceScale: { borderColor: 'rgba(255,255,255,0.10)' },
      timeScale: { borderColor: 'rgba(255,255,255,0.10)', timeVisible: true, secondsVisible: false },
      localization: { locale: 'id-ID' },
      /* Hilangkan logo "TV" TradingView di pojok kiri bawah (attribution
         bawaan Lightweight Charts — library-nya buatan TradingView). */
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
    candles.applyOptions({ scaleMargins: { top: 0.05, bottom: 0.2 } })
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

    /* Watermark "Luxtradee" — identitas chart (bukan TradingView). */
    try {
      createTextWatermark(chart.panes()[0], {
        visible: true,
        horzAlign: 'center',
        vertAlign: 'center',
        lines: [
          {
            text: 'Luxtradee',
            color: 'rgba(255,255,255,0.05)',
            fontSize: 64,
            fontFamily: `-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`,
            fontStyle: 'bold',
          },
        ],
      })
    } catch { /* watermark opsional — chart tetap jalan tanpanya */ }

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
      chart.remove()
      chartRef.current = null
      candleRef.current = null
      volumeRef.current = null
      smaRef.current = null
      emaRef.current = null
      barsRef.current = []
    }
  }, [])

  /* ── Desimal berubah (ganti simbol) → format harga ikut ───────────── */
  useEffect(() => {
    candleRef.current?.applyOptions({
      priceFormat: { type: 'price', precision: decimals, minMove: Math.pow(10, -decimals) },
    })
  }, [decimals])

  /* ── Toggle indikator ──────────────────────────────────────────────── */
  useEffect(() => {
    smaRef.current?.applyOptions({ visible: showSma })
  }, [showSma])
  useEffect(() => {
    emaRef.current?.applyOptions({ visible: showEma })
  }, [showEma])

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
        const closes = bars.map((b) => b.close)
        smaRef.current?.setData(
          sma(closes, SMA_PERIOD).map((p, i) => ({
            time: bars[i + SMA_PERIOD - 1].time as UTCTimestamp,
            value: p.value,
          })),
        )
        emaRef.current?.setData(
          ema(closes, EMA_PERIOD).map((p, i) => ({
            time: bars[i + EMA_PERIOD - 1].time as UTCTimestamp,
            value: p.value,
          })),
        )
        const last = bars[bars.length - 1]
        if (last) setOhlc(last)
        chartRef.current
          ?.timeScale()
          .setVisibleLogicalRange({ from: Math.max(0, bars.length - VISIBLE_BARS), to: bars.length })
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
          for (const b of fresh) {
            const idx = bars.findIndex((x) => x.time === b.time)
            if (idx >= 0) bars[idx] = b
            else if (b.time > bars[bars.length - 1].time) bars.push(b)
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
          const closes = bars.map((b) => b.close)
          smaRef.current?.setData(
            sma(closes, SMA_PERIOD).map((p, i) => ({
              time: bars[i + SMA_PERIOD - 1].time as UTCTimestamp,
              value: p.value,
            })),
          )
          emaRef.current?.setData(
            ema(closes, EMA_PERIOD).map((p, i) => ({
              time: bars[i + EMA_PERIOD - 1].time as UTCTimestamp,
              value: p.value,
            })),
          )
          if (!hoveringRef.current) {
            const last = bars[bars.length - 1]
            if (last) setOhlc(last)
          }
        })
        .catch(() => { /* poll gagal sekali = diam, coba lagi 10 dtk berikut */ })
    }, LIVE_POLL_MS)
    return () => window.clearInterval(id)
  }, [symbol, interval, loading, error])

  const changePct =
    ohlc && barsRef.current.length > 1
      ? ((ohlc.close - barsRef.current[0].open) / barsRef.current[0].open) * 100
      : null

  return (
    <div className={`relative w-full h-full ${className}`} aria-label={`Chart Luxtradee ${symbol}`}>
      <div ref={containerRef} className="w-full h-full" />

      {/* Legenda OHLC + toggle indikator */}
      <div className="absolute top-2 left-2 right-2 flex items-start justify-between gap-2 pointer-events-none">
        <div className="bg-black/50 backdrop-blur-sm rounded-lg px-2.5 py-1.5 text-[11px] leading-4 text-white/80">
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
        <div className="flex gap-1.5 pointer-events-auto shrink-0">
          <button
            type="button"
            onClick={() => setShowSma((v) => !v)}
            aria-pressed={showSma}
            className={`rounded-md px-2 py-1 text-[11px] font-semibold border transition-colors cursor-pointer ${
              showSma
                ? 'bg-blue-500/25 border-blue-400/50 text-blue-200'
                : 'bg-black/50 border-white/15 text-white/50 hover:text-white/80'
            }`}
          >
            SMA 20
          </button>
          <button
            type="button"
            onClick={() => setShowEma((v) => !v)}
            aria-pressed={showEma}
            className={`rounded-md px-2 py-1 text-[11px] font-semibold border transition-colors cursor-pointer ${
              showEma
                ? 'bg-amber-500/25 border-amber-400/50 text-amber-200'
                : 'bg-black/50 border-white/15 text-white/50 hover:text-white/80'
            }`}
          >
            EMA 50
          </button>
        </div>
      </div>

      {loading && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#0b0b12]/80">
          <div className="flex flex-col items-center gap-2">
            <div className="w-6 h-6 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
            <span className="text-white/40 text-xs">Memuat chart Luxtradee…</span>
          </div>
        </div>
      )}

      {error && !loading && (
        <div className="absolute inset-0 flex items-center justify-center bg-[#0b0b12]">
          <div className="text-center px-6">
            <p className="text-white/70 text-sm font-medium">Chart Luxtradee gagal dimuat</p>
            <p className="text-white/40 text-xs mt-1 max-w-xs mx-auto">{error}</p>
            <button
              type="button"
              onClick={() => setReloadTick((t) => t + 1)}
              className="mt-4 px-4 py-2 bg-blue-500/20 border border-blue-400/40 rounded-lg text-xs font-semibold text-blue-200 hover:bg-blue-500/30 transition-colors cursor-pointer"
            >
              Coba Lagi
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
