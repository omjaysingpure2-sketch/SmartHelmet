import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { resolveApiUrl } from './apiClient';
import { ADMIN_EMAIL, db, handleFirestoreError, OperationType } from './firebase';
import type {
  DetectionAnalysisResult,
  HardwareConfigData,
  NotificationRecord,
  NotificationType,
  ReviewStatus,
  StoredDetectionRecord,
  UserProfileData,
  UserSettingsData,
} from '../types/detection';

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned || `id_${Date.now()}`;
}

export function isVerifiedAdminEmail(email?: string | null, verified?: boolean | null): boolean {
  return Boolean(verified && email && email.toLowerCase() === ADMIN_EMAIL.toLowerCase());
}

export async function ensureUserProfile(user: {
  uid: string;
  displayName?: string | null;
  email?: string | null;
  emailVerified?: boolean | null;
}): Promise<UserProfileData> {
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const d = snap.data();
      return {
        uid: user.uid,
        displayName: String(d.displayName || user.displayName || 'Safety Operator').slice(0, 80),
        email: String(d.email || user.email || '').slice(0, 160),
        organization: String(d.organization || '').slice(0, 120),
        siteLabel: String(d.siteLabel || '').slice(0, 120),
        role: d.role === 'admin' || isVerifiedAdminEmail(user.email, user.emailVerified) ? 'admin' : 'operator',
      };
    }

    const displayName = (user.displayName || user.email?.split('@')[0] || 'Safety Operator').slice(0, 80);
    const email = (user.email || '').slice(0, 160);
    await setDoc(ref, {
      uid: user.uid,
      displayName,
      email,
      organization: '',
      siteLabel: 'Main Checkpoint',
      role: 'operator', // Always created as operator per Firestore rule invariant
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    return {
      uid: user.uid,
      displayName,
      email,
      organization: '',
      siteLabel: 'Main Checkpoint',
      role: isVerifiedAdminEmail(user.email, user.emailVerified) ? 'admin' : 'operator',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${user.uid}`);
  }
}

export async function updateUserProfile(
  uid: string,
  patch: { displayName: string; organization: string; siteLabel: string }
) {
  const ref = doc(db, 'users', uid);
  try {
    await updateDoc(ref, {
      displayName: patch.displayName.trim().slice(0, 80) || 'Safety Operator',
      organization: patch.organization.trim().slice(0, 120),
      siteLabel: patch.siteLabel.trim().slice(0, 120),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function listAllUsersAdmin(): Promise<UserProfileData[]> {
  try {
    const q = query(collection(db, 'users'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((docSnap) => {
      const d = docSnap.data();
      return {
        uid: String(d.uid || docSnap.id),
        displayName: String(d.displayName || 'Operator'),
        email: String(d.email || ''),
        organization: String(d.organization || ''),
        siteLabel: String(d.siteLabel || ''),
        role: d.role === 'admin' ? 'admin' : 'operator',
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users');
  }
}

export async function saveDetectionRecord(
  ownerId: string,
  result: DetectionAnalysisResult
): Promise<StoredDetectionRecord> {
  const id = sanitizeId(result.detectionId);
  const docPath = `detections/${id}`;
  const payload: Record<string, unknown> = {
    id,
    ownerId,
    source: result.source,
    vehicleType: result.vehicleType,
    riderCount: Math.max(0, Math.min(100, Math.round(result.riderCount))),
    helmetCount: Math.max(0, Math.min(100, Math.round(result.helmetCount))),
    noHelmetCount: Math.max(0, Math.min(100, Math.round(result.noHelmetCount))),
    uncertainCount: Math.max(0, Math.min(100, Math.round(result.uncertainCount))),
    pedestriansIgnored: Math.max(0, Math.min(200, Math.round(result.pedestriansIgnored))),
    motorcycleCount: Math.max(0, Math.min(100, Math.round(result.motorcycleCount || 0))),
    scooterCount: Math.max(0, Math.min(100, Math.round(result.scooterCount || 0))),
    singleRidingCount: Math.max(0, Math.min(100, Math.round(result.singleRidingCount || 0))),
    doubleRidingCount: Math.max(0, Math.min(100, Math.round(result.doubleRidingCount || 0))),
    tripleRiding: Boolean(result.tripleRiding),
    overallStatus: result.overallStatus,
    violationType: result.violationType,
    confidence: Math.max(0, Math.min(100, Number(result.confidence) || 0)),
    sceneQuality: result.sceneQuality,
    ledCommand: result.ledCommand,
    message: result.message.slice(0, 320),
    plateNumber: (result.plateNumber || 'Number Plate Not Recognized').slice(0, 40),
    plateRecognized: Boolean(result.plateRecognized),
    plateConfidence: Math.max(0, Math.min(100, Number(result.plateConfidence) || 0)),
    reviewStatus: result.overallStatus === 'warning' ? 'pending' : 'verified',
    timestampIso: result.timestampIso.slice(0, 40),
    createdAt: serverTimestamp(),
  };

  if (result.trackingIds && result.trackingIds.length > 0) {
    payload.trackingId = result.trackingIds.join(',').slice(0, 80);
  }
  if (result.gps) {
    if (result.gps.available && result.gps.latitude !== null && result.gps.longitude !== null) {
      payload.latitude = result.gps.latitude;
      payload.longitude = result.gps.longitude;
    }
    payload.locationStatus = result.gps.statusMessage.slice(0, 120);
  }

  if (result.evidenceUrl && result.evidenceUrl.length <= 320) {
    payload.evidenceUrl = result.evidenceUrl;
  }

  try {
    await setDoc(doc(db, 'detections', id), payload);
    return {
      ...(payload as unknown as StoredDetectionRecord),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}

export function subscribeDetections(
  ownerId: string,
  isAdmin: boolean,
  onData: (rows: StoredDetectionRecord[]) => void
): Unsubscribe {
  const colRef = collection(db, 'detections');
  const q = isAdmin
    ? query(colRef, orderBy('createdAt', 'desc'), limit(150))
    : query(colRef, where('ownerId', '==', ownerId), orderBy('createdAt', 'desc'), limit(150));

  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => d.data() as StoredDetectionRecord);
      onData(items);
    },
    (error) => {
      // Fallback gracefully if composite index isn't built yet by querying without orderBy
      if (error.message.toLowerCase().includes('index')) {
        const fallbackQ = query(colRef, where('ownerId', '==', ownerId), limit(150));
        getDocs(fallbackQ)
          .then((snap) => {
            const rows = snap.docs
              .map((d) => d.data() as StoredDetectionRecord)
              .sort((a, b) => (b.timestampIso || '').localeCompare(a.timestampIso || ''));
            onData(rows);
          })
          .catch((fallbackErr) => handleFirestoreError(fallbackErr, OperationType.LIST, 'detections'));
        return;
      }
      handleFirestoreError(error, OperationType.LIST, 'detections');
    }
  );
}

export async function updateDetectionReview(
  id: string,
  patch: {
    reviewStatus: ReviewStatus;
    reviewNote?: string;
    reviewedBy: string;
  }
): Promise<{ reviewStatus: ReviewStatus; reviewNote: string; reviewedBy: string; reviewedAtIso: string }> {
  const reviewedAtIso = new Date().toISOString();
  const reviewNote = String(patch.reviewNote || '').trim().slice(0, 240);
  const reviewedBy = String(patch.reviewedBy || 'Operator').trim().slice(0, 120);
  try {
    await updateDoc(doc(db, 'detections', id), {
      reviewStatus: patch.reviewStatus,
      reviewNote,
      reviewedBy,
      reviewedAtIso,
    });
    return {
      reviewStatus: patch.reviewStatus,
      reviewNote,
      reviewedBy,
      reviewedAtIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `detections/${id}`);
  }
}

export async function clearAllDetectionRecords(records: StoredDetectionRecord[]): Promise<void> {
  await Promise.all(records.map((r) => deleteDetectionRecord(r.id, r.evidenceUrl)));
}

export async function deleteDetectionRecord(id: string, evidenceUrl?: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'detections', id));
    if (evidenceUrl && evidenceUrl.startsWith('/api/evidence/')) {
      await fetch(resolveApiUrl(evidenceUrl), { method: 'DELETE' }).catch(() => undefined);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `detections/${id}`);
  }
}

export async function createNotificationRecord(params: {
  ownerId: string;
  type: NotificationType;
  title: string;
  message: string;
  severity: NotificationRecord['severity'];
}): Promise<NotificationRecord> {
  const id = sanitizeId(`NTF-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  const timestampIso = new Date().toISOString();
  const payload = {
    id,
    ownerId: params.ownerId,
    type: params.type,
    title: params.title.slice(0, 100),
    message: params.message.slice(0, 320),
    severity: params.severity,
    read: false,
    timestampIso,
    createdAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'notifications', id), payload);
    return payload as NotificationRecord;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `notifications/${id}`);
  }
}

export function subscribeNotifications(
  ownerId: string,
  onData: (rows: NotificationRecord[]) => void
): Unsubscribe {
  const colRef = collection(db, 'notifications');
  const q = query(colRef, where('ownerId', '==', ownerId), limit(100));
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as NotificationRecord)
        .sort((a, b) => (b.timestampIso || '').localeCompare(a.timestampIso || ''));
      onData(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'notifications');
    }
  );
}

export async function markNotificationRead(id: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', id), { read: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `notifications/${id}`);
  }
}

export async function deleteNotificationRecord(id: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'notifications', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `notifications/${id}`);
  }
}

export async function loadUserSettings(ownerId: string): Promise<UserSettingsData> {
  const savedLang =
    typeof localStorage !== 'undefined' &&
    (localStorage.getItem('helmguard_lang') === 'hi' || localStorage.getItem('helmguard_lang') === 'mr')
      ? (localStorage.getItem('helmguard_lang') as 'hi' | 'mr')
      : 'en';
  const defaults: UserSettingsData = {
    ownerId,
    confidenceThreshold: 60,
    captureEvidence: true,
    autoSaveDetections: true,
    autoAnalyzeIntervalSec: 5,
    browserNotifications: false,
    voiceAlertsEnabled: false,
    gpsEnabled: false,
    language: savedLang,
  };
  try {
    const snap = await getDoc(doc(db, 'userSettings', ownerId));
    if (!snap.exists()) return defaults;
    const d = snap.data();
    return {
      ownerId,
      confidenceThreshold: Number(d.confidenceThreshold) || 60,
      captureEvidence: d.captureEvidence !== false,
      autoSaveDetections: d.autoSaveDetections !== false,
      autoAnalyzeIntervalSec: Math.max(2, Math.min(30, Number(d.autoAnalyzeIntervalSec) || 5)),
      browserNotifications: Boolean(d.browserNotifications),
      voiceAlertsEnabled: Boolean(d.voiceAlertsEnabled),
      gpsEnabled: Boolean(d.gpsEnabled),
      language: d.language === 'hi' || d.language === 'mr' ? d.language : 'en',
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `userSettings/${ownerId}`);
  }
}

export async function saveUserSettings(settings: UserSettingsData): Promise<void> {
  try {
    await setDoc(doc(db, 'userSettings', settings.ownerId), {
      ownerId: settings.ownerId,
      confidenceThreshold: Math.max(30, Math.min(95, Number(settings.confidenceThreshold) || 60)),
      captureEvidence: Boolean(settings.captureEvidence),
      autoSaveDetections: Boolean(settings.autoSaveDetections),
      autoAnalyzeIntervalSec: Math.max(2, Math.min(30, Math.round(settings.autoAnalyzeIntervalSec))),
      browserNotifications: Boolean(settings.browserNotifications),
      voiceAlertsEnabled: Boolean(settings.voiceAlertsEnabled),
      gpsEnabled: Boolean(settings.gpsEnabled),
      language: settings.language === 'hi' || settings.language === 'mr' ? settings.language : 'en',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `userSettings/${settings.ownerId}`);
  }
}

export async function loadHardwareConfig(ownerId: string): Promise<HardwareConfigData> {
  const defaults: HardwareConfigData = {
    ownerId,
    deviceName: 'ESP32-S3 Safety Beacon',
    deviceIp: '',
    communicationMode: 'http_poll',
    autoSyncAlerts: true,
  };
  try {
    const snap = await getDoc(doc(db, 'hardwareConfigs', ownerId));
    if (!snap.exists()) return defaults;
    const d = snap.data();
    return {
      ownerId,
      deviceName: String(d.deviceName || defaults.deviceName).slice(0, 80),
      deviceIp: String(d.deviceIp || '').slice(0, 120),
      communicationMode: d.communicationMode === 'http_push' ? 'http_push' : 'http_poll',
      autoSyncAlerts: d.autoSyncAlerts !== false,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `hardwareConfigs/${ownerId}`);
  }
}

export async function saveHardwareConfig(cfg: HardwareConfigData): Promise<void> {
  try {
    await setDoc(doc(db, 'hardwareConfigs', cfg.ownerId), {
      ownerId: cfg.ownerId,
      deviceName: cfg.deviceName.trim().slice(0, 80) || 'ESP32-S3 Safety Beacon',
      deviceIp: cfg.deviceIp.trim().slice(0, 120),
      communicationMode: cfg.communicationMode,
      autoSyncAlerts: Boolean(cfg.autoSyncAlerts),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `hardwareConfigs/${cfg.ownerId}`);
  }
}

export async function submitFeedbackMessage(params: {
  ownerId: string;
  name: string;
  email: string;
  subject: string;
  message: string;
}): Promise<void> {
  const id = sanitizeId(`FB-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  try {
    await setDoc(doc(db, 'feedback', id), {
      id,
      ownerId: params.ownerId,
      name: params.name.trim().slice(0, 80),
      email: params.email.trim().slice(0, 160),
      subject: params.subject.trim().slice(0, 120),
      message: params.message.trim().slice(0, 1200),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `feedback/${id}`);
  }
}
