import { ArrowRight, Camera, Cpu, FileVideo, ImageUp, ShieldCheck } from 'lucide-react';
import { I18N } from '../lib/i18n';
import type { AppLanguage } from '../types/detection';

export type AppPage =
  | 'home'
  | 'login'
  | 'register'
  | 'dashboard'
  | 'live'
  | 'image'
  | 'video'
  | 'history'
  | 'notifications'
  | 'reports'
  | 'safety'
  | 'hardware'
  | 'profile'
  | 'about'
  | 'contact'
  | 'settings';

interface Props {
  onNavigate: (page: AppPage) => void;
  isSignedIn: boolean;
  language?: AppLanguage;
}

export function HomePage({ onNavigate, isSignedIn, language = 'en' }: Props) {
  const h = I18N[language || 'en'].home;
  return (
    <div className="space-y-16 pb-12">
      {/* Split Editorial Hero */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
        <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
          <div className="text-xs font-medium text-slate-600 tracking-wide">
            {h.eyebrow}
          </div>
          <h1
            className="font-display font-bold text-slate-900 tracking-tight leading-[1.08]"
            style={{ fontSize: 'clamp(2.25rem, 3.8vw, 3.5rem)', textWrap: 'balance' }}
          >
            {h.heroTitle}
          </h1>
          <p className="text-base text-slate-600 leading-relaxed max-w-xl">
            {h.heroDesc}
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => onNavigate('live')}
              className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              {h.startLive}
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate(isSignedIn ? 'dashboard' : 'login')}
              className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold border border-slate-300 text-slate-800 bg-white rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              {isSignedIn ? h.openDashboard : I18N[language || 'en'].nav.signIn}
            </button>
          </div>
        </div>

        <div className="lg:col-span-6">
          <div className="relative h-full min-h-[280px] sm:min-h-[380px] rounded-xl overflow-hidden border border-slate-200 bg-slate-900">
            <img
              src="/src/assets/images/hero_road_safety_1797684093466.jpg"
              alt="Motorcycle and scooter riders wearing helmets at a modern city intersection"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-slate-950/75 via-slate-950/20 to-transparent" />
            <div className="absolute bottom-5 left-5 right-5 text-white">
              <div className="text-xs font-mono text-slate-200">
                {h.heroCaption}
              </div>
              <p className="text-sm font-medium mt-1 text-white/95">
                {h.heroSub}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Operational Pillar Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        <button
          type="button"
          onClick={() => onNavigate('live')}
          className="text-left bg-white border border-slate-200 rounded-xl p-6 hover:border-slate-400 transition-colors group"
        >
          <Camera className="w-5 h-5 text-slate-900 mb-3" />
          <h2 className="text-base font-semibold text-slate-900">{h.pillarLiveTitle}</h2>
          <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
            {h.pillarLiveDesc}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('image')}
          className="text-left bg-white border border-slate-200 rounded-xl p-6 hover:border-slate-400 transition-colors group"
        >
          <ImageUp className="w-5 h-5 text-slate-900 mb-3" />
          <h2 className="text-base font-semibold text-slate-900">{h.pillarImageTitle}</h2>
          <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
            {h.pillarImageDesc}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('video')}
          className="text-left bg-white border border-slate-200 rounded-xl p-6 hover:border-slate-400 transition-colors group"
        >
          <FileVideo className="w-5 h-5 text-slate-900 mb-3" />
          <h2 className="text-base font-semibold text-slate-900">{h.pillarVideoTitle}</h2>
          <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
            {h.pillarVideoDesc}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('hardware')}
          className="text-left bg-white border border-slate-200 rounded-xl p-6 hover:border-slate-400 transition-colors group"
        >
          <Cpu className="w-5 h-5 text-slate-900 mb-3" />
          <h2 className="text-base font-semibold text-slate-900">{h.pillarHwTitle}</h2>
          <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
            {h.pillarHwDesc}
          </p>
        </button>
      </section>

      {/* Hardware & Safety Logic Overview */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch border-t border-slate-200 pt-12">
        <div className="lg:col-span-5">
          <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-900 h-full min-h-[240px]">
            <img
              src="/src/assets/images/esp32_hardware_setup_1797684093567.jpg"
              alt="ESP32-S3 microcontroller board connected to green and red LED indicators"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          </div>
        </div>
        <div className="lg:col-span-7 flex flex-col justify-center space-y-5">
          <h2 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
            {h.safetyTitle}
          </h2>
          <p className="text-sm sm:text-base text-slate-600 leading-relaxed max-w-2xl">
            {h.safetyDesc}
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-2">
            <div className="border border-emerald-200 bg-emerald-50 rounded-lg p-4">
              <div className="flex items-center gap-2 text-emerald-900 font-semibold text-sm">
                <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                {h.safeCardTitle}
              </div>
              <p className="text-xs text-emerald-800 mt-1.5">
                {h.safeCardDesc}
              </p>
            </div>
            <div className="border border-red-200 bg-red-50 rounded-lg p-4">
              <div className="text-red-900 font-semibold text-sm">{h.warnCardTitle}</div>
              <p className="text-xs text-red-800 mt-1.5">
                {h.warnCardDesc}
              </p>
            </div>
            <div className="border border-amber-200 bg-amber-50 rounded-lg p-4">
              <div className="text-amber-900 font-semibold text-sm">{h.uncCardTitle}</div>
              <p className="text-xs text-amber-800 mt-1.5">
                {h.uncCardDesc}
              </p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
