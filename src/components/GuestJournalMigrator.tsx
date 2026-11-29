'use client'

import { useEffect, useRef } from 'react'

const STORAGE_KEY = 'luxtradee_guest_journal'

type GuestTrade = {
  pair: string
  direction: 'BUY' | 'SELL'
  entry: string
  sl: string
  tp: string
  lot: string
  note: string
  profit?: string
  exit?: string
  createdAt: string
}

/**
 * Migrasi jurnal tamu → akun (perbaikan retensi, 29 Nov):
 * trade yang tamu catat di landing (localStorage) selama ini HILANG
 * saat mereka daftar — user mulai dari nol di momen niat tertinggi.
 * Komponen ini jalan sekali saat dashboard dibuka: baca localStorage,
 * kirim ke /api/trades/bulk (account_id null — akun belum tentu ada),
 * lalu hapus localStorage. Sukses → dispatch event biar dashboard
 * me-refresh daftar trade. Tidak ada trade tamu → diam.
 */
export default function GuestJournalMigrator() {
  const ranRef = useRef(false)

  useEffect(() => {
    if (ranRef.current) return
    ranRef.current = true
    let cancelled = false

    const migrate = async () => {
      let guest: GuestTrade[] = []
      try {
        const raw = localStorage.getItem(STORAGE_KEY)
        if (!raw) return
        const parsed = JSON.parse(raw)
        if (!Array.isArray(parsed) || parsed.length === 0) return
        guest = parsed
      } catch {
        return
      }

      const trades = guest.map((g) => ({
        symbol: String(g.pair || 'XAUUSD').toUpperCase(),
        type: g.direction === 'SELL' ? 'SELL' : 'BUY',
        open_price: Number(g.entry) || 0,
        close_price: g.exit ? Number(g.exit) : Number(g.entry) || 0,
        lot_size: Number(g.lot) || 0.1,
        profit_loss: g.profit ? Number(g.profit) : 0,
        open_time: g.createdAt || new Date().toISOString(),
        close_time: g.createdAt || new Date().toISOString(),
        stop_loss: g.sl ? Number(g.sl) : null,
        take_profit: g.tp ? Number(g.tp) : null,
        notes: g.note || null,
      }))

      try {
        const res = await fetch('/api/trades/bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ trades }),
        })
        const data = await res.json().catch(() => null)
        if (cancelled) return
        if (res.ok && data?.success) {
          try {
            localStorage.removeItem(STORAGE_KEY)
          } catch {
            /* abaikan */
          }
          window.dispatchEvent(
            new CustomEvent('luxtrade:guest-journal-migrated', { detail: { count: trades.length } })
          )
          console.log(`[guest-migrator] ${trades.length} trade tamu dipindahkan ke akun.`)
        } else {
          console.warn('[guest-migrator] gagal memindahkan jurnal tamu:', data?.error || res.status)
        }
      } catch (err) {
        console.warn('[guest-migrator] error:', err)
      }
    }

    migrate()
    return () => {
      cancelled = true
    }
  }, [])

  return null
}
