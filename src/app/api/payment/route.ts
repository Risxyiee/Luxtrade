import { NextRequest, NextResponse } from 'next/server'
import { DISCORD_INVITE_URL } from '@/lib/site-links'
import { notifyPaymentConfirmation } from '@/lib/admin-notify'
import { PRICING, formatRupiah } from '@/lib/pricing'
import { checkRateLimit } from '@/lib/rate-limit'

// Payment configuration
const PAYMENT_CONFIG = {
  bankName: 'Bank Jago',
  // Nomor rekening dari env Cloudflare (audit keamanan 22 Des 2026):
  // jangan hardcode di repo. Wajib set BANK_ACCOUNT_NUMBER sebelum deploy.
  accountNumber: process.env.BANK_ACCOUNT_NUMBER || '',
  accountHolder: 'RIZQI AKBAR PRATAMA',
  amount: PRICING.PRO_30_DAYS,
}

export async function POST(request: NextRequest) {
  // Rate limit 5/15 menit per IP: POST ini memicu notifikasi admin,
  // tanpa batas bisa di-spam membanjiri admin (audit 22 Des 2026).
  const rl = checkRateLimit(request, 'payment', {
    maxRequests: 5,
    windowMs: 15 * 60 * 1000,
    message: 'Terlalu banyak permintaan pembayaran. Tunggu 15 menit.',
  })
  if (rl) return rl
  if (!PAYMENT_CONFIG.accountNumber) {
    console.error('[payment] BANK_ACCOUNT_NUMBER belum diset di env')
    return NextResponse.json(
      { error: 'Pembayaran manual belum dikonfigurasi. Hubungi admin.' },
      { status: 500 }
    )
  }
  try {
    const body = await request.json()
    const { userId, email, fullName } = body

    // Send background notification to admin
    notifyPaymentConfirmation({
      email: email || 'Not provided',
      userId: userId || 'guest',
      fullName: fullName || '',
      amount: PAYMENT_CONFIG.amount,
      bankName: PAYMENT_CONFIG.bankName,
      accountNumber: PAYMENT_CONFIG.accountNumber,
      accountHolder: PAYMENT_CONFIG.accountHolder,
    }).catch(() => {
      // Silent fail — don't block the payment flow
    })

    return NextResponse.json({
      success: true,
      bankDetails: {
        bankName: PAYMENT_CONFIG.bankName,
        accountNumber: PAYMENT_CONFIG.accountNumber,
        accountHolder: PAYMENT_CONFIG.accountHolder,
        amount: PAYMENT_CONFIG.amount,
      },
      discordLink: DISCORD_INVITE_URL,
      message: 'Payment details generated successfully',
    })
  } catch (error) {
    console.error('Payment API error:', error)
    return NextResponse.json(
      { error: 'Failed to generate payment details' },
      { status: 500 }
    )
  }
}

export async function GET() {
  if (!PAYMENT_CONFIG.accountNumber) {
    console.error('[payment] BANK_ACCOUNT_NUMBER belum diset di env')
    return NextResponse.json(
      { error: 'Pembayaran manual belum dikonfigurasi. Hubungi admin.' },
      { status: 500 }
    )
  }
  return NextResponse.json({
    bankDetails: {
      bankName: PAYMENT_CONFIG.bankName,
      accountNumber: PAYMENT_CONFIG.accountNumber,
      accountHolder: PAYMENT_CONFIG.accountHolder,
      amount: PAYMENT_CONFIG.amount,
    },
  })
}