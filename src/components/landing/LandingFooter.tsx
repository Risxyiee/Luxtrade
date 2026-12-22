'use client'

import React, { useState } from 'react'
import { DISCORD_INVITE_URL } from '@/lib/site-links'
import Image from 'next/image'
import Link from 'next/link'
import { type LegalPageTab } from '@/components/LegalPagesModal'
import { toast } from 'sonner'
import SocialIcons from './SocialIcons'
import { Heart } from 'lucide-react'

interface LandingFooterProps {
  language: 'id' | 'en'
  /** FIX angka jujur (poin 4): jumlah trader TERDAFTAR riil dari
   *  /api/landing-stats (profiles count). Null = API gagal → footer tampil
   *  TANPA angka. Dulu klaim statis "150+ trader" yang tidak terverifikasi. */
  totalTraders?: number | null
  /** Masih diterima dari page.tsx (kompatibilitas) — legal kini lewat URL
   *  nyata /privacy /terms (syarat review TikTok), bukan modal. */
  openLegalPage?: (tab: LegalPageTab) => void
}

export default function LandingFooter({ language, totalTraders = null }: LandingFooterProps) {
  const [email, setEmail] = useState('')

  /* FIX REVIEW TIKTOK (11 Nov): semua tautan legal WAJIB <Link> ke URL
     sungguhan (/privacy, /terms, dst) — TERLIHAT di DOM tanpa membuka menu
     atau modal. Dulu semua legal = <button onClick={openLegalPage}> yang
     membuka modal JS → crawler reviewer TikTok tidak menemukan SATU PUN
     URL kebijakan privasi di halaman → aplikasi DITOLAK
     ("tautan aktif dan terlihat jelas tanpa perlu membuka menu").
     Halaman /privacy /terms /disclaimer /refund-policy /contact sudah
     ada sebagai halaman publik penuh — arahkan ke sana. */

  const handleSubscribe = (e: React.FormEvent) => {
    e.preventDefault()
    if (!email.trim() || !email.includes('@')) {
      toast.error(language === 'id' ? 'Masukkan email yang valid' : 'Please enter a valid email')
      return
    }
    toast.success(language === 'id' ? 'Terima kasih! Kamu akan mendapat tips trading & update.' : 'Thanks! You\'ll receive trading tips & updates.')
    setEmail('')
  }

  const t = (id: string, en: string) => language === 'id' ? id : en

  return (
    <footer className="border-t border-white/[0.06] bg-[#050510] mt-auto">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14">
        {/* 4-column grid */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-10 mb-14">
          {/* Brand Column — spans 2 cols on md */}
          <div className="col-span-2">
            <div className="flex items-center gap-2.5 mb-4">
              <Image src="/logo.png" alt="LuxTradee" width={28} height={28} className="object-contain" />
              <span className="text-[15px] font-medium text-[#f0f2ff]">LuxTradee</span>
            </div>
            <p className="text-[#a8b2d1] max-w-sm text-[13px] leading-relaxed mb-5">
              {t(
                'Trading journal untuk trader Indonesia. Catat trade, lihat pola kesalahan, perbaiki strategi.',
                'A trading journal for traders. Log trades, see mistake patterns, fix your strategy.'
              )}
            </p>
            {/* Social Icons + extra X/Twitter link */}
            <div className="flex items-center gap-3">
              <SocialIcons footer />
              {/* Twitter/X icon */}
              <a
                href="https://x.com/luxtradee"
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Twitter / X"
                className="w-10 h-10 rounded-xl bg-white/[0.03] border border-white/[0.08] flex items-center justify-center hover:bg-white/[0.05] hover:border-blue-400/30 transition-colors duration-200"
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" className="text-[#8892b0]">
                  <path d="M18.244 2.25h3.308l-7.227 8.26 8.425 11.24H16.17l-5.322-6.94-6.096 6.94H2.44l7.73-8.836L1.82 2.25H8.18l4.805 6.344 5.26-6.344Zm-1.176 17.94h1.836L7.18 4.126H5.204L17.068 20.19Z"/>
                </svg>
              </a>
            </div>
          </div>

          {/* Product Column */}
          <div>
            <h3 className="text-[12px] font-medium tracking-[0.12em] uppercase text-[#a8b2d1] mb-4">
              {t('Produk', 'Product')}
            </h3>
            <ul className="space-y-2.5">
              <li><a href="#features" className="text-[13px] text-[#8892b0] hover:text-[#f0f2ff] transition-colors duration-200">{t('Fitur', 'Features')}</a></li>
              <li><a href="#pricing" className="text-[13px] text-[#8892b0] hover:text-[#f0f2ff] transition-colors duration-200">{t('Harga', 'Pricing')}</a></li>
              <li><a href="/blog" className="text-[13px] text-[#8892b0] hover:text-[#f0f2ff] transition-colors duration-200">{t('Pustaka Belajar', 'Learning Hub')}</a></li>
              <li><a href="#cara-kerja" className="text-[13px] text-[#8892b0] hover:text-[#f0f2ff] transition-colors duration-200">{t('Cara Kerja', 'How It Works')}</a></li>
              <li><a href="#faq" className="text-[13px] text-[#8892b0] hover:text-[#f0f2ff] transition-colors duration-200">FAQ</a></li>
            </ul>
          </div>

          {/* Company Column */}
          <div>
            <h3 className="text-[12px] font-medium tracking-[0.12em] uppercase text-[#a8b2d1] mb-4">
              {t('Perusahaan', 'Company')}
            </h3>
            <ul className="space-y-2.5">
              <li><Link href="/contact" className="text-[13px] text-[#8892b0] hover:text-[#f0f2ff] transition-colors duration-200">{t('Kontak', 'Contact')}</Link></li>
              <li><Link href="/about" className="text-[13px] text-[#8892b0] hover:text-[#f0f2ff] transition-colors duration-200">{t('Tentang Kami', 'About Us')}</Link></li>
              <li><Link href="/terms" className="text-[13px] text-[#8892b0] hover:text-[#f0f2ff] transition-colors duration-200">{t('Ketentuan Layanan', 'Terms of Service')}</Link></li>
              <li><Link href="/privacy" className="text-[13px] text-[#8892b0] hover:text-[#f0f2ff] transition-colors duration-200">{t('Kebijakan Privasi', 'Privacy Policy')}</Link></li>
              <li><Link href="/refund-policy" className="text-[13px] text-[#8892b0] hover:text-[#f0f2ff] transition-colors duration-200">{t('Kebijakan Refund', 'Refund Policy')}</Link></li>
              <li><Link href="/disclaimer" className="text-[13px] text-[#8892b0] hover:text-[#f0f2ff] transition-colors duration-200">{t('Disclaimer', 'Disclaimer')}</Link></li>
            </ul>
          </div>

          {/* Support Column (NEW) */}
          <div>
            <h3 className="text-[12px] font-medium tracking-[0.12em] uppercase text-[#a8b2d1] mb-4">
              {t('Bantuan', 'Support')}
            </h3>
            <ul className="space-y-2.5">
              <li><a href="#faq" className="text-[13px] text-[#8892b0] hover:text-[#f0f2ff] transition-colors duration-200">FAQ</a></li>
              <li><a href={DISCORD_INVITE_URL} target="_blank" rel="noopener noreferrer" className="text-[13px] text-[#8892b0] hover:text-[#f0f2ff] transition-colors duration-200">{t('Komunitas', 'Community')}</a></li>
              <li>
                <a href="mailto:luxtradee@gmail.com" className="text-[13px] text-[#8892b0] hover:text-[#f0f2ff] transition-colors duration-200 flex items-center gap-1.5">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="shrink-0"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg>
                  luxtradee@gmail.com
                </a>
              </li>
            </ul>
          </div>
        </div>

        {/* Newsletter Signup — glass morphic */}
        <div className="mb-10 p-5 sm:p-6 rounded-2xl bg-white/[0.03] border border-white/[0.08] backdrop-blur-xl">
          <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
            <div className="flex-1">
              <p className="text-[13px] font-medium text-[#f0f2ff]/80 mb-1">
                {t('Dapatkan tips trading & update', 'Get trading tips & updates')}
              </p>
              <p className="text-[11px] text-[#a8b2d1]/80">
                {/* Poin 4 — satu angka per metrik: hanya angka riil dari DB.
                    Kalau tidak tersedia, klaim tanpa angka (tidak pernah mengarang). */}
                {totalTraders !== null && totalTraders > 0
                  ? t(
                      `Bergabung dengan ${totalTraders} trader terdaftar. Tidak ada spam, berhenti kapan saja.`,
                      `Join ${totalTraders} registered traders. No spam, unsubscribe anytime.`
                    )
                  : t(
                      'Bergabung dengan komunitas trader. Tidak ada spam, berhenti kapan saja.',
                      'Join our trader community. No spam, unsubscribe anytime.'
                    )}
              </p>
            </div>
            <form onSubmit={handleSubscribe} noValidate className="flex w-full sm:w-auto gap-2">
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={t('Email kamu', 'Your email')}
                className="flex-1 sm:w-56 px-4 py-2.5 text-[13px] rounded-xl bg-white/[0.04] border border-white/[0.08] text-[#f0f2ff] placeholder:text-[#a8b2d1]/50 focus:outline-none focus:border-blue-400/40 transition-colors"
              />
              <button
                type="submit"
                className="px-5 py-2.5 text-[13px] font-medium rounded-xl bg-gradient-to-r from-blue-500 to-blue-400 text-white hover:opacity-90 transition-opacity shrink-0"
              >
                {t('Langganan', 'Subscribe')}
              </button>
            </form>
          </div>
        </div>

        {/* Bottom Bar */}
        <div className="pt-8 border-t border-white/[0.06] flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex flex-col sm:flex-row items-center gap-2 sm:gap-4">
            <p className="text-[#8892b0] text-[12px]">© 2025 LuxTradee</p>
            <span className="hidden sm:inline text-white/10">•</span>
            <p className="text-[#8892b0] text-[12px]">Made with <Heart aria-hidden="true" className="inline w-3.5 h-3.5 -mt-0.5 text-blue-400 fill-blue-400" /> in Indonesia</p>
          </div>

          <div className="flex items-center gap-4 flex-wrap justify-center">
            <div className="flex items-center gap-2">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" className="opacity-40">
                <rect width="24" height="24" rx="6" fill="white/10"/>
                <path d="M6 8h12v2H6zM6 12h8v2H6zM6 16h10v2H6z" fill="#3B82F6"/>
              </svg>
              <span className="text-[#8892b0] text-[12px]">Powered by <span className="text-[#f0f2ff]/60">Midtrans</span></span>
            </div>
            <span className="text-white/10">•</span>
            <Link href="/privacy" className="text-[12px] text-[#a8b2d1]/70 hover:text-[#f0f2ff]/80 transition-colors">{t('Privasi', 'Privacy')}</Link>
            <Link href="/terms" className="text-[12px] text-[#a8b2d1]/70 hover:text-[#f0f2ff]/80 transition-colors">{t('Ketentuan', 'Terms')}</Link>
            <Link href="/disclaimer" className="text-[12px] text-[#a8b2d1]/70 hover:text-[#f0f2ff]/80 transition-colors">{t('Disclaimer', 'Disclaimer')}</Link>
          </div>
        </div>
      </div>
    </footer>
  )
}
