'use client'

import { useState, useEffect, useCallback, useMemo, useRef, memo } from 'react'
import { useRouter } from 'next/navigation'
import { registerKeyboardShortcuts, type ShortcutAction } from '@/lib/keyboard-shortcuts'
import {
  TrendingUp, TrendingDown, Plus, BarChart3, BookOpen,
  Eye, Brain, Menu, X, DollarSign, Target,
  Activity, Sparkles, AlertTriangle,
  Zap, RefreshCw, LogOut, CalendarDays, Edit, Trash2, Calendar, Clock,
  AlertCircle, Loader2, Settings, Bell, HelpCircle, Lock, Heart, Grid3X3, CircleDot, Share2, Download, Shield, Crown, Trophy, Flame, ExternalLink, Newspaper
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'
import { useAuth } from '@/lib/auth-context'
import { authFetch } from '@/lib/api-fetch'
import { useLanguage } from '@/contexts/LanguageContext'
import { ChartErrorBoundary } from '@/components/ChartErrorBoundary'
import { ContextGuideProvider } from '@/components/ContextGuide'
import AppInstallBanner from '@/components/AppInstallBanner'

// Tab components are now lazy-loaded via next/dynamic in TabContent.tsx

// Extracted Components
// PERF: import TradeForm DIHAPUS — komponen ini tidak pernah dirender di
// dashboard (flow tambah trade pakai TradeWizardForm via DashboardModals).
// Import mati ini menarik ±544 baris + dependensinya ke chunk awal dashboard.
import AnimatedStatCard from './components/AnimatedStatCard'
import Sidebar from './components/Sidebar'
import Header from './components/Header'
import DashboardModals from './components/DashboardModals'
import TabContent from './components/TabContent'
import DemoDataModal from './components/DemoDataModal'
import DashboardCSBotWidget from '@/components/dashboard/DashboardCSBotWidget'


// Extracted Utils & Hooks
import type { Trade, JournalEntry, WatchlistItem, Analytics } from '@/types'
import { TradeFormData, emptyFormData } from './utils/types'
import { formatLocalDateTime, datetimeLocalToISO } from './utils/helpers'

// Extracted Handlers
import { createTradeHandlers } from './handlers/tradeHandlers'
import { createJournalHandlers } from './handlers/journalHandlers'
import { createWatchlistHandlers } from './handlers/watchlistHandlers'


// ==================== EXTRACTED INTERFACES MOVED TO utils/types.ts ====================


// ==================== EXTRACTED HOOKS MOVED TO hooks/useCountUp.ts ====================

// ==================== MENU CONFIG (Used by Sidebar and Header) ====================

const menuItems = [
  { id: 'dashboard', label: 'Dashboard', labelId: 'Dasbor' },
  { id: 'trades', label: 'Trades', labelId: 'Transaksi' },
  { id: 'calendar', label: 'Calendar', labelId: 'Kalender' },
  { id: 'journal', label: 'Journal', labelId: 'Jurnal' },
  { id: 'watchlist', label: 'Watchlist', labelId: 'Daftar Pantauan' },
  { id: 'news', label: 'Market News', labelId: 'Berita Pasar' },
  { id: 'economic-calendar', label: 'Economic Calendar', labelId: 'Kalender Ekonomi' },
  { id: 'achievements', label: 'Achievements', labelId: 'Pencapaian' },
  { id: 'risk', label: 'Risk Calculator', labelId: 'Kalkulator Risiko' },
  { id: 'heatmap', label: 'Market Heatmap', labelId: 'Pasar Heatmap' },
  { id: 'analytics', label: 'Analytics', labelId: 'Analitik' },
  { id: 'targets', label: 'Targets', labelId: 'Target' },
  { id: 'ai', label: 'AI Insights', labelId: 'Insight AI' },
  { id: 'score', label: 'Trading Score', labelId: 'Skor Trading' },
  { id: 'report', label: 'Weekly Report', labelId: 'Laporan Mingguan' },
  { id: 'streaks', label: 'Streaks', labelId: 'Streak' },
  { id: 'psychology', label: 'Psychology Tracking', labelId: 'Psikologi' },
  { id: 'community', label: 'Community', labelId: 'Komunitas' },
]


// ==================== EXTRACTED UTILS MOVED TO utils/helpers.ts ====================

// ==================== EXTRACTED TradeForm MOVED TO components/TradeForm.tsx ====================

// ==================== EXTRACTED parseMT4HTML MOVED TO utils/parseMT4HTML.ts ====================

// ==================== MAIN COMPONENT ====================

// FIX URUTAN (laporan Bos: "ngawur nentuin urutan trade, ga ada entry"):
// seluruh tab mengambil urutan dari array `trades` ini. Normalisasi DI SINI
// (open_time terbaru dulu, fallback created) supaya tampilan selalu konsisten
// walau API/cursor mengurutkan pakai close_time.
function sortTradesByOpenDesc(list: Trade[]): Trade[] {
  const ts = (t: Trade) => {
    const v = Date.parse(t.open_time || '')
    return Number.isNaN(v) ? Date.parse(t.close_time || '') || 0 : v
  }
  return [...list].sort((a, b) => ts(b) - ts(a))
}

export default function LuxTradeDashboard() {
  return <LuxTradeDashboardContent />
}

// ==================== INNER COMPONENT - SAFE TO USE HOOKS ====================
// This component is only rendered after hasMounted === true, so it's safe to use hooks

function LuxTradeDashboardContent() {
  // NOW we can safely use useLanguage hook!
  const { language } = useLanguage()
  
  // All other states and logic
  const [activeTab, setActiveTab] = useState('dashboard')
  const [sidebarOpen, setSidebarOpen] = useState(true) // DESKTOP: Default OPEN!
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)
  
  // Trade modals
  const [addTradeOpen, setAddTradeOpen] = useState(false)
  const [isAddAccountOpen, setIsAddAccountOpen] = useState(false)
  const [editTradeOpen, setEditTradeOpen] = useState(false)
  const [deleteTradeOpen, setDeleteTradeOpen] = useState(false)
  const [viewTradeOpen, setViewTradeOpen] = useState(false)
  const [paymentModalOpen, setPaymentModalOpen] = useState(false)
  const [planSelectionModalOpen, setPlanSelectionModalOpen] = useState(false)
  const [shareCardOpen, setShareCardOpen] = useState(false)
  const [paywallModalOpen, setPaywallModalOpen] = useState(false)
  const [demoDataModalOpen, setDemoDataModalOpen] = useState(false)

  // PRO trial - 7 days trial (one-time, from first use)
  const [trialStartedAt, setTrialStartedAt] = useState<string | null>(null)
  const [proTrialCount, setProTrialCount] = useState(0)
  const TRIAL_DAYS = 7

  const { user, profile, session, signOut, loading: authLoading, isPro: authIsPro, isAdmin, refreshProfile } = useAuth()
  const router = useRouter()
  const [isMobile, setIsMobile] = useState(false)

  // PRO status from auth context (includes subscription_until check)
  const isPro = authIsPro || false
  
  // Auth state management with timeout
  const [authChecked, setAuthChecked] = useState(false)
  
  // Journal modals
  const [addJournalOpen, setAddJournalOpen] = useState(false)
  const [viewJournalOpen, setViewJournalOpen] = useState(false)
  const [editJournalOpen, setEditJournalOpen] = useState(false)
  
  // Watchlist modals
  const [addWatchlistOpen, setAddWatchlistOpen] = useState(false)

  // Data states
  const [trades, setTrades] = useState<Trade[]>([])  // PERF (F2): pagination state — API /api/trades keyset-paginated (100/hal)
  // tapi dulu nextCursor diabaikan → trade #101+ hilang diam-diam.
  const [tradesPagination, setTradesPagination] = useState<{ hasNextPage: boolean; nextCursor: string | null }>({ hasNextPage: false, nextCursor: null })
  const [loadingMoreTrades, setLoadingMoreTrades] = useState(false)
  const [analytics, setAnalytics] = useState<Analytics | null>(null)
  const [journalEntries, setJournalEntries] = useState<JournalEntry[]>([])
  const [watchlistItems, setWatchlistItems] = useState<WatchlistItem[]>([])
  const [tradingAccounts, setTradingAccounts] = useState<any[]>([])
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(() => {
    // Restore from localStorage on mount
    if (typeof window !== 'undefined') {
      try {
        return localStorage.getItem('luxtrade_selected_account_id')
      } catch { return null }
    }
    return null
  })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  // Trades are now filtered server-side by account_id in fetchData()
  // filteredTrades is kept as an alias for backwards compatibility with downstream components
  const filteredTrades = trades

  // Persist selectedAccountId to localStorage and re-fetch analytics on change
  // ALSO sync formData.account_id so new trades/auto-journal go to the right account
  const handleSetSelectedAccountId = useCallback((id: string | null) => {
    setSelectedAccountId(id)
    try {
      if (id) localStorage.setItem('luxtrade_selected_account_id', id)
      else localStorage.removeItem('luxtrade_selected_account_id')
    } catch {}
    // CRITICAL FIX: Sync the selected account to formData so trades/auto-journal
    // are saved to the account the user selected in the header, not the default
    if (id) {
      setFormData(prev => ({
        ...prev,
        account_id: id,
      }))
    }
  }, [])

  // Re-fetch analytics + trades when selectedAccountId changes (not on mount — fetchData already does it)
  // NOTE: With selectedAccountId now in fetchData's deps, fetchData itself will re-fetch
  // with the correct account. This effect is still useful as a targeted refetch
  // on account switch without a full data reload.
  const prevAccountIdRef = useRef<string | null>(null)
  useEffect(() => {
    if (prevAccountIdRef.current === null) {
      prevAccountIdRef.current = selectedAccountId
      return // Skip first mount
    }
    if (prevAccountIdRef.current !== selectedAccountId) {
      prevAccountIdRef.current = selectedAccountId
      // Re-fetch both analytics AND trades with new account filter (bust cache)
      const bustTs = `_t=${Date.now()}`
      Promise.all([
        fetch(`/api/analytics${selectedAccountId ? '?account_id=' + selectedAccountId + '&' + bustTs : '?' + bustTs}`, { credentials: 'include', cache: 'no-store' }).then(res => res.ok ? res.json() : null).catch(() => null),
        fetch(`/api/trades${selectedAccountId ? '?account_id=' + selectedAccountId + '&' + bustTs : '?' + bustTs}`, { credentials: 'include', cache: 'no-store' }).then(res => res.ok ? res.json() : null).catch(() => null),
      ]).then(([analyticsData, tradesData]) => {
        if (analyticsData) setAnalytics(analyticsData)
        if (tradesData) {
          setTrades(sortTradesByOpenDesc(tradesData.trades || []))
          setTradesPagination(
            tradesData.pagination
              ? { hasNextPage: !!tradesData.pagination.hasNextPage, nextCursor: tradesData.pagination.nextCursor ?? null }
              : { hasNextPage: false, nextCursor: null }
          )
        }
      })
    }
  }, [selectedAccountId])
  
  // PERF (F2): "Muat lebih banyak" — ambil halaman berikutnya via cursor
  // keyset dan APPEND (fetchData selalu reset ke halaman 1).
  const loadMoreTrades = useCallback(async () => {
    if (loadingMoreTrades || !tradesPagination.hasNextPage || !tradesPagination.nextCursor) return
    setLoadingMoreTrades(true)
    try {
      const params = new URLSearchParams()
      if (selectedAccountId) params.set('account_id', selectedAccountId)
      params.set('cursor', tradesPagination.nextCursor)
      params.set('_t', String(Date.now()))
      const res = await fetch(`/api/trades?${params.toString()}`, { credentials: 'include', cache: 'no-store' })
      if (res.ok) {
        const data = await res.json()
        const newTrades: Trade[] = data.trades || []
        if (newTrades.length > 0) {
          setTrades(prev => sortTradesByOpenDesc([...prev, ...newTrades]))
        }
        setTradesPagination(
          data.pagination
            ? { hasNextPage: !!data.pagination.hasNextPage, nextCursor: data.pagination.nextCursor ?? null }
            : { hasNextPage: false, nextCursor: null }
        )
      } else {
        console.warn('[loadMoreTrades] gagal:', res.status)
      }
    } catch (err) {
      console.warn('[loadMoreTrades] error:', err)
    } finally {
      setLoadingMoreTrades(false)
    }
  }, [loadingMoreTrades, tradesPagination, selectedAccountId])

  // Form states - separate state to prevent re-renders
  const [formData, setFormData] = useState<TradeFormData>(emptyFormData)
  const [selectedTrade, setSelectedTrade] = useState<Trade | null>(null)
  const [selectedJournal, setSelectedJournal] = useState<JournalEntry | null>(null)
  
  // Journal form
  const [journalForm, setJournalForm] = useState({
    title: '',
    content: '',
    mood: '',
    market_condition: ''
  })
  
  // Watchlist form
  const [watchlistForm, setWatchlistForm] = useState({
    symbol: '',
    name: '',
    target_price: '',
    notes: ''
  })
  
  // AI state
  const [aiInsight, setAiInsight] = useState('')
  const [aiLoading, setAiLoading] = useState(false)
  const [aiChatMessages, setAiChatMessages] = useState<{ role: 'user' | 'assistant'; content: string }[]>([])
  const [aiChatInput, setAiChatInput] = useState('')
  
  // Animation states
  const [chartAnimated, setChartAnimated] = useState(false)
  
  // Helper: Check if user can access PRO features
  const checkProAccess = useCallback((featureName: string = 'Fitur Premium'): boolean => {
    // PRO users have unlimited access
    if (isPro) return true

    // Free users with active trial
    if (trialStartedAt) {
      const trialStart = new Date(trialStartedAt)
      const trialEnd = new Date(trialStart)
      trialEnd.setDate(trialEnd.getDate() + TRIAL_DAYS)

      if (trialEnd > new Date()) {
        return true // Still within trial period
      }
    }

    // No trial or trial expired
    return false
  }, [isPro, trialStartedAt, TRIAL_DAYS])

  // Helper: Start PRO trial (one-time, 7 days from first use) — SERVER-SIDE (P1):
  // state trial kini tersimpan di profiles.trial_started_at (anti-bypass localStorage,
  // sinkron antar-device). localStorage hanya cache agar UI instan & tetap jalan offline.
  const useProTrial = useCallback(async () => {
    if (!isPro && !trialStartedAt) {
      const now = new Date()

      // Optimistic update lokal dulu (UI tidak nunggu network)
      setTrialStartedAt(now.toISOString())
      // FIX (audit #29): localStorage bisa diblokir (WebView privat) — jangan biarkan throw
      try { localStorage.setItem('luxtrade_pro_trial_started_at', now.toISOString()) } catch { }

      // Catat ke server (sumber kebenaran). Gagal network → cache lokal tetap dipakai.
      let serverStart: string | null = null
      try {
        const res = await authFetch('/api/user/trial', { method: 'POST' })
        if (res && res.ok) {
          const data = await res.json()
          if (data.trialStartedAt) {
            serverStart = data.trialStartedAt as string
            setTrialStartedAt(serverStart)
            try { localStorage.setItem('luxtrade_pro_trial_started_at', serverStart) } catch { }
          }
        }
      } catch { /* offline → lokal */ }

      const effectiveStart = serverStart ? new Date(serverStart) : now
      const trialEnd = new Date(effectiveStart)
      trialEnd.setDate(trialEnd.getDate() + TRIAL_DAYS)

      toast.success(`🎉 Trial ${TRIAL_DAYS} hari dimulai! Berlaku sampai ${trialEnd.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' })}`)
    }
  }, [isPro, trialStartedAt, TRIAL_DAYS])

  // Load trial start date: localStorage sebagai cache instan, lalu SERVER
  // sebagai sumber kebenaran (P1 fix — dulu murni localStorage, gampang dibypass)
  useEffect(() => {
    // FIX (audit #29): bungkus akses localStorage dgn try/catch — di WebView
    // privat akses langsung melempar dan kena error boundary seluruh halaman.
    let oldTrialUntil: string | null = null
    let savedTrialStartedAt: string | null = null
    try {
      // Migrate from old trial system (trialUntil) to new system (trialStartedAt)
      oldTrialUntil = localStorage.getItem('luxtrade_pro_trial_until')
      savedTrialStartedAt = localStorage.getItem('luxtrade_pro_trial_started_at')
    } catch { /* storage diblokir — lanjut tanpa cache lokal */ }

    if (oldTrialUntil && !savedTrialStartedAt) {
      // Migrate: calculate trial start date from trial end date
      const trialEnd = new Date(oldTrialUntil)
      const trialStart = new Date(trialEnd)
      trialStart.setDate(trialStart.getDate() - TRIAL_DAYS)

      // Only migrate if trial is still valid
      if (trialEnd > new Date()) {
        setTrialStartedAt(trialStart.toISOString())
        localStorage.setItem('luxtrade_pro_trial_started_at', trialStart.toISOString())
      }

      // Clean up old key
      localStorage.removeItem('luxtrade_pro_trial_until')
    } else if (savedTrialStartedAt) {
      // Check if existing trial is still valid
      const trialStart = new Date(savedTrialStartedAt)
      const trialEnd = new Date(trialStart)
      trialEnd.setDate(trialEnd.getDate() + TRIAL_DAYS)

      if (trialEnd > new Date()) {
        setTrialStartedAt(savedTrialStartedAt)
      } else {
        // Clean up expired trial
        localStorage.removeItem('luxtrade_pro_trial_started_at')
      }
    }

    // ── Sinkronisasi dengan server (sumber kebenaran) ──
    const syncTrialWithServer = async () => {
      if (!user?.id || isPro) return
      try {
        const res = await authFetch('/api/user/trial')
        if (!res || !res.ok) return
        const data = await res.json()
        if (data.trialStartedAt) {
          // Server punya record → server menang
          setTrialStartedAt(data.trialStartedAt as string)
          localStorage.setItem('luxtrade_pro_trial_started_at', data.trialStartedAt as string)
        } else {
          // Server belum punya — migrasikan trial lokal yang masih aktif (sekali)
          const localVal = localStorage.getItem('luxtrade_pro_trial_started_at')
          if (localVal) {
            const localEnd = new Date(localVal)
            localEnd.setDate(localEnd.getDate() + TRIAL_DAYS)
            if (localEnd > new Date()) {
              const post = await authFetch('/api/user/trial', { method: 'POST' })
              if (post && post.ok) {
                const pd = await post.json()
                if (pd.trialStartedAt) {
                  setTrialStartedAt(pd.trialStartedAt as string)
                  localStorage.setItem('luxtrade_pro_trial_started_at', pd.trialStartedAt as string)
                }
              }
            }
          } else {
            // Tidak ada di server & tidak ada lokal → benar-benar belum mulai
            setTrialStartedAt(null)
          }
        }
      } catch { /* offline → cache lokal tetap dipakai */ }
    }
    syncTrialWithServer()

    // DISABLED: Auto-show paywall for new users
    // Only show paywall when user actually tries to use PRO feature
    // if (!isPro && !hasSeenGuide) {
    //   setTimeout(() => {
    //     setPaywallModalOpen(true)
    //     localStorage.setItem('luxtrade_seen_payment_guide', 'true')
    //   }, 2000)
    // }
  }, [isPro, TRIAL_DAYS, user?.id])

  
  // Stable journal handlers to prevent TabContent re-renders
  const handleJournalView = useCallback((entry: JournalEntry) => {
    setSelectedJournal(entry)
    setViewJournalOpen(true)
  }, [])

  const handleJournalEdit = useCallback((entry: JournalEntry) => {
    setSelectedJournal(entry)
    setEditJournalOpen(true)
  }, [])

  const handleSignOut = useCallback(async () => {
    await signOut()
    router.push('/')
  }, [signOut, router])

  const handleSelectPlan = useCallback((plan: any) => {
    if (plan.price === 0) {
      setPlanSelectionModalOpen(false)
      toast.success('Anda menggunakan paket Free!')
    }
  }, [])

  const handlePaymentSuccess = useCallback(() => {
    setPlanSelectionModalOpen(false)
    refreshProfile()
    toast.success('Selamat! Akun PRO Anda sedang diproses. Refresh halaman dalam beberapa menit.')
  }, [refreshProfile])

  // Catatan (laporan Bos: onboarding terlalu ramai): handler lama
  // onboarding-modal (complete/skip + re-fire banner notif) dihapus —
  // user baru sekarang langsung dilanding-kan ke tab Onboarding
  // (checklist interaktif), tanpa popup modal terpisah.

  useEffect(() => {
    const checkMobile = () => {
      const userAgent = navigator.userAgent || ''
      const screenWidth = window.innerWidth
      const isMobileCheck = /android|iphone|ipad|mobile/i.test(userAgent) || screenWidth < 1024
      setIsMobile(isMobileCheck)

      if (!isMobileCheck) {
        setSidebarOpen(true)
      } else {
        setSidebarOpen(false)
      }
    }

    checkMobile()
    let rafId: number
    let lastTime = 0
    const THROTTLE_MS = 200
    const handleResize = () => {
      const now = Date.now()
      if (now - lastTime < THROTTLE_MS) {
        rafId = requestAnimationFrame(handleResize)
        return
      }
      lastTime = now
      checkMobile()
    }
    window.addEventListener('resize', handleResize)
    return () => {
      window.removeEventListener('resize', handleResize)
      if (rafId) cancelAnimationFrame(rafId)
    }
  }, [])

  
  // Helper: Get auth header for API calls
  const getAuthHeaders = useCallback(() => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    // Cookie-based auth - no Bearer token needed
    return headers
  }, [])

  /* STRATEGI FREEMIUM BARU (keputusan Bos): jurnal = UNLIMITED untuk semua
     user, selamanya gratis. Tembok upgrade dipindah ke fitur AI/otomasi.
     Alasan: jurnal = mesin pengumpul data (moat) + habit loop — dirasionalkan
     malah membunuh aktivasi. Pro tetap bernilai lewat AI analysis, sinyal,
     auto-journal MT5, dan fitur cerdas lainnya. */
  const isFreeUser = !isPro
  const tradeCount = filteredTrades.length
  const canAddTrade = true

  // ==================== STABLE FORM HANDLERS ====================
  
  const handleFormChange = useCallback((field: keyof TradeFormData, value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }))
  }, [])
  
  const handleFormTypeChange = useCallback((value: string) => {
    setFormData(prev => ({ ...prev, type: value as 'BUY' | 'SELL' }))
  }, [])
  
  const handleFormSessionChange = useCallback((value: string) => {
    setFormData(prev => ({ ...prev, session: value }))
  }, [])

  const handleNumberInput = useCallback((field: keyof TradeFormData, e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value
    if (value === '' || /^-?\d*\.?\d*$/.test(value)) {
      setFormData(prev => ({ ...prev, [field]: value }))
    }
  }, [])

  // PERF: watchlist dimuat saat tab dibuka — buka awal dashboard tidak
  // membuang request untuk data yang tidak tampak di tab default.
  const watchlistLoadedRef = useRef(false)
  const watchlistInflightRef = useRef(false)
  const ensureWatchlistData = useCallback(async (force = false) => {
    if (watchlistInflightRef.current) return
    if (!force && watchlistLoadedRef.current) return
    watchlistInflightRef.current = true
    try {
      const res = await fetch(`/api/watchlist?_t=${Date.now()}`, { credentials: 'include', cache: 'no-store' })
      if (res.ok) {
        const data = await res.json()
        setWatchlistItems(data.items || [])
        watchlistLoadedRef.current = true
      }
    } catch { /* diam — tab menampilkan data lama/kosong */ }
    finally { watchlistInflightRef.current = false }
  }, [])

  useEffect(() => {
    if (activeTab === 'watchlist') ensureWatchlistData()
  }, [activeTab, ensureWatchlistData])

  // Fetch all data — each API is independent; one failure should not block others
  // Set isRefresh=true when called after a mutation (add/edit/delete) to avoid full loading flash
  const fetchData = useCallback(async (isRefresh?: boolean) => {
    if (!isRefresh) setLoading(true)
    try {
      // When refreshing after a mutation, bust the analytics cache to get fresh data
      const bustParam = isRefresh ? '&_bust=1' : ''
      const accountIdParam = selectedAccountId ? `account_id=${selectedAccountId}` : ''
      const accountIdWithBust = accountIdParam ? `${accountIdParam}${bustParam}` : ''

      // Fetch all in parallel — each resolves independently
      // Using individual .catch() so one failure doesn't block others
      // When refreshing after mutation (isRefresh), add cache-busting to ALL fetches
      // so Next.js doesn't return stale cached responses
      const tradesBust = isRefresh ? `?${accountIdParam ? accountIdParam + '&' : ''}_t=${Date.now()}` : (accountIdParam ? '?' + accountIdParam : '')
      const accountsBust = isRefresh ? '?_t=' + Date.now() : ''
      const journalBust = isRefresh ? '?_t=' + Date.now() : ''

      const tradesPromise = fetch(`/api/trades${tradesBust}`, { credentials: 'include', cache: isRefresh ? 'no-store' : undefined }).catch(() => null)
      const analyticsPromise = fetch(`/api/analytics${accountIdWithBust ? '?' + accountIdWithBust : (isRefresh ? '?_bust=1' : '')}`, { credentials: 'include', cache: isRefresh ? 'no-store' : undefined }).catch(() => null)
      const journalPromise = fetch(`/api/journal${journalBust}`, { credentials: 'include', cache: isRefresh ? 'no-store' : undefined }).catch(() => null)
      // PERF (laporan Bos: loading masuk dashboard berat): watchlist TIDAK
      // dipakai tab default (DashboardTab) → jangan buang 1 request + 1
      // roundtrip auth di buka pertama. Dimuat saat tab watchlist dibuka
      // (ensureWatchlistData) atau saat refresh setelah mutasi (isRefresh).
      const watchlistPromise = isRefresh
        ? fetch(`/api/watchlist?_t=${Date.now()}`, { credentials: 'include', cache: 'no-store' }).catch(() => null)
        : Promise.resolve(null)
      const accountsPromise = fetch(`/api/trading-accounts${accountsBust}`, { credentials: 'include', cache: isRefresh ? 'no-store' : undefined }).catch(() => null)

      // Process each response as soon as it arrives — don't wait for all to complete
      // This makes trades and accounts appear instantly without waiting for slow analytics

      // Track failed sub-fetches during refresh (for user feedback)
      let failedRefreshParts: string[] = []

      // Process trades (most critical — must update immediately)
      const tradesRes = await tradesPromise
      if (tradesRes?.ok) {
        try {
          const data = await tradesRes.json()
          setTrades(sortTradesByOpenDesc(data.trades || []))
          setTradesPagination(
            data.pagination
              ? { hasNextPage: !!data.pagination.hasNextPage, nextCursor: data.pagination.nextCursor ?? null }
              : { hasNextPage: false, nextCursor: null }
          )
        } catch { /* keep existing trades */ }
      } else if (isRefresh) {
        failedRefreshParts.push('trades')
      }

      // Process accounts (second most critical — needed for trade form)
      const accountsRes = await accountsPromise
      if (accountsRes?.ok) {
        try {
          const data = await accountsRes.json()
          let accounts = data.accounts || []

          // If user has no accounts, create a default one
          if (accounts.length === 0) {
            const ensureRes = await fetch('/api/trading-accounts/ensure-default', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'include'
            })
            if (ensureRes.ok) {
              const ensureData = await ensureRes.json()
              accounts = [ensureData.account]
            }
          }

          setTradingAccounts(accounts)

          // Auto-select account for new trades
          // Priority: selectedAccountId (from header switcher) > existing selection > default account
          // CRITICAL: Never overwrite with default if user has explicitly selected an account
          if (accounts.length > 0) {
            const defaultAccount = accounts.find((acc: any) => acc.is_default) || accounts[0]
            setFormData(prev => {
              // If selectedAccountId is set (user switched in header), use that
              if (selectedAccountId && accounts.some((acc: any) => acc.id === selectedAccountId)) {
                if (prev.account_id === selectedAccountId) return prev // Already correct
                const selAcc = accounts.find((acc: any) => acc.id === selectedAccountId)
                return {
                  ...prev,
                  account_id: selectedAccountId,
                  account_type: selAcc?.account_type || prev.account_type
                }
              }
              // If user already has an account selected that still exists, keep it
              const currentAccountStillExists = prev.account_id && accounts.some((acc: any) => acc.id === prev.account_id)
              if (currentAccountStillExists) {
                return prev // Don't overwrite user's selection
              }
              // Fallback: set to default account
              return {
                ...prev,
                account_id: defaultAccount.id,
                account_type: defaultAccount.account_type
              }
            })
          }
        } catch { /* keep existing accounts */ }
      } else if (isRefresh) {
        failedRefreshParts.push('accounts')
      }

      // PERF FIX (laporan Bos: "loading pas masuk aja lama ga langsung muncul"):
      // data KRITIS (trades + akun) sudah masuk → lepas skeleton dashboard
      // SEKARANG. Dulu loading baru selesai setelah SEMUA 5 API selesai —
      // analytics yang paling lambat bikin seluruh dashboard ikut nunggu.
      // Analytics/journal/watchlist tetap dimuat di belakang dan muncul
      // progresif (semua komponen sudah aman utk nilai null / array kosong).
      if (!isRefresh) {
        setLoading(false)
        setChartAnimated(true)
      }

      // Process analytics (can be slower — update when ready)
      const analyticsRes = await analyticsPromise
      if (analyticsRes?.ok) {
        try {
          const data = await analyticsRes.json()
          setAnalytics(data)
        } catch { /* keep existing analytics */ }
      } else if (isRefresh) {
        failedRefreshParts.push('analytics')
      }

      // Process journal
      const journalRes = await journalPromise
      if (journalRes?.ok) {
        try {
          const data = await journalRes.json()
          setJournalEntries(data.entries || [])
          // If API returned an error field, log it (data exists but Supabase had issues)
          if (data.error && (!data.entries || data.entries.length === 0)) {
            console.error('[Dashboard] Journal API returned error:', data.error)
            if (isRefresh) {
              toast.error('Gagal memuat journal: ' + (data.error || 'Unknown error'))
            }
          }
        } catch { /* keep existing journal */ }
      } else if (isRefresh) {
        failedRefreshParts.push('journal')
      }

      // Process watchlist
      const watchlistRes = await watchlistPromise
      if (watchlistRes?.ok) {
        try {
          const data = await watchlistRes.json()
          setWatchlistItems(data.items || [])
        } catch { /* keep existing watchlist */ }
      } else if (isRefresh) {
        failedRefreshParts.push('watchlist')
      }

      // If refresh partially failed, notify user so they know to retry
      if (isRefresh && failedRefreshParts.length > 0) {
        console.warn('Refresh partially failed for:', failedRefreshParts)
        toast.warning('Data refresh incomplete. Try refreshing the page.', { duration: 3000 })
      }
    } catch (error) {
      console.error('Failed to fetch data:', error)
      if (!isRefresh) toast.error('Gagal memuat data dashboard. Coba refresh halaman.')
    } finally {
      setLoading(false)
      setChartAnimated(true)
      // Dispatch equity curve refresh after mutation so EquityCurveCard re-fetches
      if (isRefresh) {
        try { window.dispatchEvent(new CustomEvent('luxtrade:refresh-equity')) } catch {}
      }
    }
  }, [selectedAccountId])

  // BUG FIX: Clear stale selectedAccountId when the referenced account is deleted
  useEffect(() => {
    if (selectedAccountId && tradingAccounts.length > 0 && !tradingAccounts.some(acc => acc.id === selectedAccountId)) {
      setSelectedAccountId(null)
      try { localStorage.removeItem('luxtrade_selected_account_id') } catch {}
    }
  }, [tradingAccounts, selectedAccountId])

  const handleLoadSampleData = useCallback(async () => {
    const res = await fetch('/api/sample-data', { method: 'POST', credentials: 'include' })
    if (res.ok) {
      watchlistLoadedRef.current = false // sample data bisa menambah watchlist
      fetchData()
    }
  }, [fetchData])

  useEffect(() => {
    const timeoutId = setTimeout(() => {
      if (!user && !authLoading) {
        // No user after loading complete, redirect to login
        window.location.href = '/auth/login'
      }
    }, 1000)

    if (!authLoading) {
      setAuthChecked(true)
      if (user) {
        // Fetch data immediately — no artificial delay
        fetchData()
        return () => clearTimeout(timeoutId)
      }
    }

    return () => clearTimeout(timeoutId)
  }, [authLoading, user, fetchData])

  // Check onboarding for first-time users — runs once after auth is ready
  // Catatan (laporan Bos: onboarding terlalu ramai): welcome-modal popup
  // DIHAPUS. User baru cukup diarahkan ke tab "Onboarding" (checklist
  // interaktif) sebagai tab default — SATU sistem, tanpa popup.
  const onboardingCheckedRef = useRef(false)
  useEffect(() => {
    if (onboardingCheckedRef.current) return
    if (authLoading || !user) return
    onboardingCheckedRef.current = true

    const landOnOnboardingTab = () => {
      // Hanya redirect kalau user masih di tab default (belum pilih tab sendiri)
      setActiveTab(prev => (prev === 'dashboard' ? 'onboarding' : prev))
    }

    // Check API for onboarding status (database-backed)
    fetch('/api/onboarding', { credentials: 'include' })
      .then(res => res.json())
      .then(data => {
        if (!data.completed && !data.hasTrades) {
          landOnOnboardingTab()
        }
      })
      .catch(() => {
        // Fallback to localStorage
        const onboardingDone = localStorage.getItem('luxtrade_onboarding_done')
        if (!onboardingDone) {
          landOnOnboardingTab()
        }
      })
  }, [authLoading, user])

  // Event listener for demo data modal
  useEffect(() => {
    const handleOpenDemoModal = () => setDemoDataModalOpen(true)
    window.addEventListener('open-demo-modal', handleOpenDemoModal)

    return () => {
      window.removeEventListener('open-demo-modal', handleOpenDemoModal)
    }
  }, [])

  // Event listener: jurnal tamu berhasil dimigrasi ke akun → refresh trade
  // (GuestJournalMigrator dispatch event ini setelah POST /api/trades/bulk)
  useEffect(() => {
    const handleGuestMigrated = () => fetchData(true)
    window.addEventListener('luxtrade:guest-journal-migrated', handleGuestMigrated)

    return () => {
      window.removeEventListener('luxtrade:guest-journal-migrated', handleGuestMigrated)
    }
  }, [fetchData])

  // Track tab yang pernah dibuka — buat auto-checklist Onboarding (step
  // "Jelajahi Fitur" nyala sendiri begitu user benar-benar buka tabnya,
  // laporan Bos: "onboarding kurang interactive").
  useEffect(() => {
    if (!activeTab) return
    try {
      const raw = localStorage.getItem('luxtrade-visited-tabs')
      const visited: string[] = raw ? JSON.parse(raw) : []
      if (!visited.includes(activeTab)) {
        visited.push(activeTab)
        localStorage.setItem('luxtrade-visited-tabs', JSON.stringify(visited.slice(-30)))
      }
    } catch {}
  }, [activeTab])

  // ==================== KEYBOARD SHORTCUTS ====================
  useEffect(() => {
    const handleShortcutAction = (action: ShortcutAction) => {
      switch (action) {
        case 'save':
          toast.info('Use the form to save your trade')
          break
        case 'print':
          window.print()
          break
        case 'search':
          if (activeTab === 'trades') {
            // Focus the search input in Trades tab
            const searchInput = document.querySelector<HTMLInputElement>(
              'input[placeholder*="Search"], input[placeholder*="Cari"]'
            )
            if (searchInput) {
              searchInput.focus()
              searchInput.select()
            }
          }
          break
        case 'new-entry':
          setAddTradeOpen(true)
          break
        case 'export': {
          // Trigger CSV export from Trades tab
          const exportBtn = document.querySelector<HTMLButtonElement>(
            'button:has(> svg.lucide-download)'
          )
          if (exportBtn) {
            exportBtn.click()
          } else {
            toast.info('Switch to Trades tab to export CSV')
          }
          break
        }
        case 'escape':
          // Close any open modal
          const anyModalOpen =
            addTradeOpen || editTradeOpen || deleteTradeOpen ||
            viewTradeOpen || addJournalOpen || viewJournalOpen ||
            editJournalOpen || addWatchlistOpen || isAddAccountOpen ||
            paymentModalOpen || planSelectionModalOpen || shareCardOpen ||
            paywallModalOpen
          if (anyModalOpen) {
            setAddTradeOpen(false)
            setEditTradeOpen(false)
            setDeleteTradeOpen(false)
            setViewTradeOpen(false)
            setAddJournalOpen(false)
            setViewJournalOpen(false)
            setEditJournalOpen(false)
            setAddWatchlistOpen(false)
            setIsAddAccountOpen(false)
            setPaymentModalOpen(false)
            setPlanSelectionModalOpen(false)
            setShareCardOpen(false)
            setPaywallModalOpen(false)
          }
          break
      }
    }

    const unregister = registerKeyboardShortcuts(handleShortcutAction)
    return unregister
  }, [
    activeTab, addTradeOpen, editTradeOpen, deleteTradeOpen,
    viewTradeOpen, addJournalOpen, viewJournalOpen, editJournalOpen,
    addWatchlistOpen, isAddAccountOpen, paymentModalOpen,
    planSelectionModalOpen, shareCardOpen, paywallModalOpen
  ])

  // ==================== CREATE ALL HANDLERS ====================
  
  // Trade Handlers
  const {
    handleAddTrade,
    handleEditTrade,
    handleDeleteTrade,
    openEditModal,
    openViewModal,
    openDeleteModal,
    openDuplicateModal
  } = createTradeHandlers({
    formData,
    setFormData,
    selectedTrade,
    setSelectedTrade,
    trades: filteredTrades,
    setTrades,
    setAddTradeOpen,
    setEditTradeOpen,
    setDeleteTradeOpen,
    setViewTradeOpen,
    saving,
    setSaving,
    setPlanSelectionModalOpen,
    isFreeUser,
    FREE_TRADE_LIMIT: Number.POSITIVE_INFINITY,
    getAuthHeaders,
    fetchData
  })

  // Journal Handlers
  const {
    handleAddJournal,
    handleEditJournalSave,
    handleDeleteJournal
  } = createJournalHandlers({
    journalForm,
    setJournalForm,
    addJournalOpen,
    setAddJournalOpen,
    editJournalOpen,
    setEditJournalOpen,
    selectedJournal,
    setSelectedJournal,
    saving,
    setSaving,
    fetchData,
    language
  })

  // Watchlist Handlers
  const {
    handleAddWatchlist,
    handleDeleteWatchlist,
    handleUpdateWatchlistTarget
  } = createWatchlistHandlers({
    watchlistForm,
    setWatchlistForm,
    addWatchlistOpen,
    setAddWatchlistOpen,
    saving,
    setSaving,
    fetchData
  })

  // Set/ubah/hapus target harga item watchlist (PATCH) — update state
  // optimis via onSuccess agar kartu langsung reflect tanpa refresh penuh.
  const handleWatchlistTarget = async (id: string, target: number | null) => {
    return handleUpdateWatchlistTarget(id, target, (updated) => {
      setWatchlistItems(prev => prev.map(it =>
        it.id === updated.id ? { ...it, target_price: updated.target_price } : it
      ))
    })
  }

  // ==================== AI INSIGHTS ====================

  const getPerformanceTips = useCallback(async () => {
    if (!analytics || analytics.totalTrades < 5) {
      toast.error(language === 'id' ? 'Minimal 5 trades untuk mendapatkan AI insights' : 'Add at least 5 trades to get AI insights')
      return
    }
    
    setAiLoading(true)
    try {
      const res = await fetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ type: 'performance_tips', language, data: analytics })
      })
      
      const data = await res.json()
      if (res.ok && data.insight) {
        setAiInsight(data.insight)
      } else {
        toast.error(data.error || (language === 'id' ? 'Gagal mendapatkan insight. Coba lagi nanti.' : 'Failed to get insights. Try again later.'))
      }
    } catch {
      toast.error(language === 'id' ? 'Koneksi AI gagal. Coba lagi nanti.' : 'AI connection failed. Try again later.')
    } finally {
      setAiLoading(false)
    }
  }, [analytics, language])
  
  const getMarketInsight = useCallback(async () => {
    setAiLoading(true)
    try {
      const res = await fetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ type: 'market_insight', language, data: {} })
      })
      
      const data = await res.json()
      if (res.ok) {
        setAiInsight(data.insight)
      }
    } catch {
      toast.error(language === 'id' ? 'Gagal mendapatkan insight pasar. Coba lagi nanti.' : 'Failed to get market insights. Try again later.')
    } finally {
      setAiLoading(false)
    }
  }, [language])
  
  const sendAiChat = useCallback(async () => {
    if (!aiChatInput.trim()) return
    
    const userMessage = aiChatInput
    setAiChatInput('')
    setAiChatMessages(prev => [...prev, { role: 'user', content: userMessage }])
    setAiLoading(true)
    
    try {
      const res = await fetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          type: 'chat',
          language,
          data: { 
            message: userMessage,
            context: { trades: trades.slice(0, 10), analytics }
          }
        })
      })
      
      const data = await res.json()
      if (res.ok) {
        setAiChatMessages(prev => [...prev, { role: 'assistant', content: data.insight }])
      }
    } catch {
      toast.error(language === 'id' ? 'AI chat gagal. Coba lagi.' : 'AI chat failed. Try again.')
    } finally {
      setAiLoading(false)
    }
  }, [aiChatInput, trades, analytics, language])

  // Analyze a specific trade using AI — includes recent trades context for better suggestions
  const analyzeTrade = useCallback(async (tradeId: string) => {
    const trade = trades.find(t => t.id === tradeId) || trades[0]
    if (!trade) return
    
    setAiLoading(true)
    try {
      // Include recent trades as context for more personalized analysis
      const recentTrades = trades.slice(0, 20)
      const res = await fetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          type: 'trade_analysis',
          language,
          data: {
            ...trade,
            _recentTrades: recentTrades.map(t => ({
              symbol: t.symbol,
              type: t.type,
              profit_loss: t.profit_loss,
              session: t.session,
              notes: t.notes,
            })),
            _analytics: {
              winRate: analytics?.winRate,
              totalTrades: analytics?.totalTrades,
              totalPL: analytics?.totalPL,
            }
          }
        })
      })
      
      const data = await res.json()
      if (res.ok && data.insight) {
        setAiInsight(data.insight)
      } else {
        toast.error(data.error || (language === 'id' ? 'Gagal menganalisis trade.' : 'Failed to analyze trade.'))
      }
    } catch {
      toast.error(language === 'id' ? 'Koneksi AI gagal. Coba lagi.' : 'AI connection failed. Try again.')
    } finally {
      setAiLoading(false)
    }
  }, [trades, language])

  // Analyze chart image using AI Vision
  const analyzeChart = useCallback(async (imageData: string) => {
    setAiLoading(true)
    setAiInsight('')
    try {
      const res = await fetch('/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ type: 'chart_analysis', language, data: { imageData } })
      })
      const data = await res.json()
      if (res.ok && data.insight) {
        setAiInsight(data.insight)
      } else {
        toast.error(data.error || (language === 'id' ? 'Gagal menganalisis chart.' : 'Failed to analyze chart.'))
      }
    } catch {
      toast.error(language === 'id' ? 'Gagal upload chart. Coba lagi.' : 'Chart upload failed. Try again.')
    } finally {
      setAiLoading(false)
    }
  }, [language])

  // Get AI-powered trade recommendations
  const getRecommendations = useCallback(async () => {
    if (!analytics || analytics.totalTrades < 5) {
      toast.error(language === 'id' ? 'Minimal 5 trades untuk mendapatkan rekomendasi AI' : 'Add at least 5 trades to get AI recommendations')
      return
    }

    setAiLoading(true)
    setAiInsight('')
    try {
      const res = await fetch('/api/ai/recommendations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ trades: filteredTrades, analytics, language })
      })

      const data = await res.json()
      if (res.ok && data.recommendations) {
        setAiInsight(data.recommendations)
      } else {
        toast.error(data.error || (language === 'id' ? 'Gagal mendapatkan rekomendasi. Coba lagi nanti.' : 'Failed to get recommendations. Try again later.'))
      }
    } catch {
      toast.error(language === 'id' ? 'Koneksi AI gagal. Coba lagi nanti.' : 'AI connection failed. Try again later.')
    } finally {
      setAiLoading(false)
    }
  }, [analytics, filteredTrades, language])

  // User initials with hydration safety check
  const userInitials = profile?.full_name
    ? profile.full_name.split(' ').map((n: string) => n[0]).join('').toUpperCase().slice(0, 2)
    : user?.email?.[0]?.toUpperCase() || 'D'

  // Show auth loading state
  if ((authLoading || !authChecked)) {
    return (
      <div className="min-h-screen bg-lux-bg-primary flex items-center justify-center" suppressHydrationWarning={true}>
        <div className="text-center">
          <Loader2 className="w-8 h-8 text-blue-500 animate-spin mx-auto mb-4" />
          <p className="text-lux-text-muted text-sm">Loading...</p>
        </div>
      </div>
    )
  }

  return (
    <ContextGuideProvider>
      <div className="min-h-screen bg-lux-bg-secondary text-lux-text-primary flex w-full relative" suppressHydrationWarning={true}>
      {/* Subtle noise texture overlay for premium feel */}
      <div className="fixed inset-0 pointer-events-none z-0 opacity-[0.018] hidden md:block" style={{backgroundImage: 'url(\"data:image/svg+xml,%3Csvg viewBox=\"0 0 256 256\" xmlns=\"http://www.w3.org/2000/svg\"%3E%3Cfilter id=\"noiseFilter\"%3E%3CfeTurbulence type=\"fractalNoise\" baseFrequency=\"0.9\" numOctaves=\"4\" stitchTiles=\"stitch\"/%3E%3C/filter%3E%3Crect width=\"100%25\" height=\"100%25\" filter=\"url(%23noiseFilter)\"/%3E%3C/svg%3E")'}} />

      {/* Ambient glow spots */}
      <div className="fixed top-0 right-0 w-[600px] h-[600px] pointer-events-none z-0 hidden md:block" style={{background: 'radial-gradient(ellipse at center, rgba(59,130,246,0.03) 0%, transparent 70%)'}} />
      <div className="fixed bottom-0 left-[30%] w-[500px] h-[500px] pointer-events-none z-0 hidden md:block" style={{background: 'radial-gradient(ellipse at center, rgba(6,182,212,0.02) 0%, transparent 70%)'}} />

    {/* Sidebar */}
      <Sidebar
        sidebarOpen={sidebarOpen}
        setSidebarOpen={setSidebarOpen}
        mobileSidebarOpen={mobileSidebarOpen}
        setMobileSidebarOpen={setMobileSidebarOpen}
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        isPro={isPro}
        user={user}
        isAdmin={isAdmin}
        language={language}
        setPlanSelectionModalOpen={setPlanSelectionModalOpen}
      />

      {/* Main Content - MOBILE: Full width, DESKTOP: Adjusted by sidebar */}
      <main id="main-content" className={`flex-1 overflow-auto transition-all duration-300 min-h-screen
        w-full ml-0 pl-0 pr-0
        ${sidebarOpen ? 'lg:ml-64 lg:pl-0' : 'lg:ml-[72px] lg:pl-0'}
      `}>
        <Header
          sidebarOpen={sidebarOpen}
          setMobileSidebarOpen={setMobileSidebarOpen}
          activeTab={activeTab}
          menuItems={menuItems}
          loading={loading}
          fetchData={fetchData}
          trades={trades}
          isPro={isPro}
          user={user}
          handleSignOut={handleSignOut}
          userInitials={userInitials}
          language={language}
          tradingAccounts={tradingAccounts}
          selectedAccountId={selectedAccountId}
          setSelectedAccountId={handleSetSelectedAccountId}
          setAddAccountOpen={setIsAddAccountOpen}
          setAddTradeOpen={setAddTradeOpen}
          isAdmin={isAdmin}
        />

        {/* Banner install aplikasi (Android APK / iOS guide) — dismissible, persist di localStorage */}
        <AppInstallBanner />

        {/* Tab Content */}
        <TabContent
          activeTab={activeTab}
          trades={filteredTrades}
          analytics={analytics}
          journalEntries={journalEntries}
          watchlistItems={watchlistItems}
          loading={loading}
          aiInsight={aiInsight}
          aiLoading={aiLoading}
          aiChatMessages={aiChatMessages}
          aiChatInput={aiChatInput}
          setAddTradeOpen={setAddTradeOpen}
          setAddAccountOpen={setIsAddAccountOpen}
          setAddJournalOpen={setAddJournalOpen}
          setAddWatchlistOpen={setAddWatchlistOpen}
          setPlanSelectionModalOpen={setPlanSelectionModalOpen}
          onView={openViewModal}
          onEdit={openEditModal}
          onDelete={openDeleteModal}
          onDuplicate={openDuplicateModal}
          onJournalView={handleJournalView}
          onJournalEdit={handleJournalEdit}
          onJournalDelete={handleDeleteJournal}
          onWatchlistDelete={handleDeleteWatchlist}
          onWatchlistUpdateTarget={handleWatchlistTarget}
          onGetTips={getPerformanceTips}
          onGetMarket={getMarketInsight}
          onGetRecommendations={getRecommendations}
          onChatChange={setAiChatInput}
          onSendChat={sendAiChat}
          onAnalyzeTrade={analyzeTrade}
          onAnalyzeChart={analyzeChart}
          isPro={isPro}
          language={language}
          user={user}
          profile={profile}
          chartAnimated={chartAnimated}
          hasMounted={true}
          tradingAccounts={tradingAccounts}
          fetchData={fetchData}
          selectedAccountId={selectedAccountId}
          setSelectedAccountId={handleSetSelectedAccountId}
          setActiveTab={setActiveTab}
          tradesPagination={tradesPagination}
          loadingMoreTrades={loadingMoreTrades}
          onLoadMoreTrades={loadMoreTrades}
        />
      </main>

      {/* Demo Data Modal */}
      <DemoDataModal
        isOpen={demoDataModalOpen}
        onClose={() => setDemoDataModalOpen(false)}
        onLoadComplete={fetchData}
        language={language}
      />

      {/* All Modals */}
      <DashboardModals
        // Modal states
        editTradeOpen={editTradeOpen}
        setEditTradeOpen={setEditTradeOpen}
        viewTradeOpen={viewTradeOpen}
        setViewTradeOpen={setViewTradeOpen}
        deleteTradeOpen={deleteTradeOpen}
        setDeleteTradeOpen={setDeleteTradeOpen}
        shareCardOpen={shareCardOpen}
        setShareCardOpen={setShareCardOpen}
        addJournalOpen={addJournalOpen}
        setAddJournalOpen={setAddJournalOpen}
        addWatchlistOpen={addWatchlistOpen}
        setAddWatchlistOpen={setAddWatchlistOpen}
        planSelectionModalOpen={planSelectionModalOpen}
        setPlanSelectionModalOpen={setPlanSelectionModalOpen}
        paymentModalOpen={paymentModalOpen}
        setPaymentModalOpen={setPaymentModalOpen}
        paywallModalOpen={paywallModalOpen}
        setPaywallModalOpen={setPaywallModalOpen}
        onLoadSampleData={handleLoadSampleData}
        addTradeOpen={addTradeOpen}
        setAddTradeOpen={setAddTradeOpen}
        addAccountOpen={isAddAccountOpen}
        setAddAccountOpen={setIsAddAccountOpen}

        // Trade-related
        formData={formData}
        selectedTrade={selectedTrade}
        saving={saving}
        setFormData={setFormData}
        setSelectedTrade={setSelectedTrade}
        emptyFormData={emptyFormData}
        handleFormChange={handleFormChange}
        handleFormTypeChange={handleFormTypeChange}
        handleFormSessionChange={handleFormSessionChange}
        handleNumberInput={handleNumberInput}
        handleAddTrade={handleAddTrade}
        handleEditTrade={handleEditTrade}
        handleDeleteTrade={handleDeleteTrade}
        openEditModal={openEditModal}
        openDeleteModal={openDeleteModal}

        // Journal-related
        journalForm={journalForm}
        setJournalForm={setJournalForm}
        handleAddJournal={handleAddJournal}
        viewJournalOpen={viewJournalOpen}
        setViewJournalOpen={setViewJournalOpen}
        editJournalOpen={editJournalOpen}
        setEditJournalOpen={setEditJournalOpen}
        selectedJournal={selectedJournal}
        setSelectedJournal={setSelectedJournal}
        handleEditJournalSave={handleEditJournalSave}

        // Watchlist-related
        watchlistForm={watchlistForm}
        setWatchlistForm={setWatchlistForm}
        handleAddWatchlist={handleAddWatchlist}

        // User & Plan
        user={user}
        handleSignOut={handleSignOut}
        handleSelectPlan={handleSelectPlan}
        handlePaymentSuccess={handlePaymentSuccess}
        proTrialCount={proTrialCount}
        language={language}
        tradingAccounts={tradingAccounts}
        fetchData={fetchData}
      />
    {/* Dashboard CS Support Bot */}
      <DashboardCSBotWidget
        language={language}
        userName={profile?.full_name || user?.email?.split('@')[0]}
        isPro={isPro}
      />
    </div>
    </ContextGuideProvider>
  )
}
