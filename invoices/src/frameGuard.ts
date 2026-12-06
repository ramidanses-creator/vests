// Clickjacking protection: GitHub Pages can't send X-Frame-Options / frame-ancestors, so the
// app refuses to run inside another site's frame (where hidden buttons could be clicked).
export function refuseForeignFrames(): boolean {
  if (window.self === window.top) return true
  let sameSite = false
  try {
    sameSite = window.top!.location.origin === window.location.origin
  } catch {
    sameSite = false
  }
  if (sameSite) return true
  document.body.innerHTML = '<p style="font-family:sans-serif;padding:24px;direction:rtl">מטעמי אבטחה, אפשר לפתוח את האפליקציה רק בכתובת שלה.</p>'
  return false
}
