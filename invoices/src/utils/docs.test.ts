import { describe, expect, it } from 'vitest'
import type { Doc } from '../types'
import { computeTotals, creditableLeft, docLabel, openAmount, withoutVatIfExempt, depositDeductionLines, dueRecurringExpenses, expenseCategories, depositStatus, incomeOf, isOpen, needsAllocation, nextDocNumber } from './docs'

function makeDoc(over: Partial<Doc> = {}): Doc {
  return {
    id: 'd',
    type: 'tax_invoice',
    status: 'issued',
    number: 1,
    date: '2026-11-01',
    customer: { name: 'לקוח', taxId: '', phone: '', email: '', address: '' },
    items: [{ id: 'i', description: 'x', quantity: 2, unitPrice: 50 }],
    pricesIncludeVat: false,
    vatRate: 18,
    discountPercent: 0,
    payments: [],
    description: '',
    notes: '',
    allocationNumber: '',
    closed: false,
    createdAt: '',
    ...over,
  }
}

describe('computeTotals', () => {
  it('adds VAT on top when prices exclude VAT', () => {
    expect(computeTotals(makeDoc())).toMatchObject({ net: 100, vat: 18, total: 118 })
  })

  it('extracts VAT when prices include it', () => {
    const t = computeTotals(makeDoc({ pricesIncludeVat: true, items: [{ id: 'i', description: '', quantity: 1, unitPrice: 118 }] }))
    expect(t).toMatchObject({ net: 100, vat: 18, total: 118 })
  })

  it('applies a percentage discount before VAT', () => {
    expect(computeTotals(makeDoc({ discountPercent: 10 }))).toMatchObject({ discount: 10, net: 90, vat: 16.2, total: 106.2 })
  })

  it('uses the payments as the total for a receipt', () => {
    const t = computeTotals(
      makeDoc({
        type: 'receipt',
        payments: [
          { id: 'p', method: 'cash', amount: 70, date: '', reference: '', installments: 1 },
          { id: 'q', method: 'bit', amount: 30.5, date: '', reference: '', installments: 1 },
        ],
      }),
    )
    expect(t).toMatchObject({ total: 100.5, vat: 0, paid: 100.5 })
  })
})

describe('nextDocNumber', () => {
  it('starts at the configured start number', () => {
    expect(nextDocNumber([], 'receipt', { receipt: 1000 })).toBe(1000)
  })

  it('numbers each document type separately and ignores drafts', () => {
    const docs = [
      makeDoc({ type: 'receipt', number: 1000 }),
      makeDoc({ type: 'receipt', number: 1001 }),
      makeDoc({ type: 'tax_invoice', number: 7 }),
      makeDoc({ type: 'receipt', status: 'draft', number: undefined }),
    ]
    expect(nextDocNumber(docs, 'receipt', { receipt: 1000 })).toBe(1002)
    expect(nextDocNumber(docs, 'tax_invoice', {})).toBe(8)
  })
})

describe('needsAllocation', () => {
  const big = makeDoc({ items: [{ id: 'i', description: '', quantity: 1, unitPrice: 6000 }] })
  it('requires an allocation number for a business customer above the threshold', () => {
    expect(needsAllocation({ ...big, customer: { ...big.customer, taxId: '515555555' } }, 'licensed', 5000)).toBe(true)
  })
  it('does not require one for a private customer, an exempt business or a small amount', () => {
    expect(needsAllocation(big, 'licensed', 5000)).toBe(false)
    expect(needsAllocation({ ...big, customer: { ...big.customer, taxId: '1' } }, 'exempt', 5000)).toBe(false)
    expect(needsAllocation({ ...makeDoc(), customer: { ...big.customer, taxId: '1' } }, 'licensed', 5000)).toBe(false)
  })
})

describe('income and open balances', () => {
  it('counts credit invoices as negative income', () => {
    expect(incomeOf(makeDoc({ type: 'credit_invoice' }), 'licensed')).toBe(-100)
  })
  it('counts only receipts for an exempt business', () => {
    expect(incomeOf(makeDoc(), 'exempt')).toBe(0)
  })
  it('keeps a tax invoice open until it is closed', () => {
    expect(isOpen(makeDoc())).toBe(true)
    expect(isOpen(makeDoc({ closed: true }))).toBe(false)
    expect(isOpen(makeDoc({ type: 'quote' }))).toBe(false)
  })
})

describe('deposits', () => {
  const quote = makeDoc({ id: 'q', type: 'quote', depositAmount: 6000, items: [{ id: 'i', description: 'x', quantity: 1, unitPrice: 20000 }], pricesIncludeVat: true })
  const paid = makeDoc({
    id: 'r',
    type: 'tax_invoice_receipt',
    isDeposit: true,
    relatedDocId: 'q',
    number: 5,
    pricesIncludeVat: true,
    items: [{ id: 'i', description: 'מקדמה', quantity: 1, unitPrice: 4000 }],
  })

  it('tracks how much of the deposit was paid', () => {
    expect(depositStatus([quote, paid], quote)).toEqual({ required: 6000, paid: 4000, remaining: 2000 })
  })

  it('subtracts paid deposits on the final bill, matching its VAT mode', () => {
    const withVat = depositDeductionLines([quote, paid], quote, { pricesIncludeVat: true, vatRate: 18 }, () => 'n')
    expect(withVat).toHaveLength(1)
    expect(withVat[0].unitPrice).toBe(-4000)
    expect(withVat[0].description).toContain('חשבונית מס/קבלה 5')
    const beforeVat = depositDeductionLines([quote, paid], quote, { pricesIncludeVat: false, vatRate: 18 }, () => 'n')
    expect(beforeVat[0].unitPrice).toBe(-3389.83)
  })

  it('ignores ordinary payments and drafts', () => {
    const draft = { ...paid, id: 'd', status: 'draft' as const }
    const normal = { ...paid, id: 'p', isDeposit: false }
    expect(depositStatus([quote, draft, normal], quote).paid).toBe(0)
  })
})

describe('expense types', () => {
  const rent = { id: 't1', name: 'שכירות', recurring: true, monthlyAmount: 3000, dayOfMonth: 10, supplier: 'בעל הבית', createdAt: '' }
  it('creates a fixed monthly expense once its day has come', () => {
    expect(dueRecurringExpenses([rent], [], '2026-11-09')).toEqual([])
    const due = dueRecurringExpenses([rent], [], '2026-11-10')
    expect(due).toHaveLength(1)
    expect(due[0]).toMatchObject({ id: 'rec_t1_2026-11', date: '2026-11-10', amount: 3000, status: 'pending', category: 'שכירות' })
  })
  it('does not create it twice in the same month', () => {
    const [first] = dueRecurringExpenses([rent], [], '2026-11-12')
    expect(dueRecurringExpenses([rent], [first], '2026-11-20')).toEqual([])
    expect(dueRecurringExpenses([rent], [first], '2026-12-10')).toHaveLength(1)
  })
  it('does not bring back a month the user skipped', () => {
    const [first] = dueRecurringExpenses([rent], [], '2026-11-12')
    expect(dueRecurringExpenses([rent], [{ ...first, status: 'skipped' }], '2026-11-20')).toEqual([])
  })
  it('lists custom categories with the built-in ones', () => {
    const cats = expenseCategories({ expenseTypes: [rent] })
    expect(cats).toContain('שכירות')
    expect(cats.at(-1)).toBe('אחר')
  })
})

describe('exempt business', () => {
  it('drops VAT from a document made while the business was VAT-registered', () => {
    const draft = makeDoc({ type: 'quote', status: 'draft', pricesIncludeVat: false, items: [{ id: 'i', description: 'x', quantity: 1, unitPrice: 100 }] })
    expect(computeTotals(draft).total).toBe(118)
    const fixed = withoutVatIfExempt(draft, 'exempt')
    expect(computeTotals(fixed)).toMatchObject({ total: 100, vat: 0 })
  })
  it('leaves VAT alone for a VAT-registered business', () => {
    const d = makeDoc({ pricesIncludeVat: false })
    expect(withoutVatIfExempt(d, 'licensed')).toBe(d)
  })
})

describe('credits and refunds', () => {
  const pay = (amount: number) => [{ id: 'p', method: 'cash' as const, amount, date: '', reference: '', installments: 1 }]
  const receipt = makeDoc({ id: 'r1', type: 'receipt', number: 1, vatRate: 0, payments: pay(1000) })
  const refund = makeDoc({ id: 'r2', type: 'receipt', number: 2, vatRate: 0, isRefund: true, relatedDocId: 'r1', payments: pay(300) })

  it('counts a refund receipt as money going out', () => {
    expect(computeTotals(refund)).toMatchObject({ total: -300, paid: -300 })
    expect(incomeOf(refund, 'exempt')).toBe(-300)
  })
  it('tracks how much of a receipt is left to refund', () => {
    expect(creditableLeft([receipt, refund], receipt)).toBe(700)
  })
  it('a refunded deposit no longer counts as paid, nor is it deducted on the final bill', () => {
    const quote = makeDoc({ id: 'q', type: 'quote', depositAmount: 1000 })
    const deposit = { ...receipt, isDeposit: true, relatedDocId: 'q' }
    expect(depositStatus([quote, deposit, refund], quote)).toMatchObject({ paid: 700, remaining: 300 })
    expect(depositDeductionLines([quote, deposit, refund], quote, { pricesIncludeVat: true, vatRate: 0 }, () => 'n')[0].unitPrice).toBe(-700)
    const fullRefund = { ...refund, payments: pay(1000) }
    expect(depositDeductionLines([quote, deposit, fullRefund], quote, { pricesIncludeVat: true, vatRate: 0 }, () => 'n')).toEqual([])
  })
  it('a cancelled deal invoice is no longer open', () => {
    expect(isOpen(makeDoc({ type: 'deal_invoice' }))).toBe(true)
    expect(isOpen(makeDoc({ type: 'deal_invoice', cancelled: true }))).toBe(false)
  })
})

describe('crediting a deal invoice', () => {
  const deal = makeDoc({ id: 'd1', type: 'deal_invoice', vatRate: 0, items: [{ id: 'i', description: 'x', quantity: 1, unitPrice: 5000 }] })
  const credit = (amount: number) =>
    makeDoc({ id: 'c' + amount, type: 'deal_invoice', number: 2, vatRate: 0, isRefund: true, relatedDocId: 'd1', items: [{ id: 'i', description: 'זיכוי', quantity: 1, unitPrice: amount }] })

  it('is its own document that counts against the original', () => {
    expect(docLabel(credit(1000))).toBe('חשבון עסקה — זיכוי')
    expect(computeTotals(credit(1000)).total).toBe(-1000)
  })
  it('lowers what is still owed, and a full credit leaves nothing', () => {
    expect(openAmount([deal, credit(1000)], deal)).toBe(4000)
    expect(creditableLeft([deal, credit(1000)], deal)).toBe(4000)
    expect(openAmount([deal, credit(5000)], deal)).toBe(0)
  })
  it('the credit itself is never an open charge', () => {
    expect(isOpen(credit(1000))).toBe(false)
  })
})
