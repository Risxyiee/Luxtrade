import { NextRequest, NextResponse } from 'next/server'
import {
  BACKTEST_POLL_MAX_JOBS,
  BACKTEST_STALE_MS,
  buildBacktestReportEmail,
  buildBacktestStaleEmail,
  fetchVpsResult,
  getBacktestJob,
  getVpsConfig,
  listPendingBacktestJobs,
  removePendingBacktestJob,
  saveBacktestJob,
  sendBacktestEmail,
} from '@/lib/backtest-vps'

/**
 * GET/POST /api/cron/backtest-poll — cek job backtest VPS yang antre,
 * kirim email laporan kalau sudah selesai/gagal, hapus dari antrean.
 *
 * TANPA slot cron baru (Workers Free sudah penuh 5 trigger). Rute ini
 * numpang slot 5-menit di worker-entry.ts (FAST_5MIN) — tiap tick cek
 * maks 10 job. Tanpa VPS_API_URL / VPS_API_SECRET, rute no-op.
 *
 * Job basi (>6 jam belum selesai) → email "masih antre, ditindaklanjuti
 * manual" + hapus dari antrean (jangan poll selamanya).
 *
 * Auth: CRON_SECRET (Bearer) — sama seperti rute cron lain. ?dry=true
 * untuk preview manual tanpa kirim email.
 */
export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  return handleBacktestPoll(request)
}

export async function POST(request: NextRequest) {
  return handleBacktestPoll(request)
}

async function handleBacktestPoll(request: NextRequest) {
  const url = new URL(request.url)
  const isDry = url.searchParams.get('dry') === 'true'
  const authHeader = request.headers.get('authorization') || ''
  const cronSecret = process.env.CRON_SECRET || ''
  const isCron = cronSecret && authHeader === `Bearer ${cronSecret}`
  // 22 Des 2026 (audit keamanan): ?dry=true TIDAK lagi bypass auth —
  // dry tetap boleh, tapi wajib Bearer CRON_SECRET seperti biasa.
  if (!isCron) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  if (!getVpsConfig()) {
    /* Diagnostik (tanpa nilai — hanya NAMA variabel yang kosong): kalau
       keduanya kosong, secret diset di tempat yang salah (Worker lain /
       environment Preview); kalau satu saja, nilai variabel itu kosong. */
    const missing: string[] = []
    if (!(process.env.VPS_API_URL || '').trim()) missing.push('VPS_API_URL')
    if (!(process.env.VPS_API_SECRET || '').trim()) missing.push('VPS_API_SECRET')
    return NextResponse.json({ ok: true, skipped: 'vps not configured', missing })
  }

  const pending = await listPendingBacktestJobs()
  if (!pending.length) {
    if (isDry) {
      // Diagnostik Cloudflare → VPS (tanpa nilai secret): /health tanpa auth
      // (cek URL + jaringan), lalu GET /result/__diag__ pakai key (cek auth:
      // 404 = key diterima, 401 = key salah). Membongkar kenapa dispatch
      // gagal walau config "ada" — poll dry biasa tidak bisa bedakan ini.
      const cfg = getVpsConfig()
      const diag: Record<string, unknown> = {}
      if (cfg) {
        try {
          diag.urlHost = new URL(cfg.url).host
        } catch {
          diag.urlHost = '(url tidak valid)'
        }
        try {
          const res = await fetch(`${cfg.url}/health`, { signal: AbortSignal.timeout(5_000) })
          const raw = await res.text().catch(() => '')
          let body: Record<string, unknown> | null = null
          try {
            body = JSON.parse(raw) as Record<string, unknown>
          } catch {
            /* bukan JSON — body mentah di bawah yang bicara */
          }
          diag.vpsHealth = res.ok ? 'ok' : `http_${res.status}`
          if (body?.version) diag.vpsVersion = body.version
          // Kalau bukan ok, simpan potongan body mentah (maks 300 char) —
          // ini yang menunjukkan SIAPA yang menolak (gateway Awan /
          // firewall VPS / Cloudflare sendiri), bukan cuma kodenya.
          if (!res.ok) diag.healthBody = raw.slice(0, 300)
        } catch (e) {
          diag.vpsHealth = 'unreachable'
          diag.healthError = e instanceof Error ? e.message : String(e)
        }
        try {
          const res = await fetch(`${cfg.url}/result/__diag__`, {
            headers: { 'x-api-key': cfg.key },
            signal: AbortSignal.timeout(5_000),
          })
          diag.vpsAuth = res.status === 401 ? 'unauthorized' : res.status === 404 ? 'ok' : `http_${res.status}`
          if (res.status !== 404 && res.status !== 401) {
            const raw = await res.text().catch(() => '')
            diag.authBody = raw.slice(0, 300)
          }
        } catch (e) {
          diag.vpsAuth = 'unreachable'
          diag.authError = e instanceof Error ? e.message : String(e)
        }
      }
      return NextResponse.json({ ok: true, checked: 0, emailed: 0, stillPending: 0, ...diag })
    }
    return NextResponse.json({ ok: true, checked: 0, emailed: 0, stillPending: 0 })
  }

  if (isDry) {
    return NextResponse.json({ ok: true, dry: true, pending: pending.slice(0, 20), pendingCount: pending.length })
  }

  let checked = 0
  let emailed = 0
  let failed = 0
  let stale = 0
  let dropped = 0

  for (const jobId of pending.slice(0, BACKTEST_POLL_MAX_JOBS)) {
    checked++
    const job = await getBacktestJob(jobId)
    if (!job) {
      // Catatan job hilang (agent_kv kehapus) — buang dari antrean.
      await removePendingBacktestJob(jobId)
      dropped++
      continue
    }

    const vpsJob = await fetchVpsResult(jobId)
    if (!vpsJob) {
      // VPS tidak bisa dihubungi sesaat — biarkan antre, coba tick berikut.
      continue
    }

    if (vpsJob.status === 'done' || vpsJob.status === 'error') {
      const email = buildBacktestReportEmail(job, vpsJob)
      if (!email) {
        // Bentuk hasil tidak dikenali — biarkan antre sampai basi.
        continue
      }
      const sent = await sendBacktestEmail(job.email, email.subject, email.html)
      if (sent) emailed++
      else failed++
      await saveBacktestJob({ ...job, status: vpsJob.status })
      await removePendingBacktestJob(jobId)
      continue
    }

    // Masih queued/running — cek basi.
    const ageMs = Date.now() - new Date(job.createdAt).getTime()
    if (Number.isFinite(ageMs) && ageMs > BACKTEST_STALE_MS) {
      const staleEmail = buildBacktestStaleEmail(job)
      const sent = await sendBacktestEmail(job.email, staleEmail.subject, staleEmail.html)
      if (sent) emailed++
      else failed++
      stale++
      await saveBacktestJob({ ...job, status: 'stale' })
      await removePendingBacktestJob(jobId)
    }
    // Belum basi → tetap antre.
  }

  const stillPending = (await listPendingBacktestJobs()).length
  return NextResponse.json({ ok: true, checked, emailed, failed, stale, dropped, stillPending })
}
