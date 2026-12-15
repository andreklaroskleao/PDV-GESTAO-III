import { initializeApp, getApps, getApp } from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js';
import { getAuth } from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js';
import { getFirestore } from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js';

export const firebaseConfig = {
apiKey: "AIzaSyCNnyzZwuBasb_VhUmTXAWMxzOVMlg_LiA",
  authDomain: "projetos-klar.firebaseapp.com",
  projectId: "projetos-klar",
  storageBucket: "projetos-klar.firebasestorage.app",
  messagingSenderId: "484849594276",
  appId: "1:484849594276:web:f1e0a47beaba97cfecdb31",
  measurementId: "G-JEZ2GJKYED"
};

export const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
