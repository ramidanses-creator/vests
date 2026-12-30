// Purchase orders, landed cost and stock. Kept free of UI so it can be tested.
//
// Landed cost of a unit = its price in ₪ (at the rate actually paid) + its share of customs,
// split by what each line cost. Shipping and other costs stay on the order as a whole for now.
import type { AppData, BusinessType, CatalogItem, Doc, Expense, OrderCostType, PurchaseOrder, PurchaseOrderLine } from '../types'
import { expenseNet, isApproved } from './docs'
import { round2 } from './format'

export const COST_TYPE_LABELS: Record<OrderCostType, string> = {
  goods: 'תשלום על הסחורה',
  shipping: 'משלוח',
  customs: 'מכס',
  other: 'אחר',
}

export type OrderStatus = 'ordered' | 'shipped' | 'partial' | 'received'

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  ordered: 'הוזמן',
  shipped: 'בדרך',
  partial: 'הגיע חלקית',
  received: 'הגיע',
}

export function orderStatus(o: PurchaseOrder): OrderStatus {
  const ordered = o.lines.reduce((s, l) => s + l.quantity, 0)
  const received = o.lines.reduce((s, l) => s + Math.min(l.received, l.quantity), 0)
  if (ordered > 0 && received >= ordered) return 'received'
  if (received > 0) return 'partial'
  return o.shipped ? 'shipped' : 'ordered'
}

/**
 * What an expense adds to the cost of goods: for a VAT-registered business the VAT is
 * claimed back, so only the amount before VAT is a cost.
 */
const costOf = (e: Expense, bt: BusinessType) => (bt === 'exempt' ? e.amount : expenseNet(e))

export function orderExpenses(expenses: Expense[], orderId: string): Expense[] {
  return expenses.filter((e) => e.orderId === orderId && e.status !== 'skipped')
}

export interface LineCost {
  line: PurchaseOrderLine
  /** Unit price converted to ₪. */
  unitIls: number
  /** This line's share of customs, per unit. */
  customsPerUnit: number
  /** Unit price + customs share, in ₪ (no shipping yet). */
  landedUnit: number
}

export interface OrderCosts {
  /** Goods value in the order's currency. */
  goodsForeign: number
  /** The ₪ rate used: from the linked goods payment if there is one, else the order's estimate. */
  rate: number
  rateFromPayment: boolean
  goodsIls: number
  paid: Record<OrderCostType, number>
  lines: LineCost[]
  /** Everything linked to the order, in ₪. */
  total: number
}

export function orderCosts(o: PurchaseOrder, expenses: Expense[], bt: BusinessType): OrderCosts {
  const linked = orderExpenses(expenses, o.id)
  const paid: Record<OrderCostType, number> = { goods: 0, shipping: 0, customs: 0, other: 0 }
  for (const e of linked) paid[e.orderCostType ?? 'other'] = round2(paid[e.orderCostType ?? 'other'] + costOf(e, bt))

  const goodsForeign = round2(o.lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0))
  const fromPayment = o.currency !== 'ILS' && paid.goods > 0 && goodsForeign > 0
  const rate = o.currency === 'ILS' ? 1 : fromPayment ? paid.goods / goodsForeign : o.rate || 0
  // An order in ₪ with a linked goods payment: the payment is the goods cost.
  const goodsIls = round2(paid.goods > 0 ? paid.goods : goodsForeign * rate)

  const lines = o.lines.map((line): LineCost => {
    const lineValue = line.quantity * line.unitPrice
    const share = goodsForeign > 0 ? lineValue / goodsForeign : 0
    const unitIls = goodsForeign > 0 ? (goodsIls * share) / (line.quantity || 1) : 0
    const customsPerUnit = line.quantity > 0 ? (paid.customs * share) / line.quantity : 0
    return { line, unitIls: round2(unitIls), customsPerUnit: round2(customsPerUnit), landedUnit: round2(unitIls + customsPerUnit) }
  })

  const total = round2(goodsIls + paid.shipping + paid.customs + paid.other)
  return { goodsForeign, rate: round2(rate * 10000) / 10000, rateFromPayment: fromPayment, goodsIls, paid, lines, total }
}

/** Documents whose lines take goods out of stock (and credits that put them back), without double counting. */
function salesDocs(docs: Doc[], bt: BusinessType): Doc[] {
  return docs.filter((d) => {
    if (d.status !== 'issued') return false
    // A VAT-registered business sells on tax invoices; an exempt one lists goods on deal invoices.
    if (bt === 'exempt') return d.type === 'deal_invoice'
    return d.type === 'tax_invoice' || d.type === 'tax_invoice_receipt' || d.type === 'credit_invoice'
  })
}

const sign = (d: Doc) => (d.type === 'credit_invoice' || d.isRefund ? -1 : 1)

/** Lines picked from the catalog count by id; older lines by the exact item name. */
function lineMatches(item: CatalogItem, line: { itemId?: string; description: string }) {
  return line.itemId ? line.itemId === item.id : line.description.trim() === item.name.trim()
}

export interface StockInfo {
  onHand: number
  inTransit: number
  sold: number
  received: number
  /** Weighted average landed cost per unit, ₪ (opening stock + everything received). */
  avgCost: number
  low: boolean
}

export function stockOf(item: CatalogItem, data: Pick<AppData, 'orders' | 'docs' | 'expenses' | 'business'>): StockInfo {
  const bt = data.business.type
  let received = 0
  let inTransit = 0
  let costSum = (item.openingQty ?? 0) * (item.openingCost ?? 0)
  let costQty = item.openingQty ?? 0
  for (const o of data.orders) {
    const lines = o.lines.filter((l) => l.itemId === item.id)
    if (!lines.length) continue
    const costs = orderCosts(o, data.expenses.filter(isApprovedOrPending), bt)
    for (const l of lines) {
      const got = Math.min(l.received, l.quantity)
      received += got
      inTransit += Math.max(0, l.quantity - got)
      const c = costs.lines.find((x) => x.line.id === l.id)
      if (c && got > 0) {
        costSum += c.landedUnit * got
        costQty += got
      }
    }
  }
  let sold = 0
  for (const d of salesDocs(data.docs, bt)) for (const line of d.items) if (lineMatches(item, line)) sold += sign(d) * (Number(line.quantity) || 0)
  const onHand = round2((item.openingQty ?? 0) + received + (item.stockAdjustment ?? 0) - sold)
  return {
    onHand,
    inTransit: round2(inTransit),
    sold: round2(sold),
    received: round2(received),
    avgCost: costQty > 0 ? round2(costSum / costQty) : 0,
    low: item.lowStock !== undefined && item.lowStock !== null && onHand <= item.lowStock,
  }
}

// An order's cost counts as soon as the receipt is uploaded, even before it's approved.
const isApprovedOrPending = (e: Expense) => isApproved(e) || e.status === 'pending'

export function nextOrderNumber(orders: PurchaseOrder[]): number {
  return orders.reduce((m, o) => Math.max(m, o.number || 0), 0) + 1
}

export interface ProductProfit {
  item: CatalogItem
  qty: number
  revenue: number
  cost: number
  profit: number
  margin: number
}

/** Profit per product: what it sold for (before VAT) against its average landed cost. Display only. */
export function productProfits(data: Pick<AppData, 'orders' | 'docs' | 'expenses' | 'business' | 'items'>, from: string, to: string): ProductProfit[] {
  const bt = data.business.type
  const out: ProductProfit[] = []
  for (const item of data.items) {
    const avg = stockOf(item, data).avgCost
    let qty = 0
    let revenue = 0
    for (const d of salesDocs(data.docs, bt)) {
      if (d.date < from || d.date > to) continue
      const rate = bt === 'exempt' ? 0 : d.vatRate / 100
      for (const line of d.items) {
        if (!lineMatches(item, line)) continue
        const gross = line.quantity * line.unitPrice * (1 - (d.discountPercent || 0) / 100)
        const net = d.pricesIncludeVat && rate ? gross / (1 + rate) : gross
        qty += sign(d) * line.quantity
        revenue += sign(d) * net
      }
    }
    if (!qty) continue
    const cost = avg * qty
    out.push({ item, qty: round2(qty), revenue: round2(revenue), cost: round2(cost), profit: round2(revenue - cost), margin: revenue ? round2(((revenue - cost) / revenue) * 100) : 0 })
  }
  return out.sort((a, b) => b.profit - a.profit)
}
