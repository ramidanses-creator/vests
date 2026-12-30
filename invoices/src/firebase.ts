// Same Firebase project as the order-tracking app in this repo; Pinkas keeps its
// data under users/{uid}/pinkas so the two apps never touch each other's fields.
import { initializeApp } from 'firebase/app'
import { browserLocalPersistence, indexedDBLocalPersistence, initializeAuth } from 'firebase/auth'

const firebaseConfig = {
  apiKey: 'AIzaSyDaUNAQy9GQY4fh8e38r3wsjMrT1aNWqpo',
  authDomain: 'comers-5e927.firebaseapp.com',
  projectId: 'comers-5e927',
  storageBucket: 'comers-5e927.firebasestorage.app',
  messagingSenderId: '426957193439',
  appId: '1:426957193439:web:06e82e51790e0ce828296a',
}

export const app = initializeApp(firebaseConfig)

// Email/password only: initialised without the popup/redirect helper, so no extra Google script
// is loaded into the page (keeps the Content-Security-Policy strict). Same storage as before.
export const auth = initializeAuth(app, { persistence: [indexedDBLocalPersistence, browserLocalPersistence] })

type FirestoreModule = typeof import('./firestoreDb')
let firestore: Promise<FirestoreModule> | null = null

/** The database, loaded on first use (in the background right after the first screen). */
export function loadFirestore(): Promise<FirestoreModule> {
  firestore ??= import('./firestoreDb').catch((err) => {
    firestore = null
    throw err
  })
  return firestore
}
