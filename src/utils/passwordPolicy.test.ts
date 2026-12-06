import { describe, expect, it } from 'vitest'
import { checkPassword } from './passwordPolicy'

describe('password policy', () => {
  it('rejects short, digit-only, letter-only and common passwords', () => {
    expect(checkPassword('123456').ok).toBe(false)
    expect(checkPassword('abcdefghijk').ok).toBe(false)
    expect(checkPassword('12345678901').ok).toBe(false)
    expect(checkPassword('password123').ok).toBe(false)
    expect(checkPassword('Qwerty123').ok).toBe(false)
  })
  it('rejects a password built from the email name', () => {
    expect(checkPassword('dana.levi2026', 'dana.levi@example.com').ok).toBe(false)
  })
  it('accepts a reasonable password, in Hebrew or English', () => {
    expect(checkPassword('Vests-shop-2026').ok).toBe(true)
    expect(checkPassword('חנות וסטים 4821').ok).toBe(true)
  })
})
