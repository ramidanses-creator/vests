import { signOut } from 'firebase/auth'
import { clearDeviceData, logSecurityEvent, type SyncState } from './cloud'
import { auth } from './firebase'

/**
 * Signs out and removes this account's data from the device (it all stays in the cloud),
 * so the next person using the phone or computer can't see it. Warns first if changes
 * haven't reached the cloud yet.
 */
export async function secureSignOut(uid: string, sync: SyncState): Promise<void> {
  const unsynced = sync.status === 'saving' || sync.status === 'offline' || sync.status === 'error'
  const msg = unsynced
    ? 'יש שינויים שעוד לא נשמרו בענן (אין חיבור). התנתקות עכשיו תמחק אותם מהמכשיר. להתנתק בכל זאת?'
    : 'להתנתק? הנתונים יימחקו מהמכשיר הזה ויישארו שמורים בענן.'
  if (!confirm(msg)) return
  await logSecurityEvent('signout')
  await signOut(auth).catch(() => {})
  await clearDeviceData(uid)
  window.location.reload()
}

const FRESH = 'pinkas:fresh-signin'

/** Called by the sign-in form, so the next app start logs a real sign-in (not just reopening). */
export function markFreshSignIn(failedBefore: number) {
  try {
    sessionStorage.setItem(FRESH, String(failedBefore))
  } catch {
    // ignore
  }
}

export function takeFreshSignIn(): number | null {
  try {
    const v = sessionStorage.getItem(FRESH)
    if (v === null) return null
    sessionStorage.removeItem(FRESH)
    return Number(v) || 0
  } catch {
    return null
  }
}
