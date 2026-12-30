import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { createHash } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'

// GitHub Pages can't send security headers, so the published page carries them as <meta> tags.
// Added to the production build only: the dev server needs inline scripts for hot reload.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  // React and the PDF/image tools set inline style attributes.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  // Firebase (Auth, Firestore) talks to *.googleapis.com; open.er-api.com gives today's dollar rate;
  // blob:/data: are local files and PDFs.
  "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com wss://*.firebaseio.com https://*.firebaseapp.com https://open.er-api.com blob: data:",
  "frame-src https://*.firebaseapp.com",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  'upgrade-insecure-requests',
].join('; ')

function securityMeta(): Plugin {
  return {
    name: 'security-meta',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '<meta charset="UTF-8" />',
        `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />\n    <meta name="referrer" content="strict-origin-when-cross-origin" />`,
      )
    },
  }
}

/**
 * Keeps the app on the device: a service worker (sw.js) with every file of this build, so the
 * app opens from the phone instantly — slow or no internet — and updates in the background.
 * Its file list (and so its bytes) change with every build, which is how phones notice a new version.
 */
function offlineApp(): Plugin {
  return {
    name: 'offline-app',
    apply: 'build',
    generateBundle(_options, bundle) {
      const built = Object.keys(bundle).filter((f) => f !== 'sw.js')
      const publicFiles = readdirSync('public').filter((f) => !f.startsWith('.'))
      const files = ['./', ...new Set([...built, ...publicFiles])].map((f) => (f === './' ? f : `./${f}`))
      const version = createHash('sha256').update(files.join('|')).digest('hex').slice(0, 12)
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: swSource(version, files) })
    },
  }
}

function swSource(version: string, files: string[]): string {
  return `// Generated at build time — keeps Pinkas available offline and instant to open.
const CACHE = 'pinkas-${version}'
const FILES = ${JSON.stringify(files)}

self.addEventListener('install', (event) => {
  // Download the whole app in the background; a file that fails doesn't block the rest.
  // cache: 'reload' — straight from the server, never from the browser's own 10-minute HTTP cache,
  // so a new version can't be stored with an old page.
  event.waitUntil(caches.open(CACHE).then((c) => Promise.all(FILES.map((f) => c.add(new Request(f, { cache: 'reload' })).catch(() => {})))).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('pinkas-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (event) => {
  const req = event.request
  const url = new URL(req.url)
  // Only this app's own files; Firebase and everything else go straight to the network.
  if (req.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.startsWith(new URL('./', self.location).pathname)) return
  if (req.mode === 'navigate') {
    // The page: from the device at once; a fresh copy is fetched in the background for next time.
    event.respondWith(
      caches.open(CACHE).then(async (c) => {
        const cached = await c.match('./', { ignoreVary: true, ignoreSearch: true })
        const fresh = fetch(req, { cache: 'no-store' }).then((res) => { if (res.ok) c.put('./', res.clone()); return res }).catch(() => cached)
        return cached || fresh
      }),
    )
    return
  }
  // Built files have the version in their name, so a stored copy is always right.
  // ignoreVary: a stored copy fetched without the page's Origin header still counts.
  event.respondWith(caches.match(req, { ignoreVary: true }).then((hit) => hit || fetch(req).then((res) => {
    if (res.ok && url.pathname.includes('/assets/')) caches.open(CACHE).then((c) => c.put(req, res.clone()))
    return res
  })))
})
`
}

// https://vite.dev/config/
export default defineConfig({
  base: './',
  // Build time, shown under business details so it's clear which version a phone runs.
  define: { __BUILD_TIME__: JSON.stringify(new Date().toISOString()) },
  plugins: [react(), tailwindcss(), securityMeta(), offlineApp()],
})
