import {
  EmailAuthProvider,
  TotpMultiFactorGenerator,
  getMultiFactorResolver,
  multiFactor,
  reauthenticateWithCredential,
  sendEmailVerification,
  updatePassword,
  type MultiFactorError,
  type TotpSecret,
  type User,
} from 'firebase/auth'
import qrcode from 'qrcode-generator'
import { useState } from 'react'
import { logSecurityEvent, recentSecurityEvents, type SecurityEvent, type SecurityEventType } from '../cloud'
import { Button, Card, Field, Icon, Sheet, inputCls } from '../components/ui'
import { auth } from '../firebase'
import { useStore } from '../store'
import { checkPassword } from '../utils/passwordPolicy'

const EVENT_LABEL: Record<SecurityEventType, string> = {
  signin: 'התחברות',
  signout: 'התנתקות',
  password_change: 'שינוי סיסמה',
  mfa_on: 'הפעלת אימות דו־שלבי',
  mfa_off: 'כיבוי אימות דו־שלבי',
  reset: 'איפוס החשבון',
  restore: 'שחזור החשבון',
  backup_import: 'ייבוא קובץ גיבוי',
  backup_export: 'הורדת קובץ גיבוי',
}

function authMessage(err: unknown): string {
  const code = (err as { code?: string }).code ?? ''
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
      return 'הסיסמה שגויה.'
    case 'auth/invalid-verification-code':
      return 'הקוד שגוי או שפג תוקפו.'
    case 'auth/operation-not-allowed':
    case 'auth/admin-restricted-operation':
      return 'אימות דו־שלבי עוד לא הופעל בפרויקט ה־Firebase. ההוראות נמצאות בדוח האבטחה.'
    case 'auth/unverified-email':
      return 'קודם צריך לאמת את כתובת האימייל.'
    case 'auth/too-many-requests':
      return 'יותר מדי ניסיונות. נסו שוב בעוד כמה דקות.'
    case 'auth/network-request-failed':
      return 'אין חיבור לאינטרנט.'
    default:
      return 'משהו השתבש. נסו שוב.'
  }
}

/**
 * Sensitive changes need a fresh sign-in. With two-step verification on, that also asks for
 * the current code from the authenticator app.
 */
async function reauth(user: User, password: string, code: string) {
  try {
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email ?? '', password))
  } catch (err) {
    if ((err as { code?: string }).code !== 'auth/multi-factor-auth-required') throw err
    const resolver = getMultiFactorResolver(auth, err as MultiFactorError)
    const hint = resolver.hints.find((h) => h.factorId === TotpMultiFactorGenerator.FACTOR_ID)
    if (!hint || !code.trim()) throw Object.assign(new Error('code needed'), { code: 'auth/invalid-verification-code' })
    await resolver.resolveSignIn(TotpMultiFactorGenerator.assertionForSignIn(hint.uid, code.replace(/\s/g, '')))
  }
}

export function SecurityCard() {
  const { user } = useStore()
  const [, refresh] = useState(0)
  const [sheet, setSheet] = useState<'mfa-on' | 'mfa-off' | 'password' | null>(null)
  const [events, setEvents] = useState<SecurityEvent[] | null>(null)
  const [verifySent, setVerifySent] = useState(false)
  const [eventsError, setEventsError] = useState(false)

  const factors = multiFactor(user).enrolledFactors
  const mfaOn = factors.length > 0
  const last = user.metadata.lastSignInTime ? new Date(user.metadata.lastSignInTime).toLocaleString('he-IL') : null

  async function loadEvents() {
    setEventsError(false)
    try {
      setEvents(await recentSecurityEvents(20))
    } catch {
      setEventsError(true)
    }
  }

  return (
    <Card className="space-y-4">
      <h2 className="flex items-center gap-2 text-lg font-bold">
        <Icon name="check" /> אבטחת החשבון
      </h2>

      <Row
        title="אימות האימייל"
        status={user.emailVerified ? 'מאומת ✓' : 'לא מאומת'}
        good={user.emailVerified}
        action={
          !user.emailVerified && (
            <button
              disabled={verifySent}
              onClick={async () => {
                await sendEmailVerification(user).catch(() => {})
                setVerifySent(true)
              }}
              className="rounded-xl bg-mist px-3 py-2 text-sm font-medium"
            >
              {verifySent ? 'נשלח — בדקו במייל' : 'שליחת מייל אימות'}
            </button>
          )
        }
      />
      {verifySent && (
        <button
          onClick={async () => {
            await user.reload().catch(() => {})
            refresh((n) => n + 1)
          }}
          className="text-sm font-medium text-indigo"
        >
          אימתתי — רענון
        </button>
      )}

      <Row
        title="אימות דו־שלבי"
        status={mfaOn ? 'פעיל ✓' : 'כבוי'}
        good={mfaOn}
        hint="מעבר לסיסמה, כל התחברות דורשת גם קוד מאפליקציית אימות בטלפון."
        action={
          <button onClick={() => setSheet(mfaOn ? 'mfa-off' : 'mfa-on')} className={`rounded-xl px-3 py-2 text-sm font-medium ${mfaOn ? 'bg-mist' : 'bg-lime'}`}>
            {mfaOn ? 'כיבוי' : 'הפעלה'}
          </button>
        }
      />

      <Row
        title="סיסמה"
        status=""
        good
        action={
          <button onClick={() => setSheet('password')} className="rounded-xl bg-mist px-3 py-2 text-sm font-medium">
            שינוי סיסמה
          </button>
        }
      />

      <div className="space-y-2 border-t border-line pt-3">
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">פעילות אחרונה בחשבון</h3>
          {!events && (
            <button onClick={loadEvents} className="text-sm font-medium text-indigo">
              הצגה
            </button>
          )}
        </div>
        {last && <p className="text-xs text-ink-soft">התחברות אחרונה עם סיסמה: {last}</p>}
        {eventsError && <p className="text-sm text-orange">לא הצלחתי לטעון את היומן (בדקו חיבור).</p>}
        {events && events.length === 0 && <p className="text-sm text-ink-soft">עוד אין פעילות רשומה.</p>}
        {events && events.length > 0 && (
          <div className="divide-y divide-line rounded-2xl bg-mist px-3">
            {events.map((ev, i) => (
              <div key={i} className="py-2 text-sm">
                <div className="flex justify-between gap-2">
                  <span className="font-medium">{EVENT_LABEL[ev.type] ?? ev.type}</span>
                  <span className="shrink-0 text-ink-soft">{new Date(ev.at).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' })}</span>
                </div>
                <p className="text-xs text-ink-soft">
                  {ev.device}
                  {ev.detail ? ` · ${ev.detail}` : ''}
                </p>
              </div>
            ))}
          </div>
        )}
        <p className="text-xs text-ink-soft">פעולה שלא זיהיתם? החליפו סיסמה מיד והפעילו אימות דו־שלבי.</p>
      </div>

      {sheet === 'mfa-on' && <MfaSetup user={user} onDone={() => (setSheet(null), refresh((n) => n + 1))} onClose={() => setSheet(null)} />}
      {sheet === 'mfa-off' && <MfaDisable user={user} onDone={() => (setSheet(null), refresh((n) => n + 1))} onClose={() => setSheet(null)} />}
      {sheet === 'password' && <PasswordChange user={user} mfaOn={mfaOn} onClose={() => setSheet(null)} />}
    </Card>
  )
}

function Row({ title, status, good, hint, action }: { title: string; status: string; good: boolean; hint?: string; action?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <div className="min-w-0 flex-1">
        <p className="font-medium">
          {title}
          {status && <span className={`mr-2 text-sm ${good ? 'text-mint' : 'text-orange'}`}>{status}</span>}
        </p>
        {hint && <p className="text-xs text-ink-soft">{hint}</p>}
      </div>
      {action}
    </div>
  )
}

function PasswordField({ value, onChange, label = 'הסיסמה הנוכחית' }: { value: string; onChange: (v: string) => void; label?: string }) {
  return (
    <Field label={label}>
      <input type="password" value={value} onChange={(e) => onChange(e.target.value)} autoComplete="current-password" dir="ltr" className={`${inputCls} text-right`} />
    </Field>
  )
}

function CodeField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <Field label="קוד מאפליקציית האימות">
      <input
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={7}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        dir="ltr"
        className={`${inputCls} text-center text-xl tracking-[0.3em]`}
      />
    </Field>
  )
}

function MfaSetup({ user, onDone, onClose }: { user: User; onDone: () => void; onClose: () => void }) {
  const [step, setStep] = useState<'password' | 'scan'>('password')
  const [password, setPassword] = useState('')
  const [secret, setSecret] = useState<TotpSecret | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const otpUrl = secret ? secret.generateQrCodeUrl(user.email ?? 'פנקס', 'Pinkas') : ''
  const qr = (() => {
    if (!otpUrl) return ''
    const q = qrcode(0, 'M')
    q.addData(otpUrl)
    q.make()
    return q.createDataURL(5, 2)
  })()

  async function start() {
    setBusy(true)
    setError('')
    try {
      if (!user.emailVerified) throw Object.assign(new Error(), { code: 'auth/unverified-email' })
      await reauth(user, password, '')
      setSecret(await TotpMultiFactorGenerator.generateSecret(await multiFactor(user).getSession()))
      setStep('scan')
    } catch (err) {
      setError(authMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function finish() {
    if (!secret) return
    setBusy(true)
    setError('')
    try {
      await multiFactor(user).enroll(TotpMultiFactorGenerator.assertionForEnrollment(secret, code.replace(/\s/g, '')), 'אפליקציית אימות')
      void logSecurityEvent('mfa_on')
      onDone()
    } catch (err) {
      setError(authMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet open onClose={busy ? () => {} : onClose} title="הפעלת אימות דו־שלבי">
      <div className="space-y-4">
        {step === 'password' ? (
          <>
            <p className="text-sm text-ink-soft">
              צריך אפליקציית אימות בטלפון — למשל Google Authenticator או Microsoft Authenticator (חינמיות). לפני שמתחילים, הזינו שוב את הסיסמה.
            </p>
            {!user.emailVerified && <p className="rounded-xl bg-peach p-3 text-sm text-orange">קודם אמתו את כתובת האימייל (בכרטיס "אבטחת החשבון").</p>}
            <PasswordField value={password} onChange={setPassword} />
            {error && <p className="rounded-xl bg-peach p-3 text-sm text-orange">{error}</p>}
            <Button onClick={start} disabled={busy || !password} className="w-full">
              {busy ? 'רגע…' : 'המשך'}
            </Button>
          </>
        ) : (
          <>
            <ol className="space-y-2 text-sm">
              <li>
                1. בטלפון: פתחו את אפליקציית האימות והוסיפו חשבון — <b>סריקת קוד QR</b>, או לחצו על הכפתור למטה אם אתם כבר בטלפון.
              </li>
              <li>2. הקלידו כאן את הקוד בן 6 הספרות שמופיע באפליקציה.</li>
            </ol>
            {qr && <img src={qr} alt="קוד QR להוספה לאפליקציית האימות" className="mx-auto h-48 w-48 rounded-xl bg-white p-2" />}
            <a href={otpUrl} className="block rounded-xl bg-mist py-2.5 text-center text-sm font-medium">
              פתיחה באפליקציית האימות (בטלפון)
            </a>
            <p className="text-center text-xs text-ink-soft">
              או הקלידו ידנית את המפתח:{' '}
              <span dir="ltr" className="select-all font-mono text-ink">
                {secret?.secretKey.match(/.{1,4}/g)?.join(' ')}
              </span>
            </p>
            <CodeField value={code} onChange={setCode} />
            {error && <p className="rounded-xl bg-peach p-3 text-sm text-orange">{error}</p>}
            <Button onClick={finish} disabled={busy || code.replace(/\s/g, '').length < 6} className="w-full">
              {busy ? 'רגע…' : 'הפעלה'}
            </Button>
          </>
        )}
      </div>
    </Sheet>
  )
}

function MfaDisable({ user, onDone, onClose }: { user: User; onDone: () => void; onClose: () => void }) {
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function disable() {
    setBusy(true)
    setError('')
    try {
      await reauth(user, password, code)
      for (const f of multiFactor(user).enrolledFactors) await multiFactor(user).unenroll(f)
      void logSecurityEvent('mfa_off')
      onDone()
    } catch (err) {
      setError(authMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet open onClose={busy ? () => {} : onClose} title="כיבוי אימות דו־שלבי">
      <div className="space-y-4">
        <p className="rounded-xl bg-peach p-3 text-sm text-orange">בלי אימות דו־שלבי, מי שישיג את הסיסמה יוכל להיכנס לחשבון.</p>
        <PasswordField value={password} onChange={setPassword} />
        <CodeField value={code} onChange={setCode} />
        {error && <p className="rounded-xl bg-peach p-3 text-sm text-orange">{error}</p>}
        <Button onClick={disable} disabled={busy || !password || code.replace(/\s/g, '').length < 6} className="w-full !bg-orange">
          {busy ? 'רגע…' : 'כיבוי'}
        </Button>
      </div>
    </Sheet>
  )
}

function PasswordChange({ user, mfaOn, onClose }: { user: User; mfaOn: boolean; onClose: () => void }) {
  const [current, setCurrent] = useState('')
  const [code, setCode] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState(false)
  const check = checkPassword(next, user.email ?? '')

  async function change() {
    setError('')
    if (!check.ok) return setError(`הסיסמה החדשה צריכה: ${check.problems.join(' · ')}`)
    if (next !== confirm) return setError('הסיסמאות החדשות לא זהות.')
    if (next === current) return setError('הסיסמה החדשה זהה לישנה.')
    setBusy(true)
    try {
      await reauth(user, current, code)
      await updatePassword(user, next)
      void logSecurityEvent('password_change')
      setDone(true)
    } catch (err) {
      setError(authMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Sheet open onClose={busy ? () => {} : onClose} title="שינוי סיסמה">
      {done ? (
        <div className="space-y-4">
          <p className="rounded-xl bg-lime p-3">הסיסמה הוחלפה. במכשירים אחרים תצטרכו להתחבר מחדש עם הסיסמה החדשה.</p>
          <Button onClick={onClose} className="w-full">
            סגירה
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <PasswordField value={current} onChange={setCurrent} />
          {mfaOn && <CodeField value={code} onChange={setCode} />}
          <PasswordField value={next} onChange={setNext} label="סיסמה חדשה" />
          {next && <p className={`text-xs ${check.ok ? 'text-mint' : 'text-ink-soft'}`}>{check.ok ? 'סיסמה תקינה ✓' : `חסר: ${check.problems.join(' · ')}`}</p>}
          <PasswordField value={confirm} onChange={setConfirm} label="אימות הסיסמה החדשה" />
          {error && <p className="rounded-xl bg-peach p-3 text-sm text-orange">{error}</p>}
          <Button onClick={change} disabled={busy || !current || !next} className="w-full">
            {busy ? 'רגע…' : 'החלפת סיסמה'}
          </Button>
        </div>
      )}
    </Sheet>
  )
}
