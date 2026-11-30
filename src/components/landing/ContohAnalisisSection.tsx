'use client'

import React from 'react'
import Link from 'next/link'
import { motion } from 'framer-motion'
import { SearchCheck, TrendingUp, TrendingDown, Minus, ArrowRight, ShieldCheck } from 'lucide-react'

interface ContohAnalisisSectionProps {
  language?: 'id' | 'en'
}

/**
 * Seksi 3 contoh analisis nyata — Business plan founder (30 Nov 2026).
 * Janji 1 baris + 3 trade XAUUSD ASLI dari data Dukascopy H1
 * (17.738 bar, 22 Nov 2023 → 20 Nov 2026) + CTA trial PRO 7 hari gratis.
 *
 * ANGKA = data asli, terverifikasi baris per baris dari xauusd_h1.csv:
 * - Trade 1 MENANG +$40: BUY entry 2024-03-04 14:00 UTC close $2.100,705;
 *   TP $2.140,705 kena di candle 2024-03-05 13:00 UTC (high $2.141,748).
 * - Trade 2 KALAH -$30: SELL entry 2025-01-23 13:00 UTC close $2.741,468;
 *   SL $2.771,468 kena di candle 2025-01-24 02:00 UTC (high $2.775,195).
 * - Trade 3 BREAKEVEN +$1,89: SELL entry 2026-01-14 14:00 UTC close
 *   $4.617,035; exit close bar ke-24 2026-01-15 15:00 UTC $4.615,145.
 * Aturan seleksi: 2 candle searah ≥$1,50 → entry close; SL $30 / TP $40;
 * exit maks 24 bar. Harga tampil dibulatkan 2 desimal; P&L eksak.
 * Timestamp CSV = UTC; WIB = UTC + 7 jam (terverifikasi dengan date -d).
 */
export default function ContohAnalisisSection({ language = 'id' }: ContohAnalisisSectionProps) {
  const isEn = language === 'en'

  const examples = [
    {
      result: isEn ? 'WIN' : 'MENANG',
      resultColor: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/25',
      pnl: '+$40,00',
      pnlColor: 'text-emerald-400',
      icon: TrendingUp,
      direction: 'BUY',
      entryDate: isEn ? 'Mon, 4 Mar 2024, 21:00 WIB' : 'Senin, 4 Mar 2024, 21:00 WIB',
      entryPrice: '$2.100,71',
      exitDate: isEn ? 'Tue, 5 Mar 2024, 20:00 WIB' : 'Selasa, 5 Mar 2024, 20:00 WIB',
      exitPrice: '$2.140,71 (TP)',
      duration: isEn ? '22 bars' : '22 bar',
      insight: isEn
        ? 'Buy after 2 strong up candles (+$9.00 then +$9.14). Price dipped to ~$2.110 but never neared the $30 stop — then ran to the $40 target. Momentum continuation worked.'
        : 'Buy setelah 2 candle naik kuat (+$9,00 lalu +$9,14). Harga sempat turun tipis ke ~$2.110 tapi tidak pernah mendekati SL $30 — lalu naik lagi dan kena TP $40. Momentum berlanjut.',
    },
    {
      result: isEn ? 'LOSS' : 'KALAH',
      resultColor: 'text-rose-400 bg-rose-500/10 border-rose-500/25',
      pnl: '−$30,00',
      pnlColor: 'text-rose-400',
      icon: TrendingDown,
      direction: 'SELL',
      entryDate: isEn ? 'Thu, 23 Jan 2025, 20:00 WIB' : 'Kamis, 23 Jan 2025, 20:00 WIB',
      entryPrice: '$2.741,47',
      exitDate: isEn ? 'Fri, 24 Jan 2025, 09:00 WIB' : 'Jumat, 24 Jan 2025, 09:00 WIB',
      exitPrice: '$2.771,47 (SL)',
      duration: isEn ? '12 bars' : '12 bar',
      insight: isEn
        ? 'Sell after 2 down candles (−$7.02 then −$3.18) — but that was just a small pullback. Price reversed straight up and hit the $30 stop in 12 bars. Selling against the uptrend.'
        : 'Sell setelah 2 candle turun (−$7,02 lalu −$3,18) — tapi itu cuma pullback kecil. Harga langsung berbalik naik dan kena SL $30 dalam 12 bar. Sell melawan tren naik.',
    },
    {
      result: isEn ? 'BREAKEVEN' : 'BREAKEVEN',
      resultColor: 'text-amber-400 bg-amber-500/10 border-amber-500/25',
      pnl: '+$1,89',
      pnlColor: 'text-amber-400',
      icon: Minus,
      direction: 'SELL',
      entryDate: isEn ? 'Wed, 14 Jan 2026, 21:00 WIB' : 'Rabu, 14 Jan 2026, 21:00 WIB',
      entryPrice: '$4.617,04',
      exitDate: isEn ? 'Thu, 15 Jan 2026, 22:00 WIB' : 'Kamis, 15 Jan 2026, 22:00 WIB',
      exitPrice: '$4.615,15 (24 bar)',
      duration: isEn ? '24 bars (time limit)' : '24 bar (batas waktu)',
      insight: isEn
        ? 'Sell after 2 down candles (−$2.99 then −$18.50), then price chopped sideways for 24 hours in a ~$4.580–$4.642 range — nearly hit TP and nearly hit SL, neither triggered. No clear trend: the insight is to stay out.'
        : 'Sell setelah 2 candle turun (−$2,99 lalu −$18,50), lalu harga sideways liar 24 jam di range ~$4.580–$4.642 — nyaris kena TP dan nyaris kena SL, tidak ada yang kena. Tidak ada tren jelas: insight-nya jangan entry.',
    },
  ]

  return (
    <section id="contoh-analisis" className="relative py-16 md:py-20 bg-[#050507]">
      <div className="max-w-6xl mx-auto px-4">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-80px' }}
          transition={{ duration: 0.5 }}
          className="text-center max-w-2xl mx-auto"
        >
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-500/10 border border-blue-500/20 text-blue-300 text-xs font-medium mb-4">
            <SearchCheck className="h-3.5 w-3.5" aria-hidden="true" />
            {isEn ? 'Real Analysis Examples' : 'Contoh Analisis Nyata'}
          </div>
          <h2 className="text-2xl md:text-3xl font-bold text-white">
            {isEn
              ? 'Upload your trade screenshot — in 5 minutes you know exactly why you lost this week.'
              : 'Upload screenshot trademu, dalam 5 menit kamu tahu persis kenapa kamu loss minggu ini.'}
          </h2>
          <p className="text-gray-400 text-sm md:text-base mt-3">
            {isEn
              ? 'These are 3 real XAUUSD trades from Dukascopy H1 data (2023–2026) — the kind of analysis the AI gives you for every trade. Real numbers, not illustrations. 1 oz, $30 stop, $40 target.'
              : 'Ini 3 trade XAUUSD asli dari data Dukascopy H1 (2023–2026) — contoh analisis yang AI kasih buat tiap trade kamu. Angka beneran, bukan ilustrasi. 1 oz, SL $30, TP $40.'}
          </p>
        </motion.div>

        {/* 3 contoh trade */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-10">
          {examples.map((ex, i) => (
            <motion.div
              key={i}
              initial={{ opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: '-60px' }}
              transition={{ duration: 0.5, delay: i * 0.1 }}
              className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 flex flex-col"
            >
              <div className="flex items-center justify-between mb-4">
                <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-bold ${ex.resultColor}`}>
                  <ex.icon className="h-3.5 w-3.5" aria-hidden="true" />
                  {ex.result}
                </span>
                <span className={`text-xl font-bold font-mono tabular-nums ${ex.pnlColor}`}>{ex.pnl}</span>
              </div>
              <div className="space-y-2 text-sm flex-grow">
                <div className="flex justify-between gap-2">
                  <span className="text-gray-500">{isEn ? 'Direction' : 'Arah'}</span>
                  <span className="text-white font-semibold font-mono">{ex.direction}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-gray-500">Entry</span>
                  <span className="text-white text-right">{ex.entryDate}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-gray-500">{isEn ? 'Entry price' : 'Harga entry'}</span>
                  <span className="text-white font-mono tabular-nums">{ex.entryPrice}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-gray-500">Exit</span>
                  <span className="text-white text-right">{ex.exitDate}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-gray-500">{isEn ? 'Exit price' : 'Harga exit'}</span>
                  <span className="text-white font-mono tabular-nums">{ex.exitPrice}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-gray-500">{isEn ? 'Duration' : 'Durasi'}</span>
                  <span className="text-white">{ex.duration}</span>
                </div>
              </div>
              <p className="text-gray-400 text-sm mt-4 pt-4 border-t border-white/10 leading-relaxed">
                <span className="text-blue-300 font-medium">{isEn ? 'What the AI flags: ' : 'Yang AI tandai: '}</span>
                {ex.insight}
              </p>
            </motion.div>
          ))}
        </div>

        {/* CTA trial */}
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-60px' }}
          transition={{ duration: 0.5, delay: 0.15 }}
          className="text-center mt-10"
        >
          <Link prefetch={false} href="/auth/signup">
            <span className="inline-flex items-center gap-2 px-6 py-3 bg-gradient-to-r from-blue-500 to-blue-400 rounded-xl hover:opacity-90 transition-opacity text-sm font-medium text-white cursor-pointer">
              {isEn ? 'Try PRO free for 7 days' : 'Coba PRO gratis 7 hari'}
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </span>
          </Link>
          <p className="mt-3 text-xs text-gray-500 flex items-center justify-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            {isEn
              ? 'No card required. 7-day trial, once per account. Upload your own screenshot and see your own analysis.'
              : 'Tanpa kartu. Trial 7 hari, sekali per akun. Upload screenshot kamu sendiri dan lihat analisis kamu sendiri.'}
          </p>
        </motion.div>
      </div>
    </section>
  )
}
