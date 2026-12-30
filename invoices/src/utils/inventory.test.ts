import { describe, expect, it } from 'vitest'
import type { AppData, Doc, Expense, PurchaseOrder } from '../types'
import { orderCosts, orderStatus, productProfits, stockOf } from './inventory'

const business = { type: 'exempt' } as AppData['business']
const exp = (id: string, amount: number, orderCostType: Expense['orderCostType']): Expense => ({ id, date: '2026-12-01', supplier: '', description: '', category: '', amount, vat: 0, createdAt: '', orderId: 'o1', orderCostType })

const order: PurchaseOrder = {
  id: 'o1', number: 1, supplier: 'Factory', date: '2026-12-01', currency: 'USD', rate: 3.7, shipped: true, notes: '', createdAt: '',
  lines: [
    { id: 'l1', itemId: 'vest', quantity: 100, unitPrice: 10, received: 100 }, // $1,000
    { id: 'l2', itemId: 'cap', quantity: 50, unitPrice: 20, received: 20 }, // $1,000
  ],
}

describe('order costs', () => {
  it('uses the estimated rate until the bank payment is linked', () => {
    const c = orderCosts(order, [], 'exempt')
    expect(c.rateFromPayment).toBe(false)
    expect(c.goodsIls).toBe(7400)
    expect(c.lines[0].unitIls).toBe(37)
  })
  it('uses the ₪ actually paid, and splits customs by what each line cost (not shipping)', () => {
    const c = orderCosts(order, [exp('g', 7600, 'goods'), exp('c', 1000, 'customs'), exp('s', 500, 'shipping')], 'exempt')
    expect(c.rate).toBe(3.8)
    expect(c.rateFromPayment).toBe(true)
    // each line is half the value -> half the customs (500)
    expect(c.lines[0]).toMatchObject({ unitIls: 38, customsPerUnit: 5, landedUnit: 43 })
    expect(c.lines[1]).toMatchObject({ unitIls: 76, customsPerUnit: 10, landedUnit: 86 })
    expect(c.paid.shipping).toBe(500)
    expect(c.total).toBe(9100)
  })
  it('VAT-registered: the reclaimable VAT is not a cost', () => {
    const withVat = { ...exp('c', 1180, 'customs'), vat: 180 }
    expect(orderCosts(order, [withVat], 'licensed').paid.customs).toBe(1000)
  })
  it('knows what arrived', () => {
    expect(orderStatus(order)).toBe('partial')
    expect(orderStatus({ ...order, lines: order.lines.map((l) => ({ ...l, received: l.quantity })) })).toBe('received')
    expect(orderStatus({ ...order, shipped: false, lines: order.lines.map((l) => ({ ...l, received: 0 })) })).toBe('ordered')
  })
})

describe('stock', () => {
  const sale = (qty: number, extra: Partial<Doc> = {}): Doc => ({
    id: 's' + qty, type: 'deal_invoice', status: 'issued', number: 1, date: '2026-12-10', customer: { name: '', taxId: '', phone: '', email: '', address: '' },
    items: [{ id: 'x', description: 'וסט', quantity: qty, unitPrice: 80, itemId: 'vest' }], pricesIncludeVat: true, vatRate: 0, discountPercent: 0,
    payments: [], description: '', notes: '', allocationNumber: '', closed: false, createdAt: '', ...extra,
  })
  const data = (docs: Doc[]) => ({
    business,
    orders: [order],
    docs,
    expenses: [exp('g', 7600, 'goods'), exp('c', 1000, 'customs')],
    items: [{ id: 'vest', name: 'וסט', price: 80, openingQty: 10, openingCost: 30, createdAt: '' }],
  })

  it('opening stock + received - sold, with average landed cost', () => {
    const s = stockOf(data([sale(30)]).items[0], data([sale(30)]))
    expect(s).toMatchObject({ received: 100, sold: 30, onHand: 80, inTransit: 0 })
    expect(s.avgCost).toBe(41.82) // (10×30 + 100×43) / 110
  })
  it('a credit puts goods back; drafts and quotes do not count', () => {
    const d = data([sale(30), sale(5, { id: 'cr', isRefund: true }), sale(99, { id: 'dr', status: 'draft' }), sale(99, { id: 'q', type: 'quote' })])
    expect(stockOf(d.items[0], d).onHand).toBe(85)
  })
  it('profit per product', () => {
    const d = data([sale(30)])
    const [p] = productProfits(d, '2026-12-01', '2026-12-31')
    expect(p).toMatchObject({ qty: 30, revenue: 2400, cost: 1254.6, profit: 1145.4 })
  })
})
