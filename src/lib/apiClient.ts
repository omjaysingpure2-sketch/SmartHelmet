export interface ApiErrorInfo {
  status: number;
  message: string;
  isNonJson?: boolean;
  isNetworkError?: boolean;
}

export class ApiRequestError extends Error {
  public readonly status: number;
  public readonly isNonJson: boolean;
  public readonly isNetworkError: boolean;

  constructor(info: ApiErrorInfo) {
    super(info.message);
    this.name = 'ApiRequestError';
    this.status = info.status;
    this.isNonJson = Boolean(info.isNonJson);
    this.isNetworkError = Boolean(info.isNetworkError);
  }
}

/**
 * Resolves the configured API base URL.
 * - Blank/unset (default): same-origin relative `/api/...` (works on AI Studio / Cloud Run full-stack Express).
 * - Set via `VITE_API_BASE_URL` (e.g. `https://your-backend.example.com`): targets external deployed backend.
 * Never hardcodes localhost for production builds.
 */
export function getApiBaseUrl(): string {
  const configured = String(import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');
  if (!configured) return '';
  if (typeof window !== 'undefined') {
    const pageHost = window.location.hostname.toLowerCase();
    const isPageLocal = pageHost === 'localhost' || pageHost === '127.0.0.1';
    const isApiLocal = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(configured);
    if (!isPageLocal && isApiLocal) {
      console.warn(
        'Ignoring localhost VITE_API_BASE_URL on a public origin; falling back to same-origin /api/* routes.'
      );
      return '';
    }
  }
  return configured;
}

export function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base = getApiBaseUrl();
  return base ? `${base}${normalizedPath}` : normalizedPath;
}

function summarizeNonJsonBody(rawText: string, status: number, path: string): string {
  const compact = rawText.replace(/\s+/g, ' ').trim();
  const looksLikeMissingRoute =
    status === 404 ||
    /the page could not be found|cannot (get|post|put|delete)|not found/i.test(compact);
  const looksLikeHtml = /^\s*<!doctype|^\s*<html/i.test(rawText);

  if (looksLikeMissingRoute) {
    return (
      `Backend API route ${path} returned HTTP 404 (not found). ` +
      'This happens when the frontend is deployed on a static-only host without the Express server, or when VITE_API_BASE_URL is missing.'
    );
  }
  if (looksLikeHtml) {
    return (
      `Backend returned an HTML page instead of JSON for ${path} (HTTP ${status}). ` +
      'Check that the Express backend is running and serving /api/* routes, or configure VITE_API_BASE_URL.'
    );
  }
  if (status === 502 || status === 503 || status === 504) {
    return `AI detection backend is temporarily unavailable (HTTP ${status}). Please check the deployed server status and retry.`;
  }
  if (status >= 500) {
    return `AI detection backend encountered a server error (HTTP ${status}).${compact ? ` ${compact.slice(0, 140)}` : ''}`;
  }
  return `Unexpected non-JSON response from ${path} (HTTP ${status}).`;
}

function messageFromStatus(status: number, path: string): string {
  switch (status) {
    case 404:
      return `API endpoint not found (${path}, HTTP 404). Verify that the Express backend is deployed and running.`;
    case 429:
      return `AI model rate limit or daily quota reached (HTTP 429) on ${path}. Please retry later or upgrade the API key quota.`;
    case 500:
      return `AI detection backend encountered an internal server error (HTTP 500) on ${path}.`;
    case 502:
      return `Bad gateway (HTTP 502) while contacting ${path}. The deployed backend server may be restarting or down.`;
    case 503:
      return `AI detection service unavailable (HTTP 503) on ${path}. Check that GEMINI_API_KEY and the backend service are configured.`;
    default:
      return `Request to ${path} failed with HTTP ${status}.`;
  }
}

/**
 * Safe fetch wrapper that ALWAYS validates HTTP status and Content-Type before parsing JSON.
 * Prevents raw SyntaxError crashes like `Unexpected token 'T', "The page c"... is not valid JSON`.
 */
export async function safeApiFetch<T>(
  path: string,
  init?: RequestInit & { timeoutMs?: number }
): Promise<T> {
  const url = resolveApiUrl(path);
  const timeoutMs = init?.timeoutMs ?? 45000;
  const controller = new AbortController();
  let timedOut = false;
  const timer =
    typeof window !== 'undefined' && timeoutMs > 0
      ? window.setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  let resp: Response;
  try {
    const { timeoutMs: _unusedTimeout, ...fetchInit } = init || {};
    void _unusedTimeout;
    resp = await fetch(url, { ...fetchInit, signal: init?.signal ?? controller.signal });
  } catch (err) {
    if (timedOut) {
      throw new ApiRequestError({
        status: 408,
        isNetworkError: true,
        message: `AI detection request timed out after ${Math.round(timeoutMs / 1000)}s. Please check server availability and try again.`,
      });
    }
    const raw = err instanceof Error ? err.message : 'Network error';
    throw new ApiRequestError({
      status: 0,
      isNetworkError: true,
      message: `Unable to reach AI detection backend (${raw}). Verify that the Express backend server is running and accessible.`,
    });
  } finally {
    if (timer !== null) window.clearTimeout(timer);
  }

  const contentType = (resp.headers.get('content-type') || '').toLowerCase();
  const isJson = contentType.includes('application/json') || contentType.includes('+json');

  if (!isJson) {
    const text = await resp.text().catch(() => '');
    throw new ApiRequestError({
      status: resp.status,
      isNonJson: true,
      message: summarizeNonJsonBody(text, resp.status, path),
    });
  }

  let payload: unknown;
  try {
    payload = await resp.json();
  } catch {
    throw new ApiRequestError({
      status: resp.status,
      isNonJson: true,
      message: `Backend returned malformed JSON from ${path} (HTTP ${resp.status}).`,
    });
  }

  if (!resp.ok) {
    const obj = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : null;
    const serverMsg =
      typeof obj?.error === 'string' && obj.error.trim()
        ? obj.error.trim()
        : typeof obj?.message === 'string' && obj.message.trim()
          ? obj.message.trim()
          : '';

    throw new ApiRequestError({
      status: resp.status,
      message: serverMsg || messageFromStatus(resp.status, path),
    });
  }

  return payload as T;
}
