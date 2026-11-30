const env = require('../config/env');
const { normalizeSymbol, normalizeInterval } = require('../providers/providerUtils');

function normalizeCandle(raw) {
  if (!raw) return null;
  let time = Number(raw.time);
  if (!Number.isFinite(time)) return null;
  if (time > 1e11) {
    time = Math.floor(time / 1000);
  } else {
    time = Math.floor(time);
  }

  const open = Number(raw.open);
  const high = Number(raw.high);
  const low = Number(raw.low);
  const close = Number(raw.close);
  const volume = Number(raw.volume || 0);

  if (!Number.isFinite(open) || !Number.isFinite(high) || !Number.isFinite(low) || !Number.isFinite(close)) {
    return null;
  }

  return {
    time,
    open,
    high,
    low,
    close,
    volume: Number.isFinite(volume) ? volume : 0,
    isClosed: raw.isClosed !== undefined ? Boolean(raw.isClosed) : true,
  };
}

class CandleCache {
  constructor(options = {}) {
    this.maxKeys = Math.max(10, Number(options.maxKeys) || env.CANDLE_CACHE_MAX_KEYS);
    this.maxBars = Math.max(500, Number(options.maxBars) || env.CANDLE_CACHE_MAX_BARS);
    this.defaultTtlMs = Number(options.defaultTtlMs) || 15000;
    this.store = new Map();
    this.inflightMap = new Map();
  }

  makeKey(symbol, interval) {
    return `${normalizeSymbol(symbol)}:${normalizeInterval(interval)}`;
  }

  _touchEntry(key, entry) {
    this.store.delete(key);
    this.store.set(key, entry);
    while (this.store.size > this.maxKeys) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      this.store.delete(oldestKey);
    }
  }

  get(symbol, interval) {
    const key = this.makeKey(symbol, interval);
    const entry = this.store.get(key);
    if (!entry) return null;
    this._touchEntry(key, entry);
    return entry;
  }

  set(symbol, interval, candles, source = 'binance') {
    const normSymbol = normalizeSymbol(symbol);
    const normInterval = normalizeInterval(interval);
    const key = `${normSymbol}:${normInterval}`;

    const existing = this.store.get(key);
    const mergedByTime = new Map();

    if (Array.isArray(candles)) {
      for (const c of candles) {
        const norm = normalizeCandle(c);
        if (norm) mergedByTime.set(norm.time, norm);
      }
    }

    // Preserve any newer live WS candle that arrived while historical fetch was in flight
    if (existing && !existing.seeded && Array.isArray(existing.candles)) {
      for (const liveC of existing.candles) {
        const existingFetched = mergedByTime.get(liveC.time);
        if (!existingFetched || liveC.time >= (existingFetched.time || 0)) {
          mergedByTime.set(liveC.time, liveC);
        }
      }
    }

    const sorted = Array.from(mergedByTime.values()).sort((a, b) => a.time - b.time);
    for (let i = 0; i < sorted.length - 1; i++) {
      sorted[i].isClosed = true;
    }

    const trimmed = sorted.length > this.maxBars ? sorted.slice(-this.maxBars) : sorted;

    const entry = {
      key,
      symbol: normSymbol,
      interval: normInterval,
      candles: trimmed,
      updatedAt: Date.now(),
      source: source || 'binance',
      seeded: true,
    };

    this._touchEntry(key, entry);
    return entry;
  }

  applyLiveKline(symbol, interval, kline, source) {
    const norm = normalizeCandle(kline);
    if (!norm) return null;

    const normSymbol = normalizeSymbol(symbol);
    const normInterval = normalizeInterval(interval);
    const key = `${normSymbol}:${normInterval}`;
    let entry = this.store.get(key);

    if (!entry) {
      entry = {
        key,
        symbol: normSymbol,
        interval: normInterval,
        candles: [norm],
        updatedAt: Date.now(),
        source: source || 'ws',
        seeded: false,
      };
      this._touchEntry(key, entry);
      return entry;
    }

    const arr = entry.candles;
    const last = arr[arr.length - 1];

    if (!last) {
      arr.push(norm);
    } else if (norm.time === last.time) {
      arr[arr.length - 1] = norm;
    } else if (norm.time > last.time) {
      last.isClosed = true;
      arr.push(norm);
      if (arr.length > this.maxBars) {
        arr.splice(0, arr.length - this.maxBars);
      }
    } else {
      const idx = arr.findIndex((c) => c.time === norm.time);
      if (idx !== -1) {
        arr[idx] = norm;
      }
    }

    entry.updatedAt = Date.now();
    if (source) entry.source = source;
    this._touchEntry(key, entry);
    return entry;
  }

  async getOrFetch(symbol, interval, limit = 500, fetcher, options = {}) {
    const normSymbol = normalizeSymbol(symbol);
    const normInterval = normalizeInterval(interval);
    const reqLimit = Math.min(Math.max(1, Number(limit) || 500), 1000);
    const ttlMs = options.ttlMs !== undefined ? Number(options.ttlMs) : this.defaultTtlMs;
    const forceRefresh = Boolean(options.forceRefresh);
    const key = `${normSymbol}:${normInterval}`;

    if (!forceRefresh) {
      const cached = this.get(normSymbol, normInterval);
      if (
        cached &&
        cached.seeded &&
        cached.candles.length > 0 &&
        Date.now() - cached.updatedAt <= ttlMs &&
        (cached.candles.length >= reqLimit || cached.candles.length >= 500)
      ) {
        return {
          symbol: normSymbol,
          interval: normInterval,
          candles: cached.candles.slice(-reqLimit),
          updatedAt: cached.updatedAt,
          source: cached.source,
          fromCache: true,
        };
      }
    }

    if (this.inflightMap.has(key)) {
      const sharedEntry = await this.inflightMap.get(key);
      return {
        symbol: normSymbol,
        interval: normInterval,
        candles: sharedEntry.candles.slice(-reqLimit),
        updatedAt: sharedEntry.updatedAt,
        source: sharedEntry.source,
        fromCache: false,
      };
    }

    if (typeof fetcher !== 'function') {
      const fallback = this.get(normSymbol, normInterval);
      if (fallback) {
        return {
          symbol: normSymbol,
          interval: normInterval,
          candles: fallback.candles.slice(-reqLimit),
          updatedAt: fallback.updatedAt,
          source: fallback.source,
          fromCache: true,
        };
      }
      throw new Error(`No cached candles or fetcher available for ${key}`);
    }

    const fetchLimit = Math.max(reqLimit, 500);
    const inflightPromise = (async () => {
      try {
        const result = await fetcher(normSymbol, normInterval, fetchLimit);
        const rawCandles = Array.isArray(result) ? result : result?.candles || [];
        const src = (!Array.isArray(result) && result?.source) || options.source || 'binance';
        return this.set(normSymbol, normInterval, rawCandles, src);
      } finally {
        this.inflightMap.delete(key);
      }
    })();

    this.inflightMap.set(key, inflightPromise);
    const entry = await inflightPromise;
    return {
      symbol: normSymbol,
      interval: normInterval,
      candles: entry.candles.slice(-reqLimit),
      updatedAt: entry.updatedAt,
      source: entry.source,
      fromCache: false,
    };
  }

  delete(symbol, interval) {
    return this.store.delete(this.makeKey(symbol, interval));
  }

  clear() {
    this.store.clear();
    this.inflightMap.clear();
  }

  stats() {
    return {
      keysCount: this.store.size,
      inflightCount: this.inflightMap.size,
      maxKeys: this.maxKeys,
      maxBars: this.maxBars,
    };
  }
}

const candleCache = new CandleCache();

module.exports = {
  CandleCache,
  candleCache,
  normalizeCandle,
};
