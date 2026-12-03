import http from 'node:http'
import fs from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import sirv from 'sirv'
import { cacheControlFor, IMMUTABLE } from './server/cache-control.ts'
import {
  hasPreviewCookie,
  hasPreviewSecret,
  issuePreviewCookie,
  PREVIEW_COOKIE,
  PREVIEW_COOKIE_MAX_AGE_S,
} from './server/preview-auth.ts'
import { verifyOutlineSignature } from './server/signature.ts'
import { PREVIEW_DIR, syncOutline } from './sync.ts'

const execFileAsync = promisify(execFile)
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT_DIR = path.resolve(__dirname, '..')
const CONTENT_DIR = path.join(ROOT_DIR, 'content')
const distOf = (siteDir: string) => path.join(siteDir, '.vitepress', 'dist')
const PORT = Number(process.env.PORT || 3000)
const WEBHOOK_DEBOUNCE_MS = 3000
/** Turns on draft previews: `/preview` signs you in, then the draft-inclusive build is served to you */
const PREVIEW_SECRET = process.env.PREVIEW_SECRET || ''

/**
 * Creates a production `sirv` static handler with ETag, clean-URL (`.html`) resolution,
 * immutable caching for hashed Vite assets, and VitePress `404.html` fallback.
 * Re-instantiated after each zero-downtime webhook build swap so sirv's in-memory file map stays fresh.
 */
function createStaticHandler(distDir: string, { preview = false } = {}) {
  if (!existsSync(distDir)) {
    return (_req: http.IncomingMessage, res: http.ServerResponse) => {
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Site is building, please refresh in a moment...')
    }
  }

  return sirv(distDir, {
    etag: true,
    extensions: ['html'],
    setHeaders(res, pathname) {
      const cacheControl = cacheControlFor(pathname)
      // Preview responses stay in the previewer's browser only, never in a shared cache
      if (preview && cacheControl !== IMMUTABLE) res.setHeader('Cache-Control', 'private, no-cache')
      else if (cacheControl) res.setHeader('Cache-Control', cacheControl)
      // The same URL serves the public or the preview build, depending on the preview cookie
      if (PREVIEW_SECRET) res.setHeader('Vary', 'Cookie')
    },
    onNoMatch(_req, res) {
      const notFoundPath = path.join(distDir, '404.html')
      if (existsSync(notFoundPath)) {
        res.writeHead(404, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': preview ? 'private, no-cache' : 'no-cache',
          ...(PREVIEW_SECRET ? { Vary: 'Cookie' } : {}),
        })
        res.end(readFileSync(notFoundPath))
      } else {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end('404 Not Found')
      }
    },
  })
}

let serveStatic = createStaticHandler(distOf(CONTENT_DIR))
let servePreview = createStaticHandler(distOf(PREVIEW_DIR), { preview: true })

/** Builds a site into `.vitepress/dist-next`, then swaps it in for `.vitepress/dist` */
async function buildAndSwap(siteDir: string) {
  const dist = distOf(siteDir)
  const next = `${dist}-next`
  const old = `${dist}-old`
  await fs.rm(next, { recursive: true, force: true })
  const pnpmBin = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm'
  await execFileAsync(pnpmBin, ['vitepress', 'build', siteDir, '--outDir', next], { cwd: ROOT_DIR })

  await fs.rm(old, { recursive: true, force: true })
  if (existsSync(dist)) {
    await fs.rename(dist, old)
  }
  await fs.rename(next, dist)
  await fs.rm(old, { recursive: true, force: true })
}

let syncInProgress = false
let syncQueued = false
let debounceTimer: ReturnType<typeof setTimeout> | null = null

/**
 * Coalesces bursts of Outline webhook events (e.g. move + update + publish)
 * within a 3-second window before starting a sync and zero-downtime rebuild.
 */
function scheduleSyncAndBuild(reason: string) {
  if (debounceTimer) {
    clearTimeout(debounceTimer)
  }
  debounceTimer = setTimeout(() => {
    debounceTimer = null
    void triggerSyncAndBuild(reason)
  }, WEBHOOK_DEBOUNCE_MS)
}

async function triggerSyncAndBuild(reason: string) {
  if (syncInProgress) {
    syncQueued = true
    return
  }
  syncInProgress = true
  try {
    console.log(`[Webhook Server] Starting sync & zero-downtime build (${reason})...`)
    await syncOutline({ previewDir: PREVIEW_SECRET ? PREVIEW_DIR : undefined })

    // Public site first, so previews never delay it; re-create `sirv` handlers to refresh their file maps
    await buildAndSwap(CONTENT_DIR)
    serveStatic = createStaticHandler(distOf(CONTENT_DIR))
    console.log('[Webhook Server] Zero-downtime build swap completed successfully.')

    if (PREVIEW_SECRET) {
      await buildAndSwap(PREVIEW_DIR)
      servePreview = createStaticHandler(distOf(PREVIEW_DIR), { preview: true })
      console.log('[Webhook Server] Preview build swap completed successfully.')
    }
  } catch (err) {
    console.error('[Webhook Server] Sync/Build error:', err)
  } finally {
    syncInProgress = false
    if (syncQueued) {
      syncQueued = false
      void triggerSyncAndBuild('queued-webhook')
    }
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)

  // 1. Outline Webhook Endpoint: POST /api/webhook/outline
  if (req.method === 'POST' && url.pathname === '/api/webhook/outline') {
    const chunks: Buffer[] = []
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }
    const rawBody = Buffer.concat(chunks)

    const secret = process.env.OUTLINE_WEBHOOK_SECRET
    if (secret) {
      const sigHeader = req.headers['outline-signature'] as string | undefined
      if (!verifyOutlineSignature(rawBody, sigHeader, secret)) {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Invalid Outline-Signature' }))
        return
      }
    }

    let eventName = 'manual'
    try {
      const parsed = JSON.parse(rawBody.toString('utf8'))
      eventName = parsed.event || 'unknown'
    } catch {
      // Ignore malformed JSON
    }

    // Respond immediately (<5ms) to satisfy Outline's 5000ms webhook timeout
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: true, event: eventName }))

    if (eventName.startsWith('documents.') || eventName === 'manual') {
      scheduleSyncAndBuild(`webhook:${eventName}`)
    }
    return
  }

  // 2. Healthcheck Endpoint: GET /api/health
  if (req.method === 'GET' && url.pathname === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ status: 'ok', syncInProgress }))
    return
  }

  // 3. Draft previews: `/preview` checks the secret and sets a signed cookie; `/preview/exit` clears it
  if (PREVIEW_SECRET && (url.pathname === '/preview' || url.pathname === '/preview/')) {
    if (!hasPreviewSecret(req.headers, PREVIEW_SECRET)) {
      res.writeHead(401, {
        'Content-Type': 'text/plain; charset=utf-8',
        'WWW-Authenticate': 'Basic realm="Draft preview", charset="UTF-8"',
        'Cache-Control': 'no-store',
      })
      res.end('Draft preview: sign in required.')
      return
    }
    const cookie = issuePreviewCookie(PREVIEW_SECRET)
    res.writeHead(302, {
      'Set-Cookie': `${PREVIEW_COOKIE}=${cookie}; Path=/; Max-Age=${PREVIEW_COOKIE_MAX_AGE_S}; HttpOnly; Secure; SameSite=Lax`,
      Location: existsSync(path.join(distOf(PREVIEW_DIR), 'drafts.html')) ? '/drafts' : '/',
      'Cache-Control': 'no-store',
    })
    res.end()
    return
  }
  if (PREVIEW_SECRET && url.pathname === '/preview/exit') {
    res.writeHead(302, {
      'Set-Cookie': `${PREVIEW_COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
      Location: '/',
      'Cache-Control': 'no-store',
    })
    res.end()
    return
  }

  // 4. Static File Server via `sirv`: the preview build for signed-in previewers, else the public one
  if (PREVIEW_SECRET && hasPreviewCookie(req.headers.cookie, PREVIEW_SECRET)) {
    servePreview(req, res)
    return
  }
  serveStatic(req, res)
})

server.listen(PORT, () => {
  console.log(`[VitePaper Server] Listening on http://localhost:${PORT}`)
  console.log(`[VitePaper Server] Webhook endpoint: http://localhost:${PORT}/api/webhook/outline`)
  if (PREVIEW_SECRET) {
    console.log(`[VitePaper Server] Draft previews on: sign in at http://localhost:${PORT}/preview`)
    // The preview copy isn't on a volume, so a fresh container has none yet
    if (process.env.OUTLINE_API_KEY && !existsSync(distOf(PREVIEW_DIR))) {
      void triggerSyncAndBuild('startup: no preview build yet')
    }
  }
})
