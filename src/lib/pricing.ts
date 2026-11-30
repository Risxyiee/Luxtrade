/**
 * Pricing Configuration for LuxTradee
 *
 * All pricing must be updated in this central location
 * to ensure consistency across the entire application.
 */

export const PRICING = {
  // PRO Subscription Plans — DISKON AKUISISI 30 Nov 2026 (Bos: "harga
  // diskon lagi sampe banyak user yang daftar, baru dinaikin lagi 20 ribu
  // aja" + "dicoret aja biar menarik" + "yang penting kalau diapply harga
  // jadi 20 ribu"). Bulanan Rp20.000 (dicoret Rp49.000); 6 bln Rp99.000
  // (dicoret Rp199.000); tahunan Rp179.000 (dicoret Rp390.000). RENCANA
  // NAIK: kalau user sudah banyak, bulanan naik +Rp20.000 → Rp40.000
  // (6 bln & tahunan ikut disesuaikan saat itu).
  PRO_30_DAYS: 20000,      // Rp20.000 / Bulan (dicoret Rp49.000)
  PRO_30_DAYS_ORIGINAL: 49000, // Harga normal bulanan — tampil DICORET
  PRO_180_DAYS: 99000,    // Rp99.000 / 6 Bulan (dicoret Rp199.000)
  PRO_180_DAYS_ORIGINAL: 199000, // Harga normal 6 bulan — tampil DICORET
  PRO_ANNUAL: 179000,     // Rp179.000 / Tahun (dicoret Rp390.000)
  PRO_ANNUAL_ORIGINAL: 390000, // Harga normal tahunan — tampil DICORET
  PRO_LIFETIME: 299000,    // Rp299.000 (Lifetime - Founding Member, 30 slot)

  // Uji Strategi — produk one-off (bukan langganan): 1 tes backtest tambahan
  // di luar jatah 2 tes/bulan member PRO. Dibayar sekali via Midtrans,
  // TIDAK memperpanjang PRO dan TIDAK kena komisi affiliate.
  BACKTEST_EXTRA: 75000,   // Rp75.000 / tes tambahan

  // Legacy pricing — CATATAN SEJARAH harga lama (tidak dipakai lagi utk tagihan baru)
  LEGACY: {
    PRO_30_DAYS: 25000,
    PRO_180_DAYS: 120000,
    PRO_LIFETIME: 52000,
    LIFETIME_ULTRA: 100000,
    PRO_365_DAYS: 1499000,
  },
} as const

export type PricingPlan = 'PRO_30_DAYS' | 'PRO_ANNUAL' | 'PRO_LIFETIME' | 'LIFETIME_ULTRA' | 'PRO_180_DAYS' | 'BACKTEST_EXTRA'

/**
 * Get duration in days for a pricing plan
 */
export function getPlanDuration(plan: PricingPlan): number {
  switch (plan) {
    case 'PRO_30_DAYS':
      return 30
    case 'PRO_ANNUAL':
      return 365
    case 'PRO_LIFETIME':
      return 365 * 50 // 50 years for lifetime
    case 'LIFETIME_ULTRA':
      return 365 * 50 // 50 years for lifetime
    case 'PRO_180_DAYS':
      return 180
    case 'BACKTEST_EXTRA':
      return 0 // one-off, bukan langganan — tidak ada durasi
  }
}

/**
 * Get price in Rupiah for a pricing plan
 */
export function getPlanPrice(plan: PricingPlan): number {
  // Legacy plan aliases — map ke harga modern (tagihan baru SEMUA dari PRICING utama)
  if (plan === 'LIFETIME_ULTRA') return PRICING.PRO_LIFETIME
  if (plan === 'PRO_180_DAYS') return PRICING.PRO_180_DAYS

  return PRICING[plan]
}

/**
 * Harga normal (sebelum diskon) utk tampilan coret — Bos 30 Nov 2026:
 * bulanan ditampilkan "Rp49.000 dicoret → Rp20.000" biar menarik.
 * Tangga harga resmi (diskon akuisisi): 20rb/1bln → 99rb/6bln →
 * 179rb/12bln → 299rb lifetime.
 */
export function getPlanOriginalPrice(plan: PricingPlan): number | null {
  if (plan === 'PRO_30_DAYS') return PRICING.PRO_30_DAYS_ORIGINAL
  if (plan === 'PRO_180_DAYS') return PRICING.PRO_180_DAYS_ORIGINAL
  if (plan === 'PRO_ANNUAL') return PRICING.PRO_ANNUAL_ORIGINAL
  return null
}

/**
 * Format price to Rupiah string
 */
export function formatRupiah(amount: number): string {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(amount)
}

/**
 * Get formatted price for a pricing plan
 */
export function getPlanPriceFormatted(plan: PricingPlan): string {
  return formatRupiah(getPlanPrice(plan))
}