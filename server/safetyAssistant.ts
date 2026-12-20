import { GoogleGenAI } from '@google/genai';
import type { AppLanguage } from '../src/types/detection.ts';

export const SAFETY_CHAT_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_CHAT_MODELS = ['gemini-3.5-flash-lite', 'gemini-helium'] as const;

function isRateLimitError(err: unknown): boolean {
  const raw = String(err instanceof Error ? err.message : err).toLowerCase();
  return (
    raw.includes('429') ||
    raw.includes('rate limit') ||
    raw.includes('quota') ||
    raw.includes('resource_exhausted')
  );
}

let cachedClient: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.trim().length === 0) {
    throw new Error('AI Road Safety Assistant is unavailable: GEMINI_API_KEY is not configured on the server.');
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedClient;
}

export interface ChatTurnInput {
  role: 'user' | 'assistant';
  content: string;
}

export interface DetectionStatsSummary {
  totalRecords: number;
  totalRiders: number;
  helmetCount: number;
  noHelmetCount: number;
  tripleRidingCount: number;
  uncertainCount: number;
  compliancePct: number | null;
  recent7DaysViolations: number;
}

const LANGUAGE_NAME: Record<AppLanguage, string> = {
  en: 'English',
  hi: 'Hindi (हिन्दी, Devanagari script)',
  mr: 'Marathi (मराठी, Devanagari script)',
};

function sanitizeStats(raw: unknown): DetectionStatsSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Record<string, unknown>;
  const num = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v)) : 0);
  const totalRecords = num(s.totalRecords);
  if (totalRecords === 0) return null;
  const complianceRaw = Number(s.compliancePct);
  return {
    totalRecords,
    totalRiders: num(s.totalRiders),
    helmetCount: num(s.helmetCount),
    noHelmetCount: num(s.noHelmetCount),
    tripleRidingCount: num(s.tripleRidingCount),
    uncertainCount: num(s.uncertainCount),
    compliancePct: Number.isFinite(complianceRaw) ? Math.max(0, Math.min(100, Math.round(complianceRaw * 10) / 10)) : null,
    recent7DaysViolations: num(s.recent7DaysViolations),
  };
}

export type SafetyChatMode = 'standard' | 'search' | 'maps';

export interface GroundingSource {
  title: string;
  url: string;
  sourceType: 'web' | 'map';
}

export interface SafetyAssistantLocation {
  latitude: number;
  longitude: number;
}

function sanitizeLocation(raw: unknown): SafetyAssistantLocation | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const lat = Number(obj.latitude);
  const lng = Number(obj.longitude);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180
  ) {
    return null;
  }
  return { latitude: lat, longitude: lng };
}

function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function extractSourcesFromInteraction(
  interaction: unknown,
  defaultType: 'web' | 'map'
): GroundingSource[] {
  const seen = new Set<string>();
  const out: GroundingSource[] = [];
  const pushSource = (url: unknown, title: unknown, sourceType: 'web' | 'map') => {
    if (typeof url !== 'string' || !isSafeExternalUrl(url)) return;
    if (seen.has(url)) return;
    seen.add(url);
    out.push({
      url,
      title: typeof title === 'string' && title.trim() ? title.trim() : url,
      sourceType,
    });
  };

  const steps = Array.isArray((interaction as { steps?: unknown[] })?.steps)
    ? ((interaction as { steps: Array<Record<string, unknown>> }).steps)
    : [];

  for (const step of steps) {
    if (step?.type === 'google_maps_result' && Array.isArray(step.result)) {
      for (const res of step.result as Array<Record<string, unknown>>) {
        if (Array.isArray(res?.places)) {
          for (const place of res.places as Array<Record<string, unknown>>) {
            pushSource(place?.url, place?.name, 'map');
          }
        }
      }
    } else if (step?.type === 'model_output' && Array.isArray(step.content)) {
      for (const block of step.content as Array<Record<string, unknown>>) {
        if (block?.type === 'text' && Array.isArray(block.annotations)) {
          for (const ann of block.annotations as Array<Record<string, unknown>>) {
            if (ann?.type === 'place_citation') {
              pushSource(ann?.url, ann?.name, 'map');
            } else if (ann?.type === 'url_citation') {
              pushSource(ann?.url, ann?.title, defaultType);
            }
          }
        }
      }
    }
  }

  return out.slice(0, 8);
}

export async function askRoadSafetyAssistant(params: {
  message: string;
  language: AppLanguage;
  history?: ChatTurnInput[];
  statsSummary?: unknown;
  mode?: SafetyChatMode;
  location?: unknown;
}): Promise<{
  reply: string;
  model: string;
  language: AppLanguage;
  mode: SafetyChatMode;
  grounded: boolean;
  sources: GroundingSource[];
  groundingNotice?: string;
}> {
  const ai = getAiClient();
  const language: AppLanguage =
    params.language === 'hi' || params.language === 'mr' ? params.language : 'en';
  const requestedMode: SafetyChatMode =
    params.mode === 'search' || params.mode === 'maps' ? params.mode : 'standard';
  const cleanMessage = String(params.message || '').trim().slice(0, 1200);
  if (!cleanMessage) {
    throw new Error('Please enter a road-safety question.');
  }

  const userLocation = sanitizeLocation(params.location);
  const stats = sanitizeStats(params.statsSummary);
  const statsContext = stats
    ? `REAL USER DETECTION HISTORY SUMMARY (strictly factual, from saved records — do not invent any additional numbers):
- Total saved detection records: ${stats.totalRecords}
- Total verified riders: ${stats.totalRiders}
- Riders wearing helmets: ${stats.helmetCount}
- No-helmet violations: ${stats.noHelmetCount}
- Triple-riding violations: ${stats.tripleRidingCount}
- Uncertain frames (no violation counted): ${stats.uncertainCount}
- Helmet compliance rate: ${stats.compliancePct !== null ? `${stats.compliancePct}%` : 'not enough definite rider records'}
- Violations in the last 7 days: ${stats.recent7DaysViolations}`
    : 'REAL USER DETECTION HISTORY SUMMARY: No detection records exist yet. If the user asks about their personal history or stats, state clearly that there is not enough recorded data yet.';

  const systemInstruction = `You are HelmGuard AI, a calm, clear, and trustworthy Road Safety Assistant inside a Smart Helmet Detection and Rider Safety Monitoring System.

LANGUAGE REQUIREMENT:
- Respond STRICTLY in ${LANGUAGE_NAME[language]}.
- Keep sentences short, simple, and practical for everyday motorcycle and scooter riders.

SCOPE & TOPICS:
- Answer questions about helmet safety, certified helmets (e.g., BIS/ISI in India, DOT, ECE standards), proper helmet fit/strap fastening, motorcycle & scooter safety, road traffic rules, safe driving habits, triple-riding risks, night driving precautions, rainy/wet weather riding, accident prevention, and general road safety awareness.
- When live Search or Maps tools are enabled, use them for up-to-date Indian traffic rules/fines or nearby hospitals, police stations, traffic offices, and helmet/safety service centers.
- If the user asks a question unrelated to road safety, politely mention that you specialize in road safety and helmet guidance.
- If you do not know an exact local fine amount or specific state law detail, say so honestly instead of guessing.

SAFETY & ACCURACY RULES:
- Never claim to replace police, doctors, paramedics, or emergency services.
- For serious accidents or medical emergencies, advise contacting India's emergency number 112 (or the local emergency service) immediately and avoiding moving seriously injured people unless there is immediate danger (like fire or oncoming traffic).
- Never invent or fabricate user activity, detection counts, statistics, URLs, or locations. Rely strictly on the summary and tool results provided.

${statsContext}

RESPONSE FORMAT:
- Keep answers concise (typically 3–6 short sentences or a compact numbered/bullet list).
- Use plain text without excessive markdown headers or emojis.`;

  const priorTurns = Array.isArray(params.history)
    ? params.history
        .slice(-6)
        .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
        .map((m) => ({
          role: m.role,
          content: m.content.trim().slice(0, 600),
        }))
        .filter((m) => m.content.length > 0)
    : [];

  const transcriptParts: string[] = [];
  if (priorTurns.length > 0) {
    transcriptParts.push('Previous conversation context:');
    for (const turn of priorTurns) {
      transcriptParts.push(`${turn.role === 'user' ? 'User' : 'Assistant'}: ${turn.content}`);
    }
    transcriptParts.push('');
  }
  transcriptParts.push(`User question: ${cleanMessage}`);
  const promptInput = transcriptParts.join('\n');

  let reply = '';
  let usedModel: string = SAFETY_CHAT_MODEL;
  let grounded = false;
  let sources: GroundingSource[] = [];
  let groundingNotice: string | undefined;
  let lastError: unknown = null;

  // Attempt grounded call on gemini-helium when search or maps mode is explicitly requested
  if (requestedMode === 'search' || requestedMode === 'maps') {
    const tools =
      requestedMode === 'search'
        ? [{ type: 'google_search' as const }]
        : [
            {
              type: 'google_maps' as const,
              ...(userLocation
                ? { latitude: userLocation.latitude, longitude: userLocation.longitude }
                : {}),
            },
          ];

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: systemInstruction,
        input: promptInput,
        tools,
        generation_config: {
          thinking_level: 'low',
        },
        store: false,
      });

      reply = interaction.output_text?.trim() || '';
      usedModel = 'gemini-helium';
      if (reply) {
        grounded = true;
        sources = extractSourcesFromInteraction(
          interaction,
          requestedMode === 'maps' ? 'map' : 'web'
        );
        return {
          reply,
          model: usedModel,
          language,
          mode: requestedMode,
          grounded,
          sources,
        };
      }
    } catch (err) {
      lastError = err;
      if (isRateLimitError(err)) {
        groundingNotice =
          'Live Google Search/Maps grounding quota is temporarily reached on this API key; showing a standard safety response instead.';
      } else {
        groundingNotice =
          'Live grounding could not complete right now; showing a standard safety response instead.';
      }
    }
  }

  for (const candidateModel of FALLBACK_CHAT_MODELS) {
    try {
      const interaction = await ai.interactions.create({
        model: candidateModel,
        system_instruction: systemInstruction,
        input: promptInput,
        generation_config: {
          thinking_level: 'low',
        },
        store: false,
      });

      reply = interaction.output_text?.trim() || '';
      usedModel = candidateModel;
      if (reply) break;
      lastError = new Error('The AI Road Safety Assistant returned an empty response. Please try again.');
    } catch (err) {
      lastError = err;
      if (!isRateLimitError(err)) {
        throw err;
      }
    }
  }

  if (!reply) {
    throw lastError instanceof Error
      ? lastError
      : new Error('The AI Road Safety Assistant returned an empty response. Please try again.');
  }

  return {
    reply,
    model: usedModel,
    language,
    mode: requestedMode,
    grounded,
    sources,
    ...(groundingNotice ? { groundingNotice } : {}),
  };
}
