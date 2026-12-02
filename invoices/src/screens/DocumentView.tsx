import { PrintableDoc } from '../components/PrintableDoc'
import { DocRow } from '../components/DocRow'
import { ShareBar } from '../components/ShareBar'
import { Card, Icon, TopBar } from '../components/ui'
import { back, go, useRoute } from '../router'
import { useStore } from '../store'
import type { DocType } from '../types'
import { DOC_META, computeTotals, creditableLeft, depositDocType, depositStatus, docTitle, isOpen } from '../utils/docs'
import { ils } from '../utils/format'

export function DocumentView({ id }: { id?: string }) {
  const { data, setDocClosed, setDocCancelled } = useStore()
  const { query } = useRoute()
  const doc = data.docs.find((d) => d.id === id)

  if (!doc) {
    return (
      <div>
        <TopBar title="מסמך" />
        <p className="p-8 text-center text-ink-soft">המסמך לא נמצא.</p>
      </div>
    )
  }

  const { business } = data
  const t = computeTotals(doc)
  const title = docTitle(doc)
  const related = data.docs.find((d) => d.id === doc.relatedDocId)
  const children = data.docs.filter((d) => d.relatedDocId === doc.id)
  const exempt = business.type === 'exempt'

  const amountText = doc.isRefund ? `החזר של ${ils(Math.abs(t.total))}` : ils(t.total)
  const message = `שלום ${doc.customer.name},\nמצורפת ${title} מאת ${business.name} על סך ${amountText}.\nתודה!`

  const followUps: { label: string; icon: string; tone: string; to: string }[] = []
  const from = (type: DocType, how = '') => `/new/${type}?from=${doc.id}${how ? `&how=${how}` : ''}`
  const deposit = doc.depositAmount && doc.status === 'issued' ? depositStatus(data.docs, doc) : null
  if (deposit && deposit.remaining > 0 && !doc.cancelled) {
    const dt = depositDocType(business.type)
    followUps.push({ label: `קיבלתי מקדמה — הפקת ${DOC_META[dt].label}`, icon: 'coins', tone: 'bg-lime', to: from(dt, 'deposit') })
  }
  if (isOpen(doc)) {
    if (doc.type === 'deal_invoice' && !exempt) followUps.push({ label: 'קיבלתי תשלום — הפקת חשבונית מס/קבלה', icon: 'coins', tone: 'bg-lime', to: from('tax_invoice_receipt') })
    else followUps.push({ label: 'קיבלתי תשלום — הפקת קבלה', icon: 'coins', tone: 'bg-lime', to: from('receipt') })
  }
  if (doc.type === 'quote' && !doc.cancelled) {
    if (exempt) followUps.push({ label: 'המרה לחשבון עסקה', icon: 'receipt', tone: 'bg-sky', to: from('deal_invoice') })
    else {
      followUps.push({ label: 'המרה לחשבונית מס', icon: 'receipt', tone: 'bg-sky', to: from('tax_invoice') })
      followUps.push({ label: 'המרה לחשבונית מס/קבלה', icon: 'receipt', tone: 'bg-lavender', to: from('tax_invoice_receipt') })
    }
  }
  // Credits and refunds: what's left to credit decides whether to offer them.
  const left = doc.status === 'issued' ? creditableLeft(data.docs, doc) : 0
  if ((doc.type === 'tax_invoice' || doc.type === 'tax_invoice_receipt') && !exempt && left > 0)
    followUps.push({ label: doc.isDeposit ? 'זיכוי המקדמה — הפקת חשבונית זיכוי' : 'הפקת חשבונית זיכוי', icon: 'arrow-forward', tone: 'bg-peach', to: from('credit_invoice') })
  if (doc.type === 'receipt' && !doc.isRefund && left > 0)
    followUps.push({
      label: doc.isDeposit ? 'החזר המקדמה ללקוח — הפקת קבלת החזר' : 'החזר כספי / זיכוי ללקוח — הפקת קבלת החזר',
      icon: 'arrow-forward',
      tone: 'bg-peach',
      to: from('receipt', 'refund'),
    })
  followUps.push({ label: 'שכפול למסמך חדש', icon: 'copy', tone: 'bg-mist', to: from(doc.type, 'duplicate') })

  return (
    <div className="print-wrap min-h-dvh pb-16">
      <TopBar title={title} onBack={() => back('/income')} />

      {query.get('fresh') === '1' && (
        <div className="no-print animate-pop mx-4 mb-3 flex items-center gap-3 rounded-2xl bg-lime p-4">
          <span className="grid h-10 w-10 place-items-center rounded-full bg-ink text-lime">
            <Icon name="check" />
          </span>
          <div>
            <p className="font-bold">{DOC_META[doc.type].label} הופקה בהצלחה</p>
            <p className="text-sm">מספר {doc.number} · {amountText}</p>
          </div>
        </div>
      )}

      <ShareBar doc={doc} business={business} title={title} relatedTitle={related ? docTitle(related) : undefined} message={message} />

      <div className="px-3 sm:px-4">
        <PrintableDoc doc={doc} business={business} relatedTitle={related ? docTitle(related) : undefined} />
      </div>

      <div className="no-print mx-4 mt-4 space-y-3">
        {deposit && (
          <Card>
            <h2 className="mb-2 font-bold">מקדמה</h2>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-xl bg-mist p-2">
                <p className="text-xs text-ink-soft">נדרשת</p>
                <p className="font-semibold">{ils(deposit.required)}</p>
              </div>
              <div className="rounded-xl bg-lime p-2">
                <p className="text-xs">התקבלה</p>
                <p className="font-semibold">{ils(deposit.paid)}</p>
              </div>
              <div className={`rounded-xl p-2 ${deposit.remaining > 0 ? 'bg-peach' : 'bg-mist'}`}>
                <p className="text-xs text-ink-soft">חסר</p>
                <p className="font-semibold">{ils(deposit.remaining)}</p>
              </div>
            </div>
          </Card>
        )}
        {(doc.type === 'deal_invoice' || doc.type === 'quote') && doc.status === 'issued' && (
          <Card className="flex items-center justify-between gap-3">
            <div>
              <p className="font-semibold">{doc.cancelled ? `בוטל${doc.cancelledAt ? ` ב־${new Date(doc.cancelledAt).toLocaleDateString('he-IL')}` : ''}` : 'ביטול / זיכוי'}</p>
              <p className="text-sm text-ink-soft">
                {doc.cancelled
                  ? 'המסמך מסומן כמבוטל ולא נספר בחיובים הפתוחים.'
                  : `${DOC_META[doc.type].label} אינו מסמך מס, ולכן אפשר לבטל אותו בלי חשבונית זיכוי.`}
              </p>
            </div>
            <button
              onClick={() => {
                const msg = doc.cancelled ? 'להחזיר את המסמך למצב פעיל?' : `לבטל את ${title}? הוא יסומן כמבוטל, ואם צריך — אפשר להפיק מסמך חדש.`
                if (confirm(msg)) setDocCancelled(doc.id, !doc.cancelled)
              }}
              className={`shrink-0 rounded-xl px-3 py-2 text-sm font-medium ${doc.cancelled ? 'bg-mist' : 'bg-peach text-orange'}`}
            >
              {doc.cancelled ? 'ביטול הביטול' : 'ביטול המסמך'}
            </button>
          </Card>
        )}
        {DOC_META[doc.type].awaitsPayment && doc.status === 'issued' && !doc.cancelled && (
          <Card className="flex items-center justify-between">
            <div>
              <p className="font-semibold">{doc.closed ? 'שולם / סגור' : 'ממתין לתשלום'}</p>
              <p className="text-sm text-ink-soft">{doc.closed ? 'המסמך לא נספר בחיובים הפתוחים' : 'נספר בחיובים הפתוחים בדף הבית'}</p>
            </div>
            <button onClick={() => setDocClosed(doc.id, !doc.closed)} className="rounded-xl bg-mist px-3 py-2 text-sm font-medium">
              {doc.closed ? 'פתיחה מחדש' : 'סימון כשולם'}
            </button>
          </Card>
        )}

        <Card className="!p-3">
          {followUps.map((f) => (
            <button key={f.label} onClick={() => go(f.to)} className="flex w-full items-center gap-3 rounded-2xl p-2 text-right hover:bg-mist">
              <span className={`grid h-11 w-11 place-items-center rounded-xl ${f.tone}`}>
                <Icon name={f.icon} />
              </span>
              <span className="flex-1 font-medium">{f.label}</span>
              <Icon name="arrow-forward" size={18} className="text-ink-soft" />
            </button>
          ))}
        </Card>

        {(related || children.length > 0) && (
          <Card>
            <h2 className="mb-1 font-bold">מסמכים מקושרים</h2>
            {related && <DocRow doc={related} />}
            {children.map((c) => (
              <DocRow key={c.id} doc={c} />
            ))}
          </Card>
        )}
      </div>
    </div>
  )
}
