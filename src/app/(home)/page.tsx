'use client'

import React, { useState, useEffect, useRef } from 'react'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { useLanguage } from '@/contexts/LanguageContext'
import type { LegalPageTab } from '@/components/LegalPagesModal'
import LandingNavbar from '@/components/landing/LandingNavbar'
import LandingSidebar from '@/components/landing/LandingSidebar'
import HeroSection from '@/components/landing/HeroSection'
import ScrollToTopButton from '@/components/landing/ScrollToTopButton'
import LazySection from '@/components/landing/LazySection'
// FIX kejujuran CTA: jurnal tamu ringan — render langsung (SSR, SEO ikut
// terindeks; form-nya cuma lucide + Link, tidak layak lazy chunk).
import GuestJournalCTA from '@/components/landing/GuestJournalCTA'
// SAMPLE REVIEW (LOCAL ONLY - JANGAN COMMIT): banner video sampel gaya baru buat Bos
import VideoReviewBanner from '@/components/review/VideoReviewBanner'

// PERF: modal HANYA tampil saat diklik (legal/checkout) — jangan ikut bundle
// awal landing. framer-motion + isi legal ±ratusan KB JS tak perlu di-parse
// sebelum user butuh. ssr:false aman karena modal butuh state client.
const LegalPagesModal = dynamic(() => import('@/components/LegalPagesModal').then(m => ({ default: m.default })), { ssr: false })
const LandingCheckoutModal = dynamic(() => import('@/components/landing/LandingCheckoutModal').then(m => ({ default: m.default })), { ssr: false })

const loadingDiv = <div className="h-32" />

// PERF (F2): 10 section konten landing kini DI-SSR — HTML asli (teks,
// pricing, FAQ, footer) ikut terkirim → SEO + LCP jauh lebih baik.
// Semua akses window/localStorage di komponen ini sudah diverifikasi
// berada di dalam useEffect (SSR-safe). ssr:false DIPERTAHANKAN hanya
// untuk 2 modal (butuh state klik) + 3 widget interaktif berat.
const SocialProofBar = dynamic(() => import('@/components/landing/SocialProofBar').then(m => ({ default: m.default })), { loading: () => loadingDiv })
const AIVisionSimulator = dynamic(() => import('@/components/landing/AIVisionSimulator').then(m => ({ default: m.default })), { ssr: false, loading: () => loadingDiv })
const InteractiveTutorial = dynamic(() => import('@/components/landing/InteractiveTutorial').then(m => ({ default: m.default })), { ssr: false, loading: () => loadingDiv })
const TestimonialsSection = dynamic(() => import('@/components/landing/TestimonialsSection').then(m => ({ default: m.default })), { loading: () => loadingDiv })
const ContentArticles = dynamic(() => import('@/components/landing/ContentArticles').then(m => ({ default: m.default })), { loading: () => loadingDiv })
const CaraKerjaSection = dynamic(() => import('@/components/landing/CaraKerjaSection').then(m => ({ default: m.default })), { loading: () => loadingDiv })
const ContohAnalisisSection = dynamic(() => import('@/components/landing/ContohAnalisisSection').then(m => ({ default: m.default })), { loading: () => loadingDiv })
const UjiStrategiSection = dynamic(() => import('@/components/landing/UjiStrategiSection').then(m => ({ default: m.default })), { loading: () => loadingDiv })
const PineLabSection = dynamic(() => import('@/components/landing/PineLabSection').then(m => ({ default: m.default })), { loading: () => loadingDiv })
const LuxChartShowcase = dynamic(() => import('@/components/landing/LuxChartShowcase').then(m => ({ default: m.default })), { loading: () => loadingDiv })
const PricingSectionNew = dynamic(() => import('@/components/landing/PricingSectionNew').then(m => ({ default: m.default })), { loading: () => loadingDiv })
const FAQSection = dynamic(() => import('@/components/landing/FAQSection').then(m => ({ default: m.default })), { loading: () => loadingDiv })
const FinalCTA = dynamic(() => import('@/components/landing/FinalCTA').then(m => ({ default: m.default })), { loading: () => loadingDiv })
const LandingFooter = dynamic(() => import('@/components/landing/LandingFooter').then(m => ({ default: m.default })), { loading: () => loadingDiv })
// TrustStats and LiveActivityFeed removed — fake data components
const FeatureComparison = dynamic(() => import('@/components/landing/FeatureComparison').then(m => ({ default: m.default })), { loading: () => loadingDiv })
const CSBotWidget = dynamic(() => import('@/components/landing/CSBotWidget').then(m => ({ default: m.default })), { ssr: false, loading: () => loadingDiv })
const PartnerBanner = dynamic(() => import('@/components/landing/PartnerBanner').then(m => ({ default: m.default })), { loading: () => loadingDiv })

interface LandingStats {
  totalUsers: number
  activeUsers: number
  tradesLogged: number
}

export default function LuxTradeLanding() {
  const { language, t } = useLanguage()
  const [showLegalModal, setShowLegalModal] = useState(false)
  const [legalModalTab, setLegalModalTab] = useState<LegalPageTab>('terms')
  const [showCheckoutModal, setShowCheckoutModal] = useState(false)

  const openLegalPage = (tab: LegalPageTab) => {
    setLegalModalTab(tab)
    setShowLegalModal(true)
  }
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [promoCode, setPromoCode] = useState<string>('LUXNEW')
  const [promoRemaining, setPromoRemaining] = useState<number | null>(30)
  const [promoMax, setPromoMax] = useState<number>(30)
  const [promoActive, setPromoActive] = useState<boolean | null>(null)
  const [promoDiscountPercent, setPromoDiscountPercent] = useState<number>(50)
  const [promoDurationMonths, setPromoDurationMonths] = useState<number>(1)

  const [landingStats, setLandingStats] = useState<LandingStats | null>(null)

  const handleProUpgrade = () => {
    setShowCheckoutModal(true)
  }

  // Mobile Sticky CTA
  const mobileCtaRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let mounted = true
    const controller = new AbortController()

    /* LOOP BELAJAR — beacon atribusi sumber (lib/ceo-loop.ts): 1× per sesi
       browser, sumber = utm_source → ?src= → ?ref= → hostname referrer →
       'direct'. Server yang men-deuplikasi per hari via cookie. Fire-and-forget,
       gagal = diam saja (atribusi opsional, jangan ganggu landing). */
    try {
      if (!sessionStorage.getItem('lux_src_hit')) {
        sessionStorage.setItem('lux_src_hit', '1')
        const qs = new URLSearchParams(window.location.search)
        let src = (qs.get('utm_source') || qs.get('src') || qs.get('ref') || '').toLowerCase()
        if (!src && document.referrer) {
          try { src = new URL(document.referrer).hostname.replace(/^www\./, '').split('.')[0].toLowerCase() } catch { src = '' }
        }
        fetch(`/api/src-track?src=${encodeURIComponent(src || 'direct')}`, { keepalive: true }).catch(() => {})
      }
    } catch { /* sessionStorage bisa diblokir — abaikan */ }

    const fetchWithTimeout = (url: string, timeoutMs = 3000) =>
      Promise.race([
        fetch(url, { signal: controller.signal }).then(res => res.ok ? res.json() : null).catch(() => null),
        new Promise<null>(resolve => setTimeout(() => resolve(null), timeoutMs)),
      ])

    // Delay fetches slightly to avoid blocking PWA network-idle
    const timerId = setTimeout(() => {
      if (!mounted) return
      Promise.all([
        fetchWithTimeout('/api/landing-stats'),
        fetchWithTimeout('/api/promo/active'),
      ]).then(([statsData, promoData]) => {
        if (!mounted) return
        if (statsData) setLandingStats(statsData)
        if (promoData && promoData.code) {
          setPromoCode(promoData.code)
          setPromoRemaining(promoData.remainingQuota)
          setPromoMax(promoData.maxQuota)
          setPromoActive(promoData.isActive)
          if (typeof promoData.discountPercent === 'number') setPromoDiscountPercent(promoData.discountPercent)
          if (typeof promoData.durationMonths === 'number') setPromoDurationMonths(promoData.durationMonths)
        }
      })
    }, 1000)

    return () => {
      mounted = false
      clearTimeout(timerId)
      controller.abort()
    }
  }, [])

  // Mobile sticky CTA scroll handler
  useEffect(() => {
    const handleScroll = () => {
      if (mobileCtaRef.current) {
        if (window.scrollY > window.innerHeight * 0.8) {
          mobileCtaRef.current.classList.add('active')
        } else {
          mobileCtaRef.current.classList.remove('active')
        }
      }
    }
    window.addEventListener('scroll', handleScroll, { passive: true })
    return () => window.removeEventListener('scroll', handleScroll)
  }, [])



  return (
    <div className="min-h-screen bg-[#050507] text-white overflow-x-hidden flex flex-col relative landing-blueprint-grid landing-noise">
      <div className="relative z-[1] flex flex-col min-h-screen">
        <header>
          <LandingNavbar language={language} t={t} onSidebarOpen={() => setSidebarOpen(true)} />
        </header>
        <LandingSidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} language={language} t={t} openLegalPage={openLegalPage} />

        <main id="main-content" className="flex-1 pb-20 md:pb-0">
          {/* SAMPLE REVIEW (LOCAL ONLY - JANGAN COMMIT): banner video sampel gaya baru buat Bos.
              NODE_ENV guard: hanya render di dev lokal — production build (CF) tidak menampilkan. */}
          {process.env.NODE_ENV !== 'production' && <VideoReviewBanner />}
          <HeroSection language={language} />
          {/* FIX posisi (audit CRO 30 Nov 2026): ContohAnalisis dipindah ke
              sini — tepat setelah hero. Janji 1 baris + 3 contoh trade nyata
              (Dukascopy H1) adalah bukti yang bikin visitor percaya SEBELUM
              disuruh coba. Sebelumnya terkubur di seksi ke-9, kebanyakan
              visitor tidak pernah scroll sampai situ. */}
          <ContohAnalisisSection language={language} />
          {/* HERO = COBA AUTO-JURNAL TANPA DAFTAR (30 Nov 2026, fokus retensi/
              konversi): GuestJournalCTA tepat setelah bukti — visitor lihat
              contoh nyata dulu, baru upload screenshot & lihat hasil AI,
              tanpa signup dulu. */}
          <GuestJournalCTA language={language} />
          <SocialProofBar language={language} />
          {/* Chart demo live LuxChart (2 Des 2026: widget TradingView
              DICOPOT — ganti chart custom Luxtradee, sama dengan chart
              dashboard; drag tekan-tarik-lepas terverifikasi 2 Des).
              Dipasang tepat setelah hero supaya chart terlihat begitu
              user scroll sekali. */}
          <LuxChartShowcase language={language} />
          {/* TrustStats removed — fake data */}
          <PartnerBanner language={language} />
          {/* PERF: 2 widget berat (ssr:false) kini baru fetch chunk saat user
              scroll mendekati — hydration awal jauh lebih ringan */}
          <LazySection minHeight={560} rootMargin={250} anchorId="simulator" aria-label="Simulator AI Vision">
            <AIVisionSimulator language={language} />
          </LazySection>
          <LazySection minHeight={640} rootMargin={250} aria-label="Tutorial interaktif">
            <InteractiveTutorial language={language} onGetStarted={handleProUpgrade} />
          </LazySection>
          {/* GuestJournalCTA dipindah ke atas (tepat setelah HeroSection) —
              lihat komentar di atas. */}
          <CaraKerjaSection language={language} />
          {/* Uji Strategi (backtest lab) di landing page — 30 Nov 2026.
              Sebelumnya fitur ini cuma ada di navbar/sidebar, visitor yang
              scroll landing page tidak pernah tahu. Ditaruh sebelum Pricing
              karena ini fitur PRO/berbayar. */}
          <UjiStrategiSection language={language} />
          {/* Pine Lab di landing page — 8 Des 2026. Sebelumnya fitur ini
              cuma ada di /pine-lab, visitor yang scroll landing page tidak
              pernah tahu. Ditaruh setelah Uji Strategi (sama-sama "Lab")
              dan sebelum Pricing karena ini fitur PRO/berbayar. */}
          <PineLabSection language={language} />
          {/* FIX Bos 6 Nov: chart demo dobel bikin bingung → cukup SATU
              (LuxChartShowcase di atas). */}
          <PricingSectionNew
            promoCode={promoCode}
            promoActive={promoActive}
            promoRemaining={promoRemaining}
            promoMax={promoMax}
            promoDiscountPercent={promoDiscountPercent}
            promoDurationMonths={promoDurationMonths}
            handleProUpgrade={handleProUpgrade}
            language={language}
          />
          <TestimonialsSection language={language} />
          <ContentArticles language={language} />
          <FeatureComparison language={language} />
          <FAQSection language={language} />
          <FinalCTA language={language} />
        </main>

        {/* FIX angka jujur: klaim "150+ trader" → jumlah terdaftar RIIL dari
            /api/landing-stats (sudah di-fetch di atas). Kalau API gagal/nol,
            footer tampil tanpa angka — tidak pernah mengarang angka. */}
        <LandingFooter
          language={language}
          openLegalPage={openLegalPage}
          totalTraders={landingStats?.totalUsers ?? null}
        />



        <ScrollToTopButton />
        {/* LiveActivityFeed removed — fake data */}
        <CSBotWidget language={language} />

        {/* Mobile Sticky CTA — FIX (29 Nov): tombol "Daftar Gratis"
            dulu membuka modal checkout PRO (handleProUpgrade). Sekarang
            jujur ke signup gratis; PRO tetap lewat seksi Pricing. */}
        <div ref={mobileCtaRef} id="mobile-cta" className="md:hidden fixed bottom-0 left-0 w-full p-4 bg-[#050507]/90 backdrop-blur-xl border-t border-white/10 z-40">
          <Link href="/auth/signup" prefetch={false} className="block w-full py-3.5 bg-gradient-to-r from-blue-500 to-blue-400 text-white text-center font-semibold rounded-xl glow-bg-luxury text-sm cursor-pointer">
            {language === 'en' ? 'Sign Up Free Now' : 'Daftar Gratis Sekarang'}
          </Link>
        </div>

        <LegalPagesModal isOpen={showLegalModal} onClose={() => setShowLegalModal(false)} initialTab={legalModalTab} />
        <LandingCheckoutModal
          isOpen={showCheckoutModal}
          onClose={() => setShowCheckoutModal(false)}
          promoCode={promoCode}
          promoActive={promoActive}
          promoDiscountPercent={promoDiscountPercent}
          language={language}
        />
      </div>
    </div>
  )
}

// Structured data is handled in layout.tsx metadata
