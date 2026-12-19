import type { AppLanguage, GpsLocationData } from '../types/detection';

const LANG_BCP47: Record<AppLanguage, string> = {
  en: 'en-US',
  hi: 'hi-IN',
  mr: 'mr-IN',
};

let lastSpokenKey = '';
let lastSpokenTime = 0;
let cachedVoices: SpeechSynthesisVoice[] = [];
let voiceListenerBound = false;

const VOLUME_STORAGE_KEY = 'helmguard_voice_volume';

export function getStoredVoiceVolume(): number {
  if (typeof localStorage === 'undefined') return 1;
  const raw = Number(localStorage.getItem(VOLUME_STORAGE_KEY));
  if (!Number.isFinite(raw)) return 1;
  return Math.max(0.1, Math.min(1, raw));
}

export function persistVoiceVolume(volume: number): void {
  if (typeof localStorage === 'undefined') return;
  const clamped = Math.max(0.1, Math.min(1, volume));
  localStorage.setItem(VOLUME_STORAGE_KEY, String(clamped));
}

export const ASSISTANT_RESPONSES: Record<
  AppLanguage,
  {
    cameraStarted: string;
    scanning: string;
    cameraStopped: string;
    helmetSafe: string;
    noHelmet: string;
    noRider: string;
    openingDashboard: string;
    openingLive: string;
    openingHistory: string;
    openingReports: string;
    openingSettings: string;
    switchedEn: string;
    switchedHi: string;
    switchedMr: string;
    voiceOn: string;
    voiceOff: string;
    unknownCommand: string;
  }
> = {
  en: {
    cameraStarted: 'Camera started successfully.',
    scanning: 'Scanning in progress.',
    cameraStopped: 'Camera stopped.',
    helmetSafe: 'Helmet detected. You are safe.',
    noHelmet: 'No helmet detected. Please wear a helmet.',
    noRider: 'No rider detected.',
    openingDashboard: 'Opening dashboard.',
    openingLive: 'Opening helmet detection.',
    openingHistory: 'Opening detection history.',
    openingReports: 'Showing statistics and reports.',
    openingSettings: 'Opening settings.',
    switchedEn: 'Language changed to English.',
    switchedHi: 'Language changed to Hindi.',
    switchedMr: 'Language changed to Marathi.',
    voiceOn: 'Voice alerts turned on.',
    voiceOff: 'Voice alerts turned off.',
    unknownCommand: 'Sorry, command not recognized. Please try again.',
  },
  hi: {
    cameraStarted: 'कैमरा सफलतापूर्वक शुरू हो गया है।',
    scanning: 'स्कैनिंग जारी है।',
    cameraStopped: 'कैमरा बंद कर दिया गया है।',
    helmetSafe: 'हेलमेट मिल गया। आप सुरक्षित हैं।',
    noHelmet: 'हेलमेट नहीं मिला। कृपया हेलमेट पहनें।',
    noRider: 'कोई वाहन चालक नहीं मिला।',
    openingDashboard: 'डैशबोर्ड खुल रहा है।',
    openingLive: 'हेलमेट डिटेक्शन खुल रहा है।',
    openingHistory: 'डिटेक्शन इतिहास दिखाया जा रहा है।',
    openingReports: 'आँकड़े और रिपोर्ट खोली जा रही हैं।',
    openingSettings: 'सेटिंग्स खुल रही हैं।',
    switchedEn: 'भाषा अंग्रेज़ी में बदल दी गई है।',
    switchedHi: 'भाषा हिंदी में बदल दी गई है।',
    switchedMr: 'भाषा मराठी में बदल दी गई है।',
    voiceOn: 'आवाज़ अलर्ट चालू कर दिए गए हैं।',
    voiceOff: 'आवाज़ अलर्ट बंद कर दिए गए हैं।',
    unknownCommand: 'क्षमा करें, आदेश समझ नहीं आया। कृपया दोबारा बोलें।',
  },
  mr: {
    cameraStarted: 'कॅमेरा यशस्वीरीत्या सुरू झाला आहे.',
    scanning: 'स्कॅनिंग सुरू आहे.',
    cameraStopped: 'कॅमेरा बंद केला आहे.',
    helmetSafe: 'हेल्मेट आढळले. तुम्ही सुरक्षित आहात.',
    noHelmet: 'हेल्मेट आढळले नाही. कृपया हेल्मेट घाला.',
    noRider: 'वाहनचालक आढळला नाही.',
    openingDashboard: 'डॅशबोर्ड उघडत आहे.',
    openingLive: 'हेल्मेट तपासणी उघडत आहे.',
    openingHistory: 'तपासणी इतिहास दाखवत आहे.',
    openingReports: 'आकडेवारी आणि अहवाल उघडत आहेत.',
    openingSettings: 'सेटिंग्ज उघडत आहेत.',
    switchedEn: 'भाषा इंग्रजीमध्ये बदलली आहे.',
    switchedHi: 'भाषा हिंदीमध्ये बदलली आहे.',
    switchedMr: 'भाषा मराठीमध्ये बदलली आहे.',
    voiceOn: 'आवाज अलर्ट सुरू केले आहेत.',
    voiceOff: 'आवाज अलर्ट बंद केले आहेत.',
    unknownCommand: 'क्षमस्व, आदेश ओळखता आला नाही. कृपया पुन्हा बोला.',
  },
};

function refreshVoices(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return [];
  }
  const synth = window.speechSynthesis;
  if (!voiceListenerBound && typeof synth.addEventListener === 'function') {
    voiceListenerBound = true;
    synth.addEventListener('voiceschanged', () => {
      cachedVoices = synth.getVoices();
    });
  }
  const list = synth.getVoices();
  if (list.length > 0) {
    cachedVoices = list;
  }
  return cachedVoices;
}

export function getVoiceAvailability(language: AppLanguage): {
  supported: boolean;
  exactMatch: boolean;
  voiceName: string | null;
  targetTag: string;
} {
  const targetTag = LANG_BCP47[language] || 'en-US';
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return { supported: false, exactMatch: false, voiceName: null, targetTag };
  }
  const voices = refreshVoices();
  const baseLang = targetTag.split('-')[0].toLowerCase();
  const exact =
    voices.find((v) => v.lang.toLowerCase() === targetTag.toLowerCase()) ||
    voices.find((v) => v.lang.toLowerCase().startsWith(baseLang)) ||
    null;
  return {
    supported: true,
    exactMatch: Boolean(exact),
    voiceName: exact ? exact.name : null,
    targetTag,
  };
}

/**
 * Announces real detection results using browser Web Speech Synthesis.
 * Supports English, Hindi, and Marathi with graceful fallback, volume control, and cooldown.
 */
export function speakAlert(params: {
  text: string;
  alertKey: string;
  language: AppLanguage;
  enabled: boolean;
  cooldownMs?: number;
  volume?: number;
}): { spoken: boolean; usedFallbackVoice?: boolean; reason?: string } {
  if (!params.enabled) {
    return { spoken: false, reason: 'disabled' };
  }
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    return { spoken: false, reason: 'unsupported' };
  }

  const now = Date.now();
  const cooldown = params.cooldownMs ?? 6000;
  if (params.alertKey === lastSpokenKey && now - lastSpokenTime < cooldown) {
    return { spoken: false, reason: 'cooldown' };
  }

  try {
    const synth = window.speechSynthesis;
    const voices = refreshVoices();
    const targetTag = LANG_BCP47[params.language] || 'en-US';
    const baseLang = targetTag.split('-')[0].toLowerCase();

    const matchedVoice =
      voices.find((v) => v.lang.toLowerCase() === targetTag.toLowerCase()) ||
      voices.find((v) => v.lang.toLowerCase().startsWith(baseLang)) ||
      null;

    // Graceful fallback to English voice when Hindi/Marathi OS TTS pack is unavailable
    const fallbackVoice =
      !matchedVoice && params.language !== 'en'
        ? voices.find((v) => v.lang.toLowerCase().startsWith('en')) || null
        : null;

    const utterance = new SpeechSynthesisUtterance(params.text);
    const chosenVoice = matchedVoice || fallbackVoice;
    utterance.lang = chosenVoice ? chosenVoice.lang : targetTag;
    if (chosenVoice) {
      utterance.voice = chosenVoice;
    }
    utterance.rate = params.language === 'en' ? 0.98 : 0.92;
    utterance.pitch = 1;
    utterance.volume =
      typeof params.volume === 'number'
        ? Math.max(0.1, Math.min(1, params.volume))
        : getStoredVoiceVolume();

    synth.cancel();
    synth.speak(utterance);

    lastSpokenKey = params.alertKey;
    lastSpokenTime = now;
    return { spoken: true, usedFallbackVoice: Boolean(!matchedVoice && fallbackVoice) };
  } catch (err) {
    return {
      spoken: false,
      reason: err instanceof Error ? err.message : 'speech_error',
    };
  }
}

export function stopVoiceAlerts(): void {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

/**
 * Fetches a single real GPS fix on demand (never polls continuously in the background).
 * Never fabricates coordinates — returns available: false if denied or unavailable.
 */
export async function captureGpsLocationOnce(enabled: boolean): Promise<GpsLocationData> {
  const nowIso = new Date().toISOString();
  if (!enabled) {
    return {
      available: false,
      latitude: null,
      longitude: null,
      accuracy: null,
      timestampIso: nowIso,
      statusMessage: 'GPS recording disabled in Settings',
    };
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return {
      available: false,
      latitude: null,
      longitude: null,
      accuracy: null,
      timestampIso: nowIso,
      statusMessage: 'Location unavailable (Geolocation API not supported)',
    };
  }

  return new Promise<GpsLocationData>((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          available: true,
          latitude: Math.round(pos.coords.latitude * 1000000) / 1000000,
          longitude: Math.round(pos.coords.longitude * 1000000) / 1000000,
          accuracy: Math.round(pos.coords.accuracy),
          timestampIso: new Date(pos.timestamp).toISOString(),
          statusMessage: `${pos.coords.latitude.toFixed(5)}, ${pos.coords.longitude.toFixed(5)} (±${Math.round(pos.coords.accuracy)}m)`,
        });
      },
      (err) => {
        const msg =
          err.code === err.PERMISSION_DENIED
            ? 'Location unavailable (permission denied)'
            : err.code === err.TIMEOUT
              ? 'Location unavailable (GPS timeout)'
              : 'Location unavailable';
        resolve({
          available: false,
          latitude: null,
          longitude: null,
          accuracy: null,
          timestampIso: nowIso,
          statusMessage: msg,
        });
      },
      { enableHighAccuracy: true, timeout: 6000, maximumAge: 30000 }
    );
  });
}
