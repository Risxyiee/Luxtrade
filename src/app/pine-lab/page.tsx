'use client'

/**
 * ============================================================
 * /pine-lab — LABORATORIUM LUX SCRIPT (feature-flag: pine_lab)
 * ============================================================
 * Spek revisi Bos: halaman DALAM Luxtradee, autentikasi & gaya
 * Luxtradee, hanya user ber-flag `pine_lab` (awalnya akun admin).
 *
 * Fitur:
 *   - Editor script (subset Pine Script — "Lux Script") + kuota.
 *   - Run test manual (dengan rate-limit 20/jam di server).
 *   - Script aktif = ikut siklus cron jam-an: candle H1 → event
 *     BARU → push ke subscription push milik user (fitur push
 *     yang sudah ada — aktifkan lewat dashboard).
 *   - Disclaimer + label sumber data + link /terms (spek item 8).
 * ============================================================
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import {
  FlaskConical, Play, Save, Trash2, Loader2, ShieldAlert,
  Database, FileText, Plus, Power, CheckCircle2, XCircle, ArrowLeft,
  BellRing, Smartphone, Copy, Check,
} from 'lucide-react'
import SignalChart, { type ChartMarker } from '@/components/pine-lab/SignalChart'

interface ScriptRow {
  id: string
  name: string
  symbol: string
  active: boolean
  created_at: string
  updated_at: string
  last_run_at: string | null
  last_run_ms: number | null
  last_error: string | null
}

interface RunEvent {
  time: number
  bar: number
  title: string
  message: string
  price?: number
}

interface RunResp {
  ok: boolean
  error?: string | null
  errorCode?: string | null
  bars?: number
  durationMs?: number
  candleCount?: number
  /** Epoch detik candle pertama & terakhir rentang data run (info history). */
  dataFrom?: number | null
  dataTo?: number | null
  events?: RunEvent[]
  /** Candle PENUH [time, open, high, low, close][] untuk chart Strategy Tester. */
  candles?: number[][]
}

/* Format tanggal-jam WIB singkat utk histori sinyal. */
const fmtWib = (sec: number) =>
  new Date(sec * 1000).toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
const fmtTanggal = (sec: number) =>
  new Date(sec * 1000).toLocaleDateString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })

const TEMPLATE = `//@version=5
indicator('Strategi Pertamaku', overlay=true)

// Panjang EMA bisa diubah
fastLen = input.int(9, 'EMA Cepat')
slowLen = input.int(30, 'EMA Lambat')

emaFast = ta.ema(close, fastLen)
emaSlow = ta.ema(close, slowLen)

longCond = ta.crossover(emaFast, emaSlow)
shortCond = ta.crossunder(emaFast, emaSlow)

plot(emaFast, title='EMA Cepat')
plot(emaSlow, title='EMA Lambat')

alertcondition(longCond, title='LONG', message='BUY: EMA cepat cross ke atas')
alertcondition(shortCond, title='SHORT', message='SELL: EMA cepat cross ke bawah')`

/* Preset script SIAP PAKAI (Bos: "ini masukin ke pinelab" — Sprint v11
 * Propaniumm BOOST $2.500). File .pine disimpan di /pine-lab-templates/
 * dan di-fetch saat dipilih — bundle halaman tetap ringan, script
 * presis sama dengan file TradingView aslinya (lengkap dgn komentar). */
const PRESETS = [
  {
    id: 'sprint-v11-propaniumm-boost',
    label: 'Sprint v11 — Propaniumm BOOST $2.500',
    desc: 'XAUUSD H1 · body 83% · ADX 17 · fractal 3 · SL $30 / TP $40 · BE · 1-LOSS · rollover 23:00',
    file: '/pine-lab-templates/sprint-v11-propaniumm-boost.pine',
    name: 'Sprint v11 Propaniumm BOOST 2500',
    symbol: 'XAUUSD',
  },
] as const

export default function PineLabPage() {
  const [phase, setPhase] = useState<'loading' | 'ok' | 'forbidden' | 'anon' | 'server'>('loading')
  const [email, setEmail] = useState('')
  const [quotas, setQuotas] = useState<{ maxActiveScripts: number; maxManualRunsPerHour: number; maxSourceKb: number } | null>(null)
  const [symbols, setSymbols] = useState<string[]>(['XAUUSD'])

  const [scripts, setScripts] = useState<ScriptRow[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [name, setName] = useState('Strategi Pertamaku')
  const [symbol, setSymbol] = useState('XAUUSD')
  const [active, setActive] = useState(false)
  const [source, setSource] = useState(TEMPLATE)
  const [listLoading, setListLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [running, setRunning] = useState(false)
  const [runResult, setRunResult] = useState<RunResp | null>(null)
  const [msg, setMsg] = useState<{ kind: 'err' | 'ok'; text: string } | null>(null)
  const dirtyRef = useRef(false)

  /* ── Tombol uji notifikasi (permintaan Bos: bisa cek notif berfungsi)
   * Kirim 3 push tes (ENTRY / TP HIT / SL HIT) via jalur cron yang sama
   * → kalau tes ini menyala di HP, sinyal asli juga akan. */
  interface NotifTestItem {
    kind: 'ENTRY' | 'TP' | 'SL'
    sent: number
    skipped?: 'dedupe' | 'no-subs'
    error?: string
    body: string
  }
  interface NotifTestResp {
    ok: boolean
    sentTotal?: number
    maxSent?: number
    items?: NotifTestItem[]
    noSubs?: boolean
    message?: string
    error?: string
  }
  const [notifTesting, setNotifTesting] = useState(false)
  const [notifResult, setNotifResult] = useState<NotifTestResp | null>(null)

  /* ── Copy UUID script (permintaan Bos: butuh script_id utk dipakai
   * di watcher VPS / payload webhook). Sekali tap → ID penuh tersalin. */
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const copyId = useCallback((id: string) => {
    const done = () => {
      setCopiedId(id)
      setTimeout(() => setCopiedId((c) => (c === id ? null : c)), 1600)
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(id).then(done).catch(() => {})
    } else {
      try {
        const ta = document.createElement('textarea')
        ta.value = id
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        document.execCommand('copy')
        document.body.removeChild(ta)
        done()
      } catch {}
    }
  }, [])

  /* ── Toggle AKTIF langsung dari kartu (Bos 29-11: klik "aktifin"
   * tidak kesimpan — toggle lama hanya ada di editor & kalau belum ada
   * script dipilih dia cuma ganti state lokal + minta tekan Simpan.
   * Sekarang: satu tap tombol di kartu → PATCH langsung → tersimpan. */
  const [togglingId, setTogglingId] = useState<string | null>(null)
  const [toggleFeedback, setToggleFeedback] = useState<{ id: string; ok: boolean; text: string } | null>(null)
  const toggleCardActive = async (s: ScriptRow) => {
    if (togglingId) return
    setTogglingId(s.id)
    try {
      const r = await fetch(`/api/pine-lab/scripts/${s.id}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        // TANPA source — toggle tidak boleh menyentuh isi script
        body: JSON.stringify({ active: !s.active }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) {
        setToggleFeedback({ id: s.id, ok: false, text: j.error ?? 'Gagal mengubah status.' })
        setTimeout(() => setToggleFeedback((f) => (f?.id === s.id ? null : f)), 4500)
        return
      }
      await loadScripts()
      setToggleFeedback({
        id: s.id,
        ok: true,
        text: !s.active
          ? 'Script AKTIF — sinyal baru otomatis dipush ke HP.'
          : 'Script dimatikan — push baru dihentikan.',
      })
      setTimeout(() => setToggleFeedback((f) => (f?.id === s.id ? null : f)), 3000)
    } finally {
      setTogglingId(null)
    }
  }

  // ── Gate check ──
  useEffect(() => {
    fetch('/api/pine-lab/access', { credentials: 'include' })
      .then(async (r) => {
        if (r.status === 401) return setPhase('anon')
        if (r.status === 403) return setPhase('forbidden')
        // 500/502 = server bermasalah (mis. environment lokal tanpa secret
        // service-role) — jangan tampilkan lab setengah rusak, tunjukkan
        // gerbang khusus dengan petunjuk buka versi production.
        if (!r.ok) return setPhase('server')
        const j = await r.json()
        if (j?.allowed !== true) return setPhase('server')
        setQuotas(j.quotas ?? null)
        setSymbols(j.symbols ?? ['XAUUSD'])
        setEmail(j.email ?? '')
        setPhase('ok')
      })
      .catch(() => setPhase('anon'))
  }, [])

  const loadScripts = useCallback(async () => {
    setListLoading(true)
    try {
      const r = await fetch('/api/pine-lab/scripts', { credentials: 'include' })
      if (r.ok) {
        const j = await r.json()
        setScripts(j.items ?? [])
      }
    } finally {
      setListLoading(false)
    }
  }, [])

  /* Marker chart dari histori sinyal. Engine kini memancarkan title
   * baku: "ENTRY LONG" / "ENTRY SHORT" (notif SL/TP HIT = info dot).
   * Fallback tetap baca awal pesan untuk event alertcondition lama
   * ("LONG ..." / "SHORT ..."). PENTING: hook ini WAJIB dipanggil
   * SEBELUM semua return-early gate — dulu ada di bawah (setelah gate)
   * → jumlah hook berubah antar render (loading→ok) → React error #310
   * "Rendered more hooks than during the previous render" → seluruh
   * halaman crash KHUSUS user yang sudah login (anon tidak kena karena
   * selalu berhenti di gate). */
  const chartMarkers: ChartMarker[] = useMemo(() => {
    const evs = runResult?.events ?? []
    return evs.map((ev) => {
      const t = ev.title.toUpperCase()
      const head = ev.message.toUpperCase().slice(0, 14)
      const isLong = /ENTRY LONG/.test(t) || /^LONG\b/.test(ev.message) || /LONG\b/.test(head)
      const isShort = /ENTRY SHORT/.test(t) || /^SHORT\b/.test(ev.message) || /SHORT\b/.test(head)
      return {
        bar: ev.bar,
        dir: isLong ? 'long' as const : isShort ? 'short' as const : 'info' as const,
        title: ev.title,
        price: ev.price,
        message: ev.message,
      }
    })
  }, [runResult])

  useEffect(() => {
    if (phase === 'ok') void loadScripts()
  }, [phase, loadScripts])

  const pick = (s: ScriptRow) => {
    setSelectedId(s.id)
    setName(s.name)
    setSymbol(s.symbol)
    setActive(s.active)
    setRunResult(null)
    setMsg(null)
    dirtyRef.current = false
    // Detail (termasuk source) milik user sendiri — endpoint GET [id]
    fetch(`/api/pine-lab/scripts/${s.id}`, { credentials: 'include' })
      .then(async (r) => (r.ok ? (await r.json()).script : null))
      .then((sc) => setSource(sc && typeof sc.source === 'string' ? sc.source : ''))
      .catch(() => setSource(''))
  }

  const newScript = () => {
    setSelectedId(null)
    setName('Script Baru')
    setSymbol(symbols[0] ?? 'XAUUSD')
    setActive(false)
    setSource(TEMPLATE)
    setRunResult(null)
    setMsg(null)
  }

  /* Muat preset siap pakai ke editor (belum tersimpan — Bos tekan
   * Simpan dulu, baru Run, pola sama seperti script manual). */
  const [presetLoading, setPresetLoading] = useState<string | null>(null)
  const loadPreset = async (p: (typeof PRESETS)[number]) => {
    setPresetLoading(p.id)
    setMsg(null)
    try {
      const r = await fetch(p.file, { credentials: 'same-origin' })
      const txt = r.ok ? await r.text() : ''
      if (!r.ok || !txt.trim()) {
        setMsg({ kind: 'err', text: 'Gagal memuat preset (file template tidak ditemukan). Coba refresh halaman.' })
        return
      }
      setSelectedId(null)
      setName(p.name)
      setSymbol(p.symbol)
      setActive(false)
      setSource(txt)
      setRunResult(null)
      dirtyRef.current = true
      setMsg({ kind: 'ok', text: `Preset "${p.label}" dimuat. Tekan Simpan, lalu Run test.` })
    } catch {
      setMsg({ kind: 'err', text: 'Gagal memuat preset. Cek koneksi dan coba lagi.' })
    } finally {
      setPresetLoading(null)
    }
  }

  const save = async () => {
    setSaving(true)
    setMsg(null)
    try {
      const method = selectedId ? 'PATCH' : 'POST'
      const url = selectedId ? `/api/pine-lab/scripts/${selectedId}` : '/api/pine-lab/scripts'
      const r = await fetch(url, {
        method,
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, symbol, source, active }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) {
        setMsg({ kind: 'err', text: j.error ?? 'Gagal menyimpan.' })
        return
      }
      const saved = j.script as ScriptRow
      setSelectedId(saved.id)
      setMsg({ kind: 'ok', text: selectedId ? 'Perubahan disimpan.' : 'Script dibuat.' })
      dirtyRef.current = false
      await loadScripts()
    } finally {
      setSaving(false)
    }
  }

  const toggleActive = async () => {
    if (!selectedId) {
      setActive(!active)
      setMsg({ kind: 'ok', text: 'Tekan Simpan untuk menyimpan status aktif.' })
      return
    }
    setSaving(true)
    try {
      const r = await fetch(`/api/pine-lab/scripts/${selectedId}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        // TANPA source — source editor bisa belum termuat; kirim '' akan
        // MENIMPA source script di DB dengan kosong (bug senyap).
        body: JSON.stringify({ active: !active }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) setMsg({ kind: 'err', text: j.error ?? 'Gagal mengubah status.' })
      else {
        setActive(!active)
        await loadScripts()
      }
    } finally {
      setSaving(false)
    }
  }

  const run = async () => {
    if (!selectedId) {
      setMsg({ kind: 'err', text: 'Simpan script dulu sebelum run test.' })
      return
    }
    setRunning(true)
    setRunResult(null)
    setMsg(null)
    try {
      // pastikan source terbaru tersimpan sebelum run
      await fetch(`/api/pine-lab/scripts/${selectedId}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name, symbol, source }),
      })
      const r = await fetch(`/api/pine-lab/scripts/${selectedId}/run`, { method: 'POST', credentials: 'include' })
      const j = (await r.json().catch(() => ({}))) as RunResp & { error?: string }
      if (!r.ok) {
        setMsg({ kind: 'err', text: j.error ?? 'Run gagal.' })
        return
      }
      setRunResult(j)
      await loadScripts()
    } finally {
      setRunning(false)
    }
  }

  const remove = async (id: string) => {
    setSaving(true)
    try {
      const r = await fetch(`/api/pine-lab/scripts/${id}`, { method: 'DELETE', credentials: 'include' })
      if (r.ok) {
        if (selectedId === id) newScript()
        await loadScripts()
      }
    } finally {
      setSaving(false)
    }
  }

  /* Uji jalur push notifikasi — 3 notif tes: ENTRY, TP HIT, SL HIT.
   * Persis seperti yang dikirim cron jam-an saat sinyal beneran muncul. */
  const testNotif = async () => {
    setNotifTesting(true)
    setNotifResult(null)
    setMsg(null)
    try {
      const r = await fetch('/api/pine-lab/notify-test', {
        method: 'POST',
        credentials: 'include',
      })
      const j = (await r.json().catch(() => ({}))) as NotifTestResp & { error?: string }
      if (!r.ok) {
        setMsg({ kind: 'err', text: j.error ?? 'Gagal mengirim notifikasi tes.' })
        return
      }
      setNotifResult(j)
      setMsg(j.noSubs ? { kind: 'err', text: j.message ?? 'Belum ada device terdaftar.' } : { kind: 'ok', text: j.message ?? 'Notifikasi tes terkirim.' })
    } catch {
      setMsg({ kind: 'err', text: 'Koneksi bermasalah — coba lagi.' })
    } finally {
      setNotifTesting(false)
    }
  }

  /* ─────────── GATE UI ─────────── */
  if (phase === 'loading') {
    return (
      <div className="min-h-screen bg-[#050507] flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-cyan-400 border-t-transparent rounded-full animate-spin" />
          <p className="text-white/50 text-sm">Memuat Pine Lab…</p>
        </div>
      </div>
    )
  }

  if (phase === 'anon') {
    return (
      <GateShell icon={<ShieldAlert className="w-8 h-8 text-amber-400" />} title="Login dulu, ya">
        <p className="text-white/60 text-sm">Pine Lab hanya untuk user Luxtradee yang sudah masuk akun.</p>
        <div className="flex gap-3 justify-center mt-2">
          <Link href="/auth/login" className="rounded-xl bg-cyan-600 hover:bg-cyan-500 px-5 py-2.5 text-sm font-bold text-white transition-colors">Masuk</Link>
          <Link href="/" className="rounded-xl border border-white/15 px-5 py-2.5 text-sm font-semibold text-white/80 hover:bg-white/5">Beranda</Link>
        </div>
      </GateShell>
    )
  }

  if (phase === 'forbidden') {
    return (
      <GateShell icon={<ShieldAlert className="w-8 h-8 text-amber-400" />} title="Akses terbatas">
        <p className="text-white/60 text-sm">
          Pine Lab sedang dalam tahap uji privat dan belum dibuka untuk akun ini. Hubungi admin jika kamu merasa ini keliru.
        </p>
        <Link href="/dashboard" className="mt-2 inline-flex rounded-xl border border-white/15 px-5 py-2.5 text-sm font-semibold text-white/80 hover:bg-white/5">Ke Dashboard</Link>
      </GateShell>
    )
  }

  if (phase === 'server') {
    return (
      <GateShell icon={<ShieldAlert className="w-8 h-8 text-amber-400" />} title="Server Pine Lab belum siap di environment ini">
        <p className="text-white/60 text-sm">
          API Pine Lab membutuhkan secret server yang hanya terpasang di versi production. Buka lewat domain utama Luxtradee untuk memakai Pine Lab secara penuh (editor, run test, chart, histori sinyal).
        </p>
        <div className="flex gap-3 justify-center mt-2 flex-wrap">
          <a href="https://luxtradee.web.id/pine-lab" className="rounded-xl bg-cyan-600 hover:bg-cyan-500 px-5 py-2.5 text-sm font-bold text-white transition-colors">Buka Pine Lab Production</a>
          <Link href="/" className="rounded-xl border border-white/15 px-5 py-2.5 text-sm font-semibold text-white/80 hover:bg-white/5">Beranda</Link>
        </div>
      </GateShell>
    )
  }

  /* ─────────── MAIN LAB UI ─────────── */
  const activeCount = scripts.filter((s) => s.active).length

  return (
    <div className="min-h-screen bg-[#050507] text-white flex flex-col">
      {/* Header */}
      <header className="border-b border-white/5 sticky top-0 z-20 bg-[#050507]/90 backdrop-blur">
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center gap-3">
          <Link href="/dashboard" className="rounded-lg border border-white/10 p-2 hover:bg-white/5" aria-label="Kembali ke dashboard">
            <ArrowLeft className="w-4 h-4" />
          </Link>
          <FlaskConical className="w-5 h-5 text-cyan-400" />
          <div className="flex-1 min-w-0">
            <h1 className="font-bold text-sm sm:text-base leading-tight">Pine Lab — Lux Engine</h1>
            <p className="text-[11px] text-white/40 truncate">Mode privat · {email}</p>
          </div>
          <div className="hidden sm:flex items-center gap-2 text-[10px] text-white/50">
            <span className="rounded-full border border-white/10 px-2 py-1">Aktif {activeCount}/{quotas?.maxActiveScripts ?? 3}</span>
            <span className="rounded-full border border-white/10 px-2 py-1">Run {quotas?.maxManualRunsPerHour ?? 20}/jam</span>
            <span className="rounded-full border border-white/10 px-2 py-1">Source ≤ {quotas?.maxSourceKb ?? 50} KB</span>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 py-4 grid gap-4 lg:grid-cols-[300px_1fr]">
        {/* ── Sidebar: daftar script ── */}
        <aside className="space-y-3">
          <button
            type="button"
            onClick={newScript}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 px-4 py-2.5 text-sm font-bold text-white transition-colors min-h-[44px]"
          >
            <Plus className="w-4 h-4" /> Script Baru
          </button>

          {/* ── Preset siap pakai (Bos 26-11: masukkan Sprint v11 ke PineLab) ── */}
          <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-2 space-y-1">
            <p className="text-[10px] font-bold uppercase tracking-wider text-white/40 px-1 pt-1">Preset siap pakai</p>
            {PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => void loadPreset(p)}
                disabled={presetLoading === p.id}
                className="w-full rounded-xl border border-cyan-400/25 bg-cyan-500/10 hover:bg-cyan-500/20 px-3 py-2.5 text-left transition-colors disabled:opacity-50 min-h-[44px]"
              >
                <div className="flex items-center gap-2">
                  {presetLoading === p.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-300 shrink-0" />
                  ) : (
                    <FlaskConical className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                  )}
                  <span className="text-[12px] font-semibold text-cyan-100 truncate">{p.label}</span>
                </div>
                <p className="text-[10px] text-white/40 mt-0.5 pl-5 leading-snug">{p.desc}</p>
              </button>
            ))}
          </div>

          <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-2 max-h-[420px] overflow-y-auto lux-scroll">
            {listLoading ? (
              <div className="flex items-center justify-center py-8 text-white/40"><Loader2 className="w-5 h-5 animate-spin" /></div>
            ) : scripts.length === 0 ? (
              <p className="text-white/40 text-xs text-center py-8 px-3">Belum ada script. Buat yang pertama — mulai dari template.</p>
            ) : (
              <ul className="space-y-1">
                {scripts.map((s) => (
                  <li key={s.id}>
                    <div
                      className={`w-full rounded-xl px-3 py-2.5 text-left transition-colors cursor-pointer border ${
                        selectedId === s.id
                          ? 'bg-cyan-500/15 border-cyan-400/40'
                          : 'bg-white/[0.02] border-transparent hover:bg-white/[0.06]'
                      }`}
                      onClick={() => pick(s)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => { if (e.key === 'Enter') pick(s) }}
                    >
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-semibold truncate flex-1">{s.name}</span>
                        {/* Tombol AKTIF/NONAKTIF langsung di kartu — satu tap,
                         * tanpa perlu pilih script dulu (fix klik Bos tidak kesimpan) */}
                        <button
                          type="button"
                          aria-label={s.active ? `Matikan script ${s.name}` : `Aktifkan script ${s.name}`}
                          title={s.active ? 'Klik untuk NONAKTIFKAN' : 'Klik untuk AKTIFKAN'}
                          disabled={togglingId === s.id}
                          className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1.5 text-[10px] font-bold transition-colors disabled:opacity-50 ${
                            s.active
                              ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                              : 'border-white/10 bg-white/5 text-white/50 hover:bg-white/10'
                          }`}
                          onClick={(e) => { e.stopPropagation(); void toggleCardActive(s) }}
                        >
                          {togglingId === s.id
                            ? <Loader2 className="w-3 h-3 animate-spin" />
                            : <Power className="w-3 h-3" />}
                          {s.active ? 'AKTIF' : 'NONAKTIF'}
                        </button>
                        <button
                          type="button"
                          aria-label={`Hapus ${s.name}`}
                          className="text-white/25 hover:text-red-400 p-1"
                          onClick={(e) => { e.stopPropagation(); void remove(s.id) }}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-[10px] text-white/35">
                        <span className="rounded bg-white/5 px-1.5 py-px font-mono">{s.symbol}</span>
                        {s.last_run_ms !== null && <span>{s.last_run_ms} ms</span>}
                        {s.last_error && <span className="text-amber-400/80 truncate max-w-[120px]">{s.last_error}</span>}
                      </div>
                      {/* UUID script — tap untuk copy (dipakai di watcher/webhook) */}
                      <button
                        type="button"
                        aria-label={`Copy ID script ${s.name}`}
                        title={copiedId === s.id ? 'ID tersalin!' : `Tap untuk copy: ${s.id}`}
                        className="mt-1 flex w-full items-center gap-1.5 text-left text-[10px] text-white/30 hover:text-cyan-300 transition-colors"
                        onClick={(e) => { e.stopPropagation(); copyId(s.id) }}
                      >
                        {copiedId === s.id
                          ? <Check className="w-3 h-3 text-emerald-400 shrink-0" />
                          : <Copy className="w-3 h-3 shrink-0" />}
                        <span className="font-mono truncate">
                          {copiedId === s.id ? 'ID tersalin ke clipboard!' : s.id}
                        </span>
                      </button>
                      {/* Feedback toggle AKTIF (sukses/gagal) di kartu itu sendiri */}
                      {toggleFeedback?.id === s.id && (
                        <p className={`mt-1 text-[10px] leading-snug ${toggleFeedback.ok ? 'text-emerald-400' : 'text-amber-400'}`} role="status">
                          {toggleFeedback.text}
                        </p>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <p className="text-[10px] text-white/30 leading-relaxed px-1">
            Script <span className="text-emerald-400 font-semibold">AKTIF</span> dijalankan otomatis tiap jam pada candle H1 oleh server. Sinyal baru dikirim sebagai push notification ke HP kamu.
          </p>
        </aside>

        {/* ── Editor + hasil ── */}
        <section className="space-y-4 min-w-0">
          {/* Meta */}
          <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-3 grid gap-2 sm:grid-cols-[1fr_130px_auto_auto]">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nama script"
              aria-label="Nama script"
              maxLength={80}
              className="rounded-lg bg-white/5 border border-white/10 px-3 py-2 text-sm outline-none focus:border-cyan-400/50 min-h-[44px]"
            />
            <select
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              aria-label="Simbol data"
              className="rounded-lg bg-white/5 border border-white/10 px-3 py-2 text-sm outline-none focus:border-cyan-400/50 min-h-[44px]"
            >
              {symbols.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <button
              type="button"
              onClick={toggleActive}
              className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-xs font-bold transition-colors min-h-[44px] border ${
                active
                  ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-300 hover:bg-emerald-500/30'
                  : 'bg-white/5 border-white/10 text-white/50 hover:bg-white/10'
              }`}
              title="Script aktif dijalankan otomatis tiap jam (maks 3 aktif)"
            >
              <Power className="w-3.5 h-3.5" />
              {active ? 'AKTIF' : 'NONAKTIF'}
            </button>
            <button
              type="button"
              onClick={save}
              disabled={saving}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 px-4 py-2 text-xs font-bold text-white transition-colors min-h-[44px]"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              Simpan
            </button>
          </div>

          {/* Editor */}
          <div className="rounded-2xl border border-white/10 bg-[#0a0a12] overflow-hidden">
            <div className="flex items-center justify-between px-3 py-2 border-b border-white/5 text-[10px] text-white/40">
              <span className="font-mono">lux_script · subset Pine Script v5</span>
              <span>{(new TextEncoder().encode(source).length / 1024).toFixed(1)} / {quotas?.maxSourceKb ?? 50} KB</span>
            </div>
            <textarea
              value={source}
              onChange={(e) => { setSource(e.target.value); dirtyRef.current = true }}
              spellCheck={false}
              aria-label="Source script"
              className="w-full h-[46vh] min-h-[320px] bg-transparent p-4 font-mono text-[13px] leading-relaxed text-cyan-100/90 outline-none resize-y lux-scroll"
            />
          </div>

          {/* Run + tes notif + pesan */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <button
              type="button"
              onClick={run}
              disabled={running || !selectedId}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-purple-600 hover:bg-purple-500 disabled:opacity-40 px-6 py-2.5 text-sm font-bold text-white transition-colors min-h-[44px]"
              title={selectedId ? 'Jalankan pada candle H1 terakhir' : 'Simpan dulu untuk run'}
            >
              {running ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
              Run Test
            </button>
            <button
              type="button"
              onClick={testNotif}
              disabled={notifTesting}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-amber-400/40 bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-40 px-5 py-2.5 text-sm font-bold text-amber-300 transition-colors min-h-[44px]"
              title="Kirim 3 notifikasi tes (ENTRY / TP HIT / SL HIT) ke HP — bukti jalur push berfungsi"
            >
              {notifTesting ? <Loader2 className="w-4 h-4 animate-spin" /> : <BellRing className="w-4 h-4" />}
              Tes Notifikasi
            </button>
            {msg && (
              <span className={`text-xs font-semibold px-3 py-2 rounded-lg border ${msg.kind === 'err' ? 'bg-red-500/10 border-red-400/30 text-red-300' : 'bg-emerald-500/10 border-emerald-400/30 text-emerald-300'}`}>
                {msg.text}
              </span>
            )}
          </div>

          {/* Hasil tes notifikasi */}
          {notifResult && (
            <div className={`rounded-2xl border p-4 space-y-2.5 ${notifResult.noSubs ? 'border-red-400/30 bg-red-500/[0.04]' : 'border-emerald-400/25 bg-emerald-500/[0.04]'}`}>
              <div className="flex flex-wrap items-center gap-2 text-sm font-bold">
                {notifResult.ok
                  ? <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  : <XCircle className="w-4 h-4 text-red-400" />}
                {notifResult.noSubs ? 'Notifikasi belum aktif' : notifResult.ok ? 'Tes terkirim' : 'Tes gagal'}
                {!notifResult.noSubs && typeof notifResult.maxSent === 'number' && notifResult.maxSent > 0 && (
                  <span className="text-[10px] font-normal text-white/40">· {notifResult.maxSent} device menerima</span>
                )}
              </div>
              {notifResult.noSubs && (
                <p className="text-xs text-amber-200/90 leading-relaxed">
                  Belum ada HP yang terdaftar untuk push. <strong>Aktifkan dulu:</strong> buka{' '}
                  <Link href="/dashboard" className="text-cyan-400 underline underline-offset-2">Dashboard</Link> → ikon{' '}
                  <BellRing className="inline w-3 h-3 mx-0.5 -mt-0.5" /> lonceng (Notifikasi) → tekan <em>“Aktifkan Notifikasi”</em> → izinkan di browser/HP → kembali ke sini dan tekan Tes Notifikasi lagi.
                </p>
              )}
              {notifResult.items && (
                <ul className="space-y-1.5">
                  {notifResult.items.map((it) => (
                    <li key={it.kind} className="flex items-start gap-2 text-[11px]">
                      {it.sent > 0 ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-red-400/80 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0">
                        <span className="rounded bg-cyan-500/15 text-cyan-300 px-1.5 py-px font-bold text-[10px] whitespace-nowrap">{it.kind}</span>{' '}
                        <span className={it.sent > 0 ? 'text-emerald-300/90' : 'text-red-300/90'}>
                          {it.sent > 0 ? `terkirim ke ${it.sent} device` : it.skipped === 'no-subs' ? 'gagal: belum ada device terdaftar' : `gagal: ${it.error ?? 'tidak diketahui'}`}
                        </span>
                        <p className="text-white/45 truncate">{it.body}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {!notifResult.noSubs && (
                <p className="text-[10px] text-white/35 flex items-center gap-1.5">
                  <Smartphone className="w-3 h-3" />
                  Cek notification tray HP sekarang — harusnya ada 3 notifikasi: ENTRY LONG, TP HIT, SL HIT. Kalau ketiganya muncul, jalur notif sinyal asli 100% siap.
                </p>
              )}
            </div>
          )}

          {/* Hasil run */}
          {runResult && (
            <div className="rounded-2xl border border-white/10 bg-white/[0.02] p-4 space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-sm font-bold">
                {runResult.ok
                  ? <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  : <XCircle className="w-4 h-4 text-red-400" />}
                {runResult.ok ? 'Run selesai' : 'Run gagal'}
                <span className="text-[10px] font-normal text-white/40">
                  {runResult.bars ?? 0} bar H1 · {runResult.durationMs ?? 0} ms
                  {runResult.dataFrom && runResult.dataTo
                    ? ` · data ${fmtTanggal(runResult.dataFrom)} – ${fmtTanggal(runResult.dataTo)}`
                    : ''}
                </span>
              </div>
              {!runResult.ok && (
                <p className="text-xs text-red-300/90 font-mono bg-red-500/5 rounded-lg p-3">{runResult.error}</p>
              )}
              {runResult.ok && (runResult.candles?.length ?? 0) > 0 && (
                <SignalChart candles={runResult.candles!} markers={chartMarkers} />
              )}
              {runResult.ok && (runResult.events?.length ?? 0) === 0 && (
                <p className="text-xs text-white/40">Tidak ada sinyal pada rentang data ini — normal bila kondisi strategi belum terpenuhi.</p>
              )}
              {runResult.ok && (runResult.events?.length ?? 0) > 0 && (
                <div className="rounded-xl border border-white/10 overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-1.5 px-3 py-2 bg-white/[0.03] border-b border-white/5">
                    <span className="text-[11px] font-bold text-white/70">Histori Sinyal ({runResult.events!.length})</span>
                    <span className="text-[10px] text-white/35">Waktu WIB · harga close candle sinyal · histori penuh, tidak terpotong</span>
                  </div>
                  <div className="max-h-96 overflow-y-auto overflow-x-auto lux-scroll">
                    <table className="w-full text-left border-collapse">
                      <thead className="sticky top-0 bg-[#0a0a12]">
                        <tr className="text-[10px] uppercase tracking-wide text-white/35">
                          <th className="px-3 py-1.5 font-semibold whitespace-nowrap">Waktu (WIB)</th>
                          <th className="px-3 py-1.5 font-semibold">Sinyal</th>
                          <th className="px-3 py-1.5 font-semibold text-right whitespace-nowrap">Harga</th>
                          <th className="px-3 py-1.5 font-semibold">Pesan</th>
                        </tr>
                      </thead>
                      <tbody>
                        {runResult.events!.map((ev, i) => (
                          <tr key={`${ev.bar}-${i}`} className="border-t border-white/5 align-top">
                            <td className="px-3 py-2 text-[11px] font-mono text-white/50 whitespace-nowrap">{fmtWib(ev.time)}</td>
                            <td className="px-3 py-2">
                              <span className="rounded bg-cyan-500/15 text-cyan-300 px-1.5 py-px font-bold text-[10px] whitespace-nowrap">{ev.title}</span>
                            </td>
                            <td className="px-3 py-2 text-[11px] font-mono text-emerald-300/80 text-right whitespace-nowrap">
                              {typeof ev.price === 'number' ? ev.price.toLocaleString('en-US', { maximumFractionDigits: 5 }) : '—'}
                            </td>
                            <td className="px-3 py-2 text-[11px] text-white/70 min-w-[140px]">{ev.message}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="px-3 py-2 text-[10px] text-white/30 border-t border-white/5">
                    Histori lengkap semua sinyal pada 1.500 bar H1 terakhir (± 3 bulan) — selalu menampilkan yang terbaru. Push notification hanya dikirim untuk sinyal BARU saat script AKTIF — bukan push ulang sinyal lama.
                  </p>
                  <p className="px-3 py-2 text-[10px] text-white/30 border-t border-white/5">
                    <strong className="text-white/50">Beda dengan Strategy Tester TradingView:</strong> TradingView menyimulasikan eksekusi order — order limit menggantung sampai harga menyentuhnya, lalu tercatat sebagai &ldquo;trade&rdquo; di tanggal TERISI (bisa berminggu setelah sinyal). Pine Lab bekerja mode SINYAL: entry/exit dipancarkan sebagai alert pada bar saat kondisi terpicu — tanggal di tabel ini = tanggal sinyal terpasang, bukan tanggal order terisi.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Disclaimer + sumber data (spek item 8) */}
          <div className="rounded-2xl border border-amber-400/20 bg-amber-500/[0.04] p-3.5 flex items-start gap-2.5">
            <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="text-[11px] leading-relaxed text-amber-100/70 space-y-1">
              <p><strong className="text-amber-300">Disclaimer:</strong> sinyal dari Pine Lab bukan nasihat keuangan — keputusan dan risiko trading sepenuhnya milik kamu. Sintaks Lux Script kompatibel sebagian dengan Pine Script v5 (fungsi &amp; fitur tertentu belum didukung).</p>
              <p className="flex items-center gap-1.5 text-white/40">
                <Database className="w-3 h-3" />
                Sumber data: candle H1 internal Luxtradee — TradingView (utama, spot-grade OANDA) → Twelve Data (cadangan), zona waktu Asia/Jakarta.
              </p>
              <p className="flex items-center gap-1.5 text-white/40">
                <FileText className="w-3 h-3" />
                Dengan memakai Pine Lab kamu menyetujui <Link href="/terms" className="text-cyan-400 underline underline-offset-2">Syarat Penggunaan</Link>.
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="mt-auto border-t border-white/5 py-3 text-center text-[10px] text-white/25">
        Luxtradee Pine Lab · mode privat
      </footer>
    </div>
  )
}

function GateShell({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-[#050507] text-white flex items-center justify-center px-4">
      <div className="max-w-sm text-center space-y-3">
        <div className="flex justify-center">{icon}</div>
        <h1 className="text-lg font-bold">{title}</h1>
        {children}
      </div>
    </div>
  )
}
