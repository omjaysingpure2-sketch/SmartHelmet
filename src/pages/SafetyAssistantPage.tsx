import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  MapPin,
  MessageSquare,
  Phone,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Volume2,
} from 'lucide-react';
import { safeApiFetch } from '../lib/apiClient';
import {
  buildPersonalizedRecommendations,
  computeRealDetectionStats,
  getDailySafetyTip,
  SAFETY_LEARNING,
  SAFETY_QUICK_PROMPTS,
} from '../lib/safetyEducation';
import { captureGpsLocationOnce, speakAlert } from '../lib/voiceAndGps';
import type { AppLanguage, StoredDetectionRecord } from '../types/detection';
import type { AppPage } from './HomePage';

interface Props {
  detections: StoredDetectionRecord[];
  language: AppLanguage;
  voiceAlertsEnabled: boolean;
  onNavigate: (page: AppPage) => void;
}

type SafetyTab = 'chat' | 'recommendations' | 'learning' | 'emergency';
type ChatMode = 'standard' | 'search' | 'maps';

interface GroundingSource {
  title: string;
  url: string;
  sourceType: 'web' | 'map';
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  language: AppLanguage;
  sources?: GroundingSource[];
  groundingNotice?: string;
}

const LABELS: Record<
  AppLanguage,
  {
    title: string;
    subtitle: string;
    tabChat: string;
    tabRec: string;
    tabLearn: string;
    tabEmerg: string;
    welcome: string;
    placeholder: string;
    send: string;
    thinking: string;
    dailyTip: string;
    weeklyTitle: string;
    quickPrompts: string;
    chatDisclaimer: string;
    call112: string;
    confirmCall112: string;
    cancel: string;
    copyGps: string;
    gpsCopied: string;
    listen: string;
    goLive: string;
  }
> = {
  en: {
    title: 'AI Road Safety Assistant & Education',
    subtitle:
      'Ask multilingual road-safety questions, review real-history recommendations, learn traffic rules, and access emergency guidance.',
    tabChat: 'AI Chatbot',
    tabRec: 'Recommendations',
    tabLearn: 'Safety Learning',
    tabEmerg: 'Emergency (112)',
    welcome:
      'Always wear a properly fitted helmet while riding. Ask me anything about helmet safety, motorcycle/scooter precautions, traffic rules, night or rainy riding, or accident prevention.',
    placeholder: 'Ask a road-safety or helmet question…',
    send: 'Send',
    thinking: 'Thinking…',
    dailyTip: 'Daily Safety Tip',
    weeklyTitle: 'Weekly Safety Summary (Real Records)',
    quickPrompts: 'Suggested Questions',
    chatDisclaimer:
      'Educational guidance only — not a substitute for police, doctors, legal counsel, or emergency services.',
    call112: 'Dial Emergency 112',
    confirmCall112: 'Confirm to open your phone dialer for India Emergency Services (112)?',
    cancel: 'Cancel',
    copyGps: 'Check My Current GPS (Manual)',
    gpsCopied: 'Coordinates copied to clipboard.',
    listen: 'Listen',
    goLive: 'Go to Live Detection',
  },
  hi: {
    title: 'AI सड़क सुरक्षा सहायक एवं शिक्षा',
    subtitle:
      'सड़क सुरक्षा प्रश्न पूछें, वास्तविक इतिहास आधारित सुझाव देखें, ट्रैफिक नियम सीखें और आपातकालीन मार्गदर्शन पाएं।',
    tabChat: 'AI चैटबॉट',
    tabRec: 'सुझाव',
    tabLearn: 'सुरक्षा शिक्षा',
    tabEmerg: 'आपातकाल (112)',
    welcome:
      'वाहन चलाते समय हमेशा सही तरीके से हेलमेट पहनें। हेलमेट सुरक्षा, दोपहिया सावधानियां, ट्रैफिक नियम, रात या बारिश में ड्राइविंग और दुर्घटना बचाव से जुड़ा कोई भी प्रश्न पूछें।',
    placeholder: 'सड़क सुरक्षा या हेलमेट से जुड़ा प्रश्न लिखें…',
    send: 'भेजें',
    thinking: 'उत्तर तैयार हो रहा है…',
    dailyTip: 'आज का सुरक्षा सुझाव',
    weeklyTitle: 'साप्ताहिक सुरक्षा सारांश (वास्तविक रिकॉर्ड)',
    quickPrompts: 'सुझाए गए प्रश्न',
    chatDisclaimer:
      'केवल जागरूकता हेतु — यह पुलिस, डॉक्टर, कानूनी सलाह या आपातकालीन सेवा का विकल्प नहीं है।',
    call112: 'आपातकालीन 112 डायल करें',
    confirmCall112: 'क्या आप भारत आपातकालीन सेवा (112) के लिए फ़ोन डायलर खोलना चाहते हैं?',
    cancel: 'रद्द करें',
    copyGps: 'मेरा वर्तमान GPS देखें (मैनुअल)',
    gpsCopied: 'लोकेशन निर्देशांक कॉपी हो गए।',
    listen: 'सुनें',
    goLive: 'लाइव डिटेक्शन पर जाएं',
  },
  mr: {
    title: 'AI रस्ता सुरक्षा सहाय्यक आणि शिक्षण',
    subtitle:
      'रस्ता सुरक्षेबद्दल प्रश्न विचारा, प्रत्यक्ष नोंदींवर आधारित सूचना पहा, वाहतूक नियम शिका आणि आपत्कालीन माहिती मिळवा.',
    tabChat: 'AI चॅटबॉट',
    tabRec: 'सूचना',
    tabLearn: 'सुरक्षा शिक्षण',
    tabEmerg: 'आपत्कालीन (112)',
    welcome:
      'वाहन चालवताना नेहमी योग्य प्रकारे हेल्मेट घाला. हेल्मेट सुरक्षा, दुचाकी काळजी, वाहतूक नियम, रात्रीचा किंवा पावसाळी प्रवास आणि अपघात प्रतिबंधाबाबत कोणताही प्रश्न विचारा.',
    placeholder: 'रस्ता सुरक्षा किंवा हेल्मेटबाबत प्रश्न लिहा…',
    send: 'पाठवा',
    thinking: 'उत्तर तयार होत आहे…',
    dailyTip: 'आजची सुरक्षा सूचना',
    weeklyTitle: 'साप्ताहिक सुरक्षा सारांश (प्रत्यक्ष नोंदी)',
    quickPrompts: 'सुचवलेले प्रश्न',
    chatDisclaimer:
      'फक्त मार्गदर्शनासाठी — हे पोलीस, डॉक्टर, कायदेशीर सल्ला किंवा आपत्कालीन सेवेचा पर्याय नाही.',
    call112: 'आपत्कालीन 112 कॉल करा',
    confirmCall112: 'भारताची आपत्कालीन सेवा (112) डायल करण्यासाठी फोन डायलर उघडायचा का?',
    cancel: 'रद्द करा',
    copyGps: 'माझे सध्याचे GPS पहा (मॅन्युअल)',
    gpsCopied: 'GPS स्थान कॉपी केले.',
    listen: 'ऐका',
    goLive: 'लाईव्ह डिटेक्शनवर जा',
  },
};

function TrafficSignSvg({
  code,
}: {
  code: 'stop' | 'speed' | 'no_entry' | 'helmet' | 'pedestrian' | 'slippery';
}) {
  switch (code) {
    case 'stop':
      return (
        <svg viewBox="0 0 64 64" className="w-12 h-12 shrink-0" aria-hidden="true">
          <polygon points="20,4 44,4 60,20 60,44 44,60 20,60 4,44 4,20" fill="#DC2626" stroke="#7F1D1D" strokeWidth="2" />
          <text x="32" y="36" textAnchor="middle" fill="#FFFFFF" fontSize="13" fontWeight="700">STOP</text>
        </svg>
      );
    case 'speed':
      return (
        <svg viewBox="0 0 64 64" className="w-12 h-12 shrink-0" aria-hidden="true">
          <circle cx="32" cy="32" r="27" fill="#FFFFFF" stroke="#DC2626" strokeWidth="6" />
          <text x="32" y="38" textAnchor="middle" fill="#0F172A" fontSize="18" fontWeight="700">40</text>
        </svg>
      );
    case 'no_entry':
      return (
        <svg viewBox="0 0 64 64" className="w-12 h-12 shrink-0" aria-hidden="true">
          <circle cx="32" cy="32" r="28" fill="#DC2626" />
          <rect x="13" y="26" width="38" height="12" rx="2" fill="#FFFFFF" />
        </svg>
      );
    case 'helmet':
      return (
        <svg viewBox="0 0 64 64" className="w-12 h-12 shrink-0" aria-hidden="true">
          <circle cx="32" cy="32" r="28" fill="#0F172A" />
          <path d="M18 35 C18 22, 46 22, 46 35 L46 42 L34 42 L34 35 L43 35 C42 27, 22 27, 21 35 L26 42 L18 42 Z" fill="#FFFFFF" />
          <rect x="24" y="42" width="14" height="3.5" rx="1.5" fill="#10B981" />
        </svg>
      );
    case 'pedestrian':
      return (
        <svg viewBox="0 0 64 64" className="w-12 h-12 shrink-0" aria-hidden="true">
          <polygon points="32,6 59,56 5,56" fill="#FEF3C7" stroke="#D97706" strokeWidth="4" strokeLinejoin="round" />
          <circle cx="32" cy="24" r="3.5" fill="#0F172A" />
          <path d="M32 29 L32 39 M26 33 L38 33 M32 39 L27 48 M32 39 L37 48" stroke="#0F172A" strokeWidth="3" strokeLinecap="round" />
        </svg>
      );
    case 'slippery':
      return (
        <svg viewBox="0 0 64 64" className="w-12 h-12 shrink-0" aria-hidden="true">
          <polygon points="32,6 59,56 5,56" fill="#FEF3C7" stroke="#D97706" strokeWidth="4" strokeLinejoin="round" />
          <path d="M23 36 C28 33, 36 33, 41 36 L43 41 L21 41 Z" fill="#0F172A" />
          <path d="M22 47 Q27 43 32 47 T42 47" fill="none" stroke="#DC2626" strokeWidth="2.5" strokeLinecap="round" />
          <path d="M24 52 Q29 48 34 52" fill="none" stroke="#DC2626" strokeWidth="2" strokeLinecap="round" />
        </svg>
      );
  }
}

export function SafetyAssistantPage({
  detections,
  language,
  voiceAlertsEnabled,
  onNavigate,
}: Props) {
  const ui = LABELS[language] || LABELS.en;
  const learn = SAFETY_LEARNING[language] || SAFETY_LEARNING.en;
  const dailyTip = useMemo(() => getDailySafetyTip(language), [language]);
  const rec = useMemo(() => buildPersonalizedRecommendations(detections, language), [detections, language]);
  const stats = useMemo(() => computeRealDetectionStats(detections), [detections]);

  const [tab, setTab] = useState<SafetyTab>('chat');
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      id: 'welcome',
      role: 'assistant',
      content: ui.welcome,
      language,
    },
  ]);
  const [input, setInput] = useState('');
  const [chatMode, setChatMode] = useState<ChatMode>('standard');
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const [confirmDial, setConfirmDial] = useState(false);
  const [gpsText, setGpsText] = useState<string | null>(null);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsCopied, setGpsCopied] = useState(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setMessages((prev) =>
      prev.length === 1 && prev[0].id === 'welcome'
        ? [{ id: 'welcome', role: 'assistant', content: LABELS[language].welcome, language }]
        : prev
    );
  }, [language]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const sendQuestion = async (rawText: string) => {
    const clean = rawText.trim();
    if (!clean || sending) return;

    setChatError(null);
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: clean,
      language,
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setSending(true);

    try {
      const historyPayload = messages
        .filter((m) => m.id !== 'welcome')
        .slice(-6)
        .map((m) => ({ role: m.role, content: m.content }));

      let locationPayload: { latitude: number; longitude: number } | undefined;
      if (chatMode === 'maps') {
        const gps = await captureGpsLocationOnce(true).catch(() => null);
        if (gps?.available && gps.latitude !== null && gps.longitude !== null) {
          locationPayload = { latitude: gps.latitude, longitude: gps.longitude };
        }
      }

      const payload = await safeApiFetch<{
        reply?: string;
        sources?: GroundingSource[];
        groundingNotice?: string;
      }>('/api/safety/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: clean,
          language,
          history: historyPayload,
          statsSummary: detections.length > 0 ? stats : null,
          mode: chatMode,
          ...(locationPayload ? { location: locationPayload } : {}),
        }),
      });

      const replyText = String(payload.reply || '').trim();
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: replyText,
          language,
          sources: Array.isArray(payload.sources) ? payload.sources : [],
          groundingNotice: payload.groundingNotice,
        },
      ]);
    } catch (err) {
      const raw = err instanceof Error ? err.message : 'Unable to reach AI Road Safety Assistant.';
      const msg =
        /failed to fetch|networkerror|load failed/i.test(raw)
          ? 'Backend disconnected. Check that the Express server is running and try again.'
          : raw;
      setChatError(msg);
    } finally {
      setSending(false);
    }
  };

  const handleManualGps = async () => {
    setGpsLoading(true);
    setGpsCopied(false);
    try {
      const gps = await captureGpsLocationOnce(true);
      setGpsText(gps.statusMessage);
      if (gps.available && gps.latitude !== null && gps.longitude !== null) {
        const coords = `${gps.latitude.toFixed(6)}, ${gps.longitude.toFixed(6)}`;
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(coords).catch(() => {});
          setGpsCopied(true);
        }
      }
    } finally {
      setGpsLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="space-y-1">
        <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight">
          {ui.title}
        </h1>
        <p className="text-sm text-slate-600">{ui.subtitle}</p>
      </div>

      {/* Daily Safety Tip Banner */}
      <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-5 py-3.5 flex items-start gap-3">
        <Sparkles className="w-4 h-4 text-emerald-700 mt-0.5 shrink-0" />
        <div className="text-sm text-emerald-900">
          <span className="font-semibold">{ui.dailyTip}: </span>
          <span>{dailyTip}</span>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit">
        {(
          [
            ['chat', ui.tabChat, MessageSquare],
            ['recommendations', ui.tabRec, ShieldCheck],
            ['learning', ui.tabLearn, BookOpen],
            ['emergency', ui.tabEmerg, Phone],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              tab === key
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: AI CHATBOT */}
      {tab === 'chat' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
            <div className="p-5 space-y-4 max-h-[430px] overflow-y-auto">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[85%] rounded-xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                      m.role === 'user'
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-900 border border-slate-200'
                    }`}
                  >
                    {m.content}
                  </div>
                  {m.role === 'assistant' && m.groundingNotice && (
                    <p className="mt-1 text-[11px] text-amber-700 max-w-[85%]">
                      {m.groundingNotice}
                    </p>
                  )}
                  {m.role === 'assistant' && m.sources && m.sources.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1.5 max-w-[85%]">
                      {m.sources.map((src) => (
                        <a
                          key={src.url}
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-200 bg-white text-[11px] text-sky-700 hover:bg-slate-50 hover:underline max-w-[260px] truncate"
                        >
                          {src.sourceType === 'map' ? (
                            <MapPin className="w-3 h-3 shrink-0" />
                          ) : (
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          )}
                          <span className="truncate">{src.title}</span>
                        </a>
                      ))}
                    </div>
                  )}
                  {m.role === 'assistant' && (
                    <button
                      type="button"
                      onClick={() =>
                        speakAlert({
                          text: m.content,
                          alertKey: `chat:${m.id}`,
                          language: m.language,
                          enabled: true,
                          cooldownMs: 0,
                        })
                      }
                      className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-900"
                    >
                      <Volume2 className="w-3 h-3" />
                      {ui.listen}
                    </button>
                  )}
                </div>
              ))}
              {sending && (
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{ui.thinking}</span>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            {chatError && (
              <div className="mx-5 mb-3 flex items-start gap-2 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                <AlertTriangle className="w-4 h-4 text-red-600 mt-0.5 shrink-0" />
                <span>{chatError}</span>
              </div>
            )}

            <div className="border-t border-slate-200 bg-slate-50 p-4 space-y-2.5">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setChatMode('standard')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border font-medium transition-colors ${
                    chatMode === 'standard'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  <Sparkles className="w-3 h-3" />
                  Standard
                </button>
                <button
                  type="button"
                  onClick={() => setChatMode('search')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border font-medium transition-colors ${
                    chatMode === 'search'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  <Globe className="w-3 h-3" />
                  Latest Rules (Web Search)
                </button>
                <button
                  type="button"
                  onClick={() => setChatMode('maps')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border font-medium transition-colors ${
                    chatMode === 'maps'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                  }`}
                >
                  <MapPin className="w-3 h-3" />
                  Nearby Help (Maps)
                </button>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendQuestion(input);
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder={ui.placeholder}
                  disabled={sending}
                  className="flex-1 min-w-0 px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
                <button
                  type="submit"
                  disabled={sending || !input.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Send className="w-4 h-4" />
                  {ui.send}
                </button>
              </form>
            </div>
          </div>

          <div className="lg:col-span-4 space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h2 className="text-sm font-semibold text-slate-900">{ui.quickPrompts}</h2>
              <div className="space-y-2">
                {SAFETY_QUICK_PROMPTS[language].map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={sending}
                    onClick={() => void sendQuestion(prompt)}
                    className="w-full text-left px-3 py-2 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 hover:border-slate-300 transition-colors disabled:opacity-50"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>

            <p className="text-xs text-slate-500 leading-relaxed px-1">{ui.chatDisclaimer}</p>
          </div>
        </div>
      )}

      {/* TAB 2: PERSONALIZED RECOMMENDATIONS */}
      {tab === 'recommendations' && (
        <div className="space-y-5">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-2">
            <h2 className="text-base font-semibold text-slate-900">{ui.weeklyTitle}</h2>
            <p className="text-sm text-slate-600 leading-relaxed">{rec.weeklySummary}</p>
            {rec.hasEnoughData && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3">
                <div className="border border-slate-200 rounded-lg p-3 bg-slate-50">
                  <div className="text-xs text-slate-500">Saved Records</div>
                  <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                    {rec.stats.totalRecords}
                  </div>
                </div>
                <div className="border border-slate-200 rounded-lg p-3 bg-slate-50">
                  <div className="text-xs text-slate-500">Helmet On</div>
                  <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-0.5">
                    {rec.stats.helmetCount}
                  </div>
                </div>
                <div className="border border-slate-200 rounded-lg p-3 bg-slate-50">
                  <div className="text-xs text-slate-500">No Helmet</div>
                  <div className="text-xl font-bold font-mono tabular-nums text-red-700 mt-0.5">
                    {rec.stats.noHelmetCount}
                  </div>
                </div>
                <div className="border border-slate-200 rounded-lg p-3 bg-slate-50">
                  <div className="text-xs text-slate-500">Triple Riding</div>
                  <div className="text-xl font-bold font-mono tabular-nums text-red-700 mt-0.5">
                    {rec.stats.tripleRidingCount}
                  </div>
                </div>
              </div>
            )}
          </div>

          {!rec.hasEnoughData ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
              <p className="text-sm text-slate-600 max-w-lg mx-auto">{rec.weeklySummary}</p>
              <button
                type="button"
                onClick={() => onNavigate('live')}
                className="inline-flex items-center px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800"
              >
                {ui.goLive}
              </button>
            </div>
          ) : rec.items.length === 0 ? (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-6 text-sm text-emerald-900 flex items-center gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>{rec.weeklySummary}</span>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {rec.items.map((item) => (
                <div
                  key={item.id}
                  className={`rounded-xl border p-5 space-y-1.5 ${
                    item.severity === 'warning'
                      ? 'bg-red-50 border-red-200'
                      : item.severity === 'safe'
                        ? 'bg-emerald-50 border-emerald-200'
                        : 'bg-amber-50 border-amber-200'
                  }`}
                >
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    {item.severity === 'warning' ? (
                      <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
                    ) : item.severity === 'safe' ? (
                      <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    )}
                    <span>{item.title}</span>
                  </div>
                  <p className="text-sm text-slate-700 leading-relaxed">{item.body}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: SAFETY LEARNING SECTION */}
      {tab === 'learning' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            <div className="lg:col-span-5">
              <img
                src="/src/assets/images/rider_helmet_ref_1797684094853.jpg"
                alt="Rider wearing a properly fitted full-face protective helmet"
                referrerPolicy="no-referrer"
                className="w-full h-full min-h-[220px] object-cover rounded-xl border border-slate-200"
              />
            </div>
            <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-3">
              <h2 className="text-base font-semibold text-slate-900">{learn.helmetGuideTitle}</h2>
              <ul className="space-y-2 text-sm text-slate-700 list-disc pl-5 leading-relaxed">
                {learn.helmetGuidePoints.map((pt) => (
                  <li key={pt}>{pt}</li>
                ))}
              </ul>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">{learn.wearingTitle}</h3>
              <ol className="space-y-2 text-xs text-slate-700 list-decimal pl-4 leading-relaxed">
                {learn.wearingSteps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">{learn.maintenanceTitle}</h3>
              <ul className="space-y-2 text-xs text-slate-700 list-disc pl-4 leading-relaxed">
                {learn.maintenancePoints.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">{learn.mistakesTitle}</h3>
              <ul className="space-y-2 text-xs text-slate-700 list-disc pl-4 leading-relaxed">
                {learn.mistakesPoints.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-900">{learn.signsTitle}</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {learn.signs.map((sign) => (
                <div
                  key={sign.code}
                  className="flex items-start gap-3.5 p-4 rounded-lg bg-slate-50 border border-slate-200"
                >
                  <TrafficSignSvg code={sign.code} />
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900">{sign.label}</div>
                    <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">{sign.desc}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: EMERGENCY ASSISTANCE (INDIA 112) */}
      {tab === 'emergency' && (
        <div className="space-y-5 max-w-3xl">
          <div className="bg-slate-900 text-white rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1">
                <h2 className="font-display text-xl font-bold">{learn.emergencyTitle}</h2>
                <p className="text-sm text-slate-300">{learn.emergencySubtitle}</p>
              </div>
              <div className="text-3xl font-bold font-mono tabular-nums text-white bg-red-600 px-4 py-1.5 rounded-lg">
                112
              </div>
            </div>

            {!confirmDial ? (
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setConfirmDial(true)}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors"
                >
                  <Phone className="w-4 h-4" />
                  {ui.call112}
                </button>
                <button
                  type="button"
                  disabled={gpsLoading}
                  onClick={() => void handleManualGps()}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold bg-slate-800 text-white border border-slate-700 rounded-lg hover:bg-slate-700 disabled:opacity-60"
                >
                  {gpsLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <MapPin className="w-4 h-4" />}
                  {ui.copyGps}
                </button>
              </div>
            ) : (
              <div className="bg-slate-800 border border-slate-700 rounded-lg p-4 space-y-3">
                <p className="text-xs text-slate-200">{ui.confirmCall112}</p>
                <div className="flex items-center gap-2.5">
                  <a
                    href="tel:112"
                    onClick={() => setConfirmDial(false)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-red-600 text-white rounded-lg hover:bg-red-700"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    112
                  </a>
                  <button
                    type="button"
                    onClick={() => setConfirmDial(false)}
                    className="px-4 py-2 text-xs font-semibold bg-slate-700 text-slate-100 rounded-lg hover:bg-slate-600"
                  >
                    {ui.cancel}
                  </button>
                </div>
              </div>
            )}

            {gpsText && (
              <div className="text-xs text-slate-200 flex flex-wrap items-center gap-2">
                <span className="font-mono">{gpsText}</span>
                {gpsCopied && (
                  <span className="inline-flex items-center gap-1 text-emerald-400">
                    <Copy className="w-3 h-3" />
                    {ui.gpsCopied}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
            <h3 className="text-base font-semibold text-slate-900">Accident Response Checklist</h3>
            <ol className="space-y-2.5 text-sm text-slate-700 list-decimal pl-5 leading-relaxed">
              {learn.emergencySteps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </div>

          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-xs text-amber-900 leading-relaxed flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-600 mt-0.5 shrink-0" />
            <span>{learn.emergencyDisclaimer}</span>
          </div>
        </div>
      )}
    </div>
  );
}
