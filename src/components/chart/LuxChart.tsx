'use client'

import { X, MousePointer2, TrendingUp, Percent, Shapes, Trash2 } from 'lucide-react'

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
 *
 * v3 (2 Des — permintaan user "semua alat gambar TradingView"):
 *  - ±30 alat gambar generik (Peralatan tren, Gann & Fibonacci, Motif,
 *    Proyeksi) lewat satu primitive DrawingsPrimitive; menu "Gambar".
 *  - Fix sumbu lebar: view 90 bar diterapkan lagi tiap resize (barSpacing
 *    dihitung dari lebar — di layar lebar, spacing lama menampilkan >90 bar).
 *  - Toolbar digeser dari sumbu harga (right-16) — tombol Fibo sempat
 *    menutupi label harga teratas.
 * ============================================================
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
  type Coordinate,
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

const TRENDLINE_COLORS = ['#f472b6', '#38bdf8', '#60a5fa', '#fbbf24', '#c084fc']
const INDICATOR_STORE_KEY = 'lux:chart-indicators'

/* ── Setelan per garis ala TradingView (2 Des, permintaan user: "setiap
   tool ada setingannya entah warna teks garis putus-putus atau garis
   biasa tebal tipis") — panel 4 tab (Corak/Teks/Koordinat/Visibilitas)
   untuk SEMUA tool: trendline, fibo, 72 generik. Style ikut objek
   garis (localStorage yang sudah ada), jadi gambar lama tetap kebuka
   (style undefined = default). */
type LineDash = 'solid' | 'dashed' | 'dotted'
type TextAlignH = 'left' | 'center' | 'right'
type TextAlignV = 'top' | 'middle' | 'bottom'

interface DrawingStyle {
  color: string
  width: number /* 1–5 */
  dash: LineDash
  text: string
  textSize: number /* 8–20 */
  bold: boolean
  italic: boolean
  alignH: TextAlignH
  alignV: TextAlignV
  textColor: string /* warna label teks (default = warna garis) */
  visible: boolean
  showText: boolean
  extendLeft: boolean
  extendRight: boolean
}

/* Palet warna panel setelan (TV punya ~20 warna; 12 sudah cukup). */
const STYLE_COLORS = [
  '#ffffff', '#94a3b8', '#000000', '#ef4444', '#f97316', '#f59e0b',
  '#84cc16', '#22c55e', '#14b8a6', '#06b6d4', '#3b82f6', '#8b5cf6',
  '#d946ef', '#ec4899', '#f43f5e', '#a16207',
]

function defaultStyle(color: string, width = 2): DrawingStyle {
  return {
    color,
    width,
    dash: 'solid',
    text: '',
    textSize: 12,
    bold: false,
    italic: false,
    alignH: 'left',
    alignV: 'middle',
    textColor: color,
    visible: true,
    showText: true,
    extendLeft: true,
    extendRight: true,
  }
}

/* Lebar default lama per alat (supaya gambar lama tidak berubah tampang):
   trendline & generik 1.5, fibo 1. */
function resolveStyle(style: DrawingStyle | undefined, fallbackColor: string, fallbackWidth = 2): DrawingStyle {
  if (!style) return defaultStyle(fallbackColor, fallbackWidth)
  return { ...defaultStyle(fallbackColor, fallbackWidth), ...style, color: style.color || fallbackColor }
}

/* Pola dash canvas (sudah × pixelRatio oleh pemanggil). */
function dashPattern(dash: LineDash): number[] {
  if (dash === 'dashed') return [6, 4]
  if (dash === 'dotted') return [2, 4]
  return []
}

/* Garis yang sedang dipilih (ketuk garis di chart) → panel setingan. */
type SelectedDrawing = { kind: 'line' | 'fibo' | 'drawing'; id: string } | null
const trendlineKey = (symbol: string) => `lux:trendlines:${symbol.toUpperCase()}`

interface Trendline {
  id: string
  t1: number
  p1: number
  t2: number
  p2: number
  color: string
  style?: DrawingStyle
}
interface Anchor {
  t: number
  p: number
}

/* ── Fibonacci retracement (1 Des, permintaan user: tools garis fibo) ── */
const FIBO_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]
const FIBO_COLOR = '#60a5fa'
const fiboKey = (symbol: string) => `lux:fibos:${symbol.toUpperCase()}`

interface Fibo {
  id: string
  t1: number
  p1: number
  t2: number
  p2: number
  style?: DrawingStyle
}
type DrawMode = 'off' | 'trendline' | 'fibo' | GenericKind

/* ── Alat gambar generik (2 Des, permintaan user: semua alat TradingView) ──
   Satu primitive + satu renderer untuk ±30 alat. Tiap alat = spec (jumlah
   ketukan, kategori, warna) + fungsi geometri di drawGeneric(). Trendline
   & Fibo lama DIBIARKAN apa adanya (sudah terverifikasi bekerja). */
type GenericKind =
  | 'segment' | 'ray' | 'info' | 'angle' | 'hline' | 'hray' | 'vline' | 'cross'
  | 'extline' | 'channel' | 'regression' | 'flat'
  | 'disjoin' | 'schiff' | 'schiffmod' | 'inside'
  | 'fibext' | 'fibchannel' | 'fibtime' | 'fibfan' | 'fibtime_trend'
  | 'fibcircle' | 'fibspiral' | 'fibarc' | 'fibwedge' | 'pitchfork' | 'gannbox'
  | 'gannboxpat' | 'gannsquare' | 'gannfan'
  | 'xabcd' | 'abcd' | 'elliott'
  | 'cypher' | 'hs' | 'trimotif' | 'threedrives' | 'elliottcorr' | 'elliotttri'
  | 'elliottdouble' | 'elliotttriple' | 'cycleline' | 'cycletime' | 'sine'
  | 'pricerange' | 'daterange' | 'pricedaterange' | 'longpos' | 'shortpos' | 'arrow'
  | 'predpos' | 'barpattern' | 'ghost' | 'sector' | 'vwap' | 'vpfr' | 'vpa'
  | 'brush' | 'marker' | 'arrowmarker' | 'uparrow' | 'downarrow' | 'rect'
  | 'rectrot' | 'path' | 'circle' | 'ellipse' | 'polyline' | 'triangle'
  | 'arc' | 'curve' | 'curve2'

interface Drawing {
  id: string
  kind: GenericKind
  anchors: Anchor[]
  color: string
  style?: DrawingStyle
}

type ToolTab = 'tren' | 'fib' | 'motif' | 'proyeksi' | 'geometris'

interface ToolSpec {
  kind: GenericKind
  label: string
  tab: ToolTab
  taps: number
  hint: string
  color: string
}

const TOOL_SPECS: Record<GenericKind, ToolSpec> = {
  segment: { kind: 'segment', label: 'Garis tren', tab: 'tren', taps: 2, hint: 'Ketuk 2 titik untuk garis tren (segmen)', color: '#f472b6' },
  ray: { kind: 'ray', label: 'Sinar', tab: 'tren', taps: 2, hint: 'Ketuk 2 titik untuk sinar (memanjang ke kanan)', color: '#38bdf8' },
  info: { kind: 'info', label: 'Garis Info', tab: 'tren', taps: 2, hint: 'Ketuk 2 titik untuk garis info (selisih harga)', color: '#fbbf24' },
  angle: { kind: 'angle', label: 'Sudut Tren', tab: 'tren', taps: 2, hint: 'Ketuk 2 titik untuk sudut tren', color: '#60a5fa' },
  hline: { kind: 'hline', label: 'Garis Horizontal', tab: 'tren', taps: 1, hint: 'Ketuk 1 titik untuk garis horizontal', color: '#e2e8f0' },
  hray: { kind: 'hray', label: 'Sinar Horizontal', tab: 'tren', taps: 1, hint: 'Ketuk 1 titik untuk sinar horizontal', color: '#e2e8f0' },
  vline: { kind: 'vline', label: 'Garis vertikal', tab: 'tren', taps: 1, hint: 'Ketuk 1 titik untuk garis vertikal', color: '#fb923c' },
  cross: { kind: 'cross', label: 'Garis persilangan', tab: 'tren', taps: 1, hint: 'Ketuk 1 titik untuk tanda silang', color: '#f87171' },
  extline: { kind: 'extline', label: 'Garis perpanjangan', tab: 'tren', taps: 2, hint: 'Ketuk 2 titik untuk garis perpanjangan', color: '#f472b6' },
  channel: { kind: 'channel', label: 'Kanal Paralel', tab: 'tren', taps: 3, hint: 'Ketuk 2 titik garis dasar, lalu 1 titik offset kanal', color: '#38bdf8' },
  regression: { kind: 'regression', label: 'Tren Regresi', tab: 'tren', taps: 2, hint: 'Ketuk 2 titik untuk tren regresi (rentang bar)', color: '#f59e0b' },
  flat: { kind: 'flat', label: 'Puncak/Datar', tab: 'tren', taps: 2, hint: 'Ketuk 2 titik untuk garis datar (puncak/dasar)', color: '#e2e8f0' },
  disjoin: { kind: 'disjoin', label: 'Kanal Disjoin', tab: 'tren', taps: 3, hint: 'Ketuk 2 titik garis pertama, lalu 1 titik garis kedua (sejajar, panjang sama)', color: '#38bdf8' },
  schiff: { kind: 'schiff', label: 'Schiff pitchfork', tab: 'tren', taps: 3, hint: 'Ketuk 3 titik untuk Schiff pitchfork (median dari tengah A-B)', color: '#f59e0b' },
  schiffmod: { kind: 'schiffmod', label: 'Pitchfork Schiff Termodifikasi', tab: 'tren', taps: 3, hint: 'Ketuk 3 titik untuk Modified Schiff pitchfork', color: '#fbbf24' },
  inside: { kind: 'inside', label: 'Pitchfork Dalam', tab: 'tren', taps: 3, hint: 'Ketuk 3 titik untuk Inside pitchfork', color: '#f472b6' },
  fibext: { kind: 'fibext', label: 'Fib Ekstensi', tab: 'fib', taps: 3, hint: 'Ketuk 3 titik untuk Fib ekstensi (gerak + titik proyeksi)', color: '#60a5fa' },
  fibchannel: { kind: 'fibchannel', label: 'Fib Kanal', tab: 'fib', taps: 3, hint: 'Ketuk 3 titik untuk Fib kanal', color: '#60a5fa' },
  fibtime: { kind: 'fibtime', label: 'Fib zona waktu', tab: 'fib', taps: 2, hint: 'Ketuk 2 titik untuk zona waktu Fib', color: '#3b82f6' },
  fibfan: { kind: 'fibfan', label: 'Fib Kipas', tab: 'fib', taps: 2, hint: 'Ketuk 2 titik untuk kipas Fib', color: '#60a5fa' },
  fibtime_trend: { kind: 'fibtime_trend', label: 'Fib Waktu Tren', tab: 'fib', taps: 3, hint: 'Ketuk 3 titik untuk Fib waktu berbasis tren', color: '#3b82f6' },
  fibcircle: { kind: 'fibcircle', label: 'Fib Lingkaran', tab: 'fib', taps: 2, hint: 'Ketuk 2 titik untuk lingkaran Fib', color: '#93c5fd' },
  fibspiral: { kind: 'fibspiral', label: 'Fib spiral', tab: 'fib', taps: 2, hint: 'Ketuk 2 titik untuk spiral Fib', color: '#93c5fd' },
  fibarc: { kind: 'fibarc', label: 'Fib Busur', tab: 'fib', taps: 2, hint: 'Ketuk 2 titik untuk busur Fib', color: '#60a5fa' },
  fibwedge: { kind: 'fibwedge', label: 'Fib baji', tab: 'fib', taps: 3, hint: 'Ketuk 3 titik untuk baji Fib (puncak + 2 sisi)', color: '#fbbf24' },
  pitchfork: { kind: 'pitchfork', label: 'Pitchfan', tab: 'fib', taps: 3, hint: 'Ketuk 3 titik untuk Pitchfork', color: '#f59e0b' },
  gannbox: { kind: 'gannbox', label: 'Kotak Gann', tab: 'fib', taps: 2, hint: 'Ketuk 2 titik untuk kotak Gann', color: '#38bdf8' },
  gannboxpat: { kind: 'gannboxpat', label: 'Kotak Gann Paten', tab: 'fib', taps: 2, hint: 'Ketuk 2 titik untuk kotak Gann paten (grid + diagonal ganda)', color: '#38bdf8' },
  gannsquare: { kind: 'gannsquare', label: 'Persegi Gann', tab: 'fib', taps: 2, hint: 'Ketuk 2 titik untuk persegi Gann (sisi sama)', color: '#60a5fa' },
  gannfan: { kind: 'gannfan', label: 'Kipas Gann', tab: 'fib', taps: 2, hint: 'Ketuk 2 titik untuk kipas Gann (sudut 1×1, 1×2, 2×1, dst.)', color: '#fbbf24' },
  xabcd: { kind: 'xabcd', label: 'Pola XABCD', tab: 'motif', taps: 5, hint: 'Ketuk 5 titik untuk pola XABCD (X-A-B-C-D)', color: '#f472b6' },
  abcd: { kind: 'abcd', label: 'Pola ABCD', tab: 'motif', taps: 4, hint: 'Ketuk 4 titik untuk pola ABCD', color: '#fbbf24' },
  elliott: { kind: 'elliott', label: 'Elliott Impuls', tab: 'motif', taps: 6, hint: 'Ketuk 6 titik untuk gelombang Elliott (0-1-2-3-4-5)', color: '#60a5fa' },
  cypher: { kind: 'cypher', label: 'Motif Cypher', tab: 'motif', taps: 5, hint: 'Ketuk 5 titik untuk motif Cypher (X-A-B-C-D)', color: '#f472b6' },
  hs: { kind: 'hs', label: 'Head dan Shoulder', tab: 'motif', taps: 5, hint: 'Ketuk 5 titik untuk Head & Shoulders (bahu-kepala-bahu + neckline)', color: '#fbbf24' },
  trimotif: { kind: 'trimotif', label: 'Motif Segitiga', tab: 'motif', taps: 4, hint: 'Ketuk 4 titik untuk motif segitiga', color: '#38bdf8' },
  threedrives: { kind: 'threedrives', label: 'Three Drives Pattern', tab: 'motif', taps: 6, hint: 'Ketuk 6 titik untuk Three Drives (3 dorongan + 3 koreksi)', color: '#c084fc' },
  elliottcorr: { kind: 'elliottcorr', label: 'Gelombang koreksi Elliott', tab: 'motif', taps: 4, hint: 'Ketuk 4 titik untuk koreksi Elliott (0-A-B-C)', color: '#60a5fa' },
  elliotttri: { kind: 'elliotttri', label: 'Gelombang Segitiga Elliott', tab: 'motif', taps: 6, hint: 'Ketuk 6 titik untuk segitiga Elliott (A-B-C-D-E)', color: '#f472b6' },
  elliottdouble: { kind: 'elliottdouble', label: 'Gelombang Kombo Dobel Elliott', tab: 'motif', taps: 7, hint: 'Ketuk 7 titik untuk kombo dobel Elliott (W-X-Y)', color: '#fbbf24' },
  elliotttriple: { kind: 'elliotttriple', label: 'Gelombang Kombo Tripel Elliott', tab: 'motif', taps: 9, hint: 'Ketuk 9 titik untuk kombo tripel Elliott (W-X-Y-Z)', color: '#38bdf8' },
  cycleline: { kind: 'cycleline', label: 'Garis siklus', tab: 'motif', taps: 2, hint: 'Ketuk 2 titik untuk garis siklus (garis vertikal berulang)', color: '#60a5fa' },
  cycletime: { kind: 'cycletime', label: 'Siklus Waktu', tab: 'motif', taps: 3, hint: 'Ketuk 3 titik untuk siklus waktu (busur berulang)', color: '#f472b6' },
  sine: { kind: 'sine', label: 'Garis Sinus', tab: 'motif', taps: 3, hint: 'Ketuk 3 titik untuk garis sinus (gelombang)', color: '#c084fc' },
  pricerange: { kind: 'pricerange', label: 'Rentang Harga', tab: 'proyeksi', taps: 2, hint: 'Ketuk 2 titik untuk rentang harga', color: '#38bdf8' },
  daterange: { kind: 'daterange', label: 'Rentang Tanggal', tab: 'proyeksi', taps: 2, hint: 'Ketuk 2 titik untuk rentang tanggal', color: '#60a5fa' },
  pricedaterange: { kind: 'pricedaterange', label: 'Rentang Harga/Tanggal', tab: 'proyeksi', taps: 2, hint: 'Ketuk 2 titik untuk rentang harga & tanggal', color: '#fbbf24' },
  longpos: { kind: 'longpos', label: 'Posisi Long', tab: 'proyeksi', taps: 2, hint: 'Ketuk 2 titik untuk posisi Long (entry → target)', color: '#26a69a' },
  shortpos: { kind: 'shortpos', label: 'Posisi Short', tab: 'proyeksi', taps: 2, hint: 'Ketuk 2 titik untuk posisi Short (entry → target)', color: '#ef5350' },
  predpos: { kind: 'predpos', label: 'Prediksi posisi', tab: 'proyeksi', taps: 2, hint: 'Ketuk 2 titik untuk prediksi posisi (entry → proyeksi)', color: '#38bdf8' },
  barpattern: { kind: 'barpattern', label: 'Motif bar', tab: 'proyeksi', taps: 2, hint: 'Ketuk 2 titik untuk motif bar (proyeksi 3 bar)', color: '#fbbf24' },
  ghost: { kind: 'ghost', label: 'Ghost Feed', tab: 'proyeksi', taps: 2, hint: 'Ketuk 2 titik untuk Ghost Feed (bayangan pergerakan terakhir)', color: '#94a3b8' },
  sector: { kind: 'sector', label: 'Sektor', tab: 'proyeksi', taps: 3, hint: 'Ketuk 3 titik untuk sektor (sudut + busur)', color: '#f472b6' },
  vwap: { kind: 'vwap', label: 'VWAP Terjangkar', tab: 'proyeksi', taps: 2, hint: 'Ketuk 2 titik untuk VWAP terjangkar (dari bar jangkar)', color: '#fbbf24' },
  vpfr: { kind: 'vpfr', label: 'Profil Volume Rentang Tetap', tab: 'proyeksi', taps: 2, hint: 'Ketuk 2 titik untuk profil volume rentang tetap', color: '#60a5fa' },
  vpa: { kind: 'vpa', label: 'Profil volume terjangkar', tab: 'proyeksi', taps: 2, hint: 'Ketuk 2 titik untuk profil volume terjangkar', color: '#38bdf8' },
  brush: { kind: 'brush', label: 'Kuas', tab: 'geometris', taps: 3, hint: 'Ketuk 3 titik untuk kuas (kurva bebas)', color: '#f472b6' },
  marker: { kind: 'marker', label: 'Penanda', tab: 'geometris', taps: 1, hint: 'Ketuk 1 titik untuk penanda', color: '#fbbf24' },
  arrowmarker: { kind: 'arrowmarker', label: 'Penanda panah', tab: 'geometris', taps: 1, hint: 'Ketuk 1 titik untuk penanda panah', color: '#f472b6' },
  arrow: { kind: 'arrow', label: 'Panah', tab: 'geometris', taps: 2, hint: 'Ketuk 2 titik untuk panah', color: '#f472b6' },
  uparrow: { kind: 'uparrow', label: 'Tanda panah ke atas', tab: 'geometris', taps: 1, hint: 'Ketuk 1 titik untuk panah ke atas', color: '#60a5fa' },
  downarrow: { kind: 'downarrow', label: 'Tanda panah ke bawah', tab: 'geometris', taps: 1, hint: 'Ketuk 1 titik untuk panah ke bawah', color: '#f472b6' },
  rect: { kind: 'rect', label: 'Persegi', tab: 'geometris', taps: 2, hint: 'Ketuk 2 titik untuk persegi', color: '#38bdf8' },
  rectrot: { kind: 'rectrot', label: 'Persegi Terputar', tab: 'geometris', taps: 3, hint: 'Ketuk 3 titik untuk persegi terputar (sisi + tinggi)', color: '#fbbf24' },
  path: { kind: 'path', label: 'Jalur', tab: 'geometris', taps: 3, hint: 'Ketuk 3 titik untuk jalur (polyline + panah)', color: '#60a5fa' },
  circle: { kind: 'circle', label: 'Lingkaran', tab: 'geometris', taps: 2, hint: 'Ketuk 2 titik untuk lingkaran (pusat + tepi)', color: '#f472b6' },
  ellipse: { kind: 'ellipse', label: 'Elips', tab: 'geometris', taps: 2, hint: 'Ketuk 2 titik untuk elips', color: '#38bdf8' },
  polyline: { kind: 'polyline', label: 'Polyline', tab: 'geometris', taps: 4, hint: 'Ketuk 4 titik untuk polyline', color: '#fbbf24' },
  triangle: { kind: 'triangle', label: 'Segitiga', tab: 'geometris', taps: 3, hint: 'Ketuk 3 titik untuk segitiga', color: '#60a5fa' },
  arc: { kind: 'arc', label: 'Busur', tab: 'geometris', taps: 3, hint: 'Ketuk 3 titik untuk busur (lewat 3 titik)', color: '#c084fc' },
  curve: { kind: 'curve', label: 'Kurva', tab: 'geometris', taps: 3, hint: 'Ketuk 3 titik untuk kurva (kontrol + ujung)', color: '#f472b6' },
  curve2: { kind: 'curve2', label: 'Kurva ganda', tab: 'geometris', taps: 4, hint: 'Ketuk 4 titik untuk kurva ganda (2 kontrol)', color: '#38bdf8' },
}

const TOOL_TABS: Array<{ id: ToolTab; label: string }> = [
  { id: 'tren', label: 'Peralatan tren' },
  { id: 'fib', label: 'Gann & Fibonacci' },
  { id: 'motif', label: 'Motif' },
  { id: 'proyeksi', label: 'Proyeksi' },
  { id: 'geometris', label: 'Bentuk geometris' },
]

const drawingKey = (symbol: string) => `lux:drawings:${symbol.toUpperCase()}`

function loadDrawings(symbol: string): Drawing[] {
  try {
    const raw = window.localStorage.getItem(drawingKey(symbol))
    if (!raw) return []
    const arr = JSON.parse(raw) as Drawing[]
    if (!Array.isArray(arr)) return []
    return arr.filter(
      (d) =>
        d &&
        typeof d.kind === 'string' &&
        (TOOL_SPECS as Record<string, ToolSpec | undefined>)[d.kind] &&
        Array.isArray(d.anchors) &&
        d.anchors.length === (TOOL_SPECS as Record<string, ToolSpec>)[d.kind]!.taps &&
        d.anchors.every((a) => Number.isFinite(a?.t) && Number.isFinite(a?.p)),
    )
  } catch {
    return []
  }
}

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
  drag: () => Anchor | null
  selectedId: () => string | null
}

class TrendlineRenderer implements IPrimitivePaneRenderer {
  constructor(private _get: TrendlineGetter) {}

  draw(target: Parameters<IPrimitivePaneRenderer['draw']>[0]): void {
    const { chart, series, bars, lines, pending, drag, selectedId } = {
      chart: this._get.chart(),
      series: this._get.series(),
      bars: this._get.bars(),
      lines: this._get.lines(),
      pending: this._get.pending(),
      drag: this._get.drag(),
      selectedId: this._get.selectedId(),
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
        const st = resolveStyle(line.style, line.color, 1.5)
        if (!st.visible) continue
        const isSel = selectedId !== null && line.id === selectedId
        const slope = (line.p2 - line.p1) / (line.t2 - line.t1)
        /* Perpanjang garis: default selebar chart (perilaku lama).
           Kalau extend dimatikan, garis berhenti di anchor. */
        const tL = st.extendLeft ? leftTime : Math.min(line.t1, line.t2)
        const tR = st.extendRight ? rightTime : Math.max(line.t1, line.t2)
        const tA = Math.max(tL, leftTime)
        const tB = Math.min(tR, rightTime)
        if (tB <= tA) continue
        const x1 = X(tA)
        const x2 = X(tB)
        const yL = Y(line.p1 + slope * (tA - line.t1))
        const yR = Y(line.p1 + slope * (tB - line.t1))
        if (x1 === null || x2 === null || yL === null || yR === null) continue
        context.strokeStyle = st.color
        context.lineWidth = st.width * horizontalPixelRatio
        context.setLineDash(dashPattern(st.dash).map((d) => d * horizontalPixelRatio))
        context.beginPath()
        context.moveTo(x1, yL)
        context.lineTo(x2, yR)
        context.stroke()
        context.setLineDash([])
        /* Label teks kustom di tengah garis. */
        if (st.showText && st.text.trim()) {
          drawLabelPill(context, st.text, st.alignH === 'left' ? x1 + (x2 - x1) * 0.15 : st.alignH === 'right' ? x1 + (x2 - x1) * 0.85 : (x1 + x2) / 2, st.alignH === 'left' ? yL + (yR - yL) * 0.15 : st.alignH === 'right' ? yL + (yR - yL) * 0.85 : (yL + yR) / 2, st.textColor || st.color, st.textSize, st.bold, st.italic, st.alignH, st.alignV, horizontalPixelRatio, verticalPixelRatio)
        }
        for (const [t, p] of [
          [line.t1, line.p1],
          [line.t2, line.p2],
        ] as const) {
          const x = X(t)
          const y = Y(p)
          if (x === null || y === null) continue
          context.fillStyle = st.color
          context.beginPath()
          context.arc(x, y, 4 * horizontalPixelRatio, 0, Math.PI * 2)
          context.fill()
          if (isSel) {
            context.strokeStyle = '#ffffff'
            context.lineWidth = 1.5 * horizontalPixelRatio
            context.beginPath()
            context.arc(x, y, 12 * horizontalPixelRatio, 0, Math.PI * 2)
            context.stroke()
          }
        }
      }
      if (pending) {
        const x = X(pending.t)
        const y = Y(pending.p)
        if (x !== null && y !== null) {
          context.fillStyle = '#ffffff'
          context.beginPath()
          context.arc(x, y, 9 * horizontalPixelRatio, 0, Math.PI * 2)
          context.fill()
          context.strokeStyle = 'rgba(255,255,255,0.7)'
          context.lineWidth = 1 * horizontalPixelRatio
          context.stroke()
        }
        /* Preview live ala TradingView: garis dari titik pertama mengikuti
           kursor selama drag / setelah klik pertama (drag = titik kedua). */
        if (drag && drag.t !== pending.t) {
          const x2 = X(drag.t)
          const y2 = Y(drag.p)
          if (x !== null && y !== null && x2 !== null && y2 !== null) {
            const color = TRENDLINE_COLORS[lines.length % TRENDLINE_COLORS.length]
            context.strokeStyle = color
            context.lineWidth = 1.5 * horizontalPixelRatio
            context.beginPath()
            context.moveTo(x, y)
            context.lineTo(x2, y2)
            context.stroke()
            context.fillStyle = color
            context.beginPath()
            context.arc(x2, y2, 9 * horizontalPixelRatio, 0, Math.PI * 2)
            context.fill()
          }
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
  private _requestUpdate: (() => void) | null = null
  constructor(getter: TrendlineGetter) {
    this._views = [new TrendlineView(getter)]
  }
  attached(param: { requestUpdate: () => void }): void { this._requestUpdate = param.requestUpdate }
  detached(): void { this._requestUpdate = null }
  update(): void { this._requestUpdate?.() }
  paneViews(): readonly IPanePrimitivePaneView[] {
    return this._views
  }
  updateAllViews(): void {}
}

/* ── Primitive Fibonacci (level horizontal 0–100%, memanjang ke kanan) ── */

interface FiboGetter {
  chart: () => IChartApi | null
  series: () => ISeriesApi<'Candlestick'> | null
  bars: () => Candle[]
  fibos: () => Fibo[]
  pending: () => Anchor | null
  drag: () => Anchor | null
  format: (p: number) => string
  selectedId: () => string | null
}

class FiboRenderer implements IPrimitivePaneRenderer {
  constructor(private _get: FiboGetter) {}

  draw(target: Parameters<IPrimitivePaneRenderer['draw']>[0]): void {
    const { chart, series, bars, fibos, pending, drag, format, selectedId } = {
      chart: this._get.chart(),
      series: this._get.series(),
      bars: this._get.bars(),
      fibos: this._get.fibos(),
      pending: this._get.pending(),
      drag: this._get.drag(),
      format: this._get.format,
      selectedId: this._get.selectedId(),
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
      const drawOne = (t1: number, p1: number, t2: number, p2: number, st: DrawingStyle, isSel: boolean) => {
        const x1 = X(t1)
        const xR = X(rightTime)
        if (x1 === null || xR === null) return
        for (const level of FIBO_LEVELS) {
          const price = p1 + (p2 - p1) * level
          const y = Y(price)
          if (y === null) continue
          context.strokeStyle = st.color
          context.lineWidth = st.width * horizontalPixelRatio
          /* 'solid' = tampang lama (0%/100% penuh, sisanya putus-putus);
             'dashed'/'dotted' = semua level ikut pola itu. */
          const dash = st.dash === 'solid'
            ? (level === 0 || level === 1 ? [] : [4 * horizontalPixelRatio, 4 * horizontalPixelRatio])
            : dashPattern(st.dash).map((d) => d * horizontalPixelRatio)
          context.setLineDash(dash)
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
        /* Label teks kustom di tengah level 50%. */
        if (st.showText && st.text.trim()) {
          const y50 = Y(p1 + (p2 - p1) * 0.5)
          if (y50 !== null) {
            drawLabelPill(context, st.text, (x1 + xR) / 2, y50, st.textColor || st.color, st.textSize, st.bold, st.italic, st.alignH, st.alignV, horizontalPixelRatio, verticalPixelRatio)
          }
        }
        for (const [t, pr] of [[t1, p1], [t2, p2]] as const) {
          const x = X(t)
          const y = Y(pr)
          if (x === null || y === null) continue
          context.fillStyle = st.color
          context.beginPath()
          context.arc(x, y, 4 * horizontalPixelRatio, 0, Math.PI * 2)
          context.fill()
          if (isSel) {
            context.strokeStyle = '#ffffff'
            context.lineWidth = 1.5 * horizontalPixelRatio
            context.beginPath()
            context.arc(x, y, 12 * horizontalPixelRatio, 0, Math.PI * 2)
            context.stroke()
          }
        }
      }
      for (const f of fibos) {
        if (f.t2 === f.t1) continue
        const st = resolveStyle(f.style, FIBO_COLOR, 1)
        if (!st.visible) continue
        drawOne(f.t1, f.p1, f.t2, f.p2, st, selectedId !== null && f.id === selectedId)
      }
      if (pending) {
        const x = X(pending.t)
        const y = Y(pending.p)
        if (x !== null && y !== null) {
          context.fillStyle = '#ffffff'
          context.beginPath()
          context.arc(x, y, 9 * horizontalPixelRatio, 0, Math.PI * 2)
          context.fill()
          context.strokeStyle = 'rgba(255,255,255,0.7)'
          context.lineWidth = 1 * horizontalPixelRatio
          context.stroke()
        }
        /* Preview live ala TradingView: level-level fibo mengikuti kursor
           selama drag / setelah klik pertama. */
        if (drag && drag.t !== pending.t) {
          context.save()
          context.globalAlpha = 0.75
          drawOne(pending.t, pending.p, drag.t, drag.p, defaultStyle(FIBO_COLOR, 1), false)
          context.restore()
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
  private _requestUpdate: (() => void) | null = null
  constructor(getter: FiboGetter) {
    this._views = [new FiboView(getter)]
  }
  attached(param: { requestUpdate: () => void }): void { this._requestUpdate = param.requestUpdate }
  detached(): void { this._requestUpdate = null }
  update(): void { this._requestUpdate?.() }
  paneViews(): readonly IPanePrimitivePaneView[] {
    return this._views
  }
  updateAllViews(): void {}
}

/* ── Primitive alat gambar generik (satu renderer untuk semua jenis) ──── */

interface DrawingsGetter {
  chart: () => IChartApi | null
  series: () => ISeriesApi<'Candlestick'> | null
  bars: () => Candle[]
  drawings: () => Drawing[]
  pendingAnchors: () => Anchor[]
  drag: () => Anchor | null
  spec: () => ToolSpec | null
  format: (p: number) => string
  selectedId: () => string | null
}

interface DrawHelpers {
  X: (t: number) => number | null
  Y: (p: number) => number | null
  xL: number
  xR: number
  leftTime: number
  rightTime: number
  paneHPx: number
  hr: number
  vr: number
  context: CanvasRenderingContext2D
  bars: Candle[]
  format: (p: number) => string
  selectedId?: string | null
  /* Setelan garis yang sedang digambar (diisi drawGeneric per gambar) —
     dLine/dText memakainya sebagai default lebar & dash. */
  style?: DrawingStyle
}

/* Util gambar — semua koordinat sudah dalam bitmap px (sudah × pixelRatio). */
function dLine(
  H: DrawHelpers,
  x1: number | null,
  y1: number | null,
  x2: number | null,
  y2: number | null,
  color: string,
  width?: number,
  dash?: number[] | null,
): void {
  if (x1 === null || y1 === null || x2 === null || y2 === null) return
  const { context, hr } = H
  /* Kalau pemanggil tidak menyebut lebar/dash eksplisit, pakai setelan
     garisnya (panel setingan); kalau tidak ada setelan, default lama. */
  const w = width ?? H.style?.width ?? 1.5
  const d = dash ?? (H.style ? dashPattern(H.style.dash) : null)
  context.strokeStyle = color
  context.lineWidth = w * hr
  context.setLineDash(d ? d.map((x) => x * hr) : [])
  context.beginPath()
  context.moveTo(x1, y1)
  context.lineTo(x2, y2)
  context.stroke()
  context.setLineDash([])
}

function dDot(H: DrawHelpers, x: number | null, y: number | null, color: string, r = 5): void {
  if (x === null || y === null) return
  const { context, hr } = H
  context.fillStyle = color
  context.beginPath()
  context.arc(x, y, r * hr, 0, Math.PI * 2)
  context.fill()
}

function dText(
  H: DrawHelpers,
  str: string,
  x: number | null,
  y: number | null,
  color: string,
  align: CanvasTextAlign = 'left',
  size = 11,
): void {
  if (x === null || y === null) return
  const { context, vr } = H
  context.font = `${size * vr}px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`
  context.fillStyle = color
  context.textAlign = align
  context.textBaseline = 'middle'
  context.fillText(str, x, y)
}

/** Label dengan latar gelap (terbaca di atas candle). */
function dTag(
  H: DrawHelpers,
  str: string,
  x: number | null,
  y: number | null,
  color: string,
  align: CanvasTextAlign = 'left',
  size = 11,
): void {
  if (x === null || y === null) return
  const { context, hr, vr } = H
  context.font = `${size * vr}px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`
  const w = context.measureText(str).width
  const padX = 4 * hr
  const padY = 3 * vr
  const h = size * vr + padY * 2
  let rx = x
  if (align === 'right') rx = x - w - padX * 2
  else if (align === 'center') rx = x - w / 2 - padX
  context.fillStyle = 'rgba(0,0,0,0.65)'
  context.fillRect(rx, y - h / 2, w + padX * 2, h)
  context.fillStyle = color
  context.textAlign = align
  context.textBaseline = 'middle'
  context.fillText(str, x, y)
}

/** Label teks kustom dengan latar gelap — dipakai semua renderer
   (trendline, fibo, generik) supaya tampangnya konsisten. */
function drawLabelPill(
  context: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  size: number,
  bold: boolean,
  italic: boolean,
  alignH: TextAlignH,
  alignV: TextAlignV,
  hr: number,
  vr: number,
): void {
  const weight = bold ? 'bold ' : ''
  const slant = italic ? 'italic ' : ''
  context.font = `${slant}${weight}${size * vr}px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif`
  const w = context.measureText(text).width
  const padX = 4 * hr
  const padY = 3 * vr
  const h = size * vr + padY * 2
  const offY = alignV === 'top' ? -h : alignV === 'bottom' ? h : 0
  let rx = x
  if (alignH === 'right') rx = x - w - padX * 2
  else if (alignH === 'center') rx = x - w / 2 - padX
  context.fillStyle = 'rgba(0,0,0,0.65)'
  context.fillRect(rx, y + offY - h / 2, w + padX * 2, h)
  context.fillStyle = color
  context.textAlign = alignH
  context.textBaseline = 'middle'
  context.fillText(text, x, y + offY)
}

function dFillRect(
  H: DrawHelpers,
  x1: number | null,
  y1: number | null,
  x2: number | null,
  y2: number | null,
  color: string,
  alpha: number,
): void {
  if (x1 === null || y1 === null || x2 === null || y2 === null) return
  const { context } = H
  context.globalAlpha = alpha
  context.fillStyle = color
  context.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1))
  context.globalAlpha = 1
}

function nearestBarIndex(bars: Candle[], t: number): number {
  let best = 0
  let bestD = Infinity
  for (let i = 0; i < bars.length; i++) {
    const d = Math.abs(bars[i].time - t)
    if (d < bestD) {
      bestD = d
      best = i
    }
  }
  return best
}

/** Garis lurus lewat dua anchor → fungsi harga di waktu t. */
function slopeFn(a: Anchor, b: Anchor): (t: number) => number {
  const slope = b.t === a.t ? 0 : (b.p - a.p) / (b.t - a.t)
  return (t: number) => a.p + slope * (t - a.t)
}

function drawSegment(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 2) return
  dLine(H, H.X(a[0].t), H.Y(a[0].p), H.X(a[1].t), H.Y(a[1].p), color)
  dDot(H, H.X(a[0].t), H.Y(a[0].p), color)
  dDot(H, H.X(a[1].t), H.Y(a[1].p), color)
}

function drawRay(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 2) return
  const pAt = slopeFn(a[0], a[1])
  dLine(H, H.X(a[0].t), H.Y(a[0].p), H.xR, H.Y(pAt(H.rightTime)), color)
  dDot(H, H.X(a[0].t), H.Y(a[0].p), color)
  dDot(H, H.X(a[1].t), H.Y(a[1].p), color)
}

function drawExtline(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 2) return
  const pAt = slopeFn(a[0], a[1])
  dLine(H, H.xL, H.Y(pAt(H.leftTime)), H.xR, H.Y(pAt(H.rightTime)), color)
  dDot(H, H.X(a[0].t), H.Y(a[0].p), color)
  dDot(H, H.X(a[1].t), H.Y(a[1].p), color)
}

function drawInfo(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 2) return
  const [A, B] = a
  drawSegment(H, a, color)
  const dp = B.p - A.p
  const pct = A.p !== 0 ? (dp / A.p) * 100 : 0
  const nBars = Math.abs(nearestBarIndex(H.bars, B.t) - nearestBarIndex(H.bars, A.t))
  const mx = ((H.X(A.t) ?? 0) + (H.X(B.t) ?? 0)) / 2
  const my = ((H.Y(A.p) ?? 0) + (H.Y(B.p) ?? 0)) / 2
  dTag(
    H,
    `${dp >= 0 ? '+' : ''}${H.format(dp)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%) · ${nBars} bar`,
    mx,
    my - 12 * H.vr,
    '#ffffff',
    'center',
  )
}

function drawAngle(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 2) return
  const [A, B] = a
  drawSegment(H, a, color)
  const ax = H.X(A.t)
  const ay = H.Y(A.p)
  const bx = H.X(B.t)
  const by = H.Y(B.p)
  if (ax === null || ay === null || bx === null || by === null) return
  /* Sudut visual di layar (harga naik = positif). */
  const deg = (Math.atan2(-(by - ay), bx - ax) * 180) / Math.PI
  dTag(H, `∠ ${deg.toFixed(1)}°`, bx, by - 12 * H.vr, '#ffffff', 'center')
}

function drawHline(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 1) return
  const y = H.Y(a[0].p)
  dLine(H, H.xL, y, H.xR, y, color)
  dTag(H, H.format(a[0].p), H.xR - 4 * H.hr, (y ?? 0) - 10 * H.vr, '#ffffff', 'right')
  dDot(H, H.X(a[0].t), y, color)
}

function drawHray(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 1) return
  const y = H.Y(a[0].p)
  dLine(H, H.X(a[0].t), y, H.xR, y, color)
  dTag(H, H.format(a[0].p), H.xR - 4 * H.hr, (y ?? 0) - 10 * H.vr, '#ffffff', 'right')
  dDot(H, H.X(a[0].t), y, color)
}

function drawVline(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 1) return
  const x = H.X(a[0].t)
  dLine(H, x, 0, x, H.paneHPx, color)
  const date = new Date(a[0].t * 1000).toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })
  dTag(H, date, x, 12 * H.vr, '#ffffff', 'center')
  dDot(H, x, H.Y(a[0].p), color)
}

function drawCross(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 1) return
  const cx = H.X(a[0].t)
  const cy = H.Y(a[0].p)
  if (cx === null || cy === null) return
  const arm = 24 * H.hr
  dLine(H, cx - arm, cy, cx + arm, cy, color, 1.5)
  dLine(H, cx, cy - arm, cx, cy + arm, color, 1.5)
  dDot(H, cx, cy, color)
}

function drawChannel(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 3) return
  const [A, B, C] = a
  const pAt = slopeFn(A, B)
  dLine(H, H.xL, H.Y(pAt(H.leftTime)), H.xR, H.Y(pAt(H.rightTime)), color)
  const offset = C.p - pAt(C.t)
  dLine(H, H.xL, H.Y(pAt(H.leftTime) + offset), H.xR, H.Y(pAt(H.rightTime) + offset), color, 1.5, [6, 4])
  dDot(H, H.X(A.t), H.Y(A.p), color)
  dDot(H, H.X(B.t), H.Y(B.p), color)
  dDot(H, H.X(C.t), H.Y(C.p), color)
}

function drawRegression(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 2) return
  const [A, B] = a
  const i1 = nearestBarIndex(H.bars, A.t)
  const i2 = nearestBarIndex(H.bars, B.t)
  const lo = Math.min(i1, i2)
  const hi = Math.max(i1, i2)
  const n = hi - lo + 1
  if (n < 3) return
  const xs: number[] = []
  const ys: number[] = []
  for (let i = lo; i <= hi; i++) {
    xs.push(i - lo)
    ys.push(H.bars[i].close)
  }
  const mx = (n - 1) / 2
  const my = ys.reduce((s, v) => s + v, 0) / n
  let num = 0
  let den = 0
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my)
    den += (xs[i] - mx) ** 2
  }
  const slope = den === 0 ? 0 : num / den
  const inter = my - slope * mx
  let sq = 0
  for (let i = 0; i < n; i++) sq += (ys[i] - (inter + slope * xs[i])) ** 2
  const sd = Math.sqrt(sq / n)
  const t1 = H.bars[lo].time
  const t2 = H.bars[hi].time
  const p1 = inter
  const p2 = inter + slope * (n - 1)
  dLine(H, H.X(t1), H.Y(p1), H.X(t2), H.Y(p2), color, 2)
  dLine(H, H.X(t1), H.Y(p1 + sd), H.X(t2), H.Y(p2 + sd), color, 1, [6, 4])
  dLine(H, H.X(t1), H.Y(p1 - sd), H.X(t2), H.Y(p2 - sd), color, 1, [6, 4])
  dTag(H, 'Regresi', H.X(t2), (H.Y(p2) ?? 0) - 10 * H.vr, '#ffffff', 'right')
  dDot(H, H.X(A.t), H.Y(A.p), color)
  dDot(H, H.X(B.t), H.Y(B.p), color)
}

function drawFlat(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 2) return
  const [A, B] = a
  const y = H.Y(A.p)
  dLine(H, H.X(A.t), y, H.X(B.t), y, color, 2)
  dTag(H, H.format(A.p), ((H.X(A.t) ?? 0) + (H.X(B.t) ?? 0)) / 2, (y ?? 0) - 10 * H.vr, '#ffffff', 'center')
  dDot(H, H.X(A.t), y, color)
  dDot(H, H.X(B.t), y, color)
}

const FIB_EXT_RATIOS = [0, 0.382, 0.5, 0.618, 1, 1.272, 1.618, 2, 2.618]

function drawFibext(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 3) return
  const [A, B, C] = a
  const move = B.p - A.p
  for (const r of FIB_EXT_RATIOS) {
    const price = C.p + move * r
    const y = H.Y(price)
    dLine(H, H.X(C.t), y, H.xR, y, color, 1, r === 0 || r === 1 ? [] : [4, 4])
    dTag(H, `${r} · ${H.format(price)}`, H.xR - 4 * H.hr, (y ?? 0) - 3 * H.vr, r === 1.618 ? '#fbbf24' : '#a7f3d0', 'right')
  }
  dDot(H, H.X(A.t), H.Y(A.p), color)
  dDot(H, H.X(B.t), H.Y(B.p), color)
  dDot(H, H.X(C.t), H.Y(C.p), color)
}

function drawFibchannel(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 3) return
  const [A, B, C] = a
  const x1 = H.X(A.t)
  const y1 = H.Y(A.p)
  const x2 = H.X(B.t)
  const y2 = H.Y(B.p)
  const cx = H.X(C.t)
  const cy = H.Y(C.p)
  if (x1 === null || y1 === null || x2 === null || y2 === null || cx === null || cy === null) return
  if (x2 === x1) return
  /* Jarak tegak lurus C ke garis dasar, dalam px layar. */
  const dx = x2 - x1
  const dy = y2 - y1
  const len = Math.hypot(dx, dy)
  if (len === 0) return
  const nx = -dy / len
  const ny = dx / len
  const dist = (cx - x1) * nx + (cy - y1) * ny
  const baseYAt = (x: number) => y1 + (dy / dx) * (x - x1)
  for (const r of [0, 0.382, 0.5, 0.618, 1, 1.618]) {
    const off = dist * r
    dLine(H, H.xL, baseYAt(H.xL) + ny * off, H.xR, baseYAt(H.xR) + ny * off, color, 1, r === 0 || r === 1 ? [] : [4, 4])
    dTag(H, `${r}`, H.xR - 4 * H.hr, baseYAt(H.xR) + ny * off - 3 * H.vr, '#a7f3d0', 'right')
  }
  dDot(H, x1, y1, color)
  dDot(H, x2, y2, color)
  dDot(H, cx, cy, color)
}

function drawFibtime(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 2) return
  const [A, B] = a
  const iv = B.t - A.t
  if (iv <= 0) return
  for (const k of [1, 2, 3, 5, 8, 13, 21, 34]) {
    const x = H.X(A.t + k * iv)
    if (x === null || x < H.xL || x > H.xR) continue
    dLine(H, x, 0, x, H.paneHPx, color, 1, [4, 4])
    dTag(H, `${k}`, x, 12 * H.vr, '#a7f3d0', 'center')
  }
  dDot(H, H.X(A.t), H.Y(A.p), color)
  dDot(H, H.X(B.t), H.Y(B.p), color)
}

function drawFibfan(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 2) return
  const [A, B] = a
  const pAt = slopeFn(A, B)
  dLine(H, H.X(A.t), H.Y(A.p), H.xR, H.Y(pAt(H.rightTime)), color)
  for (const r of [0.382, 0.5, 0.618]) {
    const pB = A.p + (B.p - A.p) * r
    const slope = B.t === A.t ? 0 : (pB - A.p) / (B.t - A.t)
    const pR = A.p + slope * (H.rightTime - A.t)
    dLine(H, H.X(A.t), H.Y(A.p), H.xR, H.Y(pR), color, 1, [4, 4])
    dTag(H, `${r * 100}%`, H.xR - 4 * H.hr, (H.Y(pR) ?? 0) - 3 * H.vr, '#a7f3d0', 'right')
  }
  dDot(H, H.X(A.t), H.Y(A.p), color)
  dDot(H, H.X(B.t), H.Y(B.p), color)
}

function drawFibtimeTrend(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 3) return
  const [A, B, C] = a
  const iv = B.t - A.t
  if (iv <= 0) return
  for (const k of [0, 1, 2, 3, 5, 8, 13, 21]) {
    const x = H.X(C.t + k * iv)
    if (x === null || x < H.xL || x > H.xR) continue
    dLine(H, x, 0, x, H.paneHPx, color, 1, k === 0 ? [] : [4, 4])
    dTag(H, `${k}`, x, 12 * H.vr, '#a7f3d0', 'center')
  }
  dDot(H, H.X(A.t), H.Y(A.p), color)
  dDot(H, H.X(B.t), H.Y(B.p), color)
  dDot(H, H.X(C.t), H.Y(C.p), color)
}

function drawFibcircle(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 2) return
  const [A, B] = a
  const cx = H.X(A.t)
  const cy = H.Y(A.p)
  const bx = H.X(B.t)
  const by = H.Y(B.p)
  if (cx === null || cy === null || bx === null || by === null) return
  const r0 = Math.hypot(bx - cx, by - cy)
  if (r0 < 4) return
  const { context, hr } = H
  for (const r of [0.382, 0.5, 0.618, 1, 1.618]) {
    context.strokeStyle = color
    context.lineWidth = 1 * hr
    context.beginPath()
    context.arc(cx, cy, r0 * r, 0, Math.PI * 2)
    context.stroke()
  }
  dDot(H, cx, cy, color)
  dDot(H, bx, by, color)
}

function drawFibspiral(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 2) return
  const [A, B] = a
  const cx = H.X(A.t)
  const cy = H.Y(A.p)
  const bx = H.X(B.t)
  const by = H.Y(B.p)
  if (cx === null || cy === null || bx === null || by === null) return
  const maxR = Math.hypot(bx - cx, by - cy)
  if (maxR < 4) return
  const { context, hr } = H
  context.strokeStyle = color
  context.lineWidth = 1.5 * hr
  context.beginPath()
  const turns = 4 * Math.PI
  const steps = 240
  for (let i = 0; i <= steps; i++) {
    const th = (i / steps) * turns
    const r = (maxR * th) / turns
    const x = cx + r * Math.cos(th)
    const y = cy + r * Math.sin(th)
    if (i === 0) context.moveTo(x, y)
    else context.lineTo(x, y)
  }
  context.stroke()
  dDot(H, cx, cy, color)
  dDot(H, bx, by, color)
}

function drawFibarc(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 2) return
  const [A, B] = a
  const cx = H.X(A.t)
  const cy = H.Y(A.p)
  const by = H.Y(B.p)
  if (cx === null || cy === null || by === null) return
  const rY = Math.abs(by - cy)
  if (rY < 4) return
  const upper = by < cy
  const { context, hr } = H
  for (const r of [0.382, 0.5, 0.618, 1, 1.618]) {
    const rad = rY * r
    context.strokeStyle = color
    context.lineWidth = 1 * hr
    context.beginPath()
    context.arc(cx, cy, rad, upper ? Math.PI : 0, upper ? Math.PI * 2 : Math.PI)
    context.stroke()
    const labelY = upper ? cy - rad : cy + rad
    dText(H, `${r}`, cx + 4 * hr, labelY, '#a7f3d0', 'left')
  }
  dDot(H, cx, cy, color)
  dDot(H, H.X(B.t), by, color)
}

function drawFibwedge(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 3) return
  const [A, B, C] = a
  const pAB = slopeFn(A, B)
  const pAC = slopeFn(A, C)
  dLine(H, H.X(A.t), H.Y(A.p), H.xR, H.Y(pAB(H.rightTime)), color)
  dLine(H, H.X(A.t), H.Y(A.p), H.xR, H.Y(pAC(H.rightTime)), color, 1.5, [6, 4])
  dDot(H, H.X(A.t), H.Y(A.p), color)
  dDot(H, H.X(B.t), H.Y(B.p), color)
  dDot(H, H.X(C.t), H.Y(C.p), color)
}

function drawPitchfork(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 3) return
  const [A, B, C] = a
  const mid: Anchor = { t: (B.t + C.t) / 2, p: (B.p + C.p) / 2 }
  const pAt = slopeFn(A, mid)
  dLine(H, H.xL, H.Y(pAt(H.leftTime)), H.xR, H.Y(pAt(H.rightTime)), color, 2)
  const offB = B.p - pAt(B.t)
  const offC = C.p - pAt(C.t)
  dLine(H, H.xL, H.Y(pAt(H.leftTime) + offB), H.xR, H.Y(pAt(H.rightTime) + offB), color, 1, [6, 4])
  dLine(H, H.xL, H.Y(pAt(H.leftTime) + offC), H.xR, H.Y(pAt(H.rightTime) + offC), color, 1, [6, 4])
  dDot(H, H.X(A.t), H.Y(A.p), color)
  dDot(H, H.X(B.t), H.Y(B.p), color)
  dDot(H, H.X(C.t), H.Y(C.p), color)
}

function drawGannbox(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 2) return
  const [A, B] = a
  const x1 = H.X(A.t)
  const y1 = H.Y(A.p)
  const x2 = H.X(B.t)
  const y2 = H.Y(B.p)
  if (x1 === null || y1 === null || x2 === null || y2 === null) return
  const { context, hr } = H
  context.strokeStyle = color
  context.lineWidth = 1 * hr
  context.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1))
  for (const f of [0.25, 0.5, 0.75]) {
    const vx = x1 + (x2 - x1) * f
    const hy = y1 + (y2 - y1) * f
    dLine(H, vx, Math.min(y1, y2), vx, Math.max(y1, y2), color, 1, [4, 4])
    dLine(H, Math.min(x1, x2), hy, Math.max(x1, x2), hy, color, 1, [4, 4])
  }
  dLine(H, x1, y1, x2, y2, color, 1)
  dDot(H, x1, y1, color)
  dDot(H, x2, y2, color)
}

function drawPattern(H: DrawHelpers, a: Anchor[], labels: string[], color: string): void {
  const { context, hr } = H
  context.strokeStyle = color
  context.lineWidth = 1.5 * hr
  context.beginPath()
  let started = false
  for (const p of a) {
    const x = H.X(p.t)
    const y = H.Y(p.p)
    if (x === null || y === null) continue
    if (!started) {
      context.moveTo(x, y)
      started = true
    } else {
      context.lineTo(x, y)
    }
  }
  context.stroke()
  a.forEach((p, i) => {
    const x = H.X(p.t)
    const y = H.Y(p.p)
    dDot(H, x, y, color)
    if (labels[i]) dTag(H, labels[i] ?? `${i}`, x, (y ?? 0) - 12 * H.vr, '#ffffff', 'center')
  })
}

function drawRangeBox(
  H: DrawHelpers,
  a: Anchor[],
  color: string,
  lines: string[],
): void {
  if (a.length < 2) return
  const [A, B] = a
  const x1 = H.X(A.t)
  const y1 = H.Y(A.p)
  const x2 = H.X(B.t)
  const y2 = H.Y(B.p)
  if (x1 === null || y1 === null || x2 === null || y2 === null) return
  dFillRect(H, x1, y1, x2, y2, color, 0.12)
  const { context, hr } = H
  context.strokeStyle = color
  context.lineWidth = 1 * hr
  context.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1))
  const cx = (x1 + x2) / 2
  const cy = (y1 + y2) / 2
  const tall = Math.abs(y2 - y1) > 34 * H.vr
  lines.forEach((line, i) => {
    const y = tall ? cy + (i - (lines.length - 1) / 2) * 14 * H.vr : Math.min(y1, y2) - (lines.length - i) * 14 * H.vr
    dTag(H, line, cx, y, '#ffffff', 'center')
  })
  dDot(H, x1, y1, color)
  dDot(H, x2, y2, color)
}

function drawPosition(H: DrawHelpers, a: Anchor[], color: string, isLong: boolean): void {
  if (a.length < 2) return
  const [A, B] = a
  const dp = B.p - A.p
  const pct = A.p !== 0 ? (dp / A.p) * 100 : 0
  const x1 = H.X(A.t)
  const x2 = H.X(B.t)
  const yEntry = H.Y(A.p)
  const yTarget = H.Y(B.p)
  if (x1 === null || x2 === null || yEntry === null || yTarget === null) return
  /* Kotak target (entry → target) + kotak risiko simetris (1R) di sisi lain entry. */
  const yRisk = yEntry + (yEntry - yTarget)
  const tpColor = isLong ? '#26a69a' : '#ef5350'
  const riskColor = isLong ? '#ef5350' : '#26a69a'
  dFillRect(H, x1, yEntry, x2, yTarget, tpColor, 0.15)
  dFillRect(H, x1, yEntry, x2, yRisk, riskColor, 0.15)
  const { context, hr } = H
  context.strokeStyle = tpColor
  context.lineWidth = 1 * hr
  context.strokeRect(Math.min(x1, x2), Math.min(yEntry, yTarget), Math.abs(x2 - x1), Math.abs(yTarget - yEntry))
  context.strokeStyle = riskColor
  context.strokeRect(Math.min(x1, x2), Math.min(yEntry, yRisk), Math.abs(x2 - x1), Math.abs(yRisk - yEntry))
  const sign = dp >= 0 ? '+' : ''
  dTag(H, `TP ${sign}${H.format(dp)} (${sign}${pct.toFixed(2)}%)`, (x1 + x2) / 2, (yEntry + yTarget) / 2, '#ffffff', 'center')
  dTag(H, `Risiko ${sign === '+' ? '-' : '+'}${H.format(Math.abs(dp))} · R:R 1:1`, (x1 + x2) / 2, (yEntry + yRisk) / 2, '#ffffff', 'center')
  dDot(H, x1, yEntry, color)
  dDot(H, x2, yTarget, color)
}

function drawArrow(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 2) return
  const [A, B] = a
  const x1 = H.X(A.t)
  const y1 = H.Y(A.p)
  const x2 = H.X(B.t)
  const y2 = H.Y(B.p)
  if (x1 === null || y1 === null || x2 === null || y2 === null) return
  dLine(H, x1, y1, x2, y2, color, 2)
  const dx = x2 - x1
  const dy = y2 - y1
  const len = Math.hypot(dx, dy)
  if (len < 4) return
  const ux = dx / len
  const uy = dy / len
  const vx = -uy
  const vy = ux
  const head = 12 * H.hr
  const ang = (25 * Math.PI) / 180
  const c = Math.cos(ang)
  const s = Math.sin(ang)
  const p1x = x2 - head * (c * ux - s * vx)
  const p1y = y2 - head * (c * uy - s * vy)
  const p2x = x2 - head * (c * ux + s * vx)
  const p2y = y2 - head * (c * uy + s * vy)
  dLine(H, x2, y2, p1x, p1y, color, 2)
  dLine(H, x2, y2, p2x, p2y, color, 2)
  dDot(H, x1, y1, color)
}

/* ── Alat gambar tambahan v3.1 (dari screenshot menu TradingView user, 1 Des 20:54) ──
 * Tab baru "Bentuk geometris" + varian pitchfork/Gann + motif Elliott lengkap
 * + proyeksi (VWAP, profil volume, Ghost Feed, sektor). Urutan ketuk untuk
 * kurva: titik 1 = awal, titik 2 = kontrol, titik 3/4 = kontrol/ujung.
 * Varian pitchfork/Gann adalah pendekatan dari definisi TradingView
 * (median Schiff berangkat dari tengah A–B; Modified Schiff memakai
 * paralel lewat titik tengah; Inside digambar sebagai segmen). */

/** Kepala panah di ujung segmen (x1,y1)→(x2,y2). */
function arrowHead(H: DrawHelpers, x1: number, y1: number, x2: number, y2: number, color: string): void {
  const dx = x2 - x1
  const dy = y2 - y1
  const len = Math.hypot(dx, dy)
  if (len < 4) return
  const ux = dx / len
  const uy = dy / len
  const vx = -uy
  const vy = ux
  const head = 12 * H.hr
  const ang = (25 * Math.PI) / 180
  const c = Math.cos(ang)
  const s = Math.sin(ang)
  dLine(H, x2, y2, x2 - head * (c * ux - s * vx), y2 - head * (c * uy - s * vy), color, 2)
  dLine(H, x2, y2, x2 - head * (c * ux + s * vx), y2 - head * (c * uy + s * vy), color, 2)
}

/** Kanal Disjoin: dua segmen sejajar — AB, lalu segmen sejajar lewat C (panjang sama dengan AB). */
function drawDisjoin(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 3) return
  const [A, B, C] = a
  const x1 = H.X(A.t); const y1 = H.Y(A.p)
  const x2 = H.X(B.t); const y2 = H.Y(B.p)
  const x3 = H.X(C.t); const y3 = H.Y(C.p)
  if (x1 === null || y1 === null || x2 === null || y2 === null || x3 === null || y3 === null) return
  dLine(H, x1, y1, x2, y2, color, 1.5)
  dLine(H, x3, y3, x3 + (x2 - x1), y3 + (y2 - y1), color, 1.5)
  dDot(H, x1, y1, color); dDot(H, x2, y2, color); dDot(H, x3, y3, color)
}

/** Garpu generik: median dari `origin` lewat tengah(B,C) + paralel putus-putus lewat B dan C. */
function drawForkFrom(H: DrawHelpers, origin: Anchor, B: Anchor, C: Anchor, color: string, midW: number, parW: number): void {
  const mid: Anchor = { t: (B.t + C.t) / 2, p: (B.p + C.p) / 2 }
  const pAt = slopeFn(origin, mid)
  dLine(H, H.xL, H.Y(pAt(H.leftTime)), H.xR, H.Y(pAt(H.rightTime)), color, midW)
  const offB = B.p - pAt(B.t)
  const offC = C.p - pAt(C.t)
  dLine(H, H.xL, H.Y(pAt(H.leftTime) + offB), H.xR, H.Y(pAt(H.rightTime) + offB), color, parW, [6, 4])
  dLine(H, H.xL, H.Y(pAt(H.leftTime) + offC), H.xR, H.Y(pAt(H.rightTime) + offC), color, parW, [6, 4])
}

/** Schiff pitchfork: median berangkat dari tengah(A,B), bukan dari A. */
function drawSchiff(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 3) return
  const [A, B, C] = a
  const origin: Anchor = { t: (A.t + B.t) / 2, p: (A.p + B.p) / 2 }
  drawForkFrom(H, origin, B, C, color, 2, 1)
  dDot(H, H.X(A.t), H.Y(A.p), color); dDot(H, H.X(B.t), H.Y(B.p), color); dDot(H, H.X(C.t), H.Y(C.p), color)
}

/** Modified Schiff pitchfork: median dari tengah(A,B), paralel lewat tengah(A,B) dan tengah(A,C) — garpu lebih rapat. */
function drawSchiffMod(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 3) return
  const [A, B, C] = a
  const origin: Anchor = { t: (A.t + B.t) / 2, p: (A.p + B.p) / 2 }
  const midBC: Anchor = { t: (B.t + C.t) / 2, p: (B.p + C.p) / 2 }
  const pAt = slopeFn(origin, midBC)
  dLine(H, H.xL, H.Y(pAt(H.leftTime)), H.xR, H.Y(pAt(H.rightTime)), color, 2)
  const midAB: Anchor = { t: (A.t + B.t) / 2, p: (A.p + B.p) / 2 }
  const midAC: Anchor = { t: (A.t + C.t) / 2, p: (A.p + C.p) / 2 }
  for (const m of [midAB, midAC]) {
    const off = m.p - pAt(m.t)
    dLine(H, H.xL, H.Y(pAt(H.leftTime) + off), H.xR, H.Y(pAt(H.rightTime) + off), color, 1, [6, 4])
  }
  dDot(H, H.X(A.t), H.Y(A.p), color); dDot(H, H.X(B.t), H.Y(B.p), color); dDot(H, H.X(C.t), H.Y(C.p), color)
}

/** Inside pitchfork: median + paralel digambar sebagai segmen di dalam rentang A–C (tidak diperpanjang). */
function drawInside(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 3) return
  const [A, B, C] = a
  const mid: Anchor = { t: (B.t + C.t) / 2, p: (B.p + C.p) / 2 }
  const pAt = slopeFn(mid, A)
  const xA = H.X(A.t); const yA = H.Y(A.p)
  const xM = H.X(mid.t); const yM = H.Y(mid.p)
  const xB = H.X(B.t); const yB = H.Y(B.p)
  const xC = H.X(C.t); const yC = H.Y(C.p)
  const yAoffB = H.Y(pAt(A.t) + (B.p - pAt(B.t)))
  const yAoffC = H.Y(pAt(A.t) + (C.p - pAt(C.t)))
  if (xA === null || yA === null || xM === null || yM === null || xB === null || yB === null || xC === null || yC === null || yAoffB === null || yAoffC === null) return
  dLine(H, xM, yM, xA, yA, color, 2)
  dLine(H, xB, yB, xA, yAoffB, color, 1, [6, 4])
  dLine(H, xC, yC, xA, yAoffC, color, 1, [6, 4])
  dDot(H, xA, yA, color); dDot(H, xB, yB, color); dDot(H, xC, yC, color)
}

/** Kotak Gann Paten: kotak + kedua diagonal + grid 4×4. */
function drawGannboxPat(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 2) return
  const [A, B] = a
  const x1 = H.X(A.t); const y1 = H.Y(A.p)
  const x2 = H.X(B.t); const y2 = H.Y(B.p)
  if (x1 === null || y1 === null || x2 === null || y2 === null) return
  const { context, hr } = H
  context.strokeStyle = color
  context.lineWidth = 1 * hr
  context.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1))
  for (const f of [0.25, 0.5, 0.75]) {
    const vx = x1 + (x2 - x1) * f
    const hy = y1 + (y2 - y1) * f
    dLine(H, vx, Math.min(y1, y2), vx, Math.max(y1, y2), color, 1, [4, 4])
    dLine(H, Math.min(x1, x2), hy, Math.max(x1, x2), hy, color, 1, [4, 4])
  }
  dLine(H, x1, y1, x2, y2, color, 1)
  dLine(H, x1, y2, x2, y1, color, 1)
  dDot(H, x1, y1, color); dDot(H, x2, y2, color)
}

/** Persegi Gann: kotak bersisi sama (sisi = sisi terpanjang kotak A–B) + diagonal + garis 50%. */
function drawGannsquare(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 2) return
  const [A, B] = a
  const x1 = H.X(A.t); const y1 = H.Y(A.p)
  const x2 = H.X(B.t); const y2 = H.Y(B.p)
  if (x1 === null || y1 === null || x2 === null || y2 === null) return
  const side = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1))
  const sx = x2 >= x1 ? x1 + side : x1 - side
  const sy = y2 >= y1 ? y1 + side : y1 - side
  const { context, hr } = H
  context.strokeStyle = color
  context.lineWidth = 1 * hr
  context.strokeRect(Math.min(x1, sx), Math.min(y1, sy), side, side)
  dLine(H, x1, y1, sx, sy, color, 1)
  dLine(H, (x1 + sx) / 2, Math.min(y1, sy), (x1 + sx) / 2, Math.max(y1, sy), color, 1, [4, 4])
  dLine(H, Math.min(x1, sx), (y1 + sy) / 2, Math.max(x1, sx), (y1 + sy) / 2, color, 1, [4, 4])
  dDot(H, x1, y1, color); dDot(H, x2, y2, color)
}

/** Kipas Gann: sinar dari A dengan kemiringan Gann 1×8, 1×4, 1×2, 1×1, 2×1, 4×1, 8×1 (harga per bar). */
function drawGannfan(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 2) return
  const [A] = a
  const iA = nearestBarIndex(H.bars, A.t)
  const iR = nearestBarIndex(H.bars, H.rightTime)
  const span = Math.max(1, iR - iA)
  const xA = H.X(A.t); const yA = H.Y(A.p)
  if (xA === null || yA === null) return
  const slopes: Array<[number, string]> = [[1 / 8, '1×8'], [1 / 4, '1×4'], [1 / 2, '1×2'], [1, '1×1'], [2, '2×1'], [4, '4×1'], [8, '8×1']]
  for (const [s, label] of slopes) {
    const yEnd = H.Y(A.p + s * span)
    if (yEnd === null) continue
    dLine(H, xA, yA, H.xR, yEnd, color, 1)
    dTag(H, label, H.xR - 4 * H.hr, yEnd - 6 * H.vr, color, 'right')
  }
  dDot(H, xA, yA, color)
}

/** Head & Shoulders: polyline 5 titik (label LS/H/RS di puncak) + neckline putus-putus A–E. */
function drawHS(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 5) return
  const { context, hr } = H
  context.strokeStyle = color
  context.lineWidth = 1.5 * hr
  context.beginPath()
  let started = false
  for (const p of a) {
    const x = H.X(p.t); const y = H.Y(p.p)
    if (x === null || y === null) continue
    if (!started) { context.moveTo(x, y); started = true } else context.lineTo(x, y)
  }
  context.stroke()
  const labels = ['', 'LS', 'H', 'RS', '']
  a.forEach((p, i) => {
    const x = H.X(p.t); const y = H.Y(p.p)
    dDot(H, x, y, color)
    if (labels[i]) dTag(H, labels[i], x, (y ?? 0) - 12 * H.vr, '#ffffff', 'center')
  })
  const x1 = H.X(a[0].t); const y1 = H.Y(a[0].p)
  const x5 = H.X(a[4].t); const y5 = H.Y(a[4].p)
  if (x1 === null || y1 === null || x5 === null || y5 === null) return
  dLine(H, x1, y1, x5, y5, color, 1, [6, 4])
}

/** Garis siklus: garis vertikal berulang dengan interval A→B. */
function drawCycleline(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 2) return
  const [A, B] = a
  const iv = B.t - A.t
  if (iv <= 0) return
  for (let k = 0; k <= 8; k++) {
    const t = A.t + k * iv
    if (t > H.rightTime) break
    const x = H.X(t)
    if (x === null) continue
    dLine(H, x, 0, x, H.paneHPx, color, 1, k === 0 ? undefined : [4, 4])
    if (k > 0) dTag(H, `${k}`, x + 3 * H.hr, 12 * H.vr, color, 'left')
  }
  dDot(H, H.X(A.t), H.Y(A.p), color)
  dDot(H, H.X(B.t), H.Y(B.p), color)
}

/** Siklus Waktu: busur setengah lingkaran berulang dengan interval A→B, di harga C. */
function drawCycletime(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 3) return
  const [A, B, C] = a
  const iv = B.t - A.t
  if (iv <= 0) return
  const xA = H.X(A.t)
  const xB = H.X(B.t)
  const yC = H.Y(C.p)
  if (xA === null || xB === null || yC === null) return
  const r = Math.abs(xB - xA) / 2
  const { context, hr } = H
  for (let k = 0; k <= 5; k++) {
    const cx = xA + k * 2 * r
    if (cx - r > H.xR) break
    context.strokeStyle = color
    context.lineWidth = 1 * hr
    context.beginPath()
    context.arc(cx, yC, r, Math.PI, 0)
    context.stroke()
  }
  dDot(H, xA, H.Y(A.p), color); dDot(H, xB, H.Y(B.p), color); dDot(H, H.X(C.t), yC, color)
}

/** Garis Sinus: gelombang sinus dari A ke B, amplitudo = |C − A| harga, 2 periode. */
function drawSine(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 3) return
  const [A, B, C] = a
  const x1 = H.X(A.t); const y1 = H.Y(A.p)
  const x2 = H.X(B.t); const y2 = H.Y(B.p)
  if (x1 === null || y1 === null || x2 === null || y2 === null) return
  const ampP = Math.abs(C.p - A.p)
  const { context, hr } = H
  context.strokeStyle = color
  context.lineWidth = 1.5 * hr
  context.beginPath()
  let started = false
  for (let i = 0; i <= 60; i++) {
    const u = i / 60
    const t = A.t + u * (B.t - A.t)
    const p = A.p + u * (B.p - A.p) + ampP * Math.sin(u * 4 * Math.PI)
    const x = H.X(t); const y = H.Y(p)
    if (x === null || y === null) continue
    if (!started) { context.moveTo(x, y); started = true } else context.lineTo(x, y)
  }
  context.stroke()
  dDot(H, x1, y1, color); dDot(H, x2, y2, color); dDot(H, H.X(C.t), H.Y(C.p), color)
}

/** Prediksi posisi: kotak posisi (arah ikut B) + garis putus-putus proyeksi ke kanan. */
function drawPredPos(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 2) return
  drawPosition(H, a, color, a[1].p >= a[0].p)
  const x2 = H.X(a[1].t); const y2 = H.Y(a[1].p)
  if (x2 === null || y2 === null) return
  dLine(H, x2, y2, H.xR, y2, color, 1, [6, 4])
}

/** Motif bar: 3 bar proyeksi dari B, interval = A→B. */
function drawBarpattern(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 2) return
  const [A, B] = a
  const iv = B.t - A.t
  if (iv <= 0) return
  const { context, hr, vr } = H
  const heights = [18, 26, 14]
  for (let k = 0; k < 3; k++) {
    const t = B.t + k * iv
    const x = H.X(t)
    const y = H.Y(B.p)
    if (x === null || y === null) continue
    const h = heights[k] * vr
    const w = Math.max(5 * hr, Math.abs((H.X(t + iv) ?? x) - x) * 0.25)
    context.strokeStyle = color
    context.lineWidth = 1 * hr
    context.strokeRect(x - w / 2, y - h / 2, w, h)
    dLine(H, x, y - h, x, y + h, color, 1)
  }
  dDot(H, H.X(A.t), H.Y(A.p), color)
  dDot(H, H.X(B.t), H.Y(B.p), color)
}

/** Ghost Feed: bayangan 12 close terakhir (dibalik) diproyeksikan ke depan dari B. */
function drawGhost(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 2) return
  const [A, B] = a
  const iB = nearestBarIndex(H.bars, B.t)
  const n = 12
  const closes: number[] = []
  for (let i = Math.max(0, iB - n + 1); i <= iB; i++) closes.push(H.bars[i]?.close ?? NaN)
  if (closes.length < 3 || closes.some((v) => !Number.isFinite(v))) return
  const iv = B.t - A.t
  if (iv <= 0) return
  const step = iv / n
  const { context, hr } = H
  context.strokeStyle = color
  context.lineWidth = 1.5 * hr
  context.setLineDash([4, 4])
  context.beginPath()
  let started = false
  for (let k = 0; k < closes.length; k++) {
    const t = B.t + k * step
    const p = B.p + (closes[closes.length - 1 - k] - closes[closes.length - 1])
    const x = H.X(t); const y = H.Y(p)
    if (x === null || y === null) continue
    if (!started) { context.moveTo(x, y); started = true } else context.lineTo(x, y)
  }
  context.stroke()
  context.setLineDash([])
  dTag(H, 'Ghost', H.X(B.t), (H.Y(B.p) ?? 0) - 12 * H.vr, color, 'left')
  dDot(H, H.X(A.t), H.Y(A.p), color)
  dDot(H, H.X(B.t), H.Y(B.p), color)
}

/** Sektor: dua sinar dari A (ke B dan C) + busur di antara keduanya. */
function drawSector(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 3) return
  const [A, B, C] = a
  const x1 = H.X(A.t); const y1 = H.Y(A.p)
  const x2 = H.X(B.t); const y2 = H.Y(B.p)
  const x3 = H.X(C.t); const y3 = H.Y(C.p)
  if (x1 === null || y1 === null || x2 === null || y2 === null || x3 === null || y3 === null) return
  const { context, hr } = H
  dLine(H, x1, y1, x2, y2, color, 1.5)
  dLine(H, x1, y1, x3, y3, color, 1.5)
  const r = Math.min(Math.hypot(x2 - x1, y2 - y1), Math.hypot(x3 - x1, y3 - y1))
  const a1 = Math.atan2(y2 - y1, x2 - x1)
  const a2 = Math.atan2(y3 - y1, x3 - x1)
  context.strokeStyle = color
  context.lineWidth = 1 * hr
  context.beginPath()
  context.arc(x1, y1, r, a1, a2, false)
  context.stroke()
  dDot(H, x1, y1, color); dDot(H, x2, y2, color); dDot(H, x3, y3, color)
}

/** VWAP Terjangkar: VWAP kumulatif dari bar jangkar A sampai tepi kanan (typical price × volume). */
function drawVwap(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 2) return
  const [A] = a
  const iA = nearestBarIndex(H.bars, A.t)
  const iR = nearestBarIndex(H.bars, H.rightTime)
  if (iR - iA < 2) return
  let cumPV = 0
  let cumV = 0
  let lastY: number | null = null
  const { context, hr } = H
  context.strokeStyle = color
  context.lineWidth = 1.5 * hr
  context.beginPath()
  let started = false
  for (let i = iA; i <= iR; i++) {
    const b = H.bars[i]
    if (!b) continue
    const tp = (b.high + b.low + b.close) / 3
    const v = b.volume && b.volume > 0 ? b.volume : 1
    cumPV += tp * v
    cumV += v
    const vwap = cumPV / cumV
    const x = H.X(b.time); const y = H.Y(vwap)
    if (x === null || y === null) continue
    lastY = y
    if (!started) { context.moveTo(x, y); started = true } else context.lineTo(x, y)
  }
  context.stroke()
  if (lastY !== null) dTag(H, 'VWAP', H.xR - 4 * H.hr, lastY - 8 * H.vr, color, 'right')
  dDot(H, H.X(A.t), H.Y(A.p), color)
}

/** Profil volume: histogram horizontal per bucket harga (10 bucket), garis POC di bucket terbesar.
 *  fromAnchor=false → rentang A–B; true → dari A sampai tepi kanan. */
function drawVolProfile(H: DrawHelpers, a: Anchor[], color: string, fromAnchor: boolean): void {
  if (a.length < 2) return
  const [A, B] = a
  const iA = nearestBarIndex(H.bars, A.t)
  const iB = fromAnchor ? nearestBarIndex(H.bars, H.rightTime) : nearestBarIndex(H.bars, B.t)
  const lo = Math.min(iA, iB); const hi = Math.max(iA, iB)
  if (hi - lo < 3) return
  let pMin = Infinity; let pMax = -Infinity
  for (let i = lo; i <= hi; i++) {
    const b = H.bars[i]
    if (!b) continue
    pMin = Math.min(pMin, b.low); pMax = Math.max(pMax, b.high)
  }
  if (!Number.isFinite(pMin) || !Number.isFinite(pMax) || pMax <= pMin) return
  const N = 10
  const vols = new Array<number>(N).fill(0)
  for (let i = lo; i <= hi; i++) {
    const b = H.bars[i]
    if (!b) continue
    const idx = Math.min(N - 1, Math.floor(((b.close - pMin) / (pMax - pMin)) * N))
    vols[idx] += b.volume && b.volume > 0 ? b.volume : 1
  }
  const maxV = Math.max(...vols)
  if (maxV <= 0) return
  const barW = 90 * H.hr
  for (let k = 0; k < N; k++) {
    const pLo = pMin + ((pMax - pMin) * k) / N
    const pHi = pMin + ((pMax - pMin) * (k + 1)) / N
    const yTop = H.Y(pHi); const yBot = H.Y(pLo)
    if (yTop === null || yBot === null) continue
    const w = (vols[k] / maxV) * barW
    dFillRect(H, H.xR - w, yTop, H.xR, yBot, color, 0.35)
  }
  const poc = vols.indexOf(maxV)
  const pPoc = pMin + ((pMax - pMin) * (poc + 0.5)) / N
  const yPoc = H.Y(pPoc)
  if (yPoc !== null) dLine(H, H.xL, yPoc, H.xR, yPoc, color, 1.5, [6, 4])
  dDot(H, H.X(A.t), H.Y(A.p), color)
  dDot(H, H.X(B.t), H.Y(B.p), color)
}

/** Kuas: kurva Bézier kuadrat (titik 1 = awal, 2 = kontrol, 3 = ujung). */
function drawBrush(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 3) return
  const [A, B, C] = a
  const x1 = H.X(A.t); const y1 = H.Y(A.p)
  const cx = H.X(B.t); const cy = H.Y(B.p)
  const x2 = H.X(C.t); const y2 = H.Y(C.p)
  if (x1 === null || y1 === null || cx === null || cy === null || x2 === null || y2 === null) return
  const { context, hr } = H
  context.strokeStyle = color
  context.lineWidth = 2.5 * hr
  context.lineCap = 'round'
  context.beginPath()
  context.moveTo(x1, y1)
  context.quadraticCurveTo(cx, cy, x2, y2)
  context.stroke()
  dDot(H, x1, y1, color); dDot(H, x2, y2, color)
}

/** Penanda: lingkaran isi + cincin di satu titik. */
function drawMarker(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 1) return
  const x = H.X(a[0].t); const y = H.Y(a[0].p)
  if (x === null || y === null) return
  const { context, hr } = H
  context.fillStyle = color
  context.beginPath(); context.arc(x, y, 5 * hr, 0, Math.PI * 2); context.fill()
  context.strokeStyle = color
  context.lineWidth = 1.5 * hr
  context.beginPath(); context.arc(x, y, 9 * hr, 0, Math.PI * 2); context.stroke()
}

/** Penanda panah: segitiga panah kecil menunjuk ke atas di satu titik. */
function drawArrowMarker(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 1) return
  const x = H.X(a[0].t); const y = H.Y(a[0].p)
  if (x === null || y === null) return
  const s = 10 * H.hr
  const { context } = H
  context.fillStyle = color
  context.beginPath()
  context.moveTo(x, y - s)
  context.lineTo(x + s * 0.7, y + s * 0.6)
  context.lineTo(x - s * 0.7, y + s * 0.6)
  context.closePath()
  context.fill()
}

/** Tanda panah ke atas / ke bawah: segitiga isi. */
function drawUpDownArrow(H: DrawHelpers, a: Anchor[], color: string, up: boolean): void {
  if (a.length < 1) return
  const x = H.X(a[0].t); const y = H.Y(a[0].p)
  if (x === null || y === null) return
  const s = 12 * H.hr
  const dir = up ? -1 : 1
  const { context } = H
  context.fillStyle = color
  context.beginPath()
  context.moveTo(x, y + dir * s)
  context.lineTo(x + s * 0.8, y - dir * s * 0.7)
  context.lineTo(x - s * 0.8, y - dir * s * 0.7)
  context.closePath()
  context.fill()
}

/** Persegi: kotak A→B (isi tipis + garis tepi). */
function drawRect(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 2) return
  const [A, B] = a
  const x1 = H.X(A.t); const y1 = H.Y(A.p)
  const x2 = H.X(B.t); const y2 = H.Y(B.p)
  if (x1 === null || y1 === null || x2 === null || y2 === null) return
  dFillRect(H, x1, y1, x2, y2, color, 0.12)
  const { context, hr } = H
  context.strokeStyle = color
  context.lineWidth = 1.5 * hr
  context.strokeRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1), Math.abs(y2 - y1))
  dDot(H, x1, y1, color); dDot(H, x2, y2, color)
}

/** Persegi Terputar: A–B = satu sisi, C = arah/tinggi (jarak tegak lurus dari C ke garis AB). */
function drawRectRot(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 3) return
  const [A, B, C] = a
  const x1 = H.X(A.t); const y1 = H.Y(A.p)
  const x2 = H.X(B.t); const y2 = H.Y(B.p)
  const x3 = H.X(C.t); const y3 = H.Y(C.p)
  if (x1 === null || y1 === null || x2 === null || y2 === null || x3 === null || y3 === null) return
  const dx = x2 - x1; const dy = y2 - y1
  const len = Math.hypot(dx, dy)
  if (len < 4) return
  const ux = dx / len; const uy = dy / len
  const vx = -uy; const vy = ux
  const h = (x3 - x1) * vx + (y3 - y1) * vy
  const p3x = x2 + vx * h; const p3y = y2 + vy * h
  const p4x = x1 + vx * h; const p4y = y1 + vy * h
  const { context, hr } = H
  context.strokeStyle = color
  context.lineWidth = 1.5 * hr
  context.beginPath()
  context.moveTo(x1, y1); context.lineTo(x2, y2); context.lineTo(p3x, p3y); context.lineTo(p4x, p4y); context.closePath()
  context.stroke()
  dDot(H, x1, y1, color); dDot(H, x2, y2, color); dDot(H, x3, y3, color)
}

/** Jalur: polyline A→B→C + kepala panah di ujung. */
function drawPath(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 3) return
  const pts: Array<[number, number]> = []
  for (const p of a) {
    const x = H.X(p.t); const y = H.Y(p.p)
    if (x === null || y === null) return
    pts.push([x, y])
  }
  const { context, hr } = H
  context.strokeStyle = color
  context.lineWidth = 1.5 * hr
  context.beginPath()
  context.moveTo(pts[0][0], pts[0][1])
  for (let i = 1; i < pts.length; i++) context.lineTo(pts[i][0], pts[i][1])
  context.stroke()
  arrowHead(H, pts[1][0], pts[1][1], pts[2][0], pts[2][1], color)
  for (const [x, y] of pts) dDot(H, x, y, color)
}

/** Lingkaran: pusat A, jari-jari = jarak A–B (px). */
function drawCircle(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 2) return
  const [A, B] = a
  const x1 = H.X(A.t); const y1 = H.Y(A.p)
  const x2 = H.X(B.t); const y2 = H.Y(B.p)
  if (x1 === null || y1 === null || x2 === null || y2 === null) return
  const r = Math.hypot(x2 - x1, y2 - y1)
  const { context, hr } = H
  context.strokeStyle = color
  context.lineWidth = 1.5 * hr
  context.beginPath(); context.arc(x1, y1, r, 0, Math.PI * 2); context.stroke()
  dDot(H, x1, y1, color); dDot(H, x2, y2, color)
}

/** Elips: di dalam kotak A→B. */
function drawEllipse(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 2) return
  const [A, B] = a
  const x1 = H.X(A.t); const y1 = H.Y(A.p)
  const x2 = H.X(B.t); const y2 = H.Y(B.p)
  if (x1 === null || y1 === null || x2 === null || y2 === null) return
  const { context, hr } = H
  context.strokeStyle = color
  context.lineWidth = 1.5 * hr
  context.beginPath()
  context.ellipse((x1 + x2) / 2, (y1 + y2) / 2, Math.abs(x2 - x1) / 2, Math.abs(y2 - y1) / 2, 0, 0, Math.PI * 2)
  context.stroke()
  dDot(H, x1, y1, color); dDot(H, x2, y2, color)
}

/** Polyline: garis patah-patah lewat 4 titik. */
function drawPolyline(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 2) return
  const { context, hr } = H
  context.strokeStyle = color
  context.lineWidth = 1.5 * hr
  context.beginPath()
  let started = false
  for (const p of a) {
    const x = H.X(p.t); const y = H.Y(p.p)
    if (x === null || y === null) continue
    if (!started) { context.moveTo(x, y); started = true } else context.lineTo(x, y)
  }
  context.stroke()
  for (const p of a) dDot(H, H.X(p.t), H.Y(p.p), color)
}

/** Segitiga: poligon A–B–C. */
function drawTriangle(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 3) return
  const pts: Array<[number, number]> = []
  for (const p of a) {
    const x = H.X(p.t); const y = H.Y(p.p)
    if (x === null || y === null) return
    pts.push([x, y])
  }
  const { context, hr } = H
  context.strokeStyle = color
  context.lineWidth = 1.5 * hr
  context.beginPath()
  context.moveTo(pts[0][0], pts[0][1])
  context.lineTo(pts[1][0], pts[1][1])
  context.lineTo(pts[2][0], pts[2][1])
  context.closePath()
  context.stroke()
  for (const [x, y] of pts) dDot(H, x, y, color)
}

/** Busur: busur lingkaran lewat 3 titik (pusat = circumcenter; kalau hampir segaris → kurva kuadrat). */
function drawArc(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 3) return
  const [A, B, C] = a
  const x1 = H.X(A.t); const y1 = H.Y(A.p)
  const x2 = H.X(B.t); const y2 = H.Y(B.p)
  const x3 = H.X(C.t); const y3 = H.Y(C.p)
  if (x1 === null || y1 === null || x2 === null || y2 === null || x3 === null || y3 === null) return
  const d = 2 * (x1 * (y2 - y3) + x2 * (y3 - y1) + x3 * (y1 - y2))
  const { context, hr } = H
  context.strokeStyle = color
  context.lineWidth = 1.5 * hr
  if (Math.abs(d) < 1e-6) {
    context.beginPath()
    context.moveTo(x1, y1)
    context.quadraticCurveTo(x2, y2, x3, y3)
    context.stroke()
  } else {
    const ux = ((x1 * x1 + y1 * y1) * (y2 - y3) + (x2 * x2 + y2 * y2) * (y3 - y1) + (x3 * x3 + y3 * y3) * (y1 - y2)) / d
    const uy = ((x1 * x1 + y1 * y1) * (x3 - x2) + (x2 * x2 + y2 * y2) * (x1 - x3) + (x3 * x3 + y3 * y3) * (x2 - x1)) / d
    const r = Math.hypot(x1 - ux, y1 - uy)
    const a1 = Math.atan2(y1 - uy, x1 - ux)
    const a3 = Math.atan2(y3 - uy, x3 - ux)
    context.beginPath()
    context.arc(ux, uy, r, a1, a3, false)
    context.stroke()
  }
  dDot(H, x1, y1, color); dDot(H, x2, y2, color); dDot(H, x3, y3, color)
}

/** Kurva: Bézier kuadrat (titik 1 = awal, 2 = kontrol, 3 = ujung). */
function drawCurve(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 3) return
  const [A, Ctrl, End] = a
  const x1 = H.X(A.t); const y1 = H.Y(A.p)
  const x2 = H.X(End.t); const y2 = H.Y(End.p)
  const cx = H.X(Ctrl.t); const cy = H.Y(Ctrl.p)
  if (x1 === null || y1 === null || x2 === null || y2 === null || cx === null || cy === null) return
  const { context, hr } = H
  context.strokeStyle = color
  context.lineWidth = 1.5 * hr
  context.beginPath()
  context.moveTo(x1, y1)
  context.quadraticCurveTo(cx, cy, x2, y2)
  context.stroke()
  dDot(H, x1, y1, color); dDot(H, x2, y2, color); dDot(H, cx, cy, color)
}

/** Kurva ganda: Bézier kubik (titik 1 = awal, 2–3 = kontrol, 4 = ujung). */
function drawCurve2(H: DrawHelpers, a: Anchor[], color: string): void {
  if (a.length < 4) return
  const [A, C1, C2, End] = a
  const x1 = H.X(A.t); const y1 = H.Y(A.p)
  const x2 = H.X(End.t); const y2 = H.Y(End.p)
  const c1x = H.X(C1.t); const c1y = H.Y(C1.p)
  const c2x = H.X(C2.t); const c2y = H.Y(C2.p)
  if (x1 === null || y1 === null || x2 === null || y2 === null || c1x === null || c1y === null || c2x === null || c2y === null) return
  const { context, hr } = H
  context.strokeStyle = color
  context.lineWidth = 1.5 * hr
  context.beginPath()
  context.moveTo(x1, y1)
  context.bezierCurveTo(c1x, c1y, c2x, c2y, x2, y2)
  context.stroke()
  dDot(H, x1, y1, color); dDot(H, x2, y2, color); dDot(H, c1x, c1y, color); dDot(H, c2x, c2y, color)
}

function drawGeneric(H: DrawHelpers, d: Drawing): void {
  const a = d.anchors
  const st = resolveStyle(d.style, d.color, 1.5)
  if (!st.visible) return
  const c = st.color
  H.style = st
  switch (d.kind) {
    case 'segment': drawSegment(H, a, c); break
    case 'ray': drawRay(H, a, c); break
    case 'info': drawInfo(H, a, c); break
    case 'angle': drawAngle(H, a, c); break
    case 'hline': drawHline(H, a, c); break
    case 'hray': drawHray(H, a, c); break
    case 'vline': drawVline(H, a, c); break
    case 'cross': drawCross(H, a, c); break
    case 'extline': drawExtline(H, a, c); break
    case 'channel': drawChannel(H, a, c); break
    case 'regression': drawRegression(H, a, c); break
    case 'flat': drawFlat(H, a, c); break
    case 'fibext': drawFibext(H, a, c); break
    case 'fibchannel': drawFibchannel(H, a, c); break
    case 'fibtime': drawFibtime(H, a, c); break
    case 'fibfan': drawFibfan(H, a, c); break
    case 'fibtime_trend': drawFibtimeTrend(H, a, c); break
    case 'fibcircle': drawFibcircle(H, a, c); break
    case 'fibspiral': drawFibspiral(H, a, c); break
    case 'fibarc': drawFibarc(H, a, c); break
    case 'fibwedge': drawFibwedge(H, a, c); break
    case 'pitchfork': drawPitchfork(H, a, c); break
    case 'gannbox': drawGannbox(H, a, c); break
    case 'xabcd': drawPattern(H, a, ['X', 'A', 'B', 'C', 'D'], c); break
    case 'abcd': drawPattern(H, a, ['A', 'B', 'C', 'D'], c); break
    case 'elliott': drawPattern(H, a, ['0', '1', '2', '3', '4', '5'], c); break
    case 'pricerange': {
      if (a.length < 2) break
      const dp = a[1].p - a[0].p
      const pct = a[0].p !== 0 ? (dp / a[0].p) * 100 : 0
      const nBars = Math.abs(nearestBarIndex(H.bars, a[1].t) - nearestBarIndex(H.bars, a[0].t))
      drawRangeBox(H, a, c, [`Δ ${dp >= 0 ? '+' : ''}${H.format(dp)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)`, `${nBars} bar`])
      break
    }
    case 'daterange': {
      if (a.length < 2) break
      const nBars = Math.abs(nearestBarIndex(H.bars, a[1].t) - nearestBarIndex(H.bars, a[0].t))
      const days = Math.abs(a[1].t - a[0].t) / 86400
      drawRangeBox(H, a, c, [`${nBars} bar`, `${days.toFixed(1)} hari`])
      break
    }
    case 'pricedaterange': {
      if (a.length < 2) break
      const dp = a[1].p - a[0].p
      const pct = a[0].p !== 0 ? (dp / a[0].p) * 100 : 0
      const nBars = Math.abs(nearestBarIndex(H.bars, a[1].t) - nearestBarIndex(H.bars, a[0].t))
      const days = Math.abs(a[1].t - a[0].t) / 86400
      drawRangeBox(H, a, c, [`Δ ${dp >= 0 ? '+' : ''}${H.format(dp)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)`, `${nBars} bar · ${days.toFixed(1)} hari`])
      break
    }
    case 'longpos': drawPosition(H, a, c, true); break
    case 'shortpos': drawPosition(H, a, c, false); break
    case 'arrow': drawArrow(H, a, c); break
    case 'disjoin': drawDisjoin(H, a, c); break
    case 'schiff': drawSchiff(H, a, c); break
    case 'schiffmod': drawSchiffMod(H, a, c); break
    case 'inside': drawInside(H, a, c); break
    case 'gannboxpat': drawGannboxPat(H, a, c); break
    case 'gannsquare': drawGannsquare(H, a, c); break
    case 'gannfan': drawGannfan(H, a, c); break
    case 'cypher': drawPattern(H, a, ['X', 'A', 'B', 'C', 'D'], c); break
    case 'hs': drawHS(H, a, c); break
    case 'trimotif': drawPattern(H, a, ['A', 'B', 'C', 'D'], c); break
    case 'threedrives': drawPattern(H, a, ['1', 'A', '2', 'B', '3', 'C'], c); break
    case 'elliottcorr': drawPattern(H, a, ['0', 'A', 'B', 'C'], c); break
    case 'elliotttri': drawPattern(H, a, ['0', 'A', 'B', 'C', 'D', 'E'], c); break
    case 'elliottdouble': drawPattern(H, a, ['W', 'X', 'Y', 'A', 'B', 'C', 'D'], c); break
    case 'elliotttriple': drawPattern(H, a, ['W', 'X', 'Y', 'Z', 'A', 'B', 'C', 'D', 'E'], c); break
    case 'cycleline': drawCycleline(H, a, c); break
    case 'cycletime': drawCycletime(H, a, c); break
    case 'sine': drawSine(H, a, c); break
    case 'predpos': drawPredPos(H, a, c); break
    case 'barpattern': drawBarpattern(H, a, c); break
    case 'ghost': drawGhost(H, a, c); break
    case 'sector': drawSector(H, a, c); break
    case 'vwap': drawVwap(H, a, c); break
    case 'vpfr': drawVolProfile(H, a, c, false); break
    case 'vpa': drawVolProfile(H, a, c, true); break
    case 'brush': drawBrush(H, a, c); break
    case 'marker': drawMarker(H, a, c); break
    case 'arrowmarker': drawArrowMarker(H, a, c); break
    case 'uparrow': drawUpDownArrow(H, a, c, true); break
    case 'downarrow': drawUpDownArrow(H, a, c, false); break
    case 'rect': drawRect(H, a, c); break
    case 'rectrot': drawRectRot(H, a, c); break
    case 'path': drawPath(H, a, c); break
    case 'circle': drawCircle(H, a, c); break
    case 'ellipse': drawEllipse(H, a, c); break
    case 'polyline': drawPolyline(H, a, c); break
    case 'triangle': drawTriangle(H, a, c); break
    case 'arc': drawArc(H, a, c); break
    case 'curve': drawCurve(H, a, c); break
    case 'curve2': drawCurve2(H, a, c); break
  }
  H.style = undefined
  /* Label teks kustom (tengah antara anchor pertama & terakhir) +
     penanda garis terpilih (lingkar putih di tiap anchor). */
  if (a.length > 0) {
    const first = a[0]
    const last = a[a.length - 1]
    const fx = H.X(first.t)
    const fy = H.Y(first.p)
    const lx = H.X(last.t)
    const ly = H.Y(last.p)
    if (st.showText && st.text.trim() && fx !== null && fy !== null && lx !== null && ly !== null) {
      drawLabelPill(H.context, st.text, st.alignH === 'left' ? fx + (lx - fx) * 0.15 : st.alignH === 'right' ? fx + (lx - fx) * 0.85 : (fx + lx) / 2, st.alignH === 'left' ? fy + (ly - fy) * 0.15 : st.alignH === 'right' ? fy + (ly - fy) * 0.85 : (fy + ly) / 2, st.textColor || st.color, st.textSize, st.bold, st.italic, st.alignH, st.alignV, H.hr, H.vr)
    }
    if (H.selectedId === d.id) {
      for (const an of a) {
        const x = H.X(an.t)
        const y = H.Y(an.p)
        if (x === null || y === null) continue
        H.context.strokeStyle = '#ffffff'
        H.context.lineWidth = 1.5 * H.hr
        H.context.beginPath()
        H.context.arc(x, y, 6 * H.hr, 0, Math.PI * 2)
        H.context.stroke()
      }
    }
  }
}

class DrawingsRenderer implements IPrimitivePaneRenderer {
  constructor(private _get: DrawingsGetter) {}

  draw(target: Parameters<IPrimitivePaneRenderer['draw']>[0]): void {
    const { chart, series, bars, drawings, pendingAnchors, drag, spec, format, selectedId } = {
      chart: this._get.chart(),
      series: this._get.series(),
      bars: this._get.bars(),
      drawings: this._get.drawings(),
      pendingAnchors: this._get.pendingAnchors(),
      drag: this._get.drag(),
      spec: this._get.spec(),
      format: this._get.format,
      selectedId: this._get.selectedId(),
    }
    if (!chart || !series || !bars.length) return
    if (!drawings.length && !pendingAnchors.length) return
    /* Error di satu gambar tidak boleh meruntuhkan render pane. */
    try {
      const timeScale = chart.timeScale()
      const logical = timeScale.getVisibleLogicalRange()
      const fromIdx = logical ? Math.max(0, Math.floor(logical.from)) : 0
      const toIdx = logical ? Math.min(bars.length - 1, Math.ceil(logical.to)) : bars.length - 1
      if (toIdx <= fromIdx) return
      const leftTime = bars[fromIdx].time
      const rightTime = bars[toIdx].time
      const pane = chart.panes()[0]
      const paneH = pane ? pane.getHeight() : 0

      target.useBitmapCoordinateSpace(({ context, horizontalPixelRatio, verticalPixelRatio }) => {
        const X = (t: number): number | null => {
          const v = timeScale.timeToCoordinate(t as UTCTimestamp)
          return v === null ? null : v * horizontalPixelRatio
        }
        const Y = (p: number): number | null => {
          const v = series.priceToCoordinate(p)
          return v === null ? null : v * verticalPixelRatio
        }
        const wPx = timeScale.width() * horizontalPixelRatio
        const H: DrawHelpers = {
          X,
          Y,
          xL: X(leftTime) ?? 0,
          xR: X(rightTime) ?? wPx,
          leftTime,
          rightTime,
          paneHPx: paneH * verticalPixelRatio,
          hr: horizontalPixelRatio,
          vr: verticalPixelRatio,
          context,
          bars,
          format,
          selectedId,
        }
        for (const d of drawings) drawGeneric(H, d)
        /* Anchor yang sudah diketuk (gambar multi-ketuk yang belum selesai)
           + garis putus-putus penghubung antar anchor. */
        const pend = pendingAnchors
        for (let i = 0; i < pend.length; i++) {
          const px = X(pend[i].t)
          const py = Y(pend[i].p)
          if (px !== null && py !== null) {
            context.fillStyle = '#ffffff'
            context.beginPath()
            context.arc(px, py, 9 * horizontalPixelRatio, 0, Math.PI * 2)
            context.fill()
          }
          if (i > 0) {
            const qx = X(pend[i - 1].t)
            const qy = Y(pend[i - 1].p)
            dLine(H, qx, qy, px, py, 'rgba(255,255,255,0.7)', 1, [4, 4])
          }
        }
        /* Preview live ala TradingView: selama drag / setelah ketuk
           pertama, bentuk mengikuti kursor. Kalau drag melengkapi jumlah
           ketukan → preview bentuk final persis; kalau belum → garis
           putus-putus dari anchor terakhir ke kursor. */
        if (drag && pend.length > 0 && spec) {
          const last = pend[pend.length - 1]
          const px = X(drag.t)
          const py = Y(drag.p)
          if (!(last.t === drag.t && last.p === drag.p) && px !== null && py !== null) {
            if (pend.length + 1 >= spec.taps) {
              drawGeneric(H, { id: 'preview', kind: spec.kind, anchors: [...pend, drag], color: spec.color })
            } else {
              const qx = X(last.t)
              const qy = Y(last.p)
              dLine(H, qx, qy, px, py, 'rgba(255,255,255,0.7)', 1, [4, 4])
              context.fillStyle = '#ffffff'
              context.beginPath()
              context.arc(px, py, 9 * horizontalPixelRatio, 0, Math.PI * 2)
              context.fill()
            }
          }
        }
      })
    } catch (e) {
      console.error('[LuxChart] DrawingsRenderer draw error', e)
    }
  }
}

class DrawingsView implements IPanePrimitivePaneView {
  private _renderer: DrawingsRenderer
  constructor(getter: DrawingsGetter) {
    this._renderer = new DrawingsRenderer(getter)
  }
  renderer(): IPrimitivePaneRenderer {
    return this._renderer
  }
}

class DrawingsPrimitive implements IPanePrimitive {
  private _views: IPanePrimitivePaneView[]
  private _requestUpdate: (() => void) | null = null
  constructor(getter: DrawingsGetter) {
    this._views = [new DrawingsView(getter)]
  }
  attached(param: { requestUpdate: () => void }): void { this._requestUpdate = param.requestUpdate }
  detached(): void { this._requestUpdate = null }
  update(): void { this._requestUpdate?.() }
  paneViews(): readonly IPanePrimitivePaneView[] {
    return this._views
  }
  updateAllViews(): void {}
}

/* ── Komponen ─────────────────────────────────────────────────────────── */

/* datetime-local <-> Unix detik (waktu lokal perangkat). */
function toLocalInput(t: number): string {
  const d = new Date(t * 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
function fromLocalInput(s: string): number | null {
  const ms = new Date(s).getTime()
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null
}

/* ── Panel setelan per garis ala TradingView (2 Des, permintaan user) ──
   4 tab seperti screenshot TV app: Corak | Teks | Koordinat |
   Visibilitas. Bottom sheet di HP, modal tengah di desktop. Edit
   draft dulu; Ok = simpan, Batal = buang. "..." = Hapus / Reset. */
type SettingsTab = 'corak' | 'teks' | 'koordinat' | 'visibilitas'

function DrawingSettingsPanel(props: {
  title: string
  anchors: Anchor[]
  style: DrawingStyle
  decimals: number
  showExtend: boolean
  onApply: (style: DrawingStyle, anchors: Anchor[]) => void
  onDelete: () => void
  onClose: () => void
}) {
  const { title, anchors, style, decimals, showExtend, onApply, onDelete, onClose } = props
  const [tab, setTab] = useState<SettingsTab>('corak')
  const [draft, setDraft] = useState<DrawingStyle>(style)
  const [draftAnchors, setDraftAnchors] = useState<Anchor[]>(anchors)
  const [menuOpen, setMenuOpen] = useState(false)
  const set = (patch: Partial<DrawingStyle>) => setDraft((d) => ({ ...d, ...patch }))
  const tabs: Array<{ id: SettingsTab; label: string }> = [
    { id: 'corak', label: 'Corak' },
    { id: 'teks', label: 'Teks' },
    { id: 'koordinat', label: 'Koordinat' },
    { id: 'visibilitas', label: 'Visibilitas' },
  ]
  const swatch = (color: string, active: boolean, onPick: () => void) => (
    <button
      key={color}
      type="button"
      aria-label={`Warna ${color}`}
      onClick={onPick}
      className={`w-8 h-8 rounded-md border-2 shrink-0 ${active ? 'border-white' : 'border-white/20'}`}
      style={{ backgroundColor: color }}
    />
  )
  const dashSample = (dash: LineDash) => (
    <span
      className="block w-16 border-t-2"
      style={{
        borderTopStyle: dash === 'solid' ? 'solid' : dash === 'dashed' ? 'dashed' : 'dotted',
        borderTopColor: '#e2e8f0',
      }}
    />
  )
  return (
    <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center" role="dialog" aria-label={`Setelan ${title}`}>
      <div className="absolute inset-0 bg-black/30 md:bg-black/60" onClick={onClose} />
      <div className="relative w-full md:max-w-lg max-h-[58vh] md:max-h-[85vh] overflow-y-auto rounded-t-2xl md:rounded-2xl bg-[#0b0b12] border border-white/10 shadow-2xl">
        <div className="flex items-center justify-between px-4 pt-4">
          <h3 className="text-lg font-bold text-white">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="w-8 h-8 rounded-md border border-white/15 bg-black/50 text-white/70 hover:text-white text-base leading-none"
          >
            ×
          </button>
        </div>
        <div className="flex gap-5 px-4 mt-3 border-b border-white/10 overflow-x-auto">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`pb-2 text-sm font-semibold whitespace-nowrap border-b-2 -mb-px ${
                tab === t.id ? 'text-white border-blue-400' : 'text-white/50 border-transparent hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="p-4 space-y-5 text-sm text-white/80">
          {tab === 'corak' && (
            <>
              <div>
                <div className="text-white/50 text-xs mb-2">Warna garis</div>
                <div className="flex flex-wrap gap-2 items-center">
                  {STYLE_COLORS.map((c) => swatch(c, draft.color.toLowerCase() === c, () => set({ color: c, textColor: draft.textColor === draft.color ? c : draft.textColor })))}
                  <label className="w-8 h-8 rounded-md border-2 border-dashed border-white/30 flex items-center justify-center text-white/60 text-xs cursor-pointer overflow-hidden relative">
                    +
                    <input
                      type="color"
                      value={draft.color}
                      onChange={(e) => set({ color: e.target.value })}
                      className="absolute inset-0 opacity-0 cursor-pointer"
                      aria-label="Warna kustom"
                    />
                  </label>
                </div>
              </div>
              <div>
                <div className="text-white/50 text-xs mb-2">Jenis garis</div>
                <div className="flex gap-2">
                  {(
                    [
                      { id: 'solid', label: 'Biasa' },
                      { id: 'dashed', label: 'Putus-putus' },
                      { id: 'dotted', label: 'Titik-titik' },
                    ] as const
                  ).map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => set({ dash: o.id })}
                      className={`flex-1 rounded-md px-2 py-2 border flex flex-col items-center gap-1.5 ${
                        draft.dash === o.id ? 'bg-blue-500/25 border-blue-400/50 text-blue-200' : 'bg-black/50 border-white/15 text-white/70'
                      }`}
                    >
                      {dashSample(o.id)}
                      <span className="text-[11px] font-semibold">{o.label}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div className="text-white/50 text-xs mb-2">Ketebalan</div>
                <div className="flex gap-2">
                  {[1, 2, 3, 4, 5].map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => set({ width: w })}
                      aria-label={`Tebal ${w}`}
                      className={`flex-1 rounded-md px-2 py-2 border flex items-center justify-center ${
                        draft.width === w ? 'bg-blue-500/25 border-blue-400/50' : 'bg-black/50 border-white/15'
                      }`}
                    >
                      <span className="block w-8 rounded-full bg-white" style={{ height: w }} />
                    </button>
                  ))}
                </div>
              </div>
              {showExtend && (
                <div>
                  <div className="text-white/50 text-xs mb-2">Perpanjang garis</div>
                  <div className="flex gap-2">
                    {(
                      [
                        { key: 'extendLeft', label: 'Ke kiri' },
                        { key: 'extendRight', label: 'Ke kanan' },
                      ] as const
                    ).map((o) => (
                      <button
                        key={o.key}
                        type="button"
                        onClick={() => set({ [o.key]: !draft[o.key] } as Partial<DrawingStyle>)}
                        aria-pressed={draft[o.key]}
                        className={`flex-1 rounded-md px-2 py-2 border text-[12px] font-semibold ${
                          draft[o.key] ? 'bg-blue-500/25 border-blue-400/50 text-blue-200' : 'bg-black/50 border-white/15 text-white/70'
                        }`}
                      >
                        {o.label}: {draft[o.key] ? 'Ya' : 'Tidak'}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
          {tab === 'teks' && (
            <>
              <div>
                <div className="text-white/50 text-xs mb-2">Warna teks</div>
                <div className="flex flex-wrap gap-2 items-center">
                  {STYLE_COLORS.map((c) => swatch(c, draft.textColor.toLowerCase() === c, () => set({ textColor: c })))}
                  <label className="w-8 h-8 rounded-md border-2 border-dashed border-white/30 flex items-center justify-center text-white/60 text-xs cursor-pointer overflow-hidden relative">
                    +
                    <input
                      type="color"
                      value={draft.textColor}
                      onChange={(e) => set({ textColor: e.target.value })}
                      className="absolute inset-0 opacity-0 cursor-pointer"
                      aria-label="Warna teks kustom"
                    />
                  </label>
                </div>
              </div>
              <div className="flex gap-2 items-end">
                <div>
                  <div className="text-white/50 text-xs mb-2">Ukuran</div>
                  <select
                    value={draft.textSize}
                    onChange={(e) => set({ textSize: Number(e.target.value) })}
                    className="rounded-md px-2 py-2 border border-white/15 bg-black/50 text-white text-sm"
                  >
                    {[8, 10, 12, 14, 16, 20].map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  onClick={() => set({ bold: !draft.bold })}
                  aria-pressed={draft.bold}
                  className={`w-10 h-10 rounded-md border font-bold ${draft.bold ? 'bg-blue-500/25 border-blue-400/50 text-blue-200' : 'bg-black/50 border-white/15 text-white/70'}`}
                >
                  B
                </button>
                <button
                  type="button"
                  onClick={() => set({ italic: !draft.italic })}
                  aria-pressed={draft.italic}
                  className={`w-10 h-10 rounded-md border italic font-serif ${draft.italic ? 'bg-blue-500/25 border-blue-400/50 text-blue-200' : 'bg-black/50 border-white/15 text-white/70'}`}
                >
                  I
                </button>
              </div>
              <div>
                <textarea
                  value={draft.text}
                  onChange={(e) => set({ text: e.target.value })}
                  placeholder="Tambahkan teks"
                  rows={3}
                  className="w-full rounded-md px-3 py-2 border border-white/15 bg-black/50 text-white text-sm placeholder:text-white/30"
                />
              </div>
              <div>
                <div className="text-white/50 text-xs mb-2">Perataan teks</div>
                <div className="flex gap-2">
                  <select
                    value={draft.alignV}
                    onChange={(e) => set({ alignV: e.target.value as TextAlignV })}
                    className="flex-1 rounded-md px-2 py-2 border border-white/15 bg-black/50 text-white text-sm"
                  >
                    <option value="top">Atas</option>
                    <option value="middle">Tengah</option>
                    <option value="bottom">Bawah</option>
                  </select>
                  <select
                    value={draft.alignH}
                    onChange={(e) => set({ alignH: e.target.value as TextAlignH })}
                    className="flex-1 rounded-md px-2 py-2 border border-white/15 bg-black/50 text-white text-sm"
                  >
                    <option value="left">Kiri</option>
                    <option value="center">Tengah</option>
                    <option value="right">Kanan</option>
                  </select>
                </div>
              </div>
            </>
          )}
          {tab === 'koordinat' && (
            <div className="space-y-4">
              {draftAnchors.map((a, i) => (
                <div key={i} className="rounded-md border border-white/10 bg-white/[0.03] p-3 space-y-2">
                  <div className="text-white font-semibold text-xs">Titik {i + 1}</div>
                  <label className="block">
                    <span className="text-white/50 text-xs">Harga</span>
                    <input
                      type="number"
                      step={Math.pow(10, -decimals)}
                      value={a.p}
                      onChange={(e) => {
                        const v = Number(e.target.value)
                        if (!Number.isFinite(v)) return
                        setDraftAnchors((arr) => arr.map((x, j) => (j === i ? { ...x, p: v } : x)))
                      }}
                      className="mt-1 w-full rounded-md px-2 py-2 border border-white/15 bg-black/50 text-white text-sm"
                    />
                  </label>
                  <label className="block">
                    <span className="text-white/50 text-xs">Waktu</span>
                    <input
                      type="datetime-local"
                      value={toLocalInput(a.t)}
                      onChange={(e) => {
                        const v = fromLocalInput(e.target.value)
                        if (v === null) return
                        setDraftAnchors((arr) => arr.map((x, j) => (j === i ? { ...x, t: v } : x)))
                      }}
                      className="mt-1 w-full rounded-md px-2 py-2 border border-white/15 bg-black/50 text-white text-sm"
                    />
                  </label>
                </div>
              ))}
            </div>
          )}
          {tab === 'visibilitas' && (
            <div className="space-y-3">
              {(
                [
                  { key: 'visible', label: 'Tampilkan di chart', desc: 'Matikan untuk menyembunyikan garis tanpa menghapusnya.' },
                  { key: 'showText', label: 'Tampilkan label teks', desc: 'Label teks hanya tampil kalau ada isinya (tab Teks).' },
                ] as const
              ).map((o) => (
                <button
                  key={o.key}
                  type="button"
                  onClick={() => set({ [o.key]: !draft[o.key] } as Partial<DrawingStyle>)}
                  aria-pressed={draft[o.key]}
                  className="w-full text-left rounded-md border border-white/10 bg-white/[0.03] px-3 py-3 flex items-center justify-between gap-3"
                >
                  <span>
                    <span className="block text-white font-semibold text-[13px]">{o.label}</span>
                    <span className="block text-white/50 text-xs mt-0.5">{o.desc}</span>
                  </span>
                  <span className={`shrink-0 w-11 h-6 rounded-full p-0.5 transition-colors ${draft[o.key] ? 'bg-blue-500' : 'bg-white/20'}`}>
                    <span className={`block w-5 h-5 rounded-full bg-white transition-transform ${draft[o.key] ? 'translate-x-5' : ''}`} />
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="flex items-center gap-2 px-4 pb-4">
          <div className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="Opsi lainnya"
              className="rounded-md px-3 py-2 border border-white/15 bg-black/50 text-white/70 text-sm font-bold tracking-widest"
            >
              •••
            </button>
            {menuOpen && (
              <div className="absolute bottom-full left-0 mb-2 w-48 rounded-md border border-white/10 bg-[#17171f] shadow-2xl overflow-hidden">
                <button
                  type="button"
                  onClick={() => onDelete()}
                  className="w-full text-left px-3 py-2.5 text-sm text-red-300 hover:bg-white/5"
                >
                  Hapus garis
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDraft(defaultStyle(draft.color, draft.width))
                    setMenuOpen(false)
                  }}
                  className="w-full text-left px-3 py-2.5 text-sm text-white/80 hover:bg-white/5"
                >
                  Reset ke default
                </button>
              </div>
            )}
          </div>
          <div className="flex-1" />
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-4 py-2 border border-white/15 bg-black/50 text-white/80 text-sm font-semibold"
          >
            Batal
          </button>
          <button
            type="button"
            onClick={() => onApply(draft, draftAnchors)}
            className="rounded-md px-5 py-2 bg-white text-black text-sm font-bold"
          >
            Ok
          </button>
        </div>
      </div>
    </div>
  )
}

interface LuxChartProps {
  symbol?: string
  interval?: string
  className?: string
  /** Mode bersih (landing page): tanpa indikator (SMA/EMA/BB/RSI/MACD
      + volume) dan tanpa chips indikator — hanya candle, tanpa alat
      gambar dan tanpa memuat garis. Dashboard tidak pakai ini
      (default false). */
  clean?: boolean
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
  clean = false,
}: LuxChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const candleRef = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const volumeRef = useRef<ISeriesApi<'Histogram'> | null>(null)
  const volPaneRef = useRef<IPaneApi | null>(null)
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
  const drawingsPrimitiveRef = useRef<DrawingsPrimitive | null>(null)

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [ohlc, setOhlc] = useState<Candle | null>(null)
  const [prefs, setPrefs] = useState(() =>
    clean ? { sma: false, ema: false, bb: false, rsi: false, macd: false } : loadIndicatorPrefs(),
  )
  const [drawMode, setDrawMode] = useState<DrawMode>('off')
  /* Garis yang dipilih (ketuk garis di chart) → panel setingan dibuka.
     selectedRef dibaca primitive (highlight) tanpa re-render tiap draw. */
  const [selected, setSelectedState] = useState<SelectedDrawing>(null)
  /* Panel setelan hanya terbuka saat user MENGETUK garis untuk mengedit —
     bukan otomatis setelah garis jadi / seret ujung dilepas (27 Des 2026). */
  const [settingsOpen, setSettingsOpen] = useState(false)
  const settingsOpenRef = useRef(false)
  const openSettings = useCallback((v: boolean) => { settingsOpenRef.current = v; setSettingsOpen(v) }, [])
  /* Label harga/waktu besar di atas jari saat menggambar sentuh (HP). */
  const [touchLabel, setTouchLabel] = useState<{ x: number; y: number; text: string } | null>(null)
  const completedAtRef = useRef(0)
  const selectedRef = useRef<SelectedDrawing>(null)
  const selectDrawing = useCallback((s: SelectedDrawing) => {
    selectedRef.current = s
    setSelectedState(s)
  }, [])
  const [lines, setLines] = useState<Trendline[]>(() => (clean ? [] : loadTrendlines(symbol)))
  const [fibos, setFibos] = useState<Fibo[]>(() => (clean ? [] : loadFibos(symbol)))
  const [drawings, setDrawings] = useState<Drawing[]>(() => (clean ? [] : loadDrawings(symbol)))
  const [pendingAnchor, setPendingAnchor] = useState<Anchor | null>(null)
  const [pendingAnchors, setPendingAnchors] = useState<Anchor[]>([])
  const [toolsOpen, setToolsOpen] = useState(false)
  const [toolsTab, setToolsTab] = useState<ToolTab>('tren')
  const [reloadTick, setReloadTick] = useState(0)

  /* Ref cermin (closure click-handler yang dipasang sekali saat mount). */
  const drawModeRef = useRef(drawMode)
  const linesRef = useRef(lines)
  const fibosRef = useRef(fibos)
  const drawingsRef = useRef(drawings)
  const pendingRef = useRef<Anchor | null>(null)
  const dragRef = useRef<Anchor | null>(null) /* titik kedua live saat drag/hover (preview ala TV) */
  const draggingRef = useRef(false) /* tombol pointer sedang ditekan saat menggambar */
  const dragStartRef = useRef<{ x: number; y: number } | null>(null)
  const pendingAnchorsRef = useRef<Anchor[]>([])
  /* Seret titik ujung garis yang sudah jadi (27 Des 2026, ala TV):
     ketuk-tahan dekat anchor (<=26px) lalu seret. */
  const anchorDragRef = useRef<{ kind: 'line' | 'fibo' | 'drawing'; id: string; index: number } | null>(null)
  useEffect(() => {
    drawModeRef.current = drawMode
  }, [drawMode])

  /* Saat alat gambar aktif, drag = menggambar (ala TV), bukan geser chart.
     Tanpa ini, drag di chart malah mem-pan chart dan garis tidak jadi. */
  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    const drawing = drawMode !== 'off'
    chart.applyOptions({
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: !drawing,
        horzTouchDrag: !drawing,
        vertTouchDrag: !drawing,
      },
    })
  }, [drawMode])
  /* Saat alat gambar diaktifkan, tutup panel setingan. */
  useEffect(() => {
    if (drawMode !== 'off') { selectDrawing(null); openSettings(false) }
  }, [drawMode])
  useEffect(() => {
    linesRef.current = lines
  }, [lines])
  useEffect(() => {
    fibosRef.current = fibos
  }, [fibos])
  useEffect(() => {
    drawingsRef.current = drawings
  }, [drawings])
  useEffect(() => {
    pendingRef.current = pendingAnchor
  }, [pendingAnchor])
  useEffect(() => {
    pendingAnchorsRef.current = pendingAnchors
  }, [pendingAnchors])

  const decimals = DECIMALS[symbol?.toUpperCase() ?? ''] ?? 2
  const fmt = useCallback(
    (n: number | undefined | null) =>
      typeof n === 'number' && Number.isFinite(n)
        ? n.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
        : '—',
    [decimals],
  )

  /* Simpan preferensi indikator + garis (localStorage). Mode bersih
     tidak pernah menyimpan — preferensi dashboard user tidak boleh
     tertimpa oleh chart landing page. */
  useEffect(() => {
    if (clean) return
    try {
      window.localStorage.setItem(INDICATOR_STORE_KEY, JSON.stringify(prefs))
    } catch { /* abaikan */ }
  }, [prefs, clean])
  useEffect(() => {
    if (clean) return
    try {
      window.localStorage.setItem(trendlineKey(symbol), JSON.stringify(lines))
    } catch { /* abaikan */ }
  }, [lines, symbol, clean])
  useEffect(() => {
    if (clean) return
    try {
      window.localStorage.setItem(fiboKey(symbol), JSON.stringify(fibos))
    } catch { /* abaikan */ }
  }, [fibos, symbol, clean])
  useEffect(() => {
    if (clean) return
    try {
      window.localStorage.setItem(drawingKey(symbol), JSON.stringify(drawings))
    } catch { /* abaikan */ }
  }, [drawings, symbol, clean])

  const requestPrimitiveRedraw = useCallback(() => {
    /* requestUpdate primitive = paksa redraw canvas gambar. applyOptions({})
       saja TIDAK cukup: pratinjau ketuk-dua-titik tidak mengikuti penunjuk
       (temuan uji live 27 Des 2026). */
    primitiveRef.current?.update()
    fiboPrimitiveRef.current?.update()
    drawingsPrimitiveRef.current?.update()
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
        vertLine: { color: 'rgba(255,255,255,0.35)', labelBackgroundColor: '#3b82f6' },
        horzLine: { color: 'rgba(255,255,255,0.35)', labelBackgroundColor: '#3b82f6' },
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

    /* Volume di PANE SENDIRI (bukan overlay di pane harga) — pola sama
       seperti pane RSI/MACD. Percobaan scaleMargins di series (44da6774)
       GAGAL: di lightweight-charts v5 scaleMargins bukan opsi series,
       jadi bar volume tetap memakai overlay scale penuh pane dan
       menutupi candle (bukti re-tes 21:33). Pane volume dibuat di sini
       (init) supaya urutannya: harga, volume, RSI, MACD. Mode bersih
       (clean): pane volume tidak dibuat sama sekali — candle saja. */
    if (!clean) {
      const volPane = chart.addPane()
      volPane.setStretchFactor(0.18)
      const volume = volPane.addSeries(HistogramSeries, {
        priceFormat: { type: 'volume' },
        lastValueVisible: false,
        priceLineVisible: false,
      })
      volPaneRef.current = volPane
      volumeRef.current = volume
    }
    candles.applyOptions({ scaleMargins: { top: 0.05, bottom: 0.05 } })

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
      drag: () => dragRef.current,
      selectedId: () => selectedRef.current?.id ?? null,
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
      drag: () => dragRef.current,
      format: (pr: number) => fmt(pr),
      selectedId: () => selectedRef.current?.id ?? null,
    })
    fiboPrimitiveRef.current = fiboPrimitive
    chart.panes()[0].attachPrimitive(fiboPrimitive)

    /* Primitive alat gambar generik (semua jenis, satu renderer). */
    const drawingsPrimitive = new DrawingsPrimitive({
      chart: () => chartRef.current,
      series: () => candleRef.current,
      bars: () => barsRef.current,
      drawings: () => drawingsRef.current,
      pendingAnchors: () => pendingAnchorsRef.current,
      drag: () => dragRef.current,
      spec: () => (TOOL_SPECS as Record<string, ToolSpec | undefined>)[drawModeRef.current] ?? null,
      format: (pr: number) => fmt(pr),
      selectedId: () => selectedRef.current?.id ?? null,
    })
    drawingsPrimitiveRef.current = drawingsPrimitive
    chart.panes()[0].attachPrimitive(drawingsPrimitive)

    /* Gambar ala TradingView (2 Des 2026): tekan-tarik-lepas (drag) dengan
       garis preview live mengikuti kursor, ATAU klik-klik (klik titik 1 →
       garis mengikuti kursor → klik titik 2). Sebelumnya: tap-tap tanpa
       preview (titik 1 cuma dot putih) — bukan seperti TV (Bos, 2 Des).
       Pointer Events (bukan subscribeClick) supaya drag + touch jalan.
       Drag hanya memulai gambar BARU; titik ke-2 dst. multi-ketuk tetap
       klik (pitchfork dkk. memang klik-klik di TV). */
    const toAnchor = (e: PointerEvent): Anchor | null => {
      const rect = container.getBoundingClientRect()
      const x = e.clientX - rect.left
      let y = e.clientY - rect.top
      /* HP (<640px) + sentuh: titik digeser 48px ke atas jari supaya tidak
         tertutup jari, seperti TradingView mobile (27 Des 2026). */
      const isTouch = e.pointerType === 'touch' || e.pointerType === 'pen'
      if (isTouch && rect.width < 640) y -= 48
      const mainPane = chart.panes()[0]
      if (mainPane && y > mainPane.getHeight()) return null /* di pane volume/RSI/MACD — abaikan */
      if (y < 0) y = 0
      const time = chart.timeScale().coordinateToTime(x as Coordinate)
      if (time === null) return null /* di luar area plot (sumbu harga) — abaikan */
      let price = candleRef.current?.coordinateToPrice(y)
      if (price === null || price === undefined || !Number.isFinite(price)) return null
      /* Magnet OHLC: dekat (<=18px) ke open/high/low/close bar itu = nempel. */
      const bars = barsRef.current
      if (bars.length && candleRef.current) {
        const bar = bars[nearestBarIndex(bars, time as number)]
        if (bar) {
          let bestP: number | null = null
          let bestD = 18
          for (const v of [bar.open, bar.high, bar.low, bar.close]) {
            const cy = candleRef.current.priceToCoordinate(v)
            if (cy === null) continue
            const d = Math.abs(cy - y)
            if (d < bestD) { bestD = d; bestP = v }
          }
          if (bestP !== null) price = bestP
        }
      }
      if (isTouch && rect.width < 640) {
        const d = new Date((time as number) * 1000)
        const hh = String(d.getHours()).padStart(2, '0')
        const mm = String(d.getMinutes()).padStart(2, '0')
        setTouchLabel({ x, y, text: `${fmt(price)} · ${hh}:${mm}` })
      }
      return { t: time as number, p: price }
    }
    const clearDragState = () => {
      dragRef.current = null
      draggingRef.current = false
      dragStartRef.current = null
    }
    /* Selesaikan trendline/fibo dari titik pertama (a1) ke titik kedua (a2). */
    const completeLine = (a1: Anchor, a2: Anchor) => {
      if (a1.t === a2.t) return /* titik kedua di bar yang sama — abaikan */
      if (drawModeRef.current === 'fibo') {
        const next: Fibo[] = [
          ...fibosRef.current,
          { id: `${Date.now()}-${fibosRef.current.length}`, t1: a1.t, p1: a1.p, t2: a2.t, p2: a2.p, style: defaultStyle(FIBO_COLOR, 1) },
        ]
        fibosRef.current = next
        setFibos(next)
      } else {
        const color = TRENDLINE_COLORS[linesRef.current.length % TRENDLINE_COLORS.length]
        const next: Trendline[] = [
          ...linesRef.current,
          { id: `${Date.now()}-${linesRef.current.length}`, t1: a1.t, p1: a1.p, t2: a2.t, p2: a2.p, color, style: defaultStyle(color, 1.5) },
        ]
        linesRef.current = next
        setLines(next)
      }
      pendingRef.current = null
      setPendingAnchor(null)
      clearDragState()
      /* Otomatis mati (2 Des, permintaan user): habis gambar satu garis,
         alat langsung nonaktif supaya ketuk berikutnya memilih garis
         (buka panel setingan), bukan mulai gambar garis baru. */
      setDrawMode('off')
      completedAtRef.current = Date.now()
      openSettings(false)
      setTouchLabel(null)
      requestPrimitiveRedraw()
    }
    /* Alat generik: tambahkan anchor, selesaikan kalau jumlah ketukan terpenuhi. */
    const commitGeneric = (added: Anchor[]) => {
      const spec = (TOOL_SPECS as Record<string, ToolSpec | undefined>)[drawModeRef.current]
      if (!spec) return
      const prev = pendingAnchorsRef.current
      const anchors = [...prev, ...added].filter((a, i, arr) => {
        const last = arr[i - 1]
        return !(last && last.t === a.t && last.p === a.p) /* titik yang sama persis — abaikan */
      })
      if (anchors.length <= prev.length) return
      if (anchors.length < spec.taps) {
        pendingAnchorsRef.current = anchors
        setPendingAnchors(anchors)
        requestPrimitiveRedraw()
        return
      }
      const next: Drawing[] = [
        ...drawingsRef.current,
        { id: `${Date.now()}-${drawingsRef.current.length}`, kind: spec.kind, anchors, color: spec.color, style: defaultStyle(spec.color, 1.5) },
      ]
      drawingsRef.current = next
      pendingAnchorsRef.current = []
      setDrawings(next)
      setPendingAnchors([])
      clearDragState()
      /* Otomatis mati (2 Des, permintaan user): sama seperti completeLine
         di atas — ketuk berikutnya memilih gambar, bukan menggambar lagi. */
      setDrawMode('off')
      completedAtRef.current = Date.now()
      openSettings(false)
      setTouchLabel(null)
      requestPrimitiveRedraw()
    }
    /* Ketuk garis yang sudah ada → pilih (buka panel setingan).
       Jarak dalam px CSS; ambang 14px supaya gampang kena di HP. */
    const hitTest = (e: PointerEvent): SelectedDrawing => {
      const chart = chartRef.current
      const series = candleRef.current
      const bars = barsRef.current
      if (!chart || !series || !bars.length) return null
      const rect = container.getBoundingClientRect()
      const px = e.clientX - rect.left
      const py = e.clientY - rect.top
      const timeScale = chart.timeScale()
      const X = (t: number): number | null => {
        const v = timeScale.timeToCoordinate(t as UTCTimestamp)
        return v === null ? null : v
      }
      const Y = (p: number): number | null => {
        const v = series.priceToCoordinate(p)
        return v === null ? null : v
      }
      const distSeg = (x1: number, y1: number, x2: number, y2: number): number => {
        const dx = x2 - x1
        const dy = y2 - y1
        const len2 = dx * dx + dy * dy
        let t = len2 === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / len2
        t = Math.max(0, Math.min(1, t))
        return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))
      }
      const TH = 22 /* ambang sentuh HP (27 Des 2026) */
      let best: SelectedDrawing = null
      let bestD = Infinity
      const consider = (d: number, s: SelectedDrawing) => {
        if (d < bestD) { bestD = d; best = s }
      }
      /* Trendline: jarak ke garis (diperpanjang selebar chart). */
      for (const line of linesRef.current) {
        if (line.t2 === line.t1) continue
        if (!resolveStyle(line.style, line.color, 1.5).visible) continue
        const t = timeScale.coordinateToTime(px as Coordinate)
        if (t !== null) {
          const slope = (line.p2 - line.p1) / (line.t2 - line.t1)
          const y = Y(line.p1 + slope * ((t as number) - line.t1))
          if (y !== null) consider(Math.abs(py - y), { kind: 'line', id: line.id })
        }
        const x1 = X(line.t1); const y1 = Y(line.p1)
        const x2 = X(line.t2); const y2 = Y(line.p2)
        if (x1 !== null && y1 !== null && x2 !== null && y2 !== null) {
          consider(distSeg(x1, y1, x2, y2), { kind: 'line', id: line.id })
        }
      }
      /* Fibo: jarak ke level terdekat (dalam rentang x fibo). */
      for (const f of fibosRef.current) {
        if (f.t2 === f.t1) continue
        if (!resolveStyle(f.style, FIBO_COLOR, 1).visible) continue
        const x1 = X(f.t1)
        if (x1 !== null && px >= x1 - 4) {
          for (const level of FIBO_LEVELS) {
            const y = Y(f.p1 + (f.p2 - f.p1) * level)
            if (y !== null) consider(Math.abs(py - y), { kind: 'fibo', id: f.id })
          }
        }
      }
      /* Generik: jarak ke polyline antar anchor (atau titik/garisnya). */
      for (const d of drawingsRef.current) {
        if (!resolveStyle(d.style, d.color, 1.5).visible) continue
        const pts = d.anchors.map((a) => {
          const x = X(a.t); const y = Y(a.p)
          return x === null || y === null ? null : { x, y }
        })
        if (pts.some((p) => p === null)) continue
        const pp = pts as { x: number; y: number }[]
        if (pp.length === 1) {
          if (d.kind === 'hline') consider(Math.abs(py - pp[0].y), { kind: 'drawing', id: d.id })
          else if (d.kind === 'vline') consider(Math.abs(px - pp[0].x), { kind: 'drawing', id: d.id })
          else consider(Math.hypot(px - pp[0].x, py - pp[0].y), { kind: 'drawing', id: d.id })
        } else {
          for (let i = 1; i < pp.length; i++) {
            consider(distSeg(pp[i - 1].x, pp[i - 1].y, pp[i].x, pp[i].y), { kind: 'drawing', id: d.id })
          }
        }
      }
      return bestD <= TH ? best : null
    }
    const onPointerDown = (e: PointerEvent) => {
      dragStartRef.current = { x: e.clientX, y: e.clientY }
      const mode = drawModeRef.current
      if (mode === 'off') {
        /* Seret anchor: cari titik ujung terdekat dalam 26px. */
        const rect = container.getBoundingClientRect()
        const px = e.clientX - rect.left
        const py = e.clientY - rect.top
        const ts = chart.timeScale()
        let best: { kind: 'line' | 'fibo' | 'drawing'; id: string; index: number } | null = null
        let bestD = rect.width < 640 ? 34 : 26 /* HP: area tangkap ujung lebih besar */
        const check = (kind: 'line' | 'fibo' | 'drawing', id: string, index: number, t: number, pr: number) => {
          const x = ts.timeToCoordinate(t as UTCTimestamp)
          const y = candleRef.current?.priceToCoordinate(pr)
          if (x === null || y === null || y === undefined) return
          const d = Math.hypot(px - x, py - y)
          if (d < bestD) { bestD = d; best = { kind, id, index } }
        }
        for (const l of linesRef.current) { check('line', l.id, 0, l.t1, l.p1); check('line', l.id, 1, l.t2, l.p2) }
        for (const f of fibosRef.current) { check('fibo', f.id, 0, f.t1, f.p1); check('fibo', f.id, 1, f.t2, f.p2) }
        for (const d of drawingsRef.current) d.anchors.forEach((a, i) => check('drawing', d.id, i, a.t, a.p))
        if (best) {
          anchorDragRef.current = best
          const b = best as { kind: 'line' | 'fibo' | 'drawing'; id: string; index: number }
          selectDrawing({ kind: b.kind, id: b.id })
          openSettings(false) /* panel jangan menutupi chart selama seret */
          chart.applyOptions({ handleScroll: { mouseWheel: true, pressedMouseMove: false, horzTouchDrag: false, vertTouchDrag: false } })
          try { container.setPointerCapture(e.pointerId) } catch { /* abaikan */ }
          e.preventDefault()
        }
        return
      }
      const anchor = toAnchor(e)
      if (!anchor) return
      const spec = (TOOL_SPECS as Record<string, ToolSpec | undefined>)[mode]
      if (spec) {
        if (spec.taps === 1) { commitGeneric([anchor]); return } /* 1 ketuk: langsung jadi */
        if (pendingAnchorsRef.current.length > 0) { commitGeneric([anchor]); return } /* titik berikut: klik */
        /* Gambar baru: mulai drag (atau klik pertama). */
        pendingAnchorsRef.current = [anchor]
        setPendingAnchors([anchor])
        dragRef.current = anchor
        draggingRef.current = true
        dragStartRef.current = { x: e.clientX, y: e.clientY }
        try { container.setPointerCapture(e.pointerId) } catch { /* abaikan */ }
        requestPrimitiveRedraw()
        return
      }
      /* Trendline / fibo. */
      const pending = pendingRef.current
      if (pending) { completeLine(pending, anchor); return } /* klik kedua — selesai */
      pendingRef.current = anchor
      setPendingAnchor(anchor)
      dragRef.current = anchor
      draggingRef.current = true
      dragStartRef.current = { x: e.clientX, y: e.clientY }
      try { container.setPointerCapture(e.pointerId) } catch { /* abaikan */ }
      requestPrimitiveRedraw()
    }
    const onPointerMove = (e: PointerEvent) => {
      if (anchorDragRef.current) {
        const a = toAnchor(e)
        if (!a) return
        const { kind, id, index } = anchorDragRef.current
        if (kind === 'line') {
          const next = linesRef.current.map((l) => l.id === id ? (index === 0 ? { ...l, t1: a.t, p1: a.p } : { ...l, t2: a.t, p2: a.p }) : l)
          linesRef.current = next; setLines(next)
        } else if (kind === 'fibo') {
          const next = fibosRef.current.map((f) => f.id === id ? (index === 0 ? { ...f, t1: a.t, p1: a.p } : { ...f, t2: a.t, p2: a.p }) : f)
          fibosRef.current = next; setFibos(next)
        } else {
          const next = drawingsRef.current.map((d) => d.id === id ? { ...d, anchors: d.anchors.map((an, i) => i === index ? a : an) } : d)
          drawingsRef.current = next; setDrawings(next)
        }
        requestPrimitiveRedraw()
        return
      }
      if (drawModeRef.current === 'off') return
      const hasPending = pendingRef.current !== null || pendingAnchorsRef.current.length > 0
      if (!draggingRef.current && !hasPending) return
      const anchor = toAnchor(e)
      const prev = dragRef.current
      if (anchor && prev && anchor.t === prev.t && anchor.p === prev.p) return /* tidak berubah — jangan redraw */
      dragRef.current = anchor
      requestPrimitiveRedraw()
    }
    const onPointerUp = (e: PointerEvent) => {
      const start = dragStartRef.current
      dragStartRef.current = null
      if (anchorDragRef.current) {
        anchorDragRef.current = null
        setTouchLabel(null)
        chart.applyOptions({ handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true } })
        requestPrimitiveRedraw()
        return /* panel TIDAK dibuka otomatis setelah seret ujung */
      }
      /* Mode mati + ketuk (bukan geser) = pilih garis di bawah jari.
         Ketukan yang baru saja menyelesaikan garis diabaikan, supaya dialog
         setelan tidak terbuka otomatis setelah garis jadi. */
      if (drawModeRef.current === 'off') {
        if (Date.now() - completedAtRef.current < 500) return
        const moved = start ? Math.hypot(e.clientX - start.x, e.clientY - start.y) > 6 : false
        if (!moved) {
          const hit = hitTest(e)
          selectDrawing(hit)
          openSettings(!!hit)
          if (hit) requestPrimitiveRedraw()
        }
        return
      }
      if (!draggingRef.current) return
      draggingRef.current = false
      const anchor = toAnchor(e) ?? dragRef.current
      if (!anchor) { dragRef.current = null; requestPrimitiveRedraw(); return }
      const moved = start ? Math.hypot(e.clientX - start.x, e.clientY - start.y) > 6 : false
      if (!moved) return /* klik biasa — titik pertama tetap pending, tunggu klik kedua */
      const mode = drawModeRef.current
      const spec = (TOOL_SPECS as Record<string, ToolSpec | undefined>)[mode]
      if (spec) { commitGeneric([anchor]); return } /* drag = titik tekan + titik lepas */
      const pending = pendingRef.current
      if (pending) completeLine(pending, anchor)
    }
    const onPointerCancel = () => {
      setTouchLabel(null)
      if (anchorDragRef.current) {
        anchorDragRef.current = null
        chart.applyOptions({ handleScroll: { mouseWheel: true, pressedMouseMove: true, horzTouchDrag: true, vertTouchDrag: true } })
      }
      if (!draggingRef.current) return
      draggingRef.current = false
      dragStartRef.current = null
      dragRef.current = null
      requestPrimitiveRedraw()
    }
    const onPointerLeave = () => {
      if (draggingRef.current) return
      if (dragRef.current) {
        dragRef.current = null
        requestPrimitiveRedraw()
      }
    }
    container.addEventListener('pointerdown', onPointerDown)
    container.addEventListener('pointermove', onPointerMove)
    container.addEventListener('pointerup', onPointerUp)
    container.addEventListener('pointercancel', onPointerCancel)
    container.addEventListener('pointerleave', onPointerLeave)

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
      /* Lebar berubah → jumlah bar yang terlihat ikut berubah (barSpacing
         dihitung dari lebar saat setVisibleLogicalRange dipanggil). Kalau
         user sedang di tepi live, terapkan lagi view 90 bar + fit rapat;
         kalau sedang melihat histori, jangan geser view-nya (fit saja).
         Akar masalah sumbu lebar 1 Des: di layar lebar (focus mode /
         browser desktop) barSpacing lama menampilkan >90 bar. */
      const bars = barsRef.current
      if (!bars.length) return
      const r = chart.timeScale().getVisibleLogicalRange()
      if (r && r.to >= bars.length - 1 && r.to - r.from > VISIBLE_BARS + 10) {
        chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, bars.length - VISIBLE_BARS), to: bars.length })
      }
      fitPriceRange()
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(container)

    return () => {
      ro.disconnect()
      container.removeEventListener('pointerdown', onPointerDown)
      container.removeEventListener('pointermove', onPointerMove)
      container.removeEventListener('pointerup', onPointerUp)
      container.removeEventListener('pointercancel', onPointerCancel)
      container.removeEventListener('pointerleave', onPointerLeave)
      chart.remove()
      chartRef.current = null
      candleRef.current = null
      volumeRef.current = null
      volPaneRef.current = null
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
      drawingsPrimitiveRef.current = null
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
          if (!candleSeries) return
          for (const b of fresh) {
            candleSeries.update({
              time: b.time as UTCTimestamp,
              open: b.open,
              high: b.high,
              low: b.low,
              close: b.close,
            })
            if (volumeSeries) {
              volumeSeries.update({
                time: b.time as UTCTimestamp,
                value: b.volume ?? 0,
                color: b.close >= b.open ? 'rgba(38,166,154,0.45)' : 'rgba(239,83,80,0.45)',
              })
            }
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

  const togglePref = (key: 'sma' | 'ema' | 'bb' | 'rsi' | 'macd') => {
    if (clean) return
    setPrefs((p) => ({ ...p, [key]: !p[key] }))
  }

  const clearLines = () => {
    linesRef.current = []
    pendingRef.current = null
    dragRef.current = null
    draggingRef.current = false
    dragStartRef.current = null
    setLines([])
    setPendingAnchor(null)
    requestPrimitiveRedraw()
  }

  const clearFibos = () => {
    fibosRef.current = []
    pendingRef.current = null
    dragRef.current = null
    draggingRef.current = false
    dragStartRef.current = null
    setFibos([])
    setPendingAnchor(null)
    requestPrimitiveRedraw()
  }

  const clearDrawings = () => {
    drawingsRef.current = []
    pendingAnchorsRef.current = []
    dragRef.current = null
    draggingRef.current = false
    dragStartRef.current = null
    setDrawings([])
    setPendingAnchors([])
    requestPrimitiveRedraw()
  }

  /* ── Panel setingan: item yang dipilih + Ok/Hapus ── */
  const selectedItem = useMemo(() => {
    if (!selected) return null
    if (selected.kind === 'line') {
      const l = lines.find((x) => x.id === selected.id)
      if (!l) return null
      return {
        title: 'Garis tren',
        anchors: [{ t: l.t1, p: l.p1 }, { t: l.t2, p: l.p2 }],
        style: resolveStyle(l.style, l.color, 1.5),
        showExtend: true,
      }
    }
    if (selected.kind === 'fibo') {
      const f = fibos.find((x) => x.id === selected.id)
      if (!f) return null
      return {
        title: 'Fibonacci',
        anchors: [{ t: f.t1, p: f.p1 }, { t: f.t2, p: f.p2 }],
        style: resolveStyle(f.style, FIBO_COLOR, 1),
        showExtend: false,
      }
    }
    const d = drawings.find((x) => x.id === selected.id)
    if (!d) return null
    const spec = TOOL_SPECS[d.kind]
    return {
      title: spec.label,
      anchors: d.anchors,
      style: resolveStyle(d.style, d.color, 1.5),
      showExtend: false,
    }
  }, [selected, lines, fibos, drawings])

  /* Ok di panel: simpan setelan + koordinat ke garisnya (localStorage
     ikut tersimpan lewat effect yang sudah ada). */
  const applySettings = useCallback(
    (style: DrawingStyle, anchors: Anchor[]) => {
      if (!selected) return
      if (selected.kind === 'line') {
        const next = lines.map((l) =>
          l.id === selected.id
            ? {
                ...l,
                t1: anchors[0]?.t ?? l.t1,
                p1: anchors[0]?.p ?? l.p1,
                t2: anchors[1]?.t ?? l.t2,
                p2: anchors[1]?.p ?? l.p2,
                color: style.color,
                style,
              }
            : l,
        )
        linesRef.current = next
        setLines(next)
      } else if (selected.kind === 'fibo') {
        const next = fibos.map((f) =>
          f.id === selected.id
            ? {
                ...f,
                t1: anchors[0]?.t ?? f.t1,
                p1: anchors[0]?.p ?? f.p1,
                t2: anchors[1]?.t ?? f.t2,
                p2: anchors[1]?.p ?? f.p2,
                style,
              }
            : f,
        )
        fibosRef.current = next
        setFibos(next)
      } else {
        const next = drawings.map((d) =>
          d.id === selected.id ? { ...d, anchors, color: style.color, style } : d,
        )
        drawingsRef.current = next
        setDrawings(next)
      }
      selectDrawing(null)
      openSettings(false)
      requestPrimitiveRedraw()
    },
    [selected, lines, fibos, drawings, requestPrimitiveRedraw, openSettings],
  )

  /* Hapus garis yang dipilih saja (bukan semua — itu tombol Hapus garis). */
  const deleteSelected = useCallback(() => {
    if (!selected) return
    if (selected.kind === 'line') {
      const next = lines.filter((l) => l.id !== selected.id)
      linesRef.current = next
      setLines(next)
    } else if (selected.kind === 'fibo') {
      const next = fibos.filter((f) => f.id !== selected.id)
      fibosRef.current = next
      setFibos(next)
    } else {
      const next = drawings.filter((d) => d.id !== selected.id)
      drawingsRef.current = next
      setDrawings(next)
    }
    selectDrawing(null)
    openSettings(false)
    requestPrimitiveRedraw()
  }, [selected, lines, fibos, drawings, requestPrimitiveRedraw, openSettings])

  /** Batalkan mode gambar apa pun + bersihkan anchor yang sudah diketuk. */
  const cancelDraw = useCallback(() => {
    pendingRef.current = null
    pendingAnchorsRef.current = []
    dragRef.current = null
    draggingRef.current = false
    dragStartRef.current = null
    setPendingAnchor(null)
    setPendingAnchors([])
    setDrawMode('off')
    requestPrimitiveRedraw()
  }, [requestPrimitiveRedraw])

  /** Pilih mode gambar (ketuk lagi alat yang sama = batal). */
  const pickDrawMode = useCallback(
    (kind: DrawMode) => {
      if (drawModeRef.current === kind) {
        cancelDraw()
        return
      }
      pendingRef.current = null
      pendingAnchorsRef.current = []
      dragRef.current = null
      draggingRef.current = false
      dragStartRef.current = null
      setPendingAnchor(null)
      setPendingAnchors([])
      setToolsOpen(false)
      setDrawMode(kind)
      requestPrimitiveRedraw()
    },
    [cancelDraw, requestPrimitiveRedraw],
  )

  const chip = (active: boolean, activeCls: string) =>
    `rounded-md px-2 py-1 text-[11px] font-semibold border transition-colors cursor-pointer shrink-0 ${
      active ? activeCls : 'bg-black/50 border-white/15 text-white/50 hover:text-white/80'
    }`

  const genericSpec = (TOOL_SPECS as Record<string, ToolSpec | undefined>)[drawMode]

  const toolBtn = (active: boolean) =>
    `w-11 h-11 sm:w-10 sm:h-10 shrink-0 flex items-center justify-center rounded-lg border transition-colors cursor-pointer ${
      active
        ? 'bg-blue-500/25 border-blue-400/50 text-blue-200'
        : 'bg-transparent border-transparent text-white/60 hover:text-white hover:bg-white/10'
    }`
  const hasDrawings = lines.length + fibos.length + drawings.length > 0
  const clearAllDrawings = () => { clearLines(); clearFibos(); clearDrawings() }

  return (
    <div className={`relative flex w-full h-full ${className}`} aria-label={`Chart Luxtradee ${symbol}`}>
      {/* Safety net: sembunyikan logo attribution TradingView apa pun yang terjadi. */}
      <style>{'#tv-attr-logo{display:none!important}'}</style>
      {/* Toolbar alat gambar vertikal kiri ala TradingView (27 Des 2026):
          ramping 48px, ikon lucide + label tooltip, bisa digeser vertikal
          di layar kecil. Chart memenuhi sisa ruang. */}
      {!clean && (
        <div className="z-20 flex w-[52px] sm:w-12 shrink-0 flex-col items-center gap-1 overflow-y-auto border-r border-white/10 bg-[#0d0d16] py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <button type="button" title="Kursor (geser chart / pilih garis)" aria-label="Kursor" aria-pressed={drawMode === 'off' && !toolsOpen}
            onClick={() => { setToolsOpen(false); cancelDraw() }} className={toolBtn(drawMode === 'off' && !toolsOpen)}>
            <MousePointer2 className="w-5 h-5" />
          </button>
          <button type="button" title="Trendline" aria-label="Trendline" aria-pressed={drawMode === 'trendline'}
            onClick={() => pickDrawMode('trendline')} className={toolBtn(drawMode === 'trendline')}>
            <TrendingUp className="w-5 h-5" />
          </button>
          <button type="button" title="Fibonacci" aria-label="Fibonacci" aria-pressed={drawMode === 'fibo'}
            onClick={() => pickDrawMode('fibo')} className={toolBtn(drawMode === 'fibo')}>
            <Percent className="w-5 h-5" />
          </button>
          <button type="button" title="Semua alat gambar" aria-label="Semua alat gambar" aria-pressed={toolsOpen || !!genericSpec}
            onClick={() => setToolsOpen((v) => !v)} className={toolBtn(toolsOpen || !!genericSpec)}>
            <Shapes className="w-5 h-5" />
          </button>
          {drawMode !== 'off' && (
            <span className="max-w-full px-0.5 text-center text-[9px] font-bold leading-tight text-blue-200">
              {drawMode === 'trendline' ? 'Trendline' : drawMode === 'fibo' ? 'Fibonacci' : genericSpec?.label ?? ''}
            </span>
          )}
          <div className="my-1 h-px w-6 shrink-0 bg-white/10" />
          {hasDrawings && (
            <button type="button" title="Hapus semua gambar" aria-label="Hapus semua gambar"
              onClick={clearAllDrawings}
              className="w-11 h-11 sm:w-10 sm:h-10 shrink-0 flex items-center justify-center rounded-lg border border-transparent text-red-300/80 hover:text-red-200 hover:bg-red-500/15 transition-colors cursor-pointer">
              <Trash2 className="w-5 h-5" />
            </button>
          )}
        </div>
      )}
      <div className="relative min-w-0 flex-1 h-full">
      <div
        ref={containerRef}
        className="absolute inset-0 z-0"
        /* Saat alat gambar aktif, matikan gesture sentuh bawaan browser
           (scroll halaman) supaya drag jari sampai ke pointer handler —
           tanpa ini Safari iPhone membatalkan drag (pointercancel) dan
           garis tidak pernah jadi (drag desktop lolos karena mouse tidak
           kena aturan ini). Saat alat mati, gesture normal kembali. */
        style={!clean ? { touchAction: 'none' } : undefined}
      />

      {/* Legenda OHLC + toolbar indikator/gambar — right-16 supaya toolbar
          tidak menutupi label sumbu harga (tombol Fibo sempat menutupinya). */}
      <div className="absolute top-2 left-2 right-16 z-20 flex flex-col gap-1.5 pointer-events-none">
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
        </div>
        <div className="flex gap-1.5 overflow-x-auto pointer-events-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {!clean && (
            <>
          <button type="button" onClick={() => togglePref('sma')} aria-pressed={prefs.sma} className={chip(prefs.sma, 'bg-blue-500/25 border-blue-400/50 text-blue-200')}>
            SMA 20
          </button>
          <button type="button" onClick={() => togglePref('ema')} aria-pressed={prefs.ema} className={chip(prefs.ema, 'bg-amber-500/25 border-amber-400/50 text-amber-200')}>
            EMA 50
          </button>
          <button type="button" onClick={() => togglePref('bb')} aria-pressed={prefs.bb} className={chip(prefs.bb, 'bg-blue-500/25 border-blue-400/50 text-blue-200')}>
            Bollinger
          </button>
          <button type="button" onClick={() => togglePref('rsi')} aria-pressed={prefs.rsi} className={chip(prefs.rsi, 'bg-blue-500/25 border-blue-400/50 text-blue-200')}>
            RSI 14
          </button>
          <button type="button" onClick={() => togglePref('macd')} aria-pressed={prefs.macd} className={chip(prefs.macd, 'bg-blue-500/25 border-blue-400/50 text-blue-200')}>
            MACD
          </button>
            </>
          )}
                                                </div>
      </div>

      {drawMode !== 'off' && !toolsOpen && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 flex items-center gap-2 bg-blue-600/90 border border-blue-300/60 shadow-2xl backdrop-blur-sm rounded-full pl-4 pr-1.5 py-1.5 text-[12px] font-semibold text-white whitespace-nowrap max-w-[96vw]">
          <span className="truncate">
          {genericSpec
            ? pendingAnchors.length > 0
              ? `Titik ${pendingAnchors.length}/${genericSpec.taps} dipasang — ketuk titik ke-${pendingAnchors.length + 1}`
              : genericSpec.taps === 2
                ? `Tarik garis dari titik awal ke titik akhir — atau ${genericSpec.hint.charAt(0).toLowerCase()}${genericSpec.hint.slice(1)}`
                : genericSpec.hint
            : pendingAnchor
              ? 'Titik pertama dipasang — tarik ke titik kedua, atau ketuk titik kedua'
              : drawMode === 'fibo'
                ? 'Tarik dari swing high ke swing low — atau ketuk 2 titik untuk Fibonacci'
                : 'Tarik garis dari titik awal ke titik akhir — atau ketuk 2 titik'}
          </span>
          <button type="button" onClick={cancelDraw} className="shrink-0 rounded-full bg-black/50 border border-white/40 px-4 min-h-[44px] text-[12px] font-bold text-white cursor-pointer">
            Batal
          </button>
        </div>
      )}

      {touchLabel && drawMode !== 'off' && (
        <div
          className="pointer-events-none absolute z-30 -translate-x-1/2 rounded-lg bg-black/85 border border-blue-400/60 px-2.5 py-1 text-[13px] font-bold text-white whitespace-nowrap"
          style={{ left: touchLabel.x, top: Math.max(4, touchLabel.y - 44) }}
        >
          {touchLabel.text}
        </div>
      )}

      {toolsOpen && (
        <div className="absolute top-0 bottom-0 left-0 z-30 w-[min(320px,86%)] bg-[#12121c]/97 backdrop-blur border-r border-white/10 overflow-y-auto">
          <div className="flex items-center justify-between px-3 pt-2.5 pb-1">
            <span className="text-[11px] font-bold text-white/80">Alat gambar</span>
            <button
              type="button"
              onClick={() => setToolsOpen(false)}
              className="text-white/50 hover:text-white text-xs px-2 py-0.5 cursor-pointer"
            >
              <span className="inline-flex items-center gap-1"><X className="w-3.5 h-3.5" /> Tutup</span>
            </button>
          </div>
          <div className="flex gap-1 px-3 pb-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {TOOL_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setToolsTab(t.id)}
                className={`rounded-md px-2 py-1 text-[11px] font-semibold border transition-colors cursor-pointer shrink-0 ${
                  toolsTab === t.id
                    ? 'bg-blue-500/25 border-blue-400/50 text-blue-200'
                    : 'bg-black/40 border-white/10 text-white/60 hover:text-white'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-1.5 px-3 pb-3">
            {(Object.values(TOOL_SPECS) as ToolSpec[])
              .filter((s) => s.tab === toolsTab)
              .map((s) => (
                <button
                  key={s.kind}
                  type="button"
                  onClick={() => pickDrawMode(s.kind)}
                  className={`text-left rounded-md px-2.5 py-2 text-[11px] font-semibold border cursor-pointer ${
                    drawMode === s.kind
                      ? 'bg-blue-500/25 border-blue-400/50 text-blue-200'
                      : 'bg-black/40 border-white/10 text-white/75 hover:text-white hover:border-white/25'
                  }`}
                >
                  {s.label}
                  <span className="block text-[10px] font-normal text-white/40 mt-0.5">
                    {s.taps === 1 ? '1 ketuk' : `${s.taps} ketuk`}
                  </span>
                </button>
              ))}
          </div>
        </div>
      )}

      {loading && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#0b0b12]/80">
          <div className="flex flex-col items-center gap-2">
            <div className="w-6 h-6 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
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
              className="mt-4 px-4 py-2 bg-blue-500/20 border border-blue-400/40 rounded-lg text-xs font-semibold text-blue-200 hover:bg-blue-500/30 transition-colors cursor-pointer"
            >
              Coba Lagi
            </button>
          </div>
        </div>
      )}

      {/* Panel setingan garis yang dipilih (ketuk garis di chart). */}
      {!clean && settingsOpen && selected && selectedItem && (
        <DrawingSettingsPanel
          key={selected.id}
          title={selectedItem.title}
          anchors={selectedItem.anchors}
          style={selectedItem.style}
          decimals={decimals}
          showExtend={selectedItem.showExtend}
          onApply={applySettings}
          onDelete={deleteSelected}
          onClose={() => { selectDrawing(null); openSettings(false) }}
        />
      )}
      </div>
    </div>
  )
}
