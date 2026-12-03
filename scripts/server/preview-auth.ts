import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

/** Header a sign-in proxy sets on `/preview` once it has signed you in */
export const PREVIEW_SECRET_HEADER = 'x-preview-secret'
export const PREVIEW_COOKIE = 'vitepaper_preview'
export const PREVIEW_COOKIE_MAX_AGE_S = 7 * 24 * 60 * 60

/** Compares through fixed-length digests, so neither content nor length leaks through timing */
function sameSecret(given: string, secret: string): boolean {
  const digest = (s: string) => createHash('sha256').update(s).digest()
  return timingSafeEqual(digest(given), digest(secret))
}

/**
 * Whether a `/preview` request proves it knows the secret: either the header a sign-in proxy adds,
 * or the password of HTTP Basic auth (for sites with no proxy; the user name is ignored).
 */
export function hasPreviewSecret(headers: Record<string, string | string[] | undefined>, secret: string): boolean {
  const header = headers[PREVIEW_SECRET_HEADER]
  if (typeof header === 'string' && sameSecret(header, secret)) return true

  const auth = headers.authorization
  if (typeof auth === 'string' && auth.startsWith('Basic ')) {
    const decoded = Buffer.from(auth.slice('Basic '.length), 'base64').toString('utf8')
    const password = decoded.slice(decoded.indexOf(':') + 1)
    return decoded.includes(':') && sameSecret(password, secret)
  }
  return false
}

const sign = (expires: string, secret: string) =>
  createHmac('sha256', secret).update(`vitepaper-preview:${expires}`).digest('base64url')

/** Cookie value `<expiry ms>.<HMAC>`: changing the secret signs everyone out */
export function issuePreviewCookie(secret: string, now = Date.now()): string {
  const expires = String(now + PREVIEW_COOKIE_MAX_AGE_S * 1000)
  return `${expires}.${sign(expires, secret)}`
}

export function hasPreviewCookie(cookieHeader: string | undefined, secret: string, now = Date.now()): boolean {
  const value = cookieHeader
    ?.split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${PREVIEW_COOKIE}=`))
    ?.slice(PREVIEW_COOKIE.length + 1)
  if (!value) return false
  const [expires, signature = ''] = value.split('.')
  if (!/^\d+$/.test(expires) || Number(expires) < now) return false
  const expected = Buffer.from(sign(expires, secret))
  const given = Buffer.from(signature)
  return given.length === expected.length && timingSafeEqual(given, expected)
}
