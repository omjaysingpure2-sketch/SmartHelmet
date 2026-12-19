import { useEffect, useState } from 'react';
import { Check, Copy, LogOut, Save, Send, Shield, Users, Volume2 } from 'lucide-react';
import {
  FASTAPI_YOLO_PY,
  REQUIREMENTS_TXT,
  WINDOWS_SETUP_GUIDE,
  YOLO_TRAINING_GUIDE,
} from '../lib/codeArtifacts';
import { getVoicePhrase, I18N, LANGUAGE_LABELS } from '../lib/i18n';
import { listAllUsersAdmin, submitFeedbackMessage } from '../lib/firestoreService';
import {
  getStoredVoiceVolume,
  getVoiceAvailability,
  persistVoiceVolume,
  speakAlert,
} from '../lib/voiceAndGps';
import type { AppLanguage, UserProfileData, UserSettingsData } from '../types/detection';

/* =================== 12. USER PROFILE (+ ADMIN PANEL) =================== */
export function ProfilePage({
  profile,
  onSaveProfile,
  onSignOut,
}: {
  profile: UserProfileData;
  onSaveProfile: (patch: { displayName: string; organization: string; siteLabel: string }) => Promise<void>;
  onSignOut: () => Promise<void>;
}) {
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [organization, setOrganization] = useState(profile.organization);
  const [siteLabel, setSiteLabel] = useState(profile.siteLabel);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [adminUsers, setAdminUsers] = useState<UserProfileData[]>([]);
  const [loadingAdmin, setLoadingAdmin] = useState(false);

  useEffect(() => {
    setDisplayName(profile.displayName);
    setOrganization(profile.organization);
    setSiteLabel(profile.siteLabel);
  }, [profile]);

  useEffect(() => {
    if (profile.role !== 'admin') return;
    setLoadingAdmin(true);
    listAllUsersAdmin()
      .then((rows) => setAdminUsers(rows))
      .catch(() => setAdminUsers([]))
      .finally(() => setLoadingAdmin(false));
  }, [profile.role]);

  const handleSave = async () => {
    setSaving(true);
    setSavedMsg(null);
    try {
      await onSaveProfile({ displayName, organization, siteLabel });
      setSavedMsg('Profile updated.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-8 max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <img
            src="/src/assets/images/operator_avatar_1797684093547.jpg"
            alt="Operator profile portrait"
            referrerPolicy="no-referrer"
            className="w-14 h-14 rounded-full object-cover border border-slate-200"
          />
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900 tracking-tight">
              {profile.displayName}
            </h1>
            <p className="text-sm text-slate-600">
              {profile.email}
              <span className="mx-2 text-slate-300" aria-hidden="true">·</span>
              <span className="capitalize font-medium text-slate-900">{profile.role}</span>
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onSignOut}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold border border-slate-300 rounded-lg text-slate-800 bg-white hover:bg-slate-50"
        >
          <LogOut className="w-4 h-4" />
          Sign Out
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <h2 className="text-base font-semibold text-slate-900">Account Details</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Display Name</label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Organization / College</label>
            <input
              type="text"
              value={organization}
              onChange={(e) => setOrganization(e.target.value)}
              placeholder="e.g. Campus Traffic Safety Lab"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-slate-700 mb-1">Monitoring Site Label</label>
            <input
              type="text"
              value={siteLabel}
              onChange={(e) => setSiteLabel(e.target.value)}
              placeholder="e.g. North Gate Two-Wheeler Checkpoint"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
        </div>
        <div className="flex items-center gap-3 pt-1">
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-60"
          >
            <Save className="w-4 h-4" />
            {saving ? 'Saving…' : 'Save Profile'}
          </button>
          {savedMsg && <span className="text-xs font-medium text-emerald-700">{savedMsg}</span>}
        </div>
      </div>

      {profile.role === 'admin' && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
            <Users className="w-4 h-4 text-slate-600" />
            <h2 className="text-sm font-semibold text-slate-900">Admin Directory — Registered Users</h2>
          </div>
          {loadingAdmin ? (
            <div className="p-6 text-xs text-slate-500">Loading users…</div>
          ) : adminUsers.length === 0 ? (
            <div className="p-6 text-xs text-slate-500">No additional users registered yet.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-xs text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">Name</th>
                    <th className="px-4 py-2.5 font-medium">Email</th>
                    <th className="px-4 py-2.5 font-medium">Site</th>
                    <th className="px-4 py-2.5 font-medium">Role</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {adminUsers.map((u) => (
                    <tr key={u.uid}>
                      <td className="px-4 py-2.5 font-medium text-slate-900">{u.displayName}</td>
                      <td className="px-4 py-2.5 text-xs text-slate-600">{u.email}</td>
                      <td className="px-4 py-2.5 text-xs text-slate-600">{u.siteLabel || '—'}</td>
                      <td className="px-4 py-2.5 text-xs font-mono capitalize text-slate-800">{u.role}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* =================== 15. SETTINGS =================== */
export function SettingsPage({
  settings,
  onSaveSettings,
}: {
  settings: UserSettingsData;
  onSaveSettings: (next: UserSettingsData) => Promise<void>;
}) {
  const [draft, setDraft] = useState<UserSettingsData>(settings);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [voiceTestMsg, setVoiceTestMsg] = useState<string | null>(null);
  const [voiceVolume, setVoiceVolume] = useState<number>(() => getStoredVoiceVolume());
  const t = I18N[draft.language || 'en'];

  useEffect(() => setDraft(settings), [settings]);

  const handleSave = async () => {
    setSaving(true);
    setSavedMsg(null);
    try {
      await onSaveSettings(draft);
      setSavedMsg(I18N[draft.language || 'en'].settings.saved);
    } finally {
      setSaving(false);
    }
  };

  const handleTestVoice = (overrideLang?: AppLanguage) => {
    const targetLang = overrideLang || draft.language || 'en';
    const info = getVoiceAvailability(targetLang);
    if (!info.supported) {
      setVoiceTestMsg('Text-to-speech is not supported by this browser.');
      return;
    }
    const phrase = getVoicePhrase(targetLang, 'warning', 'no_helmet');
    const res = speakAlert({
      text: phrase,
      alertKey: `test:${targetLang}:${Date.now()}`,
      language: targetLang,
      enabled: true,
      cooldownMs: 0,
      volume: voiceVolume,
    });
    if (!res.spoken) {
      setVoiceTestMsg(`Voice unavailable (${res.reason || 'unknown'}).`);
    } else if (!info.exactMatch) {
      setVoiceTestMsg(
        `[${targetLang.toUpperCase()}] No native ${info.targetTag} voice installed on this device; spoke using fallback voice.`
      );
    } else {
      setVoiceTestMsg(
        `[${targetLang.toUpperCase()}] Playing preview with ${info.voiceName || info.targetTag}.`
      );
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
          {t.settings.title}
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Adjust confidence gating, evidence capture, live polling interval, and alert behavior.
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label htmlFor="conf-slider" className="text-sm font-semibold text-slate-900">
              Minimum Confidence Threshold
            </label>
            <span className="text-sm font-mono font-semibold text-slate-900 tabular-nums">
              {draft.confidenceThreshold}%
            </span>
          </div>
          <input
            id="conf-slider"
            type="range"
            min={35}
            max={95}
            step={5}
            value={draft.confidenceThreshold}
            onChange={(e) => setDraft({ ...draft, confidenceThreshold: Number(e.target.value) })}
            className="w-full accent-slate-900"
          />
          <p className="text-xs text-slate-500 mt-1">
            Any rider prediction below this score is shown as Uncertain (Yellow) and keeps ESP32-S3
            LEDs OFF instead of reporting a false violation.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="interval-select" className="block text-sm font-semibold text-slate-900 mb-1.5">
              Live Auto-Scan Interval
            </label>
            <select
              id="interval-select"
              value={draft.autoAnalyzeIntervalSec}
              onChange={(e) => setDraft({ ...draft, autoAnalyzeIntervalSec: Number(e.target.value) })}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value={3}>Every 3 seconds</option>
              <option value={5}>Every 5 seconds (Recommended)</option>
              <option value={8}>Every 8 seconds</option>
              <option value={12}>Every 12 seconds</option>
            </select>
          </div>

          <div>
            <label htmlFor="lang-select" className="block text-sm font-semibold text-slate-900 mb-1.5">
              {t.settings.language}
            </label>
            <select
              id="lang-select"
              value={draft.language || 'en'}
              onChange={(e) => {
                setVoiceTestMsg(null);
                setDraft({ ...draft, language: e.target.value as AppLanguage });
              }}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {(Object.keys(LANGUAGE_LABELS) as AppLanguage[]).map((code) => (
                <option key={code} value={code}>
                  {LANGUAGE_LABELS[code]}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-3 pt-2 border-t border-slate-100">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <label className="flex items-start gap-3 cursor-pointer flex-1 min-w-[220px]">
              <input
                type="checkbox"
                checked={draft.voiceAlertsEnabled}
                onChange={(e) => setDraft({ ...draft, voiceAlertsEnabled: e.target.checked })}
                className="mt-1 w-4 h-4 rounded border-slate-300 text-slate-900"
              />
              <div>
                <div className="text-sm font-medium text-slate-900">{t.settings.voiceAlerts}</div>
                <div className="text-xs text-slate-500">
                  Announces actual helmet, triple-riding, ANPR plate, and activity verdicts in your selected language.
                </div>
                {voiceTestMsg && (
                  <div className="text-xs text-amber-700 font-medium mt-1">{voiceTestMsg}</div>
                )}
              </div>
            </label>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => handleTestVoice()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg text-slate-800 bg-white hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Volume2 className="w-3.5 h-3.5" />
                {t.settings.testVoice}
              </button>
              {(['en', 'hi', 'mr'] as AppLanguage[]).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => handleTestVoice(code)}
                  title={`Test ${LANGUAGE_LABELS[code]} violation voice`}
                  className="px-2 py-1.5 text-[11px] font-mono font-semibold border border-slate-300 rounded-lg text-slate-700 bg-white hover:bg-slate-50 uppercase whitespace-nowrap shrink-0"
                >
                  {code}
                </button>
              ))}
            </div>
          </div>

          <div className="pl-7 pt-1 max-w-sm">
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="voice-volume-slider" className="text-xs font-medium text-slate-700">
                Assistant Voice Volume
              </label>
              <span className="text-xs font-mono font-semibold text-slate-900 tabular-nums">
                {Math.round(voiceVolume * 100)}%
              </span>
            </div>
            <input
              id="voice-volume-slider"
              type="range"
              min={0.1}
              max={1}
              step={0.1}
              value={voiceVolume}
              onChange={(e) => {
                const next = Number(e.target.value);
                setVoiceVolume(next);
                persistVoiceVolume(next);
              }}
              className="w-full accent-slate-900"
            />
          </div>

          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.gpsEnabled}
              onChange={(e) => setDraft({ ...draft, gpsEnabled: e.target.checked })}
              className="mt-1 w-4 h-4 rounded border-slate-300 text-slate-900"
            />
            <div>
              <div className="text-sm font-medium text-slate-900">{t.settings.gps}</div>
              <div className="text-xs text-slate-500">
                Captures device latitude/longitude only when an actual violation occurs (requires permission).
              </div>
            </div>
          </label>

          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.captureEvidence}
              onChange={(e) => setDraft({ ...draft, captureEvidence: e.target.checked })}
              className="mt-1 w-4 h-4 rounded border-slate-300 text-slate-900"
            />
            <div>
              <div className="text-sm font-medium text-slate-900">Capture evidence snapshots</div>
              <div className="text-xs text-slate-500">
                Save frame images on the server disk so you can review or delete them inside Detection History.
              </div>
            </div>
          </label>

          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.autoSaveDetections}
              onChange={(e) => setDraft({ ...draft, autoSaveDetections: e.target.checked })}
              className="mt-1 w-4 h-4 rounded border-slate-300 text-slate-900"
            />
            <div>
              <div className="text-sm font-medium text-slate-900">Auto-save detection events</div>
              <div className="text-xs text-slate-500">
                Automatically persist live, image, and video analysis summaries to Firestore.
              </div>
            </div>
          </label>

          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={draft.browserNotifications}
              onChange={(e) => setDraft({ ...draft, browserNotifications: e.target.checked })}
              className="mt-1 w-4 h-4 rounded border-slate-300 text-slate-900"
            />
            <div>
              <div className="text-sm font-medium text-slate-900">Browser violation notifications</div>
              <div className="text-xs text-slate-500">
                Trigger desktop alerts when a no-helmet or triple-riding violation is detected (requires permission).
              </div>
            </div>
          </label>
        </div>

        <div className="flex items-center gap-3 pt-2">
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-60"
          >
            <Save className="w-4 h-4" />
            {saving ? '…' : t.settings.save}
          </button>
          {savedMsg && <span className="text-xs font-medium text-emerald-700">{savedMsg}</span>}
        </div>
      </div>
    </div>
  );
}

/* =================== 13. ABOUT PROJECT + ARCHITECTURE + CODE =================== */
export function AboutPage() {
  const [tab, setTab] = useState<'fastapi' | 'requirements' | 'train' | 'windows'>('fastapi');
  const [copied, setCopied] = useState(false);

  const codeMap = {
    fastapi: { title: 'Python FastAPI + YOLO Reference (main.py)', body: FASTAPI_YOLO_PY },
    requirements: { title: 'requirements.txt', body: REQUIREMENTS_TXT },
    train: { title: 'Custom YOLO Training Guide', body: YOLO_TRAINING_GUIDE },
    windows: { title: 'Windows Laptop Setup Guide', body: WINDOWS_SETUP_GUIDE },
  };

  const copyActive = async () => {
    await navigator.clipboard.writeText(codeMap[tab].body);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="space-y-8">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        <div className="lg:col-span-7 space-y-4">
          <div className="inline-flex items-center gap-2 text-xs font-medium text-slate-600">
            <Shield className="w-4 h-4 text-slate-900" />
            Engineering Project & Hackathon Documentation
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
            About HelmGuard AI
          </h1>
          <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
            An end-to-end Smart Helmet Detection and Rider Safety Monitoring System combining
            real-time computer vision, person-to-vehicle triple-riding association, cloud detection
            history via Firebase Firestore, and Wi-Fi ESP32-S3 visual LED alerts without a buzzer.
          </p>
          <ul className="space-y-1.5 text-sm text-slate-700 list-disc pl-5">
            <li>Laptop integrated webcam priority with mobile front/rear camera switching.</li>
            <li>Independent JPG/PNG/WEBP image uploads and MP4/WebM video analysis.</li>
            <li>Confidence-gated detection prevents false violation reports on unclear frames.</li>
            <li>No facial recognition or personal rider identity storage.</li>
          </ul>
        </div>

        <div className="lg:col-span-5">
          <img
            src="/src/assets/images/rider_helmet_ref_1797684094853.jpg"
            alt="Scooter rider wearing a protective matte charcoal full-face helmet"
            referrerPolicy="no-referrer"
            className="w-full h-full min-h-[220px] object-cover rounded-xl border border-slate-200"
          />
        </div>
      </div>

      {/* System Architecture Diagram */}
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <h2 className="text-base font-semibold text-slate-900">System Architecture Flow</h2>
        <div className="overflow-x-auto">
          <svg viewBox="0 0 860 150" className="w-full min-w-[640px] h-auto" role="img" aria-label="System architecture diagram">
            {[
              { x: 10, label: 'Laptop / Mobile', sub: 'Webcam · Upload' },
              { x: 185, label: 'React + Vite UI', sub: 'Bounding Boxes' },
              { x: 360, label: 'AI Server API', sub: 'Express / Vision' },
              { x: 535, label: 'Firebase Cloud', sub: 'Auth · Firestore' },
              { x: 710, label: 'ESP32-S3 LED', sub: 'Green / Red Wi-Fi' },
            ].map((node, i) => (
              <g key={node.label}>
                <rect x={node.x} y="30" width="140" height="84" rx="10" fill={i === 4 ? '#0F172A' : '#F8FAFC'} stroke="#CBD5E1" strokeWidth="1.5" />
                <text x={node.x + 70} y="66" textAnchor="middle" fontSize="13" fontWeight="700" fill={i === 4 ? '#FFFFFF' : '#0F172A'}>
                  {node.label}
                </text>
                <text x={node.x + 70} y="88" textAnchor="middle" fontSize="11" fill={i === 4 ? '#CBD5E1' : '#475569'}>
                  {node.sub}
                </text>
                {i < 4 && (
                  <line x1={node.x + 142} y1="72" x2={node.x + 173} y2="72" stroke="#0F172A" strokeWidth="2" markerEnd="url(#arrow)" />
                )}
              </g>
            ))}
            <defs>
              <marker id="arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                <path d="M0,0 L8,4 L0,8 Z" fill="#0F172A" />
              </marker>
            </defs>
          </svg>
        </div>
      </div>

      {/* Reference Code & Setup Tabs */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['fastapi', 'FastAPI + YOLO'],
                ['requirements', 'requirements.txt'],
                ['train', 'YOLO Training'],
                ['windows', 'Windows Setup'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                  tab === key ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={copyActive}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg text-slate-800 hover:bg-slate-50"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
        <pre className="p-5 bg-slate-950 text-slate-100 text-xs font-mono leading-relaxed overflow-x-auto max-h-[380px]">
          {codeMap[tab].body}
        </pre>
      </div>
    </div>
  );
}

/* =================== 14. CONTACT PAGE =================== */
export function ContactPage({
  userId,
  defaultName,
  defaultEmail,
}: {
  userId: string | null;
  defaultName: string;
  defaultEmail: string;
}) {
  const [name, setName] = useState(defaultName);
  const [email, setEmail] = useState(defaultEmail);
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userId) {
      setStatus({ type: 'err', text: 'Please sign in first to submit a message securely.' });
      return;
    }
    if (!name.trim() || !email.trim() || !subject.trim() || !message.trim()) {
      setStatus({ type: 'err', text: 'Please complete all fields before submitting.' });
      return;
    }
    setBusy(true);
    setStatus(null);
    try {
      await submitFeedbackMessage({
        ownerId: userId,
        name,
        email,
        subject,
        message,
      });
      setSubject('');
      setMessage('');
      setStatus({ type: 'ok', text: 'Your message has been saved successfully.' });
    } catch (err) {
      setStatus({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to send message.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
          Contact & Feedback
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Submit questions about camera setup, ESP32-S3 wiring, or safety reporting.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Email Address</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Subject</label>
          <input
            type="text"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="e.g. ESP32-S3 Wi-Fi polling question"
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Message</label>
          <textarea
            rows={5}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Describe your question or issue…"
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg resize-y"
          />
        </div>

        {status && (
          <p className={`text-xs font-medium ${status.type === 'ok' ? 'text-emerald-700' : 'text-red-700'}`}>
            {status.text}
          </p>
        )}

        <button
          type="submit"
          disabled={busy}
          className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-60"
        >
          <Send className="w-4 h-4" />
          {busy ? 'Sending…' : 'Send Message'}
        </button>
      </form>
    </div>
  );
}
