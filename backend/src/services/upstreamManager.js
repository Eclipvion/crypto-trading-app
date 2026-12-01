const EventEmitter = require('node:events');
const WebSocket = require('ws');
const env = require('../config/env');
const { PROVIDERS, PROVIDER_PRIORITY } = require('../config/providers.config');
const { createBinanceSpotProvider } = require('../providers/binanceSpotProvider');
const { createBybitProvider } = require('../providers/bybitProvider');
const { createOkxProvider } = require('../providers/okxProvider');
const {
  getCategory,
  normalizeSymbol,
  normalizeInterval,
} = require('../providers/providerUtils');
const { candleCache: defaultCandleCache } = require('./candleCache');

const UPSTREAM_STATES = Object.freeze({
  LIVE: 'LIVE',
  CONNECTING: 'CONNECTING',
  RECONNECTING: 'RECONNECTING',
  REST_FALLBACK: 'REST_FALLBACK',
  BACKUP_EXCHANGE: 'BACKUP_EXCHANGE',
  STALE: 'STALE',
  DISCONNECTED: 'DISCONNECTED',
});

const WS_CAPABLE_BINANCE = ['binance', 'binance-vision'];

class UpstreamManager extends EventEmitter {
  constructor(options = {}) {
    super();
    this.candleCache = options.candleCache || defaultCandleCache;
    this.wsFactory = options.wsFactory || ((url) => new WebSocket(url));
    this.wsConnectTimeoutMs = Number(options.wsConnectTimeoutMs) || env.WS_CONNECT_TIMEOUT_MS;
    this.wsRotateMs = Number(options.wsRotateMs) || env.WS_ROTATE_MS;
    this.restPollIntervalMs = Number(options.restPollIntervalMs) || env.REST_POLL_INTERVAL_MS;
    this.primaryProbeIntervalMs =
      Number(options.primaryProbeIntervalMs) || env.PRIMARY_PROBE_INTERVAL_MS;
    this.staleThresholdMs = Number(options.staleThresholdMs) || env.STALE_THRESHOLD_MS;
    this.exchangeInfoTtlMs = Number(options.exchangeInfoTtlMs) || env.EXCHANGE_INFO_TTL_MS;

    const onLatency = (latencyMs, providerId) => this._recordRestLatency(latencyMs, providerId);

    this.providers = options.providers || {
      binance: createBinanceSpotProvider({ providerId: 'binance', onLatency }),
      'binance-vision': createBinanceSpotProvider({ providerId: 'binance-vision', onLatency }),
      bybit: createBybitProvider({ onLatency }),
      okx: createOkxProvider({ onLatency }),
    };

    this.activeProvider = 'binance';
    this.upstreamState = UPSTREAM_STATES.DISCONNECTED;
    this.measuredLatencyMs = null;
    this.lastRestRttMs = null;
    this.lastUpdatedAt = null;

    this.tickersMap = new Map();
    this.tickersInflight = null;

    this.exchangeInfoCache = {
      symbols: [],
      updatedAt: 0,
      source: null,
    };
    this.exchangeInfoInflight = null;

    this.klineRefCounts = new Map(); // 'BTCUSDT:1h' -> count
    this.depthRefCounts = new Map(); // 'BTCUSDT' -> count
    this.aggTradeRefCounts = new Map(); // 'BTCUSDT' -> count
    this.providerCooldownUntil = new Map(); // providerId -> epoch ms

    this.ws = null;
    this.wsProviderId = null;
    this.rotatingWs = null;
    this.wsReqId = 0;
    this.reconnectAttempts = 0;
    this.running = false;

    this.rotateTimer = null;
    this.reconnectTimer = null;
    this.pollTimer = null;
    this.probeTimer = null;
    this.staleTimer = null;
  }

  _recordRestLatency(latencyMs, providerId) {
    const clamped = Math.max(1, Math.round(Number(latencyMs) || 1));
    this.lastRestRttMs = clamped;
    if (this.measuredLatencyMs === null || providerId === this.activeProvider) {
      this.measuredLatencyMs = clamped;
    }
  }

  _recordEventLatency(eventTimeMs) {
    if (!Number.isFinite(eventTimeMs) || eventTimeMs <= 0) return;
    const rawDiff = Date.now() - eventTimeMs;
    if (Math.abs(rawDiff) <= 3600 * 1000) {
      this.measuredLatencyMs = Math.max(1, Math.round(rawDiff));
    } else if (this.lastRestRttMs !== null) {
      this.measuredLatencyMs = this.lastRestRttMs;
    } else {
      this.measuredLatencyMs = Math.max(1, Math.round(rawDiff));
    }
  }

  _setState(nextState, providerId = this.activeProvider) {
    const changed = this.upstreamState !== nextState || this.activeProvider !== providerId;
    this.upstreamState = nextState;
    if (providerId) {
      this.activeProvider = providerId;
    }
    if (changed) {
      this.emit('status', this.getHealth());
    }
  }

  recordProviderError(providerId, err) {
    const status = Number(err?.status) || 0;
    let backoffMs = Number(err?.retryAfterMs) || 0;

    if (status === 418) {
      backoffMs = Math.max(backoffMs, 120000);
    } else if (status === 429) {
      backoffMs = Math.max(backoffMs, 60000);
    } else if (status === 451 || status === 403) {
      backoffMs = Math.max(backoffMs, 120000);
    } else if (backoffMs <= 0) {
      backoffMs = 15000;
    }

    this.providerCooldownUntil.set(providerId, Date.now() + backoffMs);
  }

  isProviderCoolingDown(providerId) {
    const until = this.providerCooldownUntil.get(providerId);
    if (!until) return false;
    if (Date.now() >= until) {
      this.providerCooldownUntil.delete(providerId);
      return false;
    }
    return true;
  }

  getCandidateProviders() {
    const available = [];
    const cooling = [];

    for (const id of PROVIDER_PRIORITY) {
      if (!this.providers[id]) continue;
      if (this.isProviderCoolingDown(id)) {
        cooling.push(id);
      } else {
        available.push(id);
      }
    }

    if (available.length > 0) {
      if (this.activeProvider && available.includes(this.activeProvider)) {
        return [
          this.activeProvider,
          ...available.filter((p) => p !== this.activeProvider),
        ];
      }
      return available;
    }

    // All providers are cooling down — sort by earliest expiry
    cooling.sort(
      (a, b) => (this.providerCooldownUntil.get(a) || 0) - (this.providerCooldownUntil.get(b) || 0)
    );
    return cooling;
  }

  getHealth() {
    return {
      ok: true,
      activeProvider: this.activeProvider,
      upstreamState: this.upstreamState,
      measuredLatencyMs: this.measuredLatencyMs,
      lastUpdatedAt: this.lastUpdatedAt,
      cachedTickersCount: this.tickersMap.size,
    };
  }

  getCachedTickers() {
    return Array.from(this.tickersMap.values());
  }

  seedTickers(tickers, source = this.activeProvider) {
    if (!Array.isArray(tickers)) return [];
    const now = Date.now();
    const updated = [];
    for (const t of tickers) {
      if (!t || !t.symbol) continue;
      const sym = String(t.symbol).toUpperCase();
      const baseAsset = t.baseAsset || sym.replace(/USDT$/, '');
      const normalized = {
        symbol: sym,
        baseAsset,
        price: Number(t.price),
        openPrice: Number(t.openPrice) || 0,
        highPrice: Number(t.highPrice) || Number(t.price),
        lowPrice: Number(t.lowPrice) || Number(t.price),
        priceChangePercent: Number(t.priceChangePercent) || 0,
        volume: Number(t.volume) || 0,
        quoteVolume: Number(t.quoteVolume) || 0,
        count: t.count !== undefined ? t.count : null,
        category: t.category || getCategory(baseAsset),
        source: t.source || source,
        updatedAt: Number(t.updatedAt) || now,
      };
      this.tickersMap.set(sym, normalized);
      updated.push(normalized);
    }
    if (updated.length > 0) {
      this.lastUpdatedAt = now;
    }
    return updated;
  }

  async _executeWithFailover(operationFn) {
    const candidates = this.getCandidateProviders();
    let lastError = null;

    for (const providerId of candidates) {
      const provider = this.providers[providerId];
      if (!provider) continue;
      try {
        const result = await operationFn(provider, providerId);
        this.providerCooldownUntil.delete(providerId);

        if (providerId === 'bybit' || providerId === 'okx') {
          if (this.upstreamState !== UPSTREAM_STATES.LIVE) {
            this._setState(UPSTREAM_STATES.BACKUP_EXCHANGE, providerId);
          }
        } else if (
          this.upstreamState === UPSTREAM_STATES.DISCONNECTED ||
          this.upstreamState === UPSTREAM_STATES.BACKUP_EXCHANGE
        ) {
          if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
            this._setState(UPSTREAM_STATES.REST_FALLBACK, providerId);
          }
        }

        return { result, source: providerId };
      } catch (err) {
        lastError = err;
        this.recordProviderError(providerId, err);
      }
    }

    throw lastError || new Error('All upstream market data providers failed');
  }

  async getExchangeInfo(forceRefresh = false) {
    const now = Date.now();
    if (
      !forceRefresh &&
      this.exchangeInfoCache.symbols.length > 0 &&
      now - this.exchangeInfoCache.updatedAt < this.exchangeInfoTtlMs
    ) {
      return {
        symbols: this.exchangeInfoCache.symbols,
        source: this.exchangeInfoCache.source,
        updatedAt: this.exchangeInfoCache.updatedAt,
      };
    }

    if (this.exchangeInfoInflight) {
      return this.exchangeInfoInflight;
    }

    this.exchangeInfoInflight = (async () => {
      try {
        const { result, source } = await this._executeWithFailover((p) => p.getExchangeInfo());
        this.exchangeInfoCache = {
          symbols: result,
          source,
          updatedAt: Date.now(),
        };
        return this.exchangeInfoCache;
      } finally {
        this.exchangeInfoInflight = null;
      }
    })();

    return this.exchangeInfoInflight;
  }

  async fetchTickersWithFailover() {
    if (this.tickersInflight) {
      return this.tickersInflight;
    }

    this.tickersInflight = (async () => {
      try {
        const { result, source } = await this._executeWithFailover((p) => p.getTickers());
        const updated = this.seedTickers(result, source);
        this.emit('tickers', updated);
        return { tickers: updated, source, updatedAt: this.lastUpdatedAt };
      } finally {
        this.tickersInflight = null;
      }
    })();

    return this.tickersInflight;
  }

  async getTickers(forceRefresh = false) {
    if (!forceRefresh && this.tickersMap.size > 0) {
      return {
        tickers: this.getCachedTickers(),
        source: this.activeProvider,
        updatedAt: this.lastUpdatedAt,
      };
    }
    return this.fetchTickersWithFailover();
  }

  async getTicker(symbol) {
    const normSymbol = normalizeSymbol(symbol);
    if (!normSymbol) return null;

    if (this.tickersMap.size === 0) {
      await this.getTickers();
    }

    return this.tickersMap.get(normSymbol) || null;
  }

  async fetchKlinesWithFailover(symbol, interval = '1h', limit = 500) {
    const { result, source } = await this._executeWithFailover((p) =>
      p.getKlines(symbol, interval, limit)
    );
    this.lastUpdatedAt = Date.now();
    return { candles: result, source };
  }

  async getKlines(symbol, interval = '1h', limit = 500, options = {}) {
    const normSymbol = normalizeSymbol(symbol);
    const normInterval = normalizeInterval(interval);
    const subKey = `${normSymbol}:${normInterval}`;
    const isLiveSubscribed =
      this.upstreamState === UPSTREAM_STATES.LIVE && (this.klineRefCounts.get(subKey) || 0) > 0;

    return this.candleCache.getOrFetch(
      normSymbol,
      normInterval,
      limit,
      (sym, intv, lim) => this.fetchKlinesWithFailover(sym, intv, lim),
      {
        ttlMs: isLiveSubscribed ? 5 * 60 * 1000 : options.ttlMs ?? 15000,
        forceRefresh: options.forceRefresh,
      }
    );
  }

  async _executePriorityFailover(methodName, ...args) {
    const available = [];
    const cooling = [];

    for (const id of PROVIDER_PRIORITY) {
      const provider = this.providers[id];
      if (!provider || typeof provider[methodName] !== 'function') continue;
      if (this.isProviderCoolingDown(id)) {
        cooling.push(id);
      } else {
        available.push(id);
      }
    }

    cooling.sort(
      (a, b) => (this.providerCooldownUntil.get(a) || 0) - (this.providerCooldownUntil.get(b) || 0)
    );
    const candidates = available.length > 0 ? [...available, ...cooling] : cooling;
    let lastError = null;

    for (const providerId of candidates) {
      const provider = this.providers[providerId];
      try {
        const result = await provider[methodName](...args);
        this.providerCooldownUntil.delete(providerId);
        this.lastUpdatedAt = Date.now();
        return { result, source: providerId };
      } catch (err) {
        lastError = err;
        this.recordProviderError(providerId, err);
      }
    }

    throw lastError || new Error(`All upstream providers failed for ${methodName}`);
  }

  async fetchDepthSnapshotWithFailover(symbol, limit = 50) {
    const normSymbol = normalizeSymbol(symbol);
    const { result, source } = await this._executePriorityFailover(
      'getDepthSnapshot',
      normSymbol,
      limit
    );
    return {
      ...result,
      symbol: normSymbol,
      source: result?.source || source,
      updatedAt: Number(result?.updatedAt) || Date.now(),
    };
  }

  async fetchAggTradesWithFailover(symbol, limit = 80) {
    const normSymbol = normalizeSymbol(symbol);
    const { result, source } = await this._executePriorityFailover(
      'getAggTrades',
      normSymbol,
      limit
    );
    return {
      symbol: normSymbol,
      trades: Array.isArray(result) ? result : [],
      source,
      updatedAt: Date.now(),
    };
  }

  _getActiveBinanceKlineStreams() {
    const streams = [];
    for (const [key, count] of this.klineRefCounts.entries()) {
      if (count <= 0) continue;
      const [sym, intv] = key.split(':');
      if (sym && intv) {
        streams.push(`${sym.toLowerCase()}@kline_${intv}`);
      }
    }
    return streams;
  }

  _getActiveBinanceDepthStreams() {
    const streams = [];
    for (const [sym, count] of this.depthRefCounts.entries()) {
      if (count <= 0 || !sym) continue;
      streams.push(`${sym.toLowerCase()}@depth@100ms`);
    }
    return streams;
  }

  _getActiveBinanceAggTradeStreams() {
    const streams = [];
    for (const [sym, count] of this.aggTradeRefCounts.entries()) {
      if (count <= 0 || !sym) continue;
      streams.push(`${sym.toLowerCase()}@aggTrade`);
    }
    return streams;
  }

  _buildCombinedWsUrl(providerId) {
    const cfg = PROVIDERS[providerId] || PROVIDERS.binance;
    const base = cfg.wsBaseUrl.replace(/\/+$/, '');
    const streams = [
      '!miniTicker@arr',
      ...this._getActiveBinanceKlineStreams(),
      ...this._getActiveBinanceDepthStreams(),
      ...this._getActiveBinanceAggTradeStreams(),
    ];
    const sep = base.includes('?') ? '&' : '?';
    return `${base}${sep}streams=${streams.join('/')}`;
  }

  _sendWsJson(socket, frame) {
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    try {
      socket.send(JSON.stringify(frame));
      return true;
    } catch (_err) {
      return false;
    }
  }

  subscribeSymbolKline(symbol, interval = '1h') {
    const normSymbol = normalizeSymbol(symbol);
    const normInterval = normalizeInterval(interval);
    const key = `${normSymbol}:${normInterval}`;
    const prev = this.klineRefCounts.get(key) || 0;
    const next = prev + 1;
    this.klineRefCounts.set(key, next);

    if (prev === 0) {
      const stream = `${normSymbol.toLowerCase()}@kline_${normInterval}`;
      this._sendWsJson(this.ws, {
        method: 'SUBSCRIBE',
        params: [stream],
        id: ++this.wsReqId,
      });
    }

    return next;
  }

  unsubscribeSymbolKline(symbol, interval = '1h') {
    const normSymbol = normalizeSymbol(symbol);
    const normInterval = normalizeInterval(interval);
    const key = `${normSymbol}:${normInterval}`;
    const prev = this.klineRefCounts.get(key) || 0;
    if (prev <= 0) return 0;

    if (prev === 1) {
      this.klineRefCounts.delete(key);
      const stream = `${normSymbol.toLowerCase()}@kline_${normInterval}`;
      this._sendWsJson(this.ws, {
        method: 'UNSUBSCRIBE',
        params: [stream],
        id: ++this.wsReqId,
      });
      return 0;
    }

    const next = prev - 1;
    this.klineRefCounts.set(key, next);
    return next;
  }

  getSubscriptionCount(symbol, interval = '1h') {
    const key = `${normalizeSymbol(symbol)}:${normalizeInterval(interval)}`;
    return this.klineRefCounts.get(key) || 0;
  }

  subscribeSymbolDepth(symbol) {
    const normSymbol = normalizeSymbol(symbol);
    if (!normSymbol) return 0;
    const prev = this.depthRefCounts.get(normSymbol) || 0;
    const next = prev + 1;
    this.depthRefCounts.set(normSymbol, next);

    if (prev === 0) {
      const stream = `${normSymbol.toLowerCase()}@depth@100ms`;
      this._sendWsJson(this.ws, {
        method: 'SUBSCRIBE',
        params: [stream],
        id: ++this.wsReqId,
      });
    }

    return next;
  }

  unsubscribeSymbolDepth(symbol) {
    const normSymbol = normalizeSymbol(symbol);
    if (!normSymbol) return 0;
    const prev = this.depthRefCounts.get(normSymbol) || 0;
    if (prev <= 0) return 0;

    if (prev === 1) {
      this.depthRefCounts.delete(normSymbol);
      const stream = `${normSymbol.toLowerCase()}@depth@100ms`;
      this._sendWsJson(this.ws, {
        method: 'UNSUBSCRIBE',
        params: [stream],
        id: ++this.wsReqId,
      });
      return 0;
    }

    const next = prev - 1;
    this.depthRefCounts.set(normSymbol, next);
    return next;
  }

  getDepthSubscriptionCount(symbol) {
    return this.depthRefCounts.get(normalizeSymbol(symbol)) || 0;
  }

  subscribeSymbolAggTrade(symbol) {
    const normSymbol = normalizeSymbol(symbol);
    if (!normSymbol) return 0;
    const prev = this.aggTradeRefCounts.get(normSymbol) || 0;
    const next = prev + 1;
    this.aggTradeRefCounts.set(normSymbol, next);

    if (prev === 0) {
      const stream = `${normSymbol.toLowerCase()}@aggTrade`;
      this._sendWsJson(this.ws, {
        method: 'SUBSCRIBE',
        params: [stream],
        id: ++this.wsReqId,
      });
    }

    return next;
  }

  unsubscribeSymbolAggTrade(symbol) {
    const normSymbol = normalizeSymbol(symbol);
    if (!normSymbol) return 0;
    const prev = this.aggTradeRefCounts.get(normSymbol) || 0;
    if (prev <= 0) return 0;

    if (prev === 1) {
      this.aggTradeRefCounts.delete(normSymbol);
      const stream = `${normSymbol.toLowerCase()}@aggTrade`;
      this._sendWsJson(this.ws, {
        method: 'UNSUBSCRIBE',
        params: [stream],
        id: ++this.wsReqId,
      });
      return 0;
    }

    const next = prev - 1;
    this.aggTradeRefCounts.set(normSymbol, next);
    return next;
  }

  getAggTradeSubscriptionCount(symbol) {
    return this.aggTradeRefCounts.get(normalizeSymbol(symbol)) || 0;
  }

  ingestWsPayload(rawPayload, providerId = this.wsProviderId || this.activeProvider || 'binance') {
    let parsed = rawPayload;
    if (Buffer.isBuffer(rawPayload) || typeof rawPayload === 'string') {
      try {
        parsed = JSON.parse(rawPayload.toString());
      } catch (_err) {
        return;
      }
    }
    if (!parsed || typeof parsed !== 'object') return;
    if (parsed.result === null && parsed.id !== undefined) return; // SUBSCRIBE/UNSUBSCRIBE ack

    const data = parsed.data !== undefined ? parsed.data : parsed;
    const now = Date.now();

    if (Array.isArray(data)) {
      const updated = [];
      let sampleEventTime = null;

      for (const item of data) {
        if (!item || typeof item.s !== 'string' || !item.s.endsWith('USDT')) continue;
        if (item.s.length <= 4) continue;
        const price = Number(item.c);
        if (!Number.isFinite(price) || price <= 0) continue;

        if (sampleEventTime === null && Number(item.E) > 0) {
          sampleEventTime = Number(item.E);
        }

        const sym = item.s.toUpperCase();
        const prev = this.tickersMap.get(sym);
        const openPrice = Number(item.o) || prev?.openPrice || 0;
        const highPrice = Number(item.h) || prev?.highPrice || price;
        const lowPrice = Number(item.l) || prev?.lowPrice || price;
        const volume = Number(item.v) || prev?.volume || 0;
        const quoteVolume = Number(item.q) || prev?.quoteVolume || 0;
        const priceChangePercent = openPrice > 0 ? ((price - openPrice) / openPrice) * 100 : 0;
        const baseAsset = prev?.baseAsset || sym.slice(0, -4);

        const ticker = {
          symbol: sym,
          baseAsset,
          price,
          openPrice,
          highPrice,
          lowPrice,
          priceChangePercent,
          volume,
          quoteVolume,
          count: prev?.count ?? null,
          category: prev?.category || getCategory(baseAsset),
          source: providerId,
          updatedAt: now,
        };

        this.tickersMap.set(sym, ticker);
        updated.push(ticker);
      }

      if (sampleEventTime !== null) {
        this._recordEventLatency(sampleEventTime);
      }
      if (updated.length > 0) {
        this.lastUpdatedAt = now;
        if (this.upstreamState !== UPSTREAM_STATES.LIVE || this.activeProvider !== providerId) {
          this._setState(UPSTREAM_STATES.LIVE, providerId);
        }
        this.emit('tickers', updated);
      }
      return;
    }

    if (data && data.e === 'kline' && data.k) {
      const k = data.k;
      const sym = String(data.s || k.s || '').toUpperCase();
      const interval = String(k.i || '1h');
      const kline = {
        time: Math.floor(Number(k.t) / 1000),
        open: Number(k.o),
        high: Number(k.h),
        low: Number(k.l),
        close: Number(k.c),
        volume: Number(k.v),
        isClosed: Boolean(k.x),
      };

      if (Number(data.E) > 0) {
        this._recordEventLatency(Number(data.E));
      }
      this.lastUpdatedAt = now;

      this.candleCache.applyLiveKline(sym, interval, kline, providerId);

      const existingTicker = this.tickersMap.get(sym);
      if (existingTicker && Number.isFinite(kline.close) && kline.close > 0) {
        existingTicker.price = kline.close;
        if (existingTicker.openPrice > 0) {
          existingTicker.priceChangePercent =
            ((kline.close - existingTicker.openPrice) / existingTicker.openPrice) * 100;
        }
        existingTicker.updatedAt = now;
      }

      this.emit('kline', {
        symbol: sym,
        interval,
        kline,
        source: providerId,
        updatedAt: now,
      });
      return;
    }

    if (
      data &&
      (data.e === 'depthUpdate' ||
        (typeof parsed.stream === 'string' &&
          parsed.stream.includes('@depth') &&
          Array.isArray(data.b) &&
          Array.isArray(data.a)))
    ) {
      const symFromStream =
        typeof parsed.stream === 'string' ? parsed.stream.split('@')[0].toUpperCase() : '';
      const sym = String(data.s || symFromStream || '').toUpperCase();
      if (!sym) return;

      if (Number(data.E) > 0) {
        this._recordEventLatency(Number(data.E));
      }
      this.lastUpdatedAt = now;

      this.emit('depthUpdate', {
        symbol: sym,
        U: Number(data.U),
        u: Number(data.u),
        b: Array.isArray(data.b) ? data.b : [],
        a: Array.isArray(data.a) ? data.a : [],
        E: Number(data.E) || now,
        source: providerId,
      });
      return;
    }

    if (data && data.e === 'aggTrade') {
      const sym = String(data.s || '').toUpperCase();
      if (!sym) return;

      if (Number(data.E) > 0) {
        this._recordEventLatency(Number(data.E));
      }
      this.lastUpdatedAt = now;

      const tradePrice = Number(data.p);
      const existingTicker = this.tickersMap.get(sym);
      if (existingTicker && Number.isFinite(tradePrice) && tradePrice > 0) {
        existingTicker.price = tradePrice;
        if (existingTicker.openPrice > 0) {
          existingTicker.priceChangePercent =
            ((tradePrice - existingTicker.openPrice) / existingTicker.openPrice) * 100;
        }
        existingTicker.updatedAt = now;
      }

      this.emit('aggTrade', {
        symbol: sym,
        a: data.a,
        p: data.p,
        q: data.q,
        f: data.f,
        l: data.l,
        T: Number(data.T) || Number(data.E) || now,
        E: Number(data.E) || now,
        m: Boolean(data.m),
        source: providerId,
      });
    }
  }

  _scheduleRotation(providerId) {
    if (this.rotateTimer) {
      clearTimeout(this.rotateTimer);
      this.rotateTimer = null;
    }
    if (!this.running) return;

    this.rotateTimer = setTimeout(() => {
      this._preRotateWebSocket(providerId).catch(() => {});
    }, this.wsRotateMs);
    this.rotateTimer.unref();
  }

  async _preRotateWebSocket(providerId = this.wsProviderId || 'binance') {
    if (!this.running) return false;
    const url = this._buildCombinedWsUrl(providerId);
    const oldWs = this.ws;

    return new Promise((resolve) => {
      let settled = false;
      const nextWs = this.wsFactory(url);
      this.rotatingWs = nextWs;

      const connectTimeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        nextWs._intentionalClose = true;
        try {
          nextWs.terminate?.() || nextWs.close();
        } catch (_e) {}
        if (this.rotatingWs === nextWs) this.rotatingWs = null;
        resolve(false);
      }, this.wsConnectTimeoutMs);
      connectTimeout.unref();

      nextWs.once('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(connectTimeout);

        if (!this.running) {
          nextWs._intentionalClose = true;
          try {
            nextWs.close();
          } catch (_e) {}
          resolve(false);
          return;
        }

        this._attachActiveWsHandlers(nextWs, providerId);
        this.ws = nextWs;
        this.wsProviderId = providerId;
        this.rotatingWs = null;
        this._scheduleRotation(providerId);

        if (oldWs && oldWs !== nextWs) {
          oldWs._intentionalClose = true;
          try {
            oldWs.close(1000, 'Pre-rotating before 24h limit');
          } catch (_e) {}
        }

        resolve(true);
      });

      nextWs.once('error', () => {
        if (settled) return;
        settled = true;
        clearTimeout(connectTimeout);
        if (this.rotatingWs === nextWs) this.rotatingWs = null;
        resolve(false);
      });
    });
  }

  _attachActiveWsHandlers(socket, providerId) {
    socket.on('message', (raw) => {
      this.ingestWsPayload(raw, providerId);
    });

    socket.on('ping', (data) => {
      try {
        socket.pong(data);
      } catch (_e) {}
    });

    socket.on('error', () => {
      // Handled on close
    });

    socket.on('close', () => {
      if (socket._intentionalClose || !this.running) return;
      if (this.ws === socket) {
        this.ws = null;
        this._handleUnexpectedWsDisconnect(providerId);
      }
    });
  }

  _tryOpenWs(providerId) {
    return new Promise((resolve) => {
      if (!this.running) {
        resolve(false);
        return;
      }

      const url = this._buildCombinedWsUrl(providerId);
      let settled = false;
      let socket;

      try {
        socket = this.wsFactory(url);
      } catch (_err) {
        resolve(false);
        return;
      }

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        socket._intentionalClose = true;
        try {
          socket.terminate?.() || socket.close();
        } catch (_e) {}
        resolve(false);
      }, this.wsConnectTimeoutMs);
      timer.unref();

      socket.once('open', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);

        if (!this.running) {
          socket._intentionalClose = true;
          try {
            socket.close();
          } catch (_e) {}
          resolve(false);
          return;
        }

        this._stopFallbackPolling();
        this.ws = socket;
        this.wsProviderId = providerId;
        this.reconnectAttempts = 0;
        this._attachActiveWsHandlers(socket, providerId);
        this._setState(UPSTREAM_STATES.LIVE, providerId);
        this._scheduleRotation(providerId);
        resolve(true);
      });

      socket.once('error', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.recordProviderError(providerId, { status: 0, retryAfterMs: 15000 });
        resolve(false);
      });

      socket.once('close', () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(false);
      });
    });
  }

  async _connectCombinedWsChain() {
    for (const providerId of WS_CAPABLE_BINANCE) {
      if (!this.running) return false;
      if (this.isProviderCoolingDown(providerId)) continue;
      const opened = await this._tryOpenWs(providerId);
      if (opened) return true;
    }
    return false;
  }

  _handleUnexpectedWsDisconnect() {
    if (!this.running) return;
    if (this.rotateTimer) {
      clearTimeout(this.rotateTimer);
      this.rotateTimer = null;
    }

    this._setState(UPSTREAM_STATES.RECONNECTING, this.activeProvider);
    const delay = Math.min(15000, 1000 * Math.pow(2, this.reconnectAttempts));
    this.reconnectAttempts += 1;

    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(async () => {
      if (!this.running) return;
      const reconnected = await this._connectCombinedWsChain();
      if (!reconnected && this.running) {
        await this._enterFallbackMode();
      }
    }, delay);
    this.reconnectTimer.unref();
  }

  async _enterFallbackMode() {
    if (!this.running) return;

    try {
      const { source } = await this.fetchTickersWithFailover();
      const nextState =
        source === 'bybit' || source === 'okx'
          ? UPSTREAM_STATES.BACKUP_EXCHANGE
          : UPSTREAM_STATES.REST_FALLBACK;
      this._setState(nextState, source);
    } catch (_err) {
      this._setState(UPSTREAM_STATES.DISCONNECTED, this.activeProvider);
    }

    this._startFallbackPolling();
    this._startPrimaryProbe();
  }

  _startFallbackPolling() {
    if (this.pollTimer || !this.running) return;

    this.pollTimer = setInterval(async () => {
      if (!this.running) return;
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this._stopFallbackPolling();
        return;
      }

      try {
        const { source } = await this.fetchTickersWithFailover();
        const nextState =
          source === 'bybit' || source === 'okx'
            ? UPSTREAM_STATES.BACKUP_EXCHANGE
            : UPSTREAM_STATES.REST_FALLBACK;
        this._setState(nextState, source);
      } catch (_err) {
        // Keep trying on next poll cycle
      }

      // Also refresh latest candle for actively subscribed kline channels
      for (const [key, count] of this.klineRefCounts.entries()) {
        if (count <= 0 || !this.running) continue;
        const [sym, intv] = key.split(':');
        try {
          const { candles, source } = await this.fetchKlinesWithFailover(sym, intv, 5);
          if (candles.length > 0) {
            const latest = candles[candles.length - 1];
            this.candleCache.applyLiveKline(sym, intv, latest, source);
            this.emit('kline', {
              symbol: sym,
              interval: intv,
              kline: latest,
              source,
              updatedAt: Date.now(),
            });
          }
        } catch (_err) {
          // Ignore individual kline poll error
        }
      }
    }, this.restPollIntervalMs);
    this.pollTimer.unref();
  }

  _stopFallbackPolling() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  _startPrimaryProbe() {
    if (this.probeTimer || !this.running) return;

    this.probeTimer = setInterval(async () => {
      if (!this.running) return;
      if (this.ws && this.ws.readyState === WebSocket.OPEN && this.wsProviderId === 'binance') {
        return;
      }

      for (const candidate of WS_CAPABLE_BINANCE) {
        if (this.isProviderCoolingDown(candidate)) continue;
        if (this.ws && this.ws.readyState === WebSocket.OPEN && this.wsProviderId === candidate) {
          break;
        }
        try {
          if (typeof this.providers[candidate]?.ping === 'function') {
            await this.providers[candidate].ping();
          }
          const promoted = await this._preRotateWebSocket(candidate);
          if (promoted) {
            this._stopFallbackPolling();
            this._setState(UPSTREAM_STATES.LIVE, candidate);
            break;
          }
        } catch (err) {
          this.recordProviderError(candidate, err);
        }
      }
    }, this.primaryProbeIntervalMs);
    this.probeTimer.unref();
  }

  _startStaleMonitor() {
    if (this.staleTimer || !this.running) return;

    this.staleTimer = setInterval(() => {
      if (!this.running || !this.lastUpdatedAt) return;
      const age = Date.now() - this.lastUpdatedAt;
      if (age > this.staleThresholdMs && this.upstreamState === UPSTREAM_STATES.LIVE) {
        this._setState(UPSTREAM_STATES.STALE, this.activeProvider);
      }
    }, Math.min(10000, Math.max(2000, Math.floor(this.staleThresholdMs / 2))));
    this.staleTimer.unref();
  }

  async start() {
    if (this.running) return;
    this.running = true;
    this._setState(UPSTREAM_STATES.CONNECTING, this.activeProvider);
    this._startStaleMonitor();
    this._startPrimaryProbe();

    // Seed initial 24hr tickers via REST in parallel with WS connection
    this.fetchTickersWithFailover().catch(() => {});

    const wsConnected = await this._connectCombinedWsChain();
    if (!wsConnected && this.running) {
      await this._enterFallbackMode();
    }
  }

  async stop() {
    this.running = false;

    for (const timerName of [
      'rotateTimer',
      'reconnectTimer',
      'pollTimer',
      'probeTimer',
      'staleTimer',
    ]) {
      if (this[timerName]) {
        clearTimeout(this[timerName]);
        clearInterval(this[timerName]);
        this[timerName] = null;
      }
    }

    const closeSocket = (sock) =>
      new Promise((resolve) => {
        if (!sock) {
          resolve();
          return;
        }
        sock._intentionalClose = true;
        if (sock.readyState === WebSocket.CLOSED) {
          resolve();
          return;
        }
        const t = setTimeout(() => {
          try {
            sock.terminate?.();
          } catch (_e) {}
          resolve();
        }, 500);
        t.unref();
        sock.once('close', () => {
          clearTimeout(t);
          resolve();
        });
        try {
          sock.close(1000, 'UpstreamManager shutdown');
        } catch (_e) {
          clearTimeout(t);
          resolve();
        }
      });

    await Promise.all([closeSocket(this.ws), closeSocket(this.rotatingWs)]);
    this.ws = null;
    this.rotatingWs = null;
    this.wsProviderId = null;
    this._setState(UPSTREAM_STATES.DISCONNECTED, this.activeProvider);
  }
}

function createUpstreamManager(options = {}) {
  return new UpstreamManager(options);
}

const upstreamManager = new UpstreamManager();

module.exports = {
  UPSTREAM_STATES,
  UpstreamManager,
  createUpstreamManager,
  upstreamManager,
};
