'use client'

import React, { useState, useRef, useEffect } from 'react'
import { motion } from 'framer-motion'
import Link from 'next/link'
import Image from 'next/image'
import {
  ArrowRight, FlaskConical, Send, FileText, Clock, ShieldCheck,
  TrendingUp, Target, AlertTriangle, CheckCircle2, XCircle,
  Brain, ChevronDown, BarChart3, Scale, Sparkles, CreditCard,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { useLanguage } from '@/contexts/LanguageContext'
import LanguageSwitcher from '@/components/LanguageSwitcher'
import { getClientBrowserAsync } from '@/lib/supabase-browser'

/**
 * ═══════════════════════════════════════════════════════════════════════════
 * HALAMAN "UJI STRATEGI" — jasa backtest manual di luxtradee.web.id
 * (keputusan user 29 Nov 2026: jasa backtest jadi fitur situs, bukan
 * freelance terpisah. MVP: halaman statis + order via WhatsApp — DIHAPUS
 * 29 Nov 20:32 WIB (user: "kirim rules ke ai aja jangan kesaya diwa
 * ganggu itu", "hapus wa saya disitu"). Intake sekarang form AI di
 * halaman ini → POST /api/backtest-request (AI cek kelengkapan rules,
 * simpan ke contact_messages, notif Discord ke lux-agent).
 * Fulfillment MANUAL oleh lux-agent: engine Python + data Dukascopy.)
 * ── KOREKSI 4 Des 2026 (user: "Ya, ubah"): fulfillment kini OTOMATIS
 * (form AI → dispatch ke VPS → engine jalan → laporan via email dalam
 * beberapa menit), bukan manual — copy halaman disesuaikan di 6 titik
 * ("3–5 hari kerja" → "beberapa menit", "manual" → "otomatis").
 * ── KOREKSI HARGA 29 Nov 13:27 WIB (main chat): harga per-test BATAL.
 * Model yang dipakai = LANGGANAN: backtest jadi benefit PRO (Rp35K/bln,
 * tier yang sudah ada). Member PRO dapat 2 backtest/bulan. Tes tambahan
 * di luar jatah Rp75.000/tes. Pemancing: 1x Lite GRATIS tanpa langganan
 * (WR/PF/net saja, tanpa equity curve + tanpa stress test).
 * ── PEMBAYARAN VIA MIDTRANS (user 29 Nov ~13:35 WIB): tombol "Langganan
 * PRO" mengarah ke /auth/checkout?plan=PRO_30_DAYS — halaman checkout
 * Midtrans Snap yang sudah ada (bukan /upgrade, yang itu transfer manual
 * Bank Jago + konfirmasi Discord).
 * ── TES TAMBAHAN JUGA VIA MIDTRANS (user 29 Nov ~14:18 WIB, "boleh deh"):
 * produk one-off BACKTEST_EXTRA Rp75.000 ditambahkan ke pricing.ts +
 * kedua route create-transaction + webhook (webhook TIDAK aktivasi PRO
 * dan TIDAK beri komisi affiliate untuk produk ini — order tercatat
 * SUCCESS di payment_orders, fulfillment manual (intake via form AI,
 * bukan WA). Tombol Tes
 * Tambahan di halaman ini mengarah ke /auth/checkout?plan=BACKTEST_EXTRA.
 * ═══════════════════════════════════════════════════════════════════════════
 * ANGKA DI HALAMAN INI NYATA — bukan karangan:
 * - Contoh laporan v11 Close: results_v11_retest_modes.json (retest-close)
 *   + equity_curves.json (kurva "Close"). Akun $2.500, SL $30 / TP $40,
 *   risk 1,8%, BE + 1-loss/hari. 313 trade, WR 64,54%, PF 1,609,
 *   net +$1.114,19 (+44,57%), max DD 5,34%, ekuitas akhir $3.614,25.
 * - Contoh verdict MITOS (FVG): fvg-test-20261127.md — 3.534 FVG,
 *   84,1% tersentuh, cermin 84,3%, isi penuh 73,9%.
 * - Data: Dukascopy XAUUSD H1 BID, 17.738 bar, 22 Nov 2023–20 Nov 2026.
 * ═══════════════════════════════════════════════════════════════════════════
 */

// Kurva ekuitas NYATA v11 Close (akun $2.500) — 24 titik hasil downsample
// dari equity_curves.json ("Close"), start $2.500 → akhir $3.614.
const EQUITY_POINTS = [
  2500, 2533, 2518, 2520, 2518, 2582, 2645, 2588, 2732, 2776, 2849, 2978,
  2993, 3078, 3011, 3128, 3168, 3242, 3224, 3300, 3467, 3558, 3526, 3614,
]

function equityPolyline(): { line: string; area: string } {
  const W = 600
  const H = 200
  const PAD = 12
  const MIN = 2400
  const MAX = 3700
  const pts = EQUITY_POINTS.map((v, i) => {
    const x = PAD + (i * (W - 2 * PAD)) / (EQUITY_POINTS.length - 1)
    const y = H - PAD - ((v - MIN) / (MAX - MIN)) * (H - 2 * PAD)
    return [x, y] as const
  })
  const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  const area = `${PAD},${H - PAD} ${line} ${W - PAD},${H - PAD}`
  return { line, area }
}

export default function UjiStrategiPage() {
  const { language } = useLanguage()
  const isEnglish = language === 'en'
  const { line, area } = equityPolyline()

  /* ── Form kirim rules ke AI (29 Nov 2026, ganti WA pribadi Bos).
     Tier bisa di-preselect lewat ?tier=lite|pro|extra + #kirim-rules
     (dipakai halaman checkout setelah bayar Tes Tambahan). ── */
  const [formTier, setFormTier] = useState<'lite' | 'pro' | 'extra'>('lite')
  const [formEmail, setFormEmail] = useState('')
  const [formRules, setFormRules] = useState('')
  const [formOrderRef, setFormOrderRef] = useState('')
  const [formStatus, setFormStatus] = useState<'idle' | 'sending' | 'done' | 'error'>('idle')
  const [formMsg, setFormMsg] = useState('')
  const [aiCheck, setAiCheck] = useState<null | { lengkap: boolean; kurang: string[]; catatan: string }>(null)
  // Chat Gemini — susun strategi bareng AI (30 Nov 2026).
  const [chatMsgs, setChatMsgs] = useState<{ role: 'user' | 'assistant'; text: string }[]>([])
  const [chatInput, setChatInput] = useState('')
  const [chatSending, setChatSending] = useState(false)
  const [chatDone, setChatDone] = useState<null | { pair: string | null; timeframe: string | null; entry: string | null; stopLoss: string | null; takeProfit: string | null; riskPerTrade: string | null; extra: string | null }>(null)
  const chatEndRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [chatMsgs, chatSending])
  const formRef = useRef<HTMLElement>(null)
  /* Sesi login (30 Nov 2026, keluhan Bos: halaman ini kayak landing page
     & "disuruh login lagi" — padahal form TIDAK butuh login, dan navbar
     selalu menampilkan Masuk/Daftar walau user sudah login). Kalau sudah
     login: navbar jadi tombol Dashboard, email terisi otomatis, tier ikut
     status PRO user (kecuali ?tier eksplisit di URL yang menang). */
  const [isLoggedIn, setIsLoggedIn] = useState(false)

  const rulesTemplate = isEnglish
    ? `Entry: [e.g. buy when EMA 9 crosses above EMA 21]\nStop loss: [e.g. $30 / below last swing]\nTake profit: [e.g. $40 / 1:2 RR]\nPair: [XAUUSD]\nTimeframe: [H1]\nRisk per trade: [e.g. 1% / 1 oz]\nExtra rules: [e.g. only London session, max 1 loss/day]`
    : `Entry: [mis. buy saat EMA 9 cross ke atas EMA 21]\nStop loss: [mis. $30 / di bawah swing terakhir]\nTake profit: [mis. $40 / RR 1:2]\nPair: [XAUUSD]\nTimeframe: [H1]\nRisk per trade: [mis. 1% / 1 oz]\nAturan tambahan: [mis. hanya sesi London, maks 1 loss/hari]`

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search)
      const t = params.get('tier')
      const hasTierParam = t === 'pro' || t === 'extra' || t === 'lite'
      if (hasTierParam) setFormTier(t)
      if (window.location.hash === '#kirim-rules') {
        setTimeout(() => formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100)
      }
      /* Sesi login: isi email otomatis + tier ikut status PRO. ?tier di URL
         tetap menang (dipakai checkout Tes Tambahan). Gagal baca sesi =
         halaman tetap jalan sebagai tamu (form memang tidak butuh login). */
      ;(async () => {
        try {
          const supabase = await getClientBrowserAsync()
          const session = supabase ? (await supabase.auth.getSession()).data.session : null
          const email = session?.user?.email || ''
          if (!email) return
          setIsLoggedIn(true)
          setFormEmail((prev) => prev || email)
          if (hasTierParam) return
          const q = await fetch('/api/user/ai-quota', { credentials: 'include' }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
          if (q?.isPro) setFormTier('pro')
        } catch { /* abaikan — tamu tetap bisa isi form manual */ }
      })()
    } catch { /* abaikan */ }
  }, [])

  const scrollToForm = (tier: 'lite' | 'pro' | 'extra') => {
    setFormTier(tier)
    setTimeout(() => formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
  }

  const submitRules = async (e?: React.FormEvent, rulesOverride?: string) => {
    e?.preventDefault()
    if (formStatus === 'sending') return
    setFormStatus('sending')
    setFormMsg('')
    setAiCheck(null)
    try {
      const res = await fetch('/api/backtest-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: formEmail, tier: formTier, rules: rulesOverride ?? formRules, orderRef: formOrderRef }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) {
        setFormStatus('error')
        // GATE GEMINI (30 Nov 2026): 422 = rules kurang — tampilkan yang
        // kurang, form TIDAK dikosongkan supaya user bisa langsung perbaiki.
        if (Array.isArray(data.kurang) && data.kurang.length > 0) {
          if (data.aiCheck) setAiCheck(data.aiCheck)
          setFormMsg(`Rules belum lengkap — yang kurang: ${data.kurang.join(', ')}. Lengkapi di form lalu kirim lagi.`)
        } else {
          setFormMsg(data.error || 'Gagal mengirim. Coba lagi.')
        }
        return
      }
      setFormStatus('done')
      setFormMsg(data.message || 'Rules diterima!')
      if (data.aiCheck) setAiCheck(data.aiCheck)
    } catch {
      setFormStatus('error')
      setFormMsg('Gagal mengirim. Periksa koneksi lalu coba lagi.')
    }
  }

  const sendChat = async (e?: React.FormEvent) => {
    e?.preventDefault()
    const text = chatInput.trim()
    if (!text || chatSending) return
    if (!formEmail.includes('@')) {
      setChatMsgs((prev) => [...prev, { role: 'user', text }, { role: 'assistant', text: isEnglish ? 'Please fill in your email above first, so your report can be sent later.' : 'Isi email kamu dulu di atas ya, biar laporannya bisa dikirim nanti.' }])
      setChatInput('')
      return
    }
    const nextMsgs = [...chatMsgs, { role: 'user' as const, text }]
    setChatMsgs(nextMsgs)
    setChatInput('')
    setChatSending(true)
    try {
      const res = await fetch('/api/backtest-chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: formEmail, messages: nextMsgs }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.reply) {
        setChatMsgs((prev) => [...prev, { role: 'assistant', text: data.error || 'Gemini lagi tidak tersedia. Coba lagi sebentar.' }])
        return
      }
      setChatMsgs((prev) => [...prev, { role: 'assistant', text: data.reply }])
      if (data.lengkap && data.terstruktur) setChatDone(data.terstruktur)
      else setChatDone(null)
    } catch {
      setChatMsgs((prev) => [...prev, { role: 'assistant', text: 'Gagal mengirim. Periksa koneksi lalu coba lagi.' }])
    } finally {
      setChatSending(false)
    }
  }

  // Kirim rules hasil chat lewat jalur form biasa (gate 422 tetap berlaku).
  const submitChatRules = () => {
    if (!chatDone) return
    const lines = [
      `Pair: ${chatDone.pair || '-'}`,
      `Timeframe: ${chatDone.timeframe || '-'}`,
      `Entry: ${chatDone.entry || '-'}`,
      `Stop loss: ${chatDone.stopLoss || '-'}`,
      `Take profit: ${chatDone.takeProfit || '-'}`,
      `Risk per trade: ${chatDone.riskPerTrade || '-'}`,
      chatDone.extra ? `Extra: ${chatDone.extra}` : null,
    ].filter(Boolean).join('\n')
    setFormRules(lines)
    void submitRules(undefined, lines)
  }

  const fadeInUp = {
    hidden: { opacity: 0, y: 30 },
    visible: { opacity: 1, y: 0 },
  }
  const staggerContainer = {
    hidden: { opacity: 0 },
    visible: { opacity: 1, transition: { staggerChildren: 0.1 } },
  }

  const steps = [
    {
      n: '1',
      icon: Sparkles,
      title: isEnglish ? 'Subscribe to PRO' : 'Langganan PRO',
      body: isEnglish
        ? 'Rp35K/month. Every PRO member gets 2 backtests a month — a fair quota, because each test runs a full backtest on our server.'
        : 'Rp35K/bulan. Setiap member PRO dapat 2 backtest per bulan — jatah yang wajar, karena tiap tes menjalankan backtest penuh di server kami.',
    },
    {
      n: '2',
      icon: Send,
      title: isEnglish ? 'Send your strategy rules' : 'Kirim rules strategi kamu',
      body: isEnglish
        ? 'Entry, stop loss, take profit, pair, timeframe, and risk per trade — through the AI form below. The clearer your rules, the more accurate the test.'
        : 'Entry, stop loss, take profit, pair, timeframe, dan risk per trade — lewat form AI di bawah. Makin jelas rules-nya, makin akurat tesnya.',
    },
    {
      n: '3',
      icon: FileText,
      title: isEnglish ? 'Full report in minutes' : 'Terima laporan lengkap dalam beberapa menit',
      body: isEnglish
        ? 'Win rate, profit factor, net result, max drawdown, equity curve — and an honest verdict: worth testing live, or a myth.'
        : 'Win rate, profit factor, net, max drawdown, equity curve — plus verdict jujur: layak diuji live, atau cuma mitos.',
    },
  ]

  const reportStats = [
    { label: isEnglish ? 'Win rate' : 'Win rate', value: '64,54%', sub: '202 menang / 111 kalah' },
    { label: 'Profit factor', value: '1,609', sub: '313 trade · 8,7/bln' },
    { label: isEnglish ? 'Net (3 years)' : 'Net (3 tahun)', value: '+$1.114,19', sub: '+44,57% dari $2.500' },
    { label: isEnglish ? 'Max drawdown' : 'Max drawdown', value: '5,34%', sub: 'MTM 5,69% · daily max 1,49%' },
    { label: isEnglish ? 'Avg win / loss' : 'Rata-rata menang / kalah', value: '$14,57 / −$16,47', sub: isEnglish ? 'Avg hold 6,9 bar' : 'Rata-rata hold 6,9 bar' },
    { label: isEnglish ? 'Final equity' : 'Ekuitas akhir', value: '$3.614,25', sub: 'dari $2.500' },
  ]

  const tiers = [
    {
      name: 'Lite',
      price: isEnglish ? 'FREE' : 'GRATIS',
      priceSub: isEnglish ? '1× per person · no subscription' : '1× per orang · tanpa langganan',
      desc: isEnglish
        ? 'Try before you subscribe — a quick read on whether your strategy is even in the right ballpark.'
        : 'Coba dulu sebelum langganan — gambaran cepat apakah strategimu masuk akal atau tidak.',
      features: [
        'Win rate',
        'Profit factor',
        'Net (3 tahun)',
        isEnglish ? 'XAUUSD H1 · 3 years of data' : 'XAUUSD H1 · data 3 tahun',
        isEnglish ? 'No equity curve · no stress test' : 'Tanpa equity curve · tanpa stress test',
      ],
      cta: isEnglish ? 'Try Lite free' : 'Coba Lite gratis',
      href: null as string | null,
      popular: false,
    },
    {
      name: 'PRO',
      price: 'Rp35K',
      priceSub: isEnglish ? '/month · 2 backtests/month' : '/bulan · 2 backtest/bulan',
      desc: isEnglish
        ? 'The full backtest service, inside your PRO subscription — plus everything else PRO already includes.'
        : 'Jasa backtest lengkap, di dalam langganan PRO — plus semua yang sudah ada di PRO.',
      features: [
        isEnglish ? '2 backtests per month (full report)' : '2 backtest per bulan (laporan lengkap)',
        isEnglish ? 'First backtest FREE — first 50 PRO signups only' : 'Backtest pertama GRATIS — 50 pendaftar PRO pertama',
        isEnglish ? '1 pair · XAUUSD H1 · Dukascopy data, 3 years' : '1 pair · XAUUSD H1 · data Dukascopy 3 tahun',
        'Win rate · Profit factor · Net',
        isEnglish ? 'Max drawdown + equity curve' : 'Max drawdown + equity curve',
        isEnglish ? 'Honest verdict + all PRO features' : 'Verdict jujur + semua fitur PRO',
      ],
      cta: isEnglish ? 'Subscribe PRO' : 'Langganan PRO',
      href: '/auth/checkout?plan=PRO_30_DAYS',
      popular: true,
    },
    {
      name: isEnglish ? 'Extra Test' : 'Tes Tambahan',
      price: 'Rp75.000',
      priceSub: isEnglish ? 'per test · beyond PRO quota' : 'per tes · di luar jatah PRO',
      desc: isEnglish
        ? 'Used up your 2 monthly tests? One more full report, same format as PRO. Pay via Midtrans, then send your rules through the AI form below.'
        : 'Jatah 2 tes bulanan sudah habis? Satu laporan lengkap lagi, format sama seperti PRO. Bayar via Midtrans, lalu kirim rules lewat form AI di bawah.',
      features: [
        isEnglish ? 'Full report (same as PRO)' : 'Laporan lengkap (sama seperti PRO)',
        isEnglish ? '1 pair · XAUUSD H1 · 3 years of data' : '1 pair · XAUUSD H1 · data 3 tahun',
        'Win rate · Profit factor · Net',
        isEnglish ? 'Max drawdown + equity curve' : 'Max drawdown + equity curve',
        isEnglish ? 'Honest verdict' : 'Verdict jujur',
      ],
      cta: isEnglish ? 'Order extra test' : 'Order tes tambahan',
      href: '/auth/checkout?plan=BACKTEST_EXTRA',
      popular: false,
    },
  ]

  const faqs = [
    {
      q: isEnglish ? 'How many backtests do PRO members get?' : 'Member PRO dapat berapa backtest?',
      a: isEnglish
        ? '2 full backtests per month, every month you stay subscribed. The quota is fair on purpose — each test runs a full backtest on our server, so it cannot be unlimited.'
        : '2 backtest lengkap per bulan, selama kamu berlangganan. Jatah ini sengaja dibatasi — tiap tes menjalankan backtest penuh di server kami, jadi tidak bisa unlimited.',
    },
    {
      q: isEnglish ? 'What if I need more than 2 tests a month?' : 'Kalau butuh lebih dari 2 tes sebulan?',
      a: isEnglish
        ? 'Extra tests are Rp75,000 each, same full report as PRO. Just send your rules through the AI form below and pick "Extra Test".'
        : 'Tes tambahan Rp75.000 per tes, laporan lengkap sama seperti PRO. Tinggal kirim rules lewat form AI di bawah dan pilih "Tes Tambahan".',
    },
    {
      q: isEnglish ? 'What does the free Lite test include?' : 'Tes Lite gratis dapat apa?',
      a: isEnglish
        ? 'One free test per person, no subscription needed: win rate, profit factor, and net result. No equity curve and no stress test — those come with PRO.'
        : 'Satu tes gratis per orang, tanpa langganan: win rate, profit factor, dan net. Tanpa equity curve dan tanpa stress test — itu ada di PRO.',
    },
    {
      q: isEnglish ? 'How long does it take?' : 'Berapa lama?',
      a: isEnglish
        ? 'A few minutes after your rules are confirmed. The test runs automatically — the engine runs and your report is emailed right away.'
        : 'Beberapa menit setelah rules kamu dikonfirmasi. Tesnya otomatis — engine jalan dan laporan langsung dikirim via email.',
    },
    {
      q: isEnglish ? 'What data do you test on?' : 'Data apa yang dipakai?',
      a: isEnglish
        ? 'Dukascopy XAUUSD H1 (bid), 17,738 bars, 22 Nov 2023 – 20 Nov 2026. Other pairs/timeframes: write them in the form — the AI will check whether they can be tested.'
        : 'Dukascopy XAUUSD H1 (bid), 17.738 bar, 22 Nov 2023 – 20 Nov 2026. Pair/timeframe lain: tulis di form — AI akan mengecek apakah bisa diuji.',
    },
    {
      q: isEnglish ? 'If the backtest is good, will I profit live?' : 'Kalau backtest bagus, pasti profit di live?',
      a: isEnglish
        ? 'No. A backtest is not a guarantee of live results — spread, slippage, and market regime changes can all differ. The report tells you what happened in the past, honestly, so you can decide with open eyes.'
        : 'Tidak. Backtest bukan jaminan hasil live — spread, slippage, dan perubahan rezim pasar bisa beda. Laporan memberi tahu apa yang terjadi di masa lalu, dengan jujur, supaya kamu memutuskan dengan mata terbuka.',
    },
    {
      q: isEnglish ? 'What if my strategy cannot be tested?' : 'Kalau strategiku tidak bisa diuji?',
      a: isEnglish
        ? 'The AI checks your rules first, and we tell you by email before any payment — for example if the rules are ambiguous or need data we do not have. No payment, no test.'
        : 'AI mengecek rules kamu dulu, dan kami kabari via email sebelum ada pembayaran — misalnya kalau rules-nya ambigu atau butuh data yang kami tidak punya. Tidak ada pembayaran, tidak ada tes.',
    },
  ]

  return (
    <div className="min-h-screen flex flex-col bg-[#0f051d] text-white overflow-x-hidden">
      {/* Partikel Background */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden z-10">
        <div className="absolute w-3 h-3 bg-blue-500/40 rounded-full animate-ping" style={{ top: '5%', left: '3%', animationDuration: '3s' }} />
        <div className="absolute w-2 h-2 bg-cyan-400/50 rounded-full animate-pulse" style={{ top: '12%', left: '8%', animationDuration: '4s' }} />
        <div className="absolute w-4 h-4 bg-blue-500/30 rounded-full animate-ping" style={{ top: '8%', left: '15%', animationDuration: '3.5s' }} />
        <div className="absolute w-2 h-2 bg-cyan-300/60 rounded-full animate-pulse" style={{ top: '18%', left: '20%', animationDuration: '2.5s' }} />
      </div>

      {/* Navigation */}
      <nav className="fixed top-0 left-0 right-0 z-50 backdrop-blur-xl bg-[#0f051d]/80 border-b border-white/[0.08]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between h-16">
            <div className="flex items-center gap-3">
              <Image src="/logo.png" alt="LuxTradee Logo" width={40} height={40} className="object-contain" />
              <Link prefetch={false} href="/" className="text-xl font-extrabold bg-gradient-to-r from-white via-cyan-200 to-cyan-400 bg-clip-text text-transparent">
                LuxTradee
              </Link>
            </div>
            <div className="hidden md:flex items-center gap-8">
              {[
                { key: 'home', label: isEnglish ? 'Home' : 'Beranda', href: '/' },
                { key: 'uji', label: isEnglish ? 'Backtest Service' : 'Uji Strategi', href: '/uji-strategi' },
                { key: 'blog', label: 'Blog', href: '/blog' },
                { key: 'about', label: 'About', href: '/about' },
                { key: 'contact', label: isEnglish ? 'Contact' : 'Kontak', href: '/contact' },
              ].map((item) => (
                <Link
                  prefetch={false}
                  key={item.key}
                  href={item.href}
                  className={`text-sm transition-all duration-300 font-medium relative group ${item.key === 'uji' ? 'text-cyan-300' : 'text-white/60 hover:text-white hover:text-cyan-300'}`}
                >
                  {item.label}
                  <span className={`absolute -bottom-1 left-0 h-0.5 bg-gradient-to-r from-blue-500 to-blue-500 transition-all duration-300 ${item.key === 'uji' ? 'w-full' : 'w-0 group-hover:w-full'}`} />
                </Link>
              ))}
            </div>
            <div className="flex items-center gap-3">
              <LanguageSwitcher />
              {isLoggedIn ? (
                /* Sudah login: jangan tampilkan Masuk/Daftar lagi (keluhan Bos
                   30 Nov: "disuruh login lagi") — langsung ke Dashboard. */
                <Link prefetch={false} href="/dashboard">
                  <motion.div whileHover={{ scale: 1.05 }} whileTap={{ scale: 0.98 }}>
                    <Button className="h-10 px-6 bg-gradient-to-r from-blue-500 to-blue-600 hover:from-blue-600 hover:to-blue-700 text-white font-extrabold shadow-lg shadow-blue-500/30 transition-all duration-300 backdrop-blur-sm">
                      {isEnglish ? 'Dashboard' : 'Dashboard'}
                      <ArrowRight className="w-4 h-4 ml-2" />
                    </Button>
                  </motion.div>
                </Link>
              ) : (
                <>
                  <Link prefetch={false} href="/auth/login">
                    <Button variant="ghost" className="text-white/70 hover:text-white hover:bg-white/10 transition-all duration-300 font-semibold backdrop-blur-sm">
                      {isEnglish ? 'Login' : 'Masuk'}
                    </Button>
                  </Link>
                  <Link prefetch={false} href="/auth/signup">
                    <motion.div whileHover={{ scale: 1.05 }} whileTap={{ scale: 0.98 }}>
                      <Button className="h-10 px-6 bg-gradient-to-r from-blue-500 to-blue-600 hover:from-blue-600 hover:to-blue-700 text-white font-extrabold shadow-lg shadow-blue-500/30 transition-all duration-300 backdrop-blur-sm">
                        {isEnglish ? 'Sign Up' : 'Daftar'}
                        <ArrowRight className="w-4 h-4 ml-2" />
                      </Button>
                    </motion.div>
                  </Link>
                </>
              )}
            </div>
          </div>
        </div>
      </nav>

      <section id="kirim-rules" ref={formRef} className="pt-32 pb-16 px-4 sm:px-6 lg:px-8 scroll-mt-24">
        <div className="max-w-4xl mx-auto">
          <motion.div initial="hidden" whileInView="visible" viewport={{ once: true }} variants={staggerContainer}>
            <motion.div variants={fadeInUp}>
              <Card className="backdrop-blur-xl bg-white/[0.03] border border-white/[0.08] p-8 sm:p-10">
                <h2 className="text-2xl sm:text-3xl font-extrabold text-white mb-2 flex items-center gap-3">
                  <Brain className="w-7 h-7 text-cyan-400" />
                  {isEnglish ? 'Send your rules to the AI' : 'Kirim rules ke AI'}
                </h2>
                <p className="text-white/60 leading-relaxed mb-8">
                  {isEnglish
                    ? 'The AI reads your rules first — if anything is unclear, it tells you right away. Then the test runs automatically and your full report arrives by email within minutes.'
                    : 'AI membaca rules kamu dulu — kalau ada yang kurang jelas, langsung dikasih tahu. Lalu tes dijalankan otomatis dan laporan lengkap dikirim via email dalam beberapa menit.'}
                </p>
                {formStatus === 'done' ? (
                  <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-6 text-center">
                    <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto mb-3" />
                    <p className="text-white font-bold mb-2">{formMsg}</p>
                    {aiCheck && (
                      <p className={`text-sm leading-relaxed ${aiCheck.lengkap ? 'text-emerald-300' : 'text-amber-300'}`}>
                        {aiCheck.lengkap
                          ? (isEnglish ? 'AI check: your rules are complete.' : 'Cek AI: rules kamu sudah lengkap.')
                          : (isEnglish
                            ? `AI check: unclear in: ${aiCheck.kurang.join(', ') || '—'}. Still submitted — we will confirm by email before the test runs.`
                            : `Cek AI: kurang jelas di: ${aiCheck.kurang.join(', ') || '—'}. Tetap terkirim — kami konfirmasi via email sebelum tes jalan.`)}
                        {aiCheck.catatan ? ` ${aiCheck.catatan}` : ''}
                      </p>
                    )}
                    <Button
                      onClick={() => { setFormStatus('idle'); setFormRules(''); setFormOrderRef(''); setAiCheck(null); setFormMsg(''); setChatDone(null); setChatMsgs([]) }}
                      className="mt-5 h-11 px-6 bg-white/10 hover:bg-white/15 text-white font-bold"
                    >
                      {isEnglish ? 'Send another ruleset' : 'Kirim rules lain'}
                    </Button>
                  </div>
                ) : (
                  <>
                    {/* Chat Gemini — susun strategi bareng AI (30 Nov 2026) */}
                    <div className="rounded-2xl border border-cyan-400/20 bg-cyan-400/[0.04] p-5 sm:p-6 mb-6">
                      <h3 className="text-lg font-extrabold text-white flex items-center gap-2 mb-1">
                        <Sparkles className="w-5 h-5 text-cyan-400" />
                        {isEnglish ? 'Chat with Gemini — build your strategy together' : 'Ngobrol sama Gemini — susun strategimu bareng'}
                      </h3>
                      <p className="text-sm text-white/50 leading-relaxed mb-4">
                        {isEnglish
                          ? 'Tell me your strategy in your own words. I will ask for anything missing, one at a time, until it is complete — then send it for testing.'
                          : 'Ceritain strategimu dengan bahasamu sendiri. Aku akan nanya yang kurang, satu-satu, sampai lengkap — baru kamu kirim buat diuji.'}
                      </p>
                      <div className="mb-3">
                        <input
                          type="email"
                          value={formEmail}
                          onChange={(e) => setFormEmail(e.target.value)}
                          placeholder="nama@email.com"
                          aria-label="Email"
                          className="w-full bg-black/30 border border-white/10 rounded-xl px-4 py-2.5 text-white placeholder:text-white/30 text-sm focus:outline-none focus:border-cyan-400"
                        />
                      </div>
                      <div className="space-y-3 max-h-72 overflow-y-auto pr-1 mb-4">
                        {chatMsgs.length === 0 && (
                          <div className="rounded-xl bg-white/5 border border-white/10 px-4 py-3 text-sm text-white/70 leading-relaxed">
                            {isEnglish
                              ? 'Hi! What strategy do you want to test? For example: "Buy XAUUSD when EMA 9 crosses above EMA 21 on H1."'
                              : 'Halo! Strategi apa yang mau kamu uji? Contoh: "Buy XAUUSD saat EMA 9 cross di atas EMA 21 di H1."'}
                          </div>
                        )}
                        {chatMsgs.map((m, i) => (
                          <div key={i} className={`rounded-xl px-4 py-3 text-sm leading-relaxed ${m.role === 'user' ? 'bg-blue-500/20 border border-blue-500/30 text-white ml-8' : 'bg-white/5 border border-white/10 text-white/80 mr-8'}`}>
                            {m.text}
                          </div>
                        ))}
                        {chatSending && (
                          <div className="rounded-xl bg-white/5 border border-white/10 px-4 py-3 text-sm text-white/50 mr-8">Gemini lagi ngetik…</div>
                        )}
                        <div ref={chatEndRef} />
                      </div>
                      {chatDone && (
                        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-4 mb-4">
                          <p className="text-sm font-bold text-emerald-300 mb-2">{isEnglish ? 'Your strategy is complete:' : 'Strategimu sudah lengkap:'}</p>
                          <ul className="text-sm text-white/70 space-y-1 mb-3">
                            <li>Pair: {chatDone.pair || '-'}</li>
                            <li>Timeframe: {chatDone.timeframe || '-'}</li>
                            <li>Entry: {chatDone.entry || '-'}</li>
                            <li>Stop loss: {chatDone.stopLoss || '-'}</li>
                            <li>Take profit: {chatDone.takeProfit || '-'}</li>
                            <li>Risk: {chatDone.riskPerTrade || '-'}</li>
                            {chatDone.extra && <li>Extra: {chatDone.extra}</li>}
                          </ul>
                          <Button type="button" onClick={submitChatRules} disabled={formStatus === 'sending'} className="h-11 px-6 bg-gradient-to-r from-emerald-500 to-emerald-600 hover:from-emerald-600 hover:to-emerald-700 text-white font-extrabold disabled:opacity-50">
                            <Send className="w-4 h-4 mr-2" />
                            {isEnglish ? 'Send these rules for testing' : 'Kirim rules ini buat diuji'}
                          </Button>
                        </div>
                      )}
                      <form onSubmit={sendChat} className="flex gap-2">
                        <input
                          type="text"
                          value={chatInput}
                          onChange={(e) => setChatInput(e.target.value)}
                          placeholder={isEnglish ? 'Type your strategy…' : 'Tulis strategimu…'}
                          className="flex-1 min-w-0 bg-black/30 border border-white/10 rounded-xl px-4 py-3 text-white placeholder:text-white/30 focus:outline-none focus:border-cyan-400"
                        />
                        <Button type="submit" disabled={chatSending || !chatInput.trim()} className="h-12 px-5 bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-600 hover:to-blue-700 text-white font-extrabold disabled:opacity-50">
                          <Send className="w-4 h-4" />
                        </Button>
                      </form>
                    </div>
                    <form onSubmit={submitRules} noValidate className="space-y-5">
                    <div>
                      <label className="block text-sm font-bold text-white/80 mb-2">{isEnglish ? 'Test type' : 'Jenis tes'}</label>
                      <div className="flex flex-wrap gap-2">
                        {([
                          { id: 'lite', label: isEnglish ? 'Lite — Free 1×' : 'Lite — Gratis 1×' },
                          { id: 'pro', label: isEnglish ? 'PRO — monthly quota' : 'PRO — jatah bulanan' },
                          { id: 'extra', label: isEnglish ? 'Extra Test — Rp75,000' : 'Tes Tambahan — Rp75.000' },
                        ] as const).map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => setFormTier(t.id)}
                            className={`px-4 py-2 rounded-full text-sm font-bold transition-colors ${formTier === t.id ? 'bg-blue-500 text-white shadow-lg shadow-blue-500/30' : 'bg-white/5 text-white/60 hover:bg-white/10 border border-white/10'}`}
                          >
                            {t.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <label htmlFor="br-email" className="block text-sm font-bold text-white/80 mb-2">Email {isEnglish ? '(your report goes here)' : '(laporan dikirim ke sini)'}</label>
                      <input
                        id="br-email"
                        type="email"
                        required
                        value={formEmail}
                        onChange={(e) => setFormEmail(e.target.value)}
                        placeholder="nama@email.com"
                        className="w-full bg-black/30 border border-white/10 rounded-xl px-4 py-3 text-white placeholder:text-white/30 focus:outline-none focus:border-cyan-400"
                      />
                    </div>
                    {(formTier === 'pro' || formTier === 'extra') && (
                      <div>
                        <label htmlFor="br-order" className="block text-sm font-bold text-white/80 mb-2">{isEnglish ? 'Order ref (optional)' : 'Kode order (opsional)'}</label>
                        <input
                          id="br-order"
                          type="text"
                          value={formOrderRef}
                          onChange={(e) => setFormOrderRef(e.target.value)}
                          placeholder={isEnglish ? 'Midtrans order ID or checkout email' : 'Kode order Midtrans atau email saat checkout'}
                          className="w-full bg-black/30 border border-white/10 rounded-xl px-4 py-3 text-white placeholder:text-white/30 focus:outline-none focus:border-cyan-400"
                        />
                      </div>
                    )}
                    <div>
                      <label htmlFor="br-rules" className="block text-sm font-bold text-white/80 mb-2">{isEnglish ? 'Strategy rules' : 'Rules strategi'}</label>
                      <textarea
                        id="br-rules"
                        required
                        rows={9}
                        value={formRules}
                        onChange={(e) => setFormRules(e.target.value)}
                        placeholder={rulesTemplate}
                        className="w-full bg-black/30 border border-white/10 rounded-xl px-4 py-3 text-white placeholder:text-white/30 font-mono text-sm leading-relaxed focus:outline-none focus:border-cyan-400"
                      />
                    </div>
                    {formStatus === 'error' && (
                      <p className="text-sm text-red-400 font-medium flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0" /> {formMsg}
                      </p>
                    )}
                    <Button
                      type="submit"
                      disabled={formStatus === 'sending'}
                      className="h-12 px-8 bg-gradient-to-r from-blue-500 to-blue-600 hover:from-blue-600 hover:to-blue-700 text-white font-extrabold shadow-lg shadow-blue-500/30 transition-all duration-300 disabled:opacity-50"
                    >
                      <Brain className="w-4 h-4 mr-2" />
                      {formStatus === 'sending'
                        ? (isEnglish ? 'Sending to AI…' : 'Mengirim ke AI…')
                        : (isEnglish ? 'Send my rules to the AI' : 'Kirim rules ke AI')}
                    </Button>
                  </form>
                  </>
                )}
              </Card>
            </motion.div>
          </motion.div>
        </div>
      </section>

      {/* Hero */}
      <section className="pt-16 pb-16 px-4 sm:px-6 lg:px-8">
        <div className="max-w-4xl mx-auto text-center">
          <motion.div initial="hidden" animate="visible" variants={staggerContainer}>
            <motion.div variants={fadeInUp}>
              <Badge className="bg-blue-500/20 text-cyan-300 border-blue-500/30 mb-6">
                <FlaskConical className="w-3.5 h-3.5 mr-2" />
                {isEnglish ? 'Backtest Service' : 'Jasa Backtest'}
              </Badge>
              <h1 className="text-5xl sm:text-6xl lg:text-7xl font-extrabold mb-6 leading-tight tracking-tight">
                <span className="bg-gradient-to-r from-white to-cyan-400 bg-clip-text text-transparent">
                  {isEnglish ? 'Test Your Strategy' : 'Uji Strategimu'}
                </span>
                <br />
                <span className="bg-gradient-to-r from-cyan-400 to-blue-400 bg-clip-text text-transparent">
                  {isEnglish ? 'Before Real Money Is at Stake' : 'Sebelum Uang Beneran Jadi Taruhan'}
                </span>
              </h1>
              <p className="text-xl sm:text-2xl text-white/60 max-w-3xl mx-auto mb-10 leading-relaxed font-light">
                {isEnglish
                  ? 'A PRO benefit: 2 backtests a month. Send your strategy rules, we test them on 3 years of gold data (17,738 Dukascopy bars, 2023–2026) and send back a full report — win rate, profit factor, drawdown, and an honest verdict.'
                  : 'Benefit member PRO: 2 backtest per bulan. Kirim rules strategimu, kami uji di data emas 3 tahun (17.738 bar Dukascopy, 2023–2026) dan kirim laporan lengkap — win rate, profit factor, drawdown, sampai verdict jujur.'}
              </p>
              <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
                <Link prefetch={false} href="/auth/checkout?plan=PRO_30_DAYS">
                  <motion.div whileHover={{ scale: 1.05 }} whileTap={{ scale: 0.98 }}>
                    <Button className="h-14 px-8 text-lg bg-gradient-to-r from-blue-500 to-blue-600 hover:from-blue-600 hover:to-blue-700 text-white font-extrabold shadow-lg shadow-blue-500/30 hover:shadow-[0_0_40px_rgba(59,130,246,0.5)] transition-all duration-300">
                      <Sparkles className="w-5 h-5 mr-2" />
                      {isEnglish ? 'Subscribe PRO — Rp35K/month' : 'Langganan PRO — Rp35K/bulan'}
                    </Button>
                  </motion.div>
                </Link>
                <a href="#contoh-laporan">
                  <Button variant="outline" className="h-14 px-8 text-lg border-white/15 text-white/80 hover:bg-white/10 hover:text-white font-bold">
                    {isEnglish ? 'See a sample report' : 'Lihat contoh laporan'}
                    <ChevronDown className="w-5 h-5 ml-2" />
                  </Button>
                </a>
              </div>
              <p className="mt-6 text-sm text-white/40 flex items-center justify-center gap-2">
                <Clock className="w-4 h-4" />
                {isEnglish ? '2 backtests/month for PRO members · Report in minutes · 1× Lite test free, no subscription' : '2 backtest/bulan untuk member PRO · Laporan dalam beberapa menit · 1× tes Lite gratis, tanpa langganan'}
              </p>
            </motion.div>
          </motion.div>
        </div>
      </section>

      {/* Cara kerja — 3 langkah */}
      <section className="py-16 px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto">
          <motion.div initial="hidden" whileInView="visible" viewport={{ once: true }} variants={staggerContainer}>
            <motion.div variants={fadeInUp} className="text-center mb-12">
              <Badge className="bg-cyan-500/15 text-cyan-300 border-cyan-500/30 mb-4">
                {isEnglish ? 'How it works' : 'Cara kerja'}
              </Badge>
              <h2 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold">
                <span className="text-white">{isEnglish ? 'Three Steps, ' : 'Tiga Langkah, '}</span>
                <span className="bg-gradient-to-r from-cyan-400 to-blue-400 bg-clip-text text-transparent">
                  {isEnglish ? 'No Guesswork' : 'Tanpa Tebak-tebakan'}
                </span>
              </h2>
            </motion.div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {steps.map((step) => (
                <motion.div key={step.n} variants={fadeInUp} whileHover={{ y: -4 }} transition={{ duration: 0.3 }}>
                  <Card className="h-full backdrop-blur-xl bg-white/[0.03] border border-white/[0.08] hover:border-blue-500/30 hover:shadow-[0_0_40px_rgba(59,130,246,0.2)] transition-all duration-300 p-8">
                    <div className="flex items-center gap-4 mb-5">
                      <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-blue-500 to-blue-600 flex items-center justify-center shadow-lg shadow-blue-500/30">
                        <step.icon className="w-6 h-6 text-white" />
                      </div>
                      <span className="text-4xl font-extrabold text-white/15">{step.n}</span>
                    </div>
                    <h3 className="text-xl font-extrabold text-white mb-3">{step.title}</h3>
                    <p className="text-white/60 text-sm leading-relaxed">{step.body}</p>
                  </Card>
                </motion.div>
              ))}
            </div>
          </motion.div>
        </div>
      </section>

      {/* Contoh laporan */}
      <section id="contoh-laporan" className="py-16 px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto">
          <motion.div initial="hidden" whileInView="visible" viewport={{ once: true }} variants={staggerContainer}>
            <motion.div variants={fadeInUp} className="text-center mb-10">
              <Badge className="bg-blue-500/20 text-cyan-300 border-blue-500/30 mb-4">
                <BarChart3 className="w-3.5 h-3.5 mr-2" />
                {isEnglish ? 'Sample report' : 'Contoh laporan'}
              </Badge>
              <h2 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold mb-4">
                <span className="text-white">{isEnglish ? 'This Is What You Receive' : 'Ini yang Kamu Terima'}</span>
              </h2>
              <p className="text-white/60 max-w-2xl mx-auto leading-relaxed">
                {isEnglish
                  ? 'A real report from our own strategy (v11 Close, $2,500 account). Every number below comes from an actual backtest — nothing made up.'
                  : 'Laporan asli dari strategi kami sendiri (v11 Close, akun $2.500). Semua angka di bawah ini dari backtest beneran — bukan karangan.'}
              </p>
            </motion.div>

            <motion.div variants={fadeInUp}>
              <Card className="backdrop-blur-xl bg-white/[0.03] border border-cyan-500/20 overflow-hidden">
                <div className="p-6 sm:p-8 border-b border-white/[0.08] flex flex-col sm:flex-row sm:items-center gap-4">
                  <div className="flex-1">
                    <div className="flex items-center gap-3 mb-2">
                      <h3 className="text-2xl font-extrabold text-white">
                        {isEnglish ? 'Strategy v11 Close' : 'Strategi v11 Close'}
                      </h3>
                      <Badge className="bg-emerald-500/15 text-emerald-300 border-emerald-500/30">
                        <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                        {isEnglish ? 'VERDICT: VIABLE' : 'VERDICT: LAYAK'}
                      </Badge>
                    </div>
                    <p className="text-white/50 text-sm">
                      {isEnglish
                        ? 'Account $2,500 · SL $30 / TP $40 · Risk 1.8% · Break-even + 1 loss/day · Entry at candle close'
                        : 'Akun $2.500 · SL $30 / TP $40 · Risk 1,8% · Break-even + 1 loss/hari · Entry di close candle'}
                    </p>
                  </div>
                  <Badge variant="outline" className="text-xs border-white/10 text-white/50 self-start sm:self-auto">
                    XAUUSD H1 · 2023–2026
                  </Badge>
                </div>

                <div className="p-6 sm:p-8">
                  {/* Stat grid */}
                  <div className="grid grid-cols-2 lg:grid-cols-3 gap-4 mb-8">
                    {reportStats.map((s) => (
                      <div key={s.label} className="rounded-xl bg-white/[0.04] border border-white/[0.06] p-5">
                        <p className="text-white/45 text-xs font-medium mb-1">{s.label}</p>
                        <p className="text-2xl font-extrabold text-white">{s.value}</p>
                        <p className="text-white/40 text-xs mt-1">{s.sub}</p>
                      </div>
                    ))}
                  </div>

                  {/* Equity curve */}
                  <div className="rounded-xl bg-white/[0.04] border border-white/[0.06] p-5 mb-6">
                    <div className="flex items-center justify-between mb-3">
                      <p className="text-white/70 text-sm font-bold flex items-center gap-2">
                        <TrendingUp className="w-4 h-4 text-cyan-400" />
                        {isEnglish ? 'Equity curve — $2,500 → $3,614' : 'Kurva ekuitas — $2.500 → $3.614'}
                      </p>
                      <span className="text-emerald-300 text-sm font-bold">+44,57%</span>
                    </div>
                    <svg viewBox="0 0 600 200" className="w-full h-auto" role="img" aria-label={isEnglish ? 'Equity curve of strategy v11 Close, rising from $2,500 to $3,614 over three years' : 'Kurva ekuitas strategi v11 Close, naik dari $2.500 ke $3.614 selama tiga tahun'}>
                      <defs>
                        <linearGradient id="eqFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#22d3ee" stopOpacity="0.35" />
                          <stop offset="100%" stopColor="#22d3ee" stopOpacity="0" />
                        </linearGradient>
                      </defs>
                      <line x1="12" y1="174.5" x2="588" y2="174.5" stroke="#ffffff" strokeOpacity="0.15" strokeDasharray="4 4" />
                      <polygon points={area} fill="url(#eqFill)" />
                      <polyline points={line} fill="none" stroke="#22d3ee" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
                      <circle cx="12" cy="174.5" r="4" fill="#0f051d" stroke="#22d3ee" strokeWidth="2" />
                      <circle cx="588" cy="23.6" r="4" fill="#0f051d" stroke="#22d3ee" strokeWidth="2" />
                    </svg>
                    <div className="flex justify-between text-white/35 text-xs mt-2">
                      <span>Nov 2023 · $2.500</span>
                      <span>Nov 2026 · $3.614</span>
                    </div>
                  </div>

                  {/* Verdict */}
                  <div className="rounded-xl bg-emerald-500/[0.07] border border-emerald-500/25 p-5">
                    <p className="text-emerald-300 font-extrabold flex items-center gap-2 mb-2">
                      <ShieldCheck className="w-5 h-5" />
                      {isEnglish ? 'Verdict: viable — with notes' : 'Verdict: layak — dengan catatan'}
                    </p>
                    <p className="text-white/65 text-sm leading-relaxed">
                      {isEnglish
                        ? 'Profit factor 1.61 across 313 trades and a 5.34% max drawdown — the edge held for three years. Still needs a forward test before going live, and the 1-loss-a-day rule is what keeps the drawdown small.'
                        : 'Profit factor 1,61 dari 313 trade dan max drawdown 5,34% — edge-nya bertahan tiga tahun. Tetap butuh forward test sebelum live, dan aturan 1-loss-per-hari-lah yang menjaga drawdown tetap kecil.'}
                    </p>
                  </div>
                  <p className="text-white/35 text-xs mt-4">
                    {isEnglish
                      ? 'Data: Dukascopy XAUUSD H1 BID, 17,738 bars, 22 Nov 2023 – 20 Nov 2026. Spread/slippage not modelled — live results will differ.'
                      : 'Data: Dukascopy XAUUSD H1 BID, 17.738 bar, 22 Nov 2023 – 20 Nov 2026. Spread/slippage tidak dimodelkan — hasil live akan berbeda.'}
                  </p>
                </div>
              </Card>
            </motion.div>

            {/* Verdict jujur — FVG */}
            <motion.div variants={fadeInUp} className="mt-6">
              <Card className="backdrop-blur-xl bg-white/[0.03] border border-white/[0.08] p-6 sm:p-8">
                <div className="flex flex-col md:flex-row gap-6 items-start">
                  <div className="w-12 h-12 shrink-0 rounded-xl bg-gradient-to-br from-rose-500 to-orange-500 flex items-center justify-center shadow-lg">
                    <Scale className="w-6 h-6 text-white" />
                  </div>
                  <div className="flex-1">
                    <div className="flex flex-wrap items-center gap-3 mb-2">
                      <h3 className="text-xl font-extrabold text-white">
                        {isEnglish ? 'We also say it when a strategy fails' : 'Kami juga bilang kalau strategimu gagal'}
                      </h3>
                      <Badge className="bg-rose-500/15 text-rose-300 border-rose-500/30">
                        <XCircle className="w-3.5 h-3.5 mr-1" />
                        {isEnglish ? 'VERDICT: MYTH' : 'VERDICT: MITOS'}
                      </Badge>
                    </div>
                    <p className="text-white/60 text-sm leading-relaxed mb-4">
                      {isEnglish
                        ? 'Example: the "FVG always gets filled" myth. We tested 3,534 fair value gaps — 84.1% were touched within 24 bars, but a mirror level (same distance, opposite direction) was reached 84.3% of the time. Same odds. The gap is not a magnet; price just moves. Full fills were only 73.9% — and for gaps ≥ $5, just 63.3%.'
                        : 'Contoh: mitos "FVG selalu terisi". Kami tes 3.534 fair value gap — 84,1% tersentuh dalam 24 bar, tapi level cermin (jarak sama, arah berlawanan) tercapai 84,3%. Peluangnya sama. Gap itu bukan magnet; harga cuma bergerak. Isi penuh cuma 73,9% — dan untuk gap ≥ $5, cuma 63,3%.'}
                    </p>
                    <p className="text-white/45 text-sm leading-relaxed">
                      {isEnglish
                        ? 'If your strategy does not hold up, we say so — we do not dress it up. A "no" now is cheaper than a blown account later.'
                        : 'Kalau strategimu tidak lolos, kami bilang begitu — tidak dibagus-bagusin. Jawaban "tidak" sekarang lebih murah daripada akun yang jebol nanti.'}
                    </p>
                  </div>
                </div>
              </Card>
            </motion.div>
          </motion.div>
        </div>
      </section>

      {/* Harga */}
      <section className="py-16 px-4 sm:px-6 lg:px-8">
        <div className="max-w-7xl mx-auto">
          <motion.div initial="hidden" whileInView="visible" viewport={{ once: true }} variants={staggerContainer}>
            <motion.div variants={fadeInUp} className="text-center mb-12">
              <Badge className="bg-cyan-500/15 text-cyan-300 border-cyan-500/30 mb-4">
                <Sparkles className="w-3.5 h-3.5 mr-2" />
                {isEnglish ? 'Pricing' : 'Harga'}
              </Badge>
              <h2 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold mb-4">
                <span className="text-white">{isEnglish ? 'A PRO Benefit, Not a One-Off' : 'Benefit PRO, Bukan Sekali Beli'}</span>
              </h2>
              <p className="text-white/60 max-w-2xl mx-auto leading-relaxed">
                {isEnglish
                  ? 'Backtesting lives inside PRO (Rp35K/month): 2 full tests a month, every month. Extra tests beyond your quota are Rp75,000 each — and your first Lite test is free.'
                  : 'Backtest tinggal di dalam PRO (Rp35K/bulan): 2 tes lengkap per bulan, tiap bulan. Tes tambahan di luar jatah Rp75.000 per tes — dan tes Lite pertamamu gratis.'}
              </p>
            </motion.div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-stretch">
              {tiers.map((tier) => (
                <motion.div key={tier.name} variants={fadeInUp} whileHover={{ y: -4 }} transition={{ duration: 0.3 }} className="h-full">
                  <Card className={`h-full backdrop-blur-xl p-8 flex flex-col transition-all duration-300 ${tier.popular ? 'bg-gradient-to-b from-blue-500/[0.14] to-cyan-500/[0.06] border-blue-500/40 shadow-[0_0_50px_rgba(59,130,246,0.25)]' : 'bg-white/[0.03] border-white/[0.08] hover:border-blue-500/30'}`}>
                    {tier.popular && (
                      <Badge className="self-start bg-gradient-to-r from-blue-500 to-blue-600 text-white border-0 mb-4">
                        {isEnglish ? 'Most popular' : 'Paling populer'}
                      </Badge>
                    )}
                    <h3 className="text-2xl font-extrabold text-white">{tier.name}</h3>
                    <div className="mt-3 mb-1">
                      <span className="text-4xl font-extrabold bg-gradient-to-r from-white to-cyan-400 bg-clip-text text-transparent">{tier.price}</span>
                      <span className="text-white/40 text-sm ml-2">{tier.priceSub}</span>
                    </div>
                    <p className="text-white/60 text-sm leading-relaxed mb-6">{tier.desc}</p>
                    <ul className="space-y-3 mb-8 flex-1">
                      {tier.features.map((f) => (
                        <li key={f} className="flex items-start gap-2.5 text-sm text-white/70">
                          <CheckCircle2 className="w-5 h-5 text-cyan-400 shrink-0 mt-0.5" />
                          {f}
                        </li>
                      ))}
                    </ul>
                    {tier.href ? (
                      <Link prefetch={false} href={tier.href} className="block">
                        <Button className={`w-full h-12 font-extrabold transition-all duration-300 ${tier.popular ? 'bg-gradient-to-r from-blue-500 to-blue-600 hover:from-blue-600 hover:to-blue-700 text-white shadow-lg shadow-blue-500/30' : 'bg-white/10 hover:bg-white/15 text-white border border-white/10'}`}>
                          <CreditCard className="w-4 h-4 mr-2" />
                          {tier.cta}
                        </Button>
                      </Link>
                    ) : (
                      <button onClick={() => scrollToForm('lite')} className="block w-full">
                        <Button className={`w-full h-12 font-extrabold transition-all duration-300 ${tier.popular ? 'bg-gradient-to-r from-blue-500 to-blue-600 hover:from-blue-600 hover:to-blue-700 text-white shadow-lg shadow-blue-500/30' : 'bg-white/10 hover:bg-white/15 text-white border border-white/10'}`}>
                          <Send className="w-4 h-4 mr-2" />
                          {tier.cta}
                        </Button>
                      </button>
                    )}
                  </Card>
                </motion.div>
              ))}
            </div>
            <motion.p variants={fadeInUp} className="text-center text-white/40 text-sm mt-8 flex items-center justify-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              {isEnglish
                ? 'A backtest is not a guarantee of live results. This report is not financial advice.'
                : 'Backtest bukan jaminan hasil live. Laporan ini bukan saran finansial.'}
            </motion.p>
          </motion.div>
        </div>
      </section>

      {/* Yang perlu dikirim */}
      <section className="py-16 px-4 sm:px-6 lg:px-8">
        <div className="max-w-4xl mx-auto">
          <motion.div initial="hidden" whileInView="visible" viewport={{ once: true }} variants={staggerContainer}>
            <motion.div variants={fadeInUp}>
              <Card className="backdrop-blur-xl bg-white/[0.03] border border-white/[0.08] p-8 sm:p-10">
                <h2 className="text-2xl sm:text-3xl font-extrabold text-white mb-2 flex items-center gap-3">
                  <Target className="w-7 h-7 text-cyan-400" />
                  {isEnglish ? 'What to send us' : 'Yang perlu kamu kirim'}
                </h2>
                <p className="text-white/60 leading-relaxed mb-6">
                  {isEnglish
                    ? 'Copy this checklist into the AI form below and fill it in. The clearer your rules, the more accurate the test.'
                    : 'Salin checklist ini ke form AI di bawah dan isi. Makin jelas rules-nya, makin akurat tesnya.'}
                </p>
                <div className="rounded-xl bg-black/30 border border-white/[0.08] p-5 font-mono text-sm text-white/75 leading-loose whitespace-pre-wrap">
                  {rulesTemplate}
                </div>
                <div className="mt-6">
                  <Button onClick={() => scrollToForm(formTier)} className="h-12 px-6 bg-gradient-to-r from-blue-500 to-blue-600 hover:from-blue-600 hover:to-blue-700 text-white font-extrabold shadow-lg shadow-blue-500/30 transition-all duration-300">
                    <Brain className="w-4 h-4 mr-2" />
                    {isEnglish ? 'Send my rules to the AI' : 'Kirim rules ke AI'}
                  </Button>
                </div>
              </Card>
            </motion.div>
          </motion.div>
        </div>
      </section>

      {/* Kirim rules ke AI — ganti WA pribadi Bos (29 Nov 2026) */}

      {/* FAQ */}
      <section className="py-16 px-4 sm:px-6 lg:px-8">
        <div className="max-w-4xl mx-auto">
          <motion.div initial="hidden" whileInView="visible" viewport={{ once: true }} variants={staggerContainer}>
            <motion.div variants={fadeInUp} className="text-center mb-10">
              <h2 className="text-3xl sm:text-4xl font-extrabold text-white">
                {isEnglish ? 'Questions, Answered' : 'Pertanyaan yang Sering Ditanya'}
              </h2>
            </motion.div>
            <div className="space-y-4">
              {faqs.map((faq) => (
                <motion.div key={faq.q} variants={fadeInUp}>
                  <Card className="backdrop-blur-xl bg-white/[0.03] border border-white/[0.08] p-6">
                    <h3 className="text-lg font-extrabold text-white mb-2">{faq.q}</h3>
                    <p className="text-white/60 text-sm leading-relaxed">{faq.a}</p>
                  </Card>
                </motion.div>
              ))}
            </div>
          </motion.div>
        </div>
      </section>

      {/* CTA akhir */}
      <section className="py-20 px-4 sm:px-6 lg:px-8 bg-gradient-to-b from-transparent via-blue-900/10 to-transparent">
        <div className="max-w-4xl mx-auto">
          <motion.div initial={{ opacity: 0, y: 30 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }}>
            <Card className="backdrop-blur-xl bg-gradient-to-br from-blue-500/10 to-cyan-500/10 border border-blue-500/30 p-12 text-center">
              <div className="flex justify-center mb-6">
                <div className="w-20 h-20 rounded-2xl bg-gradient-to-br from-blue-500 to-blue-600 flex items-center justify-center shadow-2xl shadow-blue-500/30">
                  <FlaskConical className="w-10 h-10 text-white" />
                </div>
              </div>
              <h2 className="text-4xl sm:text-5xl font-extrabold mb-6">
                <span className="text-white">{isEnglish ? 'Stop Guessing. ' : 'Berhenti Menebak. '}</span>
                <span className="bg-gradient-to-r from-cyan-400 to-blue-400 bg-clip-text text-transparent">
                  {isEnglish ? 'Start Testing.' : 'Mulai Menguji.'}
                </span>
              </h2>
              <p className="text-xl text-white/60 mb-8 max-w-2xl mx-auto leading-relaxed">
                {isEnglish
                  ? 'Three years of data will tell you more about your strategy than three months of live trading — without risking a dollar. PRO members get 2 tests a month; your first Lite test is free.'
                  : 'Data tiga tahun akan memberi tahu lebih banyak tentang strategimu daripada tiga bulan trading live — tanpa mempertaruhkan satu dolar pun. Member PRO dapat 2 tes per bulan; tes Lite pertamamu gratis.'}
              </p>
              <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
                <Link prefetch={false} href="/auth/checkout?plan=PRO_30_DAYS">
                  <motion.div whileHover={{ scale: 1.05 }} whileTap={{ scale: 0.98 }}>
                    <Button className="h-14 px-8 text-lg bg-gradient-to-r from-blue-500 to-blue-600 hover:from-blue-600 hover:to-blue-700 text-white font-extrabold shadow-lg shadow-blue-500/30 hover:shadow-[0_0_40px_rgba(59,130,246,0.5)] transition-all duration-300 backdrop-blur-xl">
                      <Sparkles className="w-5 h-5 mr-2" />
                      {isEnglish ? 'Subscribe PRO — Rp35K/month' : 'Langganan PRO — Rp35K/bulan'}
                    </Button>
                  </motion.div>
                </Link>
                <Button variant="outline" onClick={() => scrollToForm('lite')} className="h-14 px-8 text-lg border-white/15 text-white/80 hover:bg-white/10 hover:text-white font-bold">
                  <Send className="w-5 h-5 mr-2" />
                  {isEnglish ? 'Try Lite free' : 'Coba Lite gratis'}
                </Button>
              </div>
            </Card>
          </motion.div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-white/[0.08] py-16 px-4 sm:px-6 lg:px-8 mt-auto">
        <div className="max-w-7xl mx-auto">
          <div className="text-center space-y-3">
            <p className="text-white/40 text-sm font-medium">
              © 2024 LuxTradee. All rights reserved.
            </p>
            <p className="text-white/30 text-xs max-w-2xl mx-auto leading-relaxed">
              {isEnglish
                ? 'Backtesting uses historical data and is not a guarantee of future results. Nothing on this page is financial advice. Trading involves substantial risk of loss.'
                : 'Backtest memakai data historis dan bukan jaminan hasil di masa depan. Tidak ada isi halaman ini yang merupakan saran finansial. Trading mengandung risiko kerugian yang besar.'}
            </p>
          </div>
        </div>
      </footer>
    </div>
  )
}
