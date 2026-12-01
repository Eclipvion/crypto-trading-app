const EventEmitter = require('node:events');
const { normalizeSymbol } = require('../providers/providerUtils');
const { upstreamManager: defaultUpstreamManager } = require('./upstreamManager');

const BINANCE_STREAM_SOURCES = new Set(['binance', 'binance-vision']);
const MAX_BUFFER_EVENTS = 2000;
const MAX_STORED_LEVELS_PER_SIDE = 250;

function cleanNum(value) {
  if (!Number.isFinite(value)) return 0;
  return Number(value.toPrecision(12));
}

function applyLevelsToMap(levelMap, updates) {
  if (!Array.isArray(updates)) return;
  for (const entry of updates) {
    if (!Array.isArray(entry) || entry.length < 2) continue;
    const price = Number(entry[0]);
    const qty = Number(entry[1]);
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(qty)) continue;
    if (qty <= 0) {
      levelMap.delete(price);
    } else {
      levelMap.set(price, qty);
    }
  }
}

function pruneDeepLevels(bidsMap, asksMap, maxLevels = MAX_STORED_LEVELS_PER_SIDE) {
  if (bidsMap.size > maxLevels) {
    const sortedBids = Array.from(bidsMap.keys()).sort((a, b) => b - a);
    for (let i = maxLevels; i < sortedBids.length; i++) {
      bidsMap.delete(sortedBids[i]);
    }
  }
  if (asksMap.size > maxLevels) {
    const sortedAsks = Array.from(asksMap.keys()).sort((a, b) => a - b);
    for (let i = maxLevels; i < sortedAsks.length; i++) {
      asksMap.delete(sortedAsks[i]);
    }
  }
}

function formatOrderBookState(state, topN = 20) {
  const limit = Math.min(Math.max(1, Number(topN) || 20), 50);

  const sortedBids = Array.from(state.bids.entries())
    .filter(([p, q]) => Number.isFinite(p) && p > 0 && Number.isFinite(q) && q > 0)
    .sort((a, b) => b[0] - a[0])
    .slice(0, limit);

  const sortedAsks = Array.from(state.asks.entries())
    .filter(([p, q]) => Number.isFinite(p) && p > 0 && Number.isFinite(q) && q > 0)
    .sort((a, b) => a[0] - b[0])
    .slice(0, limit);

  let cumBid = 0;
  const bids = sortedBids.map(([price, qty]) => {
    cumBid = cleanNum(cumBid + qty);
    return {
      price,
      qty,
      total: cumBid,
      valueUsdt: cleanNum(price * qty),
    };
  });

  let cumAsk = 0;
  const asks = sortedAsks.map(([price, qty]) => {
    cumAsk = cleanNum(cumAsk + qty);
    return {
      price,
      qty,
      total: cumAsk,
      valueUsdt: cleanNum(price * qty),
    };
  });

  const bestBid = bids.length > 0 ? bids[0].price : null;
  const bestAsk = asks.length > 0 ? asks[0].price : null;
  const hasSpread = bestBid !== null && bestAsk !== null && bestBid > 0 && bestAsk > 0;
  const midPrice = hasSpread ? cleanNum((bestBid + bestAsk) / 2) : null;
  const spreadUsd = hasSpread ? cleanNum(bestAsk - bestBid) : null;
  const spreadBps =
    hasSpread && midPrice > 0 ? cleanNum(((bestAsk - bestBid) / midPrice) * 10000) : null;

  const totalBidVol = bids.length > 0 ? bids[bids.length - 1].total : 0;
  const totalAskVol = asks.length > 0 ? asks[asks.length - 1].total : 0;
  const totalVol = totalBidVol + totalAskVol;
  const imbalancePct = totalVol > 0 ? cleanNum((totalBidVol / totalVol) * 100) : null;

  return {
    symbol: state.symbol,
    bids,
    asks,
    bestBid,
    bestAsk,
    midPrice,
    spreadUsd,
    spreadBps,
    imbalancePct,
    totalBidQty: totalBidVol,
    totalAskQty: totalAskVol,
    lastUpdateId: state.lastUpdateId,
    synced: Boolean(state.synced),
    source: state.source || 'binance',
    updatedAt: state.updatedAt || Date.now(),
  };
}

class DepthSyncService extends EventEmitter {
  constructor(options = {}) {
    super();
    this.upstreamManager = options.upstreamManager || defaultUpstreamManager;
    this.snapshotLimit = Number(options.snapshotLimit) || 50;
    this.topLevels = Number(options.topLevels) || 20;
    this.restCacheTtlMs = Number(options.restCacheTtlMs) ?? 2000;
    this.resyncBackoffMs = Number(options.resyncBackoffMs) ?? 500;
    this.maxImmediateGapRetries = Number(options.maxImmediateGapRetries) ?? 3;

    this.snapshotFetcher =
      options.snapshotFetcher ||
      ((symbol, limit) => this.upstreamManager.fetchDepthSnapshotWithFailover(symbol, limit));

    this.books = new Map(); // symbol -> BookState
    this.restSnapshotCache = new Map(); // symbol -> { book, expiresAt }
    this.restInflight = new Map(); // symbol -> Promise
    this.retryTimers = new Map(); // symbol -> Timeout

    this._onUpstreamDepth = (evt) => {
      this.ingestDepthEvent(evt);
    };

    if (this.upstreamManager && typeof this.upstreamManager.on === 'function') {
      this.upstreamManager.on('depthUpdate', this._onUpstreamDepth);
    }
  }

  _createBookState(symbol) {
    return {
      symbol,
      refCount: 0,
      bids: new Map(),
      asks: new Map(),
      lastUpdateId: 0,
      prevU: null,
      firstEventProcessed: false,
      synced: false,
      isStreamSynced: false,
      source: null,
      updatedAt: 0,
      buffer: [],
      syncPromise: null,
      resyncCount: 0,
      consecutiveGapRetries: 0,
    };
  }

  _pushToBuffer(state, evt) {
    state.buffer.push(evt);
    if (state.buffer.length > MAX_BUFFER_EVENTS) {
      state.buffer.shift();
    }
  }

  /**
   * Strict Binance differential depth sync state transition:
   *  - Rule 3: Drop events where u <= lastUpdateId
   *  - Rule 4: First processed event must satisfy U <= lastUpdateId + 1 && u >= lastUpdateId + 1
   *  - Rule 5: Every subsequent event must satisfy U === prev_u + 1 (if U > prev_u + 1 -> gap!)
   *  - Rule 6: qty === 0 deletes price level
   */
  _applyEventToState(state, evt) {
    const U = Number(evt?.U);
    const u = Number(evt?.u);
    if (!Number.isFinite(U) || !Number.isFinite(u)) {
      return 'dropped';
    }

    if (!state.firstEventProcessed) {
      if (u <= state.lastUpdateId) {
        return 'dropped';
      }
      if (U > state.lastUpdateId + 1) {
        return 'gap';
      }
      // Satisfies U <= lastUpdateId + 1 && u >= lastUpdateId + 1
      applyLevelsToMap(state.bids, evt.b);
      applyLevelsToMap(state.asks, evt.a);
      state.firstEventProcessed = true;
      state.prevU = u;
      state.lastUpdateId = u;
      state.updatedAt = Number(evt.E) > 0 ? Number(evt.E) : Date.now();
      return 'applied';
    }

    if (u <= state.prevU) {
      return 'dropped';
    }

    if (U !== state.prevU + 1) {
      return 'gap';
    }

    applyLevelsToMap(state.bids, evt.b);
    applyLevelsToMap(state.asks, evt.a);
    state.prevU = u;
    state.lastUpdateId = u;
    state.updatedAt = Number(evt.E) > 0 ? Number(evt.E) : Date.now();
    return 'applied';
  }

  async _syncSymbol(symbol) {
    const normSymbol = normalizeSymbol(symbol);
    const state = this.books.get(normSymbol);
    if (!state) return null;

    if (state.syncPromise) {
      return state.syncPromise;
    }

    state.syncPromise = (async () => {
      try {
        const snapshot = await this.snapshotFetcher(normSymbol, this.snapshotLimit);
        const currentState = this.books.get(normSymbol);
        if (!currentState) {
          // Unsubscribed while snapshot was in flight; still format snapshot for direct callers
          const temp = this._createBookState(normSymbol);
          applyLevelsToMap(temp.bids, snapshot?.bids);
          applyLevelsToMap(temp.asks, snapshot?.asks);
          temp.lastUpdateId = Number(snapshot?.lastUpdateId) || 0;
          temp.source = snapshot?.source || 'binance';
          temp.updatedAt = Number(snapshot?.updatedAt) || Date.now();
          temp.synced = true;
          return formatOrderBookState(temp, this.topLevels);
        }

        currentState.bids.clear();
        currentState.asks.clear();
        applyLevelsToMap(currentState.bids, snapshot?.bids);
        applyLevelsToMap(currentState.asks, snapshot?.asks);
        currentState.lastUpdateId = Number(snapshot?.lastUpdateId) || 0;
        currentState.prevU = null;
        currentState.firstEventProcessed = false;
        currentState.source = snapshot?.source || 'binance';
        currentState.updatedAt = Number(snapshot?.updatedAt) || Date.now();

        const isBinanceSource = BINANCE_STREAM_SOURCES.has(currentState.source);
        if (!isBinanceSource) {
          // Un-streamed backup exchange snapshot (bybit / okx)
          currentState.isStreamSynced = false;
          currentState.synced = true;
          currentState.buffer = [];
          currentState.consecutiveGapRetries = 0;

          const formatted = formatOrderBookState(currentState, this.topLevels);
          this.emit('depth', formatted);
          return formatted;
        }

        currentState.isStreamSynced = true;
        const buffered = currentState.buffer.splice(0, currentState.buffer.length);
        let replayGapAtIndex = -1;

        for (let i = 0; i < buffered.length; i++) {
          const outcome = this._applyEventToState(currentState, buffered[i]);
          if (outcome === 'gap') {
            replayGapAtIndex = i;
            break;
          }
        }

        if (replayGapAtIndex !== -1) {
          // Snapshot was older than buffered stream events -> re-buffer from gap event and re-snapshot
          const remaining = buffered.slice(replayGapAtIndex);
          currentState.buffer = [...remaining, ...currentState.buffer].slice(-MAX_BUFFER_EVENTS);
          currentState.synced = false;
          currentState.firstEventProcessed = false;
          currentState.prevU = null;
          currentState.resyncCount += 1;
          currentState.consecutiveGapRetries += 1;

          this.emit('resync', {
            symbol: normSymbol,
            reason: 'snapshot_behind_buffer',
            resyncCount: currentState.resyncCount,
          });

          this._scheduleResync(
            normSymbol,
            currentState.consecutiveGapRetries <= this.maxImmediateGapRetries
              ? 0
              : this.resyncBackoffMs
          );

          // Return best-effort current snapshot view with synced=false while re-snapshot completes
          return formatOrderBookState(currentState, this.topLevels);
        }

        pruneDeepLevels(currentState.bids, currentState.asks);
        currentState.synced = true;
        currentState.consecutiveGapRetries = 0;

        const formatted = formatOrderBookState(currentState, this.topLevels);
        this.emit('depth', formatted);
        return formatted;
      } catch (err) {
        const currentState = this.books.get(normSymbol);
        if (currentState && currentState.refCount > 0) {
          currentState.synced = false;
          this._scheduleResync(normSymbol, this.resyncBackoffMs);
        }
        throw err;
      } finally {
        const currentState = this.books.get(normSymbol);
        if (currentState) {
          currentState.syncPromise = null;
        }
      }
    })();

    return state.syncPromise;
  }

  _scheduleResync(symbol, delayMs = 0) {
    const normSymbol = normalizeSymbol(symbol);
    if (this.retryTimers.has(normSymbol)) return;

    if (delayMs <= 0) {
      // Run asynchronously on next microtask/tick after current syncPromise clears
      const t = setTimeout(() => {
        this.retryTimers.delete(normSymbol);
        const st = this.books.get(normSymbol);
        if (st && st.refCount > 0 && !st.synced && !st.syncPromise) {
          this._syncSymbol(normSymbol).catch(() => {});
        }
      }, 0);
      t.unref?.();
      this.retryTimers.set(normSymbol, t);
      return;
    }

    const timer = setTimeout(() => {
      this.retryTimers.delete(normSymbol);
      const st = this.books.get(normSymbol);
      if (st && st.refCount > 0 && !st.synced && !st.syncPromise) {
        this._syncSymbol(normSymbol).catch(() => {});
      }
    }, delayMs);
    timer.unref?.();
    this.retryTimers.set(normSymbol, timer);
  }

  ingestDepthEvent(evt) {
    if (!evt || !evt.symbol) return null;
    const normSymbol = normalizeSymbol(evt.symbol);
    const state = this.books.get(normSymbol);
    if (!state) return null;

    if (!state.synced || state.syncPromise) {
      this._pushToBuffer(state, evt);
      return null;
    }

    if (!state.isStreamSynced) {
      // Previously fell back to Bybit/OKX snapshot, now Binance WS depth is streaming again
      state.synced = false;
      state.firstEventProcessed = false;
      state.prevU = null;
      state.buffer = [evt];
      this._syncSymbol(normSymbol).catch(() => {});
      return null;
    }

    const expectedU = state.firstEventProcessed ? state.prevU + 1 : state.lastUpdateId + 1;
    const outcome = this._applyEventToState(state, evt);

    if (outcome === 'dropped') {
      return null;
    }

    if (outcome === 'gap') {
      state.resyncCount += 1;
      state.synced = false;
      state.firstEventProcessed = false;
      state.prevU = null;
      state.buffer = [evt];

      this.emit('resync', {
        symbol: normSymbol,
        reason: 'sequence_gap',
        expectedU,
        actualU: Number(evt.U),
        resyncCount: state.resyncCount,
      });

      this._syncSymbol(normSymbol).catch(() => {});
      return null;
    }

    pruneDeepLevels(state.bids, state.asks);
    const formatted = formatOrderBookState(state, this.topLevels);
    this.emit('depth', formatted);
    return formatted;
  }

  subscribe(symbol) {
    const normSymbol = normalizeSymbol(symbol);
    if (!normSymbol) return { refCount: 0, syncPromise: Promise.resolve(null) };

    let state = this.books.get(normSymbol);
    if (!state) {
      state = this._createBookState(normSymbol);
      this.books.set(normSymbol, state);
    }

    const prev = state.refCount;
    state.refCount += 1;

    if (prev === 0) {
      if (
        this.upstreamManager &&
        typeof this.upstreamManager.subscribeSymbolDepth === 'function'
      ) {
        this.upstreamManager.subscribeSymbolDepth(normSymbol);
      }
      const syncPromise = this._syncSymbol(normSymbol);
      syncPromise.catch(() => {});
      return { refCount: state.refCount, syncPromise };
    }

    if (state.synced) {
      return {
        refCount: state.refCount,
        syncPromise: Promise.resolve(formatOrderBookState(state, this.topLevels)),
      };
    }

    const syncPromise = state.syncPromise || this._syncSymbol(normSymbol);
    syncPromise.catch(() => {});
    return { refCount: state.refCount, syncPromise };
  }

  unsubscribe(symbol) {
    const normSymbol = normalizeSymbol(symbol);
    const state = this.books.get(normSymbol);
    if (!state || state.refCount <= 0) return 0;

    state.refCount -= 1;
    if (state.refCount === 0) {
      if (this.retryTimers.has(normSymbol)) {
        clearTimeout(this.retryTimers.get(normSymbol));
        this.retryTimers.delete(normSymbol);
      }
      this.books.delete(normSymbol);
      if (
        this.upstreamManager &&
        typeof this.upstreamManager.unsubscribeSymbolDepth === 'function'
      ) {
        this.upstreamManager.unsubscribeSymbolDepth(normSymbol);
      }
      return 0;
    }

    return state.refCount;
  }

  getSubscriptionCount(symbol) {
    const state = this.books.get(normalizeSymbol(symbol));
    return state ? state.refCount : 0;
  }

  getBookState(symbol) {
    return this.books.get(normalizeSymbol(symbol)) || null;
  }

  getSnapshotIfSynced(symbol, topN = this.topLevels) {
    const state = this.books.get(normalizeSymbol(symbol));
    if (!state || !state.synced) return null;
    return formatOrderBookState(state, topN);
  }

  async getDepth(symbol, options = {}) {
    const normSymbol = normalizeSymbol(symbol);
    if (!normSymbol) {
      throw Object.assign(new Error('Symbol is required'), { status: 400 });
    }
    const topN = options.limit || this.topLevels;

    // 1. Active live-synced order book when WS subscribers exist
    const activeState = this.books.get(normSymbol);
    if (activeState && activeState.refCount > 0) {
      if (activeState.synced) {
        return formatOrderBookState(activeState, topN);
      }
      if (activeState.syncPromise) {
        await activeState.syncPromise;
        const refreshed = this.books.get(normSymbol);
        if (refreshed) {
          return formatOrderBookState(refreshed, topN);
        }
      }
    }

    // 2. Short-lived REST snapshot cache + inflight deduplication when unsubscribed
    const now = Date.now();
    if (!options.forceRefresh && this.restCacheTtlMs > 0) {
      const cached = this.restSnapshotCache.get(normSymbol);
      if (cached && cached.expiresAt > now) {
        return formatOrderBookState(cached.tempState, topN);
      }
    }

    if (this.restInflight.has(normSymbol)) {
      const tempState = await this.restInflight.get(normSymbol);
      return formatOrderBookState(tempState, topN);
    }

    const inflight = (async () => {
      try {
        const snapshot = await this.snapshotFetcher(
          normSymbol,
          Math.max(this.snapshotLimit, Number(topN) || 20)
        );
        const tempState = this._createBookState(normSymbol);
        applyLevelsToMap(tempState.bids, snapshot?.bids);
        applyLevelsToMap(tempState.asks, snapshot?.asks);
        tempState.lastUpdateId = Number(snapshot?.lastUpdateId) || 0;
        tempState.source = snapshot?.source || 'binance';
        tempState.updatedAt = Number(snapshot?.updatedAt) || Date.now();
        tempState.synced = true;

        if (this.restCacheTtlMs > 0) {
          this.restSnapshotCache.set(normSymbol, {
            tempState,
            expiresAt: Date.now() + this.restCacheTtlMs,
          });
        }
        return tempState;
      } finally {
        this.restInflight.delete(normSymbol);
      }
    })();

    this.restInflight.set(normSymbol, inflight);
    const tempState = await inflight;
    return formatOrderBookState(tempState, topN);
  }

  shutdown() {
    for (const timer of this.retryTimers.values()) {
      clearTimeout(timer);
    }
    this.retryTimers.clear();

    for (const [sym, state] of this.books.entries()) {
      if (
        state.refCount > 0 &&
        this.upstreamManager &&
        typeof this.upstreamManager.unsubscribeSymbolDepth === 'function'
      ) {
        for (let i = 0; i < state.refCount; i++) {
          this.upstreamManager.unsubscribeSymbolDepth(sym);
        }
      }
    }
    this.books.clear();
    this.restSnapshotCache.clear();
    this.restInflight.clear();

    if (this.upstreamManager && typeof this.upstreamManager.off === 'function') {
      this.upstreamManager.off('depthUpdate', this._onUpstreamDepth);
    }
  }
}

function createDepthSyncService(options = {}) {
  return new DepthSyncService(options);
}

const depthSyncService = new DepthSyncService();

module.exports = {
  DepthSyncService,
  createDepthSyncService,
  formatOrderBookState,
  depthSyncService,
};
