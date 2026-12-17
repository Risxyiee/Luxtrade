import { NextRequest, NextResponse } from 'next/server'
import { getSupabaseAdmin } from '@/lib/supabase-admin-alt'
import { encryptSecret, isEncryptedSecret } from '@/lib/secret-box'

/**
 * POST /api/cron/encrypt-investor-passwords — migrasi satu kali
 * (17 Des 2026): enkripsi semua investor_password plaintext lama di
 * trading_integrations. Idempoten: baris yang sudah berawalan enc:v1:
 * dilewati, jadi aman dijalankan ulang. Auth Bearer CRON_SECRET.
 */

async function handle(request: NextRequest) {
  const authHeader = request.headers.get('authorization') || ''
  const cronSecret = process.env.CRON_SECRET || ''
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const admin = getSupabaseAdmin()
  if (!admin) {
    return NextResponse.json({ error: 'Server tidak dikonfigurasi dengan benar.' }, { status: 500 })
  }

  const { data: rows, error } = await admin
    .from('trading_integrations')
    .select('id, investor_password')
    .limit(500)

  if (error) {
    console.error('[encrypt-investor] query gagal:', error.message)
    return NextResponse.json({ ok: false, error: 'db_error', detail: error.code || 'unknown' }, { status: 500 })
  }

  let migrated = 0
  let alreadyEncrypted = 0
  let failed = 0
  for (const row of rows ?? []) {
    if (!row.investor_password) continue
    if (isEncryptedSecret(row.investor_password)) {
      alreadyEncrypted++
      continue
    }
    try {
      const encrypted = await encryptSecret(row.investor_password)
      const { error: updateErr } = await admin
        .from('trading_integrations')
        .update({ investor_password: encrypted })
        .eq('id', row.id)
      if (updateErr) failed++
      else migrated++
    } catch {
      failed++
    }
  }

  return NextResponse.json({
    ok: true,
    checked: rows?.length ?? 0,
    migrated,
    alreadyEncrypted,
    failed,
  })
}

export async function POST(request: NextRequest) {
  return handle(request)
}
