import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  BarChart3,
  Bell,
  Camera,
  Cpu,
  FileVideo,
  History,
  Home,
  ImageUp,
  Info,
  LayoutDashboard,
  LifeBuoy,
  Mail,
  Menu,
  Mic,
  MicOff,
  Settings,
  Shield,
  User as UserIcon,
  X,
} from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import {
  auth,
  completeGoogleRedirectSignIn,
  mapFirebaseAuthError,
  refreshAuthUser,
  resendVerificationEmail,
  signOutUser,
  testFirestoreConnection,
} from './lib/firebase';
import {
  clearAllDetectionRecords,
  createNotificationRecord,
  deleteDetectionRecord,
  deleteNotificationRecord,
  ensureUserProfile,
  isVerifiedAdminEmail,
  loadHardwareConfig,
  loadUserSettings,
  markNotificationRead,
  saveDetectionRecord,
  saveHardwareConfig,
  saveUserSettings,
  subscribeDetections,
  subscribeNotifications,
  updateDetectionReview,
  updateUserProfile,
} from './lib/firestoreService';
import { AuthPage } from './pages/AuthPages';
import { DashboardPage } from './pages/DashboardPage';
import { HardwarePage } from './pages/HardwarePage';
import { HistoryPage } from './pages/HistoryPage';
import { HomePage, type AppPage } from './pages/HomePage';
import { ImageDetectionPage } from './pages/ImageDetectionPage';
import { LiveDetectionPage } from './pages/LiveDetectionPage';
import { NotificationsPage } from './pages/NotificationsPage';
import { AboutPage, ContactPage, ProfilePage, SettingsPage } from './pages/ProfileSettingsPages';
import { ReportsPage } from './pages/ReportsPage';
import { SafetyAssistantPage } from './pages/SafetyAssistantPage';
import { VideoDetectionPage } from './pages/VideoDetectionPage';
import { getStoredLanguage, I18N, persistLanguage } from './lib/i18n';
import { safeApiFetch } from './lib/apiClient';
import { ASSISTANT_RESPONSES, speakAlert } from './lib/voiceAndGps';
import {
  isSpeechRecognitionSupported,
  startVoiceCommandListener,
  type VoiceCommandAction,
} from './lib/voiceAssistant';
import type {
  AppLanguage,
  DetectionAnalysisResult,
  HardwareConfigData,
  HardwareState,
  LedCommand,
  ModelStatusResponse,
  NotificationRecord,
  NotificationType,
  StoredDetectionRecord,
  UserProfileData,
  UserSettingsData,
} from './types/detection';

const DEFAULT_SETTINGS: UserSettingsData = {
  ownerId: 'guest',
  confidenceThreshold: 60,
  captureEvidence: true,
  autoSaveDetections: true,
  autoAnalyzeIntervalSec: 5,
  browserNotifications: false,
  voiceAlertsEnabled: false,
  gpsEnabled: false,
  language: getStoredLanguage(),
};

const DEFAULT_HW_CONFIG: HardwareConfigData = {
  ownerId: 'guest',
  deviceName: 'ESP32-S3 Safety Beacon',
  deviceIp: '',
  communicationMode: 'http_poll',
  autoSyncAlerts: true,
};

const NAV_ITEMS: Array<{ id: AppPage; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'live', label: 'Live Detection', icon: Camera },
  { id: 'image', label: 'Image Detection', icon: ImageUp },
  { id: 'video', label: 'Video Detection', icon: FileVideo },
  { id: 'history', label: 'History', icon: History },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'reports', label: 'Reports', icon: BarChart3 },
  { id: 'safety', label: 'Safety Assistant', icon: LifeBuoy },
  { id: 'hardware', label: 'Hardware (ESP32)', icon: Cpu },
  { id: 'profile', label: 'Profile', icon: UserIcon },
  { id: 'settings', label: 'Settings', icon: Settings },
  { id: 'about', label: 'About & Code', icon: Info },
  { id: 'contact', label: 'Contact', icon: Mail },
];

export default function App() {
  const [page, setPage] = useState<AppPage>('home');
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [authReady, setAuthReady] = useState(false);
  const [fbUser, setFbUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfileData | null>(null);

  const [detections, setDetections] = useState<StoredDetectionRecord[]>([]);
  const [detectionsLoading, setDetectionsLoading] = useState(false);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [settings, setSettings] = useState<UserSettingsData>(DEFAULT_SETTINGS);
  const [hwConfig, setHwConfig] = useState<HardwareConfigData>(DEFAULT_HW_CONFIG);
  const [hardware, setHardware] = useState<HardwareState | null>(null);
  const [modelStatus, setModelStatus] = useState<ModelStatusResponse | null>(null);
  const lastSentLedRef = useRef<LedCommand | null>(null);
  const voiceStopRef = useRef<(() => void) | null>(null);
  const voiceAutoClearRef = useRef<number | null>(null);
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceStatusMsg, setVoiceStatusMsg] = useState<string | null>(null);
  const [voiceErrorMsg, setVoiceErrorMsg] = useState<string | null>(null);
  const [voiceAction, setVoiceAction] = useState<{
    id: number;
    type: 'start_scan' | 'stop_scan' | 'scan_again';
  } | null>(null);
  const [gmpQuotaExceeded, setGmpQuotaExceeded] = useState(false);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyMsg, setVerifyMsg] = useState<string | null>(null);
  const [emailVerifiedOverride, setEmailVerifiedOverride] = useState<boolean | null>(null);

  useEffect(() => {
    const onQuotaExceeded = () => setGmpQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  // Boot check: Firestore connection + AI model status + ESP32-S3 status
  const refreshHardwareStatus = useCallback(async () => {
    try {
      const data = await safeApiFetch<HardwareState>('/api/hardware/status');
      setHardware(data);
    } catch {
      // Leave current state unchanged on transient network error
    }
  }, []);

  useEffect(() => {
    testFirestoreConnection();
    safeApiFetch<ModelStatusResponse>('/api/model/status')
      .then((d) => setModelStatus(d))
      .catch((err) =>
        setModelStatus({
          available: false,
          engine: 'Express Vision Server',
          model: 'unavailable',
          defaultConfidenceThreshold: 60,
          supportedModes: [],
          message:
            err instanceof Error
              ? err.message
              : 'Unable to reach AI detection backend.',
        })
      );
    refreshHardwareStatus();
  }, [refreshHardwareStatus]);

  // Firebase Auth listener + handle returning Google redirect sign-in
  useEffect(() => {
    completeGoogleRedirectSignIn().catch((err) => {
      console.error('Google redirect sign-in error:', err);
    });
    const unsub = onAuthStateChanged(auth, async (user) => {
      setEmailVerifiedOverride(null);
      setFbUser(user);
      if (user) {
        try {
          const [prof, userCfg, hw] = await Promise.all([
            ensureUserProfile({
              uid: user.uid,
              displayName: user.displayName,
              email: user.email,
              emailVerified: user.emailVerified,
            }),
            loadUserSettings(user.uid),
            loadHardwareConfig(user.uid),
          ]);
          setProfile(prof);
          setSettings(userCfg);
          setHwConfig(hw);
        } catch (err) {
          console.error('Failed to load user workspace data:', err);
        }
      } else {
        setProfile(null);
        setDetections([]);
        setNotifications([]);
        setSettings(DEFAULT_SETTINGS);
        setHwConfig(DEFAULT_HW_CONFIG);
      }
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // Firestore real-time listeners (strictly gated on authReady + uid)
  useEffect(() => {
    if (!authReady || !fbUser) return;
    const isAdmin =
      profile?.role === 'admin' || isVerifiedAdminEmail(fbUser.email, fbUser.emailVerified);
    setDetectionsLoading(true);
    const unsubDet = subscribeDetections(fbUser.uid, isAdmin, (rows) => {
      setDetections(rows);
      setDetectionsLoading(false);
    });
    const unsubNtf = subscribeNotifications(fbUser.uid, (rows) => {
      setNotifications(rows);
    });
    return () => {
      unsubDet();
      unsubNtf();
    };
  }, [authReady, fbUser, profile?.role]);

  const sendHardwareCommand = useCallback(
    async (state: LedCommand, message: string) => {
      try {
        const data = await safeApiFetch<{ state?: HardwareState }>('/api/hardware/alert', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            state,
            message,
            deviceIp: hwConfig.deviceIp,
            communicationMode: hwConfig.communicationMode,
          }),
        });
        if (data?.state) setHardware(data.state);
      } catch {
        // Handled silently; Hardware page shows offline state
      }
    },
    [hwConfig.communicationMode, hwConfig.deviceIp]
  );

  const pushNotification = useCallback(
    async (type: NotificationType, title: string, message: string) => {
      const severity: NotificationRecord['severity'] =
        type === 'helmet_safe' || type === 'hardware_connected'
          ? 'safe'
          : type === 'no_helmet' || type === 'triple_riding' || type === 'violation_saved' || type === 'ai_error' || type === 'camera_error'
            ? 'warning'
            : type === 'uncertain' || type === 'hardware_disconnected'
              ? 'uncertain'
              : 'info';

      if (settings.browserNotifications && typeof Notification !== 'undefined' && Notification.permission === 'granted' && severity === 'warning') {
        try {
          new Notification(title, { body: message });
        } catch {
          // Ignore sandbox notification restriction
        }
      }

      if (fbUser) {
        try {
          await createNotificationRecord({
            ownerId: fbUser.uid,
            type,
            title,
            message,
            severity,
          });
        } catch {
          // Keep UI resilient
        }
      } else {
        setNotifications((prev) => [
          {
            id: `local-${Date.now()}`,
            ownerId: 'guest',
            type,
            title,
            message,
            severity,
            read: false,
            timestampIso: new Date().toISOString(),
          },
          ...prev.slice(0, 49),
        ]);
      }
    },
    [fbUser, settings.browserNotifications]
  );

  const handleDetectionComplete = useCallback(
    async (
      result: DetectionAnalysisResult,
      options?: { skipDuplicateSave?: boolean }
    ) => {
      if (
        hwConfig.autoSyncAlerts &&
        !options?.skipDuplicateSave &&
        lastSentLedRef.current !== result.ledCommand
      ) {
        // Avoid sending repeated uncertain/no-rider or identical commands unnecessarily.
        // Still transition WARNING -> UNCERTAIN/SAFE once so Red LED turns OFF promptly.
        if (result.ledCommand !== 'UNCERTAIN' || lastSentLedRef.current !== null) {
          lastSentLedRef.current = result.ledCommand;
          await sendHardwareCommand(result.ledCommand, result.message);
        }
      }

      if (options?.skipDuplicateSave) {
        return;
      }

      // Never log ordinary pedestrian-only scenes as violations; only log safe/warning/uncertain rider checks
      const shouldSave =
        settings.autoSaveDetections && result.overallStatus !== 'pedestrian_only';

      if (fbUser && shouldSave) {
        await saveDetectionRecord(fbUser.uid, result);
      } else if (!fbUser && shouldSave) {
        setDetections((prev) => [
          {
            id: result.detectionId,
            ownerId: 'guest',
            source: result.source,
            vehicleType: result.vehicleType,
            riderCount: result.riderCount,
            helmetCount: result.helmetCount,
            noHelmetCount: result.noHelmetCount,
            uncertainCount: result.uncertainCount,
            pedestriansIgnored: result.pedestriansIgnored,
            motorcycleCount: result.motorcycleCount,
            scooterCount: result.scooterCount,
            singleRidingCount: result.singleRidingCount,
            doubleRidingCount: result.doubleRidingCount,
            tripleRiding: result.tripleRiding,
            overallStatus: result.overallStatus,
            violationType: result.violationType,
            confidence: result.confidence,
            sceneQuality: result.sceneQuality,
            ledCommand: result.ledCommand,
            message: result.message,
            evidenceUrl: result.evidenceUrl,
            plateNumber: result.plateNumber,
            plateRecognized: result.plateRecognized,
            plateConfidence: result.plateConfidence,
            trackingId: result.trackingIds?.join(','),
            latitude: result.gps?.latitude ?? undefined,
            longitude: result.gps?.longitude ?? undefined,
            locationStatus: result.gps?.statusMessage,
            timestampIso: result.timestampIso,
          },
          ...prev.slice(0, 49),
        ]);
      }

      const plateSuffix =
        result.plateRecognized && result.plateNumber
          ? ` · Plate: ${result.plateNumber}`
          : '';

      if (result.overallStatus === 'safe') {
        await pushNotification('helmet_safe', 'Helmet Detected', result.message);
      } else if (result.tripleRiding && result.noHelmetCount > 0) {
        await pushNotification(
          'triple_riding',
          'Multiple Safety Violations',
          `${result.message}${plateSuffix}`
        );
      } else if (result.tripleRiding) {
        await pushNotification(
          'triple_riding',
          'Triple Riding Violation',
          `${result.message}${plateSuffix}`
        );
      } else if (result.noHelmetCount > 0) {
        await pushNotification(
          'no_helmet',
          'Helmet Violation Detected',
          `${result.message}${plateSuffix}`
        );
      } else if (result.overallStatus === 'uncertain') {
        await pushNotification('uncertain', 'Detection Uncertain', result.message);
      }
    },
    [fbUser, hwConfig.autoSyncAlerts, pushNotification, sendHardwareCommand, settings.autoSaveDetections]
  );

  const navigate = (target: AppPage) => {
    setPage(target);
    setSidebarOpen(false);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  const t = I18N[settings.language || 'en'];
  const unreadCount = notifications.filter((n) => !n.read).length;
  const requiresAuth = ['dashboard', 'profile', 'settings'].includes(page) && !fbUser && authReady;

  const handleChangeLanguage = useCallback(
    (lang: AppLanguage) => {
      persistLanguage(lang);
      setSettings((prev) => {
        const next = { ...prev, language: lang };
        if (fbUser) {
          saveUserSettings({ ...next, ownerId: fbUser.uid }).catch(() => {});
        }
        return next;
      });
    },
    [fbUser]
  );

  const handleToggleVoice = useCallback(() => {
    setSettings((prev) => {
      const next = { ...prev, voiceAlertsEnabled: !prev.voiceAlertsEnabled };
      if (fbUser) {
        saveUserSettings({ ...next, ownerId: fbUser.uid }).catch(() => {});
      }
      return next;
    });
  }, [fbUser]);

  const setVoiceEnabledExplicit = useCallback(
    (enabled: boolean) => {
      setSettings((prev) => {
        const next = { ...prev, voiceAlertsEnabled: enabled };
        if (fbUser) {
          saveUserSettings({ ...next, ownerId: fbUser.uid }).catch(() => {});
        }
        return next;
      });
    },
    [fbUser]
  );

  const scheduleVoiceBannerClear = useCallback((ms = 5500) => {
    if (voiceAutoClearRef.current !== null) {
      window.clearTimeout(voiceAutoClearRef.current);
    }
    voiceAutoClearRef.current = window.setTimeout(() => {
      setVoiceStatusMsg(null);
      voiceAutoClearRef.current = null;
    }, ms);
  }, []);

  const speakAssistantReply = useCallback(
    (text: string, lang: AppLanguage, forceEnabled?: boolean) => {
      const shouldSpeak = forceEnabled ?? settings.voiceAlertsEnabled;
      if (!shouldSpeak) return;
      speakAlert({
        text,
        alertKey: `assistant:${lang}:${text}`,
        language: lang,
        enabled: true,
        cooldownMs: 300,
      });
    },
    [settings.voiceAlertsEnabled]
  );

  const handleVoiceCommand = useCallback(
    (action: VoiceCommandAction) => {
      const lang: AppLanguage = settings.language || 'en';
      const r = ASSISTANT_RESPONSES[lang];

      switch (action) {
        case 'open_dashboard':
          setPage('dashboard');
          setSidebarOpen(false);
          setVoiceStatusMsg(r.openingDashboard);
          speakAssistantReply(r.openingDashboard, lang);
          break;
        case 'open_live':
          setPage('live');
          setSidebarOpen(false);
          setVoiceStatusMsg(r.openingLive);
          speakAssistantReply(r.openingLive, lang);
          break;
        case 'start_scan':
          setPage('live');
          setSidebarOpen(false);
          setVoiceStatusMsg(r.openingLive);
          setVoiceAction({ id: Date.now(), type: 'start_scan' });
          break;
        case 'stop_scan':
          setVoiceStatusMsg(r.cameraStopped);
          setVoiceAction({ id: Date.now(), type: 'stop_scan' });
          break;
        case 'scan_again':
          setPage('live');
          setSidebarOpen(false);
          setVoiceStatusMsg(r.scanning);
          setVoiceAction({ id: Date.now(), type: 'scan_again' });
          break;
        case 'open_history':
          setPage('history');
          setSidebarOpen(false);
          setVoiceStatusMsg(r.openingHistory);
          speakAssistantReply(r.openingHistory, lang);
          break;
        case 'open_reports':
          setPage('reports');
          setSidebarOpen(false);
          setVoiceStatusMsg(r.openingReports);
          speakAssistantReply(r.openingReports, lang);
          break;
        case 'open_settings':
          setPage('settings');
          setSidebarOpen(false);
          setVoiceStatusMsg(r.openingSettings);
          speakAssistantReply(r.openingSettings, lang);
          break;
        case 'lang_en':
          handleChangeLanguage('en');
          setVoiceStatusMsg(ASSISTANT_RESPONSES.en.switchedEn);
          speakAssistantReply(ASSISTANT_RESPONSES.en.switchedEn, 'en');
          break;
        case 'lang_hi':
          handleChangeLanguage('hi');
          setVoiceStatusMsg(ASSISTANT_RESPONSES.hi.switchedHi);
          speakAssistantReply(ASSISTANT_RESPONSES.hi.switchedHi, 'hi');
          break;
        case 'lang_mr':
          handleChangeLanguage('mr');
          setVoiceStatusMsg(ASSISTANT_RESPONSES.mr.switchedMr);
          speakAssistantReply(ASSISTANT_RESPONSES.mr.switchedMr, 'mr');
          break;
        case 'voice_on':
          setVoiceEnabledExplicit(true);
          setVoiceStatusMsg(r.voiceOn);
          speakAssistantReply(r.voiceOn, lang, true);
          break;
        case 'voice_off':
          setVoiceEnabledExplicit(false);
          setVoiceStatusMsg(r.voiceOff);
          break;
      }
      scheduleVoiceBannerClear(5000);
    },
    [
      handleChangeLanguage,
      scheduleVoiceBannerClear,
      setVoiceEnabledExplicit,
      settings.language,
      speakAssistantReply,
    ]
  );

  const handleToggleMic = useCallback(() => {
    setVoiceErrorMsg(null);
    if (voiceListening) {
      voiceStopRef.current?.();
      voiceStopRef.current = null;
      setVoiceListening(false);
      return;
    }

    if (!isSpeechRecognitionSupported()) {
      setVoiceErrorMsg(
        'Voice command recognition (Web Speech API) is not supported in this browser. Try Chrome on desktop or Android.'
      );
      return;
    }

    const lang: AppLanguage = settings.language || 'en';
    const listener = startVoiceCommandListener({
      language: lang,
      onStart: () => {
        setVoiceListening(true);
        setVoiceErrorMsg(null);
        setVoiceStatusMsg('Listening for voice command…');
      },
      onEnd: () => {
        setVoiceListening(false);
        voiceStopRef.current = null;
      },
      onResult: (transcript, action) => {
        if (!action) {
          const msg = `${ASSISTANT_RESPONSES[lang].unknownCommand} ("${transcript}")`;
          setVoiceStatusMsg(msg);
          speakAssistantReply(ASSISTANT_RESPONSES[lang].unknownCommand, lang);
          scheduleVoiceBannerClear(6000);
          return;
        }
        handleVoiceCommand(action);
      },
      onError: (message) => {
        setVoiceListening(false);
        setVoiceStatusMsg(null);
        setVoiceErrorMsg(message);
      },
    });
    if (listener.started) {
      voiceStopRef.current = listener.stop;
    }
  }, [handleVoiceCommand, scheduleVoiceBannerClear, settings.language, speakAssistantReply, voiceListening]);

  useEffect(() => {
    return () => {
      voiceStopRef.current?.();
      if (voiceAutoClearRef.current !== null) {
        window.clearTimeout(voiceAutoClearRef.current);
      }
    };
  }, []);

  const renderPage = () => {
    if (page === 'login') {
      return <AuthPage mode="login" language={settings.language} onNavigate={navigate} onSuccess={() => navigate('dashboard')} />;
    }
    if (page === 'register') {
      return <AuthPage mode="register" language={settings.language} onNavigate={navigate} onSuccess={() => navigate('dashboard')} />;
    }
    if (requiresAuth) {
      return (
        <AuthPage
          mode="login"
          language={settings.language}
          onNavigate={navigate}
          onSuccess={() => navigate(page === 'dashboard' ? 'dashboard' : page)}
        />
      );
    }

    switch (page) {
      case 'home':
        return <HomePage onNavigate={navigate} isSignedIn={Boolean(fbUser)} language={settings.language} />;
      case 'dashboard':
        return (
          <DashboardPage
            detections={detections}
            hardware={hardware}
            loading={detectionsLoading}
            language={settings.language}
            onNavigate={navigate}
          />
        );
      case 'live':
        return (
          <LiveDetectionPage
            settings={settings}
            hardware={hardware}
            modelStatus={modelStatus}
            onDetectionComplete={handleDetectionComplete}
            onErrorNotify={pushNotification}
            onNavigate={navigate}
            onToggleVoice={handleToggleVoice}
            onChangeLanguage={handleChangeLanguage}
            voiceAction={voiceAction}
          />
        );
      case 'image':
        return (
          <ImageDetectionPage
            settings={settings}
            onDetectionComplete={handleDetectionComplete}
            onErrorNotify={pushNotification}
          />
        );
      case 'video':
        return (
          <VideoDetectionPage
            settings={settings}
            onDetectionComplete={handleDetectionComplete}
            onErrorNotify={pushNotification}
          />
        );
      case 'history':
        return (
          <HistoryPage
            detections={detections}
            language={settings.language}
            reviewerName={profile?.displayName || fbUser?.email || 'Operator'}
            onDelete={async (id, evidenceUrl) => {
              if (fbUser) {
                await deleteDetectionRecord(id, evidenceUrl);
              } else {
                setDetections((prev) => prev.filter((d) => d.id !== id));
              }
            }}
            onClearAll={async () => {
              if (fbUser) {
                await clearAllDetectionRecords(detections);
              } else {
                setDetections([]);
              }
            }}
            onReview={async (id, patch) => {
              const reviewedBy = profile?.displayName || fbUser?.email || 'Operator';
              if (fbUser) {
                const updated = await updateDetectionReview(id, {
                  reviewStatus: patch.reviewStatus,
                  reviewNote: patch.reviewNote,
                  reviewedBy,
                });
                setDetections((prev) =>
                  prev.map((d) => (d.id === id ? { ...d, ...updated } : d))
                );
              } else {
                const reviewedAtIso = new Date().toISOString();
                setDetections((prev) =>
                  prev.map((d) =>
                    d.id === id
                      ? {
                          ...d,
                          reviewStatus: patch.reviewStatus,
                          reviewNote: patch.reviewNote,
                          reviewedBy,
                          reviewedAtIso,
                        }
                      : d
                  )
                );
              }
            }}
          />
        );
      case 'notifications':
        return (
          <NotificationsPage
            notifications={notifications}
            language={settings.language}
            onMarkRead={async (id) => {
              if (fbUser) {
                await markNotificationRead(id);
              } else {
                setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
              }
            }}
            onDelete={async (id) => {
              if (fbUser) {
                await deleteNotificationRecord(id);
              } else {
                setNotifications((prev) => prev.filter((n) => n.id !== id));
              }
            }}
            onClearAll={async () => {
              if (fbUser) {
                await Promise.all(notifications.map((n) => deleteNotificationRecord(n.id)));
              } else {
                setNotifications([]);
              }
            }}
          />
        );
      case 'reports':
        return <ReportsPage detections={detections} language={settings.language} onNavigate={navigate} />;
      case 'safety':
        return (
          <SafetyAssistantPage
            detections={detections}
            language={settings.language || 'en'}
            voiceAlertsEnabled={settings.voiceAlertsEnabled}
            onNavigate={navigate}
          />
        );
      case 'hardware':
        return (
          <HardwarePage
            config={hwConfig}
            hardware={hardware}
            language={settings.language}
            onSaveConfig={async (nextCfg) => {
              setHwConfig(nextCfg);
              if (fbUser) {
                await saveHardwareConfig({ ...nextCfg, ownerId: fbUser.uid });
              }
              try {
                const updated = await safeApiFetch<HardwareState>('/api/hardware/status', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(nextCfg),
                });
                setHardware(updated);
              } catch {
                // Keep saved Firestore config even if backend is temporarily unreachable
              }
            }}
            onSendCommand={sendHardwareCommand}
            onRefreshStatus={refreshHardwareStatus}
          />
        );
      case 'profile':
        return profile ? (
          <ProfilePage
            profile={profile}
            onSaveProfile={async (patch) => {
              if (!fbUser) return;
              await updateUserProfile(fbUser.uid, patch);
              setProfile({ ...profile, ...patch });
            }}
            onSignOut={async () => {
              await signOutUser();
              navigate('home');
            }}
          />
        ) : null;
      case 'settings':
        return (
          <SettingsPage
            settings={settings}
            onSaveSettings={async (next) => {
              persistLanguage(next.language);
              setSettings(next);
              if (fbUser) {
                await saveUserSettings({ ...next, ownerId: fbUser.uid });
              }
            }}
          />
        );
      case 'about':
        return <AboutPage />;
      case 'contact':
        return (
          <ContactPage
            userId={fbUser?.uid || null}
            defaultName={profile?.displayName || ''}
            defaultEmail={profile?.email || ''}
          />
        );
      default:
        return <HomePage onNavigate={navigate} isSignedIn={Boolean(fbUser)} />;
    }
  };

  const isPublicLayout = page === 'home' || page === 'login' || page === 'register';
  const effectiveEmailVerified =
    emailVerifiedOverride !== null ? emailVerifiedOverride : Boolean(fbUser?.emailVerified);
  const showEmailVerifyBanner = Boolean(
    fbUser &&
      !effectiveEmailVerified &&
      fbUser.providerData.some((p) => p.providerId === 'password')
  );

  const handleResendVerification = async () => {
    setVerifyBusy(true);
    setVerifyMsg(null);
    try {
      await resendVerificationEmail();
      setVerifyMsg('Verification email sent. Check your inbox and spam folder.');
    } catch (err) {
      setVerifyMsg(mapFirebaseAuthError(err));
    } finally {
      setVerifyBusy(false);
    }
  };

  const handleRefreshVerification = async () => {
    setVerifyBusy(true);
    setVerifyMsg(null);
    try {
      const updated = await refreshAuthUser();
      if (updated) {
        setEmailVerifiedOverride(updated.emailVerified);
        if (updated.emailVerified) {
          setVerifyMsg('Email verified! Full cloud saving is now active.');
        } else {
          setVerifyMsg('Email is not verified yet. Open the link in your email first.');
        }
      }
    } catch (err) {
      setVerifyMsg(mapFirebaseAuthError(err));
    } finally {
      setVerifyBusy(false);
    }
  };

  return (
    <ErrorBoundary>
      {gmpQuotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}
      {isPublicLayout ? (
        <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
          {/* Clean 3-Zone Top Bar Contract */}
          <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
              <button
                type="button"
                onClick={() => navigate('home')}
                className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
              >
                HelmGuard AI
              </button>

              <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
                <button
                  type="button"
                  onClick={() => navigate('live')}
                  className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
                >
                  {t.nav.live}
                </button>
                <button
                  type="button"
                  onClick={() => navigate('image')}
                  className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
                >
                  {t.camera.uploadImage}
                </button>
                <button
                  type="button"
                  onClick={() => navigate('hardware')}
                  className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
                >
                  {t.nav.hardware}
                </button>
                <button
                  type="button"
                  onClick={() => navigate('about')}
                  className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
                >
                  {t.nav.about}
                </button>
              </nav>

              <div className="flex items-center gap-2 shrink-0">
                <PWAInstallButton compact />
                <button
                  type="button"
                  onClick={() => navigate(fbUser ? 'dashboard' : 'login')}
                  className="px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  {fbUser ? t.nav.dashboard : t.nav.signIn}
                </button>
              </div>
            </div>
          </header>

          <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
            {renderPage()}
          </main>

          <footer className="border-t border-slate-200 bg-white">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
              <span>{t.nav.footerTagline}</span>
              <div className="flex items-center gap-5">
                <button type="button" onClick={() => navigate('about')} className="hover:text-slate-900">
                  {t.nav.aboutProject}
                </button>
                <button type="button" onClick={() => navigate('contact')} className="hover:text-slate-900">
                  {t.nav.contact}
                </button>
                <button type="button" onClick={() => navigate('register')} className="hover:text-slate-900">
                  {t.nav.register}
                </button>
              </div>
            </div>
          </footer>
        </div>
      ) : (
        /* Sidebar Workspace Shell */
        <div className="min-h-screen bg-slate-50 text-slate-900 flex">
          {/* Mobile Overlay */}
          {sidebarOpen && (
            <div
              className="fixed inset-0 z-40 bg-slate-950/60 lg:hidden"
              onClick={() => setSidebarOpen(false)}
            />
          )}

          {/* Authoritative Navy Sidebar */}
          <aside
            className={`fixed lg:sticky top-0 left-0 z-50 h-screen w-64 bg-slate-900 text-slate-200 flex flex-col transition-transform duration-200 ${
              sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
            }`}
          >
            <div className="h-16 px-5 border-b border-slate-800 flex items-center justify-between shrink-0">
              <button
                type="button"
                onClick={() => navigate('home')}
                className="flex items-center gap-2.5 text-white font-display text-base font-bold tracking-tight whitespace-nowrap"
              >
                <Shield className="w-5 h-5 text-emerald-400 shrink-0" />
                HelmGuard AI
              </button>
              <button
                type="button"
                onClick={() => setSidebarOpen(false)}
                className="lg:hidden p-1.5 text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
              {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
                const active = page === id;
                const navDict = I18N[settings.language || 'en'].nav as Record<string, string>;
                const translatedLabel = navDict[id] || label;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => navigate(id)}
                    className={`w-full flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white text-slate-900'
                        : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{translatedLabel}</span>
                    </span>
                    {id === 'notifications' && unreadCount > 0 && (
                      <span className={`text-xs font-mono tabular-nums ${active ? 'text-red-600' : 'text-amber-400'}`}>
                        {unreadCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            <div className="p-4 border-t border-slate-800 text-xs text-slate-400 shrink-0 space-y-2.5">
              <PWAInstallButton />
              {fbUser ? (
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-slate-200 font-medium">
                    {profile?.displayName || fbUser.email}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await signOutUser();
                      navigate('home');
                    }}
                    className="text-slate-400 hover:text-white whitespace-nowrap"
                  >
                    {t.nav.signOut}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => navigate('login')}
                  className="w-full px-3 py-2 rounded-lg bg-slate-800 text-white font-semibold hover:bg-slate-700"
                >
                  {t.nav.signInToSave}
                </button>
              )}
            </div>
          </aside>

          {/* Main Workspace Area */}
          <div className="flex-1 min-w-0 flex flex-col">
            <header className="sticky top-0 z-30 h-16 bg-white/95 backdrop-blur border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => setSidebarOpen(true)}
                  className="lg:hidden p-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
                  aria-label="Open navigation menu"
                >
                  <Menu className="w-4 h-4" />
                </button>
                <div className="text-sm font-medium text-slate-600 truncate">
                  HelmGuard AI
                  <span className="mx-2 text-slate-300">/</span>
                  <span className="text-slate-900 font-semibold capitalize">
                    {(t.nav as Record<string, string>)[page] || NAV_ITEMS.find((n) => n.id === page)?.label || page}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span className="hidden sm:inline text-xs text-slate-500 whitespace-nowrap">
                  ESP32-S3: {hardware?.online ? t.hardware.online : t.hardware.offline}
                </span>
                <button
                  type="button"
                  onClick={handleToggleMic}
                  aria-label={voiceListening ? 'Stop voice assistant' : 'Start voice assistant'}
                  title={voiceListening ? 'Listening… click to stop' : 'Voice assistant (English / Hindi / Marathi)'}
                  className={`inline-flex items-center justify-center p-1.5 rounded-lg border transition-colors shrink-0 ${
                    voiceListening
                      ? 'border-red-600 bg-red-600 text-white animate-pulse'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {voiceListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => navigate('live')}
                  className="px-3.5 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  {t.nav.liveCamera}
                </button>
              </div>
            </header>

            <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-7 sm:py-8">
              {showEmailVerifyBanner && (
                <div className="mb-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-lg border border-amber-200 bg-amber-50 text-xs text-amber-900">
                  <div className="space-y-0.5">
                    <p className="font-semibold">
                      Please verify your email address ({fbUser?.email})
                    </p>
                    <p className="text-amber-800">
                      Firestore security rules require a verified email before saving detections,
                      notifications, and device settings.
                    </p>
                    {verifyMsg && <p className="font-medium text-amber-950 pt-0.5">{verifyMsg}</p>}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={verifyBusy}
                      onClick={() => void handleResendVerification()}
                      className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-amber-900 font-semibold hover:bg-amber-100 disabled:opacity-60 whitespace-nowrap"
                    >
                      Resend Email
                    </button>
                    <button
                      type="button"
                      disabled={verifyBusy}
                      onClick={() => void handleRefreshVerification()}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-semibold hover:bg-slate-800 disabled:opacity-60 whitespace-nowrap"
                    >
                      I&apos;ve Verified
                    </button>
                  </div>
                </div>
              )}
              {(voiceListening || voiceStatusMsg || voiceErrorMsg) && (
                <div
                  className={`mb-5 flex items-center justify-between gap-3 px-4 py-2.5 rounded-lg border text-xs font-medium ${
                    voiceErrorMsg
                      ? 'bg-red-50 border-red-200 text-red-800'
                      : voiceListening
                        ? 'bg-slate-900 border-slate-900 text-white'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  }`}
                  role="status"
                  aria-live="polite"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {voiceListening ? (
                      <Mic className="w-3.5 h-3.5 shrink-0 animate-pulse" />
                    ) : voiceErrorMsg ? (
                      <MicOff className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <Mic className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span className="truncate">{voiceErrorMsg || voiceStatusMsg}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (voiceListening) {
                        voiceStopRef.current?.();
                        setVoiceListening(false);
                      }
                      setVoiceStatusMsg(null);
                      setVoiceErrorMsg(null);
                    }}
                    aria-label="Dismiss voice assistant message"
                    className="p-0.5 opacity-75 hover:opacity-100 shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              {renderPage()}
            </main>
          </div>
        </div>
      )}
      <OfflineIndicator />
    </ErrorBoundary>
  );
}
