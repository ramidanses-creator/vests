// Firestore is the largest library in the app, and nothing on screen needs it to appear:
// it is loaded right after the first screen is up (via loadFirestore in firebase.ts).
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from 'firebase/firestore'
import { app } from './firebase'

export {
  addDoc,
  clearIndexedDbPersistence,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getDocsFromCache,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  terminate,
  where,
  writeBatch,
} from 'firebase/firestore'

// Persistent cache: edits made offline are queued on the device and sent when back online.
export const db = initializeFirestore(app, {
  ignoreUndefinedProperties: true,
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
})
