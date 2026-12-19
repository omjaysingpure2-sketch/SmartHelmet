import en from '../locales/en.json';
import hi from '../locales/hi.json';
import mr from '../locales/mr.json';
import type { AppLanguage, OverallStatus, ViolationType } from '../types/detection';

export type LocaleBundle = typeof en;

export const LANGUAGE_LABELS: Record<AppLanguage, string> = {
  en: 'English',
  hi: 'हिन्दी (Hindi)',
  mr: 'मराठी (Marathi)',
};

export const I18N: Record<AppLanguage, LocaleBundle> = {
  en,
  hi,
  mr,
};

function resolveActivityKey(
  fallbackMessage: string
):
  | 'sittingSafe'
  | 'standingSafe'
  | 'walkingSafe'
  | 'runningSafe'
  | 'nearVehicleSafe'
  | 'bicycleSafe'
  | 'unknownActivity'
  | 'pedestrianSafe' {
  const lower = fallbackMessage.toLowerCase();
  if (lower.includes('near vehicle')) return 'nearVehicleSafe';
  if (lower.includes('sitting')) return 'sittingSafe';
  if (lower.includes('standing')) return 'standingSafe';
  if (lower.includes('running')) return 'runningSafe';
  if (lower.includes('walking')) return 'walkingSafe';
  if (lower.includes('person detected') && lower.includes('no helmet violation')) return 'walkingSafe';
  if (lower.includes('bicycle')) return 'bicycleSafe';
  if (lower.includes('unknown activity') || lower.includes('unable to confirm')) return 'unknownActivity';
  return 'pedestrianSafe';
}

export function getLocalizedVerdict(
  lang: AppLanguage,
  overallStatus: OverallStatus,
  violationType: ViolationType,
  fallbackMessage: string
): string {
  const v = I18N[lang]?.verdicts || I18N.en.verdicts;
  if (overallStatus === 'pedestrian_only') {
    return v[resolveActivityKey(fallbackMessage)];
  }
  if (overallStatus === 'no_rider') return v.noRider;
  if (overallStatus === 'uncertain') {
    if (fallbackMessage.toLowerCase().includes('unable to confirm rider')) {
      return v.unableConfirmRider;
    }
    return v.uncertain;
  }
  if (overallStatus === 'warning') {
    if (violationType === 'multiple') return v.multiple;
    if (violationType === 'triple_riding') return v.tripleRiding;
    return v.noHelmet;
  }
  if (fallbackMessage.toLowerCase().includes('double')) return v.doubleSafe;
  return v.helmetSafe;
}

export function getVoicePhrase(
  lang: AppLanguage,
  overallStatus: OverallStatus,
  violationType: ViolationType,
  options?: {
    fallbackMessage?: string;
    plateNumber?: string;
    plateRecognized?: boolean;
  }
): string {
  const v = I18N[lang]?.voice || I18N.en.voice;
  const fallback = options?.fallbackMessage || '';
  if (overallStatus === 'pedestrian_only') {
    const key = resolveActivityKey(fallback);
    if (key === 'pedestrianSafe') return v.pedestrian;
    return v[key];
  }
  if (overallStatus === 'warning') {
    const base =
      violationType === 'multiple'
        ? v.multiple
        : violationType === 'triple_riding'
          ? v.tripleRiding
          : v.noHelmet;
    if (options?.plateRecognized && options.plateNumber) {
      return `${base} ${v.platePrefix} ${options.plateNumber}.`;
    }
    return base;
  }
  if (overallStatus === 'safe') {
    if (fallback.toLowerCase().includes('double')) return v.doubleSafe;
    return v.helmetSafe;
  }
  if (fallback.toLowerCase().includes('unable to confirm rider')) {
    return v.unableConfirmRider;
  }
  return v.uncertain;
}

export function getStoredLanguage(): AppLanguage {
  if (typeof localStorage === 'undefined') return 'en';
  const saved = localStorage.getItem('helmguard_lang');
  if (saved === 'hi' || saved === 'mr' || saved === 'en') return saved;
  return 'en';
}

export function persistLanguage(lang: AppLanguage): void {
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem('helmguard_lang', lang);
  }
}
