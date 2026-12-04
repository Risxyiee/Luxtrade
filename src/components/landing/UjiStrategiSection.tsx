'use client'

import React from 'react'
import Link from 'next/link'
import { motion } from 'framer-motion'
import { FlaskConical, FileText, Brain, BarChart3, ArrowRight, CheckCircle2 } from 'lucide-react'

interface UjiStrategiSectionProps {
  language?: 'id' | 'en'
}

/**
 * Seksi Uji Strategi (backtest lab) di landing page — 30 Nov 2026.
 * Sebelumnya fitur ini HANYA ada di navbar/sidebar, jadi visitor yang
 * scroll landing page tidak pernah tahu. Seksi ini menampilkan:
 * cara kerja (kirim rules -> AI cek -> hasil dalam beberapa menit),
 * bukti nyata (backtest v11 XAUUSD H1, 17.738 bar, 2023-2026),
 * dan tier (Lite gratis 1x, PRO 2x/bulan, tes tambahan Rp75rb).
 * Angka bukti = hasil engine Python asli, bukan ilustrasi.
 */
export default function UjiStrategiSection({ language = 'id' }: UjiStrategiSectionProps) {
  const isEn = language === 'en'
  return (
    <section id="uji-strategi" className="relative py-16 md:py-20 bg-[#050507]">
      <div className="max-w-6xl mx-auto px-4">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-80px' }}
          transition={{ duration: 0.5 }}
          className="text-center max-w-2xl mx-auto"
        >
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-500/10 border border-blue-500/20 text-blue-300 text-xs font-medium mb-4">
            <FlaskConical className="h-3.5 w-3.5" />
            {isEn ? 'Strategy Lab' : 'Lab Uji Strategi'}
          </div>
          <h2 className="text-2xl md:text-3xl font-bold text-white">
            {isEn
              ? 'Test your trading rules before risking real money'
              : 'Uji aturan tradingmu sebelum pakai uang beneran'}
          </h2>
          <p className="text-gray-400 text-sm md:text-base mt-3">
            {isEn
              ? 'Send your strategy rules — we backtest them on real historical data and send you the win rate, profit factor and net result, plus an honest verdict.'
              : 'Kirim rules strategimu — kami backtest pakai data historis asli, lalu kirim win rate, profit factor, dan hasil bersihnya, plus verdict jujur.'}
          </p>
        </motion.div>

        {/* Cara kerja — 3 langkah */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-10">
          {[
            {
              icon: FileText,
              title: isEn ? '1. Send your rules' : '1. Kirim rules',
              desc: isEn
                ? 'Write your entry, stop loss, take profit and filters in plain words — no code needed.'
                : 'Tulis entry, stop loss, take profit, dan filter pakai bahasa biasa — tanpa coding.',
            },
            {
              icon: Brain,
              title: isEn ? '2. AI checks completeness' : '2. AI cek kelengkapan',
              desc: isEn
                ? 'Our AI checks whether your rules are complete and testable, then queues the backtest.'
                : 'AI kami cek apakah rules-mu lengkap dan bisa diuji, lalu masuk antrean backtest.',
            },
            {
              icon: BarChart3,
              title: isEn ? '3. Results in minutes' : '3. Hasil dalam beberapa menit',
              desc: isEn
                ? 'You get win rate, profit factor, net P/L, max drawdown and a verdict: worth trading or not.'
                : 'Kamu dapat win rate, profit factor, net P/L, max drawdown, dan verdict: layak dipakai atau tidak.',
            },
          ].map((s) => (
            <motion.div
              key={s.title}
              initial={{ opacity: 0, y: 16 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: '-80px' }}
              transition={{ duration: 0.5 }}
              className="rounded-2xl border border-white/[0.06] bg-white/[0.02] p-5"
            >
              <s.icon className="h-6 w-6 text-blue-400" />
              <h3 className="text-white font-semibold mt-3">{s.title}</h3>
              <p className="text-gray-400 text-sm mt-1.5 leading-relaxed">{s.desc}</p>
            </motion.div>
          ))}
        </div>

        {/* Bukti nyata + tier */}
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-80px' }}
          transition={{ duration: 0.5, delay: 0.1 }}
          className="mt-6 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-5 md:p-6 flex flex-col md:flex-row gap-6 md:items-center"
        >
          <div className="flex-1">
            <p className="text-xs uppercase tracking-wider text-gray-500">
              {isEn ? 'Real backtest result — our own strategy' : 'Contoh hasil backtest asli — strategi kami sendiri'}
            </p>
            <p className="text-white font-semibold mt-1">
              XAUUSD H1 · 17.738 bar · Nov 2023 – Nov 2026
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4">
              {[
                { label: isEn ? 'Trades' : 'Trade', value: '313' },
                { label: 'Win Rate', value: '64,5%' },
                { label: 'Profit Factor', value: '1,61' },
                { label: 'Net', value: '+$1.114' },
              ].map((m) => (
                <div key={m.label} className="rounded-xl bg-white/[0.03] border border-white/[0.06] px-3 py-2.5">
                  <p className="text-gray-500 text-[11px]">{m.label}</p>
                  <p className="text-white font-bold text-lg leading-tight">{m.value}</p>
                </div>
              ))}
            </div>
          </div>
          <div className="md:w-64 shrink-0 space-y-2">
            {[
              isEn ? 'Lite — free, 1 test' : 'Lite — gratis, 1x tes',
              isEn ? 'PRO — 2 tests / month' : 'PRO — 2x tes / bulan',
              isEn ? 'Extra test — Rp75.000' : 'Tes tambahan — Rp75.000',
            ].map((t) => (
              <p key={t} className="flex items-center gap-2 text-sm text-gray-300">
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />{t}
              </p>
            ))}
            <Link
              href="/uji-strategi"
              className="mt-4 inline-flex items-center gap-2 w-full justify-center px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold transition-colors"
            >
              {isEn ? 'Test my strategy' : 'Uji strategiku'}
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </motion.div>
      </div>
    </section>
  )
}
