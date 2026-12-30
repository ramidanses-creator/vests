import { useMemo, useState } from 'react'
import { Button, Card, EmptyState, Field, Icon, NumberInput, Segmented, Sheet, Toggle, TopBar, inputCls } from '../components/ui'
import { back, go, replace } from '../router'
import { useStore } from '../store'
import type { CatalogItem, Expense, OrderCostType, PurchaseOrder, PurchaseOrderLine } from '../types'
import { fmt, fmtDate, ils, round2, todayISO, uid } from '../utils/format'
import { COST_TYPE_LABELS, ORDER_STATUS_LABELS, nextOrderNumber, orderCosts, orderExpenses, orderStatus, stockOf, type OrderStatus } from '../utils/inventory'
import { ExpenseForm, UploadPicker, blankExpense } from './Expenses'

const STATUS_TONE: Record<OrderStatus, string> = { ordered: 'bg-sky', shipped: 'bg-lavender', partial: 'bg-peach text-orange', received: 'bg-lime' }
const money = (n: number, currency: PurchaseOrder['currency']) => (currency === 'USD' ? `$${fmt(n)}` : ils(n))

/** "הזמנות ומלאי" tab in expenses: purchase orders and a stock overview. */
export function OrdersList() {
  const { data } = useStore()
  const bt = data.business.type
  const orders = useMemo(() => [...data.orders].sort((a, b) => b.date.localeCompare(a.date) || b.number - a.number), [data.orders])
  const low = data.items.filter((i) => stockOf(i, data).low)

  return (
    <div className="space-y-4 px-4 pt-4">
      <Button onClick={() => go('/order/new')} className="w-full !bg-mint">
        <Icon name="plus" size={18} /> הזמנה חדשה מספק
      </Button>
      {low.length > 0 && (
        <button onClick={() => go('/ops?tab=items')} className="w-full rounded-2xl bg-peach p-3 text-right text-sm">
          <b className="text-orange">מלאי נמוך:</b> {low.map((i) => i.name).join(', ')}
        </button>
      )}
      {orders.length === 0 ? (
        <EmptyState
          icon="receipt"
          title="הזמנות מספקים"
          text="רשמו מה הזמנתם (גם בדולרים), סמנו מה הגיע, ושייכו את הקבלות על הסחורה, המשלוח והמכס — והאפליקציה תחשב כמה עלתה כל יחידה ותעדכן את המלאי."
        />
      ) : (
        <Card className="!p-2">
          {orders.map((o) => {
            const st = orderStatus(o)
            const c = orderCosts(o, data.expenses, bt)
            const ordered = o.lines.reduce((s, l) => s + l.quantity, 0)
            const got = o.lines.reduce((s, l) => s + Math.min(l.received, l.quantity), 0)
            return (
              <button key={o.id} onClick={() => go(`/order/${o.id}`)} className="flex w-full items-center gap-3 rounded-2xl p-2.5 text-right hover:bg-mist">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-sky text-xs font-bold">{o.number}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{o.supplier || 'ספק'}</span>
                  <span className="block truncate text-sm text-ink-soft">
                    {fmtDate(o.date)} · הגיעו {fmt(got)} מתוך {fmt(ordered)}
                  </span>
                </span>
                <span className="flex shrink-0 flex-col items-end gap-1">
                  <span className="font-semibold">{c.total ? ils(c.total) : money(c.goodsForeign, o.currency)}</span>
                  <span className={`rounded-md px-2 py-0.5 text-xs ${STATUS_TONE[st]}`}>{ORDER_STATUS_LABELS[st]}</span>
                </span>
              </button>
            )
          })}
        </Card>
      )}
    </div>
  )
}

function blankOrder(orders: PurchaseOrder[]): PurchaseOrder {
  return { id: uid(), number: nextOrderNumber(orders), supplier: '', date: todayISO(), currency: 'USD', rate: 0, shipped: false, lines: [], notes: '', createdAt: new Date().toISOString() }
}

export function OrderPage({ id }: { id?: string }) {
  const { data, upsert, remove, upsertExpense } = useStore()
  const existing = data.orders.find((o) => o.id === id)
  const [o, setO] = useState<PurchaseOrder>(() => (existing ? structuredClone(existing) : blankOrder(data.orders)))
  const [dirty, setDirty] = useState(!existing)
  const [pickerFor, setPickerFor] = useState<OrderCostType | null>(null)
  const [linkOpen, setLinkOpen] = useState(false)
  const [editing, setEditing] = useState<{ expense: Expense; file?: Blob } | null>(null)
  const [rateNote, setRateNote] = useState('')
  const [newItemOpen, setNewItemOpen] = useState(false)
  const saved = data.orders.some((x) => x.id === o.id)
  const bt = data.business.type

  if (id && id !== 'new' && !existing && !saved)
    return (
      <div>
        <TopBar title="הזמנה" />
        <p className="p-8 text-center text-ink-soft">ההזמנה לא נמצאה.</p>
      </div>
    )

  const set = (patch: Partial<PurchaseOrder>) => {
    setO((x) => ({ ...x, ...patch }))
    setDirty(true)
  }
  const setLine = (lineId: string, patch: Partial<PurchaseOrderLine>) => set({ lines: o.lines.map((l) => (l.id === lineId ? { ...l, ...patch } : l)) })
  const costs = orderCosts(o, data.expenses, bt)
  const linked = orderExpenses(data.expenses, o.id)
  const itemName = (itemId: string) => data.items.find((i) => i.id === itemId)?.name ?? 'פריט שנמחק'

  function save() {
    upsert('orders', { ...o, supplier: o.supplier.trim(), lines: o.lines.filter((l) => l.itemId && l.quantity > 0) })
    setDirty(false)
    if (!existing && !saved) replace(`/order/${o.id}`)
  }

  async function todayRate() {
    setRateNote('')
    try {
      const r = (await (await fetch('https://open.er-api.com/v6/latest/USD')).json()) as { rates?: Record<string, number> }
      const ilsRate = r.rates?.ILS
      if (!ilsRate) throw new Error()
      set({ rate: round2(ilsRate * 1000) / 1000 })
      setRateNote(`השער היום: ${fmt(round2(ilsRate * 1000) / 1000)} ₪ לדולר (משוער — אחרי שתשייכו את הקבלה מהבנק ייקבע השער האמיתי)`)
    } catch {
      setRateNote('לא הצלחתי להביא את השער. הקלידו אותו ידנית.')
    }
  }

  const unlinked = data.expenses.filter((e) => !e.orderId && e.status !== 'skipped').sort((a, b) => b.date.localeCompare(a.date))

  return (
    <div className="min-h-dvh pb-32">
      <TopBar title={saved ? `הזמנה ${o.number}` : 'הזמנה חדשה'} onBack={() => back('/expenses?tab=orders')} />
      <div className="space-y-3 px-3">
        <Card className="space-y-3">
          <Field label="ספק">
            <input value={o.supplier} onChange={(e) => set({ supplier: e.target.value })} list="order-suppliers" className={inputCls} />
            <datalist id="order-suppliers">
              {data.suppliers.map((s) => (
                <option key={s.id} value={s.name} />
              ))}
            </datalist>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="תאריך ההזמנה">
              <input type="date" value={o.date} onChange={(e) => set({ date: e.target.value })} className={inputCls} />
            </Field>
            <Field label="מטבע">
              <Segmented
                value={o.currency}
                onChange={(currency) => set({ currency })}
                fill
                options={[
                  { value: 'USD', label: 'דולר $' },
                  { value: 'ILS', label: 'שקל ₪' },
                ]}
              />
            </Field>
          </div>
          {o.currency === 'USD' && (
            <div className="space-y-2 rounded-2xl bg-mist p-3">
              {costs.rateFromPayment ? (
                <p className="text-sm">
                  <b>שער בפועל: {fmt(costs.rate)} ₪ לדולר</b> — לפי הקבלה מהבנק ששויכה (כולל עמלות).
                </p>
              ) : (
                <>
                  <Field label="שער משוער (₪ לדולר)" hint="ישמש עד שתשייכו את הקבלה על התשלום לספק">
                    <div className="flex gap-2">
                      <NumberInput value={o.rate} onChange={(rate) => set({ rate })} placeholder="3.7" />
                      <Button variant="secondary" onClick={todayRate} className="shrink-0 !py-2">
                        שער היום
                      </Button>
                    </div>
                  </Field>
                  {rateNote && <p className="text-xs text-ink-soft">{rateNote}</p>}
                </>
              )}
            </div>
          )}
        </Card>

        <Card className="space-y-3">
          <h2 className="text-lg font-bold">מה הוזמן</h2>
          <Toggle checked={o.shipped} onChange={(shipped) => set({ shipped })} label="הספק כבר שלח (בדרך)" />
          {o.lines.map((l) => (
            <div key={l.id} className="space-y-2 rounded-2xl bg-mist p-3">
              <div className="flex gap-2">
                <select value={l.itemId} onChange={(e) => setLine(l.id, { itemId: e.target.value })} className={inputCls} aria-label="פריט">
                  {!data.items.some((i) => i.id === l.itemId) && <option value={l.itemId}>{itemName(l.itemId)}</option>}
                  {data.items.map((i) => (
                    <option key={i.id} value={i.id}>
                      {i.name}
                    </option>
                  ))}
                </select>
                <button onClick={() => set({ lines: o.lines.filter((x) => x.id !== l.id) })} className="grid h-12 w-12 shrink-0 place-items-center rounded-xl text-ink-soft hover:bg-white" aria-label="הסרת שורה">
                  <Icon name="x" size={18} />
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <Field label="כמות">
                  <NumberInput value={l.quantity} onChange={(quantity) => setLine(l.id, { quantity })} />
                </Field>
                <Field label={`מחיר ליח׳ (${o.currency === 'USD' ? '$' : '₪'})`}>
                  <NumberInput value={l.unitPrice} onChange={(unitPrice) => setLine(l.id, { unitPrice })} />
                </Field>
                <Field label="הגיע">
                  <NumberInput value={l.received} onChange={(received) => setLine(l.id, { received: Math.max(0, received) })} />
                </Field>
              </div>
              <p className="text-left text-sm font-medium">{money(l.quantity * l.unitPrice, o.currency)}</p>
            </div>
          ))}
          {data.items.length === 0 ? (
            <p className="text-sm text-ink-soft">קודם צריך פריט ברשימת הפריטים — אפשר להוסיף כאן.</p>
          ) : null}
          <div className="flex gap-2">
            <Button
              variant="secondary"
              className="flex-1"
              disabled={data.items.length === 0}
              onClick={() => set({ lines: [...o.lines, { id: uid(), itemId: data.items[0]?.id ?? '', quantity: 1, unitPrice: 0, received: 0 }] })}
            >
              <Icon name="plus" size={18} /> שורה
            </Button>
            <Button variant="secondary" className="flex-1" onClick={() => setNewItemOpen(true)}>
              <Icon name="plus" size={18} /> פריט חדש
            </Button>
          </div>
          {o.lines.length > 0 && (
            <div className="flex items-center justify-between border-t border-line pt-3">
              <span className="font-semibold">סה״כ סחורה: {money(costs.goodsForeign, o.currency)}</span>
              <button onClick={() => set({ shipped: true, lines: o.lines.map((l) => ({ ...l, received: l.quantity })) })} className="rounded-xl bg-lime px-3 py-2 text-sm font-medium">
                הכל הגיע
              </button>
            </div>
          )}
          <Field label="הערות">
            <input value={o.notes} onChange={(e) => set({ notes: e.target.value })} className={inputCls} />
          </Field>
        </Card>

        {saved && (
          <Card className="space-y-3">
            <h2 className="text-lg font-bold">קבלות ששילמתי</h2>
            {linked.length === 0 && <p className="text-sm text-ink-soft">שייכו את הקבלה מהבנק על התשלום לספק, ואת הקבלות על המשלוח והמכס.</p>}
            {linked.map((e) => (
              <button key={e.id} onClick={() => setEditing({ expense: e })} className="flex w-full items-center gap-3 rounded-xl bg-mist p-2.5 text-right">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{COST_TYPE_LABELS[e.orderCostType ?? 'other']}</span>
                  <span className="block truncate text-xs text-ink-soft">
                    {e.supplier || 'ללא ספק'} · {fmtDate(e.date)}
                    {e.status === 'pending' ? ' · ממתין לאישור' : ''}
                  </span>
                </span>
                <span className="font-semibold">{ils(e.amount)}</span>
              </button>
            ))}
            <div className="grid grid-cols-2 gap-2">
              {(Object.keys(COST_TYPE_LABELS) as OrderCostType[]).map((t) => (
                <Button key={t} variant="secondary" className="!py-2.5 text-sm" onClick={() => setPickerFor(t)}>
                  <Icon name="camera" size={16} /> {COST_TYPE_LABELS[t]}
                </Button>
              ))}
            </div>
            {unlinked.length > 0 && (
              <button onClick={() => setLinkOpen(true)} className="w-full text-sm font-medium text-indigo">
                שיוך קבלה שכבר הועלתה
              </button>
            )}
          </Card>
        )}

        {o.lines.length > 0 && (
          <Card className="space-y-3">
            <h2 className="text-lg font-bold">כמה עלתה כל יחידה</h2>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-line text-ink-soft">
                  <th className="py-2 text-right font-medium">פריט</th>
                  <th className="py-2 text-left font-medium">מחיר</th>
                  <th className="py-2 text-left font-medium">מכס</th>
                  <th className="py-2 text-left font-medium">עלות ליח׳</th>
                </tr>
              </thead>
              <tbody>
                {costs.lines.map((c) => (
                  <tr key={c.line.id} className="border-b border-line/60">
                    <td className="py-2">
                      <span className="block">{itemName(c.line.itemId)}</span>
                      <span className="block text-xs text-ink-soft">{fmt(c.line.quantity)} יח׳</span>
                    </td>
                    <td className="whitespace-nowrap py-2 text-left">{ils(c.unitIls)}</td>
                    <td className="whitespace-nowrap py-2 text-left">{ils(c.customsPerUnit)}</td>
                    <td className="whitespace-nowrap py-2 text-left font-semibold">{ils(c.landedUnit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="space-y-1 rounded-2xl bg-mist p-3 text-sm">
              <Row label={`סחורה${o.currency === 'USD' ? ` (שער ${fmt(costs.rate)}${costs.rateFromPayment ? ', בפועל' : ', משוער'})` : ''}`} value={ils(costs.goodsIls)} />
              <Row label="מכס (מחולק לפי מחיר המוצרים)" value={ils(costs.paid.customs)} />
              <Row label="משלוח (לא מחולק בינתיים)" value={ils(costs.paid.shipping)} />
              {costs.paid.other > 0 && <Row label="אחר" value={ils(costs.paid.other)} />}
              <div className="flex justify-between border-t border-line pt-1.5 text-base font-bold">
                <span>סה״כ ההזמנה</span>
                <span>{ils(costs.total)}</span>
              </div>
            </div>
            {bt !== 'exempt' && <p className="text-xs text-ink-soft">העלויות לפני מע״מ (המע״מ על הקבלות מקוזז).</p>}
          </Card>
        )}

        <div className="flex gap-2">
          {saved && (
            <Button
              variant="danger"
              onClick={() => {
                if (!confirm(`למחוק את הזמנה ${o.number}? הקבלות עצמן לא יימחקו.`)) return
                for (const e of linked) upsertExpense({ ...e, orderId: undefined, orderCostType: undefined })
                remove('orders', o.id)
                back('/expenses?tab=orders')
              }}
            >
              <Icon name="trash" size={18} />
            </Button>
          )}
          <Button onClick={save} disabled={!dirty} className="flex-1">
            {saved ? (dirty ? 'שמירת השינויים' : 'נשמר ✓') : 'שמירת ההזמנה'}
          </Button>
        </div>
      </div>

      <UploadPicker
        open={pickerFor !== null}
        onClose={() => setPickerFor(null)}
        onPicked={(file) => {
          const type = pickerFor ?? 'goods'
          setPickerFor(null)
          setEditing({ expense: { ...blankExpense(), orderId: o.id, orderCostType: type, supplier: type === 'goods' ? o.supplier : '', category: 'ציוד ומלאי' }, file })
        }}
      />
      {editing && <ExpenseForm key={editing.expense.id} initial={editing.expense} newFile={editing.file} onClose={() => setEditing(null)} />}

      {linkOpen && (
        <LinkExisting
          expenses={unlinked}
          onClose={() => setLinkOpen(false)}
          onLink={(e, type) => {
            upsertExpense({ ...e, orderId: o.id, orderCostType: type })
            setLinkOpen(false)
          }}
        />
      )}
      {newItemOpen && (
        <NewItem
          onClose={() => setNewItemOpen(false)}
          onCreate={(item) => {
            upsert('items', item)
            set({ lines: [...o.lines, { id: uid(), itemId: item.id, quantity: 1, unitPrice: 0, received: 0 }] })
            setNewItemOpen(false)
          }}
        />
      )}
    </div>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <span className="text-ink-soft">{label}</span>
      <span className="shrink-0">{value}</span>
    </div>
  )
}

function LinkExisting({ expenses, onClose, onLink }: { expenses: Expense[]; onClose: () => void; onLink: (e: Expense, type: OrderCostType) => void }) {
  const [type, setType] = useState<OrderCostType>('goods')
  return (
    <Sheet open onClose={onClose} title="שיוך קבלה שכבר הועלתה">
      <div className="space-y-3">
        <Field label="על מה שילמת">
          <select value={type} onChange={(e) => setType(e.target.value as OrderCostType)} className={inputCls}>
            {(Object.keys(COST_TYPE_LABELS) as OrderCostType[]).map((t) => (
              <option key={t} value={t}>
                {COST_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
        </Field>
        <div className="max-h-[50vh] divide-y divide-line overflow-y-auto rounded-2xl bg-mist px-2">
          {expenses.slice(0, 60).map((e) => (
            <button key={e.id} onClick={() => onLink(e, type)} className="flex w-full items-center gap-3 py-2.5 text-right">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{e.supplier || e.description || 'הוצאה'}</span>
                <span className="block text-xs text-ink-soft">
                  {fmtDate(e.date)} · {e.category}
                </span>
              </span>
              <span className="font-semibold">{ils(e.amount)}</span>
            </button>
          ))}
        </div>
      </div>
    </Sheet>
  )
}

function NewItem({ onClose, onCreate }: { onClose: () => void; onCreate: (i: CatalogItem) => void }) {
  const [name, setName] = useState('')
  const [price, setPrice] = useState(0)
  return (
    <Sheet open onClose={onClose} title="פריט חדש">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (name.trim()) onCreate({ id: uid(), name: name.trim(), price, createdAt: new Date().toISOString() })
        }}
      >
        <Field label="שם הפריט">
          <input autoFocus value={name} onChange={(e) => setName(e.target.value)} required className={inputCls} />
        </Field>
        <Field label="מחיר מכירה (₪)" hint="אפשר להשלים אחר כך ברשימת הפריטים">
          <NumberInput value={price} onChange={setPrice} />
        </Field>
        <Button type="submit" className="w-full">
          הוספה
        </Button>
      </form>
    </Sheet>
  )
}
