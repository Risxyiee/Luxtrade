/**
 * Pricing Configuration for LuxTradee
 *
 * All pricing must be updated in this central location
 * to ensure consistency across the entire application.
 */

export const PRICING = {
  // TANGGA HARGA — KEPUTUSAN USER 1 Des 2026 (menggantikan founding 30 Nov):
  // "harga itu 35 rb aja terus ada diskon, jangan 20 ribu terus diskon 50
  // jadi 10 ribu an" — harga founding Rp20.000/bln DIHAPUS. PRO bulanan =
  // Rp35.000/bln untuk semua pembeli baru; LUX20K (50% bln pertama) tetap
  // jalan di atasnya → bulan pertama Rp17.500, lalu Rp35.000. 12 PRO lama
  // yang PERNAH BAYAR sebelum 30 Nov 2026 tetap grandfathered Rp49.000
  // (PRO_30_DAYS_LEGACY); PRO gratis (uji coba/referral/promo) bukan
  // founding dan tidak makan kursi apa pun — konsep kursi founding sudah
  // tidak ada. PRO Tahunan Rp350.000/thn (2 bln gratis dari harga standar:
  // 12×Rp35.000=Rp420.000).
  PRO_30_DAYS: 35000,      // Rp35.000 / Bulan — HARGA PRO (aktif, 1 Des 2026)
  PRO_30_DAYS_STANDARD: 35000, // Rp35.000 / Bulan — sama dengan harga aktif
  PRO_30_DAYS_ORIGINAL: 35000, // Harga "normal" — SAMA dengan harga aktif,
  // jadi TIDAK ada coretan (semua render coret wajib guard original > price).
  PRO_30_DAYS_LEGACY: 49000, // Rp49.000 / Bulan — GRANDFATHERED utk 12 PRO lama
  // (keputusan user 30 Nov 2026: "tetap 49 ribu"). 12 PRO yang langganan
  // SEBELUM 30 Nov 2026 tetap bayar Rp49.000 saat perpanjang, TIDAK turun
  // ke Rp35.000. User baru bayar Rp35.000.
  PRO_180_DAYS: 99000,    // LEGACY (tidak di tangga plan) — dipertahankan utk
  PRO_180_DAYS_ORIGINAL: 199000, // pelanggan 6-bln lama; JANGAN tampilkan di pricing
  PRO_ANNUAL: 350000,     // Rp350.000 / Tahun (hemat Rp70.000 vs 12×Rp35.000)
  PRO_ANNUAL_ORIGINAL: 420000, // 12× harga standar — tampil DICORET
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
 * Harga normal (sebelum diskon) utk tampilan coret — sejak 1 Des 2026
 * bulanan TIDAK punya harga coret (harga aktif = harga normal = Rp35.000);
 * tahunan "Rp420.000 dicoret → Rp350.000".
 */
export function getPlanOriginalPrice(plan: PricingPlan): number | null {
  if (plan === 'PRO_30_DAYS') return null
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