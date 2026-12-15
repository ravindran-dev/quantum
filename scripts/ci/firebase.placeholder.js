// Placeholder Firebase client config used only by CI builds.
// The real frontend/src/firebase.js is gitignored (see README "Configure Firebase");
// CI copies this file there when it is missing so the frontend can be built.
// These values are not credentials and cannot sign in to any project.
import { initializeApp } from 'firebase/app';
import { getAuth, setPersistence, browserLocalPersistence } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';

const firebaseConfig = {
  apiKey: 'ci-placeholder',
  authDomain: 'ci-placeholder.firebaseapp.com',
  projectId: 'ci-placeholder',
  storageBucket: 'ci-placeholder.firebasestorage.app',
  messagingSenderId: '0',
  appId: 'ci-placeholder'
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
if (typeof window !== 'undefined') {
  setPersistence(auth, browserLocalPersistence).catch(console.warn);
}
export const db = getFirestore(app);
export const storage = getStorage(app);
