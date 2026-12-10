import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

/**
 * GET /auth/callback — penukaran kode OAuth / verifikasi email (SERVER-SIDE).
 *
 * Kenapa server, bukan client page (perbaikan 1 Des 2026):
 * Penukaran ?code= di client page gagal di iPhone dengan "PKCE code verifier
 * not found in storage" — verifier PKCE yang ditulis saat signInWithOAuth
 * tidak terbaca saat callback (konteks browser berpindah / storage hilang).
 * Pola resmi Supabase untuk App Router: tukar kode di Route Handler dengan
 * createServerClient — verifier dibaca dari cookie request yang sama, tanpa
 * bergantung pada storage client antar page load. Gagal → redirect ke
 * /auth/login?auth_error= (pesan Indonesia, tampil di banner login yang
 * sudah ada — bukan lagi halaman "Konfirmasi Gagal" merah yang susah dibaca).
 * Sukses → profil dipastikan + sync, lalu redirect /dashboard.
 */
function loginRedirect(request: NextRequest, message: string): NextResponse {
  const url = new URL('/auth/login', request.url)
  url.searchParams.set('auth_error', message)
  return NextResponse.redirect(url)
}

function pesanIndonesia(raw: string): string {
  const m = (raw || '').toLowerCase()
  if (m.includes('pkce') || m.includes('code verifier')) {
    return 'Sesi login tidak ditemukan. Coba lagi dari awal — buka luxtradee.web.id langsung dari aplikasi Safari, bukan dari browser di dalam aplikasi lain.'
  }
  if (m.includes('exchange') || m.includes('expired') || m.includes('invalid grant') || m.includes('code has already been used')) {
    return 'Kode login sudah tidak berlaku. Coba login lagi.'
  }
  if (m.includes('access_denied') || m.includes('cancelled') || m.includes('user cancelled')) {
    return 'Login dibatalkan. Coba lagi kalau sudah siap.'
  }
  const t = (raw || '').trim()
  return t.length > 160 ? `${t.slice(0, 160)}…` : t || 'Login gagal. Coba lagi.'
}

export async function GET(request: NextRequest) {
  const url = new URL(request.url)
  const code = url.searchParams.get('code')
  const err = url.searchParams.get('error')
  const errDesc = url.searchParams.get('error_description')

  if (err) {
    return loginRedirect(request, pesanIndonesia(errDesc || err))
  }
  if (!code) {
    return loginRedirect(request, 'Link konfirmasi tidak valid. Coba login lagi.')
  }

  const supabase = await createClient()
  const { data, error } = await supabase.auth.exchangeCodeForSession(code)
  if (error || !data.user) {
    return loginRedirect(request, pesanIndonesia(error?.message || 'Gagal menukar kode login.'))
  }

  // Kode referral yang dibawa lewat Google OAuth (10 Des): halaman
  // signup/login menyimpan ?ref= di cookie lx_ref sebelum redirect ke
  // Google, karena state form tidak selamat dari OAuth. Teruskan ke
  // ensure-profile supaya atribusi + bonus PRO 7 hari ikut jalan.
  const refCode = request.cookies.get('lx_ref')?.value?.toUpperCase() || null

  // Best-effort: pastikan profil + sync (dulu dilakukan client page).
  // Gagal di sini TIDAK boleh menggagalkan login — dashboard tetap jalan.
  try {
    const origin = new URL(request.url).origin
    const fullName =
      data.user.user_metadata?.display_name ||
      data.user.user_metadata?.full_name ||
      data.user.user_metadata?.name ||
      data.user.email?.split('@')[0]
    const token = data.session?.access_token
    const timeout = AbortSignal.timeout(8000)
    await fetch(`${origin}/api/auth/ensure-profile`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ userId: data.user.id, email: data.user.email, fullName, referralCode: refCode }),
      signal: timeout,
    }).catch(() => null)
    await fetch(`${origin}/api/auth/sync-user`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: data.user.id, email: data.user.email, fullName }),
      signal: AbortSignal.timeout(8000),
    }).catch(() => null)
  } catch {
    /* abaikan — login sudah sah */
  }

  const res = NextResponse.redirect(new URL('/dashboard', request.url))
  if (refCode) res.cookies.set('lx_ref', '', { path: '/', maxAge: 0 })
  return res
}
