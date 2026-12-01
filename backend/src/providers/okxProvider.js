const env = require('../config/env');
const { PROVIDERS } = require('../config/providers.config');
const {
  UpstreamHttpError,
  getCategory,
  cleanDecimalString,
  normalizeSymbol,
  extractBaseAsset,
  normalizeInterval,
  intervalToSeconds,
  fetchJsonWithMetrics,
} = require('./providerUtils');

const OKX_INTERVAL_MAP = {
  '1m': '1m',
  '3m': '3m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '1h': '1H',
  '2h': '2H',
  '4h': '4H',
  '6h': '6H',
  '12h': '12H',
  '1d': '1D',
  '1w': '1W',
  '1M': '1M',
};

function mapOkxInterval(interval) {
  const norm = normalizeInterval(interval);
  const mapped = OKX_INTERVAL_MAP[norm];
  if (!mapped) {
    throw new Error(`Unsupported OKX interval: ${interval}`);
  }
  return mapped;
}

function toOkxInstId(symbol) {
  const raw = String(symbol || '').trim().toUpperCase();
  if (raw.includes('-')) return raw;
  const norm = normalizeSymbol(raw);
  const base = extractBaseAsset(norm);
  const quote = norm.slice(base.length) || 'USDT';
  return `${base}-${quote}`;
}

function fromOkxInstId(instId) {
  return String(instId || '').trim().toUpperCase().replace(/-/g, '');
}

class OkxProvider {
  constructor(options = {}) {
    const cfg = PROVIDERS.okx;
    this.id = 'okx';
    this.name = options.name || cfg.name;
    this.baseUrl = (options.baseUrl || cfg.restBaseUrl).replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs || env.HTTP_TIMEOUT_MS;
    this.fetchFn = options.fetchFn || globalThis.fetch;
    this.onLatency = options.onLatency || null;
  }

  _assertEnvelope(data, url) {
    if (data && data.code !== undefined && String(data.code) !== '0') {
      const isRateLimit = String(data.code) === '50011';
      throw new UpstreamHttpError(
        `OKX error ${data.code}: ${data.msg || 'Unknown error'}`,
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
    const url = `${this.baseUrl}/api/v5/public/instruments?instType=SPOT`;
    const { data } = await fetchJsonWithMetrics(url, {
      providerId: this.id,
      timeoutMs: this.timeoutMs,
      fetchFn: this.fetchFn,
      onLatency: this.onLatency,
    });
    this._assertEnvelope(data, url);

    const list = Array.isArray(data?.data) ? data.data : [];
    const out = [];

    for (const item of list) {
      if (!item || item.quoteCcy !== 'USDT') continue;
      if (item.state && String(item.state).toLowerCase() !== 'live') continue;

      const baseAsset = String(item.baseCcy || '').toUpperCase();
      out.push({
        symbol: fromOkxInstId(item.instId),
        baseAsset,
        quoteAsset: 'USDT',
        tickSize: cleanDecimalString(item.tickSz, '0.00000001'),
        stepSize: cleanDecimalString(item.lotSz, '0.000001'),
        minQty: cleanDecimalString(item.minSz, '0.000001'),
        minNotional: '5',
        category: getCategory(baseAsset),
      });
    }

    return out;
  }

  async getTickers() {
    const url = `${this.baseUrl}/api/v5/market/tickers?instType=SPOT`;
    const { data } = await fetchJsonWithMetrics(url, {
      providerId: this.id,
      timeoutMs: this.timeoutMs,
      fetchFn: this.fetchFn,
      onLatency: this.onLatency,
    });
    this._assertEnvelope(data, url);

    const list = Array.isArray(data?.data) ? data.data : [];
    const now = Date.now();
    const out = [];

    for (const item of list) {
      if (!item || typeof item.instId !== 'string' || !item.instId.endsWith('-USDT')) continue;
      const price = Number(item.last);
      if (!Number.isFinite(price) || price <= 0) continue;

      const openPrice = Number(item.open24h) || 0;
      const priceChangePercent = openPrice > 0 ? ((price - openPrice) / openPrice) * 100 : 0;
      const baseAsset = item.instId.slice(0, -5).toUpperCase();

      out.push({
        symbol: fromOkxInstId(item.instId),
        baseAsset,
        price,
        openPrice,
        highPrice: Number(item.high24h) || price,
        lowPrice: Number(item.low24h) || price,
        priceChangePercent,
        volume: Number(item.vol24h) || 0,
        quoteVolume: Number(item.volCcy24h) || 0,
        count: null,
        category: getCategory(baseAsset),
        source: this.id,
        updatedAt: Number(item.ts) > 0 ? Number(item.ts) : now,
      });
    }

    return out;
  }

  async getKlines(symbol, interval = '1h', limit = 500) {
    const instId = toOkxInstId(symbol);
    const normInterval = normalizeInterval(interval);
    const bar = mapOkxInterval(normInterval);
    const targetLimit = Math.min(Math.max(1, Number(limit) || 500), 1000);
    const firstPageLimit = Math.min(targetLimit, 300);

    const firstUrl = `${this.baseUrl}/api/v5/market/candles?instId=${encodeURIComponent(
      instId
    )}&bar=${encodeURIComponent(bar)}&limit=${firstPageLimit}`;

    const { data: firstData } = await fetchJsonWithMetrics(firstUrl, {
      providerId: this.id,
      timeoutMs: this.timeoutMs,
      fetchFn: this.fetchFn,
      onLatency: this.onLatency,
    });
    this._assertEnvelope(firstData, firstUrl);

    let rawRows = Array.isArray(firstData?.data) ? [...firstData.data] : [];

    // OKX caps single kline request at 300 bars; paginate older bars via `after` when > 300 requested
    while (rawRows.length < targetLimit && rawRows.length > 0 && rawRows.length % 300 === 0) {
      const oldestTs = rawRows[rawRows.length - 1][0];
      const nextLimit = Math.min(300, targetLimit - rawRows.length);
      const nextUrl = `${this.baseUrl}/api/v5/market/candles?instId=${encodeURIComponent(
        instId
      )}&bar=${encodeURIComponent(bar)}&after=${encodeURIComponent(oldestTs)}&limit=${nextLimit}`;

      try {
        const { data: nextData } = await fetchJsonWithMetrics(nextUrl, {
          providerId: this.id,
          timeoutMs: this.timeoutMs,
          fetchFn: this.fetchFn,
          onLatency: this.onLatency,
        });
        this._assertEnvelope(nextData, nextUrl);
        const pageRows = Array.isArray(nextData?.data) ? nextData.data : [];
        if (pageRows.length === 0) break;
        rawRows.push(...pageRows);
        if (pageRows.length < nextLimit) break;
      } catch (_err) {
        break;
      }
    }

    const barSeconds = intervalToSeconds(normInterval);
    const nowSec = Date.now() / 1000;
    const dedupMap = new Map();

    for (const row of rawRows) {
      const timeSec = Math.floor(Number(row[0]) / 1000);
      const close = Number(row[4]);
      if (!Number.isFinite(timeSec) || !Number.isFinite(close)) continue;
      const isClosed =
        row[8] !== undefined && row[8] !== null
          ? String(row[8]) === '1'
          : nowSec >= timeSec + barSeconds;

      dedupMap.set(timeSec, {
        time: timeSec,
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close,
        volume: Number(row[5]),
        isClosed,
      });
    }

    const candles = Array.from(dedupMap.values()).sort((a, b) => a.time - b.time);
    for (let i = 0; i < candles.length - 1; i++) {
      candles[i].isClosed = true;
    }

    return candles.slice(-targetLimit);
  }

  async getDepthSnapshot(symbol, limit = 50) {
    const normSymbol = normalizeSymbol(symbol);
    const instId = toOkxInstId(normSymbol);
    const clampedLimit = Math.min(Math.max(1, Number(limit) || 50), 400);
    const url = `${this.baseUrl}/api/v5/market/books?instId=${encodeURIComponent(
      instId
    )}&sz=${clampedLimit}`;

    const { data } = await fetchJsonWithMetrics(url, {
      providerId: this.id,
      timeoutMs: this.timeoutMs,
      fetchFn: this.fetchFn,
      onLatency: this.onLatency,
    });
    this._assertEnvelope(data, url);

    const book = Array.isArray(data?.data) && data.data[0] ? data.data[0] : {};
    const bids = Array.isArray(book.bids) ? book.bids.map((r) => [r[0], r[1]]) : [];
    const asks = Array.isArray(book.asks) ? book.asks.map((r) => [r[0], r[1]]) : [];

    return {
      symbol: normSymbol,
      lastUpdateId: Number(book.seqId) || Number(book.ts) || Date.now(),
      bids,
      asks,
      source: this.id,
      updatedAt: Number(book.ts) || Date.now(),
    };
  }

  async getAggTrades(symbol, limit = 80) {
    const normSymbol = normalizeSymbol(symbol);
    const instId = toOkxInstId(normSymbol);
    const clampedLimit = Math.min(Math.max(1, Number(limit) || 80), 500);
    const url = `${this.baseUrl}/api/v5/market/trades?instId=${encodeURIComponent(
      instId
    )}&limit=${clampedLimit}`;

    const { data } = await fetchJsonWithMetrics(url, {
      providerId: this.id,
      timeoutMs: this.timeoutMs,
      fetchFn: this.fetchFn,
      onLatency: this.onLatency,
    });
    this._assertEnvelope(data, url);

    const list = Array.isArray(data?.data) ? data.data : [];
    const now = Date.now();
    const out = [];

    for (const item of list) {
      if (!item) continue;
      const price = Number(item.px);
      const qty = Number(item.sz);
      if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(qty) || qty <= 0) continue;

      const side = String(item.side || '').toUpperCase() === 'SELL' ? 'SELL' : 'BUY';
      const isBuyerMaker = side === 'SELL';
      const valueUsdt = Number((price * qty).toPrecision(12));
      const timestamp = Number(item.ts) > 0 ? Number(item.ts) : now;

      out.push({
        id: String(item.tradeId || `${timestamp}-${price}-${qty}`),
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

function createOkxProvider(options = {}) {
  return new OkxProvider(options);
}

const okxProvider = new OkxProvider();

module.exports = {
  OKX_INTERVAL_MAP,
  OkxProvider,
  createOkxProvider,
  mapOkxInterval,
  toOkxInstId,
  fromOkxInstId,
  okxProvider,
  getExchangeInfo: (...args) => okxProvider.getExchangeInfo(...args),
  getTickers: (...args) => okxProvider.getTickers(...args),
  getKlines: (...args) => okxProvider.getKlines(...args),
  getDepthSnapshot: (...args) => okxProvider.getDepthSnapshot(...args),
  getAggTrades: (...args) => okxProvider.getAggTrades(...args),
};
