import { initializeApp, getApps, getApp } from "firebase/app";
import { getAnalytics, isSupported, type Analytics } from "firebase/analytics";
import { connectAuthEmulator, getAuth } from "firebase/auth";
import { connectFirestoreEmulator, getFirestore } from "firebase/firestore";

const defaultFirebaseConfig = {
  apiKey: "replace-with-your-firebase-api-key",
  authDomain: "demo-rearvy-dev.firebaseapp.com",
  projectId: "demo-rearvy-dev",
  storageBucket: "demo-rearvy-dev.firebasestorage.app",
  messagingSenderId: "000000000000",
  appId: "1:000000000000:web:0000000000000000000000",
  measurementId: "G-XXXXXXXXXX",
} as const;

function stripWrappingQuotes(value: string) {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }

  return trimmed;
}

function extractHostname(value: string | undefined | null) {
  if (!value) return "";

  const trimmed = stripWrappingQuotes(value);
  if (!trimmed) return "";

  try {
    return new URL(trimmed).hostname.toLowerCase();
  } catch {
    return trimmed
      .replace(/^https?:\/\//i, "")
      .replace(/\/.*$/, "")
      .toLowerCase();
  }
}

function isLocalDevelopmentHost(hostname: string) {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    /^\d+\.\d+\.\d+\.\d+$/.test(hostname)
  );
}

function shouldUseCurrentHost(currentHost: string, configuredHost: string) {
  if (!currentHost || !configuredHost) {
    return false;
  }

  if (currentHost === configuredHost) {
    return true;
  }

  if (currentHost === `www.${configuredHost}`) {
    return true;
  }

  if (configuredHost === `www.${currentHost}`) {
    return true;
  }

  return false;
}

function resolveAuthDomain() {
  const projectId =
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() ||
    defaultFirebaseConfig.projectId;
  const configuredDomain =
    stripWrappingQuotes(process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN ?? "") ||
    defaultFirebaseConfig.authDomain;
  const configuredHost = extractHostname(configuredDomain);
  const appUrlHost = extractHostname(process.env.NEXT_PUBLIC_APP_URL);
  const currentHost =
    typeof window !== "undefined" ? window.location.hostname.toLowerCase() : "";
  const hostedFirebaseDomain = `${projectId}.firebaseapp.com`;

  if (isLocalDevelopmentHost(currentHost)) {
    return hostedFirebaseDomain;
  }

  if (appUrlHost && isLocalDevelopmentHost(appUrlHost)) {
    return hostedFirebaseDomain;
  }

  if (shouldUseCurrentHost(currentHost, configuredHost)) {
    return currentHost;
  }

  if (appUrlHost && shouldUseCurrentHost(appUrlHost, configuredHost)) {
    return appUrlHost;
  }

  return configuredDomain;
}

const firebaseConfig = {
  apiKey:
    process.env.NEXT_PUBLIC_FIREBASE_API_KEY?.trim() ||
    defaultFirebaseConfig.apiKey,
  authDomain: resolveAuthDomain(),
  projectId:
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() ||
    defaultFirebaseConfig.projectId,
  storageBucket:
    process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET?.trim() ||
    defaultFirebaseConfig.storageBucket,
  messagingSenderId:
    process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID?.trim() ||
    defaultFirebaseConfig.messagingSenderId,
  appId:
    process.env.NEXT_PUBLIC_FIREBASE_APP_ID?.trim() ||
    defaultFirebaseConfig.appId,
  measurementId:
    process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID?.trim() ||
    defaultFirebaseConfig.measurementId,
};

// Initialize Firebase (singleton pattern)
const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApp();

// Initialize Firebase Auth
export const auth = getAuth(app);

// Initialize Firestore
export const db = getFirestore(app);

// Local integration tests opt in only with a demo project on a loopback host.
const localDemo = process.env.NODE_ENV === "development" &&
  process.env.NEXT_PUBLIC_REARVY_EMULATORS === "1" &&
  firebaseConfig.projectId.startsWith("demo-") && typeof window !== "undefined" &&
  ["localhost", "127.0.0.1"].includes(window.location.hostname);
if (localDemo && !auth.emulatorConfig) {
  connectAuthEmulator(auth, "http://127.0.0.1:19099");
  connectFirestoreEmulator(db, "127.0.0.1", 8896);
}

// Initialize Analytics only in browser environments where it's supported.
export const analyticsPromise: Promise<Analytics | null> =
  typeof window === "undefined" || localDemo
    ? Promise.resolve(null)
    : isSupported()
        .then((supported) => (supported ? getAnalytics(app) : null))
        .catch(() => null);


export default app;
