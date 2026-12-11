'use client'

import { useState } from 'react'
import { Crown, Share2, Check, CalendarDays } from 'lucide-react'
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
 * Kartu PRO — tampil di atas dashboard untuk user PRO: nama, badge PRO,
 * tanggal berakhir, tombol Bagikan (Web Share API, fallback salin teks).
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
    <Card className="relative overflow-hidden border-amber-500/40 bg-gradient-to-br from-amber-500/15 via-[#11141d] to-blue-600/15">
      <div className="absolute -top-10 -right-10 w-40 h-40 bg-amber-500/20 rounded-full blur-3xl pointer-events-none" />
      <CardContent className="relative p-5 lg:p-6">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-amber-400 to-amber-600 flex items-center justify-center shadow-lg shadow-amber-500/30 flex-shrink-0">
            <Crown className="w-6 h-6 text-[#11141d]" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 mb-0.5">
              <span className="text-[11px] font-bold text-amber-300 uppercase tracking-[0.18em]">
                {language === 'id' ? 'Kartu PRO' : 'PRO Card'}
              </span>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-500 text-[#11141d]">
                PRO
              </span>
            </div>
            <p className="text-lg font-bold text-white truncate">{displayName}</p>
            <p className="text-sm text-amber-200/80 flex items-center gap-1.5 mt-0.5">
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
            className="border-amber-500/40 text-amber-300 hover:bg-amber-500/10 hover:text-amber-200 flex-shrink-0"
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
