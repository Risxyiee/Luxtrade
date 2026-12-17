'use client'

// CRITICAL: Force dynamic rendering untuk Cloudflare Workers
export const dynamic = 'force-dynamic'

import { useState, useEffect, useCallback } from 'react'
import {
  Filter, Loader2, ShieldX, RefreshCw, ArrowLeft, Users, CalendarDays,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Card, CardContent, CardHeader, CardTitle, CardDescription,
} from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { toast } from 'sonner'
import { getClientBrowserAsync } from '@/lib/supabase-browser'
import Link from 'next/link'

interface FunnelStage {
  key: string
  label: string
  count: number
}

interface LatestUser {
  email: string
  fullName: string | null
  emailVerified: boolean
  isPro: boolean
  subscriptionUntil: string | null
  referredByCode: string | null
  createdAt: string
}

const formatDate = (date: string): string =>
  new Intl.DateTimeFormat('id-ID', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  }).format(new Date(date))

const formatDay = (date: string): string =>
  new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short' })
    .format(new Date(`${date}T00:00:00+07:00`))

export default function AdminFunnelPage() {
  const [checkingAuth, setCheckingAuth] = useState(true)
  const [isAuthorized, setIsAuthorized] = useState(false)
  const [loading, setLoading] = useState(true)
  const [funnel, setFunnel] = useState<FunnelStage[]>([])
  const [latestUsers, setLatestUsers] = useState<LatestUser[]>([])
  const [signups14d, setSignups14d] = useState<{ date: string; count: number }[]>([])

  const ADMIN_EMAILS = ['luxtradee@gmail.com']

  useEffect(() => {
    let cancelled = false
    const timeout = setTimeout(async () => {
      if (cancelled) return
      try {
        const supabase = await getClientBrowserAsync()
        if (!supabase) return
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) {
          setIsAuthorized(false)
          return
        }
        const email = user.email?.toLowerCase() || ''
        if (ADMIN_EMAILS.includes(email)) {
          setIsAuthorized(true)
        } else {
          const { data: profile } = await supabase
            .from('profiles')
            .select('role')
            .eq('id', user.id)
            .single()
          setIsAuthorized(profile?.role === 'ADMIN' || profile?.role === 'SUPER_ADMIN')
        }
      } catch {
        setIsAuthorized(false)
      } finally {
        setCheckingAuth(false)
      }
    }, 1000)
    return () => { cancelled = true; clearTimeout(timeout) }
  }, [])

  const fetchData = useCallback(async () => {
    if (!isAuthorized) return
    setLoading(true)
    try {
      const res = await fetch('/api/admin/funnel', { credentials: 'include' })
      if (res.ok) {
        const data = await res.json()
        setFunnel(data.funnel ?? [])
        setLatestUsers(data.latestUsers ?? [])
        setSignups14d(data.signups14d ?? [])
      } else {
        toast.error('Gagal memuat data funnel')
      }
    } catch {
      toast.error('Gagal terhubung ke server')
    } finally {
      setLoading(false)
    }
  }, [isAuthorized])

  useEffect(() => {
    if (isAuthorized) fetchData()
  }, [isAuthorized, fetchData])

  if (checkingAuth) {
    return (
      <div className="min-h-screen bg-[#050507] flex items-center justify-center">
        <Loader2 className="w-8 h-8 text-blue-500 animate-spin" />
      </div>
    )
  }

  if (!isAuthorized) {
    return (
      <div className="min-h-screen bg-[#050507] flex flex-col items-center justify-center gap-6 px-4">
        <div className="p-4 rounded-2xl bg-red-500/10 border border-red-500/20">
          <ShieldX className="w-12 h-12 text-red-400" />
        </div>
        <div className="text-center space-y-2">
          <h1 className="text-2xl font-bold text-white">Access Denied</h1>
          <p className="text-[#8892b0] max-w-md">
            Halaman ini hanya untuk admin.
          </p>
        </div>
        <Link prefetch={false} href="/dashboard">
          <Button variant="outline" className="border-white/[0.06] text-[#8892b0] hover:text-[#f0f2ff] hover:bg-white/[0.03]">
            <ArrowLeft className="w-4 h-4 mr-2" />
            Kembali ke Dashboard
          </Button>
        </Link>
      </div>
    )
  }

  const maxCount = Math.max(1, ...funnel.map((s) => s.count))
  const maxSignup = Math.max(1, ...signups14d.map((s) => s.count))

  return (
    <div className="min-h-screen bg-[#050507] relative">
      <div className="fixed top-0 left-1/2 -translate-x-1/2 w-[60%] h-[40%] pointer-events-none" aria-hidden="true" style={{ background: 'radial-gradient(circle, rgba(59,130,246,0.12) 0%, rgba(6,182,212,0.08) 30%, rgba(16,185,129,0.04) 50%, transparent 70%)' }} />
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        {/* Header */}
        <div className="bg-[#050507]/90 backdrop-blur-xl border border-white/[0.06] rounded-xl p-4 sm:p-6 relative flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="absolute bottom-0 left-0 right-0 h-px bg-gradient-to-r from-transparent via-blue-500/40 to-transparent pointer-events-none" />
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-xl bg-gradient-to-br from-blue-600 to-blue-800 shadow-lg shadow-blue-900/30">
              <Filter className="w-5 h-5 text-white" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-white tracking-tight">Funnel User</h1>
              <p className="text-sm text-[#8892b0] mt-0.5">
                User berhenti di tahap mana, dari daftar sampai bayar PRO
              </p>
            </div>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={fetchData}
            disabled={loading}
            className="border-white/[0.06] text-[#8892b0] hover:text-[#f0f2ff] hover:bg-white/[0.03] w-fit"
          >
            <RefreshCw className={`w-4 h-4 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </Button>
        </div>

        {/* Funnel */}
        <Card className="bg-[#0e1117]/80 backdrop-blur-xl border-white/[0.06]">
          <CardHeader className="pb-4">
            <div className="flex items-center gap-2">
              <Filter className="w-5 h-5 text-cyan-400" />
              <CardTitle className="text-white text-lg">Tahapan User</CardTitle>
            </div>
            <CardDescription className="text-white/30">
              Persen dihitung dari tahap sebelumnya — penurunan terbesar adalah titik user paling banyak berhenti
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {loading ? (
              <div className="flex items-center gap-2 text-[#8892b0] text-sm py-6">
                <Loader2 className="w-4 h-4 animate-spin" /> Memuat data...
              </div>
            ) : (
              funnel.map((stage, i) => {
                const prev = i > 0 ? funnel[i - 1].count : null
                const pct = prev && prev > 0 ? Math.round((stage.count / prev) * 100) : null
                const dropped = prev !== null ? prev - stage.count : 0
                return (
                  <div key={stage.key} className="space-y-1.5">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-sm font-medium text-white/85">{stage.label}</span>
                      <span className="text-sm text-white/60">
                        <span className="text-lg font-bold text-white">{stage.count}</span>
                        {pct !== null && (
                          <span className={pct >= 70 ? ' text-emerald-400' : pct >= 40 ? ' text-amber-400' : ' text-red-400'}>
                            {' '}· {pct}% lanjut
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="h-3 rounded-full bg-white/[0.05] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-blue-600 to-cyan-400 transition-all duration-500"
                        style={{ width: `${Math.max(2, (stage.count / maxCount) * 100)}%` }}
                      />
                    </div>
                    {dropped > 0 && (
                      <p className="text-xs text-red-400/80">
                        −{dropped} orang berhenti sebelum tahap ini
                      </p>
                    )}
                  </div>
                )
              })
            )}
          </CardContent>
        </Card>

        {/* Pendaftaran 14 hari */}
        <Card className="bg-[#0e1117]/80 backdrop-blur-xl border-white/[0.06]">
          <CardHeader className="pb-4">
            <div className="flex items-center gap-2">
              <CalendarDays className="w-5 h-5 text-cyan-400" />
              <CardTitle className="text-white text-lg">Pendaftaran 14 Hari Terakhir</CardTitle>
            </div>
          </CardHeader>
          <CardContent>
            {loading ? (
              <div className="flex items-center gap-2 text-[#8892b0] text-sm py-6">
                <Loader2 className="w-4 h-4 animate-spin" /> Memuat data...
              </div>
            ) : (
              <div className="flex items-end gap-1.5 h-32">
                {signups14d.map((d) => (
                  <div key={d.date} className="flex-1 flex flex-col items-center justify-end gap-1.5 h-full">
                    <span className="text-[11px] font-semibold text-white/70">{d.count > 0 ? d.count : ''}</span>
                    <div
                      className="w-full rounded-t-md bg-gradient-to-t from-blue-700 to-cyan-400"
                      style={{ height: `${Math.max(3, (d.count / maxSignup) * 72)}%` }}
                    />
                    <span className="text-[10px] text-white/35 whitespace-nowrap">{formatDay(d.date)}</span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* User terbaru */}
        <Card className="bg-[#0e1117]/80 backdrop-blur-xl border-white/[0.06]">
          <CardHeader className="pb-4">
            <div className="flex items-center gap-2">
              <Users className="w-5 h-5 text-cyan-400" />
              <CardTitle className="text-white text-lg">User Terbaru</CardTitle>
            </div>
            <CardDescription className="text-white/30">
              10 pendaftar terakhir beserta statusnya
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <div className="flex items-center gap-2 text-[#8892b0] text-sm p-6">
                <Loader2 className="w-4 h-4 animate-spin" /> Memuat data...
              </div>
            ) : latestUsers.length === 0 ? (
              <p className="text-white/30 text-sm p-6">Belum ada user.</p>
            ) : (
              <div className="divide-y divide-white/[0.05]">
                {latestUsers.map((u, i) => (
                  <div key={`${u.email}-${i}`} className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm text-white/85 font-mono truncate">{u.email}</p>
                      <p className="text-xs text-white/35">
                        {u.fullName ? `${u.fullName} · ` : ''}daftar {formatDate(u.createdAt)}
                        {u.referredByCode ? ` · referral ${u.referredByCode}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {u.emailVerified ? (
                        <Badge className="bg-emerald-500/10 text-emerald-400 border-emerald-500/20 text-[10px]">Terverifikasi</Badge>
                      ) : (
                        <Badge className="bg-red-500/10 text-red-400 border-red-500/20 text-[10px]">Belum verifikasi</Badge>
                      )}
                      {u.isPro && (
                        <Badge className="bg-blue-500/10 text-cyan-300 border-blue-500/20 text-[10px]">
                          PRO{u.subscriptionUntil ? ` s/d ${formatDate(u.subscriptionUntil).split(' pukul')[0]}` : ''}
                        </Badge>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
