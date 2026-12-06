import { describe, expect, it } from 'vitest'
import { sanitizeBackup } from './validate'

const doc = { id: 'd1', type: 'receipt', status: 'issued', items: [], payments: [], customer: { name: 'x' } }

describe('backup import', () => {
  it('rejects something that is not a backup', () => {
    expect(() => sanitizeBackup({ hello: 1 })).toThrow()
    expect(() => sanitizeBackup('text')).toThrow()
  })
  it('drops unknown document types, script-like images and prototype keys', () => {
    const out = sanitizeBackup({
      business: { name: 'עסק', type: 'hacker', logo: 'javascript:alert(1)' },
      docs: [doc, { ...doc, id: 'd2', type: 'evil' }],
      items: [{ id: 'i', name: 'וסט', image: 'data:image/png;base64,AAAA' }, { id: 'j', name: 'x', image: 'data:text/html;base64,PHNjcmlwdD4=' }],
      ['__proto__']: { polluted: true },
    })
    expect(out.docs!.map((d) => d.id)).toEqual(['d1'])
    expect(out.business!.type).toBe('licensed')
    expect(out.business!.logo).toBeUndefined()
    expect(out.items!.map((i) => i.image)).toEqual(['data:image/png;base64,AAAA', undefined])
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })
  it('cuts very long text', () => {
    const out = sanitizeBackup({ business: { name: 'x'.repeat(10000) }, docs: [] })
    expect(out.business!.name.length).toBe(2000)
  })
})
