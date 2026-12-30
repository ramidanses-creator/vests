import type { DocumentData, QuerySnapshot } from 'firebase/firestore'
import { useEffect, useRef, useState } from 'react'
import { loadFirestore } from './firebase'
import type { AppData, Business, Expense } from './types'
import { getFile, putFile } from './utils/fileStore'

export type SyncStatus = 'loading' | 'synced' | 'saving' | 'offline' | 'error'

export interface SyncState {
  status: SyncStatus
  error?: string
  lastSyncedAt?: number
}

// Each list in the app data syncs as one Firestore document per record, keyed `<prefix><id>`.
const LISTS = {
  customer: { prefix: 'c_', list: 'customers' },
  doc: { prefix: 'd_', list: 'docs' },
  expense: { prefix: 'e_', list: 'expenses' },
  item: { prefix: 'i_', list: 'items' },
  supplier: { prefix: 's_', list: 'suppliers' },
  expenseType: { prefix: 't_', list: 'expenseTypes' },
  order: { prefix: 'o_', list: 'orders' },
} as const

type ListKind = keyof typeof LISTS
type Kind = 'business' | ListKind

interface Entity {
  kind: Kind
  data: DocumentData
}

const PREFIX = { expense: LISTS.expense.prefix }

let currentUid: string | null = null

// Firestore loads in the background (see firebase.ts). Every call below waits for it with
// `await fs()`; sync code that runs only after the first cloud read can use `F` directly.
let F: Awaited<ReturnType<typeof loadFirestore>> | null = null
const fs = () => loadFirestore().then((m) => (F = m))

const entityCol = (uid: string) => F!.collection(F!.db, 'users', uid, 'pinkas')
const fileRef = (uid: string, id: string) => F!.doc(F!.db, 'users', uid, 'pinkas_files', id)

/** JSON with sorted keys, so the same object always compares equal after a Firestore round-trip. */
export function stableStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null'
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : stableStringify(x))).join(',')}]`
  const obj = v as Record<string, unknown>
  return `{${Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`)
    .join(',')}}`
}

export function toEntities(data: AppData): Map<string, Entity> {
  const m = new Map<string, Entity>()
  if (data.business.name) m.set('business', { kind: 'business', data: data.business })
  for (const kind of Object.keys(LISTS) as ListKind[]) {
    const { prefix, list } = LISTS[kind]
    for (const x of (data[list] ?? []) as { id: string }[]) m.set(prefix + x.id, { kind, data: x })
  }
  return m
}

/** Puts one remote entity into the app data (or removes it when `entity` is null). */
export function applyEntity(data: AppData, key: string, entity: Entity | null): AppData {
  if (key === 'business') return entity ? { ...data, business: { ...data.business, ...(entity.data as Business) } } : data
  const kind = (Object.keys(LISTS) as ListKind[]).find((k) => key.startsWith(LISTS[k].prefix))
  if (!kind) return data
  const { prefix, list } = LISTS[kind]
  const id = key.slice(prefix.length)
  const arr = ((data[list] ?? []) as { id: string }[]).filter((x) => x.id !== id || entity)
  const item = entity?.data as { id: string } | undefined
  const next = !item ? arr : arr.some((x) => x.id === id) ? arr.map((x) => (x.id === id ? item : x)) : [...arr, item]
  return { ...data, [list]: next }
}

/**
 * First sign-in on a device: everything in the cloud wins, and anything that only
 * exists locally (e.g. made before signing in) is kept and will be uploaded.
 */
export function mergeInitial(local: AppData, remote: Map<string, Entity>, keepLocal: Set<string> = new Set()): AppData {
  let merged = local
  for (const [key, entity] of remote) {
    // Changed on this device while the cloud was still loading: the newer local version stays (and is uploaded).
    if (keepLocal.has(key)) continue
    if (key === 'business' && !(entity.data as Business).name) continue
    merged = applyEntity(merged, key, entity)
  }
  return merged
}

function errorMessage(err: unknown): string {
  const code = (err as { code?: string }).code ?? ''
  if (code === 'permission-denied')
    return 'אין הרשאה לשמור בענן. צריך לעדכן את חוקי האבטחה של Firestore (ראו README של האפליקציה).'
  if (code === 'unavailable') return 'אין חיבור לשרת. הנתונים נשמרים במכשיר ויעלו כשהחיבור יחזור.'
  return 'הסנכרון לענן נכשל. הנתונים שמורים במכשיר.'
}

const MAX_FILE_BYTES = 700 * 1024
const INITIAL_LOAD_TIMEOUT_MS = 6000

async function blobToBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer())
  let s = ''
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode(...buf.subarray(i, i + 0x8000))
  return btoa(s)
}

async function uploadFile(uid: string, id: string) {
  await fs()
  const blob = await getFile(id)
  if (!blob || blob.size > MAX_FILE_BYTES) return
  await F!.setDoc(fileRef(uid, id), { type: blob.type, data: await blobToBase64(blob) })
}

/** Fetches an expense file stored in the cloud (e.g. photographed on another device) into the local cache. */
export async function fetchCloudFile(id: string): Promise<Blob | undefined> {
  await fs()
  if (!currentUid) return undefined
  const snap = await F!.getDoc(fileRef(currentUid, id))
  if (!snap.exists()) return undefined
  const { type, data } = snap.data() as { type: string; data: string }
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
  const blob = new Blob([bytes], { type })
  await putFile(id, blob).catch(() => {})
  return blob
}

const fileIdOf = (json: string | undefined) => (json ? ((JSON.parse(json) as Expense).fileId ?? undefined) : undefined)

/**
 * Two-way sync between the in-memory app data and users/{uid}/pinkas.
 * Each customer, document and expense is its own Firestore document, so only what
 * changed is written. `synced` remembers what the cloud holds, to diff against.
 */
export function useCloudSync(uid: string, data: AppData, setData: (fn: (p: AppData) => AppData) => void) {
  const synced = useRef(new Map<string, string>())
  const [ready, setReady] = useState(false)
  const [sync, setSync] = useState<SyncState>({ status: 'loading' })
  const pending = useRef(0)
  // Set before a reset/restore: the data swap must not delete receipt files the archive still needs.
  const keepFiles = useRef(false)
  // What was on the device when the app opened. The app is usable right away from it; anything
  // changed before the first cloud read arrives is kept over the cloud copy.
  const atOpen = useRef<Map<string, string> | null>(null)
  if (atOpen.current === null) atOpen.current = new Map([...toEntities(data)].map(([k, v]) => [k, stableStringify(v.data)]))

  useEffect(() => {
    currentUid = uid
    let unsub: (() => void) | undefined
    let cancelled = false
    // Don't hold the app on the splash screen when the network is slow or missing:
    // after a few seconds start from what's on the device; the live listener below
    // brings in the cloud data whenever it arrives.
    const timeout = new Promise<null>((res) => setTimeout(() => res(null), INITIAL_LOAD_TIMEOUT_MS))
    fs()
      .then(() => Promise.race([F!.getDocs(entityCol(uid)), timeout]))
      .then((snap): Promise<QuerySnapshot | null> | QuerySnapshot =>
        snap ?? F!.getDocsFromCache(entityCol(uid)).catch(() => null),
      )
      .then((snap) => {
        if (cancelled) return
        const remote = new Map<string, Entity>()
        snap?.forEach((d) => remote.set(d.id, d.data() as Entity))
        const fromServer = !!snap && !snap.metadata.fromCache
        synced.current = new Map([...remote].map(([k, v]) => [k, stableStringify(v.data)]))
        setData((local) => {
          const opened = atOpen.current ?? new Map<string, string>()
          const changed = new Set([...toEntities(local)].filter(([k, v]) => opened.get(k) !== stableStringify(v.data)).map(([k]) => k))
          return mergeInitial(local, remote, changed)
        })
        setReady(true)
        setSync(fromServer ? { status: 'synced', lastSyncedAt: Date.now() } : { status: 'offline' })

        unsub = F!.onSnapshot(
          entityCol(uid),
          (live) => {
            if (!live.metadata.fromCache && pending.current === 0)
              setSync((s) => (s.status === 'error' ? s : { status: 'synced', lastSyncedAt: Date.now() }))
            for (const change of live.docChanges()) {
              // Our own writes echo back first with pending writes — the state already has them.
              if (change.doc.metadata.hasPendingWrites) continue
              const key = change.doc.id
              if (change.type === 'removed') {
                if (!synced.current.has(key)) continue
                synced.current.delete(key)
                setData((p) => applyEntity(p, key, null))
                continue
              }
              const entity = change.doc.data() as Entity
              const json = stableStringify(entity.data)
              if (synced.current.get(key) === json) continue
              synced.current.set(key, json)
              setData((p) => applyEntity(p, key, entity))
            }
          },
          (err) => setSync({ status: 'error', error: errorMessage(err) }),
        )
      })
      .catch((err) => {
        if (cancelled) return
        // Can't reach the cloud (or no permission): keep working from the device.
        setReady(true)
        setSync({ status: 'error', error: errorMessage(err) })
      })
    return () => {
      cancelled = true
      unsub?.()
      if (currentUid === uid) currentUid = null
    }
  }, [uid, setData])

  // Push whatever differs from what the cloud holds.
  useEffect(() => {
    // F is loaded by the first cloud read, which `ready` waits for; if loading the library itself
    // failed (offline on first use), changes stay on the device and go up after a reload.
    if (!ready || !F) return
    const keep = keepFiles.current
    keepFiles.current = false
    const current = toEntities(data)
    const writes: { key: string; entity: Entity | null }[] = []
    const fileUploads: string[] = []
    const fileDeletes: string[] = []

    for (const [key, entity] of current) {
      const json = stableStringify(entity.data)
      const prev = synced.current.get(key)
      if (prev === json) continue
      if (entity.kind === 'expense') {
        const before = fileIdOf(prev)
        const after = (entity.data as Expense).fileId
        if (after && after !== before) fileUploads.push(after)
        if (before && before !== after) fileDeletes.push(before)
      }
      synced.current.set(key, json)
      writes.push({ key, entity })
    }
    for (const [key, json] of [...synced.current]) {
      if (current.has(key)) continue
      if (key.startsWith(PREFIX.expense)) {
        const f = fileIdOf(json)
        if (f) fileDeletes.push(f)
      }
      synced.current.delete(key)
      writes.push({ key, entity: null })
    }
    if (writes.length === 0) return

    const commits: Promise<unknown>[] = []
    for (let i = 0; i < writes.length; i += 400) {
      const batch = F!.writeBatch(F!.db)
      for (const w of writes.slice(i, i + 400)) {
        const ref = F!.doc(entityCol(uid), w.key)
        if (w.entity) batch.set(ref, { ...w.entity, updatedAt: Date.now() })
        else batch.delete(ref)
      }
      commits.push(batch.commit())
    }
    for (const f of fileUploads) commits.push(uploadFile(uid, f))
    if (!keep) for (const f of fileDeletes) commits.push(F!.deleteDoc(fileRef(uid, f)))

    pending.current++
    setSync((s) => ({ ...s, status: navigator.onLine ? 'saving' : 'offline' }))
    Promise.all(commits)
      .then(() => {
        pending.current--
        if (pending.current === 0) setSync({ status: 'synced', lastSyncedAt: Date.now() })
      })
      .catch((err) => {
        pending.current--
        setSync({ status: 'error', error: errorMessage(err) })
      })
  }, [data, ready, uid])

  useEffect(() => {
    const update = () =>
      setSync((s) => (s.status === 'error' ? s : { ...s, status: navigator.onLine ? (pending.current ? 'saving' : 'synced') : 'offline' }))
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])

  return { ready, sync, keepFilesOnNextSave: () => (keepFiles.current = true) }
}

// ---------- reset & restore: a full snapshot kept for 30 days ----------

export const ARCHIVE_DAYS = 30
const DAY = 24 * 60 * 60 * 1000
const CHUNK_CHARS = 250_000 // keeps every Firestore document well under its 1 MB limit, even in Hebrew

export interface ArchiveInfo {
  id: string
  createdAt: number
  expiresAt: number
  chunks: number
  counts: { docs: number; customers: number; expenses: number }
}

const archiveCol = (uid: string) => F!.collection(F!.db, 'users', uid, 'pinkas_archive')

function requireUid(): string {
  if (!currentUid) throw new Error('not signed in')
  return currentUid
}

/** Waits for the server to confirm, so nothing is wiped while the copy only exists on the phone. */
function confirmed<T>(p: Promise<T>, ms = 30_000): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))])
}

export async function createArchive(data: AppData): Promise<ArchiveInfo> {
  await fs()
  const uid = requireUid()
  const json = JSON.stringify(data)
  const id = `a${Date.now()}`
  const chunks = Math.max(1, Math.ceil(json.length / CHUNK_CHARS))
  for (let i = 0; i < chunks; i++) {
    await confirmed(F!.setDoc(F!.doc(archiveCol(uid), `${id}_${i}`), { kind: 'part', archiveId: id, index: i, part: json.slice(i * CHUNK_CHARS, (i + 1) * CHUNK_CHARS) }))
  }
  const now = Date.now()
  const info: ArchiveInfo = {
    id,
    createdAt: now,
    expiresAt: now + ARCHIVE_DAYS * DAY,
    chunks,
    counts: { docs: data.docs.filter((d) => d.status === 'issued').length, customers: data.customers.length, expenses: data.expenses.length },
  }
  // The summary goes last, so a half-written archive is never listed.
  await confirmed(F!.setDoc(F!.doc(archiveCol(uid), id), { kind: 'meta', ...info }))
  return info
}

export async function listArchives(): Promise<ArchiveInfo[]> {
  await fs()
  const uid = requireUid()
  const snap = await F!.getDocs(F!.query(archiveCol(uid), F!.where('kind', '==', 'meta')))
  return snap.docs.map((d) => d.data() as ArchiveInfo & { kind: string }).sort((a, b) => b.createdAt - a.createdAt)
}

export async function loadArchive(info: ArchiveInfo): Promise<AppData> {
  await fs()
  const uid = requireUid()
  const parts: string[] = []
  for (let i = 0; i < info.chunks; i++) {
    const snap = await F!.getDoc(F!.doc(archiveCol(uid), `${info.id}_${i}`))
    if (!snap.exists()) throw new Error('archive incomplete')
    parts.push((snap.data() as { part: string }).part)
  }
  return JSON.parse(parts.join('')) as AppData
}

export const fileIdsOf = (data: Pick<AppData, 'expenses'>) => new Set(data.expenses.map((e) => e.fileId).filter((f): f is string => !!f))

/** Deletes an archive, and the receipt files only it still referred to. */
export async function deleteArchive(info: ArchiveInfo, stillUsed: Set<string>): Promise<void> {
  await fs()
  const uid = requireUid()
  const archived = await loadArchive(info).catch(() => null)
  if (archived) for (const f of fileIdsOf(archived)) if (!stillUsed.has(f)) await F!.deleteDoc(fileRef(uid, f)).catch(() => {})
  for (let i = 0; i < info.chunks; i++) await F!.deleteDoc(F!.doc(archiveCol(uid), `${info.id}_${i}`)).catch(() => {})
  await F!.deleteDoc(F!.doc(archiveCol(uid), info.id))
}

/** Removes archives older than 30 days. Files still used now or by a newer archive are kept. */
export async function purgeExpiredArchives(current: AppData): Promise<void> {
  const all = await listArchives()
  const expired = all.filter((a) => a.expiresAt < Date.now())
  if (!expired.length) return
  const used = fileIdsOf(current)
  for (const a of all.filter((x) => x.expiresAt >= Date.now())) {
    const d = await loadArchive(a).catch(() => null)
    if (d) for (const f of fileIdsOf(d)) used.add(f)
  }
  for (const a of expired) await deleteArchive(a, used).catch(() => {})
}


// ---------- security activity log ----------
// Sign-ins and sensitive actions, kept under the user's own data so they can spot access they
// don't recognise. (Failed sign-ins happen before login and can't be written here; repeated
// failures are noted on the next successful sign-in.)

export type SecurityEventType =
  | 'signin'
  | 'signout'
  | 'password_change'
  | 'mfa_on'
  | 'mfa_off'
  | 'reset'
  | 'restore'
  | 'backup_import'
  | 'backup_export'

export interface SecurityEvent {
  type: SecurityEventType
  at: number
  device: string
  detail?: string
}

function deviceName(): string {
  const ua = navigator.userAgent
  const os = /iphone|ipad/i.test(ua) ? 'iPhone/iPad' : /android/i.test(ua) ? 'Android' : /windows/i.test(ua) ? 'Windows' : /mac os/i.test(ua) ? 'Mac' : /linux/i.test(ua) ? 'Linux' : 'מכשיר'
  const browser = /edg\//i.test(ua) ? 'Edge' : /samsungbrowser/i.test(ua) ? 'Samsung' : /chrome|crios/i.test(ua) ? 'Chrome' : /firefox|fxios/i.test(ua) ? 'Firefox' : /safari/i.test(ua) ? 'Safari' : 'דפדפן'
  return `${browser} · ${os}`
}

const logCol = (uid: string) => F!.collection(F!.db, 'users', uid, 'pinkas_log')

/** Best-effort: a log write must never block or break the action itself. */
export function logSecurityEvent(type: SecurityEventType, detail?: string): Promise<void> {
  if (!currentUid) return Promise.resolve()
  const event: SecurityEvent = { type, at: Date.now(), device: deviceName(), ...(detail ? { detail: detail.slice(0, 200) } : {}) }
  const uid = currentUid
  return fs().then(() => confirmed(F!.addDoc(logCol(uid), event), 8000))
    .then(() => undefined)
    .catch(() => undefined)
}

export async function recentSecurityEvents(n = 20): Promise<SecurityEvent[]> {
  await fs()
  const uid = requireUid()
  const snap = await F!.getDocs(F!.query(logCol(uid), F!.orderBy('at', 'desc'), F!.limit(n)))
  return snap.docs.map((d) => d.data() as SecurityEvent)
}

/**
 * Removes this account's copy from the device (local data, receipt photos, the offline
 * database cache). Everything stays in the cloud. Reload the page afterwards.
 */
export async function clearDeviceData(uid: string): Promise<void> {
  await fs()
  try {
    localStorage.removeItem(`pinkas:v1:${uid}`)
  } catch {
    // ignore
  }
  await new Promise<void>((resolve) => {
    const req = indexedDB.deleteDatabase('pinkas-files')
    req.onsuccess = req.onerror = req.onblocked = () => resolve()
  })
  await F!.terminate(F!.db).catch(() => {})
  await F!.clearIndexedDbPersistence(F!.db).catch(() => {})
}
