// Checks firestore.rules in the local Firebase emulator (no real data is touched).
// Run: npx firebase emulators:exec --only firestore --project demo-audit "node security/check-firestore-rules.mjs"
// (needs: npm i -D firebase-tools @firebase/rules-unit-testing --legacy-peer-deps, and Java)
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing'
import { readFileSync } from 'node:fs'
import { addDoc, collection, deleteDoc, doc, getDoc, getDocs, limit, orderBy, query, setDoc, updateDoc, where, writeBatch } from 'firebase/firestore'

const env = await initializeTestEnvironment({ projectId: 'demo-audit', firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: 8085 } })
const alice = env.authenticatedContext('alice').firestore()
const bob = env.authenticatedContext('bob').firestore()
const anon = env.unauthenticatedContext().firestore()
let pass = 0, fail = 0
async function t(name, p) { try { await p; pass++; console.log('  ✓', name) } catch (e) { fail++; console.log('  ✗', name, '—', e.message.split('\n')[0]) } }

console.log('Order tracker (users/{uid} document):')
await t('owner writes own data', assertSucceeds(setDoc(doc(alice, 'users/alice'), { products: [], lastLoginAt: 1 }, { merge: true })))
await t('owner reads own data', assertSucceeds(getDoc(doc(alice, 'users/alice'))))
await t('other user cannot read', assertFails(getDoc(doc(bob, 'users/alice'))))
await t('other user cannot write', assertFails(setDoc(doc(bob, 'users/alice'), { x: 1 })))
await t('anonymous cannot read', assertFails(getDoc(doc(anon, 'users/alice'))))
await t('nobody can list all users', assertFails(getDocs(collection(bob, 'users'))))

console.log('Pinkas data:')
const b = writeBatch(alice); b.set(doc(alice, 'users/alice/pinkas/d_1'), { kind: 'doc', data: { id: '1' }, updatedAt: 1 }); b.delete(doc(alice, 'users/alice/pinkas/c_9'))
await t('owner batch write (sync)', assertSucceeds(b.commit()))
await t('owner lists own entities (first load)', assertSucceeds(getDocs(collection(alice, 'users/alice/pinkas'))))
await t('owner writes a receipt photo', assertSucceeds(setDoc(doc(alice, 'users/alice/pinkas_files/f1'), { type: 'image/jpeg', data: 'AAAA' })))
await t('owner archive write + meta query (reset/restore)', assertSucceeds(setDoc(doc(alice, 'users/alice/pinkas_archive/a1'), { kind: 'meta', chunks: 1 }).then(() => getDocs(query(collection(alice, 'users/alice/pinkas_archive'), where('kind', '==', 'meta'))))))
await t('owner deletes archive', assertSucceeds(deleteDoc(doc(alice, 'users/alice/pinkas_archive/a1'))))
await t('other user cannot read entities', assertFails(getDocs(collection(bob, 'users/alice/pinkas'))))
await t('other user cannot read photos', assertFails(getDoc(doc(bob, 'users/alice/pinkas_files/f1'))))
await t('other user cannot write archives', assertFails(setDoc(doc(bob, 'users/alice/pinkas_archive/x'), { kind: 'meta' })))
await t('anonymous cannot read entities', assertFails(getDocs(collection(anon, 'users/alice/pinkas'))))

console.log('Security log (append-only):')
await t('owner adds a log entry', assertSucceeds(addDoc(collection(alice, 'users/alice/pinkas_log'), { type: 'signin', at: Date.now(), device: 'Chrome · Android', detail: 'x' })))
await t('owner reads latest entries', assertSucceeds(getDocs(query(collection(alice, 'users/alice/pinkas_log'), orderBy('at', 'desc'), limit(20)))))
const ref = await addDoc(collection(alice, 'users/alice/pinkas_log'), { type: 'signin', at: Date.now(), device: 'd' })
await t('entry cannot be edited', assertFails(updateDoc(ref, { type: 'signout' })))
await t('entry cannot be deleted', assertFails(deleteDoc(ref)))
await t('entry with extra fields rejected', assertFails(addDoc(collection(alice, 'users/alice/pinkas_log'), { type: 'signin', at: 1, device: 'd', evil: 1 })))
await t('entry with huge detail rejected', assertFails(addDoc(collection(alice, 'users/alice/pinkas_log'), { type: 'signin', at: 1, device: 'd', detail: 'x'.repeat(500) })))
await t('other user cannot read the log', assertFails(getDocs(collection(bob, 'users/alice/pinkas_log'))))
await t('other user cannot plant entries', assertFails(addDoc(collection(bob, 'users/alice/pinkas_log'), { type: 'signin', at: 1, device: 'd' })))

console.log('Closed / unknown:')
await t('login_attempts: anonymous read blocked', assertFails(getDoc(doc(anon, 'login_attempts/someone@example.com'))))
await t('login_attempts: anonymous lockout write blocked', assertFails(setDoc(doc(anon, 'login_attempts/someone@example.com'), { failedCount: 4, lockedUntil: Date.now() + 1800000 })))
await t('login_attempts: signed-in write blocked', assertFails(setDoc(doc(alice, 'login_attempts/x'), { failedCount: 0, lockedUntil: null })))
await t('unknown collection blocked', assertFails(setDoc(doc(alice, 'anything/x'), { a: 1 })))
await t('unknown sub-collection under own user blocked', assertFails(setDoc(doc(alice, 'users/alice/other/x'), { a: 1 })))

console.log(`\n${pass} passed, ${fail} failed`)
await env.cleanup()
process.exit(fail ? 1 : 0)
