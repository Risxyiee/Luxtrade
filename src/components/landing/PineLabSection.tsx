'use client'

import React from 'react'
import Link from 'next/link'
import { motion } from 'framer-motion'
import { BellRing, Code2, Server, Smartphone, ArrowRight, CheckCircle2, FlaskConical } from 'lucide-react'

interface PineLabSectionProps {
  language?: 'id' | 'en'
}

/**
 * Seksi Pine Lab di landing page — 8 Des 2026.
 * Sebelumnya fitur ini HANYA ada di halaman /pine-lab, jadi visitor
 * yang scroll landing page tidak pernah tahu. Seksi ini menampilkan:
 * cara kerja (tempel kode Pine -> server jalanin -> notif ke HP),
 * contoh nama strategi yang jalan (HANYA NAMA — kode script privat
 * dan TIDAK PERNAH ditampilkan di mana pun), dan tier
 * (Free 1 script + 5 sinyal/minggu, PRO tanpa batas).
 * Semua klaim = fakta implementasi yang sudah live, bukan ilustrasi.
 */
export default function PineLabSection({ language = 'id' }: PineLabSectionProps) {
  const isEn = language === 'en'
  return (
    <section id="pine-lab" className="relative py-16 md:py-20 bg-[#050507]">
      <div className="max-w-6xl mx-auto px-4">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-80px' }}
          transition={{ duration: 0.5 }}
          className="text-center max-w-2xl mx-auto"
        >
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-500/10 border border-blue-500/20 text-blue-300 text-xs font-medium mb-4">
            <BellRing className="h-3.5 w-3.5" />
            Pine Lab
          </div>
          <h2 className="text-2xl md:text-3xl font-bold text-white">
            {isEn
              ? 'Your strategy fires, your phone tells you'
              : 'Strategimu kasih sinyal, HP-mu yang kasih tahu'}
          </h2>
          <p className="text-gray-400 text-sm md:text-base mt-3">
            {isEn
              ? 'Paste your Pine Script code — our server runs it on every new H1 candle. When your strategy gives an entry signal, the notification lands on your phone. No need to keep TradingView open.'
              : 'Tempel kode Pine Script-mu — server kami yang jalanin tiap ada candle H1 baru. Kalau strategimu kasih sinyal entry, notif langsung masuk ke HP. Nggak perlu buka TradingView terus.'}
          </p>
        </motion.div>

        {/* Cara kerja — 3 langkah */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-10">
          {[
            {
              icon: Code2,
              title: isEn ? '1. Paste your Pine code' : '1. Tempel kode Pine',
              desc: isEn
                ? 'Paste your Pine Script v5 code and pick a symbol. A starter EMA template is ready if you want to try first.'
                : 'Tempel kode Pine Script v5 kamu, pilih simbol. Template contoh EMA sudah disiapkan kalau mau coba dulu.',
            },
            {
              icon: Server,
              title: isEn ? '2. Server runs it for you' : '2. Server yang jalanin',
              desc: isEn
                ? 'Active scripts are checked every 5 minutes on closed H1 bars only — no repaint, no laptop needed.'
                : 'Script aktif dicek tiap 5 menit pada bar H1 yang sudah tertutup — tanpa repaint, tanpa perlu laptop menyala.',
            },
            {
              icon: Smartphone,
              title: isEn ? '3. Signal lands on your phone' : '3. Sinyal masuk ke HP',
              desc: isEn
                ? 'A new signal becomes a push notification instantly. Open your phone and see the entry.'
                : 'Sinyal baru langsung jadi push notification. Buka HP, lihat entry-nya.',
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

        {/* Contoh nama strategi + tier */}
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: '-80px' }}
          transition={{ duration: 0.5, delay: 0.1 }}
          className="mt-6 rounded-2xl border border-white/[0.06] bg-white/[0.02] p-5 md:p-6 flex flex-col md:flex-row gap-6 md:items-center"
        >
          <div className="flex-1">
            <p className="text-xs uppercase tracking-wider text-gray-500">
              {isEn ? 'Example strategy running on Pine Lab' : 'Contoh strategi yang jalan di Pine Lab'}
            </p>
            <div className="flex items-center gap-2 mt-1 flex-wrap">
              <p className="text-white font-semibold">
                Sprint v11 — Propaniumm BOOST $2.500
              </p>
              <span className="rounded bg-white/10 px-1.5 py-px text-[9px] font-bold tracking-wider text-white/50">
                PRIVAT
              </span>
            </div>
            <p className="text-gray-400 text-sm mt-1">
              XAUUSD H1 · SL $30 / TP $40 · BE · 1-LOSS
            </p>
            <p className="text-gray-500 text-xs mt-3 flex items-center gap-1.5">
              <FlaskConical className="h-3.5 w-3.5 text-blue-400 shrink-0" />
              {isEn
                ? 'Signal notifications verified live — only the name is shown, the code stays private.'
                : 'Notifikasi sinyal sudah terverifikasi live — yang ditampilkan hanya nama, kodenya tetap privat.'}
            </p>
          </div>
          <div className="md:w-64 shrink-0 space-y-2">
            {[
              isEn ? 'Free — 1 active script, 5 signals / week' : 'Free — 1 script aktif, 5 sinyal / minggu',
              isEn ? 'PRO — unlimited scripts & signals' : 'PRO — script & sinyal tanpa batas',
            ].map((t) => (
              <p key={t} className="flex items-center gap-2 text-sm text-gray-300">
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />{t}
              </p>
            ))}
            <Link
              href="/pine-lab"
              className="mt-4 inline-flex items-center gap-2 w-full justify-center px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold transition-colors"
            >
              {isEn ? 'Open Pine Lab' : 'Buka Pine Lab'}
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </motion.div>
      </div>
    </section>
  )
}
