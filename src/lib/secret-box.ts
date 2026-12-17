/**
 * secret-box — enkripsi simetris untuk rahasia user yang disimpan di DB
 * (17 Des 2026, permintaan user: password investor MT5 jangan plaintext).
 *
 * AES-GCM 256-bit, kunci turunan SHA-256(CRON_SECRET + salt khusus).
 * Format tersimpan: `enc:v1:<iv base64>:<ciphertext base64>` — awalan
 * penanda membedakan baris lama plaintext (dimigrasi endpoint cron)
 * dari baris terenkripsi. Pola sama dengan enkripsi token TikTok
 * (src/lib/tiktok.ts) yang sudah terbukti jalan di Workers.
 *
 * GAGAL TERTUTUP: kalau kunci tidak tersedia, encryptSecret melempar
 * error — pemanggil wajib menolak menyimpan, bukan jatuh ke plaintext.
 */

const SALT = 'luxtradee-investor-pw-v1'
const PREFIX = 'enc:v1:'

async function aesKey(): Promise<CryptoKey | null> {
  try {
    const secret = process.env.CRON_SECRET || ''
    if (!secret || typeof crypto === 'undefined' || !crypto.subtle) return null
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(secret + SALT)
    )
    return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, [
      'encrypt',
      'decrypt',
    ])
  } catch {
    return null
  }
}

function toB64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf)
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s)
}

function fromB64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s)
  const buf = new ArrayBuffer(bin.length)
  const arr = new Uint8Array(buf)
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i)
  return arr
}

export function isEncryptedSecret(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.startsWith(PREFIX)
}

/** Enkripsi nilai rahasia. Melempar error bila kunci tidak tersedia. */
export async function encryptSecret(plain: string): Promise<string> {
  if (isEncryptedSecret(plain)) return plain
  const aes = await aesKey()
  if (!aes) throw new Error('encryption_key_unavailable')
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aes,
    new TextEncoder().encode(plain)
  )
  return `${PREFIX}${toB64(iv)}:${toB64(ct)}`
}

/**
 * Dekripsi nilai tersimpan. Baris lama plaintext dikembalikan apa adanya
 * (supaya jalur baca tidak pecah sebelum migrasi); nilai terenkripsi yang
 * gagal didekripsi mengembalikan null.
 */
export async function decryptSecret(stored: string): Promise<string | null> {
  if (!isEncryptedSecret(stored)) return stored
  try {
    const aes = await aesKey()
    if (!aes) return null
    const [, , ivB64, ctB64] = stored.split(':')
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromB64(ivB64) },
      aes,
      fromB64(ctB64)
    )
    return new TextDecoder().decode(pt)
  } catch {
    return null
  }
}
