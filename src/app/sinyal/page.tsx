'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'

/* Halaman Sinyal — feed sinyal ENTRY realtime dari cBot v11 (VPS).
 * ENTRY-ONLY (keputusan Bos 9 Des 12:04 WIB): web hanya kirim sinyal
 * ENTRY — SIGNAL (pending) tidak disimpan & tidak tampil di sini.
 * Login-gated: hanya sinyal milik sendiri. Isi per event: arah
 * (BUY/SELL), entry, SL, TP, status (Aktif / TP Hit / SL Hit /
 * Tutup), waktu. TIDAK menampilkan resep strategi (tanpa angka body /
 * ADX / fractal) — sama seperti Pine Lab: cuma nama script + sinyalnya.
 */

type SignalItem = {
  id: string
  event: string
  status: string
  direction: string | null
  symbol: string
  timeframe: string
  signal_time: string | null
  entry: number | null
  sl: number | null
  tp: number | null
  title: string
  message: string
  created_at: string
  script_name: string
}

function fmtWib(iso: string | null): string {
  if (!iso) return '-'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '-'
  return d.toLocaleString('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit', month: 'short',
    hour: '2-digit', minute: '2-digit',
  }) + ' WIB'
}

function fmtPrice(v: number | null): string {
  return typeof v === 'number' ? v.toFixed(2) : '-'
}

function statusClass(status: string): string {
  switch (status) {
    case 'TP Hit': return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
    case 'SL Hit': return 'bg-rose-500/15 text-rose-300 border-rose-500/30'
    case 'Aktif': return 'bg-amber-500/15 text-amber-300 border-amber-500/30'
    case 'Sinyal': return 'bg-blue-500/15 text-blue-300 border-blue-500/30'
    default: return 'bg-white/5 text-white/60 border-white/10'
  }
}

export default function SinyalPage() {
  const [items, setItems] = useState<SignalItem[]>([])
  const [quota, setQuota] = useState<{ tier: string; signalsUsedThisWeek: number; signalsPerWeek: number | null } | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    fetch('/api/signals/latest', { credentials: 'include' })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(j?.error || 'gagal memuat sinyal')
        return j
      })
      .then((j) => { if (!cancelled) { setItems(j.items ?? []); setQuota(j.quota ?? null) } })
      .catch((e) => { if (!cancelled) setError(e?.message || 'gagal memuat sinyal') })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [])

  return (
    <main className="min-h-screen bg-[#0a0e1a] text-white px-4 py-8">
      <div className="max-w-2xl mx-auto">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold">Sinyal v11</h1>
            <p className="text-sm text-white/50 mt-1">
              Sinyal realtime dari strategi di VPS — terbaru di atas.
            </p>
          </div>
          <Link href="/pine-lab" className="text-sm text-blue-400 hover:text-blue-300 whitespace-nowrap">
            Pine Lab →
          </Link>
        </div>

        {!loading && !error && quota && quota.tier === 'free' && quota.signalsPerWeek !== null && (
          <div className="mt-4 rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3">
            <p className="text-xs text-white/70">
              Entry minggu ini: <span className="font-bold text-white">{quota.signalsUsedThisWeek}/{quota.signalsPerWeek}</span>
              {quota.signalsUsedThisWeek >= quota.signalsPerWeek
                ? ' — jatah Free minggu ini habis, sinyal entry baru muncul minggu depan.'
                : ' — Free dibatasi 5 sinyal entry/minggu.'}
            </p>
            {quota.signalsUsedThisWeek >= quota.signalsPerWeek && (
              <Link href="/#pricing" className="text-xs text-blue-400 hover:text-blue-300">
                Upgrade ke PRO untuk sinyal tanpa batas →
              </Link>
            )}
          </div>
        )}

        {loading && (
          <p className="text-white/50 text-sm mt-8">Memuat sinyal…</p>
        )}

        {!loading && error && (
          <div className="mt-8 rounded-xl border border-white/10 bg-white/[0.03] p-4">
            <p className="text-sm text-rose-300">Gagal memuat sinyal: {error}</p>
            {error === 'table_missing' && (
              <p className="text-xs text-white/50 mt-2">
                Tabel sinyal belum dibuat di database — jalankan migrasi
                <code className="text-white/70"> supabase/migrations/20261208_trade_signals.sql</code> dulu.
              </p>
            )}
          </div>
        )}

        {!loading && !error && items.length === 0 && (
          <div className="mt-8 rounded-xl border border-white/10 bg-white/[0.03] p-6 text-center">
            <p className="text-sm text-white/70">Belum ada sinyal entry.</p>
            <p className="text-xs text-white/40 mt-2">
              Sinyal entry baru dari strategi v11 akan muncul di sini begitu
              ada posisi kebuka — lengkap dengan entry, SL, dan TP.
            </p>
          </div>
        )}

        {!loading && !error && items.length > 0 && (
          <div className="mt-6 space-y-3">
            {items.map((it) => {
              const isBuy = it.direction === 'BUY'
              return (
                <div key={it.id} className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={[
                      'text-xs font-bold px-2 py-0.5 rounded-full border',
                      isBuy
                        ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                        : 'bg-rose-500/15 text-rose-300 border-rose-500/30',
                    ].join(' ')}>
                      {it.direction ?? '-'}
                    </span>
                    <span className={['text-xs font-semibold px-2 py-0.5 rounded-full border', statusClass(it.status)].join(' ')}>
                      {it.status}
                    </span>
                    <span className="text-xs text-white/40">
                      {it.symbol} {it.timeframe}
                    </span>
                    <span className="text-xs text-white/40 ml-auto">
                      {fmtWib(it.created_at)}
                    </span>
                  </div>
                  <p className="text-sm font-semibold mt-2">{it.title}</p>
                  <p className="text-xs text-white/50 mt-0.5">{it.message}</p>
                  <div className="grid grid-cols-3 gap-2 mt-3 text-center">
                    <div className="rounded-lg bg-white/[0.04] py-1.5">
                      <div className="text-[10px] text-white/40">Entry</div>
                      <div className="text-sm font-mono">{fmtPrice(it.entry)}</div>
                    </div>
                    <div className="rounded-lg bg-white/[0.04] py-1.5">
                      <div className="text-[10px] text-white/40">SL</div>
                      <div className="text-sm font-mono text-rose-300">{fmtPrice(it.sl)}</div>
                    </div>
                    <div className="rounded-lg bg-white/[0.04] py-1.5">
                      <div className="text-[10px] text-white/40">TP</div>
                      <div className="text-sm font-mono text-emerald-300">{fmtPrice(it.tp)}</div>
                    </div>
                  </div>
                  {it.script_name && (
                    <p className="text-[11px] text-white/30 mt-2">{it.script_name}</p>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </main>
  )
}
