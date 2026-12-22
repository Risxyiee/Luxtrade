import { redirect } from 'next/navigation'

/**
 * Dinonaktifkan 22 Des 2026 (audit keamanan): halaman debug promo
 * tidak boleh publik. Pengunjung diarahkan ke halaman upgrade.
 */
export default function TestPromoPage() {
  redirect('/upgrade')
}
