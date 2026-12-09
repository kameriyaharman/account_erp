/**
 * Keeps an open tab on the latest release. A single page app never reloads by itself, so a tab left open for
 * hours keeps running old code. We check index.html now and then; once a new build is out, the next page change
 * (never in the middle of typing a form) loads it.
 */
const current = () => Array.from(document.querySelectorAll<HTMLScriptElement>('script[type=module][src]')).map((s) => new URL(s.src).pathname).join()
let mine = ''
let stale = false

async function check() {
  if (stale || !mine) return
  try {
    const html = await (await fetch('/', { cache: 'no-store' })).text()
    const latest = Array.from(html.matchAll(/<script[^>]+type="module"[^>]+src="([^"]+)"/g)).map((m) => m[1]).join()
    if (latest && latest !== mine) stale = true
  } catch { /* offline: try again later */ }
}

export function startUpdateCheck() {
  if (!import.meta.env.PROD) return
  mine = current()
  setInterval(check, 5 * 60_000)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check() })
}

/** Call on every route change. */
export function reloadIfStale() {
  if (stale) window.location.reload()
}
