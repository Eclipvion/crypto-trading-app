/**
 * Tier-0 Backend Gateway Provider Adapter
 * Connects to local backend REST (/api/v1/*) and shared WebSocket (ws://localhost:5000/ws)
 * when available, normalizing exchangeInfo, tickers, klines, and live events.
 */
import coinCategories from '../../data/coinCategories.json';
import {
  PROVIDER_CONFIG,
  fetchJsonWithMetrics,
  getConfiguredSessionToken,
} from './providerConfig';

function normalizeSymbolObj(item) {
  if (!item || !item.symbol) return null;
  const symbol = String(item.symbol).toUpperCase();
  if (!symbol.endsWith('USDT')) return null;
  const baseAsset = item.baseAsset ? String(item.baseAsset).toUpperCase() : symbol.slice(0, -4);
  return {
    symbol,
    baseAsset,
    quoteAsset: 'USDT',
    status: item.status || 'TRADING',
    tickSize: String(item.tickSize || '0.00000001'),
    stepSize: String(item.stepSize || '0.000001'),
    minQty: String(item.minQty || '0.000001'),
    minNotional: String(item.minNotional || '5'),
    category: item.category || coinCategories[baseAsset] || 'Spot',
  };
}

export function normalizeTickerItem(raw, defaultSource = 'BACKEND') {
  if (!raw) return null;
  const symbol = String(raw.symbol || raw.s || '').toUpperCase();
  if (!symbol.endsWith('USDT')) return null;

  const price = Number(raw.price ?? raw.lastPrice ?? raw.c);
  if (!Number.isFinite(price) || price <= 0) return null;

  const openPrice = Number(raw.openPrice ?? raw.o ?? price);
  const highPrice = Number(raw.highPrice ?? raw.h ?? price);
  const lowPrice = Number(raw.lowPrice ?? raw.l ?? price);
  const volume = Number(raw.volume ?? raw.v ?? 0);
  const quoteVolume = Number(raw.quoteVolume ?? raw.q ?? 0);

  let priceChangePercent = Number(raw.priceChangePercent ?? raw.P);
  if (!Number.isFinite(priceChangePercent)) {
    priceChangePercent = openPrice > 0 ? ((price - openPrice) / openPrice) * 100 : 0;
  }

  const rawCount = raw.count ?? raw.n;
  const count =
    rawCount !== undefined && rawCount !== null && Number.isFinite(Number(rawCount))
      ? Number(rawCount)
      : null;

  const baseAsset = raw.baseAsset
    ? String(raw.baseAsset).toUpperCase()
    : symbol.slice(0, -4);

  return {
    symbol,
    baseAsset,
    price,
    openPrice: Number.isFinite(openPrice) && openPrice > 0 ? openPrice : price,
    highPrice: Number.isFinite(highPrice) && highPrice > 0 ? Math.max(highPrice, price) : price,
    lowPrice: Number.isFinite(lowPrice) && lowPrice > 0 ? Math.min(lowPrice, price) : price,
    priceChangePercent: Number.isFinite(priceChangePercent) ? priceChangePercent : 0,
    volume: Number.isFinite(volume) ? volume : 0,
    quoteVolume: Number.isFinite(quoteVolume) ? quoteVolume : 0,
    count,
    source: raw.source || defaultSource,
    updatedAt: Number(raw.updatedAt || raw.closeTime || raw.E) || Date.now(),
  };
}

export function normalizeCandleItem(raw, isLast = false) {
  if (!raw) return null;
  let timeSec;
  let open;
  let high;
  let low;
  let close;
  let volume;
  let quoteVolume = 0;
  let isClosed = !isLast;

  if (Array.isArray(raw)) {
    const rawTs = Number(raw[0]);
    timeSec = rawTs > 1e11 ? Math.floor(rawTs / 1000) : Math.floor(rawTs);
    open = Number(raw[1]);
    high = Number(raw[2]);
    low = Number(raw[3]);
    close = Number(raw[4]);
    volume = Number(raw[5] || 0);
    quoteVolume = Number(raw[7] || 0);
    if (raw[6] !== undefined) {
      isClosed = Number(raw[6]) < Date.now();
    }
  } else {
    const rawTs = Number(raw.time ?? raw.openTime ?? raw.t);
    timeSec = rawTs > 1e11 ? Math.floor(rawTs / 1000) : Math.floor(rawTs);
    open = Number(raw.open ?? raw.o);
    high = Number(raw.high ?? raw.h);
    low = Number(raw.low ?? raw.l);
    close = Number(raw.close ?? raw.c);
    volume = Number(raw.volume ?? raw.v ?? 0);
    quoteVolume = Number(raw.quoteVolume ?? raw.q ?? 0);
    if (typeof raw.isClosed === 'boolean') {
      isClosed = raw.isClosed;
    } else if (typeof raw.x === 'boolean') {
      isClosed = raw.x;
    }
  }

  if (
    !Number.isFinite(timeSec) ||
    timeSec <= 0 ||
    !Number.isFinite(open) ||
    !Number.isFinite(high) ||
    !Number.isFinite(low) ||
    !Number.isFinite(close)
  ) {
    return null;
  }

  return {
    time: timeSec,
    open,
    high,
    low,
    close,
    volume: Number.isFinite(volume) ? volume : 0,
    quoteVolume: Number.isFinite(quoteVolume) ? quoteVolume : 0,
    isClosed,
  };
}

export function sortAndDedupeCandles(candles, limit = 500) {
  const byTime = new Map();
  for (const c of candles) {
    if (c && Number.isFinite(c.time)) {
      byTime.set(c.time, c);
    }
  }
  const sorted = Array.from(byTime.values()).sort((a, b) => a.time - b.time);
  return sorted.length > limit ? sorted.slice(-limit) : sorted;
}

const customChannelListeners = new Map(); // channel -> Set<fn>
let activeBackendSender = null;

function dispatchCustomChannel(channel, payload) {
  if (!channel) return;
  const listeners = customChannelListeners.get(channel);
  if (!listeners || listeners.size === 0) return;
  listeners.forEach((cb) => {
    try {
      cb(payload);
    } catch (e) {
      // ignore subscriber error
    }
  });
}

export const backendAdapter = {
  id: 'BACKEND',
  label: 'BACKEND GATEWAY',

  isStreamConnected() {
    return Boolean(activeBackendSender && activeBackendSender.isOpen());
  },

  authenticateSession(sessionToken = '') {
    if (activeBackendSender && activeBackendSender.isOpen()) {
      activeBackendSender.sendJson({
        op: 'auth',
        sessionToken: sessionToken || '',
      });
    }
  },

  subscribeChannel(channel, callback) {
    if (!channel || typeof callback !== 'function') return () => {};
    const normChannel = String(channel).trim();
    let set = customChannelListeners.get(normChannel);
    const isFirst = !set || set.size === 0;
    if (!set) {
      set = new Set();
      customChannelListeners.set(normChannel, set);
    }
    set.add(callback);

    if (isFirst && activeBackendSender && activeBackendSender.isOpen()) {
      activeBackendSender.sendJson({ op: 'subscribe', channels: [normChannel] });
    }

    return () => {
      const existing = customChannelListeners.get(normChannel);
      if (!existing) return;
      existing.delete(callback);
      if (existing.size === 0) {
        customChannelListeners.delete(normChannel);
        if (activeBackendSender && activeBackendSender.isOpen()) {
          activeBackendSender.sendJson({ op: 'unsubscribe', channels: [normChannel] });
        }
      }
    };
  },

  async fetchIntelDepth(symbol, limit = 20) {
    const cleanSym = encodeURIComponent(String(symbol).toUpperCase());
    const url = `${PROVIDER_CONFIG.backend.httpBase}/api/v1/intel/depth/${cleanSym}?limit=${limit}`;
    const { data, rttMs } = await fetchJsonWithMetrics(url, { providerId: 'BACKEND' });
    return { data: data?.data || data, rttMs };
  },

  async fetchIntelLargeTrades(symbol, minValueUsdt = 0, limit = 80) {
    const cleanSym = encodeURIComponent(String(symbol).toUpperCase());
    const minVal = Math.max(0, Number(minValueUsdt) || 0);
    const url = `${PROVIDER_CONFIG.backend.httpBase}/api/v1/intel/large-trades/${cleanSym}?minValueUsdt=${minVal}&limit=${limit}`;
    const { data, rttMs } = await fetchJsonWithMetrics(url, { providerId: 'BACKEND' });
    return { data: data?.data || data, rttMs };
  },

  async fetchIntelFutures(symbol) {
    const cleanSym = encodeURIComponent(String(symbol).toUpperCase());
    const url = `${PROVIDER_CONFIG.backend.httpBase}/api/v1/intel/futures/${cleanSym}`;
    const { data, rttMs } = await fetchJsonWithMetrics(url, { providerId: 'BACKEND' });
    return { data: data?.data || data, rttMs };
  },

  async checkHealth() {
    const url = `${PROVIDER_CONFIG.backend.httpBase}/api/v1/health`;
    const { data, rttMs } = await fetchJsonWithMetrics(url, {
      timeoutMs: PROVIDER_CONFIG.backend.healthTimeoutMs,
      providerId: 'BACKEND',
    });
    if (!data || (data.ok === false && data.status !== 'ok' && data.status !== 'healthy')) {
      throw new Error('Backend health reported not ready');
    }
    const upstream =
      data.activeProvider ||
      data.provider ||
      data.upstream?.activeProvider ||
      data.upstream ||
      'BINANCE';
    return {
      ok: true,
      rttMs,
      upstreamProvider: typeof upstream === 'string' ? upstream.toUpperCase() : 'BINANCE',
      meta: data,
    };
  },

  async fetchExchangeInfo() {
    const url = `${PROVIDER_CONFIG.backend.httpBase}/api/v1/market/exchange-info`;
    const { data, rttMs } = await fetchJsonWithMetrics(url, { providerId: 'BACKEND' });
    const rawList = Array.isArray(data)
      ? data
      : Array.isArray(data?.symbols)
      ? data.symbols
      : Array.isArray(data?.data)
      ? data.data
      : [];
    const symbols = rawList
      .map(normalizeSymbolObj)
      .filter(Boolean)
      .sort((a, b) => a.baseAsset.localeCompare(b.baseAsset));
    if (symbols.length === 0) {
      throw new Error('Backend exchange-info returned empty list');
    }
    return { symbols, rttMs, providerLabel: 'BACKEND • BINANCE' };
  },

  async fetchTickers() {
    const url = `${PROVIDER_CONFIG.backend.httpBase}/api/v1/market/tickers`;
    const { data, rttMs } = await fetchJsonWithMetrics(url, { providerId: 'BACKEND' });
    const rawItems = Array.isArray(data)
      ? data
      : Array.isArray(data?.tickers)
      ? data.tickers
      : Array.isArray(data?.data)
      ? data.data
      : data && typeof data === 'object' && data.tickers && typeof data.tickers === 'object'
      ? Object.values(data.tickers)
      : [];

    const sourceTag = data?.provider ? `BACKEND • ${String(data.provider).toUpperCase()}` : 'BACKEND';
    const tickers = rawItems.map((item) => normalizeTickerItem(item, sourceTag)).filter(Boolean);
    if (tickers.length === 0) {
      throw new Error('Backend tickers returned empty list');
    }
    return { tickers, rttMs, providerLabel: sourceTag };
  },

  async fetchKlines(symbol, interval = '1h', limit = 500) {
    const cleanSym = encodeURIComponent(String(symbol).toUpperCase());
    const cleanInt = encodeURIComponent(interval);
    const url = `${PROVIDER_CONFIG.backend.httpBase}/api/v1/market/klines?symbol=${cleanSym}&interval=${cleanInt}&limit=${limit}`;
    const { data, rttMs } = await fetchJsonWithMetrics(url, { providerId: 'BACKEND' });
    const rawList = Array.isArray(data)
      ? data
      : Array.isArray(data?.candles)
      ? data.candles
      : Array.isArray(data?.klines)
      ? data.klines
      : Array.isArray(data?.data)
      ? data.data
      : [];
    const mapped = rawList
      .map((item, idx) => normalizeCandleItem(item, idx === rawList.length - 1))
      .filter(Boolean);
    const candles = sortAndDedupeCandles(mapped, limit);
    if (candles.length === 0) {
      throw new Error(`Backend klines empty for ${symbol}`);
    }
    return { candles, rttMs, providerLabel: 'BACKEND' };
  },

  connectStream({ onTickers, onKline, onProviderStatus, onLatency, onOpen, onClose, onError }) {
    let ws = null;
    let closedByClient = false;
    let pingTimer = null;
    let lastPingSentAt = 0;
    const activeKlineChannels = new Set();

    const sendJson = (payload) => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify(payload));
        } catch (err) {
          // ignore transient send error
        }
      }
    };

    try {
      ws = new WebSocket(PROVIDER_CONFIG.backend.wsUrl);
    } catch (err) {
      if (onError) onError(err);
      return {
        close: () => {},
        subscribeKline: () => {},
        unsubscribeKline: () => {},
      };
    }

    const senderEntry = {
      sendJson,
      isOpen: () => Boolean(ws && ws.readyState === WebSocket.OPEN),
    };
    activeBackendSender = senderEntry;

    ws.onopen = () => {
      const sessionToken = getConfiguredSessionToken();
      if (sessionToken) {
        sendJson({ op: 'auth', sessionToken });
      }
      const channels = [
        'tickers:all',
        'status:provider',
        ...Array.from(activeKlineChannels),
        ...Array.from(customChannelListeners.keys()),
      ];
      sendJson({ op: 'subscribe', channels });

      pingTimer = setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) {
          lastPingSentAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
          sendJson({ op: 'ping', ts: Date.now() });
        }
      }, 15000);

      if (onOpen) onOpen();
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data);
        const type = msg.type || msg.channel || msg.event || '';

        if (type === 'pong') {
          if (lastPingSentAt > 0 && onLatency) {
            const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
            onLatency(Math.max(1, Math.round(now - lastPingSentAt)));
          }
          return;
        }

        if (type === 'tickers:snapshot' || type === 'tickers:delta' || type === 'tickers') {
          const payload = msg.data ?? msg.tickers ?? msg.payload ?? [];
          const rawArr = Array.isArray(payload)
            ? payload
            : payload && typeof payload === 'object'
            ? Object.values(payload)
            : [];
          const normalized = rawArr
            .map((t) => normalizeTickerItem(t, msg.provider ? `BACKEND • ${String(msg.provider).toUpperCase()}` : 'BACKEND'))
            .filter(Boolean);
          if (normalized.length > 0 && onTickers) {
            onTickers(normalized, type === 'tickers:snapshot');
          }
          if (typeof msg.latencyMs === 'number' && msg.latencyMs > 0 && onLatency) {
            onLatency(Math.round(msg.latencyMs));
          }
          return;
        }

        if (type === 'kline' || type.startsWith('kline:')) {
          const rawCandle = msg.candle || msg.kline || msg.data;
          const symbol = String(
            msg.symbol || rawCandle?.symbol || type.split(':')[1] || ''
          ).toUpperCase();
          const interval = String(
            msg.interval || rawCandle?.interval || type.split(':')[2] || ''
          );
          const candle = normalizeCandleItem(rawCandle, !rawCandle?.isClosed);
          if (symbol && interval && candle && onKline) {
            onKline(symbol, interval, candle);
          }
          return;
        }

        if (type === 'status:provider' || type === 'status') {
          if (onProviderStatus) {
            onProviderStatus(msg.data || msg);
          }
          return;
        }

        const customChannelKey = msg.channel || (type && customChannelListeners.has(type) ? type : '');
        if (customChannelKey && customChannelListeners.has(customChannelKey)) {
          dispatchCustomChannel(customChannelKey, msg);
          return;
        }
        if (type && type.startsWith('portfolio:') && customChannelListeners.has('portfolio:events')) {
          dispatchCustomChannel('portfolio:events', msg);
          return;
        }

        if (type === 'depth' || type.startsWith('depth:')) {
          const sym = String(msg.symbol || msg.data?.symbol || type.split(':')[1] || '').toUpperCase();
          if (sym) dispatchCustomChannel(`depth:${sym}`, msg);
          return;
        }

        if (type === 'trades' || type === 'trade' || type.startsWith('trades:')) {
          const sym = String(msg.symbol || msg.data?.symbol || type.split(':')[1] || '').toUpperCase();
          if (sym) dispatchCustomChannel(`trades:${sym}`, msg);
        }
      } catch (err) {
        // ignore malformed frame
      }
    };

    ws.onerror = (err) => {
      if (!closedByClient && onError) onError(err);
    };

    ws.onclose = () => {
      if (pingTimer) clearInterval(pingTimer);
      if (activeBackendSender === senderEntry) {
        activeBackendSender = null;
      }
      if (!closedByClient && onClose) onClose();
    };

    return {
      subscribeKline(symbol, interval) {
        const ch = `kline:${String(symbol).toUpperCase()}:${interval}`;
        activeKlineChannels.add(ch);
        sendJson({ op: 'subscribe', channels: [ch] });
      },
      unsubscribeKline(symbol, interval) {
        const ch = `kline:${String(symbol).toUpperCase()}:${interval}`;
        activeKlineChannels.delete(ch);
        sendJson({ op: 'unsubscribe', channels: [ch] });
      },
      close() {
        closedByClient = true;
        if (pingTimer) clearInterval(pingTimer);
        if (activeBackendSender === senderEntry) {
          activeBackendSender = null;
        }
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
