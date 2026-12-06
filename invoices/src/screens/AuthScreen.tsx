import {
  TotpMultiFactorGenerator,
  createUserWithEmailAndPassword,
  getMultiFactorResolver,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  type MultiFactorError,
  type MultiFactorResolver,
} from 'firebase/auth'
import { useState } from 'react'
import { Button, Card, Field, Logo, Segmented, inputCls } from '../components/ui'
import { auth } from '../firebase'
import { markFreshSignIn } from '../session'
import { checkPassword } from '../utils/passwordPolicy'

function translateError(code: string): string {
  switch (code) {
    case 'auth/invalid-email':
      return 'כתובת האימייל לא תקינה.'
    // One message for every wrong-login case, so the form never reveals whether an email is registered.
    case 'auth/user-not-found':
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
      return 'האימייל או הסיסמה שגויים.'
    case 'auth/email-already-in-use':
      return 'לא ניתן ליצור חשבון עם האימייל הזה. אם כבר יש לכם חשבון — עברו ל"התחברות".'
    case 'auth/weak-password':
      return 'הסיסמה חלשה מדי.'
    case 'auth/too-many-requests':
      return 'יותר מדי ניסיונות. נסו שוב בעוד כמה דקות, או אפסו סיסמה.'
    case 'auth/network-request-failed':
      return 'אין חיבור לאינטרנט. התחברות דורשת חיבור — אחר כך אפשר לעבוד גם בלי.'
    case 'auth/invalid-verification-code':
      return 'הקוד שגוי או שפג תוקפו. נסו את הקוד הנוכחי מהאפליקציה.'
    default:
      return 'משהו השתבש. נסו שוב.'
  }
}

// Slows down password guessing from this device on top of Firebase's own server-side throttling:
// after 5 wrong tries, each further try waits longer (30s, 60s, … up to 15 minutes).
const throttleKey = (email: string) => `pinkas:login-throttle:${email.trim().toLowerCase()}`

function readThrottle(email: string): { fails: number; until: number } {
  try {
    const raw = localStorage.getItem(throttleKey(email))
    if (raw) return JSON.parse(raw) as { fails: number; until: number }
  } catch {
    // ignore
  }
  return { fails: 0, until: 0 }
}

function recordFail(email: string) {
  const t = readThrottle(email)
  const fails = t.fails + 1
  const wait = fails >= 5 ? Math.min(15 * 60_000, 30_000 * 2 ** (fails - 5)) : 0
  try {
    localStorage.setItem(throttleKey(email), JSON.stringify({ fails, until: Date.now() + wait }))
  } catch {
    // ignore
  }
}

function clearThrottle(email: string) {
  try {
    localStorage.removeItem(throttleKey(email))
  } catch {
    // ignore
  }
}

const STRENGTH = ['חלשה', 'חלשה', 'סבירה', 'טובה', 'חזקה']
const STRENGTH_COLOR = ['bg-orange', 'bg-orange', 'bg-[#f5b82e]', 'bg-mint', 'bg-mint']

export function AuthScreen() {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  // Second step for accounts with two-step verification.
  const [mfa, setMfa] = useState<MultiFactorResolver | null>(null)
  const [code, setCode] = useState('')

  const strength = checkPassword(password, email)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setNotice('')
    if (mode === 'signup') {
      if (!strength.ok) return setError(`הסיסמה צריכה: ${strength.problems.join(' · ')}`)
      if (password !== confirm) return setError('הסיסמאות לא זהות.')
    } else {
      const t = readThrottle(email)
      if (t.until > Date.now()) return setError(`יותר מדי ניסיונות שגויים. נסו שוב בעוד ${Math.ceil((t.until - Date.now()) / 1000)} שניות.`)
    }
    setBusy(true)
    try {
      const failedBefore = readThrottle(email).fails
      markFreshSignIn(failedBefore)
      if (mode === 'signin') {
        await signInWithEmailAndPassword(auth, email.trim(), password)
        clearThrottle(email)
      } else await createUserWithEmailAndPassword(auth, email.trim(), password)
    } catch (err) {
      const c = (err as { code?: string }).code ?? ''
      if (c === 'auth/multi-factor-auth-required') {
        clearThrottle(email)
        setMfa(getMultiFactorResolver(auth, err as MultiFactorError))
      } else {
        if (mode === 'signin' && (c === 'auth/invalid-credential' || c === 'auth/wrong-password' || c === 'auth/user-not-found')) recordFail(email)
        setError(translateError(c))
      }
    } finally {
      setBusy(false)
    }
  }

  async function submitCode(e: React.FormEvent) {
    e.preventDefault()
    if (!mfa) return
    setError('')
    const hint = mfa.hints.find((h) => h.factorId === TotpMultiFactorGenerator.FACTOR_ID)
    if (!hint) return setError('אמצעי האימות של החשבון לא נתמך כאן.')
    setBusy(true)
    try {
      await mfa.resolveSignIn(TotpMultiFactorGenerator.assertionForSignIn(hint.uid, code.replace(/\s/g, '')))
    } catch (err) {
      setError(translateError((err as { code?: string }).code ?? ''))
    } finally {
      setBusy(false)
    }
  }

  async function forgot() {
    setError('')
    setNotice('')
    if (!email.trim()) return setError('כתבו קודם את כתובת האימייל.')
    setBusy(true)
    try {
      await sendPasswordResetEmail(auth, email.trim())
    } catch (err) {
      const c = (err as { code?: string }).code ?? ''
      // "No such user" is shown like success, so the form can't be used to find registered emails.
      if (c === 'auth/invalid-email' || c === 'auth/network-request-failed' || c === 'auth/too-many-requests') {
        setError(translateError(c))
        setBusy(false)
        return
      }
    }
    setNotice('אם קיים חשבון עם האימייל הזה, נשלח אליו מייל לאיפוס הסיסמה. בדקו גם בתיקיית הספאם.')
    setBusy(false)
  }

  return (
    <div className="mx-auto min-h-dvh max-w-lg bg-mist pb-10">
      <div className="rounded-b-[36px] bg-lime-bg px-6 pb-12 pt-[max(env(safe-area-inset-top),40px)] text-center">
        <div className="flex justify-center">
          <Logo size={64} />
        </div>
        <h1 className="mt-4 text-4xl font-extrabold leading-tight text-[#1d4d2b]">פנקס</h1>
        <p className="mx-auto mt-2 max-w-xs text-lg text-ink">קבלות, חשבוניות והוצאות — מגובות בענן, מכל מכשיר.</p>
      </div>

      <Card className="mx-4 -mt-6 space-y-4">
        {mfa ? (
          <form onSubmit={submitCode} className="space-y-3">
            <h2 className="text-lg font-bold">אימות דו־שלבי</h2>
            <p className="text-sm text-ink-soft">פתחו את אפליקציית האימות (Google Authenticator, Microsoft Authenticator וכו׳) והקלידו את הקוד בן 6 הספרות של פנקס.</p>
            <Field label="קוד אימות">
              <input
                id="mfa-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                maxLength={7}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                dir="ltr"
                className={`${inputCls} text-center text-2xl tracking-[0.4em]`}
              />
            </Field>
            {error && (
              <p className="rounded-xl bg-peach p-3 text-sm text-orange" role="alert">
                {error}
              </p>
            )}
            <Button type="submit" disabled={busy || code.replace(/\s/g, '').length < 6} className="w-full !py-4 text-lg">
              {busy ? 'רגע…' : 'אישור'}
            </Button>
            <button type="button" onClick={() => (setMfa(null), setCode(''), setError(''))} className="w-full text-center text-sm text-ink-soft">
              חזרה
            </button>
          </form>
        ) : (
          <>
            <Segmented
              value={mode}
              onChange={(m) => {
                setMode(m)
                setError('')
                setNotice('')
              }}
              fill
              options={[
                { value: 'signin', label: 'התחברות' },
                { value: 'signup', label: 'חשבון חדש' },
              ]}
            />
            <form onSubmit={submit} className="space-y-3">
              <Field label="אימייל">
                <input
                  id="email"
                  type="email"
                  required
                  autoComplete="email"
                  maxLength={254}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  dir="ltr"
                  className={`${inputCls} text-right`}
                />
              </Field>
              <Field label="סיסמה" hint={mode === 'signup' ? 'לפחות 10 תווים, עם אותיות וספרות, ולא סיסמה נפוצה' : undefined}>
                <input
                  id="password"
                  type="password"
                  required
                  minLength={6}
                  maxLength={128}
                  autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  dir="ltr"
                  className={`${inputCls} text-right`}
                />
              </Field>
              {mode === 'signup' && password && (
                <div className="space-y-1">
                  <div className="flex h-1.5 gap-1" dir="ltr">
                    {[0, 1, 2, 3].map((i) => (
                      <span key={i} className={`flex-1 rounded-full ${i < Math.max(1, strength.score) ? STRENGTH_COLOR[strength.score] : 'bg-line'}`} />
                    ))}
                  </div>
                  <p className="text-xs text-ink-soft">
                    חוזק: {STRENGTH[strength.score]}
                    {!strength.ok && ` · חסר: ${strength.problems.join(' · ')}`}
                  </p>
                </div>
              )}
              {mode === 'signup' && (
                <Field label="אימות סיסמה">
                  <input
                    id="password-confirm"
                    type="password"
                    required
                    autoComplete="new-password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    dir="ltr"
                    className={`${inputCls} text-right`}
                  />
                </Field>
              )}
              {error && (
                <p className="rounded-xl bg-peach p-3 text-sm text-orange" role="alert">
                  {error}
                </p>
              )}
              {notice && <p className="rounded-xl bg-lime p-3 text-sm">{notice}</p>}
              <Button type="submit" disabled={busy} className="w-full !py-4 text-lg">
                {busy ? 'רגע…' : mode === 'signin' ? 'התחברות' : 'יצירת חשבון'}
              </Button>
            </form>
            {mode === 'signin' && (
              <button onClick={forgot} disabled={busy} className="w-full text-center text-sm font-medium text-indigo">
                שכחתי סיסמה
              </button>
            )}
          </>
        )}
      </Card>
      <p className="mx-6 mt-4 text-center text-sm text-ink-soft">
        אם כבר השתמשתם באפליקציה במכשיר הזה, הנתונים יעברו לחשבון בכניסה הראשונה.
      </p>
    </div>
  )
}
