'use client'

/**
 * ============================================================
 * ChartTab — chart candlestick bermerek Luxtradee (LuxChart,
 * Lightweight Charts v5 + /api/candles), ganti penuh widget
 * TradingView (30 Nov 2026, direktif Bos: "harus bener-bener
 * jadi biar tradingview bisa dihapus").
 * ============================================================
 * Riwayat: dulu 100% TradingView (tv.js, direktif 11-11) — data
 * feed ditarik langsung chart TV di browser user. Kini data dari
 * server Luxtradee sendiri (/api/candles: TV WS → TwelveData).
 *
 * v1 LuxChart: candlestick + volume + SMA 20 + EMA 50 (toggle),
 * crosshair + legenda OHLC, zoom/pan, watermark "Luxtradee",
 * live update 10 dtk. TIDAK ada drawing tools & kotak cari
 * simbol di v1 (11 chip simbol sudah mencakup yang utama).
 *
 * Mode fokus & kunci geser dipertahankan: di HP, drag/zoom di
 * chart tidak boleh menyeret halaman (laporan Bos 13-11/14-11).
 * Chart DIGEDEIN: 85vh. Pilihan simbol & timeframe disimpan
 * di localStorage.
 * ============================================================
 */

import dynamic from 'next/dynamic'
import { useCallback, useEffect, useRef, useState } from 'react'
import { TrendingUp, Maximize2, Minimize2, Lock, Unlock } from 'lucide-react'

const LuxChartClient = dynamic(() => import('@/components/chart/LuxChart'), {
  ssr: false, // canvas + ResizeObserver — wajib client-only
  loading: () => (
    <div className="flex items-center justify-center h-full rounded-2xl border border-white/5 bg-white/[0.02]">
      <div className="flex flex-col items-center gap-2">
        <div className="w-6 h-6 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
        <span className="text-white/40 text-xs">Memuat chart Luxtradee…</span>
      </div>
    </div>
  ),
})

/* ---------- Chip simbol (kanonik → label tampilan) ---------- */
const SYMBOL_CHIPS: Array<{ id: string; label: string }> = [
  { id: 'XAUUSD', label: 'XAU/USD' },
  { id: 'XAGUSD', label: 'XAG/USD' },
  { id: 'EURUSD', label: 'EUR/USD' },
  { id: 'GBPUSD', label: 'GBP/USD' },
  { id: 'USDJPY', label: 'USD/JPY' },
  { id: 'GBPJPY', label: 'GBP/JPY' },
  { id: 'AUDUSD', label: 'AUD/USD' },
  /* US100 DISEMBUNYIKAN 30 Nov 2026 (disetujui user): TIDAK ADA
     sumber candle gratis — Dukascopy v1 tolak ("Unsupported data
     feed version: 1"), TwelveData paket gratis tidak mencakup
     NDX, TradingView WS ditolak IP datacenter. Tampilkan lagi
     begitu ada sumbernya (jangan beli key cuma buat 1 simbol). */
  { id: 'BTCUSDT', label: 'BTC/USDT' },
  { id: 'ETHUSDT', label: 'ETH/USDT' },
  { id: 'SOLUSDT', label: 'SOL/USDT' },
]

/* ---------- Chip timeframe (kanonik) ---------- */
const TF_CHIPS: Array<{ id: string; label: string }> = [
  { id: '5m', label: '5m' },
  { id: '15m', label: '15m' },
  { id: '30m', label: '30m' },
  { id: '1h', label: '1H' },
  { id: '4h', label: '4H' },
  { id: '1d', label: '1D' },
  { id: '1w', label: '1W' },
]

const LS_SYM = 'lux:chart-symbol'
const LS_TF = 'lux:chart-tf'

/* TabContent lama masih mem-passing `isPro` — diterima tapi tak dipakai. */
export default function ChartTab({ isPro: _isPro }: { isPro?: boolean } = {}) {
  const [symbol, setSymbol] = useState('XAUUSD')
  const [tf, setTf] = useState('15m')
  const [hydrated, setHydrated] = useState(false)
  /* MODE FOKUS — dua jalur (laporan Bos 13-11: "mau bikin garis make tool
     tradingview website gerak-gerak jadi gabisa narik garis"):
     1. Native fullscreen (desktop/Android) via requestFullscreen.
     2. FALLBACK CSS — Safari iPhone TIDAK PUNYA Fullscreen API, tombol lama
        diam-diam gagal (catch menelan error). Sekarang: wrapper dipaku
        position:fixed inset:0 → chart mengisi satu layar penuh di iPhone. */
  const shellRef = useRef<HTMLDivElement | null>(null)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [cssFullscreen, setCssFullscreen] = useState(false)
  /* KUNCI GESER — saat aktif halaman DIBEKUKAN (overflow hidden + position
     fixed, resep scroll-lock iOS) dan wrapper chart dapat touch-action:none →
     drag di chart TIDAK lagi menyeret halaman, garis bisa ditarik dengan
     fokus. Otomatis aktif selama mode fokus. */
  const [gestureLock, setGestureLock] = useState(false)
  const lockPage = gestureLock || cssFullscreen || isFullscreen

  /* AUTO-KUNCI di perangkat SENTUH (laporan Bos 14-11: "masih gabisa
     narik garis") — dulu Kunci Geser harus dinyalakan manual, Bos tidak
     tahu/ketemu tombolnya. Sekarang di HP/tablet kunci langsung ON begitu
     tab chart dibuka: chart sudah mengisi ±85vh, halaman memang jarang
     perlu di-scroll saat menggambar. Bisa dimatikan manual lewat tombol
     yang sama. Desktop (mouse) tidak dibekukan. */
  const autoLockTried = useRef(false)
  useEffect(() => {
    if (autoLockTried.current) return
    autoLockTried.current = true
    try {
      const coarse = window.matchMedia?.('(pointer: coarse)')?.matches ?? false
      const touch = 'ontouchstart' in window || (navigator.maxTouchPoints ?? 0) > 0
      if (coarse || touch) setGestureLock(true)
    } catch { /* diam — pakai default tidak dikunci */ }
  }, [])

  /* overscroll-behavior: contain permanen di scroller dashboard selama tab
     chart terpasang — memutus scroll-chaining dari gesture di chart ke
     halaman induk (dulu sumber "website gerak sendiri" di iOS saat chart
     masih iframe TradingView; kini chart native canvas, contain dipertahankan
     sebagai pengaman). */
  useEffect(() => {
    const main = document.getElementById('main-content')
    if (!main) return
    const prev = main.style.overscrollBehavior ?? ''
    main.style.overscrollBehavior = 'contain'
    return () => { main.style.overscrollBehavior = prev }
  }, [])

  useEffect(() => {
    const onChange = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  /* ESC keluar dari mode fokus — CSS fallback MAUPUN native fullscreen.
     FIX (1 Des): handler lama cuma jalan saat cssFullscreen aktif, jadi ESC
     tidak keluar dari mode fokus native. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      if (cssFullscreen) setCssFullscreen(false)
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [cssFullscreen])

  /* Scroll-lock iOS: html/body overflow hidden + body position fixed dengan
     top = -scrollY → halaman BENAR-BENAR tidak bisa bergeser (overflow:hidden
     saja sering diabaikan Safari iPhone), posisi scroll dipulihkan saat
     dilepas. Jalan selama mode fokus maupun kunci geser manual.

     FIX (laporan Bos 14-11: masih gabisa narik garis): dulu cuma html/body
     yang dibekukan — padahal scroller yang sesungguhnya di dashboard ini
     adalah <main id="main-content" class="overflow-auto">. Sentuhan yang
     tidak dikonsumsi chart di-chain jadi scroll ke elemen ini
     → halaman tetap ikut bergeser. Kini main juga diberi overflow:hidden
     + overscroll-behavior:none selama kunci aktif. */
  useEffect(() => {
    if (!lockPage || typeof document === 'undefined') return
    const html = document.documentElement
    const body = document.body
    const main = document.getElementById('main-content')
    const prevScrollY = window.scrollY
    const prevMainOverflow = main?.style.overflow ?? ''
    const prevMainOverscroll = main?.style.overscrollBehavior ?? ''
    html.style.overflow = 'hidden'
    body.style.overflow = 'hidden'
    body.style.position = 'fixed'
    body.style.left = '0'
    body.style.right = '0'
    body.style.width = '100%'
    body.style.top = `-${prevScrollY}px`
    if (main) {
      main.style.overflow = 'hidden'
      main.style.overscrollBehavior = 'none'
    }
    return () => {
      html.style.overflow = ''
      body.style.overflow = ''
      body.style.position = ''
      body.style.left = ''
      body.style.right = ''
      body.style.width = ''
      body.style.top = ''
      if (main) {
        main.style.overflow = prevMainOverflow
        main.style.overscrollBehavior = prevMainOverscroll
      }
      window.scrollTo(0, prevScrollY)
    }
  }, [lockPage])

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {})
      return
    }
    if (cssFullscreen) {
      setCssFullscreen(false)
      return
    }
    const el = shellRef.current
    if (!el) return
    const anyEl = el as HTMLDivElement & { webkitRequestFullscreen?: () => void }
    try {
      if (el.requestFullscreen) {
        el.requestFullscreen().catch(() => setCssFullscreen(true))
      } else if (typeof anyEl.webkitRequestFullscreen === 'function') {
        anyEl.webkitRequestFullscreen() // iPad; iPhone Safari tidak punya
      } else {
        setCssFullscreen(true) // iPhone → fallback CSS fullscreen
      }
    } catch {
      setCssFullscreen(true)
    }
  }, [cssFullscreen])

  /* Pulihkan pilihan terakhir user (tanpa hydration mismatch: state
     default server = XAUUSD/15m, pembacaan localStorage di mount) */
  useEffect(() => {
    try {
      const s = localStorage.getItem(LS_SYM)
      if (s && SYMBOL_CHIPS.some((c) => c.id === s)) setSymbol(s)
      const t = localStorage.getItem(LS_TF)
      if (t && TF_CHIPS.some((c) => c.id === t)) setTf(t)
      /* Bersihkan key mode lama (Vela Lab sudah dihapus) */
      localStorage.removeItem('lux:chart-mode')
    } catch { /* storage non-aktif — pakai default */ }
    setHydrated(true)
  }, [])

  useEffect(() => {
    if (!hydrated) return
    try { localStorage.setItem(LS_SYM, symbol) } catch { /* diam */ }
  }, [symbol, hydrated])

  useEffect(() => {
    if (!hydrated) return
    try { localStorage.setItem(LS_TF, tf) } catch { /* diam */ }
  }, [tf, hydrated])

  const activeSymbol = symbol

  return (
    <div className="space-y-4">
      {/* ---------- Header ---------- */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold flex items-center gap-2">
            <TrendingUp className="w-6 h-6 text-blue-400" />
            Luxtradee Trading Terminal
          </h2>
          <p className="text-white/60 text-sm">
            Chart candlestick <span className="text-white/80 font-medium">Luxtradee</span> — SMA 20, EMA 50 &amp; live update, data feed /api/candles
          </p>
        </div>

        {/* Kontrol fokus & kunci geser */}
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setGestureLock((v) => !v)}
            className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-semibold transition-colors min-h-[44px] ${
              gestureLock
                ? 'bg-blue-500/20 border-blue-400/40 text-blue-200 hover:bg-blue-500/30'
                : 'bg-white/[0.04] border-white/15 text-white/60 hover:bg-white/10 hover:text-white/90'
            }`}
            title={gestureLock
              ? 'Halaman terkunci — matikan ini kalau mau scroll halaman lagi'
              : 'Kunci halaman supaya tidak ikut bergeser saat menggeser/zoom chart (penting di iPhone/Android)'}
          >
            {gestureLock ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
            {gestureLock ? 'Halaman Terkunci' : 'Kunci Geser'}
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-blue-500/20 border border-blue-400/30 px-4 py-2.5 text-xs font-semibold text-blue-200 hover:bg-blue-500/30 hover:text-blue-100 transition-colors min-h-[44px]"
            title={isFullscreen || cssFullscreen ? 'Keluar dari mode fokus (ESC)' : 'Mode fokus — chart penuh 1 layar, bebas gangguan'}
          >
            {isFullscreen || cssFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            {isFullscreen || cssFullscreen ? 'Keluar Fokus' : 'Mode Fokus'}
          </button>
        </div>
      </div>

      {/* ---------- Shell: bar simbol/TF + chart (satuan fullscreen) ---------- */}
      <div
        ref={shellRef}
        className={
          cssFullscreen
            ? 'fixed inset-0 z-[9999] bg-[#07070c] p-3 flex flex-col gap-3 overflow-hidden'
            : 'rounded-2xl border border-white/10 bg-[#07070c] p-3 space-y-3'
        }
        style={isFullscreen ? { height: '100vh', borderRadius: 0, overflow: 'hidden' } : undefined}
      >
        {cssFullscreen && (
          <div className="flex items-center justify-between shrink-0">
            <span className="text-xs font-semibold text-white/70">
              Mode Fokus — chart penuh satu layar
            </span>
            <button
              type="button"
              onClick={toggleFullscreen}
              className="inline-flex items-center gap-2 rounded-lg bg-blue-500/20 border border-blue-400/30 px-3 py-2 text-xs font-semibold text-blue-200 hover:bg-blue-500/30 min-h-[40px]"
            >
              <Minimize2 className="w-4 h-4" />
              Keluar Fokus
            </button>
          </div>
        )}
        {/* Toolbar atas ala TradingView: HP dua baris (simbol geser,
            timeframe selalu terlihat penuh tanpa geser); desktop satu baris */}
        <div className="min-w-0 overflow-hidden rounded-xl border border-white/10 bg-white/[0.02] px-2 py-1.5">
          <div className="flex flex-col gap-1.5 sm:flex-row sm:flex-nowrap sm:items-center sm:gap-1.5">
            <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto whitespace-nowrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:min-w-0">
              {SYMBOL_CHIPS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSymbol(c.id)}
                  aria-pressed={symbol === c.id}
                  className={`shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors border min-h-[40px] ${
                    symbol === c.id
                      ? 'bg-blue-500/20 text-blue-200 border-blue-400/40'
                      : 'bg-white/[0.03] text-white/60 border-white/10 hover:bg-white/10 hover:text-white/90'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
            <div className="hidden sm:block mx-1 h-6 w-px shrink-0 bg-white/10" />
            <div className="flex w-full flex-nowrap items-center gap-1.5 sm:w-auto sm:shrink-0" role="group" aria-label="Timeframe">
              {TF_CHIPS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setTf(c.id)}
                  aria-pressed={tf === c.id}
                  className={`flex-1 whitespace-nowrap rounded-lg px-2 py-1.5 text-xs font-bold transition-colors border min-h-[40px] sm:flex-none sm:px-2.5 ${
                    tf === c.id
                      ? 'bg-blue-500 text-white border-blue-400'
                      : 'bg-white/[0.03] text-white/60 border-white/10 hover:bg-white/10 hover:text-white/90'
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* ---------- Chart candlestick Luxtradee (DIGEDEIN: 85vh) ----------
            isolate + z-0: stacking context sendiri — tidak ada elemen halaman
            (banner/overlay) yang bisa menyela di atas chart.
            select-none: drag di sekitar chart tidak ikut menyeleksi teks.
            touch-action none saat halaman terkunci → gesture sentuh di chart
            tidak menyeret halaman (laporan Bos 13-11).
            Mode fokus: tinggi menyesuaikan sisa layar supaya seluruh chart
            terlihat tanpa scroll. */}
        <div
          className={`relative isolate z-0 rounded-2xl border border-white/10 bg-[#0b0b12] overflow-hidden select-none ${cssFullscreen ? 'h-full' : ''}`}
          style={{ touchAction: lockPage ? 'none' : undefined }}
        >
          <div
            className={
              cssFullscreen
                ? 'h-full'
                : isFullscreen
                  ? 'h-[calc(100vh-150px)]'
                  : 'h-[85vh] min-h-[560px]'
            }
          >
            {/* key = simbol+TF: chart dibuat ULANG tiap ganti simbol/TF.
                Dijamin data selalu cocok dengan chip yang dipilih (tanpa
                ini, instance lama kadang nempel di data simbol sebelumnya). */}
            <LuxChartClient key={`${symbol}-${tf}`} symbol={symbol} interval={tf} />
          </div>
        </div>
      </div>

      {/* ---------- Info mode ---------- */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:justify-between text-[11px] text-white/40">
        <p>
          Data feed: <span className="text-white/70 font-medium">Luxtradee</span> · {activeSymbol} · zona waktu Asia/Jakarta.
          Candle live diperbarui tiap 10 detik.
        </p>
        <p>
          Di HP halaman otomatis <span className="text-blue-300 font-semibold">terkunci</span> saat tab chart aktif —
          geser/zoom chart aman, halaman tidak ikut bergeser. Matikan lewat tombol <span className="text-blue-300 font-semibold">Kunci Geser</span> kalau mau scroll,
          atau pakai <span className="text-blue-300 font-semibold">Mode Fokus</span> untuk chart penuh satu layar. Berfungsi juga di iPhone.
        </p>
      </div>
    </div>
  )
}
