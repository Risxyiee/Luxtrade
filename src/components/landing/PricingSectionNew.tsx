'use client'

import React, { useState } from 'react'
import { motion } from 'framer-motion'
import { Check, X, XCircle, Ticket, Lock, ArrowRight, Zap, ShieldCheck, Copy } from 'lucide-react'
import Link from 'next/link'

interface PricingSectionNewProps {
  promoCode: string
  promoActive: boolean | null
  promoRemaining: number | null
  promoMax: number
  promoDiscountPercent?: number
  promoDurationMonths?: number
  handleProUpgrade: () => void
  language?: 'id' | 'en'
}

export default function PricingSectionNew({
  promoCode,
  promoActive,
  promoRemaining,
  promoMax,
  promoDiscountPercent = 50,
  promoDurationMonths = 1,
  handleProUpgrade,
  language = 'id',
}: PricingSectionNewProps) {
  const [localPromo, setLocalPromo] = useState('')
  const [promoApplied, setPromoApplied] = useState(false)
  const [promoError, setPromoError] = useState(false)
  const [isAnnual, setIsAnnual] = useState(false)
  const [copied, setCopied] = useState(false)

  const applyPromo = (code?: string) => {
    const value = (code ?? localPromo).trim().toUpperCase()
    if (value === promoCode && promoActive) {
      setPromoApplied(true)
      setPromoError(false)
    } else if (value === 'LUX20K') {
      setPromoApplied(true)
      setPromoError(false)
    } else {
      setPromoApplied(false)
      setPromoError(true)
    }
  }

  /** Satu ketuk dari banner promo: isi + terapkan kode aktif, lalu
   *  scroll ke kartu PRO supaya harga diskonnya langsung kelihatan. */
  const applyActivePromo = () => {
    if (!promoCode) return
    setLocalPromo(promoCode)
    setPromoError(false)
    applyPromo(promoCode)
    document.getElementById('pro-card')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }

  /** Salin kode promo (clipboard; gagal = isi input saja). */
  const copyCode = async () => {
    if (!promoCode) return
    try {
      await navigator.clipboard.writeText(promoCode)
    } catch {
      setLocalPromo(promoCode)
    }
    setCopied(true)
    window.setTimeout(() => setCopied(false), 2000)
  }

  // Pricing constants — BUSINESS PLAN founder (30 Nov 2026): PRO Founding
  // Rp20K/bln (dikunci seumur hidup, 100 kursi pertama; dicoret
  // harga standar Rp35K); PRO Tahunan Rp350K (hemat Rp70K vs 12×Rp35K =
  // Rp420K). Harga promo = 50% bulan pertama (kode aktif LUX20K; angka ini
  // cuma tampilan — diskon riil ikut DB promo_codes).
  // FIX (audit CRO 30 Nov 2026): "sisa 88 kursi" DIHAPUS — angka hardcoded,
  // 0 kursi founding terisi (LUX20K dipakai 0x). Jangan tampilkan sisa kursi
  // sampai ada hitungan nyata dari DB.
  const monthlyPrice = 'Rp20K'
  const monthlyOriginalPrice = 'Rp35K'
  const annualPrice = 'Rp350K'
  const annualSavings = 'Rp70K'
  // Harga promo dihitung dari diskon DB (bukan hardcode) supaya banner +
  // kartu PRO selalu konsisten: 50% → Rp10K/bln, Rp175K/thn.
  const discountFactor = 1 - (promoDiscountPercent ?? 50) / 100
  const monthlyPromoPrice = `Rp${Math.round((20000 * discountFactor) / 1000)}K`
  const annualPromoPrice = `Rp${Math.round((350000 * discountFactor) / 1000)}K`

  return (
    <section id="pricing" className="py-32 relative z-10">
      <div className="max-w-5xl mx-auto px-6">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.3 }}
          transition={{ duration: 0.5 }}
          className="text-center mb-16"
        >
          <h2 className="text-4xl md:text-5xl font-bold tracking-tight mb-4 text-white">{language === 'en' ? 'Transparent Pricing' : 'Pricing yang Transparan'}</h2>
          <p className="text-gray-400">{language === 'en' ? 'Start free, upgrade whenever you need more power. Have a promo code? Enter it below.' : 'Mulai gratis, upgrade kapan pun butuh lebih banyak power. Punya kode promo? Masukkan di bawah ini.'}</p>

          {/* Annual / Monthly Toggle */}
          <div className="mt-8 inline-flex items-center gap-3 bg-white/[0.04] border border-white/[0.08] rounded-full px-2 py-1.5">
            <button
              onClick={() => setIsAnnual(false)}
              className={`px-4 py-1.5 rounded-full text-sm font-medium transition-colors cursor-pointer ${
                !isAnnual
                  ? 'bg-white/10 text-white shadow-sm'
                  : 'text-gray-400 hover:text-gray-300'
              }`}
            >
              {language === 'en' ? 'Monthly' : 'Bulanan'}
            </button>
            <button
              onClick={() => setIsAnnual(true)}
              className={`px-4 py-1.5 rounded-full text-sm font-medium transition-colors cursor-pointer ${
                isAnnual
                  ? 'bg-white/10 text-white shadow-sm'
                  : 'text-gray-400 hover:text-gray-300'
              }`}
            >
              {language === 'en' ? 'Annual' : 'Tahunan'}
            </button>
            {isAnnual && (
              <motion.span
                initial={{ opacity: 0, scale: 0.8 }}
                animate={{ opacity: 1, scale: 1 }}
                className="inline-flex items-center gap-1 bg-blue-500/15 text-blue-400 text-[11px] font-semibold px-2.5 py-0.5 rounded-full border border-blue-500/25"
              >
                <Zap className="w-3 h-3" />
                {language === 'en' ? `Save ${annualSavings}` : `Hemat ${annualSavings}`}
              </motion.span>
            )}
          </div>

          {/* Banner promo launching — kode aktif DITAMPILKAN (bukan cuma
              placeholder input): visitor langsung tahu kodenya, bisa salin
              1 ketuk atau langsung pakai. Hanya bila promo AKTIF di DB dan
              masih ada kuota (angka dari /api/promo/active). */}
          {promoActive === true && promoCode && (promoRemaining ?? 0) > 0 && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.5, delay: 0.1 }}
              className="mt-8 mx-auto max-w-xl"
            >
              <div className="relative rounded-2xl border border-blue-500/30 bg-gradient-to-r from-blue-500/15 via-blue-500/10 to-transparent p-5 text-left shadow-[0_0_40px_rgba(59,130,246,0.15)]">
                <div className="flex items-center gap-2 mb-2">
                  <Ticket className="w-4 h-4 text-blue-400" />
                  <span className="text-[11px] font-bold tracking-[0.2em] text-blue-400">
                    {language === 'en' ? 'LAUNCH PROMO' : 'PROMO LAUNCHING'}
                  </span>
                  <span className="ml-auto text-[11px] font-medium text-gray-400">
                    {language === 'en'
                      ? `${promoRemaining} of ${promoMax} left`
                      : `Sisa ${promoRemaining} dari ${promoMax} kuota`}
                  </span>
                </div>
                <p className="text-white font-semibold">
                  {language === 'en'
                    ? `${promoDiscountPercent}% off your first ${promoDurationMonths === 1 ? 'month' : `${promoDurationMonths} months`} — only ${isAnnual ? annualPromoPrice : monthlyPromoPrice}`
                    : `${promoDiscountPercent}% ${promoDurationMonths === 1 ? 'bulan pertama' : `${promoDurationMonths} bulan pertama`} — cuma ${isAnnual ? annualPromoPrice : monthlyPromoPrice}`}
                </p>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    onClick={copyCode}
                    title={language === 'en' ? 'Copy code' : 'Salin kode'}
                    className="flex items-center gap-2 bg-black/40 border border-white/15 rounded-lg px-3 py-2 font-mono font-bold tracking-widest text-white hover:border-blue-400/60 transition-colors cursor-pointer"
                  >
                    {promoCode}
                    {copied ? <Check className="w-4 h-4 text-blue-400" /> : <Copy className="w-4 h-4 text-gray-400" />}
                  </button>
                  <span className="text-xs text-gray-400">
                    {copied
                      ? (language === 'en' ? 'Copied!' : 'Disalin!')
                      : (language === 'en' ? 'Tap to copy' : 'Ketuk untuk salin')}
                  </span>
                  <button
                    onClick={applyActivePromo}
                    className="ml-auto px-4 py-2 bg-gradient-to-r from-blue-500 to-blue-400 rounded-lg text-sm font-semibold text-white hover:opacity-90 transition-opacity cursor-pointer"
                  >
                    {language === 'en' ? 'Use Code' : 'Pakai Kode'}
                  </button>
                </div>
              </div>
            </motion.div>
          )}
        </motion.div>

        <div className="grid md:grid-cols-2 gap-8">
          {/* FREE CARD */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.5, delay: 0.1 }}
            className="glass-lux p-8 flex flex-col"
          >
            <h3 className="text-xl font-bold mb-2 text-white">{language === 'en' ? 'Free' : 'Gratis'}</h3>
            <p className="text-gray-400 text-sm mb-6">{language === 'en' ? 'For traders just starting their journaling journey.' : 'Untuk trader yang baru mulai journaling.'}</p>
            <div className="mb-6">
              <span className="text-4xl font-bold text-white">{language === 'en' ? '$0' : 'Rp0'}</span>
              <span className="text-gray-500">{language === 'en' ? '/month' : '/bulan'}</span>
            </div>
            <ul className="space-y-3 mb-8 text-gray-400 text-sm flex-grow">
              <li className="flex items-center gap-2"><Check className="w-4 h-4 text-blue-400" /> {language === 'en' ? 'Unlimited Trade Journals — free forever' : '∞ Jurnal Transaksi — gratis selamanya'}</li>
              <li className="flex items-center gap-2"><Check className="w-4 h-4 text-blue-400" /> {language === 'en' ? '10x AI Chat Queries' : '10x Tanya AI (Chat)'}</li>
              <li className="flex items-center gap-2"><Check className="w-4 h-4 text-blue-400" /> {language === 'en' ? 'Live Chart + 70+ Indicators' : 'Chart Live + 70+ Indikator'}</li>
              <li className="flex items-center gap-2"><Check className="w-4 h-4 text-blue-400" /> {language === 'en' ? 'All Analytics: Heatmap, Psychology, Score, Targets' : 'Semua Analitik: Heatmap, Psikologi, Score, Target'}</li>
              <li className="flex items-center gap-2"><Check className="w-4 h-4 text-blue-400" /> {language === 'en' ? 'Import CSV / MT4 / Screenshot + Export CSV/PDF' : 'Impor CSV / MT4 / Screenshot + Ekspor CSV/PDF'}</li>
              <li className="flex items-center gap-2"><Check className="w-4 h-4 text-blue-400" /> {language === 'en' ? 'Risk Calculator, Economic Calendar, Streaks & Achievements' : 'Kalkulator Risiko, Kalender Ekonomi, Streak & Pencapaian'}</li>
              <li className="flex items-center gap-2"><X className="w-4 h-4 text-gray-600" /> {language === 'en' ? 'AI Insights, Weekly Report & Alerts (PRO)' : 'AI Insights, Laporan Mingguan & Alert (PRO)'}</li>
            </ul>
            <Link prefetch={false} href="/auth/signup">
              <span className="block w-full py-3 border border-white/10 rounded-xl hover:bg-white/5 transition-colors text-sm font-medium text-white text-center cursor-pointer">
                {language === 'en' ? 'Start Free' : 'Mulai Gratis'}
              </span>
            </Link>
          </motion.div>

          {/* PRO CARD with glow effect */}
          <motion.div
            id="pro-card"
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.5, delay: 0.2 }}
            className="relative flex flex-col"
          >
            {/* Animated glow border wrapper */}
            <div className="absolute -inset-[1px] rounded-2xl overflow-hidden pointer-events-none">
              <div className="absolute inset-0 rounded-2xl border-glow-animated" />
            </div>
            <div className="glass-lux p-8 relative flex flex-col rounded-2xl" style={{ background: 'rgba(59, 130, 246, 0.05)' }}>
              <div className="absolute top-0 right-8 -translate-y-1/2 bg-gradient-to-r from-blue-500 to-blue-400 text-white text-xs px-3 py-1 rounded-full font-mono">
                {language === 'en' ? 'MOST POPULAR' : 'PALING POPULER'}
              </div>
              <h3 className="text-xl font-bold mb-2 text-blue-400">{language === 'en' ? 'PRO Founding' : 'PRO Founding'}</h3>
              <p className="text-gray-400 text-sm mb-6">{language === 'en' ? 'For serious traders building an edge and passing prop firms. Founding price locked for life — 100 seats only.' : 'Untuk serius membangun edge dan lewati prop firm. Harga founding dikunci seumur hidup — 100 kursi saja.'}</p>

              <div className="mb-6">
                {promoApplied ? (
                  <div className="flex items-end gap-2 transition-colors">
                    <span className="text-gray-500 line-through text-xl mr-2">
                      {isAnnual ? annualPrice : monthlyPrice}
                    </span>
                    <span className="text-4xl font-bold text-blue-400">
                      {isAnnual ? annualPromoPrice : monthlyPromoPrice}
                    </span>
                    <span className="text-gray-500 pb-1">
                      {isAnnual
                        ? (language === 'en' ? '/year' : '/tahun')
                        : (language === 'en' ? '/month' : '/bulan')}
                    </span>
                  </div>
                ) : (
                  <div className="flex items-end gap-2">
                    {!isAnnual && (
                      <span className="text-gray-500 line-through text-base mr-1 pb-0.5">
                        {monthlyOriginalPrice}
                      </span>
                    )}
                    {isAnnual && (
                      <span className="text-gray-500 line-through text-base mr-1 pb-0.5">
                        Rp420K
                      </span>
                    )}
                    <span className="text-4xl font-bold text-white">
                      {isAnnual ? annualPrice : monthlyPrice}
                    </span>
                    <span className="text-gray-500 pb-1">
                      {isAnnual
                        ? (language === 'en' ? '/year' : '/tahun')
                        : (language === 'en' ? '/month' : '/bulan')}
                    </span>
                  </div>
                )}
                {isAnnual && !promoApplied && (
                  <motion.p
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="mt-1 text-xs text-blue-400 font-medium"
                  >
                    {language === 'en'
                      ? '~17% off vs standard monthly (Rp35K × 12)'
                      : '~17% lebih murah dari bulanan standar (Rp35K × 12)'}
                  </motion.p>
                )}
                {!isAnnual && !promoApplied && (
                  <p className="mt-1 text-xs text-blue-400 font-medium">
                    {language === 'en'
                      ? 'Founding price locked for life — for the first 100 seats. After that: Rp35K/month.'
                      : 'Harga founding dikunci seumur hidup — untuk 100 kursi pertama. Setelah penuh: Rp35K/bulan.'}
                  </p>
                )}
                {promoApplied && (
                  <div className="mt-2 flex items-center gap-2 text-xs font-mono bg-blue-500/10 text-blue-400 border border-blue-500/20 px-3 py-1.5 rounded-full w-fit animate-float-lux">
                    <Check className="w-3 h-3" />
                    <span>{language === 'en' ? 'Promo Applied: Special Discount Active!' : 'Promo Terpakai: Diskon Spesial Aktif!'}</span>
                  </div>
                )}
              </div>

              <ul className="space-y-3 mb-6 text-gray-300 text-sm flex-grow">
                <li className="flex items-center gap-2"><Check className="w-4 h-4 text-blue-400" /> {language === 'en' ? 'Unlimited AI Chat (journal stays free, AI goes deeper)' : 'AI Chat Tanpa Batas (jurnal tetap gratis, AI lebih dalam)'}</li>
                <li className="flex items-center gap-2"><Check className="w-4 h-4 text-blue-400" /> {language === 'en' ? 'AI Insights & AI Weekly Report' : 'AI Insights & Laporan Mingguan AI'}</li>
                <li className="flex items-center gap-2"><Check className="w-4 h-4 text-blue-400" /> {language === 'en' ? 'Strategy Backtest — 2 tests/month (XAUUSD H1, 3 years of data)' : 'Backtest Strategi — 2 tes/bulan (XAUUSD H1, data 3 tahun)'}</li>
                <li className="flex items-center gap-2"><Check className="w-4 h-4 text-blue-400" /> {language === 'en' ? 'Unlimited Price & TradingView Alerts (phone push)' : 'Price Alert & Alert TradingView Tanpa Batas (push HP)'}</li>
                <li className="flex items-center gap-2"><Check className="w-4 h-4 text-blue-400" /> {language === 'en' ? 'Market Watchlist & Market News' : 'Watchlist Pasar & Market News'}</li>
                <li className="flex items-center gap-2"><Check className="w-4 h-4 text-blue-400" /> {language === 'en' ? 'Prop Firm Guard (automated rule monitoring)' : 'Prop Firm Guard (pemantauan aturan otomatis)'}</li>
                <li className="flex items-center gap-2"><Check className="w-4 h-4 text-blue-400" /> {language === 'en' ? 'Everything in Free (journal & analytics stay free)' : 'Semua fitur Free (jurnal & analitik tetap gratis)'}</li>
              </ul>

              {/* Promo Input */}
              <div className="mb-6 pt-4 border-t border-white/10">
                <div className="flex items-center gap-2 mb-2">
                  <Ticket className="w-4 h-4 text-blue-400" />
                  <span className="text-sm text-gray-300 font-medium">{language === 'en' ? 'Have a Promo Code?' : 'Punya Kode Promo?'}</span>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={localPromo}
                    onChange={(e) => { setLocalPromo(e.target.value); setPromoError(false); setPromoApplied(false) }}
                    placeholder={language === 'en' ? `Enter code (e.g. ${promoCode || 'LUX20K'})` : `Masukkan kode (cth: ${promoCode || 'LUX20K'})`}
                    className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-blue-400 transition-colors font-mono text-white"
                    onKeyDown={(e) => e.key === 'Enter' && applyPromo()}
                  />
                  <button
                    onClick={applyPromo}
                    className="px-4 py-2 bg-white/10 rounded-lg text-sm hover:bg-white/20 transition-colors font-medium text-white cursor-pointer"
                  >
                    {language === 'en' ? 'Apply' : 'Terapkan'}
                  </button>
                </div>
                {promoError && (
                  <p className="mt-2 text-xs text-blue-400 font-mono flex items-center gap-1">
                    <XCircle className="w-3 h-3" /> {language === 'en' ? 'Invalid or expired promo code.' : 'Kode promo tidak valid atau kedaluwarsa.'}
                  </p>
                )}
              </div>

              <button
                onClick={handleProUpgrade}
                className="w-full py-3 bg-gradient-to-r from-blue-500 to-blue-400 rounded-xl hover:opacity-90 transition-all text-sm font-medium text-white glow-bg-luxury flex items-center justify-center gap-2 cursor-pointer"
              >
                {language === 'en' ? 'Upgrade to PRO' : 'Upgrade ke PRO'}
                <ArrowRight className="w-4 h-4" />
              </button>
              {/* Payment security badges */}
              <p className="mt-4 text-center text-xs text-gray-500 flex items-center justify-center gap-2">
                <Lock className="w-3 h-3" /> {language === 'en' ? 'Secure payment via Midtrans 🔒' : 'Pembayaran aman via Midtrans 🔒'}
              </p>
              <p className="mt-1.5 text-center text-xs text-gray-500 flex items-center justify-center gap-1.5">
                <ShieldCheck className="w-3 h-3" /> {language === 'en' ? 'No auto-renew. Cancel anytime.' : 'Tanpa auto-renew. Bisa cancel kapan pun.'}
              </p>
            </div>
          </motion.div>
        </div>
      </div>
    </section>
  )
}
