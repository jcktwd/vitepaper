import { describe, expect, it } from 'vitest'
import {
  hasPreviewCookie,
  hasPreviewSecret,
  issuePreviewCookie,
  PREVIEW_COOKIE,
  PREVIEW_COOKIE_MAX_AGE_S,
} from '../../scripts/server/preview-auth.ts'

const SECRET = 'correct horse battery staple'
const basic = (userPass: string) => `Basic ${Buffer.from(userPass).toString('base64')}`

describe('hasPreviewSecret', () => {
  it('accepts the secret in the header a sign-in proxy sets', () => {
    expect(hasPreviewSecret({ 'x-preview-secret': SECRET }, SECRET)).toBe(true)
  })

  it('accepts the secret as the Basic auth password, whatever the user name', () => {
    expect(hasPreviewSecret({ authorization: basic(`me:${SECRET}`) }, SECRET)).toBe(true)
    expect(hasPreviewSecret({ authorization: basic(`:${SECRET}`) }, SECRET)).toBe(true)
  })

  it('rejects a wrong, partial or missing secret', () => {
    expect(hasPreviewSecret({}, SECRET)).toBe(false)
    expect(hasPreviewSecret({ 'x-preview-secret': 'nope' }, SECRET)).toBe(false)
    expect(hasPreviewSecret({ 'x-preview-secret': SECRET.slice(0, -1) }, SECRET)).toBe(false)
    expect(hasPreviewSecret({ authorization: basic('me:nope') }, SECRET)).toBe(false)
    expect(hasPreviewSecret({ authorization: basic(SECRET) }, SECRET)).toBe(false) // no colon: no password
    expect(hasPreviewSecret({ authorization: `Bearer ${SECRET}` }, SECRET)).toBe(false)
  })
})

describe('preview cookie', () => {
  const now = 1_800_000_000_000
  const cookieHeader = (value: string) => `theme=dark; ${PREVIEW_COOKIE}=${value}; other=1`

  it('a cookie it issued is accepted until it expires', () => {
    const value = issuePreviewCookie(SECRET, now)
    expect(hasPreviewCookie(cookieHeader(value), SECRET, now)).toBe(true)
    expect(hasPreviewCookie(cookieHeader(value), SECRET, now + PREVIEW_COOKIE_MAX_AGE_S * 1000 - 1)).toBe(true)
    expect(hasPreviewCookie(cookieHeader(value), SECRET, now + PREVIEW_COOKIE_MAX_AGE_S * 1000 + 1)).toBe(false)
  })

  it('changing the secret invalidates existing cookies', () => {
    expect(hasPreviewCookie(cookieHeader(issuePreviewCookie(SECRET, now)), 'new secret', now)).toBe(false)
  })

  it('rejects missing, forged or tampered cookies', () => {
    const [expires, signature] = issuePreviewCookie(SECRET, now).split('.')
    expect(hasPreviewCookie(undefined, SECRET, now)).toBe(false)
    expect(hasPreviewCookie('theme=dark', SECRET, now)).toBe(false)
    expect(hasPreviewCookie(cookieHeader('1'), SECRET, now)).toBe(false)
    expect(hasPreviewCookie(cookieHeader(`${Number(expires) + 1000}.${signature}`), SECRET, now)).toBe(false)
    expect(hasPreviewCookie(cookieHeader(`${expires}.${signature.slice(0, -1)}A`), SECRET, now)).toBe(false)
  })
})
