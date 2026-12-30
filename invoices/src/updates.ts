// Keeps the app stored on the device (service worker) and makes sure new versions arrive:
// it checks for an update whenever the app comes back to the screen (an app on the home
// screen can stay open in the background for days), and switches to the new version as
// soon as it's ready — unless the person is in the middle of a form.

const UPDATE_EVENT = 'pinkas:update-ready'

/** Screens where reloading could lose something being typed. */
function busy(): boolean {
  const root = location.hash.replace(/^#\/?/, '').split(/[/?]/)[0]
  return ['new', 'edit', 'order', 'settings'].includes(root) || document.querySelector('[role="dialog"]') !== null
}

export function registerServiceWorker() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  const hadController = !!navigator.serviceWorker.controller
  let reloading = false

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // The very first install isn't an update.
    if (!hadController || reloading) return
    if (busy()) {
      window.dispatchEvent(new Event(UPDATE_EVENT))
      return
    }
    reloading = true
    location.reload()
  })

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        const check = () => {
          if (document.visibilityState === 'visible') void reg.update().catch(() => {})
        }
        document.addEventListener('visibilitychange', check)
        setInterval(check, 30 * 60 * 1000)
      })
      .catch(() => {})
  })
}

export function onUpdateReady(cb: () => void): () => void {
  window.addEventListener(UPDATE_EVENT, cb)
  return () => window.removeEventListener(UPDATE_EVENT, cb)
}
