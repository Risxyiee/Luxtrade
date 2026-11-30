'use client'

import React from 'react'

interface SocialProofBarProps {
  language?: 'id' | 'en'
}

const logos = [
  { name: 'FundedElite', style: 'tracking-tight' },
  { name: 'FINOTIVE FUNDING', style: 'tracking-wider italic font-light' },
  { name: 'WeMasterTrade', style: 'tracking-wide font-extrabold uppercase text-sm' },
  { name: 'midtrans', style: 'tracking-tight', hasBadge: true },
]

export default function SocialProofBar({ language = 'id' }: SocialProofBarProps) {
  return (
    <section className="py-16 border-y border-white/5 bg-[#070710] relative z-10">
      <div className="max-w-7xl mx-auto px-6 flex flex-col items-center gap-10">
        <p className="text-sm text-gray-400 uppercase tracking-widest font-mono text-center">
          {language === 'en' ? 'AI trading journal — for traders who want to level up.' : 'Jurnal trading AI — buat trader yang mau naik level.'}
        </p>
        <div className="w-full overflow-hidden mask-gradient">
          <div className="marquee-track">
            {[0, 1].map((dup) => (
              <div key={dup} className="flex items-center gap-16 pr-16">
                {logos.map((logo) => (
                  <div
                    key={`${dup}-${logo.name}`}
                    className={`text-1.25xl font-bold text-blue-400 transition-colors opacity-60 cursor-pointer flex items-center gap-2 hover:text-blue-300 hover:opacity-100 hover:drop-shadow-[0_0_12px_rgba(96,165,250,0.3)] text-[1.25rem] ${logo.style}`}
                  >
                    {logo.name === 'midtrans' ? (
                      <>
                        <span className="font-extrabold">mid</span>
                        <span className="font-light">trans</span>
                      </>
                    ) : logo.name}
                    {logo.hasBadge && (
                      <span className="verified-badge font-mono align-middle">{language === 'en' ? 'Verified Payment' : 'Pembayaran Terverifikasi'}</span>
                    )}
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
