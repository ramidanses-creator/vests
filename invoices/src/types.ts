export type BusinessType = 'licensed' | 'exempt' | 'company'

export type DocType =
  | 'tax_invoice'
  | 'tax_invoice_receipt'
  | 'credit_invoice'
  | 'receipt'
  | 'deal_invoice'
  | 'quote'

export type PaymentMethod =
  | 'cash'
  | 'credit'
  | 'bit'
  | 'paybox'
  | 'apple_pay'
  | 'google_pay'
  | 'transfer'
  | 'check'
  | 'other'

export interface Business {
  name: string
  ownerName: string
  type: BusinessType
  taxId: string
  address: string
  phone: string
  email: string
  logo?: string
  vatRate: number
  /** Net amount (before VAT) from which a Tax Authority allocation number is required. */
  allocationThreshold: number
  accountantEmail: string
  footerNote: string
  startNumbers: Partial<Record<DocType, number>>
  /** How often VAT and income-tax advances are reported. */
  vatPeriod: 'monthly' | 'bimonthly'
  /** Income-tax advance rate (% of turnover) set by the Tax Authority. */
  incomeTaxAdvanceRate: number
}

export interface CustomerDetails {
  name: string
  taxId: string
  phone: string
  email: string
  address: string
}

export interface Customer extends CustomerDetails {
  id: string
  createdAt: string
}

export interface LineItem {
  id: string
  description: string
  quantity: number
  unitPrice: number
  /** Small product photo (JPEG data URL), shown on the document and in its PDF. */
  image?: string
  /** The catalog item this line was picked from — lets a sale take it out of stock. */
  itemId?: string
}

export interface Payment {
  id: string
  method: PaymentMethod
  amount: number
  date: string
  reference: string
  installments: number
}

export type DocStatus = 'draft' | 'issued'

export interface Doc {
  id: string
  type: DocType
  status: DocStatus
  number?: number
  issuedAt?: string
  date: string
  dueDate?: string
  customerId?: string
  customer: CustomerDetails
  items: LineItem[]
  pricesIncludeVat: boolean
  vatRate: number
  discountPercent: number
  payments: Payment[]
  description: string
  notes: string
  allocationNumber: string
  relatedDocId?: string
  /** Advance the customer is asked to pay up front (incl. VAT), on quotes / deal invoices / tax invoices. */
  depositAmount?: number
  /** This document records a deposit paid against `relatedDocId`. */
  isDeposit?: boolean
  /** A receipt recording money returned to the customer for `relatedDocId` (amounts count as negative). */
  isRefund?: boolean
  /** A deal invoice / quote the business cancelled (not a tax document, so it can be voided). */
  cancelled?: boolean
  cancelledAt?: string
  /** For documents that await payment (tax invoice / deal invoice): marked paid. */
  closed: boolean
  createdAt: string
}

/** `skipped`: a fixed monthly expense the user removed for that month (kept so it isn't recreated). */
export type ExpenseStatus = 'pending' | 'approved' | 'skipped'

export interface Expense {
  id: string
  /** Uploaded expenses wait for approval; only approved ones count in reports. Missing = approved (older data). */
  status?: ExpenseStatus
  /** Created automatically from a recurring expense type for this month (YYYY-MM). */
  recurringTypeId?: string
  recurringMonth?: string
  date: string
  supplier: string
  description: string
  category: string
  amount: number
  vat: number
  fileId?: string
  fileType?: string
  /** Paid for a purchase order: what part of its cost (the goods, shipping, customs…). */
  orderId?: string
  orderCostType?: OrderCostType
  createdAt: string
}

/** A product or service kept for quick reuse on documents. */
export interface CatalogItem {
  id: string
  name: string
  price: number
  image?: string
  /** Stock on hand before the app tracked orders, and what each unit cost (₪). */
  openingQty?: number
  openingCost?: number
  /** Manual stock correction (+/−), e.g. after a count or a damaged unit. */
  stockAdjustment?: number
  /** Warn when stock falls to this many units or fewer. */
  lowStock?: number
  createdAt: string
}

export type OrderCurrency = 'ILS' | 'USD'
export type OrderCostType = 'goods' | 'shipping' | 'customs' | 'other'

export interface PurchaseOrderLine {
  id: string
  itemId: string
  quantity: number
  /** Price per unit in the order's currency. */
  unitPrice: number
  received: number
}

/** Goods ordered from a supplier: what was ordered, what arrived, and what it all cost. */
export interface PurchaseOrder {
  id: string
  number: number
  supplier: string
  date: string
  currency: OrderCurrency
  /** ₪ per unit of currency until the goods payment is linked (then the real rate is used). */
  rate: number
  /** Set once the supplier shipped. Partly / fully arrived is worked out from the lines. */
  shipped: boolean
  lines: PurchaseOrderLine[]
  notes: string
  createdAt: string
}

export interface Supplier {
  id: string
  name: string
  taxId: string
  phone: string
  email: string
  createdAt: string
}

/** A user-defined expense category, optionally a fixed monthly expense created automatically. */
export interface ExpenseType {
  id: string
  name: string
  recurring: boolean
  monthlyAmount: number
  dayOfMonth: number
  supplier: string
  createdAt: string
}

export interface AppData {
  business: Business
  customers: Customer[]
  docs: Doc[]
  expenses: Expense[]
  items: CatalogItem[]
  suppliers: Supplier[]
  expenseTypes: ExpenseType[]
  orders: PurchaseOrder[]
}

export type ListKey = 'customers' | 'expenses' | 'items' | 'suppliers' | 'expenseTypes' | 'orders'
