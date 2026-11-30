/**
 * Direct Key-less Public Exchange Providers
 * - binanceSpotAdapter (api.binance.com with automatic failover to data-api.binance.vision mirror + Combined WS)
 * - bybitAdapter (Bybit V5 Spot Public API)
 * - okxAdapter (OKX V5 Spot Public API)
 *
 * All normalize exchangeInfo, tickers, and klines (limit=500, ascending unix seconds) into identical shapes.
 */
import coinCategories from '../../data/coinCategories.json';
import {
  PROVIDER_CONFIG,
  BYBIT_INTERVAL_MAP,
  OKX_INTERVAL_MAP,
  fetchJsonWithMetrics,
} from './providerConfig';
import {
  normalizeTickerItem,
  normalizeCandleItem,
  sortAndDedupeCandles,
} from './backendProvider';

function parseBinanceExchangeInfo(data) {
  const symbolsRaw = Array.isArray(data?.symbols) ? data.symbols : [];
  return symbolsRaw
    .filter((s) => s.status === 'TRADING' && s.quoteAsset === 'USDT')
    .map((s) => {
      const filters = Array.isArray(s.filters) ? s.filters : [];
      const priceFilter = filters.find((f) => f.filterType === 'PRICE_FILTER');
      const lotFilter = filters.find((f) => f.filterType === 'LOT_SIZE');
      const notionalFilter = filters.find(
        (f) => f.filterType === 'NOTIONAL' || f.filterType === 'MIN_NOTIONAL'
      );
      const baseAsset = String(s.baseAsset).toUpperCase();
      return {
        symbol: String(s.symbol).toUpperCase(),
        baseAsset,
        quoteAsset: 'USDT',
        status: 'TRADING',
        tickSize: priceFilter?.tickSize || '0.00000001',
        stepSize: lotFilter?.stepSize || '0.000001',
        minQty: lotFilter?.minQty || '0.000001',
        minNotional: notionalFilter?.minNotional || '5',
        category: coinCategories[baseAsset] || 'Spot',
      };
    })
    .sort((a, b) => a.baseAsset.localeCompare(b.baseAsset));
}

async function fetchBinanceWithVisionFailover(path, preferVision = false) {
  const endpoints = preferVision
    ? [
        { base: PROVIDER_CONFIG.binanceVision.restBase, id: 'BINANCE_VISION', label: 'BINANCE VISION' },
        { base: PROVIDER_CONFIG.binance.restBase, id: 'BINANCE', label: 'BINANCE' },
      ]
    : [
        { base: PROVIDER_CONFIG.binance.restBase, id: 'BINANCE', label: 'BINANCE' },
        { base: PROVIDER_CONFIG.binanceVision.restBase, id: 'BINANCE_VISION', label: 'BINANCE VISION' },
      ];

  let lastErr = null;
  for (const ep of endpoints) {
    try {
      const { data, rttMs } = await fetchJsonWithMetrics(`${ep.base}${path}`, {
        providerId: ep.id,
      });
      return { data, rttMs, providerId: ep.id, providerLabel: ep.label };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('All Binance endpoints failed');
}

export const binanceSpotAdapter = {
  id: 'BINANCE',
  label: 'BINANCE WS',

  async ping(preferVision = false) {
    const { rttMs, providerLabel } = await fetchBinanceWithVisionFailover(
      '/api/v3/ping',
      preferVision
    );
    return { rttMs, providerLabel };
  },

  async fetchExchangeInfo(preferVision = false) {
    const { data, rttMs, providerId, providerLabel } = await fetchBinanceWithVisionFailover(
      '/api/v3/exchangeInfo',
      preferVision
    );
    const symbols = parseBinanceExchangeInfo(data);
    if (symbols.length === 0) throw new Error('Binance exchangeInfo returned 0 USDT symbols');
    return { symbols, rttMs, providerId, providerLabel };
  },

  async fetchTickers(preferVision = false) {
    const { data, rttMs, providerId, providerLabel } = await fetchBinanceWithVisionFailover(
      '/api/v3/ticker/24hr',
      preferVision
    );
    const arr = Array.isArray(data) ? data : [];
    const tickers = arr
      .map((item) => normalizeTickerItem(item, providerLabel))
      .filter(Boolean);
    if (tickers.length === 0) throw new Error('Binance 24hr tickers returned 0 USDT pairs');
    return { tickers, rttMs, providerId, providerLabel };
  },

  async fetchKlines(symbol, interval = '1h', limit = 500, preferVision = false) {
    const cleanSym = encodeURIComponent(String(symbol).toUpperCase());
    const cleanInt = encodeURIComponent(interval);
    const { data, rttMs, providerId, providerLabel } = await fetchBinanceWithVisionFailover(
      `/api/v3/klines?symbol=${cleanSym}&interval=${cleanInt}&limit=${limit}`,
      preferVision
    );
    const arr = Array.isArray(data) ? data : [];
    const mapped = arr
      .map((item, idx) => normalizeCandleItem(item, idx === arr.length - 1))
      .filter(Boolean);
    const candles = sortAndDedupeCandles(mapped, limit);
    if (candles.length === 0) throw new Error(`Binance klines empty for ${symbol}`);
    return { candles, rttMs, providerId, providerLabel };
  },

  /**
   * Connects to Binance Combined Stream (!miniTicker@arr + dynamic kline subscriptions)
   * Automatically fails over from wss://stream.binance.com:9443/stream to wss://data-stream.binance.vision/stream
   */
  connectStream({
    preferVision = false,
    onTickers,
    onKline,
    onLatency,
    onOpen,
    onClose,
    onError,
  }) {
    const wsEndpoints = preferVision
      ? [
          { url: `${PROVIDER_CONFIG.binanceVision.wsBase}?streams=!miniTicker@arr`, label: 'BINANCE VISION', isVision: true },
          { url: `${PROVIDER_CONFIG.binance.wsBase}?streams=!miniTicker@arr`, label: 'BINANCE WS', isVision: false },
        ]
      : [
          { url: `${PROVIDER_CONFIG.binance.wsBase}?streams=!miniTicker@arr`, label: 'BINANCE WS', isVision: false },
          { url: `${PROVIDER_CONFIG.binanceVision.wsBase}?streams=!miniTicker@arr`, label: 'BINANCE VISION', isVision: true },
        ];

    let currentAttempt = 0;
    let ws = null;
    let closedByClient = false;
    let openedAny = false;
    let reqIdCounter = 1;
    const pendingReqTimes = new Map();
    const activeStreams = new Set();

    const sendPayload = (obj) => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify(obj));
        } catch (e) {
          // ignore
        }
      }
    };

    const openSocket = (idx) => {
      if (closedByClient) return;
      const target = wsEndpoints[idx];
      try {
        ws = new WebSocket(target.url);
      } catch (err) {
        if (idx + 1 < wsEndpoints.length) {
          openSocket(idx + 1);
        } else if (onError) {
          onError(err);
        }
        return;
      }

      const connectStart = typeof performance !== 'undefined' ? performance.now() : Date.now();

      ws.onopen = () => {
        openedAny = true;
        const handshakeMs = Math.max(
          1,
          Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - connectStart)
        );
        if (onLatency) onLatency(handshakeMs);

        if (activeStreams.size > 0) {
          const id = reqIdCounter++;
          pendingReqTimes.set(id, typeof performance !== 'undefined' ? performance.now() : Date.now());
          sendPayload({
            method: 'SUBSCRIBE',
            params: Array.from(activeStreams),
            id,
          });
        }

        if (onOpen) onOpen({ providerLabel: target.label, isVision: target.isVision });
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);

          // Subscription ACK -> exact WebSocket round-trip latency
          if (msg && msg.id && pendingReqTimes.has(msg.id)) {
            const sentAt = pendingReqTimes.get(msg.id);
            pendingReqTimes.delete(msg.id);
            const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
            if (onLatency) onLatency(Math.max(1, Math.round(now - sentAt)));
            return;
          }

          const streamName = msg?.stream || '';
          const payload = msg?.data ?? msg;

          if (streamName === '!miniTicker@arr' || Array.isArray(payload)) {
            const arr = Array.isArray(payload) ? payload : [];
            const updates = [];
            let sampleEventTime = 0;

            for (let i = 0; i < arr.length; i++) {
              const raw = arr[i];
              if (!raw || !raw.s || !raw.s.endsWith('USDT')) continue;
              const normalized = normalizeTickerItem(raw, target.label);
              if (normalized) {
                updates.push(normalized);
                if (!sampleEventTime && raw.E) sampleEventTime = Number(raw.E);
              }
            }

            // Use exchange event delta only if local clock is well-synced (0 < diff < 3500ms)
            if (sampleEventTime > 0 && onLatency) {
              const diff = Date.now() - sampleEventTime;
              if (diff > 0 && diff < 3500) {
                onLatency(Math.round(diff));
              }
            }

            if (updates.length > 0 && onTickers) {
              onTickers(updates, false);
            }
            return;
          }

          if (payload && payload.e === 'kline' && payload.k) {
            const k = payload.k;
            const sym = String(k.s || payload.s || '').toUpperCase();
            const interval = String(k.i || '');
            const candle = normalizeCandleItem(
              {
                time: Math.floor(Number(k.t) / 1000),
                open: k.o,
                high: k.h,
                low: k.l,
                close: k.c,
                volume: k.v,
                quoteVolume: k.q,
                isClosed: Boolean(k.x),
              },
              !k.x
            );
            if (sym && interval && candle && onKline) {
              onKline(sym, interval, candle);
            }
          }
        } catch (err) {
          // ignore malformed message
        }
      };

      ws.onerror = (err) => {
        if (closedByClient) return;
        if (!openedAny && idx + 1 < wsEndpoints.length) {
          try {
            ws.close();
          } catch (e) {
            // ignore
          }
          currentAttempt = idx + 1;
          openSocket(currentAttempt);
          return;
        }
        if (onError) onError(err);
      };

      ws.onclose = () => {
        if (closedByClient) return;
        if (!openedAny && idx + 1 < wsEndpoints.length) {
          currentAttempt = idx + 1;
          openSocket(currentAttempt);
          return;
        }
        if (onClose) onClose();
      };
    };

    openSocket(0);

    return {
      subscribeKline(symbol, interval) {
        const stream = `${String(symbol).toLowerCase()}@kline_${interval}`;
        if (activeStreams.has(stream)) return;
        activeStreams.add(stream);
        const id = reqIdCounter++;
        pendingReqTimes.set(id, typeof performance !== 'undefined' ? performance.now() : Date.now());
        sendPayload({ method: 'SUBSCRIBE', params: [stream], id });
      },
      unsubscribeKline(symbol, interval) {
        const stream = `${String(symbol).toLowerCase()}@kline_${interval}`;
        if (!activeStreams.has(stream)) return;
        activeStreams.delete(stream);
        const id = reqIdCounter++;
        sendPayload({ method: 'UNSUBSCRIBE', params: [stream], id });
      },
      close() {
        closedByClient = true;
        pendingReqTimes.clear();
        if (ws) {
          try {
            ws.close();
          } catch (e) {
            // ignore
          }
        }
      },
    };
  },
};

export const bybitAdapter = {
  id: 'BYBIT',
  label: 'BYBIT',

  async fetchExchangeInfo() {
    const url = `${PROVIDER_CONFIG.bybit.restBase}/v5/market/instruments-info?category=spot&limit=1000`;
    const { data, rttMs } = await fetchJsonWithMetrics(url, { providerId: 'BYBIT' });
    const list = Array.isArray(data?.result?.list) ? data.result.list : [];
    const symbols = list
      .filter((item) => item.quoteCoin === 'USDT' && item.status === 'Trading')
      .map((item) => {
        const baseAsset = String(item.baseCoin).toUpperCase();
        return {
          symbol: String(item.symbol).toUpperCase(),
          baseAsset,
          quoteAsset: 'USDT',
          status: 'TRADING',
          tickSize: item.priceFilter?.tickSize || '0.0001',
          stepSize: item.lotSizeFilter?.basePrecision || '0.0001',
          minQty: item.lotSizeFilter?.minOrderQty || '0.0001',
          minNotional: item.lotSizeFilter?.minOrderAmt || '5',
          category: coinCategories[baseAsset] || 'Spot',
        };
      })
      .sort((a, b) => a.baseAsset.localeCompare(b.baseAsset));
    if (symbols.length === 0) throw new Error('Bybit instruments-info returned 0 USDT pairs');
    return { symbols, rttMs, providerId: 'BYBIT', providerLabel: 'BYBIT' };
  },

  async fetchTickers() {
    const url = `${PROVIDER_CONFIG.bybit.restBase}/v5/market/tickers?category=spot`;
    const { data, rttMs } = await fetchJsonWithMetrics(url, { providerId: 'BYBIT' });
    const list = Array.isArray(data?.result?.list) ? data.result.list : [];
    const ts = Number(data?.time) || Date.now();
    const tickers = list
      .filter((item) => String(item.symbol || '').endsWith('USDT'))
      .map((item) => {
        const symbol = String(item.symbol).toUpperCase();
        const price = Number(item.lastPrice);
        if (!Number.isFinite(price) || price <= 0) return null;
        const openPrice = Number(item.prevPrice24h) || price;
        const highPrice = Number(item.highPrice24h) || price;
        const lowPrice = Number(item.lowPrice24h) || price;
        const pcnt = Number(item.price24hPcnt);
        const priceChangePercent = Number.isFinite(pcnt)
          ? pcnt * 100
          : openPrice > 0
          ? ((price - openPrice) / openPrice) * 100
          : 0;

        return {
          symbol,
          baseAsset: symbol.slice(0, -4),
          price,
          openPrice,
          highPrice: Math.max(highPrice, price),
          lowPrice: Math.min(lowPrice, price),
          priceChangePercent,
          volume: Number(item.volume24h) || 0,
          quoteVolume: Number(item.turnover24h) || 0,
          count: null,
          source: 'BYBIT',
          updatedAt: ts,
        };
      })
      .filter(Boolean);

    if (tickers.length === 0) throw new Error('Bybit spot tickers returned 0 USDT pairs');
    return { tickers, rttMs, providerId: 'BYBIT', providerLabel: 'BYBIT' };
  },

  async fetchKlines(symbol, interval = '1h', limit = 500) {
    const bybitInt = BYBIT_INTERVAL_MAP[interval] || '60';
    const cleanSym = encodeURIComponent(String(symbol).toUpperCase());
    const url = `${PROVIDER_CONFIG.bybit.restBase}/v5/market/kline?category=spot&symbol=${cleanSym}&interval=${bybitInt}&limit=${Math.min(limit, 1000)}`;
    const { data, rttMs } = await fetchJsonWithMetrics(url, { providerId: 'BYBIT' });
    const rawList = Array.isArray(data?.result?.list) ? data.result.list : [];
    // Bybit returns descending order; sortAndDedupeCandles enforces ascending unix seconds
    const mapped = rawList
      .map((row, idx) =>
        normalizeCandleItem(
          {
            time: Math.floor(Number(row[0]) / 1000),
            open: row[1],
            high: row[2],
            low: row[3],
            close: row[4],
            volume: row[5],
            quoteVolume: row[6],
            isClosed: idx !== 0,
          },
          idx === 0
        )
      )
      .filter(Boolean);
    const candles = sortAndDedupeCandles(mapped, limit);
    if (candles.length === 0) throw new Error(`Bybit klines empty for ${symbol}`);
    return { candles, rttMs, providerId: 'BYBIT', providerLabel: 'BYBIT' };
  },
};

function toOkxInstId(symbol) {
  const s = String(symbol).toUpperCase();
  if (s.includes('-')) return s;
  if (s.endsWith('USDT')) return `${s.slice(0, -4)}-USDT`;
  return `${s}-USDT`;
}

export const okxAdapter = {
  id: 'OKX',
  label: 'OKX',

  async fetchExchangeInfo() {
    const url = `${PROVIDER_CONFIG.okx.restBase}/api/v5/public/instruments?instType=SPOT`;
    const { data, rttMs } = await fetchJsonWithMetrics(url, { providerId: 'OKX' });
    const list = Array.isArray(data?.data) ? data.data : [];
    const symbols = list
      .filter((item) => item.quoteCcy === 'USDT' && item.state === 'live')
      .map((item) => {
        const baseAsset = String(item.baseCcy).toUpperCase();
        return {
          symbol: `${baseAsset}USDT`,
          baseAsset,
          quoteAsset: 'USDT',
          status: 'TRADING',
          tickSize: item.tickSz || '0.0001',
          stepSize: item.lotSz || '0.0001',
          minQty: item.minSz || '0.0001',
          minNotional: '5',
          category: coinCategories[baseAsset] || 'Spot',
        };
      })
      .sort((a, b) => a.baseAsset.localeCompare(b.baseAsset));
    if (symbols.length === 0) throw new Error('OKX instruments returned 0 USDT pairs');
    return { symbols, rttMs, providerId: 'OKX', providerLabel: 'OKX' };
  },

  async fetchTickers() {
    const url = `${PROVIDER_CONFIG.okx.restBase}/api/v5/market/tickers?instType=SPOT`;
    const { data, rttMs } = await fetchJsonWithMetrics(url, { providerId: 'OKX' });
    const list = Array.isArray(data?.data) ? data.data : [];
    const tickers = list
      .filter((item) => String(item.instId || '').endsWith('-USDT'))
      .map((item) => {
        const baseAsset = String(item.instId).slice(0, -5).toUpperCase();
        const symbol = `${baseAsset}USDT`;
        const price = Number(item.last);
        if (!Number.isFinite(price) || price <= 0) return null;
        const openPrice = Number(item.open24h) || price;
        const highPrice = Number(item.high24h) || price;
        const lowPrice = Number(item.low24h) || price;
        const priceChangePercent =
          openPrice > 0 ? ((price - openPrice) / openPrice) * 100 : 0;

        return {
          symbol,
          baseAsset,
          price,
          openPrice,
          highPrice: Math.max(highPrice, price),
          lowPrice: Math.min(lowPrice, price),
          priceChangePercent,
          volume: Number(item.vol24h) || 0,
          quoteVolume: Number(item.volCcy24h) || 0,
          count: null,
          source: 'OKX',
          updatedAt: Number(item.ts) || Date.now(),
        };
      })
      .filter(Boolean);

    if (tickers.length === 0) throw new Error('OKX tickers returned 0 USDT pairs');
    return { tickers, rttMs, providerId: 'OKX', providerLabel: 'OKX' };
  },

  async fetchKlines(symbol, interval = '1h', limit = 500) {
    const bar = OKX_INTERVAL_MAP[interval] || '1H';
    const instId = encodeURIComponent(toOkxInstId(symbol));
    const firstBatchSize = Math.min(limit, 300);
    const firstUrl = `${PROVIDER_CONFIG.okx.restBase}/api/v5/market/candles?instId=${instId}&bar=${bar}&limit=${firstBatchSize}`;
    const { data, rttMs } = await fetchJsonWithMetrics(firstUrl, { providerId: 'OKX' });
    let combinedRaw = Array.isArray(data?.data) ? [...data.data] : [];

    // Fetch second page if limit > 300 to provide full 500 candles for EMA 200 / SMA 200
    if (limit > 300 && combinedRaw.length >= 290) {
      const oldestTs = combinedRaw[combinedRaw.length - 1]?.[0];
      if (oldestTs) {
        try {
          const rem = Math.min(limit - combinedRaw.length, 300);
          const secondUrl = `${PROVIDER_CONFIG.okx.restBase}/api/v5/market/candles?instId=${instId}&bar=${bar}&after=${oldestTs}&limit=${rem}`;
          const secondRes = await fetchJsonWithMetrics(secondUrl, { providerId: 'OKX' });
          if (Array.isArray(secondRes?.data?.data)) {
            combinedRaw = combinedRaw.concat(secondRes.data.data);
          }
        } catch (e) {
          // Keep first 300 bars if pagination call fails
        }
      }
    }

    const mapped = combinedRaw
      .map((row, idx) =>
        normalizeCandleItem(
          {
            time: Math.floor(Number(row[0]) / 1000),
            open: row[1],
            high: row[2],
            low: row[3],
            close: row[4],
            volume: row[5],
            quoteVolume: row[7] || row[6],
            isClosed: String(row[8]) === '1',
          },
          idx === 0 && String(row[8]) !== '1'
        )
      )
      .filter(Boolean);

    const candles = sortAndDedupeCandles(mapped, limit);
    if (candles.length === 0) throw new Error(`OKX klines empty for ${symbol}`);
    return { candles, rttMs, providerId: 'OKX', providerLabel: 'OKX' };
  },
};
