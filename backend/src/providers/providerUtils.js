const env = require('../config/env');
const coinCategories = require('../shared/coinCategories.json');

const SUPPORTED_INTERVALS = new Set([
  '1m',
  '3m',
  '5m',
  '15m',
  '30m',
  '1h',
  '2h',
  '4h',
  '6h',
  '8h',
  '12h',
  '1d',
  '3d',
  '1w',
  '1M',
]);

const INTERVAL_SECONDS = {
  '1m': 60,
  '3m': 180,
  '5m': 300,
  '15m': 900,
  '30m': 1800,
  '1h': 3600,
  '2h': 7200,
  '4h': 14400,
  '6h': 21600,
  '8h': 28800,
  '12h': 43200,
  '1d': 86400,
  '3d': 259200,
  '1w': 604800,
  '1M': 2592000,
};

const KNOWN_QUOTES = ['USDT', 'USDC', 'FDUSD', 'BUSD', 'BTC', 'ETH'];

class UpstreamHttpError extends Error {
  constructor(message, { status = 500, provider = 'unknown', retryAfterMs = 0, url = '' } = {}) {
    super(message);
    this.name = 'UpstreamHttpError';
    this.status = status;
    this.provider = provider;
    this.retryAfterMs = retryAfterMs;
    this.url = url;
  }
}

function getCategory(baseAsset) {
  if (!baseAsset) return 'Other';
  return coinCategories[String(baseAsset).toUpperCase()] || 'Other';
}

function cleanDecimalString(value, fallback = '0.00000001') {
  if (value === undefined || value === null || value === '') return fallback;
  const s = String(value).trim();
  if (!s || Number.isNaN(Number(s))) return fallback;
  if (!s.includes('.') || s.includes('e') || s.includes('E')) return s;
  return s.replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '');
}

function normalizeSymbol(rawSymbol) {
  if (!rawSymbol) return '';
  const cleaned = String(rawSymbol).trim().toUpperCase().replace(/[-/_]/g, '');
  if (!cleaned) return '';
  for (const quote of KNOWN_QUOTES) {
    if (cleaned.endsWith(quote) && cleaned.length > quote.length) {
      return cleaned;
    }
  }
  return `${cleaned}USDT`;
}

function extractBaseAsset(symbol) {
  const sym = String(symbol || '').toUpperCase();
  for (const quote of KNOWN_QUOTES) {
    if (sym.endsWith(quote) && sym.length > quote.length) {
      return sym.slice(0, -quote.length);
    }
  }
  return sym;
}

function normalizeInterval(rawInterval) {
  if (!rawInterval) return '1h';
  const trimmed = String(rawInterval).trim();
  if (trimmed === '1M') return '1M';
  return trimmed.toLowerCase();
}

function isSupportedInterval(interval) {
  return SUPPORTED_INTERVALS.has(normalizeInterval(interval));
}

function intervalToSeconds(interval) {
  const norm = normalizeInterval(interval);
  return INTERVAL_SECONDS[norm] || 3600;
}

function parseRetryAfterMs(headerVal, status = 429) {
  if (headerVal) {
    const num = Number(headerVal);
    if (Number.isFinite(num) && num > 0) {
      return Math.ceil(num * 1000);
    }
    const parsedDate = Date.parse(headerVal);
    if (!Number.isNaN(parsedDate)) {
      const diff = parsedDate - Date.now();
      if (diff > 0) return diff;
    }
  }
  if (status === 418) return 120000;
  if (status === 429) return 60000;
  return 0;
}

async function fetchJsonWithMetrics(
  url,
  { providerId = 'unknown', timeoutMs = env.HTTP_TIMEOUT_MS, fetchFn = globalThis.fetch, onLatency } = {}
) {
  const t0 = Date.now();
  let res;
  try {
    res = await fetchFn(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new UpstreamHttpError(
      `Network error contacting ${providerId}: ${err && err.message ? err.message : String(err)}`,
      { status: 0, provider: providerId, retryAfterMs: 15000, url }
    );
  }

  const latencyMs = Math.max(1, Date.now() - t0);
  if (typeof onLatency === 'function') {
    onLatency(latencyMs, providerId);
  }

  if (!res.ok) {
    const retryHeader = res.headers && typeof res.headers.get === 'function' ? res.headers.get('retry-after') : null;
    const retryAfterMs = parseRetryAfterMs(retryHeader, res.status);
    throw new UpstreamHttpError(`HTTP ${res.status} from ${providerId}`, {
      status: res.status,
      provider: providerId,
      retryAfterMs,
      url,
    });
  }

  const data = await res.json();
  return { data, latencyMs };
}

module.exports = {
  SUPPORTED_INTERVALS,
  INTERVAL_SECONDS,
  UpstreamHttpError,
  getCategory,
  cleanDecimalString,
  normalizeSymbol,
  extractBaseAsset,
  normalizeInterval,
  isSupportedInterval,
  intervalToSeconds,
  parseRetryAfterMs,
  fetchJsonWithMetrics,
};
