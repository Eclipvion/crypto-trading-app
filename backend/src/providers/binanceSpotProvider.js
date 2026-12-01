const env = require('../config/env');
const { PROVIDERS } = require('../config/providers.config');
const {
  getCategory,
  cleanDecimalString,
  normalizeSymbol,
  normalizeInterval,
  fetchJsonWithMetrics,
} = require('./providerUtils');

const BINANCE_VALID_INTERVALS = new Set([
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

function mapBinanceInterval(interval) {
  const norm = normalizeInterval(interval);
  if (!BINANCE_VALID_INTERVALS.has(norm)) {
    throw new Error(`Unsupported Binance interval: ${interval}`);
  }
  return norm;
}

class BinanceSpotProvider {
  constructor(options = {}) {
    const providerId = options.providerId || 'binance';
    const cfg = PROVIDERS[providerId] || PROVIDERS.binance;
    this.id = providerId;
    this.name = options.name || cfg.name;
    this.baseUrl = (options.baseUrl || cfg.restBaseUrl).replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs || env.HTTP_TIMEOUT_MS;
    this.fetchFn = options.fetchFn || globalThis.fetch;
    this.onLatency = options.onLatency || null;
  }

  async ping() {
    const url = `${this.baseUrl}/api/v3/ping`;
    const { latencyMs } = await fetchJsonWithMetrics(url, {
      providerId: this.id,
      timeoutMs: this.timeoutMs,
      fetchFn: this.fetchFn,
      onLatency: this.onLatency,
    });
    return { ok: true, latencyMs };
  }

  async getExchangeInfo() {
    const url = `${this.baseUrl}/api/v3/exchangeInfo`;
    const { data } = await fetchJsonWithMetrics(url, {
      providerId: this.id,
      timeoutMs: this.timeoutMs,
      fetchFn: this.fetchFn,
      onLatency: this.onLatency,
    });

    const symbols = Array.isArray(data && data.symbols) ? data.symbols : [];
    const normalized = [];

    for (const s of symbols) {
      if (!s || s.quoteAsset !== 'USDT' || s.status !== 'TRADING') continue;
      if (s.isSpotTradingAllowed === false) continue;

      const filters = Array.isArray(s.filters) ? s.filters : [];
      const priceFilter = filters.find((f) => f.filterType === 'PRICE_FILTER') || {};
      const lotFilter = filters.find((f) => f.filterType === 'LOT_SIZE') || {};
      const notionalFilter =
        filters.find((f) => f.filterType === 'NOTIONAL' || f.filterType === 'MIN_NOTIONAL') || {};

      const baseAsset = String(s.baseAsset || '').toUpperCase();
      normalized.push({
        symbol: String(s.symbol).toUpperCase(),
        baseAsset,
        quoteAsset: 'USDT',
        tickSize: cleanDecimalString(priceFilter.tickSize, '0.00000001'),
        stepSize: cleanDecimalString(lotFilter.stepSize, '0.000001'),
        minQty: cleanDecimalString(lotFilter.minQty, '0.000001'),
        minNotional: cleanDecimalString(notionalFilter.minNotional, '5'),
        category: getCategory(baseAsset),
      });
    }

    return normalized;
  }

  async getTickers() {
    const url = `${this.baseUrl}/api/v3/ticker/24hr`;
    const { data } = await fetchJsonWithMetrics(url, {
      providerId: this.id,
      timeoutMs: this.timeoutMs,
      fetchFn: this.fetchFn,
      onLatency: this.onLatency,
    });

    const rows = Array.isArray(data) ? data : [];
    const now = Date.now();
    const out = [];

    for (const item of rows) {
      if (!item || typeof item.symbol !== 'string' || !item.symbol.endsWith('USDT')) continue;
      if (item.symbol.length <= 4) continue;
      const price = Number(item.lastPrice);
      if (!Number.isFinite(price) || price <= 0) continue;

      const baseAsset = item.symbol.slice(0, -4).toUpperCase();
      out.push({
        symbol: item.symbol.toUpperCase(),
        baseAsset,
        price,
        openPrice: Number(item.openPrice) || 0,
        highPrice: Number(item.highPrice) || price,
        lowPrice: Number(item.lowPrice) || price,
        priceChangePercent: Number(item.priceChangePercent) || 0,
        volume: Number(item.volume) || 0,
        quoteVolume: Number(item.quoteVolume) || 0,
        count: item.count !== undefined && item.count !== null ? Number(item.count) : null,
        category: getCategory(baseAsset),
        source: this.id,
        updatedAt: Number(item.closeTime) > 0 ? Number(item.closeTime) : now,
      });
    }

    return out;
  }

  async getKlines(symbol, interval = '1h', limit = 500) {
    const normSymbol = normalizeSymbol(symbol);
    const binanceInterval = mapBinanceInterval(interval);
    const clampedLimit = Math.min(Math.max(1, Number(limit) || 500), 1000);

    const url = `${this.baseUrl}/api/v3/klines?symbol=${encodeURIComponent(
      normSymbol
    )}&interval=${encodeURIComponent(binanceInterval)}&limit=${clampedLimit}`;

    const { data } = await fetchJsonWithMetrics(url, {
      providerId: this.id,
      timeoutMs: this.timeoutMs,
      fetchFn: this.fetchFn,
      onLatency: this.onLatency,
    });

    const rows = Array.isArray(data) ? data : [];
    const nowMs = Date.now();

    const candles = rows
      .map((row) => {
        const openTimeMs = Number(row[0]);
        const closeTimeMs = Number(row[6]);
        return {
          time: Math.floor(openTimeMs / 1000),
          open: Number(row[1]),
          high: Number(row[2]),
          low: Number(row[3]),
          close: Number(row[4]),
          volume: Number(row[5]),
          isClosed: Number.isFinite(closeTimeMs) ? closeTimeMs <= nowMs : true,
        };
      })
      .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close));

    candles.sort((a, b) => a.time - b.time);
    return candles;
  }

  async getDepthSnapshot(symbol, limit = 50) {
    const normSymbol = normalizeSymbol(symbol);
    const clampedLimit = Math.min(Math.max(1, Number(limit) || 50), 1000);
    const url = `${this.baseUrl}/api/v3/depth?symbol=${encodeURIComponent(
      normSymbol
    )}&limit=${clampedLimit}`;

    const { data } = await fetchJsonWithMetrics(url, {
      providerId: this.id,
      timeoutMs: this.timeoutMs,
      fetchFn: this.fetchFn,
      onLatency: this.onLatency,
    });

    return {
      symbol: normSymbol,
      lastUpdateId: Number(data?.lastUpdateId) || 0,
      bids: Array.isArray(data?.bids) ? data.bids : [],
      asks: Array.isArray(data?.asks) ? data.asks : [],
      source: this.id,
      updatedAt: Date.now(),
    };
  }

  async getAggTrades(symbol, limit = 80) {
    const normSymbol = normalizeSymbol(symbol);
    const clampedLimit = Math.min(Math.max(1, Number(limit) || 80), 1000);
    const url = `${this.baseUrl}/api/v3/aggTrades?symbol=${encodeURIComponent(
      normSymbol
    )}&limit=${clampedLimit}`;

    const { data } = await fetchJsonWithMetrics(url, {
      providerId: this.id,
      timeoutMs: this.timeoutMs,
      fetchFn: this.fetchFn,
      onLatency: this.onLatency,
    });

    const rows = Array.isArray(data) ? data : [];
    const now = Date.now();
    const out = [];

    for (const item of rows) {
      if (!item) continue;
      const price = Number(item.p);
      const qty = Number(item.q);
      if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(qty) || qty <= 0) continue;

      const isBuyerMaker = Boolean(item.m);
      const side = isBuyerMaker ? 'SELL' : 'BUY';
      const valueUsdt = Number((price * qty).toPrecision(12));
      const timestamp = Number(item.T) > 0 ? Number(item.T) : now;

      out.push({
        id: String(item.a ?? `${timestamp}-${price}-${qty}`),
        symbol: normSymbol,
        price,
        qty,
        valueUsdt,
        side,
        isBuyerMaker,
        isLarge: valueUsdt >= 10000,
        timestamp,
        source: this.id,
      });
    }

    return out;
  }
}

function createBinanceSpotProvider(options = {}) {
  return new BinanceSpotProvider(options);
}

const defaultProvider = new BinanceSpotProvider({ providerId: 'binance' });
const visionProvider = new BinanceSpotProvider({ providerId: 'binance-vision' });

module.exports = {
  BinanceSpotProvider,
  createBinanceSpotProvider,
  mapBinanceInterval,
  binanceSpotProvider: defaultProvider,
  binanceVisionProvider: visionProvider,
  getExchangeInfo: (...args) => defaultProvider.getExchangeInfo(...args),
  getTickers: (...args) => defaultProvider.getTickers(...args),
  getKlines: (...args) => defaultProvider.getKlines(...args),
  getDepthSnapshot: (...args) => defaultProvider.getDepthSnapshot(...args),
  getAggTrades: (...args) => defaultProvider.getAggTrades(...args),
};
