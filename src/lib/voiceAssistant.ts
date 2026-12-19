import type { AppLanguage } from '../types/detection';

export type VoiceCommandAction =
  | 'open_dashboard'
  | 'open_live'
  | 'start_scan'
  | 'stop_scan'
  | 'scan_again'
  | 'open_history'
  | 'open_reports'
  | 'open_settings'
  | 'lang_en'
  | 'lang_hi'
  | 'lang_mr'
  | 'voice_on'
  | 'voice_off';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionCtor() !== null;
}

export const RECOGNITION_LANG: Record<AppLanguage, string> = {
  en: 'en-US',
  hi: 'hi-IN',
  mr: 'mr-IN',
};

/**
 * Matches spoken commands in English, Hindi, and Marathi (case-insensitive substring match).
 * Returns null if no supported action is matched.
 */
export function parseVoiceCommand(rawTranscript: string): VoiceCommandAction | null {
  const text = rawTranscript.toLowerCase().replace(/[।.,!?]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return null;

  // Language switching (check first so phrases containing "language" match cleanly)
  if (
    text.includes('change language to hindi') ||
    text.includes('hindi language') ||
    text.includes('हिंदी भाषा') ||
    text.includes('हिन्दी भाषा') ||
    text.includes('हिंदी चुन') ||
    text.includes('हिंदी निवडा') ||
    text.includes('switch to hindi')
  ) {
    return 'lang_hi';
  }
  if (
    text.includes('change language to marathi') ||
    text.includes('marathi language') ||
    text.includes('मराठी भाषा') ||
    text.includes('मराठी चुन') ||
    text.includes('मराठी निवडा') ||
    text.includes('switch to marathi')
  ) {
    return 'lang_mr';
  }
  if (
    text.includes('change language to english') ||
    text.includes('english language') ||
    text.includes('अंग्रेज़ी भाषा') ||
    text.includes('अंग्रेजी भाषा') ||
    text.includes('इंग्रजी भाषा') ||
    text.includes('इंग्रजी निवडा') ||
    text.includes('अंग्रेजी चुन') ||
    text.includes('switch to english')
  ) {
    return 'lang_en';
  }

  // Voice alerts ON / OFF
  if (
    text.includes('turn on voice') ||
    text.includes('enable voice') ||
    text.includes('voice alert on') ||
    text.includes('आवाज़ चालू') ||
    text.includes('आवाज सुरू')
  ) {
    return 'voice_on';
  }
  if (
    text.includes('turn off voice') ||
    text.includes('disable voice') ||
    text.includes('voice alert off') ||
    text.includes('आवाज़ बंद') ||
    text.includes('आवाज बंद')
  ) {
    return 'voice_off';
  }

  // Scan Again (check before Start/Stop)
  if (
    text.includes('scan again') ||
    text.includes('rescan') ||
    text.includes('दोबारा स्कैन') ||
    text.includes('फिर से स्कैन') ||
    text.includes('पुन्हा स्कॅन')
  ) {
    return 'scan_again';
  }

  // Stop Scanning
  if (
    text.includes('stop scan') ||
    text.includes('stop camera') ||
    text.includes('स्कैन बंद') ||
    text.includes('कैमरा बंद') ||
    text.includes('स्कॅन बंद') ||
    text.includes('कॅमेरा बंद')
  ) {
    return 'stop_scan';
  }

  // Start Scanning
  if (
    text.includes('start scan') ||
    text.includes('start camera') ||
    text.includes('स्कैन शुरू') ||
    text.includes('कैमरा शुरू') ||
    text.includes('स्कॅन सुरू') ||
    text.includes('कॅमेरा सुरू') ||
    text.includes('तपासणी सुरू')
  ) {
    return 'start_scan';
  }

  // Navigation commands
  if (
    text.includes('open dashboard') ||
    text.includes('show dashboard') ||
    text.includes('डैशबोर्ड') ||
    text.includes('डॅशबोर्ड')
  ) {
    return 'open_dashboard';
  }

  if (
    text.includes('open helmet detection') ||
    text.includes('open live') ||
    text.includes('helmet detection') ||
    text.includes('हेलमेट डिटेक्शन') ||
    text.includes('लाइव डिटेक्शन') ||
    text.includes('हेल्मेट तपासणी') ||
    text.includes('लाईव्ह डिटेक्शन')
  ) {
    return 'open_live';
  }

  if (
    text.includes('open detection history') ||
    text.includes('show history') ||
    text.includes('history') ||
    text.includes('हिस्ट्री') ||
    text.includes('इतिहास')
  ) {
    return 'open_history';
  }

  if (
    text.includes('show statistics') ||
    text.includes('open reports') ||
    text.includes('reports') ||
    text.includes('statistics') ||
    text.includes('रिपोर्ट') ||
    text.includes('आँकड़े') ||
    text.includes('अहवाल') ||
    text.includes('आकडेवारी')
  ) {
    return 'open_reports';
  }

  if (
    text.includes('open settings') ||
    text.includes('settings') ||
    text.includes('सेटिंग्स') ||
    text.includes('सेटिंग्ज')
  ) {
    return 'open_settings';
  }

  return null;
}

export function mapSpeechError(errorCode: string): string {
  switch (errorCode) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone permission denied. Allow microphone access in browser settings and try again.';
    case 'audio-capture':
      return 'No microphone detected or microphone is in use by another app.';
    case 'no-speech':
      return 'No voice command heard. Please tap the microphone and speak clearly.';
    case 'network':
      return 'Voice recognition network error. Check your internet connection and retry.';
    case 'aborted':
      return 'Voice listening stopped.';
    default:
      return `Voice recognition error (${errorCode}).`;
  }
}

export interface ListenCallbacks {
  language: AppLanguage;
  onStart: () => void;
  onEnd: () => void;
  onResult: (transcript: string, action: VoiceCommandAction | null) => void;
  onError: (message: string) => void;
}

/**
 * Starts single-utterance Web Speech Recognition (never records continuously or stores audio).
 * Returns a stop/cleanup handle.
 */
export function startVoiceCommandListener(callbacks: ListenCallbacks): {
  started: boolean;
  stop: () => void;
} {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) {
    callbacks.onError(
      'Voice command recognition (Web Speech API) is not supported in this browser. Try Chrome on desktop or Android.'
    );
    return { started: false, stop: () => {} };
  }

  const recognition = new Ctor();
  recognition.lang = RECOGNITION_LANG[callbacks.language] || 'en-US';
  recognition.continuous = false;
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;

  recognition.onstart = () => callbacks.onStart();
  recognition.onend = () => callbacks.onEnd();
  recognition.onerror = (event) => {
    callbacks.onError(mapSpeechError(event.error));
  };
  recognition.onresult = (event) => {
    const transcript = event.results?.[0]?.[0]?.transcript || '';
    const action = parseVoiceCommand(transcript);
    callbacks.onResult(transcript, action);
  };

  try {
    recognition.start();
    return {
      started: true,
      stop: () => {
        try {
          recognition.abort();
        } catch {
          // ignore
        }
      },
    };
  } catch (err) {
    callbacks.onError(err instanceof Error ? err.message : 'Unable to start microphone recognition.');
    return { started: false, stop: () => {} };
  }
}
