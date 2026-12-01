/**
 * Market Screener & Multi-Timeframe Confluence Client (screenerClient.js)
 *
 * Dual-Mode Architecture (100% Real Exchange Data, Zero Paid Keys):
 *   1. Tier-0 Backend Active (`activeProvider` starts with 'BACKEND'):
 *      - Fetches `/api/v1/screener/snapshot` and `/api/v1/screener/confluence/:symbol`
 *      - Falls back seamlessly to Standalone progressive queue if backend route is unavailable
 *   2. Standalone Browser Mode (`DIRECT`):
 *      - Progressively computes Top-100 coins (ranked by real 24h `quoteVolume`) in a
 *        rate-limit-safe queue (max 2 concurrent `fetchCandles(symbol, '1h', 120)` +
 *        `computeCachedAnalysis`) with a 90s TTL cache.
 *      - Derives real `change1hPct` strictly from 1h klines (never faked from 24h %),
 *        real `rsi14`, `atrPct`, and `volumeBreakout` (closed 1h vol >= 2x SMA20).
 *      - Marks coins outside Top-100 as `indicatorStatus: 'OUTSIDE_TOP_100'`.
 */
import coinCategories from '../data/coinCategories.json';
import { PROVIDER_CONFIG, fetchJsonWithMetrics } from './providers/providerConfig';
import { computeCachedAnalysis } from './taWorkerClient';

export const SCREENER_SECTORS = [
  'All',
  'L1',
  'L2',
  'AI',
  'Meme',
  'DeFi',
  'POW',
  'Oracle',
  'Exchange',
  'Gaming',
  'RWA',
  'Infra',
];

export const CONFLUENCE_TIMEFRAMES = ['5m', '15m', '1h', '4h', '1d'];
export const CONFLUENCE_RULE_TEXT =
  'EMA21>EMA50 • Price>EMA21 • RSI14(53/47) • MACD Hist • SuperTrend';
export const CONFLUENCE_DISCLAIMER = 'Indicator summary only — not financial advice.';

const TOP_LIQUID_SCOPE = 100;
const SCREENER_CACHE_TTL_MS = 90000;
const CONFLUENCE_CACHE_TTL_MS = 20000;
const MAX_CONCURRENT_WORKERS = 2;
const WORKER_STEP_DELAY_MS = 85;
const BACKEND_SCREENER_MIN_POLL_MS = 14000;
const BACKEND_SCREENER_COOLDOWN_MS = 25000;

// symbol -> { rsi14, atrPct, change1hPct, prev1hClose, volumeBreakout, volumeRatio, signal, indicatorStatus, updatedAt, source }
const indicatorCache = new Map();
const confluenceCache = new Map(); // symbol -> { data, fetchedAt }
const inflightConfluence = new Map();

const subscribers = new Set();
let notifyTimer = null;
let queueSymbols = [];
const queuedSet = new Set();
const inflightSymbols = new Set();
let activeWorkers = 0;
let latestFetchCandles = null;
let latestTickersMap = {};
let latestProviderLabel = 'DIRECT';

let lastBackendSnapAt = 0;
let backendScreenerBlockedUntil = 0;
let backendMeta = {
  source: null,
  updatedAt: null,
  scopeRule: 'Top-100 by 24h USDT quoteVolume',
};

export function getCoinCategory(baseAsset) {
  if (!baseAsset) return 'Spot';
  return coinCategories[String(baseAsset).toUpperCase()] || 'Spot';
}

function isBackendActive(activeProvider) {
  return Boolean(
    activeProvider && String(activeProvider).toUpperCase().startsWith('BACKEND')
  );
}

function scheduleNotify(immediate = false) {
  if (immediate) {
    if (notifyTimer) {
      clearTimeout(notifyTimer);
      notifyTimer = null;
    }
    subscribers.forEach((cb) => {
      try {
        cb(Date.now());
      } catch (e) {
        // ignore subscriber callback error
      }
    });
    return;
  }

  if (notifyTimer) return;
  notifyTimer = setTimeout(() => {
    notifyTimer = null;
    subscribers.forEach((cb) => {
      try {
        cb(Date.now());
      } catch (e) {
        // ignore subscriber callback error
      }
    });
  }, 500);
}

export function subscribeScreenerUpdates(callback) {
  if (typeof callback !== 'function') return () => {};
  subscribers.add(callback);
  return () => {
    subscribers.delete(callback);
  };
}

export function getCachedScreenerIndicator(symbol) {
  if (!symbol) return null;
  const key = String(symbol).toUpperCase();
  const entry = indicatorCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.updatedAt > SCREENER_CACHE_TTL_MS * 1.5) return null;
  return entry;
}

function computeClosedVolumeRatio(candles) {
  if (!Array.isArray(candles) || candles.length < 22) return null;
  const closedIdx = candles.length - 2;
  const closedVol = Number(candles[closedIdx]?.volume || 0);
  let sum20 = 0;
  for (let i = closedIdx - 19; i <= closedIdx; i += 1) {
    sum20 += Number(candles[i]?.volume || 0);
  }
  const sma20 = sum20 / 20;
  if (!Number.isFinite(sma20) || sma20 <= 0) return null;
  return Number((closedVol / sma20).toFixed(2));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runQueueWorker() {
  if (activeWorkers >= MAX_CONCURRENT_WORKERS) return;
  activeWorkers += 1;

  try {
    while (queueSymbols.length > 0) {
      const symbol = queueSymbols.shift();
      queuedSet.delete(symbol);
      if (!symbol || inflightSymbols.has(symbol)) continue;

      const existing = indicatorCache.get(symbol);
      if (existing && Date.now() - existing.updatedAt < SCREENER_CACHE_TTL_MS) {
        continue;
      }

      const fetchFn = latestFetchCandles;
      if (typeof fetchFn !== 'function') break;

      inflightSymbols.add(symbol);
      try {
        const candles = await fetchFn(symbol, '1h', 120, false);
        if (Array.isArray(candles) && candles.length >= 2) {
          const ta = await computeCachedAnalysis(symbol, '1h', candles, false);
          const prevClose = Number(candles[candles.length - 2]?.close);
          const liveTickerPrice = Number(latestTickersMap?.[symbol]?.price);
          const refPrice =
            Number.isFinite(liveTickerPrice) && liveTickerPrice > 0
              ? liveTickerPrice
              : Number(candles[candles.length - 1]?.close);

          const change1hPct =
            Number.isFinite(prevClose) && prevClose > 0 && Number.isFinite(refPrice) && refPrice > 0
              ? ((refPrice - prevClose) / prevClose) * 100
              : null;

          const rawVb = ta?.volumeBreakout;
          const isBreakout =
            typeof rawVb === 'object' && rawVb !== null
              ? Boolean(rawVb.isBreakout)
              : Boolean(rawVb);

          const volRatio =
            typeof rawVb === 'object' && rawVb !== null && Number.isFinite(Number(rawVb.ratio))
              ? Number(rawVb.ratio)
              : computeClosedVolumeRatio(candles);

          indicatorCache.set(symbol, {
            symbol,
            rsi14: Number.isFinite(ta?.rsi14) ? Number(ta.rsi14) : null,
            atrPct: Number.isFinite(ta?.atrPct) ? Number(ta.atrPct) : null,
            change1hPct: Number.isFinite(change1hPct) ? Number(change1hPct.toFixed(3)) : null,
            prev1hClose: Number.isFinite(prevClose) && prevClose > 0 ? prevClose : null,
            volumeBreakout: isBreakout,
            volumeRatio: volRatio,
            signal: ta?.summary?.signal || 'Neutral',
            indicatorStatus: 'READY',
            source: latestProviderLabel,
            updatedAt: Date.now(),
          });
          scheduleNotify(false);
        } else {
          indicatorCache.set(symbol, {
            symbol,
            rsi14: null,
            atrPct: null,
            change1hPct: null,
            prev1hClose: null,
            volumeBreakout: false,
            volumeRatio: null,
            signal: null,
            indicatorStatus: 'INSUFFICIENT_DATA',
            source: latestProviderLabel,
            updatedAt: Date.now(),
          });
        }
      } catch (err) {
        // Leave uncached so next cycle can retry cleanly without poisoning values
      } finally {
        inflightSymbols.delete(symbol);
      }

      if (WORKER_STEP_DELAY_MS > 0) {
        await sleep(WORKER_STEP_DELAY_MS);
      }
    }
  } finally {
    activeWorkers -= 1;
    if (activeWorkers === 0 && queueSymbols.length === 0) {
      scheduleNotify(true);
    }
  }
}

function enqueueStandaloneTop100(tickersList, tickersMap, activeProvider, fetchCandles) {
  if (!Array.isArray(tickersList) || tickersList.length === 0 || typeof fetchCandles !== 'function') {
    return;
  }

  latestFetchCandles = fetchCandles;
  latestTickersMap = tickersMap || {};
  latestProviderLabel = activeProvider || 'DIRECT';

  const top100 = [...tickersList]
    .sort((a, b) => (Number(b.quoteVolume) || 0) - (Number(a.quoteVolume) || 0))
    .slice(0, TOP_LIQUID_SCOPE);

  const now = Date.now();
  const freshPriority = [];

  for (let i = 0; i < top100.length; i += 1) {
    const sym = String(top100[i].symbol || '').toUpperCase();
    if (!sym || inflightSymbols.has(sym)) continue;
    const cached = indicatorCache.get(sym);
    if (cached && now - cached.updatedAt < SCREENER_CACHE_TTL_MS) continue;
    freshPriority.push(sym);
  }

  if (freshPriority.length === 0) return;

  // Rebuild ordered queue so highest-volume pairs compute first
  queueSymbols = freshPriority;
  queuedSet.clear();
  freshPriority.forEach((s) => queuedSet.add(s));

  const neededWorkers = Math.min(MAX_CONCURRENT_WORKERS - activeWorkers, queueSymbols.length);
  for (let w = 0; w < neededWorkers; w += 1) {
    runQueueWorker();
  }
}

export async function syncScreenerSnapshot({
  tickersList,
  tickersMap,
  activeProvider,
  fetchCandles,
  force = false,
}) {
  latestTickersMap = tickersMap || {};
  latestProviderLabel = activeProvider || 'DIRECT';

  if (
    isBackendActive(activeProvider) &&
    Date.now() >= backendScreenerBlockedUntil &&
    (force || Date.now() - lastBackendSnapAt >= BACKEND_SCREENER_MIN_POLL_MS)
  ) {
    try {
      const url = `${PROVIDER_CONFIG.backend.httpBase}/api/v1/screener/snapshot`;
      const { data } = await fetchJsonWithMetrics(url, {
        providerId: 'BACKEND',
        timeoutMs: 7000,
      });
      const payload = data?.data && Array.isArray(data.data.items) ? data.data : data;
      const items = Array.isArray(payload?.items) ? payload.items : null;

      if (items && items.length > 0) {
        lastBackendSnapAt = Date.now();
        const snapUpdatedAt = Number(payload.updatedAt) || Date.now();
        const snapSource = payload.source || activeProvider || 'BACKEND';
        backendMeta = {
          source: snapSource,
          updatedAt: snapUpdatedAt,
          scopeRule: payload.scopeRule || 'Top-100 by 24h USDT quoteVolume',
        };

        for (let i = 0; i < items.length; i += 1) {
          const it = items[i];
          if (!it || !it.symbol) continue;
          const sym = String(it.symbol).toUpperCase();
          const status =
            it.indicatorStatus ||
            (Number(it.rank) > TOP_LIQUID_SCOPE ? 'OUTSIDE_TOP_100' : 'READY');

          if (status === 'OUTSIDE_TOP_100') continue;

          indicatorCache.set(sym, {
            symbol: sym,
            rsi14:
              it.rsi14 !== null && it.rsi14 !== undefined && Number.isFinite(Number(it.rsi14))
                ? Number(it.rsi14)
                : null,
            atrPct:
              it.atrPct !== null && it.atrPct !== undefined && Number.isFinite(Number(it.atrPct))
                ? Number(it.atrPct)
                : null,
            change1hPct:
              it.change1hPct !== null &&
              it.change1hPct !== undefined &&
              Number.isFinite(Number(it.change1hPct))
                ? Number(it.change1hPct)
                : null,
            prev1hClose: null,
            volumeBreakout: Boolean(it.volumeBreakout),
            volumeRatio:
              it.volumeRatio !== null &&
              it.volumeRatio !== undefined &&
              Number.isFinite(Number(it.volumeRatio))
                ? Number(it.volumeRatio)
                : null,
            signal: it.signal || null,
            indicatorStatus: status,
            source: snapSource,
            updatedAt: snapUpdatedAt,
          });
        }

        // If backend Top-100 is still warming up on server, allow standalone queue to fill any LOADING gaps only if needed
        const readyFromBackend = items.filter(
          (it) => it && it.rank <= TOP_LIQUID_SCOPE && it.indicatorStatus === 'READY'
        ).length;
        scheduleNotify(true);
        if (readyFromBackend > 0) {
          return;
        }
      }
    } catch (err) {
      backendScreenerBlockedUntil = Date.now() + BACKEND_SCREENER_COOLDOWN_MS;
    }
  }

  enqueueStandaloneTop100(tickersList, tickersMap, activeProvider, fetchCandles);
}

export function buildEnrichedScreenerPayload(tickersList, activeProvider) {
  if (!Array.isArray(tickersList) || tickersList.length === 0) {
    return {
      items: [],
      meta: {
        readyCount: 0,
        topScopeCount: 0,
        isComputing: false,
        source: activeProvider || 'CONNECTING…',
        updatedAt: null,
        scopeRule: 'Top-100 by 24h USDT quoteVolume',
      },
    };
  }

  const byVol = [...tickersList].sort(
    (a, b) => (Number(b.quoteVolume) || 0) - (Number(a.quoteVolume) || 0)
  );

  let readyCount = 0;
  let latestItemTs = backendMeta.updatedAt || 0;
  const topScopeCount = Math.min(TOP_LIQUID_SCOPE, byVol.length);
  const now = Date.now();

  const items = byVol.map((t, index) => {
    const rank = index + 1;
    const sym = String(t.symbol || '').toUpperCase();
    const baseAsset = t.baseAsset || sym.replace(/USDT$/, '');
    const category = t.category || getCoinCategory(baseAsset);
    const span = (Number(t.highPrice) || 0) - (Number(t.lowPrice) || 0);
    const closePos = span > 0 ? ((Number(t.price) || 0) - (Number(t.lowPrice) || 0)) / span : 0.5;
    const strategy = (Number(t.priceChangePercent) || 0) >= 0 && closePos >= 0.5 ? 'LONG' : 'SHORT';

    if (rank > TOP_LIQUID_SCOPE) {
      return {
        ...t,
        rank,
        symbol: sym,
        baseAsset,
        category,
        change: Number(t.priceChangePercent) || 0,
        volume: Number(t.quoteVolume) || 0,
        strategy,
        change1hPct: null,
        rsi14: null,
        atrPct: null,
        volumeBreakout: false,
        volumeRatio: null,
        signal: null,
        indicatorStatus: 'OUTSIDE_TOP_100',
      };
    }

    const cached = indicatorCache.get(sym);
    const isFresh = cached && now - cached.updatedAt < SCREENER_CACHE_TTL_MS * 2;

    if (isFresh && cached.indicatorStatus === 'READY') {
      readyCount += 1;
      if (cached.updatedAt > latestItemTs) latestItemTs = cached.updatedAt;

      // Dynamically refine 1h % against latest streamed tick when prev1hClose is known
      const livePrice = Number(t.price);
      const dynamic1h =
        cached.prev1hClose && cached.prev1hClose > 0 && Number.isFinite(livePrice) && livePrice > 0
          ? ((livePrice - cached.prev1hClose) / cached.prev1hClose) * 100
          : cached.change1hPct;

      return {
        ...t,
        rank,
        symbol: sym,
        baseAsset,
        category,
        change: Number(t.priceChangePercent) || 0,
        volume: Number(t.quoteVolume) || 0,
        strategy,
        change1hPct: Number.isFinite(dynamic1h) ? dynamic1h : null,
        rsi14: cached.rsi14,
        atrPct: cached.atrPct,
        volumeBreakout: Boolean(cached.volumeBreakout),
        volumeRatio: cached.volumeRatio,
        signal: cached.signal,
        indicatorStatus: 'READY',
      };
    }

    if (isFresh && cached.indicatorStatus === 'INSUFFICIENT_DATA') {
      readyCount += 1;
      return {
        ...t,
        rank,
        symbol: sym,
        baseAsset,
        category,
        change: Number(t.priceChangePercent) || 0,
        volume: Number(t.quoteVolume) || 0,
        strategy,
        change1hPct: cached.change1hPct,
        rsi14: cached.rsi14,
        atrPct: cached.atrPct,
        volumeBreakout: false,
        volumeRatio: null,
        signal: null,
        indicatorStatus: 'INSUFFICIENT_DATA',
      };
    }

    return {
      ...t,
      rank,
      symbol: sym,
      baseAsset,
      category,
      change: Number(t.priceChangePercent) || 0,
      volume: Number(t.quoteVolume) || 0,
      strategy,
      change1hPct: null,
      rsi14: null,
      atrPct: null,
      volumeBreakout: false,
      volumeRatio: null,
      signal: null,
      indicatorStatus: 'LOADING',
    };
  });

  const isComputing =
    readyCount < topScopeCount && (activeWorkers > 0 || queueSymbols.length > 0);

  return {
    items,
    meta: {
      readyCount,
      topScopeCount,
      isComputing,
      source: isBackendActive(activeProvider)
        ? backendMeta.source || activeProvider
        : activeProvider || 'DIRECT',
      updatedAt: latestItemTs || Date.now(),
      scopeRule: backendMeta.scopeRule || 'Top-100 by 24h USDT quoteVolume',
    },
  };
}

function summarizeTimeframeConfluence(timeframesMap) {
  let bullishTimeframes = 0;
  let bearishTimeframes = 0;
  let neutralTimeframes = 0;
  let validCount = 0;

  CONFLUENCE_TIMEFRAMES.forEach((tf) => {
    const entry = timeframesMap[tf];
    if (!entry || entry.state === 'Unavailable') return;
    validCount += 1;
    if (entry.state === 'Bullish') bullishTimeframes += 1;
    else if (entry.state === 'Bearish') bearishTimeframes += 1;
    else neutralTimeframes += 1;
  });

  const denom = validCount || CONFLUENCE_TIMEFRAMES.length;
  let overallState = 'Neutral';
  let label = `Mixed (${bullishTimeframes}B • ${bearishTimeframes}S • ${neutralTimeframes}N)`;

  if (validCount === 0) {
    overallState = 'Unavailable';
    label = 'Insufficient OHLCV Data';
  } else if (bullishTimeframes >= 3 || (bullishTimeframes >= 2 && bearishTimeframes === 0)) {
    overallState = 'Bullish';
    label = `${bullishTimeframes}/${denom} Bullish Confluence`;
  } else if (bearishTimeframes >= 3 || (bearishTimeframes >= 2 && bullishTimeframes === 0)) {
    overallState = 'Bearish';
    label = `${bearishTimeframes}/${denom} Bearish Confluence`;
  } else if (bullishTimeframes > bearishTimeframes) {
    overallState = 'Bullish';
    label = `${bullishTimeframes}/${denom} Bullish Lean`;
  } else if (bearishTimeframes > bullishTimeframes) {
    overallState = 'Bearish';
    label = `${bearishTimeframes}/${denom} Bearish Lean`;
  }

  return {
    bullishTimeframes,
    bearishTimeframes,
    neutralTimeframes,
    totalTimeframes: denom,
    overallState,
    label,
  };
}

export async function fetchMultiTimeframeConfluence(
  symbol,
  { activeProvider, fetchCandles, forceRefresh = false } = {}
) {
  if (!symbol) return null;
  const cleanSym = String(symbol).toUpperCase();

  const cached = confluenceCache.get(cleanSym);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < CONFLUENCE_CACHE_TTL_MS) {
    return cached.data;
  }

  if (!forceRefresh && inflightConfluence.has(cleanSym)) {
    return inflightConfluence.get(cleanSym);
  }

  const reqPromise = (async () => {
    try {
      // 1. Try Tier-0 Backend Gateway if online
      if (isBackendActive(activeProvider)) {
        try {
          const url = `${PROVIDER_CONFIG.backend.httpBase}/api/v1/screener/confluence/${encodeURIComponent(
            cleanSym
          )}`;
          const { data } = await fetchJsonWithMetrics(url, {
            providerId: 'BACKEND',
            timeoutMs: 7500,
          });
          const payload = data?.data && data.data.timeframes ? data.data : data;
          if (payload && payload.timeframes && typeof payload.timeframes === 'object') {
            const normalizedTfs = {};
            CONFLUENCE_TIMEFRAMES.forEach((tf) => {
              const rawTf = payload.timeframes[tf] || {};
              normalizedTfs[tf] = {
                state: rawTf.state || 'Unavailable',
                bullCount: Number(rawTf.bullCount ?? 0),
                bearCount: Number(rawTf.bearCount ?? 0),
                neutralCount: Number(rawTf.neutralCount ?? 0),
                rsi14:
                  rawTf.rsi14 !== null &&
                  rawTf.rsi14 !== undefined &&
                  Number.isFinite(Number(rawTf.rsi14))
                    ? Number(rawTf.rsi14)
                    : null,
              };
            });

            const summary = payload.summary?.label
              ? payload.summary
              : summarizeTimeframeConfluence(normalizedTfs);

            const result = {
              symbol: cleanSym,
              source: payload.source || activeProvider || 'BACKEND',
              updatedAt: Number(payload.updatedAt) || Date.now(),
              rule: payload.rule || CONFLUENCE_RULE_TEXT,
              disclaimer: payload.disclaimer || CONFLUENCE_DISCLAIMER,
              summary,
              timeframes: normalizedTfs,
            };
            confluenceCache.set(cleanSym, { data: result, fetchedAt: Date.now() });
            return result;
          }
        } catch (err) {
          // Fall back cleanly to direct multi-TF OHLCV computation
        }
      }

      // 2. Standalone Direct Browser Computation across 5m, 15m, 1h, 4h, 1d
      if (typeof fetchCandles !== 'function') {
        throw new Error('Candle fetcher unavailable');
      }

      const timeframes = {};
      // Run in two polite batches (3 + 2) to avoid burst rate limits
      const batches = [
        ['5m', '15m', '1h'],
        ['4h', '1d'],
      ];

      for (let b = 0; b < batches.length; b += 1) {
        const group = batches[b];
        const results = await Promise.all(
          group.map(async (tf) => {
            try {
              const candles = await fetchCandles(cleanSym, tf, 160, forceRefresh);
              if (!Array.isArray(candles) || candles.length < 25) {
                return [
                  tf,
                  {
                    state: 'Unavailable',
                    bullCount: 0,
                    bearCount: 0,
                    neutralCount: 0,
                    rsi14: null,
                  },
                ];
              }
              const ta = await computeCachedAnalysis(cleanSym, tf, candles, false);
              const conf = ta?.confluence || {};
              return [
                tf,
                {
                  state: conf.state || 'Neutral',
                  bullCount: Number(conf.bullCount ?? 0),
                  bearCount: Number(conf.bearCount ?? 0),
                  neutralCount: Number(conf.neutralCount ?? 0),
                  rsi14: Number.isFinite(ta?.rsi14) ? Number(ta.rsi14) : null,
                },
              ];
            } catch (e) {
              return [
                tf,
                {
                  state: 'Unavailable',
                  bullCount: 0,
                  bearCount: 0,
                  neutralCount: 0,
                  rsi14: null,
                },
              ];
            }
          })
        );
        results.forEach(([tf, val]) => {
          timeframes[tf] = val;
        });
      }

      const summary = summarizeTimeframeConfluence(timeframes);
      const result = {
        symbol: cleanSym,
        source: activeProvider || 'DIRECT OHLCV',
        updatedAt: Date.now(),
        rule: CONFLUENCE_RULE_TEXT,
        disclaimer: CONFLUENCE_DISCLAIMER,
        summary,
        timeframes,
      };
      confluenceCache.set(cleanSym, { data: result, fetchedAt: Date.now() });
      return result;
    } finally {
      inflightConfluence.delete(cleanSym);
    }
  })();

  inflightConfluence.set(cleanSym, reqPromise);
  return reqPromise;
}
