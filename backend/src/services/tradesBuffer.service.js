const EventEmitter = require('node:events');
const { normalizeSymbol } = require('../providers/providerUtils');
const { upstreamManager: defaultUpstreamManager } = require('./upstreamManager');

const DEFAULT_RECENT_LIMIT = 200;
const DEFAULT_LARGE_LIMIT = 100;
const DEFAULT_LARGE_THRESHOLD_USDT = 10000;
const MAX_INACTIVE_SYMBOL_BUFFERS = 50;

function cleanNum(value) {
  if (!Number.isFinite(value)) return 0;
  return Number(value.toPrecision(12));
}

/**
 * Normalizes a Binance aggTrade frame ({ a, p, q, T, m, s }) or provider trade object.
 * Aggressor rule:
 *   m === true  -> buyer is maker -> market SELL hit the bid -> side = 'SELL'
 *   m === false -> seller is maker -> market BUY lifted the ask -> side = 'BUY'
 */
function normalizeAggTrade(raw, fallbackSymbol = '', fallbackSource = 'binance', largeThreshold = DEFAULT_LARGE_THRESHOLD_USDT) {
  if (!raw || typeof raw !== 'object') return null;

  const symbol = normalizeSymbol(raw.symbol || raw.s || fallbackSymbol);
  if (!symbol) return null;

  const price = Number(raw.price !== undefined ? raw.price : raw.p);
  const qty = Number(raw.qty !== undefined ? raw.qty : raw.q);
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(qty) || qty <= 0) {
    return null;
  }

  let isBuyerMaker;
  let side;
  if (raw.m !== undefined) {
    isBuyerMaker = Boolean(raw.m);
    side = isBuyerMaker ? 'SELL' : 'BUY';
  } else if (raw.isBuyerMaker !== undefined) {
    isBuyerMaker = Boolean(raw.isBuyerMaker);
    side = isBuyerMaker ? 'SELL' : 'BUY';
  } else {
    side = String(raw.side || 'BUY').toUpperCase() === 'SELL' ? 'SELL' : 'BUY';
    isBuyerMaker = side === 'SELL';
  }

  const valueUsdt =
    Number.isFinite(Number(raw.valueUsdt)) && Number(raw.valueUsdt) > 0
      ? cleanNum(Number(raw.valueUsdt))
      : cleanNum(price * qty);

  const timestamp =
    Number(raw.timestamp) > 0
      ? Number(raw.timestamp)
      : Number(raw.T) > 0
      ? Number(raw.T)
      : Number(raw.E) > 0
      ? Number(raw.E)
      : Date.now();

  const id = String(
    raw.id !== undefined && raw.id !== null
      ? raw.id
      : raw.a !== undefined && raw.a !== null
      ? raw.a
      : `${timestamp}-${price}-${qty}-${side}`
  );

  return {
    id,
    symbol,
    price,
    qty,
    valueUsdt,
    side,
    isBuyerMaker,
    isLarge: valueUsdt >= largeThreshold,
    timestamp,
    source: raw.source || fallbackSource,
  };
}

class TradesBufferService extends EventEmitter {
  constructor(options = {}) {
    super();
    this.upstreamManager = options.upstreamManager || defaultUpstreamManager;
    this.maxRecentTrades = Number(options.maxRecentTrades) || DEFAULT_RECENT_LIMIT;
    this.maxLargeTrades = Number(options.maxLargeTrades) || DEFAULT_LARGE_LIMIT;
    this.largeThresholdUsdt =
      Number(options.largeThresholdUsdt) || DEFAULT_LARGE_THRESHOLD_USDT;
    this.seedLimit = Number(options.seedLimit) || 80;
    this.restSeedTtlMs = Number(options.restSeedTtlMs) ?? 10000;

    this.tradesFetcher =
      options.tradesFetcher ||
      ((symbol, limit) => this.upstreamManager.fetchAggTradesWithFailover(symbol, limit));

    this.buffers = new Map(); // symbol -> SymbolTradeState

    this._onUpstreamAggTrade = (evt) => {
      this.ingestAggTrade(evt);
    };

    if (this.upstreamManager && typeof this.upstreamManager.on === 'function') {
      this.upstreamManager.on('aggTrade', this._onUpstreamAggTrade);
    }
  }

  _createState(symbol) {
    return {
      symbol,
      refCount: 0,
      recentTrades: [], // chronological: oldest -> newest (capped at maxRecentTrades)
      largeTrades: [], // chronological: oldest -> newest (capped at maxLargeTrades)
      seenIds: new Set(),
      seenQueue: [],
      source: 'binance',
      updatedAt: 0,
      seeded: false,
      seededAt: 0,
      seedPromise: null,
    };
  }

  _ensureState(symbol) {
    const normSymbol = normalizeSymbol(symbol);
    if (!normSymbol) return null;
    let state = this.buffers.get(normSymbol);
    if (!state) {
      this._evictInactiveIfNeeded();
      state = this._createState(normSymbol);
      this.buffers.set(normSymbol, state);
    }
    return state;
  }

  _evictInactiveIfNeeded() {
    if (this.buffers.size < MAX_INACTIVE_SYMBOL_BUFFERS) return;
    for (const [sym, st] of this.buffers.entries()) {
      if (st.refCount <= 0 && !st.seedPromise) {
        this.buffers.delete(sym);
        if (this.buffers.size < MAX_INACTIVE_SYMBOL_BUFFERS) break;
      }
    }
  }

  _recordSeenId(state, id) {
    if (state.seenIds.has(id)) return false;
    state.seenIds.add(id);
    state.seenQueue.push(id);
    const maxSeen = this.maxRecentTrades * 2 + this.maxLargeTrades;
    while (state.seenQueue.length > maxSeen) {
      const oldest = state.seenQueue.shift();
      state.seenIds.delete(oldest);
    }
    return true;
  }

  _insertTradeIntoState(state, trade) {
    if (!this._recordSeenId(state, trade.id)) {
      return false;
    }

    state.recentTrades.push(trade);
    if (state.recentTrades.length > this.maxRecentTrades) {
      state.recentTrades.splice(0, state.recentTrades.length - this.maxRecentTrades);
    }

    if (trade.valueUsdt >= this.largeThresholdUsdt) {
      state.largeTrades.push(trade);
      if (state.largeTrades.length > this.maxLargeTrades) {
        state.largeTrades.splice(0, state.largeTrades.length - this.maxLargeTrades);
      }
    }

    state.source = trade.source || state.source;
    state.updatedAt = Math.max(state.updatedAt || 0, trade.timestamp || Date.now());
    return true;
  }

  async _seedSymbol(symbol, forceRefresh = false) {
    const state = this._ensureState(symbol);
    if (!state) return null;

    if (!forceRefresh && state.seeded) {
      if (state.refCount > 0 || Date.now() - state.seededAt < this.restSeedTtlMs) {
        return state;
      }
    }

    if (state.seedPromise) {
      return state.seedPromise;
    }

    state.seedPromise = (async () => {
      try {
        const res = await this.tradesFetcher(state.symbol, this.seedLimit);
        const rawList = Array.isArray(res) ? res : Array.isArray(res?.trades) ? res.trades : [];
        const source = res?.source || 'binance';

        const normalizedSeed = [];
        for (const item of rawList) {
          const t = normalizeAggTrade(item, state.symbol, source, this.largeThresholdUsdt);
          if (t) normalizedSeed.push(t);
        }

        // Sort oldest -> newest before inserting into ring buffers
        normalizedSeed.sort((a, b) => a.timestamp - b.timestamp);

        // Merge with any live WS trades that arrived while REST seed was in flight
        const existingRecent = [...state.recentTrades];
        const existingLarge = [...state.largeTrades];

        state.recentTrades = [];
        state.largeTrades = [];
        state.seenIds.clear();
        state.seenQueue = [];

        const combined = [...normalizedSeed, ...existingRecent, ...existingLarge];
        combined.sort((a, b) => a.timestamp - b.timestamp);

        for (const t of combined) {
          this._insertTradeIntoState(state, t);
        }

        state.source = source;
        state.seeded = true;
        state.seededAt = Date.now();
        if (!state.updatedAt) {
          state.updatedAt = state.seededAt;
        }
        return state;
      } finally {
        state.seedPromise = null;
      }
    })();

    return state.seedPromise;
  }

  ingestAggTrade(rawTrade, fallbackSource) {
    const trade = normalizeAggTrade(
      rawTrade,
      rawTrade?.symbol || rawTrade?.s || '',
      fallbackSource || rawTrade?.source || 'binance',
      this.largeThresholdUsdt
    );
    if (!trade) return null;

    const state = this._ensureState(trade.symbol);
    if (!state) return null;

    // Mark as having data so manual test ingestion doesn't overwrite unless explicitly unseeded
    if (!state.seeded && !state.seedPromise && state.refCount === 0) {
      state.seeded = true;
      state.seededAt = Date.now();
    }

    const inserted = this._insertTradeIntoState(state, trade);
    if (!inserted) return null;

    this.emit('trade', {
      symbol: trade.symbol,
      trade,
      isLarge: trade.isLarge,
      source: trade.source,
      updatedAt: trade.timestamp,
    });

    if (trade.isLarge) {
      this.emit('largeTrade', {
        symbol: trade.symbol,
        trade,
        source: trade.source,
        updatedAt: trade.timestamp,
      });
    }

    return trade;
  }

  subscribe(symbol) {
    const state = this._ensureState(symbol);
    if (!state) return { refCount: 0, seedPromise: Promise.resolve(null) };

    const prev = state.refCount;
    state.refCount += 1;

    if (prev === 0) {
      if (
        this.upstreamManager &&
        typeof this.upstreamManager.subscribeSymbolAggTrade === 'function'
      ) {
        this.upstreamManager.subscribeSymbolAggTrade(state.symbol);
      }
      const seedPromise = this._seedSymbol(state.symbol);
      seedPromise.catch(() => {});
      return { refCount: state.refCount, seedPromise };
    }

    const seedPromise = state.seedPromise || Promise.resolve(state);
    return { refCount: state.refCount, seedPromise };
  }

  unsubscribe(symbol) {
    const normSymbol = normalizeSymbol(symbol);
    const state = this.buffers.get(normSymbol);
    if (!state || state.refCount <= 0) return 0;

    state.refCount -= 1;
    if (state.refCount === 0) {
      if (
        this.upstreamManager &&
        typeof this.upstreamManager.unsubscribeSymbolAggTrade === 'function'
      ) {
        this.upstreamManager.unsubscribeSymbolAggTrade(normSymbol);
      }
      return 0;
    }

    return state.refCount;
  }

  getSubscriptionCount(symbol) {
    const state = this.buffers.get(normalizeSymbol(symbol));
    return state ? state.refCount : 0;
  }

  getSnapshotSync(symbol, options = {}) {
    const normSymbol = normalizeSymbol(symbol);
    const state = this.buffers.get(normSymbol);
    if (!state) {
      return {
        symbol: normSymbol,
        trades: [],
        largeTrades: [],
        source: 'binance',
        updatedAt: Date.now(),
      };
    }

    const recentLimit = Math.min(
      Math.max(1, Number(options.limit) || this.maxRecentTrades),
      this.maxRecentTrades
    );
    const largeLimit = Math.min(
      Math.max(1, Number(options.largeLimit) || this.maxLargeTrades),
      this.maxLargeTrades
    );

    const trades = state.recentTrades.slice(-recentLimit).reverse();
    const largeTrades = state.largeTrades.slice(-largeLimit).reverse();

    return {
      symbol: normSymbol,
      trades,
      largeTrades,
      source: state.source || 'binance',
      updatedAt: state.updatedAt || Date.now(),
    };
  }

  async getSnapshot(symbol, options = {}) {
    const normSymbol = normalizeSymbol(symbol);
    if (!normSymbol) {
      throw Object.assign(new Error('Symbol is required'), { status: 400 });
    }
    try {
      await this._seedSymbol(normSymbol, Boolean(options.forceRefresh));
    } catch (err) {
      const st = this.buffers.get(normSymbol);
      if (!st || (st.recentTrades.length === 0 && st.largeTrades.length === 0)) {
        throw err;
      }
    }
    return this.getSnapshotSync(normSymbol, options);
  }

  async getLargeTrades(symbol, options = {}) {
    const normSymbol = normalizeSymbol(symbol);
    if (!normSymbol) {
      throw Object.assign(new Error('Symbol is required'), { status: 400 });
    }

    const minValueUsdt =
      options.minValueUsdt !== undefined && options.minValueUsdt !== null
        ? Math.max(0, Number(options.minValueUsdt) || 0)
        : this.largeThresholdUsdt;
    const limit = Math.min(Math.max(1, Number(options.limit) || 50), 200);

    try {
      await this._seedSymbol(normSymbol, Boolean(options.forceRefresh));
    } catch (err) {
      const st = this.buffers.get(normSymbol);
      if (!st || (st.recentTrades.length === 0 && st.largeTrades.length === 0)) {
        throw err;
      }
    }

    const state = this.buffers.get(normSymbol);
    if (!state) {
      return {
        symbol: normSymbol,
        minValueUsdt,
        trades: [],
        source: 'binance',
        updatedAt: Date.now(),
      };
    }

    // Use dedicated 100-item largeTrades ring buffer when threshold >= largeThresholdUsdt,
    // otherwise merge with recentTrades so lower filter thresholds also work accurately.
    let pool;
    if (minValueUsdt >= this.largeThresholdUsdt) {
      pool = state.largeTrades;
    } else {
      const map = new Map();
      for (const t of state.recentTrades) map.set(t.id, t);
      for (const t of state.largeTrades) map.set(t.id, t);
      pool = Array.from(map.values()).sort((a, b) => a.timestamp - b.timestamp);
    }

    const filtered = pool
      .filter((t) => t.valueUsdt >= minValueUsdt)
      .slice(-limit)
      .reverse();

    return {
      symbol: normSymbol,
      minValueUsdt,
      trades: filtered,
      source: state.source || 'binance',
      updatedAt: state.updatedAt || Date.now(),
    };
  }

  shutdown() {
    for (const [sym, state] of this.buffers.entries()) {
      if (
        state.refCount > 0 &&
        this.upstreamManager &&
        typeof this.upstreamManager.unsubscribeSymbolAggTrade === 'function'
      ) {
        for (let i = 0; i < state.refCount; i++) {
          this.upstreamManager.unsubscribeSymbolAggTrade(sym);
        }
      }
    }
    this.buffers.clear();

    if (this.upstreamManager && typeof this.upstreamManager.off === 'function') {
      this.upstreamManager.off('aggTrade', this._onUpstreamAggTrade);
    }
  }
}

function createTradesBufferService(options = {}) {
  return new TradesBufferService(options);
}

const tradesBufferService = new TradesBufferService();

module.exports = {
  TradesBufferService,
  createTradesBufferService,
  normalizeAggTrade,
  tradesBufferService,
};
