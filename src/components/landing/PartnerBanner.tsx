'use client'

import React, { useState, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { X, ExternalLink, Building2 } from 'lucide-react'
import Image from 'next/image'

interface Partner {
  name: string
  label: { id: string; en: string }
  title: string
  description: { id: string; en: string }
  url: string
  domain: string
  logo: string
  logoAlt: string
}

const PARTNERS: Partner[] = [
  {
    name: 'FundingTraders',
    label: { id: 'Partner Prop Firm', en: 'Prop Firm Partner' },
    title: 'LuxTradee × FundingTraders',
    description: {
      id: 'Ambil akun funded dari prop firm partner kami — link checkout-nya sudah pakai promo LUXTRADEE.',
      en: 'Get a funded account from our prop firm partner — the checkout link already carries the LUXTRADEE promo.',
    },
    url: 'https://app.fundingtraders.com/express_checkout?ref=pil14250337&promo=LUXTRADEE',
    domain: 'fundingtraders.com',
    logo: '/fundingtraders-logo-mark.png',
    logoAlt: 'FundingTraders',
  },
  {
    name: 'PrimeAcademyFX',
    label: { id: 'Partner ProFirm', en: 'Partner ProFirm' },
    title: 'LuxTradee × PrimeAcademyFX',
    description: {
      id: 'Lulus challenge prop firm kamu dengan kursus terstruktur & mentorship.',
      en: 'Pass your prop firm challenge with structured courses & mentorship.',
    },
    url: 'https://partners.primeacademyfx.com/s/dcRFQ',
    domain: 'partners.primeacademyfx.com',
    logo: '/primeacademyfx-logo.png',
    logoAlt: 'PrimeAcademyFX',
  },
]

interface PartnerBannerProps {
  language?: 'id' | 'en'
}

export default function PartnerBanner({ language = 'id' }: PartnerBannerProps) {
  // Kunci v2: section kini berisi dua partner — penutupan banner lama
  // (satu partner) tidak boleh menyembunyikan partner baru.
  const DISMISS_KEY = 'luxtradee-partners-v2-dismissed'
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    try {
      const stored = localStorage.getItem(DISMISS_KEY)
      if (stored === 'true') setDismissed(true)
    } catch {}
  }, [])

  if (dismissed) return null

  const isEn = language === 'en'
  const lang = isEn ? 'en' : 'id'

  return (
    <section className="relative py-8 px-4 sm:px-6 lg:px-8 overflow-hidden">
      <AnimatePresence>
        <div className="relative max-w-5xl mx-auto">
          <div className="grid gap-5 sm:grid-cols-2">
            {PARTNERS.map((partner, i) => (
              <motion.div
                key={partner.name}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.1 }}
                transition={{ duration: 0.5, delay: i * 0.1 }}
                className="relative rounded-2xl overflow-hidden h-full"
              >
                {/* Background */}
                <div className="absolute inset-0 bg-gradient-to-br from-blue-950/40 via-[#0a1018] to-blue-950/40" />
                <div className="absolute inset-0 border border-blue-500/15 rounded-2xl" />

                {/* Subtle glow */}
                <motion.div
                  className="absolute -top-20 -right-20 w-56 h-56 bg-blue-500/8 rounded-full blur-3xl"
                  animate={{ scale: [1, 1.15, 1], opacity: [0.3, 0.6, 0.3] }}
                  transition={{ duration: 5, repeat: Infinity, ease: 'easeInOut' }}
                />

                {/* Content */}
                <div className="relative flex flex-col gap-4 px-6 py-6 sm:px-7 sm:py-7 h-full">
                  <div className="flex items-center gap-4">
                    {/* Logo — clickable */}
                    <a
                      href={partner.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-shrink-0 group/logo"
                    >
                      <div className="relative">
                        <div className="absolute -inset-2 bg-blue-500/15 rounded-2xl blur-md group-hover/logo:bg-blue-500/25 transition-colors" />
                        <div className="relative w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-white/5 border border-white/10 p-1.5 flex items-center justify-center overflow-hidden">
                          <Image
                            src={partner.logo}
                            alt={partner.logoAlt}
                            width={96}
                            height={96}
                            className="w-full h-full object-contain rounded-xl"
                            unoptimized
                          />
                        </div>
                      </div>
                    </a>

                    {/* Label + title */}
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 mb-1.5">
                        <Building2 className="w-4 h-4 text-blue-400 flex-shrink-0" />
                        <span className="text-[11px] uppercase tracking-[0.15em] text-blue-400/90 font-bold">
                          {partner.label[lang]}
                        </span>
                      </div>
                      <p className="text-lg sm:text-xl font-bold text-white leading-snug">
                        {partner.title}
                      </p>
                    </div>
                  </div>

                  <p className="text-sm text-white/50 leading-relaxed flex-1">
                    {partner.description[lang]}
                  </p>

                  {/* CTA */}
                  <div className="flex items-center gap-3 flex-wrap">
                    <a
                      href={partner.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-blue-500 to-blue-600 text-sm font-bold text-white hover:from-blue-400 hover:to-blue-500 active:scale-[0.97] transition-all duration-200 shadow-lg shadow-blue-500/20 hover:shadow-blue-400/25"
                    >
                      {isEn ? 'Visit Partner' : 'Kunjungi Partner'}
                      <ExternalLink className="w-3.5 h-3.5 group-hover:translate-x-0.5 transition-transform" />
                    </a>
                    <span className="text-[10px] text-white/40">{partner.domain}</span>
                  </div>
                </div>
              </motion.div>
            ))}
          </div>

          {/* Dismiss */}
          <button
            onClick={() => {
              setDismissed(true)
              try { localStorage.setItem(DISMISS_KEY, 'true') } catch {}
            }}
            className="absolute -top-2 right-0 p-1.5 rounded-lg hover:bg-white/10 transition-colors z-10"
            aria-label={isEn ? 'Close' : 'Tutup'}
          >
            <X className="w-4 h-4 text-white/25 hover:text-white/50" />
          </button>
        </div>
      </AnimatePresence>
    </section>
  )
}
