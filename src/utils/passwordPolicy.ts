// Password rules for new passwords. Firebase hashes and stores passwords itself (scrypt,
// per-user salt) — the app never sees or stores them — but by default it accepts any
// password of 6+ characters, so new passwords are checked here too.

const COMMON = new Set([
  '123456', '1234567', '12345678', '123456789', '1234567890', 'password', 'password1', 'qwerty', 'qwerty123',
  'abc123', '111111', '123123', 'iloveyou', 'admin', 'welcome', 'letmein', '000000', 'aa123456', 'asdfgh',
  'password123', 'qwertyuiop', '1q2w3e4r', '1qaz2wsx', 'zaq12wsx',
])

export const PASSWORD_MIN_LENGTH = 10

export interface PasswordCheck {
  ok: boolean
  /** Hebrew messages for the rules that aren't met. */
  problems: string[]
  /** 0–4, for a strength meter. */
  score: number
}

export function checkPassword(password: string, email = ''): PasswordCheck {
  const problems: string[] = []
  const p = password
  if (p.length < PASSWORD_MIN_LENGTH) problems.push(`לפחות ${PASSWORD_MIN_LENGTH} תווים`)
  if (!/[a-zA-Z֐-׿]/.test(p)) problems.push('לפחות אות אחת')
  if (!/\d/.test(p)) problems.push('לפחות ספרה אחת')
  const lower = p.toLowerCase()
  const local = email.split('@')[0]?.toLowerCase() ?? ''
  if (COMMON.has(lower) || COMMON.has(lower.replace(/\d+$/, ''))) problems.push('סיסמה נפוצה מדי — בחרו משהו אחר')
  else if (local.length >= 4 && lower.includes(local)) problems.push('בלי השם מכתובת האימייל')
  if (/^(.)\1+$/.test(p)) problems.push('לא אותו תו שחוזר על עצמו')

  let score = 0
  if (p.length >= PASSWORD_MIN_LENGTH) score++
  if (p.length >= 14) score++
  if (/[a-z֐-׿]/.test(p) && /[A-Z]/.test(p)) score++
  if (/[^a-zA-Z0-9֐-׿]/.test(p)) score++
  if (problems.length) score = Math.min(score, 1)
  return { ok: problems.length === 0, problems, score }
}
