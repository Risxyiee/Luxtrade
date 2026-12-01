/**
 * backtest-vps.ts — dispatch backtest otomatis ke VPS + lacak job + email laporan.
 *
 * Alur (user 30 Nov 2026, "sambungin vpsku"):
 *   backtest-request (Gemini LENGKAP) → POST /run ke VPS → jobId
 *   → job dicatat di agent_kv → cron backtest-poll (FAST_5MIN) cek
 *   GET /result/<jobId> tiap 5 menit → kalau done/error, kirim email
 *   laporan ke user + hapus dari antrean.
 *
 * Tanpa VPS_API_URL / VPS_API_SECRET, semua fungsi ini no-op yang aman:
 * dispatch mengembalikan null (jalur manual via Discord tetap jalan),
 * poll mengembalikan 'vps not configured'. TIDAK ADA tabel baru —
 * pelacakan memakai agent_kv (pola sama dengan ig-comment-reply).
 *
 * Secret TIDAK PERNAH ditulis ke repo/log — hanya dibaca dari env
 * (Cloudflare Worker secrets, diset user di dashboard).
 */

import { getSupabaseAdminAsync } from '@/lib/supabase-admin-alt'
import { sendEmail } from '@/lib/email'

/* ── Konfigurasi VPS ────────────────────────────────────────────────────── */

export interface VpsConfig {
  url: string
  key: string
}

export function getVpsConfig(): VpsConfig | null {
  const url = (process.env.VPS_API_URL || '').trim().replace(/\/+$/, '')
  const key = (process.env.VPS_API_SECRET || '').trim()
  if (!url || !key) return null
  return { url, key }
}

/** Ukuran akun default untuk backtest user (sama dengan angka proof Uji Strategi). */
export const BACKTEST_DEFAULT_SIZE = 1000

/** Job dianggap basi bila belum selesai setelah ini (VPS template ~3–5 menit,
 *  DSL hitungan detik — 6 jam sudah sangat longgar, menutup VPS sempat down). */
export const BACKTEST_STALE_MS = 6 * 3600 * 1000

/** Maks job dicek per tick poll (VPS antre 1 job — jangan menumpuk). */
export const BACKTEST_POLL_MAX_JOBS = 10

/* ── Bentuk job VPS (server.py) ─────────────────────────────────────────── */

export interface VpsJob {
  jobId: string
  status: 'queued' | 'running' | 'done' | 'error' | string
  result?: {
    status?: string
    kind?: string
    strategy?: Record<string, unknown>
    metrics?: Record<string, unknown>
    notes?: unknown
    error?: unknown
  } | null
  error?: string | null
  createdAt?: string
  finishedAt?: string
}

/* ── Dispatch + ambil hasil (tidak pernah throw) ────────────────────────── */

export async function dispatchToVps(
  rules: Record<string, unknown>,
  email: string,
  size: number,
  ref: string,
): Promise<{ jobId: string } | null> {
  const cfg = getVpsConfig()
  if (!cfg) return null
  try {
    const res = await fetch(`${cfg.url}/run`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': cfg.key },
      body: JSON.stringify({ rules, size, email, ref }),
      signal: AbortSignal.timeout(10_000),
    })
    if (res.status !== 202) {
      console.warn('[backtest-vps] dispatch ditolak:', res.status)
      return null
    }
    const data = (await res.json().catch(() => null)) as { jobId?: unknown } | null
    if (!data || typeof data.jobId !== 'string' || !data.jobId) return null
    return { jobId: data.jobId }
  } catch (e) {
    console.warn('[backtest-vps] dispatch gagal:', e instanceof Error ? e.message : String(e))
    return null
  }
}

export async function fetchVpsResult(jobId: string): Promise<VpsJob | null> {
  const cfg = getVpsConfig()
  if (!cfg) return null
  try {
    const res = await fetch(`${cfg.url}/result/${encodeURIComponent(jobId)}`, {
      headers: { 'x-api-key': cfg.key },
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) return null
    const data = (await res.json().catch(() => null)) as VpsJob | null
    if (!data || typeof data.jobId !== 'string') return null
    return data
  } catch {
    return null
  }
}

/* ── Pelacakan job di agent_kv (best-effort) ────────────────────────────── */

export interface BacktestJobRecord {
  jobId: string
  email: string
  tier: string
  rulesSummary: string
  createdAt: string
  status: string
}

const JOB_KEY_PREFIX = 'backtest-job:'
const PENDING_KEY = 'backtest-jobs-pending'

async function kvGet(key: string): Promise<string | null> {
  try {
    const admin = await getSupabaseAdminAsync()
    if (!admin) return null
    const { data } = await admin.from('agent_kv').select('value').eq('key', key).maybeSingle()
    return data?.value != null ? String(data.value) : null
  } catch {
    return null
  }
}

async function kvSet(key: string, value: string): Promise<void> {
  try {
    const admin = await getSupabaseAdminAsync()
    if (!admin) return
    await admin.from('agent_kv').upsert({ key, value }, { onConflict: 'key' })
  } catch {
    /* best-effort — gagal simpan bukan fatal */
  }
}

export async function saveBacktestJob(rec: BacktestJobRecord): Promise<void> {
  await kvSet(JOB_KEY_PREFIX + rec.jobId, JSON.stringify(rec))
}

export async function getBacktestJob(jobId: string): Promise<BacktestJobRecord | null> {
  const raw = await kvGet(JOB_KEY_PREFIX + jobId)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Partial<BacktestJobRecord>
    if (typeof parsed.jobId !== 'string' || typeof parsed.email !== 'string') return null
    return parsed as BacktestJobRecord
  } catch {
    return null
  }
}

export async function listPendingBacktestJobs(): Promise<string[]> {
  const raw = await kvGet(PENDING_KEY)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

export async function setPendingBacktestJobs(ids: string[]): Promise<void> {
  await kvSet(PENDING_KEY, JSON.stringify(ids))
}

export async function addPendingBacktestJob(jobId: string): Promise<void> {
  const ids = await listPendingBacktestJobs()
  if (!ids.includes(jobId)) {
    ids.push(jobId)
    await setPendingBacktestJobs(ids)
  }
}

export async function removePendingBacktestJob(jobId: string): Promise<void> {
  const ids = await listPendingBacktestJobs()
  const next = ids.filter((x) => x !== jobId)
  if (next.length !== ids.length) await setPendingBacktestJobs(next)
}

/* ── Email laporan hasil ────────────────────────────────────────────────── */

function esc(s: unknown): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function fmtMoney(n: unknown): string {
  const v = typeof n === 'number' && Number.isFinite(n) ? n : null
  if (v === null) return '—'
  return (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function fmtNum(n: unknown, digits = 2): string {
  const v = typeof n === 'number' && Number.isFinite(n) ? n : null
  return v === null ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
}

function fmtPct(n: unknown): string {
  const v = typeof n === 'number' && Number.isFinite(n) ? n : null
  return v === null ? '—' : `${v.toFixed(1)}%`
}

function row(label: string, value: string): string {
  return `<tr><td style="padding:7px 10px;color:#555770;border-bottom:1px solid #eee">${label}</td><td style="padding:7px 10px;font-weight:600;color:#1a1a2e;text-align:right;border-bottom:1px solid #eee">${value}</td></tr>`
}

function shell(inner: string): string {
  return `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;max-width:600px;margin:0 auto;color:#1a1a2e">${inner}<p style="color:#8b8da0;font-size:12px;line-height:1.6;margin-top:24px">Bukan nasihat keuangan. Hasil backtest adalah apa yang terjadi di masa lalu dengan data historis — bukan jaminan hasil live (spread, slippage, dan perubahan kondisi pasar bisa beda).<br>© ${new Date().getFullYear()} LuxTradee · luxtradee.web.id</p></div>`
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

/**
 * Penjelasan hasil backtest dalam bahasa awam: penilaian jujur +
 * arti tiap angka + langkah selanjutnya. Murni dari angka metrik —
 * tidak ada angka yang dikarang; bila metrik kunci hilang, kembalikan ''.
 */
function buildExplanation(m: Record<string, unknown>): string {
  const trades = num(m.trades)
  const winRate = num(m.winRate)
  const pf = num(m.profitFactor)
  const net = num(m.netPnl)
  const avgWin = num(m.avgWin)
  const avgLoss = num(m.avgLoss)
  const ddUsd = num(m.maxDrawdownUsd)
  const ddPct = num(m.maxDrawdownPct)
  const finalEq = num(m.finalEquity)
  const tpm = num(m.tradesPerMonth)
  if (trades === null || winRate === null || pf === null || ddPct === null) return ''

  const wins = Math.round((trades * winRate) / 100)
  const losses = Math.max(trades - wins, 0)

  let verdict = ''
  let verdictWhy = ''
  let next = ''
  if (pf >= 1.5 && ddPct <= 20) {
    verdict = 'Menjanjikan ✅'
    verdictWhy = `Profit factor ${fmtNum(pf)} (di atas 1,5) dan drawdown cuma ${fmtPct(ddPct)} — kombinasi yang sehat.`
    next = `Langkah berikutnya: uji di data yang lebih baru atau forward test kecil dulu sebelum dipakai live.`
  } else if (pf >= 1.2 && ddPct <= 35) {
    verdict = 'Bisa diuji lanjut, tapi hati-hati ⚠️'
    verdictWhy = `Strateginya profit (PF ${fmtNum(pf)}), tapi drawdown ${fmtPct(ddPct)} masih lumayan besar — jangan langsung pakai lot besar.`
    next = `Coba uji variasi SL/TP atau tambah filter, dan perhatikan drawdown-nya sebelum naik lot.`
  } else {
    verdict = 'Belum layak dipakai ⛔'
    verdictWhy =
      ddPct > 35
        ? `Drawdown ${fmtPct(ddPct)} terlalu besar — modal sempat turun ${fmtMoney(ddUsd)} dari puncaknya. Profitnya tidak sebanding dengan risiko yang diambil.`
        : `Profit factor ${fmtNum(pf)} terlalu tipis (di bawah 1,2) — strateginya hampir impas, sekali kondisi pasar berubah bisa jadi rugi.`
    next = `Jangan dipakai uang asli dulu. Perbaiki dulu: coba risk per trade lebih kecil, SL lebih ketat, atau tambah filter — lalu uji lagi lewat Uji Strategi.`
  }

  const lines: string[] = []
  lines.push(`Dari ${fmtNum(trades, 0)} trade, ${fmtNum(wins, 0)} menang dan ${fmtNum(losses, 0)} kalah — win rate ${fmtPct(winRate)}.`)
  lines.push(
    `Profit factor ${fmtNum(pf)} artinya total profit ${fmtNum(pf)}x total kerugian. Patokan yang sehat biasanya di atas 1,5; di bawah 1,2 artinya strategi hampir impas.`,
  )
  if (net !== null && finalEq !== null)
    lines.push(`Modal $1.000 jadi ${fmtMoney(finalEq)} dalam 3 tahun (net ${fmtMoney(net)}).`)
  if (ddUsd !== null)
    lines.push(
      `Di titik terburuk, ekuitas sempat turun ${fmtMoney(ddUsd)} (${fmtPct(ddPct)}) dari puncaknya — itu risiko terbesar strategi ini.`,
    )
  if (avgWin !== null && avgLoss !== null)
    lines.push(
      `Sekali menang rata-rata ${fmtMoney(avgWin)}, sekali kalah ${fmtMoney(avgLoss)} — menangnya lebih besar dari kalahnya, itu yang bikin tetap profit walau win rate di bawah 50%.`,
    )
  if (tpm !== null)
    lines.push(`Frekuensi entry sekitar ${fmtNum(tpm, 1)} trade per bulan — ${tpm < 10 ? 'termasuk jarang, jadi butuh sabar.' : 'cukup aktif.'}`)

  return (
    `<h3 style="margin:20px 0 6px">Penjelasan hasilnya</h3>` +
    `<p style="color:#555770;line-height:1.6;margin:0 0 6px"><b>Penilaian: ${verdict}</b><br>${verdictWhy}</p>` +
    `<p style="color:#555770;line-height:1.6;margin:0 0 6px">Artinya:<br>• ${lines.join('<br>• ')}</p>` +
    `<p style="color:#555770;line-height:1.6;margin:0"><b>Langkah selanjutnya:</b> ${next}</p>`
  )
}

/**
 * Susun email laporan dari job VPS. Mengembalikan null bila bentuk
 * job tidak dikenali (caller biarkan job tetap antre / tangani basi).
 */
export function buildBacktestReportEmail(
  job: BacktestJobRecord,
  vpsJob: VpsJob,
): { subject: string; html: string } | null {
  const res = vpsJob.result ?? null
  const pair = String((res?.strategy as Record<string, unknown> | undefined)?.pair ?? '').trim()
  const tf = String((res?.strategy as Record<string, unknown> | undefined)?.timeframe ?? '').trim()
  const title = [pair, tf].filter(Boolean).join(' ') || job.rulesSummary || 'strategimu'

  // ── Hasil OK ──
  if (vpsJob.status === 'done' && res && res.status === 'ok') {
    const m = (res.metrics ?? {}) as Record<string, unknown>
    const s = (res.strategy ?? {}) as Record<string, unknown>
    const notes = Array.isArray(res.notes) ? res.notes.map(String) : []
    const subject = `Hasil backtest ${title} — ${fmtNum(m.trades, 0)} trade, PF ${fmtNum(m.profitFactor)}`
    const html = shell(
      `<h2 style="margin:0 0 8px">Hasil backtest kamu sudah jadi ✅</h2>` +
        `<p style="color:#555770;line-height:1.6">Strategi <b>${esc(title)}</b> diuji di data historis ${esc(pair || 'XAUUSD')} 22 Nov 2023 – 20 Nov 2026 (Dukascopy, modal awal $1.000). Ini ringkasannya:</p>` +
        `<table style="width:100%;border-collapse:collapse;margin:16px 0">` +
        row('Jumlah trade', fmtNum(m.trades, 0)) +
        row('Win rate', fmtPct(m.winRate)) +
        row('Profit factor', fmtNum(m.profitFactor)) +
        row('Net PnL', fmtMoney(m.netPnl)) +
        row('Rata-rata menang / kalah', `${fmtMoney(m.avgWin)} / ${fmtMoney(m.avgLoss)}`) +
        row('Max drawdown', `${fmtMoney(m.maxDrawdownUsd)} (${fmtPct(m.maxDrawdownPct)})`) +
        row('Ekuitas akhir', fmtMoney(m.finalEquity)) +
        row('Trade per bulan', fmtNum(m.tradesPerMonth, 1)) +
        `</table>` +
        buildExplanation(m) +
        `<p style="color:#555770;line-height:1.6"><b>Rules yang diuji:</b><br>` +
        `Entry: ${esc(s.entry ?? '—')}<br>` +
        `Stop loss: ${esc(s.stop_loss ?? '—')} · Take profit: ${esc(s.take_profit ?? '—')}<br>` +
        `Risk per trade: ${esc(s.risk ?? '—')}</p>` +
        (notes.length
          ? `<p style="color:#8b8da0;font-size:13px;line-height:1.6">Catatan engine:<br>• ${notes.map(esc).join('<br>• ')}</p>`
          : '') +
        `<p style="color:#555770;line-height:1.6">Mau uji variasi rules lain (mis. SL/TP beda)? Kirim lagi lewat <a href="https://luxtradee.web.id/uji-strategi">Uji Strategi</a> — tiap request diuji otomatis dan laporannya masuk email.</p>`,
    )
    return { subject, html }
  }

  // ── Engine tidak bisa menjalankan strateginya ──
  if (vpsJob.status === 'done' && res && res.status === 'unsupported') {
    const reason =
      (Array.isArray(res.notes) && res.notes.length ? String(res.notes[0]) : '') ||
      (typeof res.error === 'string' ? res.error : '') ||
      'Engine belum mendukung kombinasi pair/timeframe/rules ini.'
    return {
      subject: `Strategimu (${esc(title)}) belum bisa diuji otomatis`,
      html: shell(
        `<h2 style="margin:0 0 8px">Strategimu belum bisa diuji otomatis</h2>` +
          `<p style="color:#555770;line-height:1.6">Engine kami belum bisa menjalankan rules <b>${esc(title)}</b> secara otomatis.</p>` +
          `<p style="color:#555770;line-height:1.6">Alasan: ${esc(reason)}</p>` +
          `<p style="color:#555770;line-height:1.6">Tim kami akan meninjau request kamu secara manual dan menghubungi kamu bila ada hasil atau bila rules perlu disesuaikan supaya bisa diuji. Tidak ada biaya tambahan untuk peninjauan ini.</p>`,
      ),
    }
  }

  // ── Job error di VPS ──
  if (vpsJob.status === 'error') {
    return {
      subject: `Backtest ${esc(title)} gagal diproses — kami tindak lanjuti manual`,
      html: shell(
        `<h2 style="margin:0 0 8px">Backtest gagal diproses otomatis</h2>` +
          `<p style="color:#555770;line-height:1.6">Backtest untuk <b>${esc(title)}</b> gagal diproses di server kami${vpsJob.error ? ` (${esc(String(vpsJob.error).slice(0, 200))})` : ''}.</p>` +
          `<p style="color:#555770;line-height:1.6">Tim kami akan menjalankan backtest ini secara manual dan mengirim laporannya ke email ini. Tidak ada biaya tambahan.</p>`,
      ),
    }
  }

  return null
}

/** Email bila job tak kunjung selesai (basi) — user tidak dibiarkan menunggu tanpa kabar. */
export function buildBacktestStaleEmail(job: BacktestJobRecord): { subject: string; html: string } {
  return {
    subject: `Backtest ${esc(job.rulesSummary || 'strategimu')} masih antre — kami tindak lanjuti manual`,
    html: shell(
      `<h2 style="margin:0 0 8px">Backtest kamu masih antre</h2>` +
        `<p style="color:#555770;line-height:1.6">Backtest untuk <b>${esc(job.rulesSummary || 'strategimu')}</b> sudah lebih dari 6 jam belum selesai di antrean otomatis kami (kemungkinan server sibuk atau sempat down).</p>` +
        `<p style="color:#555770;line-height:1.6">Tim kami akan menjalankan backtest ini secara manual dan mengirim laporannya ke email ini. Tidak ada biaya tambahan.</p>`,
    ),
  }
}

/** Kirim email laporan (wrapper tipis di atas sendEmail — gampang di-stub saat tes). */
export async function sendBacktestEmail(
  to: string,
  subject: string,
  html: string,
): Promise<boolean> {
  try {
    const res = await sendEmail({ to, subject, html })
    return res.success === true
  } catch {
    return false
  }
}
