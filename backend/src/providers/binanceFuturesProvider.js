const env = require('../config/env');
const { PROVIDERS } = require('../config/providers.config');
const {
  UpstreamHttpError,
  normalizeSymbol,
  fetchJsonWithMetrics,
} = require('./providerUtils');

const DEFAULT_CACHE_TTL_MS = 15000; // 15s TTL cache

function cleanNum(value) {
  if (!Number.isFinite(value)) return null;
  return Number(value.toPrecision(12));
}

function classifyFuturesErrorReason(err) {
  const status = Number(err?.status) || 0;
  if (status === 400) return 'no_futures_contract';
  if (status === 451 || status === 403) return 'upstream_restricted';
  return 'upstream_unavailable';
}

function isRegionallyBlockedOrTimeout(err) {
  const status = Number(err?.status) || 0;
  return status === 451 || status === 403 || status === 0 || status === 418;
}

function buildUnavailableResult(symbol, reason, source = 'binance-fapi', updatedAt = Date.now()) {
  return {
    symbol,
    available: false,
    reason,
    source,
    updatedAt,
    markPrice: null,
    indexPrice: null,
    fundingRate: null,
    fundingRatePct: null,
    nextFundingTime: null,
    funding: { available: false, reason },
    openInterest: { available: false, reason },
    longShortRatio: { available: false, reason },
    takerVolume: { available: false, reason },
  };
}

class BinanceFuturesProvider {
  constructor(options = {}) {
    const fapiCfg = PROVIDERS['binance-fapi'] || {
      id: 'binance-fapi',
      name: 'Binance Futures',
      restBaseUrl: 'https://fapi.binance.com',
    };
    const bybitCfg = PROVIDERS.bybit || {
      id: 'bybit',
      restBaseUrl: 'https://api.bybit.com',
    };

    this.id = 'binance-fapi';
    this.name = options.name || fapiCfg.name;
    this.baseUrl = (options.baseUrl || fapiCfg.restBaseUrl).replace(/\/+$/, '');
    this.bybitBaseUrl = (options.bybitBaseUrl || bybitCfg.restBaseUrl).replace(/\/+$/, '');
    this.timeoutMs = Number(options.timeoutMs) || env.HTTP_TIMEOUT_MS;
    this.ttlMs = Number(options.ttlMs) ?? DEFAULT_CACHE_TTL_MS;
    this.fetchFn = options.fetchFn || globalThis.fetch;
    this.onLatency = options.onLatency || null;
    this.maxCacheEntries = Number(options.maxCacheEntries) || 200;

    this.cache = new Map(); // symbol -> { data, expiresAt }
    this.inflight = new Map(); // symbol -> Promise
  }

  _setCache(symbol, payload) {
    if (this.ttlMs <= 0) return;
    if (this.cache.size >= this.maxCacheEntries && !this.cache.has(symbol)) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(symbol, {
      data: payload,
      expiresAt: Date.now() + this.ttlMs,
    });
  }

  async _fetchFapiJson(pathWithQuery) {
    const url = `${this.baseUrl}${pathWithQuery}`;
    const { data } = await fetchJsonWithMetrics(url, {
      providerId: this.id,
      timeoutMs: this.timeoutMs,
      fetchFn: this.fetchFn,
      onLatency: this.onLatency,
    });
    return data;
  }

  async _fetchPremiumIndex(symbol) {
    const data = await this._fetchFapiJson(
      `/fapi/v1/premiumIndex?symbol=${encodeURIComponent(symbol)}`
    );
    const markPrice = Number(data?.markPrice);
    const indexPrice = Number(data?.indexPrice);
    const fundingRate = Number(data?.lastFundingRate);
    const nextFundingTime = Number(data?.nextFundingTime) || null;

    if (!Number.isFinite(markPrice) || markPrice <= 0) {
      throw new UpstreamHttpError('Invalid markPrice from fapi premiumIndex', {
        status: 400,
        provider: this.id,
      });
    }

    const safeRate = Number.isFinite(fundingRate) ? cleanNum(fundingRate) : 0;
    return {
      available: true,
      markPrice: cleanNum(markPrice),
      indexPrice: Number.isFinite(indexPrice) && indexPrice > 0 ? cleanNum(indexPrice) : null,
      fundingRate: safeRate,
      fundingRatePct: cleanNum(safeRate * 100),
      nextFundingTime,
    };
  }

  async _fetchOpenInterest(symbol) {
    const data = await this._fetchFapiJson(
      `/fapi/v1/openInterest?symbol=${encodeURIComponent(symbol)}`
    );
    const coins = Number(data?.openInterest);
    if (!Number.isFinite(coins) || coins < 0) {
      throw new UpstreamHttpError('Invalid openInterest payload', {
        status: 502,
        provider: this.id,
      });
    }
    return {
      coins: cleanNum(coins),
      timestamp: Number(data?.time) || null,
    };
  }

  async _fetchGlobalLongShortRatio(symbol, period = '5m') {
    const data = await this._fetchFapiJson(
      `/futures/data/globalLongShortAccountRatio?symbol=${encodeURIComponent(
        symbol
      )}&period=${encodeURIComponent(period)}&limit=1`
    );
    const row = Array.isArray(data) && data.length > 0 ? data[0] : null;
    if (!row) {
      throw new UpstreamHttpError('Empty globalLongShortAccountRatio payload', {
        status: 502,
        provider: this.id,
      });
    }

    const ratio = Number(row.longShortRatio);
    if (!Number.isFinite(ratio) || ratio <= 0) {
      throw new UpstreamHttpError('Invalid longShortRatio value', {
        status: 502,
        provider: this.id,
      });
    }

    const rawLong = Number(row.longAccount);
    const rawShort = Number(row.shortAccount);
    let longAccountPct;
    let shortAccountPct;

    if (Number.isFinite(rawLong) && Number.isFinite(rawShort) && rawLong >= 0 && rawShort >= 0) {
      const scale = rawLong + rawShort <= 1.05 ? 100 : 1;
      longAccountPct = cleanNum(rawLong * scale);
      shortAccountPct = cleanNum(rawShort * scale);
    } else {
      longAccountPct = cleanNum((ratio / (1 + ratio)) * 100);
      shortAccountPct = cleanNum(100 - longAccountPct);
    }

    return {
      available: true,
      period,
      ratio: cleanNum(ratio),
      longAccountPct,
      shortAccountPct,
      timestamp: Number(row.timestamp) || null,
    };
  }

  async _fetchTakerLongShortRatio(symbol, period = '5m') {
    const data = await this._fetchFapiJson(
      `/futures/data/takerlongshortRatio?symbol=${encodeURIComponent(
        symbol
      )}&period=${encodeURIComponent(period)}&limit=1`
    );
    const row = Array.isArray(data) && data.length > 0 ? data[0] : null;
    if (!row) {
      throw new UpstreamHttpError('Empty takerlongshortRatio payload', {
        status: 502,
        provider: this.id,
      });
    }

    const buySellRatio = Number(row.buySellRatio);
    const buyVol = Number(row.buyVol);
    const sellVol = Number(row.sellVol);
    if (!Number.isFinite(buySellRatio) || !Number.isFinite(buyVol) || !Number.isFinite(sellVol)) {
      throw new UpstreamHttpError('Invalid takerlongshortRatio values', {
        status: 502,
        provider: this.id,
      });
    }

    const totalVol = buyVol + sellVol;
    const buyPct = totalVol > 0 ? cleanNum((buyVol / totalVol) * 100) : null;
    const sellPct = totalVol > 0 ? cleanNum((sellVol / totalVol) * 100) : null;

    return {
      available: true,
      period,
      buySellRatio: cleanNum(buySellRatio),
      buyVol: cleanNum(buyVol),
      sellVol: cleanNum(sellVol),
      buyPct,
      sellPct,
      timestamp: Number(row.timestamp) || null,
    };
  }

  async _fetchBybitLinearFallback(symbol, fapiBlockReason = 'upstream_restricted') {
    const url = `${this.bybitBaseUrl}/v5/market/tickers?category=linear&symbol=${encodeURIComponent(
      symbol
    )}`;
    const { data } = await fetchJsonWithMetrics(url, {
      providerId: 'bybit-linear',
      timeoutMs: this.timeoutMs,
      fetchFn: this.fetchFn,
      onLatency: this.onLatency,
    });

    const retCode = data?.retCode !== undefined ? Number(data.retCode) : 0;
    if (retCode !== 0) {
      // Bybit retCode 10001 = invalid symbol / parameter error
      if (retCode === 10001) {
        return buildUnavailableResult(symbol, 'no_futures_contract', 'bybit-linear');
      }
      throw new UpstreamHttpError(`Bybit linear error ${retCode}: ${data?.retMsg || 'Unknown'}`, {
        status: retCode === 10006 ? 429 : 502,
        provider: 'bybit-linear',
      });
    }

    const list = Array.isArray(data?.result?.list) ? data.result.list : [];
    const item = list.find((entry) => String(entry?.symbol).toUpperCase() === symbol) || list[0];
    if (!item) {
      return buildUnavailableResult(symbol, 'no_futures_contract', 'bybit-linear');
    }

    const markPrice = Number(item.markPrice || item.lastPrice);
    if (!Number.isFinite(markPrice) || markPrice <= 0) {
      return buildUnavailableResult(symbol, 'no_futures_contract', 'bybit-linear');
    }

    const indexPriceRaw = Number(item.indexPrice);
    const indexPrice =
      Number.isFinite(indexPriceRaw) && indexPriceRaw > 0 ? cleanNum(indexPriceRaw) : null;
    const fundingRateRaw = Number(item.fundingRate);
    const fundingRate = Number.isFinite(fundingRateRaw) ? cleanNum(fundingRateRaw) : 0;
    const fundingRatePct = cleanNum(fundingRate * 100);
    const nextFundingTime = Number(item.nextFundingTime) || null;

    const funding = {
      available: true,
      markPrice: cleanNum(markPrice),
      indexPrice,
      fundingRate,
      fundingRatePct,
      nextFundingTime,
    };

    const oiCoinsRaw = Number(item.openInterest);
    const oiValRaw = Number(item.openInterestValue);
    let openInterest;
    if (Number.isFinite(oiCoinsRaw) && oiCoinsRaw >= 0) {
      const coins = cleanNum(oiCoinsRaw);
      const valueUsdt =
        Number.isFinite(oiValRaw) && oiValRaw > 0
          ? cleanNum(oiValRaw)
          : cleanNum(coins * funding.markPrice);
      openInterest = {
        available: true,
        openInterest: coins,
        coins,
        valueUsdt,
      };
    } else {
      openInterest = { available: false, reason: 'upstream_unavailable' };
    }

    const updatedAt = Number(data?.time) > 0 ? Number(data.time) : Date.now();
    return {
      symbol,
      available: true,
      reason: null,
      source: 'bybit-linear',
      updatedAt,
      markPrice: funding.markPrice,
      indexPrice: funding.indexPrice,
      fundingRate: funding.fundingRate,
      fundingRatePct: funding.fundingRatePct,
      nextFundingTime: funding.nextFundingTime,
      funding,
      openInterest,
      longShortRatio: { available: false, reason: fapiBlockReason },
      takerVolume: { available: false, reason: fapiBlockReason },
    };
  }

  async _computeFuturesIntel(symbol) {
    const now = Date.now();
    const [premiumSettled, oiSettled, lsSettled, takerSettled] = await Promise.allSettled([
      this._fetchPremiumIndex(symbol),
      this._fetchOpenInterest(symbol),
      this._fetchGlobalLongShortRatio(symbol, '5m'),
      this._fetchTakerLongShortRatio(symbol, '5m'),
    ]);

    // 1. Spot-only token check: HTTP 400 on /fapi/v1/premiumIndex -> no futures contract
    if (premiumSettled.status === 'rejected') {
      const premErr = premiumSettled.reason;
      const premReason = classifyFuturesErrorReason(premErr);

      if (premReason === 'no_futures_contract') {
        return buildUnavailableResult(symbol, 'no_futures_contract', this.id, now);
      }

      // 2. Regional block (451/403) or network timeout on fapi -> try Bybit V5 linear fallback
      if (isRegionallyBlockedOrTimeout(premErr)) {
        try {
          const fallback = await this._fetchBybitLinearFallback(symbol, premReason);
          // Preserve any fapi sub-metrics that happened to succeed alongside fallback
          if (fallback.available) {
            if (lsSettled.status === 'fulfilled') {
              fallback.longShortRatio = lsSettled.value;
            }
            if (takerSettled.status === 'fulfilled') {
              fallback.takerVolume = takerSettled.value;
            }
          }
          return fallback;
        } catch (bybitErr) {
          const bybitReason = classifyFuturesErrorReason(bybitErr);
          const finalReason =
            premReason === 'upstream_restricted' || bybitReason === 'upstream_restricted'
              ? 'upstream_restricted'
              : 'upstream_unavailable';
          return buildUnavailableResult(symbol, finalReason, this.id, now);
        }
      }
    }

    // 3. Assemble sub-metrics independently so partial failures degrade gracefully
    const funding =
      premiumSettled.status === 'fulfilled'
        ? premiumSettled.value
        : { available: false, reason: classifyFuturesErrorReason(premiumSettled.reason) };

    let openInterest;
    if (oiSettled.status === 'fulfilled') {
      const coins = oiSettled.value.coins;
      const valueUsdt =
        funding.available && Number.isFinite(funding.markPrice) && funding.markPrice > 0
          ? cleanNum(coins * funding.markPrice)
          : null;
      openInterest = {
        available: true,
        openInterest: coins,
        coins,
        valueUsdt,
        timestamp: oiSettled.value.timestamp,
      };
    } else {
      openInterest = {
        available: false,
        reason: classifyFuturesErrorReason(oiSettled.reason),
      };
    }

    const longShortRatio =
      lsSettled.status === 'fulfilled'
        ? lsSettled.value
        : { available: false, reason: classifyFuturesErrorReason(lsSettled.reason) };

    const takerVolume =
      takerSettled.status === 'fulfilled'
        ? takerSettled.value
        : { available: false, reason: classifyFuturesErrorReason(takerSettled.reason) };

    const anyAvailable =
      funding.available ||
      openInterest.available ||
      longShortRatio.available ||
      takerVolume.available;

    if (!anyAvailable) {
      const primaryReason = funding.reason || openInterest.reason || 'upstream_unavailable';
      return buildUnavailableResult(symbol, primaryReason, this.id, now);
    }

    return {
      symbol,
      available: true,
      reason: null,
      source: this.id,
      updatedAt: Date.now(),
      markPrice: funding.available ? funding.markPrice : null,
      indexPrice: funding.available ? funding.indexPrice : null,
      fundingRate: funding.available ? funding.fundingRate : null,
      fundingRatePct: funding.available ? funding.fundingRatePct : null,
      nextFundingTime: funding.available ? funding.nextFundingTime : null,
      funding,
      openInterest,
      longShortRatio,
      takerVolume,
    };
  }

  async getFuturesIntel(symbol, options = {}) {
    const normSymbol = normalizeSymbol(symbol);
    if (!normSymbol) {
      throw Object.assign(new Error('Symbol is required'), { status: 400 });
    }

    const now = Date.now();
    if (!options.forceRefresh && this.ttlMs > 0) {
      const cached = this.cache.get(normSymbol);
      if (cached && cached.expiresAt > now) {
        return { ...cached.data, fromCache: true };
      }
    }

    if (this.inflight.has(normSymbol)) {
      return this.inflight.get(normSymbol);
    }

    const promise = (async () => {
      try {
        const result = await this._computeFuturesIntel(normSymbol);
        this._setCache(normSymbol, result);
        return result;
      } finally {
        this.inflight.delete(normSymbol);
      }
    })();

    this.inflight.set(normSymbol, promise);
    return promise;
  }
}

function createBinanceFuturesProvider(options = {}) {
  return new BinanceFuturesProvider(options);
}

const binanceFuturesProvider = new BinanceFuturesProvider();

module.exports = {
  BinanceFuturesProvider,
  createBinanceFuturesProvider,
  classifyFuturesErrorReason,
  binanceFuturesProvider,
  getFuturesIntel: (...args) => binanceFuturesProvider.getFuturesIntel(...args),
};
