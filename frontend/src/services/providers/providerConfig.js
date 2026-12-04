/**
 * Centralized Provider Endpoints, Timeouts & Rate-Limit Utilities
 * 100% Free, Key-less Public Exchange Endpoints + Local Tier-0 Backend Gateway
 */

const RUNTIME_BACKEND_SESSION_KEY = 'eclipvion_runtime_backend_url';

function getRuntimeBackendOverride() {
  if (typeof window === 'undefined') return '';
  try {
    const params = new URLSearchParams(window.location.search || '');
    const fromQuery = (params.get('backend') || '').trim();
    if (fromQuery && /^https?:\/\//i.test(fromQuery)) {
      const cleaned = fromQuery.replace(/\/+$/, '');
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.setItem(RUNTIME_BACKEND_SESSION_KEY, cleaned);
      }
      return cleaned;
    }
    if (typeof sessionStorage !== 'undefined') {
      return (sessionStorage.getItem(RUNTIME_BACKEND_SESSION_KEY) || '').trim();
    }
  } catch (_e) {
    // ignore storage/url errors
  }
  return '';
}

function resolveBackendEndpoints() {
  const runtimeOverride = getRuntimeBackendOverride();
  const rawEnv = runtimeOverride || (process.env.REACT_APP_BACKEND_URL || '').trim();
  const isSameOrigin = rawEnv === 'same-origin' || rawEnv === '/';

  const browserHost =
    typeof window !== 'undefined' && window.location?.hostname
      ? window.location.hostname
      : 'localhost';
  const isHttpsPage =
    typeof window !== 'undefined' && window.location?.protocol === 'https:';
  const isStaticCloudHost = /\.(github\.io|netlify\.app|vercel\.app|pages\.dev)$/i.test(
    browserHost
  );

  // On local/LAN dev, auto-pair with <current-host>:5000; on static HTTPS hosts (GitHub Pages), use configured REACT_APP_BACKEND_URL
  const defaultHttpBase = isStaticCloudHost
    ? 'http://localhost:5000'
    : `${isHttpsPage ? 'https' : 'http'}://${browserHost}:5000`;

  const httpBase = isSameOrigin
    ? ''
    : (rawEnv || defaultHttpBase).replace(/\/+$/, '');

  let wsBase;
  if (process.env.REACT_APP_BACKEND_WS_URL) {
    wsBase = process.env.REACT_APP_BACKEND_WS_URL.trim();
  } else if (isSameOrigin) {
    if (typeof window !== 'undefined' && window.location?.host) {
      const proto = isHttpsPage ? 'wss:' : 'ws:';
      wsBase = `${proto}//${window.location.host}/ws`;
    } else {
      wsBase = `ws://${browserHost}:5000/ws`;
    }
  } else {
    wsBase = `${httpBase.replace(/^http/i, 'ws')}/ws`;
  }

  return { httpBase, wsBase };
}

export const USER_SESSION_STORAGE_KEY = 'eclipvion_tab_session_v1';

// Purge any legacy browser localStorage / IndexedDB web cache so 100% of user & trading state lives in Backend SQLite DB
export function purgeLegacyWebCache() {
  try {
    if (typeof localStorage !== 'undefined') {
      const legacyKeys = [
        'eclipvion_user_session_v1',
        'eclipvion_user_profile_v1',
        'eclipvion_wallet_v2',
        'eclipvion_alerts_v1',
        'fav_coins',
      ];
      legacyKeys.forEach((k) => localStorage.removeItem(k));
    }
    if (typeof indexedDB !== 'undefined' && typeof indexedDB.deleteDatabase === 'function') {
      indexedDB.deleteDatabase('eclipvion_paper_db_v2');
    }
  } catch (_e) {
    // ignore storage access issues
  }
}

export function getConfiguredApiToken() {
  if (process.env.REACT_APP_API_TOKEN) {
    return process.env.REACT_APP_API_TOKEN.trim();
  }
  return '';
}

export function getConfiguredSessionToken() {
  try {
    if (typeof sessionStorage !== 'undefined') {
      return (sessionStorage.getItem(USER_SESSION_STORAGE_KEY) || '').trim();
    }
  } catch (_e) {
    // ignore storage access issues
  }
  return '';
}

export function buildBackendAuthHeaders(extraHeaders = {}) {
  const token = getConfiguredApiToken();
  const sessionToken = getConfiguredSessionToken();
  const headers = { ...extraHeaders };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (sessionToken) {
    headers['x-session-token'] = sessionToken;
  }
  return headers;
}

const resolvedBackend = resolveBackendEndpoints();

export const PROVIDER_CONFIG = {
  backend: {
    id: 'BACKEND',
    label: 'BACKEND GATEWAY',
    httpBase: resolvedBackend.httpBase,
    get wsUrl() {
      const token = getConfiguredApiToken();
      if (!token) return resolvedBackend.wsBase;
      const sep = resolvedBackend.wsBase.includes('?') ? '&' : '?';
      return `${resolvedBackend.wsBase}${sep}token=${encodeURIComponent(token)}`;
    },
    healthTimeoutMs: 2500,
  },
  binance: {
    id: 'BINANCE',
    label: 'BINANCE WS',
    restBase: 'https://api.binance.com',
    wsBase: 'wss://stream.binance.com:9443/stream',
  },
  binanceVision: {
    id: 'BINANCE_VISION',
    label: 'BINANCE VISION',
    restBase: 'https://data-api.binance.vision',
    wsBase: 'wss://data-stream.binance.vision/stream',
  },
  bybit: {
    id: 'BYBIT',
    label: 'BYBIT',
    restBase: 'https://api.bybit.com',
  },
  okx: {
    id: 'OKX',
    label: 'OKX',
    restBase: 'https://www.okx.com',
  },
};

export const STREAM_TIMING = {
  TICKER_BATCH_MS: 300,
  FETCH_TIMEOUT_MS: 8000,
  REST_POLL_MS: 10000,
  KLINE_POLL_MS: 6000,
  HEALTH_PROBE_MS: 45000,
  LATENCY_PING_MS: 25000,
  STALE_THRESHOLD_MS: 60000,
};

export const ALL_TIMEFRAMES = [
  '1m',
  '3m',
  '5m',
  '15m',
  '30m',
  '1h',
  '2h',
  '4h',
  '6h',
  '12h',
  '1d',
  '1w',
  '1M',
];

export const BYBIT_INTERVAL_MAP = {
  '1m': '1',
  '3m': '3',
  '5m': '5',
  '15m': '15',
  '30m': '30',
  '1h': '60',
  '2h': '120',
  '4h': '240',
  '6h': '360',
  '12h': '720',
  '1d': 'D',
  '1w': 'W',
  '1M': 'M',
};

export const OKX_INTERVAL_MAP = {
  '1m': '1m',
  '3m': '3m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '1h': '1H',
  '2h': '2H',
  '4h': '4H',
  '6h': '6H',
  '12h': '12H',
  '1d': '1D',
  '1w': '1W',
  '1M': '1M',
};

export class ProviderHttpError extends Error {
  constructor(message, status, retryAfterMs = 0, providerId = '') {
    super(message);
    this.name = 'ProviderHttpError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    this.providerId = providerId;
  }
}

/**
 * Fetches JSON with AbortController timeout, RTT latency measurement,
 * and explicit HTTP 429 / 418 / 451 backoff detection.
 */
export async function fetchJsonWithMetrics(url, { timeoutMs = STREAM_TIMING.FETCH_TIMEOUT_MS, providerId = '' } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = typeof performance !== 'undefined' ? performance.now() : Date.now();

  try {
    const headers =
      providerId === 'BACKEND'
        ? buildBackendAuthHeaders({ Accept: 'application/json' })
        : { Accept: 'application/json' };
    const response = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers,
    });
    const rttMs = Math.max(
      1,
      Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - start)
    );

    if (!response.ok) {
      let retryAfterMs = 0;
      const retryHeader = response.headers.get('Retry-After');
      if (retryHeader) {
        const parsedSec = Number(retryHeader);
        if (Number.isFinite(parsedSec) && parsedSec > 0) {
          retryAfterMs = parsedSec * 1000;
        }
      }
      if (response.status === 418) {
        retryAfterMs = Math.max(retryAfterMs, 180000);
      } else if (response.status === 429) {
        retryAfterMs = Math.max(retryAfterMs, 60000);
      } else if (response.status === 451) {
        retryAfterMs = Math.max(retryAfterMs, 300000);
      }
      throw new ProviderHttpError(
        `HTTP ${response.status} from ${providerId || url}`,
        response.status,
        retryAfterMs,
        providerId
      );
    }

    const data = await response.json();
    return { data, rttMs };
  } finally {
    clearTimeout(timer);
  }
}
