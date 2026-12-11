'use client'

import { useState } from 'react'
import { Share2, Check, CalendarDays, Download } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'

interface ProCardProps {
  name?: string | null
  validUntilIso?: string | null
  language?: 'id' | 'en'
}

/** Format tanggal berakhir PRO (WIB). Lokal di sini supaya komponen ini
 *  tetap murni client — JANGAN import dari @/lib/pro-welcome (server-only). */
function formatValidUntil(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  return d.toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  })
}

/** Helper path rounded-rect (ctx.roundRect belum tentu ada di semua browser). */
function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

/** "salman hassan" -> "Salman Hassan"; "luxtradee" -> "Luxtradee". */
function titleCase(s: string): string {
  return s
    .split(' ')
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(' ')
}

/**
 * Gambar teks dengan jarak antar huruf (letter-spacing manual — properti
 * ctx.letterSpacing belum didukung semua browser/iOS). Teks tetap
 * terpusat di cx. Mengasumsikan ctx.textAlign sudah 'center' sebelumnya
 * tidak berlaku — fungsi ini menggambar per huruf dengan align kiri.
 */
function drawSpacedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  y: number,
  spacing: number,
) {
  const chars = [...text]
  const widths = chars.map((ch) => ctx.measureText(ch).width)
  const total = widths.reduce((a, b) => a + b, 0) + spacing * (chars.length - 1)
  let x = cx - total / 2
  const prevAlign = ctx.textAlign
  ctx.textAlign = 'left'
  chars.forEach((ch, i) => {
    ctx.fillText(ch, x, y)
    x += widths[i] + spacing
  })
  ctx.textAlign = prevAlign
}

/**
 * Gambar Kartu PRO sebagai PNG 1080×1080 (siap dipamerin di WA/IG)
 * lalu unduh sebagai file. Digambar manual di Canvas — tanpa dependensi
 * tambahan, jadi tidak ada risiko build pecah karena paket baru.
 * Tipografi memakai font situs (Lexend untuk display, Inter untuk body)
 * supaya hasilnya konsisten dengan brand, bukan font sistem polos.
 */
async function downloadProCardImage(displayName: string, validUntil: string) {
  const W = 1080
  const H = 1080
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  if (!ctx) return false

  const name = titleCase(displayName)

  // ── Latar: gradien biru gelap ──
  const bg = ctx.createLinearGradient(0, 0, W, H)
  bg.addColorStop(0, '#0a1128')
  bg.addColorStop(0.55, '#0b1220')
  bg.addColorStop(1, '#0a1a3d')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, W, H)

  // Glow biru
  const glow = (x: number, y: number, r: number, color: string) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, color)
    g.addColorStop(1, 'rgba(0,0,0,0)')
    ctx.fillStyle = g
    ctx.fillRect(x - r, y - r, r * 2, r * 2)
  }
  glow(920, 170, 430, 'rgba(59,130,246,0.35)')
  glow(150, 920, 430, 'rgba(37,99,235,0.28)')
  glow(540, 250, 300, 'rgba(59,130,246,0.18)')

  // Bingkai gradien
  const frameGrad = ctx.createLinearGradient(0, 0, W, H)
  frameGrad.addColorStop(0, 'rgba(96,165,250,0.75)')
  frameGrad.addColorStop(0.5, 'rgba(59,130,246,0.25)')
  frameGrad.addColorStop(1, 'rgba(96,165,250,0.75)')
  ctx.strokeStyle = frameGrad
  ctx.lineWidth = 3
  roundRectPath(ctx, 28, 28, W - 56, H - 56, 48)
  ctx.stroke()

  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  // ── Logo Luxtradee (lingkaran + cincin dekoratif) ──
  ctx.strokeStyle = 'rgba(147,197,253,0.14)'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.arc(540, 250, 168, 0, Math.PI * 2)
  ctx.stroke()

  const logo = await loadImage('/logo.png')
  const cx = 540
  const cy = 250
  const r = 115
  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.clip()
  if (logo) {
    ctx.drawImage(logo, cx - r, cy - r, r * 2, r * 2)
  } else {
    ctx.fillStyle = '#2563eb'
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2)
  }
  ctx.restore()
  ctx.strokeStyle = 'rgba(147,197,253,0.65)'
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.stroke()

  // ── Wordmark LUXTRADEE (spasi lebar, Lexend) ──
  ctx.fillStyle = '#93c5fd'
  ctx.font = '700 42px Lexend, Inter, system-ui, sans-serif'
  drawSpacedText(ctx, 'LUXTRADEE', 540, 445, 14)

  // Garis pendek di bawah wordmark
  const lineGrad = ctx.createLinearGradient(480, 0, 600, 0)
  lineGrad.addColorStop(0, 'rgba(59,130,246,0)')
  lineGrad.addColorStop(0.5, 'rgba(96,165,250,0.9)')
  lineGrad.addColorStop(1, 'rgba(59,130,246,0)')
  ctx.strokeStyle = lineGrad
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.moveTo(480, 495)
  ctx.lineTo(600, 495)
  ctx.stroke()

  // ── Badge PRO (pil gradien biru + glow) ──
  ctx.font = '800 40px Lexend, Inter, system-ui, sans-serif'
  const badgeText = 'PRO'
  const badgeW = ctx.measureText(badgeText).width + 64
  const badgeH = 72
  const badgeX = 540 - badgeW / 2
  const badgeY = 530
  ctx.save()
  ctx.shadowColor = 'rgba(37,99,235,0.55)'
  ctx.shadowBlur = 28
  const badgeGrad = ctx.createLinearGradient(badgeX, 0, badgeX + badgeW, 0)
  badgeGrad.addColorStop(0, '#3b82f6')
  badgeGrad.addColorStop(1, '#1e40af')
  ctx.fillStyle = badgeGrad
  roundRectPath(ctx, badgeX, badgeY, badgeW, badgeH, badgeH / 2)
  ctx.fill()
  ctx.restore()
  ctx.fillStyle = '#ffffff'
  ctx.fillText(badgeText, 540, badgeY + badgeH / 2 + 2)

  // ── Nama (Lexend, gradien putih → biru muda, glow halus) ──
  let nameSize = 108
  ctx.font = `800 ${nameSize}px Lexend, Inter, system-ui, sans-serif`
  while (nameSize > 44 && ctx.measureText(name).width > 880) {
    nameSize -= 4
    ctx.font = `800 ${nameSize}px Lexend, Inter, system-ui, sans-serif`
  }
  const nameGrad = ctx.createLinearGradient(0, 660, 0, 770)
  nameGrad.addColorStop(0, '#ffffff')
  nameGrad.addColorStop(1, '#bfdbfe')
  ctx.save()
  ctx.shadowColor = 'rgba(59,130,246,0.45)'
  ctx.shadowBlur = 26
  ctx.fillStyle = nameGrad
  ctx.fillText(name, 540, 712)
  ctx.restore()

  // ── Sublabel MEMBER PRO ──
  ctx.fillStyle = '#7dd3fc'
  ctx.font = '600 30px Inter, system-ui, sans-serif'
  drawSpacedText(ctx, 'MEMBER PRO', 540, 788, 10)

  // Garis pemisah
  ctx.strokeStyle = 'rgba(147,197,253,0.35)'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.moveTo(340, 845)
  ctx.lineTo(740, 845)
  ctx.stroke()

  // ── Tanggal: label kecil + tanggal besar ──
  ctx.fillStyle = '#94a3b8'
  ctx.font = '600 26px Inter, system-ui, sans-serif'
  drawSpacedText(ctx, 'BERLAKU SAMPAI', 540, 898, 8)
  ctx.fillStyle = '#ffffff'
  ctx.font = '700 56px Lexend, Inter, system-ui, sans-serif'
  ctx.fillText(
    validUntil ? validUntil : 'Member PRO aktif',
    540,
    955,
  )

  // ── Footer ──
  ctx.fillStyle = '#60a5fa'
  ctx.font = '600 34px Inter, system-ui, sans-serif'
  ctx.fillText('luxtradee.web.id', 540, 1018)

  // Unduh
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((b) => resolve(b), 'image/png')
  })
  if (!blob) return false
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = 'kartu-pro-luxtradee.png'
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
  return true
}

/**
 * Kartu PRO — tampil di atas dashboard untuk user PRO: logo Luxtradee,
 * nama, badge PRO, tanggal berakhir (WIB), tombol Bagikan (Web Share,
 * fallback salin teks) + tombol Unduh Gambar (PNG 1080×1080).
 * Tema biru, tanpa emoji.
 */
export default function ProCard({ name, validUntilIso, language = 'id' }: ProCardProps) {
  const [copied, setCopied] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [downloaded, setDownloaded] = useState(false)
  const validUntil = formatValidUntil(validUntilIso)
  const displayName = (name || '').trim() || 'Trader'
  const shareText = validUntil
    ? `Saya Member PRO Luxtradee — berlaku sampai ${validUntil}.`
    : 'Saya Member PRO Luxtradee.'

  const handleShare = async () => {
    const url = 'https://luxtradee.web.id'
    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share({ title: 'Kartu PRO Luxtradee', text: shareText, url })
        return
      }
    } catch {
      // User batal share / share gagal — lanjut ke fallback salin.
    }
    try {
      await navigator.clipboard.writeText(`${shareText} ${url}`)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard tidak tersedia — tidak ada aksi lain.
    }
  }

  const handleDownload = async () => {
    if (downloading) return
    setDownloading(true)
    try {
      const ok = await downloadProCardImage(displayName, validUntil)
      if (ok) {
        setDownloaded(true)
        setTimeout(() => setDownloaded(false), 2500)
      }
    } finally {
      setDownloading(false)
    }
  }

  return (
    <Card className="relative overflow-hidden border-blue-500/40 bg-gradient-to-br from-blue-600/20 via-[#11141d] to-blue-600/10">
      <div className="absolute -top-10 -right-10 w-40 h-40 bg-blue-500/20 rounded-full blur-3xl pointer-events-none" />
      <CardContent className="relative p-5 lg:p-6">
        <div className="flex items-center gap-4">
          <img
            src="/logo.png"
            alt="LuxTradee"
            className="w-12 h-12 rounded-full object-cover flex-shrink-0 shadow-lg shadow-blue-500/30"
          />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 mb-0.5">
              <span className="text-[11px] font-bold text-blue-300 uppercase tracking-[0.18em]">
                {language === 'id' ? 'Kartu PRO' : 'PRO Card'}
              </span>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-500 text-white">
                PRO
              </span>
            </div>
            <p className="text-lg font-bold text-white truncate">{displayName}</p>
            <p className="text-sm text-blue-200/80 flex items-center gap-1.5 mt-0.5">
              <CalendarDays className="w-3.5 h-3.5 flex-shrink-0" />
              {validUntil
                ? language === 'id'
                  ? `Berlaku sampai ${validUntil}`
                  : `Valid until ${validUntil}`
                : language === 'id'
                  ? 'Member PRO aktif'
                  : 'PRO member active'}
            </p>
          </div>
          <div className="flex flex-col gap-2 flex-shrink-0">
            <Button
              onClick={handleShare}
              variant="outline"
              size="sm"
              className="border-blue-500/40 text-blue-300 hover:bg-blue-500/10 hover:text-blue-200"
            >
              {copied ? (
                <>
                  <Check className="w-4 h-4 mr-2" />
                  {language === 'id' ? 'Disalin!' : 'Copied!'}
                </>
              ) : (
                <>
                  <Share2 className="w-4 h-4 mr-2" />
                  {language === 'id' ? 'Bagikan' : 'Share'}
                </>
              )}
            </Button>
            <Button
              onClick={handleDownload}
              variant="outline"
              size="sm"
              disabled={downloading}
              className="border-blue-500/40 text-blue-300 hover:bg-blue-500/10 hover:text-blue-200"
            >
              {downloaded ? (
                <>
                  <Check className="w-4 h-4 mr-2" />
                  {language === 'id' ? 'Tersimpan!' : 'Saved!'}
                </>
              ) : (
                <>
                  <Download className="w-4 h-4 mr-2" />
                  {downloading
                    ? '...'
                    : language === 'id'
                      ? 'Unduh Gambar'
                      : 'Download'}
                </>
              )}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
