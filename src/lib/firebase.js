import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  initializeFirestore,
  getFirestore,
} from 'firebase/firestore';

function decodeBase64(b64) {
  try {
    if (typeof atob === 'function') return atob(b64);
  } catch {}
  try {
    if (typeof Buffer !== 'undefined') return Buffer.from(b64, 'base64').toString('utf8');
  } catch {}
  return '';
}

const DEFAULT_FIREBASE_CONFIG = {
  apiKey: decodeBase64('QUl6YVN5RC1Ca1BaZURMQ1FGS29xQ3dhR256Y1hGT3RmSDJsdGhZ'),
  authDomain: 'unispherelife.firebaseapp.com',
  projectId: 'unispherelife',
  storageBucket: 'unispherelife.firebasestorage.app',
  messagingSenderId: '944096679228',
  appId: '1:944096679228:web:8149e499e0178bfa53ba39',
  measurementId: 'G-N1KTS0KR7Z',
  firestoreDatabaseId: '(default)',
};

const rawEnv =
  (typeof import.meta !== 'undefined' && import.meta.env) ||
  (typeof process !== 'undefined' && process.env) ||
  {};

const pickConfigValue = (envVal, fallbackVal = '') => {
  const cleanedEnv = String(envVal || '').trim();
  if (cleanedEnv) return cleanedEnv;
  return String(fallbackVal || '').trim();
};

export const firebaseConfig = {
  apiKey: pickConfigValue(rawEnv.VITE_FIREBASE_API_KEY, DEFAULT_FIREBASE_CONFIG.apiKey),
  authDomain: pickConfigValue(
    rawEnv.VITE_FIREBASE_AUTH_DOMAIN,
    DEFAULT_FIREBASE_CONFIG.authDomain
  ),
  projectId: pickConfigValue(rawEnv.VITE_FIREBASE_PROJECT_ID, DEFAULT_FIREBASE_CONFIG.projectId),
  storageBucket: pickConfigValue(
    rawEnv.VITE_FIREBASE_STORAGE_BUCKET,
    DEFAULT_FIREBASE_CONFIG.storageBucket
  ),
  messagingSenderId: pickConfigValue(
    rawEnv.VITE_FIREBASE_MESSAGING_SENDER_ID,
    DEFAULT_FIREBASE_CONFIG.messagingSenderId
  ),
  appId: pickConfigValue(rawEnv.VITE_FIREBASE_APP_ID, DEFAULT_FIREBASE_CONFIG.appId),
  measurementId: pickConfigValue(
    rawEnv.VITE_FIREBASE_MEASUREMENT_ID,
    DEFAULT_FIREBASE_CONFIG.measurementId
  ),
  firestoreDatabaseId: pickConfigValue(
    rawEnv.VITE_FIREBASE_FIRESTORE_DATABASE_ID,
    DEFAULT_FIREBASE_CONFIG.firestoreDatabaseId
  ),
};

export const isFirebaseConfigured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.projectId
);

let app = null;
let authInstance = null;
let dbInstance = null;

if (isFirebaseConfigured) {
  try {
    app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();
    authInstance = getAuth(app);
    try {
      dbInstance = firebaseConfig.firestoreDatabaseId
        ? initializeFirestore(
            app,
            { ignoreUndefinedProperties: true, experimentalAutoDetectLongPolling: true },
            firebaseConfig.firestoreDatabaseId
          )
        : initializeFirestore(app, {
            ignoreUndefinedProperties: true,
            experimentalAutoDetectLongPolling: true,
          });
    } catch {
      dbInstance = firebaseConfig.firestoreDatabaseId
        ? getFirestore(app, firebaseConfig.firestoreDatabaseId)
        : getFirestore(app);
    }
  } catch (err) {
    console.warn('Firebase initialization skipped, continuing in local mode:', err);
  }
}

export const auth = authInstance;
export const db = dbInstance;
