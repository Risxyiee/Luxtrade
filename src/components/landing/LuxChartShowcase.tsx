'use client'

/**
 * ============================================================
 * LuxChartShowcase — chart custom Luxtradee di landing page
 * ============================================================
 * GANTI TradingViewShowcase (2 Des 2026): widget resmi TradingView
 * dicopot dari landing — chart demo kini pakai LuxChart, chart
 * bikinan Luxtradee sendiri (lightweight-charts) yang sama dengan
 * chart dashboard. Prasyaratnya sudah lolos: chart dashboard
 * terverifikasi browser (72 alat gambar + warna biru 1 Des; drag
 * tekan-tarik-lepas ala TradingView lulus semua uji 2 Des 14:29).
 *
 * Data: /api/candles (rantai TwelveData → Dukascopy, tanpa login).
 * Mode BERSIH (2 Des 2026, permintaan user: "jangan digarisin, biarin
 * aja candle bersih"): chart demo tanpa indikator, tanpa volume,
 * tanpa alat gambar, dan tanpa memuat garis dari localStorage —
 * candle bersih saja. Dashboard TIDAK berubah (indikator + 72 alat
 * gambar tetap ada di sana).
 * ============================================================
 */

import dynamic from 'next/dynamic'
import { TrendingUp, Database, Eye, BarChart3 } from 'lucide-react'

const LuxChartClient = dynamic(() => import('@/components/chart/LuxChart'), {
  ssr: false, // canvas + ResizeObserver + localStorage — wajib client-only
  loading: () => (
    <div className="flex items-center justify-center h-full rounded-2xl border border-white/5 bg-white/[0.02]">
      <div className="flex flex-col items-center gap-2">
        <div className="w-6 h-6 border-2 border-blue-400 border-t-transparent rounded-full animate-spin" />
        <span className="text-white/40 text-xs">Memuat chart Luxtradee…</span>
      </div>
    </div>
  ),
})

interface LuxChartShowcaseProps {
  language?: 'id' | 'en'
}

export default function LuxChartShowcase({ language = 'id' }: LuxChartShowcaseProps) {
  const t = {
    badge: 'LUXCHART — CHART CUSTOM LUXTRADEE',
    title:
      language === 'id'
        ? 'Chart Custom Luxtradee — Candle Bersih, Harga Live'
        : "Luxtradee's Own Chart — Clean Candles, Live Prices",
    desc:
      language === 'id'
        ? 'XAU/USD 15m live — chart bikinan Luxtradee sendiri, bukan widget pihak ketiga. Tampilan bersih tanpa indikator — harga yang bicara. Lihat harganya langsung di bawah — tanpa daftar.'
        : 'Live XAU/USD 15m — Luxtradee’s own chart, not a third-party widget. A clean view with no indicators — the price speaks for itself. See it right below — no sign up needed.',
    bullets: [
      {
        icon: Eye,
        title: language === 'id' ? 'Candle bersih, tanpa garis' : 'Clean candles, no clutter',
        desc:
          language === 'id'
            ? 'Tanpa indikator, tanpa garis — harga XAU/USD apa adanya. Fokus ke pergerakan harga, bukan ke garis-garis.'
            : 'No indicators, no lines — just XAU/USD price action. Focus on the price move, not the clutter.',
      },
      {
        icon: Database,
        title: language === 'id' ? 'Data real-time, tanpa login' : 'Real-time data, no login',
        desc:
          language === 'id'
            ? 'Harga XAU/USD live dari sumber gratis (TwelveData & Dukascopy). Chart demo di bawah bisa dicoba tanpa daftar.'
            : 'Live XAU/USD prices from free sources (TwelveData & Dukascopy). The demo chart below works without signing up.',
      },
      {
        icon: BarChart3,
        title: language === 'id' ? 'Sama seperti di dashboard' : 'Same as the dashboard',
        desc:
          language === 'id'
            ? 'Chart yang sama dengan yang dipakai member di dashboard — data dan tampilannya identik, lengkap dengan 72 alat gambar dan indikator.'
            : 'The same chart members use in the dashboard — identical data and look, complete with 72 drawing tools and indicators.',
      },
    ],
    /* FIX kejujuran: dulu "Coba Chart Gratis" tapi tombolnya ke /auth/signup —
       menyesatkan. Chart demo di atas MEMANG sudah gratis & tanpa daftar;
       tombol ini kini jujur berlabel daftar. */
    cta: language === 'id' ? 'Daftar Gratis' : 'Sign Up Free',
    demoLabel:
      language === 'id'
        ? 'Demo live — XAU/USD 15m, chart custom Luxtradee'
        : "Live demo — XAU/USD 15m, Luxtradee's own chart",
  }

  return (
    <section className="relative py-16 md:py-24 px-4 overflow-hidden" aria-labelledby="luxchart-showcase-title">
      {/* latar aksen halus */}
      <div className="absolute inset-0 pointer-events-none" aria-hidden="true">
        <div className="absolute top-1/4 left-1/2 -translate-x-1/2 w-[720px] h-[720px] rounded-full bg-blue-500/[0.05] blur-3xl" />
      </div>

      <div className="relative max-w-6xl mx-auto">
        {/* ---------- Header ---------- */}
        <div className="text-center max-w-3xl mx-auto">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-400/30 bg-blue-500/10 px-3 py-1 text-[11px] font-bold tracking-wider text-blue-300">
            <TrendingUp className="w-3.5 h-3.5" />
            {t.badge}
          </span>
          <h2 id="luxchart-showcase-title" className="mt-4 text-3xl md:text-4xl font-extrabold leading-tight">
            {t.title}
          </h2>
          <p className="mt-4 text-white/60 text-sm md:text-base leading-relaxed">{t.desc}</p>
        </div>

        {/* ---------- Chart demo live ---------- */}
        <div className="mt-8 md:mt-10 rounded-2xl border border-white/10 bg-[#0b0b12] overflow-hidden shadow-2xl shadow-blue-500/5">
          <div className="h-[420px] md:h-[520px]">
            <LuxChartClient symbol="XAUUSD" interval="15m" clean />
          </div>
          <div className="border-t border-white/5 px-4 py-2.5 text-[11px] text-white/40 flex items-center gap-2">
            <span className="w-1.5 h-1.5 rounded-full bg-blue-400 animate-pulse" />
            {t.demoLabel}
          </div>
        </div>

        {/* ---------- Bullets ---------- */}
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {t.bullets.map((b) => (
            <div
              key={b.title}
              className="rounded-2xl border border-white/10 bg-white/[0.03] p-4 hover:border-blue-400/30 transition-colors"
            >
              <b.icon className="w-5 h-5 text-blue-400" />
              <h3 className="mt-3 font-bold text-sm">{b.title}</h3>
              <p className="mt-1.5 text-white/50 text-xs leading-relaxed">{b.desc}</p>
            </div>
          ))}
        </div>

        {/* ---------- CTA ---------- */}
        <div className="mt-8 text-center">
          <a
            href="/auth/signup"
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-500 px-6 py-3 text-sm font-bold text-white transition-colors min-h-[48px]"
          >
            <TrendingUp className="w-4 h-4" />
            {t.cta}
          </a>
          <p className="mt-3 text-[11px] text-white/40">
            {language === 'id'
              ? 'Chart demo di atas bisa dilihat langsung — tanpa daftar. Daftar untuk mencatat trade & mengaktifkan fitur jurnal.'
              : 'The demo chart above is ready to view — no sign up needed. Sign up to log trades & unlock journal features.'}
          </p>
        </div>
      </div>
    </section>
  )
}
