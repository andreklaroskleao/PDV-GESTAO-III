import { initializeApp, getApps, getApp } from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js';
import { getFirestore } from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js';

// Copy this file to firebase-config.js and paste the web app values from the
// Firebase project created for this customer. This client configuration is
// visible in the browser; Firestore rules and Authentication protect the data.
export const firebaseConfig = {
  apiKey: 'PASTE_CUSTOMER_API_KEY',
  authDomain: 'CUSTOMER_PROJECT_ID.firebaseapp.com',
  projectId: 'CUSTOMER_PROJECT_ID',
  storageBucket: 'CUSTOMER_PROJECT_ID.firebasestorage.app',
  messagingSenderId: 'CUSTOMER_SENDER_ID',
  appId: 'CUSTOMER_WEB_APP_ID'
};

export const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
