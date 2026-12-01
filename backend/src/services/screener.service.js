const coinCategories = require('../shared/coinCategories.json');
const { normalizeSymbol, extractBaseAsset } = require('../providers/providerUtils');
const { analyzeCandles, calcSMA } = require('../shared/taEngine.mjs');

const SCOPE_RULE = 'Top 100 USDT pairs by 24h quoteVolume';
const CHANGE_1H_BASIS = '1h_kline_prev_close';
const CONFLUENCE_TIMEFRAMES = Object.freeze(['5m', '15m', '1h', '4h', '1d']);
const CONFLUENCE_RULE =
  'EMA21>EMA50, Price>EMA21, RSI14(53/47), MACD Hist, SuperTrend(10,3)';
const CONFLUENCE_DISCLAIMER =
  'Technical indicator confluence summary — educational only, not financial advice.';

class ScreenerError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'ScreenerError';
    this.status = status;
  }
}

function sortCandlesAsc(candles) {
  if (!Array.isArray(candles) || candles.length <= 1) {
    return Array.isArray(candles) ? candles : [];
  }
  for (let i = 1; i < candles.length; i++) {
    if (candles[i].time < candles[i - 1].time) {
      return candles.slice().sort((a, b) => a.time - b.time);
    }
  }
  return candles;
}

function resolveCategory(baseAsset, tickerCategory) {
  const cleanBase = String(baseAsset || '').toUpperCase();
  if (cleanBase && coinCategories[cleanBase]) {
    return coinCategories[cleanBase];
  }
  if (tickerCategory && tickerCategory !== 'Other') {
    return tickerCategory;
  }
  return tickerCategory || 'Other';
}

function waitWithUnrefTimeout(promise, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve('timeout');
      }
    }, timeoutMs);
    timer.unref();

    promise
      .then((val) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(val);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(null);
        }
      });
  });
}

function createScreenerService({
  upstreamManager,
  taWorkerService = null,
  concurrency = 3,
  cacheTtlMs = 90000,
  confluenceTtlMs = 15000,
} = {}) {
  if (!upstreamManager) {
    throw new Error('createScreenerService requires upstreamManager');
  }

  const maxConcurrency = Math.max(1, Number(concurrency) || 3);
  const ttlMs = Math.max(1000, Number(cacheTtlMs) || 90000);
  const confCacheTtlMs = Math.max(1000, Number(confluenceTtlMs) || 15000);

  const indicatorCache = new Map(); // symbol -> indicator snapshot
  const confluenceCache = new Map(); // symbol -> { computedAt, payload }
  const inflightMap = new Map(); // symbol -> Promise
  const queue = []; // Array<{ symbol, force, resolve }>
  let activeWorkers = 0;
  let closed = false;

  async function _computeSymbolIndicators(symbol, force = false) {
    if (closed) return null;
    try {
      const klineRes = await upstreamManager.getKlines(symbol, '1h', 120, {
        forceRefresh: Boolean(force),
      });
      const rawCandles = Array.isArray(klineRes) ? klineRes : klineRes?.candles || [];
      const candles = sortCandlesAsc(rawCandles);

      if (candles.length === 0) {
        const unavailable = {
          symbol,
          status: 'UNAVAILABLE',
          computedAt: Date.now(),
          retryAfterAt: Date.now() + 15000,
          refPrice1h: null,
          lastCandleClose: null,
          change1hPct: null,
          rsi14: null,
          atr14: null,
          atrPct: null,
          volumeBreakout: null,
          volumeRatio: null,
          signal: null,
          confluenceState: null,
          ema21: null,
          ema50: null,
          macdHist: null,
          supertrendDir: null,
          candleCount: 0,
          source: klineRes?.source || upstreamManager.activeProvider || 'binance',
        };
        indicatorCache.set(symbol, unavailable);
        return unavailable;
      }

      const analysis = analyzeCandles(candles, false);
      const volumes = candles.map((c) => Number(c.volume) || 0);
      const volSma20 = calcSMA(volumes, 20);
      const closedIdx = candles.length >= 2 ? candles.length - 2 : 0;
      const closedVol = volumes[closedIdx] || 0;
      const closedAvgVol = volSma20[closedIdx];
      const volumeRatio =
        closedAvgVol !== null && closedAvgVol !== undefined && closedAvgVol > 0
          ? closedVol / closedAvgVol
          : null;

      const lastCandle = candles[candles.length - 1];
      const lastCandleClose = Number(lastCandle?.close);
      const refPrice1h =
        candles.length >= 2
          ? Number(candles[candles.length - 2]?.close)
          : Number(candles[0]?.open);

      const initialChange1hPct =
        Number.isFinite(refPrice1h) &&
        refPrice1h > 0 &&
        Number.isFinite(lastCandleClose) &&
        lastCandleClose > 0
          ? ((lastCandleClose - refPrice1h) / refPrice1h) * 100
          : null;

      const entry = {
        symbol,
        status: 'READY',
        computedAt: Date.now(),
        retryAfterAt: 0,
        refPrice1h: Number.isFinite(refPrice1h) && refPrice1h > 0 ? refPrice1h : null,
        lastCandleClose:
          Number.isFinite(lastCandleClose) && lastCandleClose > 0 ? lastCandleClose : null,
        change1hPct: initialChange1hPct,
        rsi14: analysis?.rsi14 ?? null,
        atr14: analysis?.atr14 ?? null,
        atrPct: analysis?.atrPct ?? null,
        volumeBreakout:
          analysis?.volumeBreakout !== undefined ? Boolean(analysis.volumeBreakout) : null,
        volumeRatio,
        signal: analysis?.summary?.signal || null,
        confluenceState: analysis?.confluence?.state || null,
        ema21: analysis?.ema21 ?? null,
        ema50: analysis?.ema50 ?? null,
        macdHist: analysis?.macd?.histogram ?? null,
        supertrendDir: analysis?.supertrend?.direction ?? null,
        candleCount: candles.length,
        source: klineRes?.source || upstreamManager.activeProvider || 'binance',
      };

      indicatorCache.set(symbol, entry);
      return entry;
    } catch (_err) {
      const unavailable = {
        symbol,
        status: 'UNAVAILABLE',
        computedAt: Date.now(),
        retryAfterAt: Date.now() + 15000,
        refPrice1h: null,
        lastCandleClose: null,
        change1hPct: null,
        rsi14: null,
        atr14: null,
        atrPct: null,
        volumeBreakout: null,
        volumeRatio: null,
        signal: null,
        confluenceState: null,
        ema21: null,
        ema50: null,
        macdHist: null,
        supertrendDir: null,
        candleCount: 0,
        source: upstreamManager.activeProvider || 'binance',
      };
      indicatorCache.set(symbol, unavailable);
      return unavailable;
    }
  }

  function _pumpQueue() {
    while (!closed && activeWorkers < maxConcurrency && queue.length > 0) {
      const task = queue.shift();
      if (!task) break;
      activeWorkers += 1;

      _computeSymbolIndicators(task.symbol, task.force)
        .then((res) => {
          task.resolve(res);
        })
        .catch(() => {
          task.resolve(null);
        })
        .finally(() => {
          activeWorkers -= 1;
          inflightMap.delete(task.symbol);
          if (!closed && queue.length > 0) {
            _pumpQueue();
          }
        });
    }
  }

  function enqueueSymbol(symbol, { force = false } = {}) {
    const normSym = normalizeSymbol(symbol);
    if (!normSym || closed) return Promise.resolve(null);

    const now = Date.now();
    const existing = indicatorCache.get(normSym);
    if (!force && existing) {
      if (existing.status === 'READY' && now - existing.computedAt < ttlMs) {
        return Promise.resolve(existing);
      }
      if (existing.status === 'UNAVAILABLE' && now < existing.retryAfterAt) {
        return Promise.resolve(existing);
      }
    }

    if (inflightMap.has(normSym)) {
      return inflightMap.get(normSym);
    }

    const promise = new Promise((resolve) => {
      queue.push({ symbol: normSym, force: Boolean(force), resolve });
    });
    inflightMap.set(normSym, promise);
    _pumpQueue();
    return promise;
  }

  async function _loadLiveUsdtTickers(refresh = false) {
    let rawTickers = [];
    let activeSource = upstreamManager.activeProvider || 'binance';

    if (!refresh && typeof upstreamManager.getCachedTickers === 'function') {
      const cached = upstreamManager.getCachedTickers();
      if (Array.isArray(cached) && cached.length > 0) {
        rawTickers = cached;
      }
    }

    if (rawTickers.length === 0 && typeof upstreamManager.getTickers === 'function') {
      const fetched = await upstreamManager.getTickers(Boolean(refresh));
      if (Array.isArray(fetched)) {
        rawTickers = fetched;
      } else if (fetched && Array.isArray(fetched.tickers)) {
        rawTickers = fetched.tickers;
        if (fetched.source) activeSource = fetched.source;
      }
    } else if (rawTickers.length === 0 && typeof upstreamManager.getCachedTickers === 'function') {
      rawTickers = upstreamManager.getCachedTickers() || [];
    }

    const usdtTickers = [];
    for (const t of rawTickers) {
      if (!t || !t.symbol) continue;
      const sym = String(t.symbol).trim().toUpperCase();
      if (!sym.endsWith('USDT') || sym.length <= 4) continue;
      const price = Number(t.price);
      if (!Number.isFinite(price) || price <= 0) continue;
      usdtTickers.push({
        ...t,
        symbol: sym,
        baseAsset: String(t.baseAsset || extractBaseAsset(sym)).toUpperCase(),
        price,
        quoteVolume: Number(t.quoteVolume) || 0,
        volume: Number(t.volume) || 0,
        count: t.count !== undefined && t.count !== null && Number.isFinite(Number(t.count)) ? Number(t.count) : null,
        priceChangePercent: Number(t.priceChangePercent) || 0,
      });
    }

    usdtTickers.sort((a, b) => {
      const volDiff = b.quoteVolume - a.quoteVolume;
      if (volDiff !== 0) return volDiff;
      return a.symbol.localeCompare(b.symbol);
    });

    return { usdtTickers, activeSource };
  }

  function _buildScreenerItem(ticker, rank, activeSource, now) {
    const inTop100 = rank <= 100;
    const category = resolveCategory(ticker.baseAsset, ticker.category);

    if (!inTop100) {
      return {
        rank,
        symbol: ticker.symbol,
        baseAsset: ticker.baseAsset,
        category,
        sector: category,
        inTop100: false,
        indicatorStatus: 'OUTSIDE_TOP_100',
        price: ticker.price,
        openPrice: Number(ticker.openPrice) || 0,
        highPrice: Number(ticker.highPrice) || ticker.price,
        lowPrice: Number(ticker.lowPrice) || ticker.price,
        priceChangePercent: ticker.priceChangePercent,
        change24hPct: ticker.priceChangePercent,
        change1hPct: null,
        volume: ticker.volume,
        quoteVolume: ticker.quoteVolume,
        count: ticker.count ?? null,
        rsi14: null,
        atr14: null,
        atrPct: null,
        volumeBreakout: null,
        volumeRatio: null,
        signal: null,
        confluenceState: null,
        indicatorUpdatedAt: null,
        source: ticker.source || activeSource,
        updatedAt: Number(ticker.updatedAt) || now,
      };
    }

    const entry = indicatorCache.get(ticker.symbol);
    const isFreshReady =
      entry && entry.status === 'READY' && now - entry.computedAt < ttlMs * 4;

    if (isFreshReady) {
      const latestPrice =
        Number.isFinite(ticker.price) && ticker.price > 0
          ? ticker.price
          : entry.lastCandleClose;
      const change1hPct =
        entry.refPrice1h && entry.refPrice1h > 0 && latestPrice && latestPrice > 0
          ? ((latestPrice - entry.refPrice1h) / entry.refPrice1h) * 100
          : null;

      return {
        rank,
        symbol: ticker.symbol,
        baseAsset: ticker.baseAsset,
        category,
        sector: category,
        inTop100: true,
        indicatorStatus: 'READY',
        price: ticker.price,
        openPrice: Number(ticker.openPrice) || 0,
        highPrice: Number(ticker.highPrice) || ticker.price,
        lowPrice: Number(ticker.lowPrice) || ticker.price,
        priceChangePercent: ticker.priceChangePercent,
        change24hPct: ticker.priceChangePercent,
        change1hPct,
        volume: ticker.volume,
        quoteVolume: ticker.quoteVolume,
        count: ticker.count ?? null,
        rsi14: entry.rsi14,
        atr14: entry.atr14,
        atrPct: entry.atrPct,
        volumeBreakout: entry.volumeBreakout,
        volumeRatio: entry.volumeRatio,
        signal: entry.signal,
        confluenceState: entry.confluenceState,
        indicatorUpdatedAt: entry.computedAt,
        source: ticker.source || entry.source || activeSource,
        updatedAt: Number(ticker.updatedAt) || now,
      };
    }

    const indicatorStatus =
      entry && entry.status === 'UNAVAILABLE' ? 'UNAVAILABLE' : 'PENDING';

    return {
      rank,
      symbol: ticker.symbol,
      baseAsset: ticker.baseAsset,
      category,
      sector: category,
      inTop100: true,
      indicatorStatus,
      price: ticker.price,
      openPrice: Number(ticker.openPrice) || 0,
      highPrice: Number(ticker.highPrice) || ticker.price,
      lowPrice: Number(ticker.lowPrice) || ticker.price,
      priceChangePercent: ticker.priceChangePercent,
      change24hPct: ticker.priceChangePercent,
      change1hPct: null,
      volume: ticker.volume,
      quoteVolume: ticker.quoteVolume,
      rsi14: null,
      atr14: null,
      atrPct: null,
      volumeBreakout: null,
      volumeRatio: null,
      signal: null,
      confluenceState: null,
      indicatorUpdatedAt: entry?.computedAt || null,
      source: ticker.source || activeSource,
      updatedAt: Number(ticker.updatedAt) || now,
    };
  }

  function _aggregateSectors(items) {
    const groups = new Map();

    for (const item of items) {
      const sector = item.category || 'Other';
      let bucket = groups.get(sector);
      if (!bucket) {
        bucket = {
          sector,
          count: 0,
          quoteVolume: 0,
          sumChange24h: 0,
          sumChange1h: 0,
          countChange1h: 0,
          topSymbol: item.symbol,
          topChange24h: item.priceChangePercent,
        };
        groups.set(sector, bucket);
      }

      bucket.count += 1;
      bucket.quoteVolume += Number(item.quoteVolume) || 0;
      bucket.sumChange24h += Number(item.priceChangePercent) || 0;

      if (item.change1hPct !== null && Number.isFinite(item.change1hPct)) {
        bucket.sumChange1h += item.change1hPct;
        bucket.countChange1h += 1;
      }

      if (item.priceChangePercent > bucket.topChange24h) {
        bucket.topChange24h = item.priceChangePercent;
        bucket.topSymbol = item.symbol;
      }
    }

    const sectors = Array.from(groups.values()).map((b) => ({
      sector: b.sector,
      category: b.sector,
      count: b.count,
      quoteVolume: b.quoteVolume,
      avgChange24h: b.count > 0 ? b.sumChange24h / b.count : 0,
      avgChange1h: b.countChange1h > 0 ? b.sumChange1h / b.countChange1h : null,
      topSymbol: b.topSymbol,
    }));

    sectors.sort((a, b) => b.quoteVolume - a.quoteVolume);
    return sectors;
  }

  async function getSnapshot(options = {}) {
    const refresh = Boolean(options.refresh);
    const waitForIndicators = Boolean(options.waitForIndicators);
    const includeOutsideTop100 = Boolean(options.includeOutsideTop100);
    const requestedLimit =
      options.limit !== undefined ? Math.min(Math.max(1, Number(options.limit) || 100), 2000) : undefined;

    const { usdtTickers, activeSource } = await _loadLiveUsdtTickers(refresh);
    const top100Tickers = usdtTickers.slice(0, 100);

    const enrichmentPromises = top100Tickers.map((t) =>
      enqueueSymbol(t.symbol, { force: refresh })
    );

    if (waitForIndicators && enrichmentPromises.length > 0) {
      await Promise.all(enrichmentPromises);
    } else if (refresh && enrichmentPromises.length > 0) {
      await waitWithUnrefTimeout(Promise.all(enrichmentPromises), 4000);
    }

    const now = Date.now();
    const top100Items = top100Tickers.map((t, idx) =>
      _buildScreenerItem(t, idx + 1, activeSource, now)
    );

    let readyCount = 0;
    let pendingCount = 0;
    let unavailableCount = 0;
    for (const item of top100Items) {
      if (item.indicatorStatus === 'READY') readyCount += 1;
      else if (item.indicatorStatus === 'UNAVAILABLE') unavailableCount += 1;
      else pendingCount += 1;
    }

    const sectors = _aggregateSectors(top100Items);

    const shouldIncludeOutside =
      includeOutsideTop100 || (requestedLimit !== undefined && requestedLimit > 100);

    let candidateItems = top100Items;
    if (shouldIncludeOutside && usdtTickers.length > 100) {
      const outsideItems = usdtTickers
        .slice(100)
        .map((t, idx) => _buildScreenerItem(t, 101 + idx, activeSource, now));
      candidateItems = [...top100Items, ...outsideItems];
    }

    if (options.category && options.category !== 'All') {
      const targetCat = String(options.category).trim().toLowerCase();
      candidateItems = candidateItems.filter(
        (item) => String(item.category || '').toLowerCase() === targetCat
      );
    }

    if (options.search) {
      const q = String(options.search).trim().toUpperCase();
      if (q) {
        candidateItems = candidateItems.filter(
          (item) => item.symbol.includes(q) || item.baseAsset.includes(q)
        );
      }
    }

    const effectiveLimit =
      requestedLimit !== undefined
        ? requestedLimit
        : includeOutsideTop100
          ? candidateItems.length
          : 100;

    const items = candidateItems.slice(0, effectiveLimit);

    return {
      source: activeSource,
      updatedAt: now,
      scopeRule: SCOPE_RULE,
      change1hBasis: CHANGE_1H_BASIS,
      totalUsdtPairs: usdtTickers.length,
      top100Count: top100Items.length,
      readyCount,
      pendingCount,
      unavailableCount,
      queueDepth: queue.length + activeWorkers,
      count: items.length,
      items,
      sectors,
    };
  }

  async function getConfluence(rawSymbol, { refresh = false } = {}) {
    const normSym = normalizeSymbol(rawSymbol);
    if (!normSym) {
      throw new ScreenerError('Valid trading pair symbol is required (e.g. BTCUSDT)', 400);
    }

    const now = Date.now();
    if (!refresh) {
      const cached = confluenceCache.get(normSym);
      if (cached && now - cached.computedAt < confCacheTtlMs) {
        return cached.payload;
      }
    }

    const tfTasks = CONFLUENCE_TIMEFRAMES.map(async (tf) => {
      const klineRes = await upstreamManager.getKlines(normSym, tf, 220, {
        forceRefresh: Boolean(refresh),
      });
      const rawCandles = Array.isArray(klineRes) ? klineRes : klineRes?.candles || [];
      const candles = sortCandlesAsc(rawCandles);
      return {
        tf,
        candles,
        source: klineRes?.source || null,
        updatedAt: Number(klineRes?.updatedAt) || Date.now(),
      };
    });

    const settled = await Promise.allSettled(tfTasks);

    const timeframes = {};
    let bullishTimeframes = 0;
    let bearishTimeframes = 0;
    let neutralTimeframes = 0;
    let unavailableTimeframes = 0;
    let activeSource = upstreamManager.activeProvider || 'binance';

    for (let i = 0; i < CONFLUENCE_TIMEFRAMES.length; i++) {
      const tf = CONFLUENCE_TIMEFRAMES[i];
      const item = settled[i];

      if (item.status !== 'fulfilled' || item.value.candles.length === 0) {
        unavailableTimeframes += 1;
        timeframes[tf] = {
          timeframe: tf,
          state: 'Unavailable',
          bullCount: 0,
          bearCount: 0,
          neutralCount: 0,
          totalChecks: 5,
          rsi14: null,
          ema21: null,
          ema50: null,
          macdHist: null,
          supertrendDir: null,
          price: null,
          candleCount: 0,
          updatedAt: Date.now(),
        };
        continue;
      }

      const { candles, source, updatedAt } = item.value;
      if (source) activeSource = source;
      const analysis = analyzeCandles(candles, false);
      const conf = analysis?.confluence || {
        state: 'Unavailable',
        bullCount: 0,
        bearCount: 0,
        neutralCount: 0,
        totalChecks: 5,
      };

      if (conf.state === 'Bullish') bullishTimeframes += 1;
      else if (conf.state === 'Bearish') bearishTimeframes += 1;
      else if (conf.state === 'Unavailable') unavailableTimeframes += 1;
      else neutralTimeframes += 1;

      timeframes[tf] = {
        timeframe: tf,
        state: conf.state,
        bullCount: conf.bullCount,
        bearCount: conf.bearCount,
        neutralCount: conf.neutralCount,
        totalChecks: conf.totalChecks || 5,
        rsi14: analysis?.rsi14 ?? null,
        ema21: analysis?.ema21 ?? null,
        ema50: analysis?.ema50 ?? null,
        macdHist: analysis?.macd?.histogram ?? null,
        supertrendDir: analysis?.supertrend?.direction ?? null,
        price: analysis?.price ?? null,
        candleCount: candles.length,
        updatedAt,
      };
    }

    let overallState = 'Neutral';
    if (bullishTimeframes >= 4) {
      overallState = 'Strong Bullish';
    } else if (bearishTimeframes >= 4) {
      overallState = 'Strong Bearish';
    } else if (bullishTimeframes > bearishTimeframes) {
      overallState = 'Bullish';
    } else if (bearishTimeframes > bullishTimeframes) {
      overallState = 'Bearish';
    }

    let label;
    if (bullishTimeframes > bearishTimeframes) {
      label = `${bullishTimeframes}/5 Bullish Confluence`;
    } else if (bearishTimeframes > bullishTimeframes) {
      label = `${bearishTimeframes}/5 Bearish Confluence`;
    } else if (unavailableTimeframes === 5) {
      label = '0/5 Confluence Unavailable';
    } else {
      label = `${neutralTimeframes}/5 Neutral Confluence`;
    }

    const payload = {
      symbol: normSym,
      source: activeSource,
      updatedAt: Date.now(),
      rule: CONFLUENCE_RULE,
      disclaimer: CONFLUENCE_DISCLAIMER,
      summary: {
        bullishTimeframes,
        bearishTimeframes,
        neutralTimeframes,
        unavailableTimeframes,
        totalTimeframes: 5,
        overallState,
        label,
      },
      timeframes,
    };

    confluenceCache.set(normSym, { computedAt: payload.updatedAt, payload });
    return payload;
  }

  function getCachedIndicator(rawSymbol) {
    const normSym = normalizeSymbol(rawSymbol);
    if (!normSym) return null;
    const entry = indicatorCache.get(normSym);
    if (!entry || entry.status !== 'READY') return null;
    if (Date.now() - entry.computedAt > ttlMs) return null;
    return entry;
  }

  function shutdown() {
    closed = true;
    while (queue.length > 0) {
      const pending = queue.shift();
      if (pending && typeof pending.resolve === 'function') {
        pending.resolve(null);
      }
    }
    inflightMap.clear();
    indicatorCache.clear();
    confluenceCache.clear();
  }

  return {
    getSnapshot,
    getConfluence,
    enqueueSymbol,
    getCachedIndicator,
    shutdown,
    // Exposed for inspection in tests
    taWorkerService,
    CONFLUENCE_TIMEFRAMES,
    SCOPE_RULE,
    CHANGE_1H_BASIS,
  };
}

module.exports = {
  createScreenerService,
  ScreenerError,
  SCOPE_RULE,
  CHANGE_1H_BASIS,
  CONFLUENCE_TIMEFRAMES,
  CONFLUENCE_RULE,
  CONFLUENCE_DISCLAIMER,
};
