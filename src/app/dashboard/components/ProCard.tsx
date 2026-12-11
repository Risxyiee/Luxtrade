'use client'

import { useState } from 'react'
import { Share2, Check, CalendarDays } from 'lucide-react'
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

/**
 * Kartu PRO — tampil di atas dashboard untuk user PRO: logo Luxtradee,
 * nama, badge PRO, tanggal berakhir, tombol Bagikan (Web Share API,
 * fallback salin teks). Tema biru, tanpa emoji.
 */
export default function ProCard({ name, validUntilIso, language = 'id' }: ProCardProps) {
  const [copied, setCopied] = useState(false)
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
          <Button
            onClick={handleShare}
            variant="outline"
            size="sm"
            className="border-blue-500/40 text-blue-300 hover:bg-blue-500/10 hover:text-blue-200 flex-shrink-0"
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
        </div>
      </CardContent>
    </Card>
  )
}
