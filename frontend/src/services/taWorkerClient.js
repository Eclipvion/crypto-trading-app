/**
 * Candle Cache & TA Web Worker Client (taWorkerClient.js)
 * - Maintains an in-memory 500-candle cache per `${symbol}:${interval}`
 * - Deduplicates concurrent in-flight candle & analysis requests
 * - Runs `analyzeCandles(candles, includeSeries)` inside a Web Worker
 *   (with non-blocking async fallback if Worker is unavailable)
 * - Caches closed-candle results and marks open candle values `isLiveIncomplete: true`
 */
import { analyzeCandles } from '../utils/taEngine';
import { sortAndDedupeCandles } from './providers/backendProvider';

const MAX_CANDLES = 500;
const CANDLE_TTL_MS = 12000;
const MAX_ANALYSIS_CACHE = 120;

const candleCache = new Map(); // key -> { candles, fetchedAt }
const inflightCandleRequests = new Map(); // key -> Promise<candles>
const closedAnalysisCache = new Map(); // closedKey -> result
const liveAnalysisCache = new Map(); // liveKey -> result
const inflightAnalysisRequests = new Map(); // liveKey -> Promise<result>

let workerInstance = null;
let workerUnavailable = false;
let nextJobId = 1;
const pendingWorkerJobs = new Map();

function getCacheKey(symbol, interval) {
  return `${String(symbol).toUpperCase()}:${interval}`;
}

function setBoundedMap(map, key, value, maxEntries = MAX_ANALYSIS_CACHE) {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  if (map.size > maxEntries) {
    const oldestKey = map.keys().next().value;
    map.delete(oldestKey);
  }
}

function ensureWorker() {
  if (workerUnavailable) return null;
  if (workerInstance) return workerInstance;
  if (typeof Worker === 'undefined') {
    workerUnavailable = true;
    return null;
  }

  try {
    workerInstance = new Worker(new URL('./ta.worker.js', import.meta.url));
    workerInstance.onmessage = (event) => {
      const { id, ok, result, error } = event.data || {};
      const pending = pendingWorkerJobs.get(id);
      if (!pending) return;
      pendingWorkerJobs.delete(id);
      if (ok) {
        pending.resolve(result);
      } else {
        pending.reject(new Error(error || 'Worker analysis failed'));
      }
    };
    workerInstance.onerror = () => {
      // Fallback gracefully to async main-thread microtask if worker fails at runtime
      workerUnavailable = true;
      workerInstance = null;
      pendingWorkerJobs.forEach(({ candles, includeSeries, resolve }) => {
        const res = analyzeCandles(candles, includeSeries);
        resolve(res);
      });
      pendingWorkerJobs.clear();
    };
    return workerInstance;
  } catch (err) {
    workerUnavailable = true;
    workerInstance = null;
    return null;
  }
}

function runAnalysisOffThread(candles, includeSeries) {
  const worker = ensureWorker();
  if (!worker) {
    return new Promise((resolve) => {
      setTimeout(() => {
        const res = analyzeCandles(candles, Boolean(includeSeries));
        if (res && candles.length > 0) {
          res.isLiveIncomplete = candles[candles.length - 1].isClosed === false ? true : true;
        }
        resolve(res);
      }, 0);
    });
  }

  return new Promise((resolve, reject) => {
    const id = nextJobId++;
    pendingWorkerJobs.set(id, { candles, includeSeries: Boolean(includeSeries), resolve, reject });
    worker.postMessage({ id, candles, includeSeries: Boolean(includeSeries) });
  });
}

export function getCachedCandles(symbol, interval) {
  const entry = candleCache.get(getCacheKey(symbol, interval));
  return entry ? entry.candles : null;
}

export function setCachedCandles(symbol, interval, candles) {
  const key = getCacheKey(symbol, interval);
  const normalized = sortAndDedupeCandles(candles, MAX_CANDLES);
  if (normalized.length > 0) {
    normalized.forEach((c, idx) => {
      if (idx < normalized.length - 1) {
        c.isClosed = true;
      } else if (typeof c.isClosed !== 'boolean') {
        c.isClosed = false;
      }
    });
  }
  candleCache.set(key, {
    candles: normalized,
    fetchedAt: Date.now(),
  });
  return normalized;
}

export function upsertLiveCandle(symbol, interval, liveCandle) {
  if (!liveCandle || !Number.isFinite(liveCandle.time)) return null;
  const key = getCacheKey(symbol, interval);
  const entry = candleCache.get(key);
  if (!entry || !Array.isArray(entry.candles) || entry.candles.length === 0) {
    return null;
  }

  const list = entry.candles.slice();
  const lastIdx = list.length - 1;
  const last = list[lastIdx];

  if (liveCandle.time === last.time) {
    list[lastIdx] = {
      ...last,
      open: liveCandle.open ?? last.open,
      high: Math.max(last.high, liveCandle.high ?? liveCandle.close),
      low: Math.min(last.low, liveCandle.low ?? liveCandle.close),
      close: liveCandle.close,
      volume: liveCandle.volume ?? last.volume,
      quoteVolume: liveCandle.quoteVolume ?? last.quoteVolume,
      isClosed: Boolean(liveCandle.isClosed),
    };
  } else if (liveCandle.time > last.time) {
    list[lastIdx] = { ...last, isClosed: true };
    list.push({
      ...liveCandle,
      isClosed: Boolean(liveCandle.isClosed),
    });
    if (list.length > MAX_CANDLES) {
      list.shift();
    }
  } else {
    return list;
  }

  entry.candles = list;
  entry.fetchedAt = Date.now();
  return list;
}

export async function getOrFetchCandles(symbol, interval, limit = MAX_CANDLES, providerFetcher, forceRefresh = false) {
  const key = getCacheKey(symbol, interval);
  const cached = candleCache.get(key);

  if (
    !forceRefresh &&
    cached &&
    cached.candles.length >= Math.min(limit, 30) &&
    Date.now() - cached.fetchedAt < CANDLE_TTL_MS
  ) {
    return cached.candles;
  }

  if (inflightCandleRequests.has(key)) {
    return inflightCandleRequests.get(key);
  }

  const reqPromise = (async () => {
    try {
      const res = await providerFetcher(symbol, interval, limit);
      const rawCandles = Array.isArray(res) ? res : res?.candles || [];
      return setCachedCandles(symbol, interval, rawCandles);
    } finally {
      inflightCandleRequests.delete(key);
    }
  })();

  inflightCandleRequests.set(key, reqPromise);
  return reqPromise;
}

export async function computeCachedAnalysis(symbol, interval, candles, includeSeries = false) {
  if (!Array.isArray(candles) || candles.length === 0) return null;

  const n = candles.length;
  const last = candles[n - 1];
  const prevClosed = n >= 2 ? candles[n - 2] : last;
  const seriesFlag = includeSeries ? 'S1' : 'S0';

  const closedKey = `${String(symbol).toUpperCase()}:${interval}:closed:${prevClosed.time}:${n}:${seriesFlag}`;
  const liveKey = `${closedKey}:live:${last.time}:${last.close}:${last.high}:${last.low}`;

  if (liveAnalysisCache.has(liveKey)) {
    return liveAnalysisCache.get(liveKey);
  }

  // If the final candle itself is marked closed, reuse closedAnalysisCache
  if (last.isClosed === true && closedAnalysisCache.has(closedKey)) {
    return closedAnalysisCache.get(closedKey);
  }

  if (inflightAnalysisRequests.has(liveKey)) {
    return inflightAnalysisRequests.get(liveKey);
  }

  const promise = (async () => {
    try {
      const analysis = await runAnalysisOffThread(candles, includeSeries);
      if (!analysis) return null;

      const enriched = {
        ...analysis,
        isLiveIncomplete: last.isClosed !== true,
        closedCandleTime: prevClosed.time,
      };

      // Cache closed-bar structural baseline (pivots, patterns, candle count)
      if (!closedAnalysisCache.has(closedKey)) {
        setBoundedMap(closedAnalysisCache, closedKey, {
          pivots: enriched.pivots,
          patterns: enriched.patterns,
          closedCandleTime: prevClosed.time,
        });
      }

      setBoundedMap(liveAnalysisCache, liveKey, enriched);
      return enriched;
    } finally {
      inflightAnalysisRequests.delete(liveKey);
    }
  })();

  inflightAnalysisRequests.set(liveKey, promise);
  return promise;
}
