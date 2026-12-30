// Checks and cleans data coming from outside the app (a backup file someone picked), so a
// crafted file can't smuggle in odd types, script-like image addresses or huge values.
import type { AppData, DocType } from '../types'
import { DOC_TYPE_ORDER } from './docs'

export const MAX_BACKUP_BYTES = 25 * 1024 * 1024
const MAX_TEXT = 2000
const MAX_IMAGE = 800 * 1024
const MAX_LIST = 50_000
const IMAGE_KEYS = new Set(['image', 'logo'])
const SAFE_IMAGE = /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/

function clean(value: unknown, key = '', depth = 0): unknown {
  if (depth > 8) return undefined
  if (typeof value === 'string') {
    if (IMAGE_KEYS.has(key)) return value.length <= MAX_IMAGE && SAFE_IMAGE.test(value) ? value : undefined
    return value.slice(0, MAX_TEXT)
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  if (typeof value === 'boolean' || value === null) return value
  if (Array.isArray(value)) return value.slice(0, MAX_LIST).map((v) => clean(v, '', depth + 1)).filter((v) => v !== undefined)
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue
      const c = clean(v, k, depth + 1)
      if (c !== undefined) out[k] = c
    }
    return out
  }
  return undefined
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const hasId = (v: unknown) => isRecord(v) && typeof v.id === 'string' && v.id.length > 0 && v.id.length <= 200

/** Returns the cleaned data, or throws with a Hebrew message saying what's wrong. */
export function sanitizeBackup(raw: unknown): Partial<AppData> {
  const d = clean(raw)
  if (!isRecord(d) || !isRecord(d.business) || !Array.isArray(d.docs)) throw new Error('הקובץ אינו גיבוי של פנקס.')
  const list = (k: string) => (Array.isArray(d[k]) ? (d[k] as unknown[]).filter(hasId) : [])
  const docs = list('docs').filter((x) => {
    const doc = x as Record<string, unknown>
    return DOC_TYPE_ORDER.includes(doc.type as DocType) && (doc.status === 'draft' || doc.status === 'issued') && Array.isArray(doc.items) && Array.isArray(doc.payments) && isRecord(doc.customer)
  })
  const b = d.business
  if (b.type !== 'licensed' && b.type !== 'exempt' && b.type !== 'company') b.type = 'licensed'
  return {
    business: b as unknown as AppData['business'],
    docs: docs as unknown as AppData['docs'],
    customers: list('customers') as unknown as AppData['customers'],
    expenses: list('expenses') as unknown as AppData['expenses'],
    items: list('items') as unknown as AppData['items'],
    suppliers: list('suppliers') as unknown as AppData['suppliers'],
    expenseTypes: list('expenseTypes') as unknown as AppData['expenseTypes'],
    orders: list('orders') as unknown as AppData['orders'],
  }
}
