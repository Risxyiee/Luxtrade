/**
 * unsubscribe-token — token bertanda tangan untuk link unsubscribe email
 * (22 Des 2026, temuan audit keamanan: link lama hanya ?uid= tanpa
 * token, padahal user ID terekspos publik di leaderboard — siapa pun
 * bisa mematikan email reminder user lain).
 *
 * Token = HMAC-SHA256(kunci CRON_SECRET, "unsubscribe:<kind>:<uid>")
 * dalam base64url. Stateless, tanpa tabel baru, edge-compatible
 * (Web Crypto, pola sama dengan hmacB64Url di src/lib/tiktok.ts).
 * kind membedakan kampanye (daily-reminder / re-engage /
 * weekly-summary) supaya token satu kampanye tidak bisa dipakai
 * untuk kampanye lain.
 *
 * GAGAL TERTUTUP: tanpa CRON_SECRET, sign mengembalikan '' dan verify
 * selalu false — unsubscribe ditolak, bukan diloloskan.
 */
import { getEnvVar } from '@/lib/cloudflare-bindings'

export type UnsubscribeKind = 'daily-reminder' | 're-engage' | 'weekly-summary'

async function cronSecret(): Promise<string> {
  try {
    return (await getEnvVar('CRON_SECRET', { quiet: true })) || process.env.CRON_SECRET || ''
  } catch {
    return process.env.CRON_SECRET || ''
  }
}

function toB64Url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Buat token unsubscribe untuk user + kampanye. '' bila secret absen. */
export async function signUnsubscribeToken(uid: string, kind: UnsubscribeKind): Promise<string> {
  const secret = await cronSecret()
  if (!secret || !uid || typeof crypto === 'undefined' || !crypto.subtle) return ''
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`unsubscribe:${kind}:${uid}`),
  )
  return toB64Url(mac)
}

/** Verifikasi token dari link. Perbandingan constant-time. */
export async function verifyUnsubscribeToken(
  uid: string | null,
  kind: UnsubscribeKind,
  token: string | null,
): Promise<boolean> {
  if (!uid || !token) return false
  const expect = await signUnsubscribeToken(uid, kind)
  if (!expect || expect.length !== token.length) return false
  let diff = 0
  for (let i = 0; i < expect.length; i++) diff |= expect.charCodeAt(i) ^ token.charCodeAt(i)
  return diff === 0
}
