import { useState } from 'react';
import { Shield, Lock, AlertCircle, CheckCircle2 } from 'lucide-react';
import { signInWithGoogle } from '../lib/firebase';
import { I18N } from '../lib/i18n';
import type { AppLanguage } from '../types/detection';
import type { AppPage } from './HomePage';

interface Props {
  mode: 'login' | 'register';
  language?: AppLanguage;
  onNavigate: (page: AppPage) => void;
  onSuccess: () => void;
}

export function AuthPage({ mode, language = 'en', onNavigate, onSuccess }: Props) {
  const a = I18N[language || 'en'].auth;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showForgotInfo, setShowForgotInfo] = useState(false);

  const handleGoogleAuth = async () => {
    setBusy(true);
    setError(null);
    try {
      await signInWithGoogle();
      onSuccess();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to sign in with Google.';
      if (msg.includes('popup-closed-by-user')) {
        setError('Sign-in popup was closed before completing authentication.');
      } else if (msg.includes('popup-blocked')) {
        setError('Your browser blocked the sign-in popup. Please allow popups for this site and retry.');
      } else {
        setError(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  const isRegister = mode === 'register';

  return (
    <div className="max-w-md mx-auto py-8 sm:py-14">
      <div className="bg-white border border-slate-200 rounded-xl p-7 sm:p-8 space-y-6">
        <div className="space-y-2">
          <div className="w-10 h-10 rounded-lg bg-slate-900 text-white flex items-center justify-center">
            <Shield className="w-5 h-5" />
          </div>
          <h1 className="font-display text-2xl font-bold text-slate-900 tracking-tight">
            {isRegister ? a.registerTitle : a.loginTitle}
          </h1>
          <p className="text-sm text-slate-600 leading-relaxed">
            {isRegister
              ? 'Register securely with your Google account to save detection records, manage alerts, and sync ESP32-S3 hardware settings.'
              : 'Authenticate to access your protected rider safety dashboard, saved detection history, and exported reports.'}
          </p>
        </div>

        {error && (
          <div className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800">
            <AlertCircle className="w-4 h-4 text-red-600 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <button
          type="button"
          disabled={busy}
          onClick={handleGoogleAuth}
          className="w-full flex items-center justify-center gap-3 px-4 py-3 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-60 transition-colors"
        >
          <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="currentColor"
              d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81Z"
            />
          </svg>
          {busy
            ? 'Opening Google Sign-In…'
            : isRegister
              ? a.registerGoogle
              : a.signInGoogle}
        </button>

        <div className="border-t border-slate-200 pt-5 space-y-3 text-xs text-slate-600">
          <div className="flex items-start gap-2">
            <Lock className="w-3.5 h-3.5 text-slate-500 mt-0.5 shrink-0" />
            <span>
              Protected by Firebase Authentication and owner-scoped Firestore security rules. No
              rider faces or personal identities are stored.
            </span>
          </div>
          <div className="flex items-start gap-2">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 mt-0.5 shrink-0" />
            <span>
              Google Sign-In is pre-configured for instant access. To also use email/password login,
              enable the Email/Password provider inside Firebase Console Authentication settings.
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 text-xs">
          <button
            type="button"
            onClick={() => setShowForgotInfo((v) => !v)}
            className="text-slate-600 hover:text-slate-900 underline underline-offset-2"
          >
            {a.forgot}
          </button>
          <button
            type="button"
            onClick={() => onNavigate(isRegister ? 'login' : 'register')}
            className="font-semibold text-slate-900 hover:underline underline-offset-2"
          >
            {isRegister ? 'Already have an account? Sign in' : 'New operator? Create account'}
          </button>
        </div>

        {showForgotInfo && (
          <div className="p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700 leading-relaxed">
            Account credentials are managed directly by your Google account. Use Google Account
            Recovery (myaccount.google.com) if you need to reset your password.
          </div>
        )}
      </div>
    </div>
  );
}
