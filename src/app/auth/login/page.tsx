'use client'

import React, { useState, useRef, useCallback, useEffect, Suspense } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { Mail, Lock, Eye, EyeOff, ArrowRight, AlertCircle, Loader2, RefreshCw, ShieldCheck, Send, User, Tag, Sparkles, CheckCircle } from 'lucide-react'

// ============================================
// Google "G" logo (inline SVG — lucide tidak punya ikon brand)
// ============================================
function GoogleIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M23.49 12.27c0-.85-.08-1.66-.22-2.45H12v4.64h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.09 3.56-5.16 3.56-8.81z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.96-1.07 7.94-2.91l-3.87-3c-1.07.72-2.44 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.29v3.1A12 12 0 0 0 12 24z" />
      <path fill="#FBBC05" d="M5.27 14.28A7.2 7.2 0 0 1 4.89 12c0-.79.14-1.56.38-2.28v-3.1H1.29a12 12 0 0 0 0 10.76l3.98-3.1z" />
      <path fill="#EA4335" d="M12 4.76c1.76 0 3.34.6 4.58 1.79l3.44-3.44A11.97 11.97 0 0 0 12 0 12 12 0 0 0 1.29 6.82l3.98 3.1C6.22 6.87 8.87 4.76 12 4.76z" />
    </svg>
  )
}

// ============================================
// Device fingerprint
// ============================================
function generateDeviceId(): string {
  if (typeof window === 'undefined') return ''
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  let fp = ''
  try {
    if (ctx) { ctx.textBaseline = 'top'; ctx.font = '14px Arial'; ctx.fillText('fp', 2, 2); fp += canvas.toDataURL().slice(-50) }
    fp += `${screen.width}x${screen.height}x${screen.colorDepth}`
    fp += Intl.DateTimeFormat().resolvedOptions().timeZone + navigator.language + navigator.platform
    let hash = 0
    for (let i = 0; i < fp.length; i++) { hash = ((hash << 5) - hash) + fp.charCodeAt(i); hash = hash & hash }
    return `DEV${Math.abs(hash).toString(36).toUpperCase()}`
  } catch { return `DEV${Date.now().toString(36).toUpperCase()}` }
}

// ============================================
// Input field (matches reference .input-lux)
// ============================================
function LuxInput({ icon: Icon, placeholder, value, onChange, type = 'text', required, rightElement, mono, error: hasError, onClearError }: {
  icon?: React.ComponentType<{ className?: string; style?: React.CSSProperties }>
  placeholder?: string
  value: string
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void
  type?: string
  required?: boolean
  rightElement?: React.ReactNode
  mono?: boolean
  error?: boolean
  onClearError?: () => void
}) {
  const [focused, setFocused] = React.useState(false)

  return (
    <div className="relative flex items-center">
      {Icon && (
        <Icon
          className="absolute left-4 w-4 h-4 pointer-events-none transition-colors duration-300"
          style={{ color: focused ? '#06b6d4' : hasError ? 'rgba(239,68,68,0.7)' : 'rgba(255,255,255,0.4)' }}
        />
      )}
      <input
        type={type}
        placeholder={placeholder}
        value={value}
        onChange={(e) => { onChange(e); onClearError?.() }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        required={required}
        className={
          `w-full transition-all duration-300 outline-none ${mono ? 'font-[JetBrains_Mono,monospace]' : ''} ` +
          (hasError
            ? 'auth-input-error'
            : 'auth-input'
          )
        }
      />
      {rightElement && <div className="absolute right-3">{rightElement}</div>}
    </div>
  )
}

// ============================================
// Main Auth Page (Login + Register in one card)
// ============================================
function AuthPage() {
  const router = useRouter()
  const searchParams = useSearchParams()

  // SECURITY (audit #12): anti open-redirect — hanya path relatif dalam situs.
  // `//evil.com`, `/\evil.com`, dan URL absolut (https://...) digantikan
  // fallback, jadi ?redirect= tak bisa lagi melempar user ke domain luar.
  const safeRedirect = (raw: string | null): string => {
    const fallback = '/dashboard'
    if (!raw) return fallback
    if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\') || raw.includes('://')) return fallback
    return raw
  }
  const redirectPath = safeRedirect(searchParams.get('redirect'))

  // View toggle
  const [view, setView] = useState<'login' | 'register'>('login')
  const [transitioning, setTransitioning] = useState(false)

  // Shared fields
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)

  // Login state
  const [loginLoading, setLoginLoading] = useState(false)
  const [googleLoading, setGoogleLoading] = useState(false)
  const [loginError, setLoginError] = useState('')
  const [loginSuccess, setLoginSuccess] = useState('')
  const [isResending, setIsResending] = useState(false)
  const [showResend, setShowResend] = useState(false)
  const [loginFieldErrors, setLoginFieldErrors] = useState<Record<string, boolean>>({})

  // Register state
  const [fullName, setFullName] = useState('')
  const [referralCode, setReferralCode] = useState('')
  const [regLoading, setRegLoading] = useState(false)
  const [regError, setRegError] = useState('')
  const [regSuccess, setRegSuccess] = useState(false)
  const [termsChecked, setTermsChecked] = useState(false)
  const [termsError, setTermsError] = useState(false)
  const [regFieldErrors, setRegFieldErrors] = useState<Record<string, boolean>>({})

  // 3D Tilt
  const containerRef = useRef<HTMLDivElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const [tilt, setTilt] = useState({ x: 0, y: 0 })
  const [mousePos, setMousePos] = useState({ x: 50, y: 50 })
  const isTouch = useRef(false)

  useEffect(() => {
    isTouch.current = 'ontouchstart' in window || navigator.maxTouchPoints > 0
    const ref = searchParams.get('ref')
    if (ref) { setReferralCode(ref.toUpperCase()); setView('register') }
    /* FIX (29 Nov): habis verifikasi email, user dialihkan ke sini dengan
       email sudah terisi + banner sukses — tidak perlu ketik email lagi. */
    const verifiedEmail = searchParams.get('email')
    if (verifiedEmail) setEmail(verifiedEmail)
    if (searchParams.get('verified') === '1') {
      setView('login')
      setLoginSuccess('Email terverifikasi! Silakan login dengan password kamu.')
    }
    /* FIX (1 Des): callback OAuth kini Route Handler server-side — gagal
       tukar kode → balik ke sini dengan ?auth_error= (pesan Indonesia).
       Tampilkan di banner error login yang sudah ada. */
    const authError = searchParams.get('auth_error')
    if (authError) {
      setView('login')
      setLoginError(authError)
    }
  }, [searchParams])

  // 3D tilt handler
  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    if (isTouch.current || !containerRef.current) return
    const rect = containerRef.current.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const cx = rect.width / 2
    const cy = rect.height / 2
    setTilt({ x: ((y - cy) / cy) * -8, y: ((x - cx) / cx) * 8 })
    setMousePos({ x: (x / rect.width) * 100, y: (y / rect.height) * 100 })
  }, [])

  const handleMouseLeave = useCallback(() => {
    setTilt({ x: 0, y: 0 })
  }, [])

  // View toggle
  const switchView = (to: 'login' | 'register') => {
    if (to === view || transitioning) return
    setTransitioning(true)
    setTimeout(() => {
      setView(to)
      setTransitioning(false)
    }, 150)
  }

  // Password strength
  const hasMin = password.length >= 8
  const hasUpper = /[A-Z]/.test(password)
  const hasLower = /[a-z]/.test(password)
  const hasNum = /[0-9]/.test(password)
  const hasSpec = /[!@#$%^&*()_+\-=\[\]{};':"|<>,.?\/`~]/.test(password)

  // ---- LOGIN HANDLER ----
  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoginError(''); setLoginSuccess(''); setLoginFieldErrors({}); setShowResend(false)
    const errs: Record<string, boolean> = {}
    if (!email) errs.email = true
    if (!password) errs.password = true
    if (Object.keys(errs).length) { setLoginFieldErrors(errs); setLoginError('Email dan password harus diisi ya'); return }
    setLoginLoading(true)

    // Get Supabase client for browser (async version)
    const { getClientBrowserAsync } = await import('@/lib/supabase-browser')
    const supabaseClient = await getClientBrowserAsync()
    if (!supabaseClient) {
      setLoginError('Gagal memuat Supabase. Silakan refresh halaman.')
      setLoginLoading(false)
      return
    }

    try {
      const { data, error: signInError } = await supabaseClient.auth.signInWithPassword({ email, password })
      if (signInError) {
        const msg = signInError.message?.toLowerCase() || ''
        if (msg.includes('too many requests') || msg.includes('rate limit')) { setLoginError('Terlalu banyak percobaan login. Tunggu beberapa menit ya.'); setLoginLoading(false); return }
        if (msg.includes('email not confirmed')) { setLoginError('Email belum diverifikasi. Cek inbox/spam kamu, atau klik tombol di bawah.'); setShowResend(true); setLoginLoading(false); return }
        if (msg.includes('invalid login credentials') || msg.includes('invalid credentials')) { setLoginError('Email atau password salah. Coba lagi atau reset password.'); setLoginLoading(false); return }
        setLoginError(signInError.message || 'Login gagal.'); setLoginLoading(false); return
      }
      if (data.session && data.user) {
        try {
          await fetch('/api/auth/sync-user', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: data.user.id, email: data.user.email, fullName: data.user.user_metadata?.display_name || data.user.user_metadata?.name || data.user.email?.split('@')[0] }) })
        } catch { /* non-critical */ }
        window.location.href = redirectPath
      } else { setLoginError('Login gagal.'); setLoginLoading(false) }
    } catch { setLoginError('Koneksi bermasalah. Cek internet kamu.'); setLoginLoading(false) }
  }

  // ---- GOOGLE OAUTH (1 Des 2026) ----
  // Tombol "Lanjutkan dengan Google" → Supabase signInWithOAuth, balik ke
  // /auth/callback yang SUDAH menangani penukaran ?code= jadi sesi (dipakai
  // juga oleh link verifikasi email). Syarat server: provider Google harus
  // AKTIF di Supabase Auth (Client ID + Secret dari Google Cloud Console).
  // Kalau belum aktif, Supabase mengembalikan "provider is not enabled".
  const handleGoogleAuth = async () => {
    setLoginError(''); setRegError('')
    setGoogleLoading(true)
    const { getClientBrowserAsync } = await import('@/lib/supabase-browser')
    const supabaseClient = await getClientBrowserAsync()
    if (!supabaseClient) {
      setLoginError('Gagal memuat Supabase. Silakan refresh halaman.')
      setGoogleLoading(false)
      return
    }
    // Bawa kode referral lewat Google OAuth (10 Des): sama seperti halaman
    // signup — simpan di cookie lx_ref sebelum redirect ke Google.
    if (referralCode.trim()) {
      document.cookie = `lx_ref=${encodeURIComponent(referralCode.trim().toUpperCase())}; path=/; max-age=1800; SameSite=Lax`
    }
    const { error } = await supabaseClient.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/auth/callback` },
    })
    if (error) {
      const msg = error.message?.toLowerCase() || ''
      if (msg.includes('not enabled') || msg.includes('unsupported provider')) {
        setLoginError('Login Google belum diaktifkan di server. Aktifkan dulu provider Google di Supabase Auth.')
      } else {
        setLoginError(error.message || 'Login Google gagal.')
      }
      setGoogleLoading(false)
    }
    // Sukses → browser dialihkan ke Google, halaman ini ditinggalkan.
  }

  // ---- RESEND VERIFICATION ----
  const handleResend = async () => {
    if (!email) { setLoginError('Masukkan email kamu terlebih dahulu'); return }
    setIsResending(true); setLoginError(''); setLoginSuccess('')
    try {
      const res = await fetch('/api/auth/resend-verification', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) })
      const data = await res.json()
      if (!res.ok) { setLoginError(data.error || 'Gagal mengirim ulang.'); return }
      setLoginSuccess(data.message || 'Email verifikasi baru sudah dikirim!')
    } catch { setLoginError('Gagal kirim ulang.') } finally { setIsResending(false) }
  }

  // ---- REGISTER HANDLER ----
  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault()
    setRegError(''); setRegFieldErrors({}); setTermsError(false)
    if (!termsChecked) { setTermsError(true); setTimeout(() => setTermsError(false), 500); setRegError('Anda harus menyetujui Syarat & Ketentuan.'); return }
    if (!hasMin || !hasUpper || !hasLower || !hasNum || !hasSpec) { setRegError('Password tidak memenuhi syarat (min 8, huruf besar, kecil, angka, simbol)'); return }
    const errs: Record<string, boolean> = {}
    if (!fullName) errs.name = true
    if (!email) errs.email = true
    if (!password) errs.password = true
    if (Object.keys(errs).length) { setRegFieldErrors(errs); setRegError('Semua field harus diisi ya'); return }
    setRegLoading(true)
    try {
      const res = await fetch('/api/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password, fullName, deviceId: generateDeviceId() || null, referralCode: referralCode || null }) })
      const data = await res.json()
      if (!res.ok) { setRegError(data.error || 'Gagal membuat akun'); setRegLoading(false); return }
      if (data.emailSent) { setRegSuccess(true) } else { setRegError('Akun dibuat tapi gagal kirim email verifikasi. Hubungi admin.') }
    } catch (err: unknown) { setRegError(err instanceof Error ? err.message : 'Gagal membuat akun') } finally { setRegLoading(false) }
  }

  // ---- SUCCESS SCREEN ----
  if (regSuccess) {
    return (
      <div className="auth-page">
        <AuthBg />
        <div className="auth-noise" />
        <div className="w-full flex flex-col items-center relative z-10">
          <div className="auth-perspective w-full max-w-md relative">
            <div className="auth-glass-card p-8 md:p-10">
              {/* Spinning Logo */}
              <SpinningLogo />
              <div className="flex justify-center mb-6">
                <div className="w-16 h-16 rounded-full bg-emerald-500/20 flex items-center justify-center">
                  <CheckCircle className="w-8 h-8 text-emerald-400" />
                </div>
              </div>
              <div className="text-center mb-6">
                <h2 className="text-2xl font-light text-white tracking-wide mb-2">Akun Berhasil Dibuat!</h2>
                <p className="text-xs text-gray-500 font-[JetBrains_Mono,monospace]">Kami sudah kirim email verifikasi ke:</p>
                <p className="text-cyan-400 font-semibold text-lg mt-3">{email}</p>
              </div>
              <div className="auth-surface rounded-xl p-4 mb-4">
                <p className="text-gray-500 text-[11px] leading-relaxed">
                  Cek <strong className="text-gray-400">inbox, spam, atau folder promosi</strong> kamu. Email dari <span className="text-cyan-400/70">noreply@luxtradee.web.id</span>
                </p>
              </div>
              <p className="text-gray-600 text-[10px] font-[JetBrains_Mono,monospace] mb-6 text-center">Link verifikasi berlaku 24 jam.</p>
              <button onClick={() => switchView('login')} className="auth-glow-btn w-full py-3.5">
                Login Sekarang <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
          <p className="text-center mt-8 text-[10px] text-gray-700 font-[JetBrains_Mono,monospace] uppercase tracking-widest">© 2026 LuxTradee. All rights reserved.</p>
        </div>
      </div>
    )
  }

  return (
    <div className="auth-page">
      <AuthBg />
      <div className="auth-noise" />

      <div ref={containerRef} onMouseMove={handleMouseMove} onMouseLeave={handleMouseLeave} className="auth-perspective w-full max-w-md relative z-10">
        <div
          ref={cardRef}
          className="auth-glass-card p-8 md:p-10"
          style={{
            transform: `rotateX(${tilt.x}deg) rotateY(${tilt.y}deg) ${tilt.x === 0 && tilt.y === 0 ? '' : 'scale(1.02)'}`,
          }}
        >
          {/* Glare layer */}
          <div className="auth-glare" style={{ background: `radial-gradient(circle at ${mousePos.x}% ${mousePos.y}%, rgba(255,255,255,0.06), transparent 40%)`, opacity: (tilt.x !== 0 || tilt.y !== 0) ? 1 : 0 }} />

          {/* Spinning Logo */}
          <SpinningLogo />

          <div style={{ transform: 'translateZ(20px)' }}>
            {/* ========== LOGIN VIEW ========== */}
            <div className="auth-view" style={{ opacity: view === 'login' && !transitioning ? 1 : 0, transform: view === 'login' && !transitioning ? 'translateY(0)' : 'translateY(10px)', pointerEvents: view === 'login' && !transitioning ? 'auto' : 'none', display: view === 'login' || transitioning ? 'block' : 'none' }}>
              <div className="mb-8 text-center">
                <h1 className="text-2xl font-light text-white tracking-wide mb-2">Selamat Datang Kembali</h1>
                <p className="text-xs text-gray-500 font-[JetBrains_Mono,monospace]">Masuk untuk melanjutkan jurnal trading Anda.</p>
              </div>

              {/* Error */}
              {loginError && (
                <div className="flex flex-col gap-2 mb-5">
                  <div className="flex items-start gap-2 p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-red-400 text-sm">
                    <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" /><span>{loginError}</span>
                  </div>
                  {showResend && (
                    <button type="button" onClick={handleResend} disabled={isResending} className="w-full flex items-center justify-center gap-2 py-2.5 bg-blue-500/10 border border-blue-500/30 text-blue-400 text-xs font-medium rounded-lg hover:bg-blue-500/20 transition-colors disabled:opacity-50">
                      {isResending ? <><Loader2 className="w-3.5 h-3.5 animate-spin" /> Mengirim...</> : <><RefreshCw className="w-3.5 h-3.5" /> Kirim Ulang Link Verifikasi</>}
                    </button>
                  )}
                </div>
              )}
              {loginSuccess && (
                <div className="flex items-start gap-2 p-3 mb-5 bg-emerald-500/10 border border-emerald-500/30 rounded-lg text-emerald-400 text-sm">
                  <Send className="w-4 h-4 flex-shrink-0 mt-0.5" /><span>{loginSuccess}</span>
                </div>
              )}

              <form onSubmit={handleLogin} noValidate className="space-y-5">
                <div>
                  <label className="text-[10px] font-[JetBrains_Mono,monospace] text-gray-500 uppercase tracking-widest mb-2 block">Email atau Username</label>
                  <LuxInput icon={Mail} placeholder="nama@email.com" value={email} onChange={e => setEmail(e.target.value)} required mono error={loginFieldErrors.email} onClearError={() => setLoginFieldErrors(p => ({ ...p, email: false }))} />
                </div>
                <div>
                  <div className="flex justify-between items-center mb-2">
                    <label className="text-[10px] font-[JetBrains_Mono,monospace] text-gray-500 uppercase tracking-widest">Password</label>
                    <Link prefetch={false} href="/auth/forgot-password" className="text-[10px] font-[JetBrains_Mono,monospace] text-cyan-400 transition-all hover:text-cyan-300" style={{ textShadow: '0 0 8px rgba(6,182,212,0.4)' }}>Lupa Password?</Link>
                  </div>
                  <LuxInput icon={Lock} type={showPassword ? 'text' : 'password'} placeholder="••••••••••••" value={password} onChange={e => setPassword(e.target.value)} required mono error={loginFieldErrors.password} onClearError={() => setLoginFieldErrors(p => ({ ...p, password: false }))} rightElement={
                    <button type="button" onClick={() => setShowPassword(!showPassword)} className="text-white/30 hover:text-cyan-400 transition-colors bg-transparent border-none cursor-pointer">
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  } />
                </div>
                <div style={{ transform: 'translateZ(60px)' }} className="pt-4">
                  <button type="submit" disabled={loginLoading} className="auth-glow-btn w-full py-3.5">
                    {loginLoading ? <><Loader2 className="w-4 h-4 animate-spin" /> Masuk...</> : <>Masuk ke Dashboard <ArrowRight className="w-4 h-4" /></>}
                  </button>
                  <p className="mt-4 text-[10px] text-gray-600 flex items-center justify-center gap-1.5 font-[JetBrains_Mono,monospace]">
                    <ShieldCheck className="w-3 h-3" /> Data Anda dilindungi enkripsi end-to-end
                  </p>
                </div>
              </form>

              {/* ---- Login Google ---- */}
              <div className="mt-6">
                <div className="flex items-center gap-3 mb-4">
                  <div className="h-px flex-1 bg-white/10" />
                  <span className="text-[10px] font-[JetBrains_Mono,monospace] text-gray-500 uppercase tracking-widest">atau</span>
                  <div className="h-px flex-1 bg-white/10" />
                </div>
                <button type="button" onClick={handleGoogleAuth} disabled={googleLoading} className="w-full flex items-center justify-center gap-3 py-3 bg-white text-gray-800 text-sm font-semibold rounded-xl hover:bg-gray-100 transition-colors disabled:opacity-60">
                  {googleLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <GoogleIcon />}
                  Lanjutkan dengan Google
                </button>
              </div>

              <div className="mt-6 text-center">
                <p className="text-xs text-gray-500 font-light">Belum punya akun?
                  <button type="button" onClick={() => switchView('register')} className="text-cyan-400 font-medium hover:underline transition-all ml-1">Daftar gratis</button>
                </p>
              </div>
            </div>

            {/* ========== REGISTER VIEW ========== */}
            <div className="auth-view" style={{ opacity: view === 'register' && !transitioning ? 1 : 0, transform: view === 'register' && !transitioning ? 'translateY(0)' : 'translateY(10px)', pointerEvents: view === 'register' && !transitioning ? 'auto' : 'none', display: view === 'register' || transitioning ? 'block' : 'none' }}>
              <div className="mb-8 text-center">
                <h1 className="text-2xl font-light text-white tracking-wide mb-2">Buat Akun Baru</h1>
                <p className="text-xs text-gray-500 font-[JetBrains_Mono,monospace]">Mulai bangun edge trading Anda hari ini.</p>
              </div>

              {regError && (
                <div className="flex items-start gap-2 p-3 mb-5 bg-red-500/10 border border-red-500/30 rounded-lg text-red-400 text-sm">
                  <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" /><span>{regError}</span>
                </div>
              )}

              <form onSubmit={handleRegister} noValidate className="space-y-4">
                <div>
                  <label className="text-[10px] font-[JetBrains_Mono,monospace] text-gray-500 uppercase tracking-widest mb-2 block">Nama Lengkap</label>
                  <LuxInput icon={User} placeholder="Nama lengkap kamu" value={fullName} onChange={e => setFullName(e.target.value)} required error={regFieldErrors.name} onClearError={() => setRegFieldErrors(p => ({ ...p, name: false }))} />
                </div>
                <div>
                  <label className="text-[10px] font-[JetBrains_Mono,monospace] text-gray-500 uppercase tracking-widest mb-2 block">Email</label>
                  <LuxInput icon={Mail} placeholder="nama@email.com" value={email} onChange={e => setEmail(e.target.value)} required mono error={regFieldErrors.email} onClearError={() => setRegFieldErrors(p => ({ ...p, email: false }))} />
                </div>
                <div>
                  <label className="text-[10px] font-[JetBrains_Mono,monospace] text-gray-500 uppercase tracking-widest mb-2 block">Password</label>
                  <LuxInput icon={Lock} type={showPassword ? 'text' : 'password'} placeholder="Min. 8 karakter" value={password} onChange={e => setPassword(e.target.value)} required mono error={regFieldErrors.password} onClearError={() => setRegFieldErrors(p => ({ ...p, password: false }))} rightElement={
                    <button type="button" onClick={() => setShowPassword(!showPassword)} className="text-white/30 hover:text-cyan-400 transition-colors bg-transparent border-none cursor-pointer">
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  } />
                  {password && (
                    <div className="grid grid-cols-2 gap-x-3 gap-y-2 mt-2">
                      {[{ ok: hasMin, l: 'Min. 8 karakter' }, { ok: hasUpper, l: 'Huruf besar' }, { ok: hasLower, l: 'Huruf kecil' }, { ok: hasNum, l: 'Angka' }, { ok: hasSpec, l: 'Simbol (!@#)' }].map(i => (
                        <div key={i.l} className={`flex items-center gap-1.5 text-[11px] ${i.ok ? 'text-emerald-400' : 'text-gray-600'}`}>
                          <div className={`w-1.5 h-1.5 rounded-full ${i.ok ? 'bg-emerald-400' : 'bg-white/20'}`} />{i.l}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div>
                  <label className="text-[10px] font-[JetBrains_Mono,monospace] text-gray-500 uppercase tracking-widest mb-2 block">Kode Referral / Promo (Opsional)</label>
                  <LuxInput icon={Tag} placeholder="Kode referral (opsional)" value={referralCode} onChange={e => setReferralCode(e.target.value.toUpperCase())} mono />
                </div>
                <div className="flex items-start gap-3 pt-2">
                  <input type="checkbox" checked={termsChecked} onChange={e => { setTermsChecked(e.target.checked); setTermsError(false) }} className="auth-checkbox" />
                  <label className="text-[11px] text-gray-400 font-light leading-relaxed cursor-pointer" onClick={() => { setTermsChecked(!termsChecked); setTermsError(false) }}>
                    Saya menyetujui <a href="/terms" className="text-cyan-400 hover:underline">Syarat & Ketentuan</a> serta <a href="/privacy" className="text-cyan-400 hover:underline">Kebijakan Privasi</a> LuxTradee.
                  </label>
                </div>
                <div style={{ transform: 'translateZ(60px)' }} className="pt-4">
                  <button type="submit" disabled={regLoading} className="auth-glow-btn w-full py-3.5 disabled:opacity-50">
                    {regLoading ? <><Loader2 className="w-4 h-4 animate-spin" /> Membuat akun...</> : <>Buat Akun Gratis <Sparkles className="w-4 h-4" /></>}
                  </button>
                  <p className="mt-4 text-[10px] text-gray-600 flex items-center justify-center gap-1.5 font-[JetBrains_Mono,monospace]">
                    <ShieldCheck className="w-3 h-3" /> Data Anda dilindungi enkripsi end-to-end
                  </p>
                </div>
              </form>

              {/* ---- Daftar dengan Google ---- */}
              <div className="mt-6">
                <div className="flex items-center gap-3 mb-4">
                  <div className="h-px flex-1 bg-white/10" />
                  <span className="text-[10px] font-[JetBrains_Mono,monospace] text-gray-500 uppercase tracking-widest">atau</span>
                  <div className="h-px flex-1 bg-white/10" />
                </div>
                <button type="button" onClick={handleGoogleAuth} disabled={googleLoading} className="w-full flex items-center justify-center gap-3 py-3 bg-white text-gray-800 text-sm font-semibold rounded-xl hover:bg-gray-100 transition-colors disabled:opacity-60">
                  {googleLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <GoogleIcon />}
                  Daftar dengan Google
                </button>
              </div>

              <div className="mt-6 text-center">
                <p className="text-xs text-gray-500 font-light">Sudah punya akun?
                  <button type="button" onClick={() => switchView('login')} className="text-cyan-400 font-medium hover:underline transition-all ml-1">Masuk di sini</button>
                </p>
              </div>
            </div>
          </div>
        </div>

        <p className="text-center mt-8 text-[10px] text-gray-700 font-[JetBrains_Mono,monospace] uppercase tracking-widest relative z-10">© 2026 LuxTradee. All rights reserved.</p>
      </div>
    </div>
  )
}

// ============================================
// Background (kept as component for reuse)
// ============================================
function AuthBg() {
  return (
    <>
      {/* Ambient gradients */}
      <div className="auth-ambient" />
      {/* Floating Orbs */}
      <div className="auth-orb auth-orb-1" />
      <div className="auth-orb auth-orb-2" />
      <div className="auth-orb auth-orb-3" />
      {/* Grid Floor */}
      <div className="auth-grid-floor" />
      {/* Large background watermark logo */}
      <div className="fixed inset-0 flex items-center justify-center pointer-events-none" style={{ zIndex: 2 }}>
        <div style={{
          width: 'clamp(280px, 55vw, 500px)',
          height: 'clamp(280px, 55vw, 500px)',
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          animation: 'auth-logo-spin 25s linear infinite',
        }}>
          <Image src="/logo.png" alt="" width={500} height={500} className="object-contain" style={{
            opacity: 0.04,
            filter: 'drop-shadow(0 0 60px rgba(59,130,246,0.15)) drop-shadow(0 0 120px rgba(6,182,212,0.08))',
          }} priority={false} />
        </div>
      </div>
    </>
  )
}

// ============================================
// Spinning Logo (placed above form, not behind)
// ============================================
function SpinningLogo() {
  return (
    <div className="w-full flex justify-center mb-5 relative z-10">
      <div
        style={{
          animation: 'auth-logo-spin 16s linear infinite',
          width: 'clamp(60px, 14vw, 90px)',
          height: 'clamp(60px, 14vw, 90px)',
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {/* Glow ring behind */}
        <div
          style={{
            position: 'absolute',
            inset: '-60%',
            borderRadius: '50%',
            background: 'radial-gradient(circle, rgba(59,130,246,0.15) 0%, rgba(6,182,212,0.08) 40%, transparent 70%)',
            filter: 'blur(20px)',
            animation: 'auth-logo-glow 5s ease-in-out infinite',
            pointerEvents: 'none',
          }}
        />
        <Image
          src="/logo.png"
          alt=""
          width={90}
          height={90}
          className="object-contain"
          style={{
            opacity: 0.85,
            filter: 'drop-shadow(0 0 25px rgba(59,130,246,0.5)) drop-shadow(0 0 50px rgba(6,182,212,0.3))',
          }}
          priority={false}
        />
      </div>
    </div>
  )
}

// ============================================
// Export
// ============================================
export default function LoginPage() {
  return (
    <Suspense fallback={<div className="auth-page"><Loader2 className="w-8 h-8 text-blue-400 animate-spin" /></div>}>
      <AuthPage />
    </Suspense>
  )
}