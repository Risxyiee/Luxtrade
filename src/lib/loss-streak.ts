import { sendEmail } from '@/lib/email'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Peringatan loss beruntun — Business plan founder (30 Nov 2026, tenggat 6 Des).
 * Bonus 2 penawaran PRO Founding: notifikasi saat user sudah loss 2x dalam
 * sehari — pengingat berhenti sebelum loss ketiga (revenge trading).
 *
 * Cara kerja:
 * - Dipanggil (background, best-effort) setelah 1 trade tersimpan.
 * - Hanya jalan kalau trade barusan LOSS (profit_loss < 0).
 * - Hitung trade loss user hari ini (tanggal close_time, zona WIB).
 * - Kirim email HANYA saat trade ini adalah loss ke-2 hari ini (count tepat 2).
 *   Loss ke-3 dst tidak kirim lagi — anti-spam tanpa tabel dedup.
 * - Gagal kirim / gagal hitung = diam saja (jangan ganggu flow utama).
 * - Caller yang menentukan siapa yang berhak (PRO/owner) — helper ini murni
 *   mekanisme, bukan kebijakan.
 */
export async function maybeWarnLossStreak(
  supabase: SupabaseClient,
  userId: string,
  userEmail: string | null | undefined,
  tradeProfitLoss: number | null | undefined,
): Promise<void> {
  if (!(tradeProfitLoss != null && tradeProfitLoss < 0)) return
  if (!userEmail) return

  try {
    // Batas "hari ini" (WIB, UTC+7): 00:00 WIB hari ini s/d 00:00 WIB besok.
    const now = new Date()
    const wibNow = new Date(now.getTime() + 7 * 60 * 60 * 1000)
    const y = wibNow.getUTCFullYear()
    const m = wibNow.getUTCMonth()
    const d = wibNow.getUTCDate()
    const startTodayUTC = new Date(Date.UTC(y, m, d) - 7 * 60 * 60 * 1000)
    const startTomorrowUTC = new Date(startTodayUTC.getTime() + 24 * 60 * 60 * 1000)

    const { count, error } = await supabase
      .from('trades')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .lt('profit_loss', 0)
      .gte('close_time', startTodayUTC.toISOString())
      .lt('close_time', startTomorrowUTC.toISOString())

    if (error || count === null) return
    if (count !== 2) return

    const monthsId = [
      'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
      'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
    ]
    const dateId = `${d} ${monthsId[m]} ${y}`
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://luxtradee.web.id'

    await sendEmail({
      to: userEmail,
      subject: 'Kamu sudah loss 2x hari ini — istirahat dulu yuk',
      html: `<p>Halo,</p><p>Kamu sudah <b>loss 2x hari ini (${dateId})</b>. Ini pengingat dari Luxtradee: <b>berhenti dulu</b> — jangan revenge trade. Loss ketiga biasanya datang dari emosi, bukan dari setup.</p><p>Cek jurnalmu besok dengan kepala dingin. Kalau mau lihat polanya, buka dashboard kamu.</p><p style="margin:18px 0"><a href="${siteUrl}/dashboard" style="display:inline-block;background:#2563eb;color:#ffffff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600">Buka Dashboard</a></p><p>— Luxtradee</p><p style="color:#888;font-size:12px">Notifikasi ini dikirim sekali sehari, hanya saat kamu mencapai 2 loss dalam sehari. Ini bukan nasihat keuangan.</p>`,
    })
  } catch {
    // Best-effort: jangan pernah lempar error ke caller.
  }
}
