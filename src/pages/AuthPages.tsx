import { useEffect, useState } from 'react';
import { Shield, Lock, AlertCircle, CheckCircle2, Eye, EyeOff, Loader2, Mail } from 'lucide-react';
import {
  completeGoogleRedirectSignIn,
  loginWithEmail,
  mapFirebaseAuthError,
  registerWithEmail,
  resetPasswordByEmail,
  signInWithGoogle,
  signInWithGoogleRedirect,
} from '../lib/firebase';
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
  const a = I18N[language || 'en'].auth as Record<string, string>;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [showForgotForm, setShowForgotForm] = useState(false);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [resetEmail, setResetEmail] = useState('');

  const [showRedirectRetry, setShowRedirectRetry] = useState(false);

  const isRegister = mode === 'register';

  useEffect(() => {
    let active = true;
    completeGoogleRedirectSignIn()
      .then((user) => {
        if (active && user) {
          onSuccess();
        }
      })
      .catch((err) => {
        if (active) {
          setError(mapFirebaseAuthError(err));
        }
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleGoogleAuth = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    setShowRedirectRetry(false);
    try {
      const outcome = await signInWithGoogle();
      if (outcome.redirected) {
        setNotice('Redirecting to Google sign-in…');
        return;
      }
      onSuccess();
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      if (code.includes('popup')) {
        setShowRedirectRetry(true);
      }
      setError(mapFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleRedirect = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice('Redirecting to Google sign-in…');
    try {
      await signInWithGoogleRedirect();
    } catch (err) {
      setNotice(null);
      setError(mapFirebaseAuthError(err));
      setBusy(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const cleanEmail = email.trim();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Please enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters long.');
      return;
    }
    if (isRegister) {
      if (!fullName.trim()) {
        setError('Please enter your full name.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match. Please re-enter carefully.');
        return;
      }
    }

    setBusy(true);
    try {
      if (isRegister) {
        await registerWithEmail(fullName, cleanEmail, password);
        setNotice(
          a.verifySent ||
            'Account created! A verification email has been sent. Please verify your email so your detections and settings can be saved securely.'
        );
        onSuccess();
      } else {
        await loginWithEmail(cleanEmail, password);
        onSuccess();
      }
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handlePasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const target = (resetEmail || email).trim();
    if (!target || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target)) {
      setError('Enter your registered email address to receive a password reset link.');
      return;
    }
    setBusy(true);
    try {
      await resetPasswordByEmail(target);
      setNotice(
        a.resetSent ||
          `Password reset email sent to ${target}. Check your inbox and spam folder.`
      );
      setShowForgotForm(false);
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-md mx-auto py-8 sm:py-12">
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
              ? 'Create an operator account with Email/Password or Google to save detection history, manage alerts, and sync ESP32-S3 settings.'
              : 'Authenticate to access your protected rider safety dashboard, saved detection history, and exported reports.'}
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800"
          >
            <AlertCircle className="w-4 h-4 text-red-600 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {notice && (
          <div
            role="status"
            className="flex items-start gap-2.5 p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-sm text-emerald-900"
          >
            <CheckCircle2 className="w-4 h-4 text-emerald-600 mt-0.5 shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        <form onSubmit={handleEmailSubmit} className="space-y-4" noValidate>
          {isRegister && (
            <div className="space-y-1">
              <label htmlFor="auth-name" className="block text-xs font-semibold text-slate-700">
                {a.fullName || 'Full Name'}
              </label>
              <input
                id="auth-name"
                type="text"
                autoComplete="name"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Rajesh Patil"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              />
            </div>
          )}

          <div className="space-y-1">
            <label htmlFor="auth-email" className="block text-xs font-semibold text-slate-700">
              {a.email || 'Email Address'}
            </label>
            <input
              id="auth-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="operator@example.com"
              className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="auth-password" className="block text-xs font-semibold text-slate-700">
              {a.password || 'Password'}
            </label>
            <div className="relative">
              <input
                id="auth-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete={isRegister ? 'new-password' : 'current-password'}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 6 characters"
                className="w-full pl-3.5 pr-10 py-2.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="p-1.5 text-slate-400 hover:text-slate-700 absolute right-2 top-1/2 -translate-y-1/2"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {isRegister && (
            <div className="space-y-1">
              <label
                htmlFor="auth-confirm-password"
                className="block text-xs font-semibold text-slate-700"
              >
                {a.confirmPassword || 'Confirm Password'}
              </label>
              <input
                id="auth-confirm-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter your password"
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
              />
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-60 transition-colors"
          >
            {busy ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Mail className="w-4 h-4 shrink-0" />
            )}
            {isRegister ? a.registerEmail || 'Create Account' : a.signInEmail || 'Sign in with Email'}
          </button>
        </form>

        <div className="relative flex items-center py-0.5">
          <div className="flex-1 border-t border-slate-200" />
          <span className="px-3 text-[11px] font-medium uppercase tracking-wide text-slate-400">
            {a.orDivider || 'or'}
          </span>
          <div className="flex-1 border-t border-slate-200" />
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={handleGoogleAuth}
          className="w-full flex items-center justify-center gap-3 px-4 py-2.5 rounded-lg border border-slate-300 bg-white text-slate-900 text-sm font-semibold hover:bg-slate-50 disabled:opacity-60 transition-colors"
        >
          <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="currentColor"
              d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81Z"
            />
          </svg>
          {busy
            ? 'Please wait…'
            : isRegister
              ? a.registerGoogle
              : a.signInGoogle}
        </button>

        {showRedirectRetry && (
          <button
            type="button"
            disabled={busy}
            onClick={handleGoogleRedirect}
            className="w-full text-center text-xs font-medium text-sky-700 hover:text-sky-900 underline underline-offset-2 disabled:opacity-50"
          >
            Continue with Google redirect sign-in instead
          </button>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs">
          <button
            type="button"
            onClick={() => {
              setShowForgotForm((v) => !v);
              setResetEmail((prev) => prev || email);
              setError(null);
            }}
            className="text-slate-600 hover:text-slate-900 underline underline-offset-2"
          >
            {a.forgot}
          </button>
          <button
            type="button"
            onClick={() => {
              setError(null);
              setNotice(null);
              onNavigate(isRegister ? 'login' : 'register');
            }}
            className="font-semibold text-slate-900 hover:underline underline-offset-2"
          >
            {isRegister ? 'Already have an account? Sign in' : 'New operator? Create account'}
          </button>
        </div>

        {showForgotForm && (
          <form
            onSubmit={handlePasswordReset}
            className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-3"
          >
            <p className="text-xs text-slate-700 leading-relaxed">
              Enter your email address to receive a Firebase password reset link (Google-only
              accounts can reset passwords at myaccount.google.com).
            </p>
            <div className="flex items-center gap-2">
              <input
                type="email"
                required
                value={resetEmail}
                onChange={(e) => setResetEmail(e.target.value)}
                placeholder="operator@example.com"
                className="flex-1 min-w-0 px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white text-slate-900"
              />
              <button
                type="submit"
                disabled={busy}
                className="px-3.5 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap"
              >
                {a.sendReset || 'Send Reset Link'}
              </button>
            </div>
          </form>
        )}

        <div className="border-t border-slate-200 pt-4 space-y-2 text-xs text-slate-600">
          <div className="flex items-start gap-2">
            <Lock className="w-3.5 h-3.5 text-slate-500 mt-0.5 shrink-0" />
            <span>
              Protected by Firebase Authentication and owner-scoped Firestore security rules. No
              rider faces or personal identities are stored.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
