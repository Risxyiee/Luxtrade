import { NextResponse } from 'next/server'

/**
 * Dinonaktifkan 22 Des 2026 (audit keamanan): endpoint debug/test
 * tidak boleh hidup di produksi. Stub 410 Gone — file dipertahankan
 * supaya route tetap terdaftar dan pemanggil lama dapat jawaban jelas.
 */
export async function GET() {
  return NextResponse.json({ error: 'Gone' }, { status: 410 })
}

export async function POST() {
  return NextResponse.json({ error: 'Gone' }, { status: 410 })
}
