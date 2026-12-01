const env = require('../config/env');
const { PROVIDERS } = require('../config/providers.config');
const {
  UpstreamHttpError,
  getCategory,
  cleanDecimalString,
  normalizeSymbol,
  normalizeInterval,
  intervalToSeconds,
  fetchJsonWithMetrics,
} = require('./providerUtils');

const BYBIT_INTERVAL_MAP = {
  '1m': '1',
  '3m': '3',
  '5m': '5',
  '15m': '15',
  '30m': '30',
  '1h': '60',
  '2h': '120',
  '4h': '240',
  '6h': '360',
  '12h': '720',
  '1d': 'D',
  '1w': 'W',
  '1M': 'M',
};

function mapBybitInterval(interval) {
  const norm = normalizeInterval(interval);
  const mapped = BYBIT_INTERVAL_MAP[norm];
  if (!mapped) {
    throw new Error(`Unsupported Bybit interval: ${interval}`);
  }
  return mapped;
}

class BybitProvider {
  constructor(options = {}) {
    const cfg = PROVIDERS.bybit;
    this.id = 'bybit';
    this.name = options.name || cfg.name;
    this.baseUrl = (options.baseUrl || cfg.restBaseUrl).replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs || env.HTTP_TIMEOUT_MS;
    this.fetchFn = options.fetchFn || globalThis.fetch;
    this.onLatency = options.onLatency || null;
  }

  _assertEnvelope(data, url) {
    if (data && data.retCode !== undefined && Number(data.retCode) !== 0) {
      const isRateLimit = Number(data.retCode) === 10006 || Number(data.retCode) === 10018;
      throw new UpstreamHttpError(
        `Bybit error ${data.retCode}: ${data.retMsg || 'Unknown error'}`,
        {
          status: isRateLimit ? 429 : 502,
          provider: this.id,
          retryAfterMs: isRateLimit ? 60000 : 0,
          url,
        }
      );
    }
  }

  async getExchangeInfo() {
    const url = `${this.baseUrl}/v5/market/instruments-info?category=spot`;
    const { data } = await fetchJsonWithMetrics(url, {
      providerId: this.id,
      timeoutMs: this.timeoutMs,
      fetchFn: this.fetchFn,
      onLatency: this.onLatency,
    });
    this._assertEnvelope(data, url);

    const list = Array.isArray(data?.result?.list) ? data.result.list : [];
    const out = [];

    for (const item of list) {
      if (!item || item.quoteCoin !== 'USDT') continue;
      if (item.status && String(item.status).toLowerCase() !== 'trading') continue;

      const baseAsset = String(item.baseCoin || '').toUpperCase();
      out.push({
        symbol: String(item.symbol).toUpperCase(),
        baseAsset,
        quoteAsset: 'USDT',
        tickSize: cleanDecimalString(item.priceFilter?.tickSize, '0.00000001'),
        stepSize: cleanDecimalString(item.lotSizeFilter?.basePrecision, '0.000001'),
        minQty: cleanDecimalString(item.lotSizeFilter?.minOrderQty, '0.000001'),
        minNotional: cleanDecimalString(item.lotSizeFilter?.minOrderAmt, '5'),
        category: getCategory(baseAsset),
      });
    }

    return out;
  }

  async getTickers() {
    const url = `${this.baseUrl}/v5/market/tickers?category=spot`;
    const { data } = await fetchJsonWithMetrics(url, {
      providerId: this.id,
      timeoutMs: this.timeoutMs,
      fetchFn: this.fetchFn,
      onLatency: this.onLatency,
    });
    this._assertEnvelope(data, url);

    const list = Array.isArray(data?.result?.list) ? data.result.list : [];
    const updatedAt = Number(data?.time) > 0 ? Number(data.time) : Date.now();
    const out = [];

    for (const item of list) {
      if (!item || typeof item.symbol !== 'string' || !item.symbol.endsWith('USDT')) continue;
      if (item.symbol.length <= 4) continue;
      const price = Number(item.lastPrice);
      if (!Number.isFinite(price) || price <= 0) continue;

      const openPrice = Number(item.prevPrice24h) || 0;
      const pctRaw =
        item.price24hPcnt !== undefined && item.price24hPcnt !== null
          ? Number(item.price24hPcnt) * 100
          : openPrice > 0
          ? ((price - openPrice) / openPrice) * 100
          : 0;

      const baseAsset = item.symbol.slice(0, -4).toUpperCase();
      out.push({
        symbol: item.symbol.toUpperCase(),
        baseAsset,
        price,
        openPrice,
        highPrice: Number(item.highPrice24h) || price,
        lowPrice: Number(item.lowPrice24h) || price,
        priceChangePercent: Number.isFinite(pctRaw) ? pctRaw : 0,
        volume: Number(item.volume24h) || 0,
        quoteVolume: Number(item.turnover24h) || 0,
        count: null,
        category: getCategory(baseAsset),
        source: this.id,
        updatedAt,
      });
    }

    return out;
  }

  async getKlines(symbol, interval = '1h', limit = 500) {
    const normSymbol = normalizeSymbol(symbol);
    const normInterval = normalizeInterval(interval);
    const bybitInterval = mapBybitInterval(normInterval);
    const clampedLimit = Math.min(Math.max(1, Number(limit) || 500), 1000);

    const url = `${this.baseUrl}/v5/market/kline?category=spot&symbol=${encodeURIComponent(
      normSymbol
    )}&interval=${encodeURIComponent(bybitInterval)}&limit=${clampedLimit}`;

    const { data } = await fetchJsonWithMetrics(url, {
      providerId: this.id,
      timeoutMs: this.timeoutMs,
      fetchFn: this.fetchFn,
      onLatency: this.onLatency,
    });
    this._assertEnvelope(data, url);

    const list = Array.isArray(data?.result?.list) ? data.result.list : [];
    const barSeconds = intervalToSeconds(normInterval);
    const nowSec = Date.now() / 1000;

    const candles = list
      .map((row) => {
        const timeSec = Math.floor(Number(row[0]) / 1000);
        return {
          time: timeSec,
          open: Number(row[1]),
          high: Number(row[2]),
          low: Number(row[3]),
          close: Number(row[4]),
          volume: Number(row[5]),
          isClosed: nowSec >= timeSec + barSeconds,
        };
      })
      .filter((c) => Number.isFinite(c.time) && Number.isFinite(c.close));

    candles.sort((a, b) => a.time - b.time);
    for (let i = 0; i < candles.length - 1; i++) {
      candles[i].isClosed = true;
    }

    return candles;
  }

  async getDepthSnapshot(symbol, limit = 50) {
    const normSymbol = normalizeSymbol(symbol);
    const clampedLimit = Math.min(Math.max(1, Number(limit) || 50), 200);
    const url = `${this.baseUrl}/v5/market/orderbook?category=spot&symbol=${encodeURIComponent(
      normSymbol
    )}&limit=${clampedLimit}`;

    const { data } = await fetchJsonWithMetrics(url, {
      providerId: this.id,
      timeoutMs: this.timeoutMs,
      fetchFn: this.fetchFn,
      onLatency: this.onLatency,
    });
    this._assertEnvelope(data, url);

    const result = data?.result || {};
    return {
      symbol: normSymbol,
      lastUpdateId: Number(result.u) || Number(result.seq) || Number(result.ts) || Date.now(),
      bids: Array.isArray(result.b) ? result.b : [],
      asks: Array.isArray(result.a) ? result.a : [],
      source: this.id,
      updatedAt: Number(result.ts) || Number(data?.time) || Date.now(),
    };
  }

  async getAggTrades(symbol, limit = 80) {
    const normSymbol = normalizeSymbol(symbol);
    // Bybit V5 spot recent-trade caps limit at 60
    const clampedLimit = Math.min(Math.max(1, Number(limit) || 60), 60);
    const url = `${this.baseUrl}/v5/market/recent-trade?category=spot&symbol=${encodeURIComponent(
      normSymbol
    )}&limit=${clampedLimit}`;

    const { data } = await fetchJsonWithMetrics(url, {
      providerId: this.id,
      timeoutMs: this.timeoutMs,
      fetchFn: this.fetchFn,
      onLatency: this.onLatency,
    });
    this._assertEnvelope(data, url);

    const list = Array.isArray(data?.result?.list) ? data.result.list : [];
    const now = Date.now();
    const out = [];

    for (const item of list) {
      if (!item) continue;
      const price = Number(item.price);
      const qty = Number(item.size);
      if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(qty) || qty <= 0) continue;

      const side = String(item.side || '').toUpperCase() === 'SELL' ? 'SELL' : 'BUY';
      const isBuyerMaker = side === 'SELL';
      const valueUsdt = Number((price * qty).toPrecision(12));
      const timestamp = Number(item.time) > 0 ? Number(item.time) : now;

      out.push({
        id: String(item.execId || `${timestamp}-${price}-${qty}`),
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

function createBybitProvider(options = {}) {
  return new BybitProvider(options);
}

const bybitProvider = new BybitProvider();

module.exports = {
  BYBIT_INTERVAL_MAP,
  BybitProvider,
  createBybitProvider,
  mapBybitInterval,
  bybitProvider,
  getExchangeInfo: (...args) => bybitProvider.getExchangeInfo(...args),
  getTickers: (...args) => bybitProvider.getTickers(...args),
  getKlines: (...args) => bybitProvider.getKlines(...args),
  getDepthSnapshot: (...args) => bybitProvider.getDepthSnapshot(...args),
  getAggTrades: (...args) => bybitProvider.getAggTrades(...args),
};
