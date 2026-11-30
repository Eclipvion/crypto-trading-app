/**
 * Centralized Provider Endpoints, Timeouts & Rate-Limit Utilities
 * 100% Free, Key-less Public Exchange Endpoints + Local Tier-0 Backend Gateway
 */

const rawBackendHttp = (process.env.REACT_APP_BACKEND_URL || 'http://localhost:5000').replace(/\/+$/, '');
const defaultBackendWs = `${rawBackendHttp.replace(/^http/i, 'ws')}/ws`;

export const PROVIDER_CONFIG = {
  backend: {
    id: 'BACKEND',
    label: 'BACKEND GATEWAY',
    httpBase: rawBackendHttp,
    wsUrl: process.env.REACT_APP_BACKEND_WS_URL || defaultBackendWs,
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

export const BYBIT_INTERVAL_MAP = {
  '1m': '1',
  '5m': '5',
  '15m': '15',
  '1h': '60',
  '4h': '240',
  '1d': 'D',
};

export const OKX_INTERVAL_MAP = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '1h': '1H',
  '4h': '4H',
  '1d': '1D',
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
    const response = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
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
