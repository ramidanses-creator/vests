import { describe, expect, it, vi } from 'vitest'

vi.mock('./firebase', () => ({ db: {}, auth: {} }))

const { applyEntity, mergeInitial, stableStringify, toEntities } = await import('./cloud')
import type { AppData } from './types'

const base: AppData = {
  business: { name: 'עסק', ownerName: '', type: 'licensed', taxId: '1', address: '', phone: '', email: '', vatRate: 18, allocationThreshold: 5000, accountantEmail: '', footerNote: '', startNumbers: {}, vatPeriod: 'bimonthly', incomeTaxAdvanceRate: 0 },
  customers: [{ id: 'a', name: 'א', taxId: '', phone: '', email: '', address: '', createdAt: '' }],
  docs: [],
  expenses: [],
  items: [],
  suppliers: [],
  expenseTypes: [],
  orders: [],
}

describe('stableStringify', () => {
  it('ignores key order and undefined fields', () => {
    expect(stableStringify({ b: 1, a: { d: undefined, c: [1, 2] } })).toBe(stableStringify({ a: { c: [1, 2] }, b: 1 }))
  })
})

describe('sync helpers', () => {
  it('keys every entity by kind', () => {
    expect([...toEntities(base).keys()]).toEqual(['business', 'c_a'])
  })

  it('keeps local-only items and lets the cloud win on shared ones', () => {
    const remote = new Map([
      ['c_a', { kind: 'customer' as const, data: { ...base.customers[0], name: 'מהענן' } }],
      ['c_b', { kind: 'customer' as const, data: { ...base.customers[0], id: 'b', name: 'ב' } }],
    ])
    const local = { ...base, customers: [...base.customers, { ...base.customers[0], id: 'z', name: 'מקומי' }] }
    const merged = mergeInitial(local, remote)
    expect(merged.customers.map((c) => c.name).sort()).toEqual(['ב', 'מהענן', 'מקומי'].sort())
  })

  it('round-trips the newer lists (items, suppliers, expense types)', () => {
    const withItem = applyEntity(base, 'i_x', { kind: 'item', data: { id: 'x', name: 'וסט', price: 89, createdAt: '' } })
    expect(withItem.items.map((i) => i.name)).toEqual(['וסט'])
    expect([...toEntities(withItem).keys()]).toContain('i_x')
    expect(applyEntity(withItem, 'i_x', null).items).toEqual([])
  })

  it('keeps a change made on the device while the cloud was still loading', () => {
    const remote = new Map([['c_a', { kind: 'customer' as const, data: { ...base.customers[0], name: 'ישן מהענן' } }]])
    const local = { ...base, customers: [{ ...base.customers[0], name: 'עודכן עכשיו' }] }
    expect(mergeInitial(local, remote, new Set(['c_a'])).customers[0].name).toBe('עודכן עכשיו')
    expect(mergeInitial(local, remote).customers[0].name).toBe('ישן מהענן')
  })

  it('removes an entity deleted on another device', () => {
    expect(applyEntity(base, 'c_a', null).customers).toEqual([])
  })

  it('does not replace a filled business with an empty one', () => {
    const remote = new Map([['business', { kind: 'business' as const, data: { ...base.business, name: '' } }]])
    expect(mergeInitial(base, remote).business.name).toBe('עסק')
  })
})
