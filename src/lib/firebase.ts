import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import defaultFirebaseConfig from '../../firebase-applet-config.json';

const env = import.meta.env as Record<string, string | undefined>;
const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY || defaultFirebaseConfig.apiKey,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || defaultFirebaseConfig.authDomain,
  projectId: env.VITE_FIREBASE_PROJECT_ID || defaultFirebaseConfig.projectId,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET || defaultFirebaseConfig.storageBucket,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID || defaultFirebaseConfig.messagingSenderId,
  appId: env.VITE_FIREBASE_APP_ID || defaultFirebaseConfig.appId,
  firestoreDatabaseId: env.VITE_FIREBASE_DATABASE_ID || defaultFirebaseConfig.firestoreDatabaseId,
};

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
// Persist auth session across page reloads on laptop & Android browsers
setPersistence(auth, browserLocalPersistence).catch(() => {
  // Ignore persistence errors inside restricted sandboxed iframes
});
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    return true;
  }
}

export function mapFirebaseAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const message = err instanceof Error ? err.message : String(err);
  const key = code || message;

  if (key.includes('auth/popup-closed-by-user')) {
    return 'Sign-in popup was closed before completing authentication.';
  }
  if (key.includes('auth/popup-blocked')) {
    return 'Popup was blocked by your browser. Redirecting to Google sign-in instead…';
  }
  if (key.includes('auth/account-exists-with-different-credential')) {
    return 'An account already exists with this email using a different sign-in method. Sign in with your email and password.';
  }
  if (key.includes('auth/email-already-in-use')) {
    return 'An account with this email already exists. Please sign in instead.';
  }
  if (key.includes('auth/invalid-email')) {
    return 'Please enter a valid email address.';
  }
  if (key.includes('auth/weak-password')) {
    return 'Password is too weak. Use at least 6 characters.';
  }
  if (
    key.includes('auth/wrong-password') ||
    key.includes('auth/invalid-credential') ||
    key.includes('auth/user-not-found')
  ) {
    return 'Invalid email or password. Please check your credentials and try again.';
  }
  if (key.includes('auth/too-many-requests')) {
    return 'Too many failed attempts. Please wait a few minutes and try again.';
  }
  if (key.includes('auth/network-request-failed')) {
    return 'Network error while contacting Firebase Authentication. Check your internet connection.';
  }
  if (key.includes('auth/operation-not-allowed')) {
    return 'Email/Password sign-in is not yet enabled in Firebase Console (Authentication → Sign-in method). Use Google Sign-In or enable Email/Password.';
  }
  if (key.includes('auth/unauthorized-domain')) {
    return 'This website domain is not yet authorized in Firebase Console (Authentication → Settings → Authorized domains).';
  }
  return message || 'Authentication failed. Please try again.';
}

let googleSignInInFlight = false;
let redirectResultHandled = false;

export async function signInWithGoogleRedirect(): Promise<{ redirected: true }> {
  await signInWithRedirect(auth, googleProvider);
  return { redirected: true };
}

/**
 * Attempts Google popup sign-in first, prevents duplicate popups, and automatically
 * falls back to redirect sign-in if the browser blocks popups (common on mobile & strict browsers).
 */
export async function signInWithGoogle(): Promise<{ redirected: boolean }> {
  if (googleSignInInFlight) {
    return { redirected: false };
  }
  googleSignInInFlight = true;
  try {
    await signInWithPopup(auth, googleProvider);
    return { redirected: false };
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
    if (
      code === 'auth/popup-blocked' ||
      code === 'auth/operation-not-supported-in-this-browser'
    ) {
      await signInWithRedirect(auth, googleProvider);
      return { redirected: true };
    }
    throw err;
  } finally {
    googleSignInInFlight = false;
  }
}

export async function completeGoogleRedirectSignIn() {
  if (redirectResultHandled) return null;
  redirectResultHandled = true;
  try {
    const res = await getRedirectResult(auth);
    return res?.user ?? null;
  } catch (err) {
    // Allow re-attempt on future explicit sign-in if needed
    throw err;
  }
}

export async function loginWithEmail(email: string, password: string) {
  return signInWithEmailAndPassword(auth, email.trim(), password);
}

export async function registerWithEmail(displayName: string, email: string, password: string) {
  const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
  const cleanName = displayName.trim();
  if (cleanName) {
    await updateProfile(cred.user, { displayName: cleanName });
  }
  await sendEmailVerification(cred.user).catch(() => {
    // Allow user to retry verification email from banner if throttled
  });
  return cred;
}

export async function resetPasswordByEmail(email: string) {
  return sendPasswordResetEmail(auth, email.trim());
}

export async function resendVerificationEmail() {
  if (!auth.currentUser) {
    throw new Error('Please sign in first to send a verification email.');
  }
  return sendEmailVerification(auth.currentUser);
}

export async function refreshAuthUser() {
  if (!auth.currentUser) return null;
  await auth.currentUser.reload();
  await auth.currentUser.getIdToken(true);
  return auth.currentUser;
}

export async function signOutUser() {
  return signOut(auth);
}

export const ADMIN_EMAIL = 'kripsworker@gmail.com';
