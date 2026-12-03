/**
 * Centralized Multi-Provider Market Stream Context (MarketStreamContext.js)
 *
 * Fallback Chain:
 *   Tier 0: Local Backend Gateway (HTTP /api/v1/* + WS ws://localhost:5000/ws)
 *   Tier 1: Binance Spot WS + REST -> automatic mirror failover to Binance Vision
 *   Tier 2: Bybit V5 Public Spot API
 *   Tier 3: OKX V5 Public Spot API
 *   Tier 4: Cached STALE (previously received real exchange snapshot only — never fake data)
 *
 * Features:
 *   - 300ms ticker delta batching to prevent UI re-render storms
 *   - Reference-counted kline stream subscriptions over the single shared WebSocket
 *   - Automatic HTTP 429 / 418 / 451 rate-limit cooldown & background recovery promotion
 *   - Off-thread Technical Analysis via taWorkerClient with 500-candle cache
 */
import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
} from 'react';
import { STREAM_TIMING, ProviderHttpError } from '../services/providers/providerConfig';
import { backendAdapter } from '../services/providers/backendProvider';
import {
  binanceSpotAdapter,
  bybitAdapter,
  okxAdapter,
} from '../services/providers/directProviders';
import {
  getOrFetchCandles,
  upsertLiveCandle,
  computeCachedAnalysis,
} from '../services/taWorkerClient';
import { marketTickerStore } from '../services/marketTickerStore';

const STORAGE_COINS_KEY = 'eclipvion_real_coins_v1';
const STORAGE_TICKERS_KEY = 'eclipvion_real_tickers_v1';

const MarketStreamContext = createContext(null);
const MarketStreamMetaContext = createContext(null);

function loadWarmCache() {
  try {
    const rawCoins = sessionStorage.getItem(STORAGE_COINS_KEY);
    const rawTickers = sessionStorage.getItem(STORAGE_TICKERS_KEY);
    const coins = rawCoins ? JSON.parse(rawCoins) : [];
    const tickers = rawTickers ? JSON.parse(rawTickers) : {};
    return {
      coins: Array.isArray(coins) ? coins : [],
      tickers: tickers && typeof tickers === 'object' ? tickers : {},
    };
  } catch (e) {
    return { coins: [], tickers: {} };
  }
}

function saveWarmCoins(coins) {
  try {
    if (Array.isArray(coins) && coins.length > 0) {
      sessionStorage.setItem(STORAGE_COINS_KEY, JSON.stringify(coins));
    }
  } catch (e) {
    // ignore storage quota errors
  }
}

function saveWarmTickers(tickersMap) {
  try {
    const keys = Object.keys(tickersMap || {});
    if (keys.length > 0) {
      sessionStorage.setItem(STORAGE_TICKERS_KEY, JSON.stringify(tickersMap));
    }
  } catch (e) {
    // ignore storage quota errors
  }
}

export function MarketStreamProvider({ children }) {
  const warm = useMemo(() => {
    const loaded = loadWarmCache();
    marketTickerStore.hydrate(loaded.tickers);
    return loaded;
  }, []);

  const [availableCoins, setAvailableCoins] = useState(warm.coins);
  const [tickersMap, setTickersMap] = useState(warm.tickers);
  const [connectionState, setConnectionState] = useState('CONNECTING');
  const [activeProvider, setActiveProvider] = useState('CONNECTING…');
  const [measuredLatencyMs, setMeasuredLatencyMs] = useState(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState(null);

  const mountedRef = useRef(true);
  const activeTierRef = useRef(-1); // 0=Backend, 1=Binance, 2=Bybit, 3=OKX, 4=Stale
  const preferVisionRef = useRef(false);
  const streamHandleRef = useRef(null);
  const restPollTimerRef = useRef(null);
  const klinePollTimerRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const wsReconnectCountRef = useRef(0);
  const switchingTierRef = useRef(false);

  const cooldownUntilRef = useRef({
    BACKEND: 0,
    BINANCE: 0,
    BINANCE_VISION: 0,
    BYBIT: 0,
    OKX: 0,
  });

  const pendingTickersRef = useRef(new Map());
  const replaceSnapshotRef = useRef(false);
  const tickersMapRef = useRef(warm.tickers);

  // Reference-counted kline subscriptions: key ("BTCUSDT:1h") -> Set<callback>
  const klineSubsRef = useRef(new Map());

  useEffect(() => {
    tickersMapRef.current = tickersMap;
  }, [tickersMap]);

  const recordProviderError = useCallback((err, fallbackId) => {
    if (err instanceof ProviderHttpError && err.retryAfterMs > 0) {
      const id = err.providerId || fallbackId;
      if (id) {
        cooldownUntilRef.current[id] = Date.now() + err.retryAfterMs;
      }
    }
  }, []);

  const isCooledDown = useCallback((providerId) => {
    return (cooldownUntilRef.current[providerId] || 0) <= Date.now();
  }, []);

  const queueTickers = useCallback((items, isFullSnapshot = false) => {
    if (!Array.isArray(items) || items.length === 0) return;
    if (isFullSnapshot) {
      replaceSnapshotRef.current = true;
    }
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item && item.symbol) {
        pendingTickersRef.current.set(item.symbol, item);
      }
    }
  }, []);

  // Flush incoming WS deltas into external selector store every 250ms,
  // and batch React Context snapshot updates every 650ms to keep UI clicks ultra-snappy.
  useEffect(() => {
    let lastReactStateFlush = 0;
    const batchInterval = setInterval(() => {
      if (!mountedRef.current || pendingTickersRef.current.size === 0) return;

      const updates = Array.from(pendingTickersRef.current.values());
      const replaceAll = replaceSnapshotRef.current;
      pendingTickersRef.current.clear();
      replaceSnapshotRef.current = false;

      const nextMap = marketTickerStore.applyBatch(updates, replaceAll);
      tickersMapRef.current = nextMap;

      const now = Date.now();
      if (replaceAll || lastReactStateFlush === 0 || now - lastReactStateFlush >= 650) {
        lastReactStateFlush = now;
        setTickersMap(nextMap);
        setLastUpdatedAt(now);
      }
    }, STREAM_TIMING.TICKER_BATCH_MS);

    return () => clearInterval(batchInterval);
  }, []);

  // Persist warm real cache periodically
  useEffect(() => {
    const saveTimer = setInterval(() => {
      if (Object.keys(tickersMapRef.current).length > 0) {
        saveWarmTickers(tickersMapRef.current);
      }
    }, 20000);
    return () => clearInterval(saveTimer);
  }, []);

  const handleIncomingKline = useCallback((symbol, interval, candle) => {
    const key = `${String(symbol).toUpperCase()}:${interval}`;
    upsertLiveCandle(symbol, interval, candle);
    const listeners = klineSubsRef.current.get(key);
    if (listeners && listeners.size > 0) {
      listeners.forEach((cb) => {
        try {
          cb(candle);
        } catch (e) {
          // ignore subscriber callback error
        }
      });
    }
  }, []);

  const clearActiveTransport = useCallback(() => {
    if (streamHandleRef.current) {
      streamHandleRef.current.close();
      streamHandleRef.current = null;
    }
    if (restPollTimerRef.current) {
      clearInterval(restPollTimerRef.current);
      restPollTimerRef.current = null;
    }
    if (klinePollTimerRef.current) {
      clearInterval(klinePollTimerRef.current);
      klinePollTimerRef.current = null;
    }
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  // Fallback kline poller used ONLY when active provider has no open WS stream (REST_FALLBACK / Bybit / OKX)
  const startRestKlinePoller = useCallback(
    (fetchKlinesFn) => {
      if (klinePollTimerRef.current) clearInterval(klinePollTimerRef.current);
      klinePollTimerRef.current = setInterval(async () => {
        if (!mountedRef.current || streamHandleRef.current) return;
        const keys = Array.from(klineSubsRef.current.keys());
        for (const key of keys) {
          const [sym, intv] = key.split(':');
          if (!sym || !intv) continue;
          try {
            const res = await fetchKlinesFn(sym, intv, 5);
            const candles = res?.candles || [];
            if (candles.length > 0) {
              if (candles.length >= 2) {
                handleIncomingKline(sym, intv, { ...candles[candles.length - 2], isClosed: true });
              }
              handleIncomingKline(sym, intv, candles[candles.length - 1]);
            }
          } catch (err) {
            recordProviderError(err);
          }
        }
      }, STREAM_TIMING.KLINE_POLL_MS);
    },
    [handleIncomingKline, recordProviderError]
  );

  const syncAllKlineSubscriptions = useCallback((handle) => {
    if (!handle) return;
    const keys = Array.from(klineSubsRef.current.keys());
    for (const key of keys) {
      const [sym, intv] = key.split(':');
      if (sym && intv) {
        handle.subscribeKline(sym, intv);
      }
    }
  }, []);

  // Core multi-tier connection & failover orchestrator
  const establishBestProvider = useCallback(
    async (startFromTier = 0) => {
      if (!mountedRef.current || switchingTierRef.current) return;
      switchingTierRef.current = true;

      try {
        // ─── TIER 0: Local Backend Gateway ───
        if (startFromTier <= 0 && isCooledDown('BACKEND')) {
          try {
            const health = await backendAdapter.checkHealth();
            const [infoRes, tickerRes] = await Promise.all([
              backendAdapter.fetchExchangeInfo(),
              backendAdapter.fetchTickers(),
            ]);

            if (!mountedRef.current) return;
            clearActiveTransport();
            activeTierRef.current = 0;
            wsReconnectCountRef.current = 0;

            setAvailableCoins(infoRes.symbols);
            saveWarmCoins(infoRes.symbols);
            queueTickers(tickerRes.tickers, true);
            setMeasuredLatencyMs(health.rttMs || tickerRes.rttMs || null);
            setActiveProvider(`BACKEND • ${health.upstreamProvider || 'BINANCE'}`);
            setConnectionState('LIVE');

            const handle = backendAdapter.connectStream({
              onTickers: (items, isSnap) => queueTickers(items, isSnap),
              onKline: handleIncomingKline,
              onLatency: (ms) => {
                if (mountedRef.current && ms > 0) setMeasuredLatencyMs(ms);
              },
              onProviderStatus: (st) => {
                if (!mountedRef.current || !st) return;
                const up = st.activeProvider || st.provider;
                if (up) setActiveProvider(`BACKEND • ${String(up).toUpperCase()}`);
                if (st.state === 'STALE') setConnectionState('STALE');
                else if (st.state === 'REST_FALLBACK') setConnectionState('REST_FALLBACK');
                else setConnectionState('LIVE');
              },
              onOpen: () => {
                if (!mountedRef.current) return;
                setConnectionState('LIVE');
                syncAllKlineSubscriptions(handle);
              },
              onClose: () => {
                if (!mountedRef.current || activeTierRef.current !== 0) return;
                setConnectionState('RECONNECTING');
                streamHandleRef.current = null;
                reconnectTimerRef.current = setTimeout(() => {
                  establishBestProvider(0);
                }, 2500);
              },
              onError: () => {},
            });

            streamHandleRef.current = handle;
            syncAllKlineSubscriptions(handle);
            return;
          } catch (err) {
            recordProviderError(err, 'BACKEND');
          }
        }

        // ─── TIER 1: Binance Spot / Binance Vision Mirror ───
        if (
          startFromTier <= 1 &&
          (isCooledDown('BINANCE') || isCooledDown('BINANCE_VISION'))
        ) {
          try {
            const preferVisionInit = !isCooledDown('BINANCE');
            const [infoRes, tickerRes] = await Promise.all([
              binanceSpotAdapter.fetchExchangeInfo(preferVisionInit),
              binanceSpotAdapter.fetchTickers(preferVisionInit),
            ]);

            if (!mountedRef.current) return;
            clearActiveTransport();
            activeTierRef.current = 1;
            const useVision =
              infoRes.providerId === 'BINANCE_VISION' ||
              tickerRes.providerId === 'BINANCE_VISION' ||
              preferVisionInit;
            preferVisionRef.current = useVision;

            setAvailableCoins(infoRes.symbols);
            saveWarmCoins(infoRes.symbols);
            queueTickers(tickerRes.tickers, true);
            setMeasuredLatencyMs(tickerRes.rttMs || infoRes.rttMs || null);
            setActiveProvider(useVision ? 'BINANCE VISION' : 'BINANCE WS');
            setConnectionState('CONNECTING');

            const startBinanceRestFallback = () => {
              if (!mountedRef.current || activeTierRef.current !== 1) return;
              streamHandleRef.current = null;
              setConnectionState('REST_FALLBACK');
              setActiveProvider(
                preferVisionRef.current ? 'BINANCE VISION REST' : 'BINANCE REST'
              );

              if (restPollTimerRef.current) clearInterval(restPollTimerRef.current);
              restPollTimerRef.current = setInterval(async () => {
                if (!mountedRef.current || activeTierRef.current !== 1) return;
                try {
                  const res = await binanceSpotAdapter.fetchTickers(preferVisionRef.current);
                  queueTickers(res.tickers, false);
                  if (res.rttMs) setMeasuredLatencyMs(res.rttMs);
                } catch (pollErr) {
                  recordProviderError(pollErr, 'BINANCE');
                  establishBestProvider(2);
                }
              }, STREAM_TIMING.REST_POLL_MS);

              startRestKlinePoller((sym, intv, lim) =>
                binanceSpotAdapter.fetchKlines(sym, intv, lim, preferVisionRef.current)
              );
            };

            const attachBinanceWs = () => {
              if (!mountedRef.current || activeTierRef.current !== 1) return;
              const handle = binanceSpotAdapter.connectStream({
                preferVision: preferVisionRef.current,
                onTickers: (items) => queueTickers(items, false),
                onKline: handleIncomingKline,
                onLatency: (ms) => {
                  if (mountedRef.current && ms > 0) setMeasuredLatencyMs(ms);
                },
                onOpen: ({ providerLabel, isVision }) => {
                  if (!mountedRef.current) return;
                  wsReconnectCountRef.current = 0;
                  preferVisionRef.current = isVision;
                  setActiveProvider(providerLabel);
                  setConnectionState('LIVE');
                  syncAllKlineSubscriptions(handle);
                },
                onClose: () => {
                  if (!mountedRef.current || activeTierRef.current !== 1) return;
                  streamHandleRef.current = null;
                  wsReconnectCountRef.current += 1;
                  if (wsReconnectCountRef.current <= 2) {
                    setConnectionState('RECONNECTING');
                    reconnectTimerRef.current = setTimeout(
                      attachBinanceWs,
                      wsReconnectCountRef.current * 2000
                    );
                  } else {
                    startBinanceRestFallback();
                  }
                },
                onError: () => {
                  if (!mountedRef.current || activeTierRef.current !== 1) return;
                  if (!streamHandleRef.current) {
                    startBinanceRestFallback();
                  }
                },
              });
              streamHandleRef.current = handle;
              syncAllKlineSubscriptions(handle);
            };

            attachBinanceWs();
            return;
          } catch (err) {
            recordProviderError(err, 'BINANCE');
          }
        }

        // ─── TIER 2: Bybit V5 Public Spot ───
        if (startFromTier <= 2 && isCooledDown('BYBIT')) {
          try {
            const [infoRes, tickerRes] = await Promise.all([
              bybitAdapter.fetchExchangeInfo(),
              bybitAdapter.fetchTickers(),
            ]);

            if (!mountedRef.current) return;
            clearActiveTransport();
            activeTierRef.current = 2;

            setAvailableCoins(infoRes.symbols);
            saveWarmCoins(infoRes.symbols);
            queueTickers(tickerRes.tickers, true);
            setMeasuredLatencyMs(tickerRes.rttMs || infoRes.rttMs || null);
            setActiveProvider('BYBIT');
            setConnectionState('BACKUP_EXCHANGE');

            restPollTimerRef.current = setInterval(async () => {
              if (!mountedRef.current || activeTierRef.current !== 2) return;
              try {
                const res = await bybitAdapter.fetchTickers();
                queueTickers(res.tickers, false);
                if (res.rttMs) setMeasuredLatencyMs(res.rttMs);
              } catch (pollErr) {
                recordProviderError(pollErr, 'BYBIT');
                establishBestProvider(3);
              }
            }, STREAM_TIMING.REST_POLL_MS);

            startRestKlinePoller((sym, intv, lim) =>
              bybitAdapter.fetchKlines(sym, intv, lim)
            );
            return;
          } catch (err) {
            recordProviderError(err, 'BYBIT');
          }
        }

        // ─── TIER 3: OKX V5 Public Spot ───
        if (startFromTier <= 3 && isCooledDown('OKX')) {
          try {
            const [infoRes, tickerRes] = await Promise.all([
              okxAdapter.fetchExchangeInfo(),
              okxAdapter.fetchTickers(),
            ]);

            if (!mountedRef.current) return;
            clearActiveTransport();
            activeTierRef.current = 3;

            setAvailableCoins(infoRes.symbols);
            saveWarmCoins(infoRes.symbols);
            queueTickers(tickerRes.tickers, true);
            setMeasuredLatencyMs(tickerRes.rttMs || infoRes.rttMs || null);
            setActiveProvider('OKX');
            setConnectionState('BACKUP_EXCHANGE');

            restPollTimerRef.current = setInterval(async () => {
              if (!mountedRef.current || activeTierRef.current !== 3) return;
              try {
                const res = await okxAdapter.fetchTickers();
                queueTickers(res.tickers, false);
                if (res.rttMs) setMeasuredLatencyMs(res.rttMs);
              } catch (pollErr) {
                recordProviderError(pollErr, 'OKX');
                establishBestProvider(4);
              }
            }, STREAM_TIMING.REST_POLL_MS);

            startRestKlinePoller((sym, intv, lim) =>
              okxAdapter.fetchKlines(sym, intv, lim)
            );
            return;
          } catch (err) {
            recordProviderError(err, 'OKX');
          }
        }

        // ─── TIER 4: Cached STALE or DISCONNECTED ───
        clearActiveTransport();
        activeTierRef.current = 4;
        setMeasuredLatencyMs(null);
        const hasCachedData = Object.keys(tickersMapRef.current).length > 0;
        if (hasCachedData) {
          setConnectionState('STALE');
          setActiveProvider('CACHED STALE');
        } else {
          setConnectionState('DISCONNECTED');
          setActiveProvider('OFFLINE');
        }
      } finally {
        switchingTierRef.current = false;
      }
    },
    [
      clearActiveTransport,
      handleIncomingKline,
      isCooledDown,
      queueTickers,
      recordProviderError,
      startRestKlinePoller,
      syncAllKlineSubscriptions,
    ]
  );

  // Initial mount & cleanup
  useEffect(() => {
    mountedRef.current = true;
    establishBestProvider(0);

    return () => {
      mountedRef.current = false;
      clearActiveTransport();
    };
  }, [establishBestProvider, clearActiveTransport]);

  // Background Health Promotion Probe + Real RTT Latency Refresh
  useEffect(() => {
    const probeInterval = setInterval(async () => {
      if (!mountedRef.current || switchingTierRef.current) return;

      const curTier = activeTierRef.current;

      // Always probe Tier-0 Backend if not currently on Tier-0 and not in cooldown
      if (curTier > 0 && isCooledDown('BACKEND')) {
        try {
          await backendAdapter.checkHealth();
          establishBestProvider(0);
          return;
        } catch (e) {
          // Backend still offline; stay on current active provider
        }
      }

      // If on Backup Exchange (Bybit/OKX) or Stale/Disconnected, probe Tier-1 Binance recovery
      if (curTier >= 2 && (isCooledDown('BINANCE') || isCooledDown('BINANCE_VISION'))) {
        try {
          await binanceSpotAdapter.ping(false);
          establishBestProvider(1);
          return;
        } catch (e) {
          // Stay on current backup provider
        }
      }
    }, STREAM_TIMING.HEALTH_PROBE_MS);

    const latencyInterval = setInterval(async () => {
      if (!mountedRef.current || activeTierRef.current !== 1) return;
      try {
        const { rttMs } = await binanceSpotAdapter.ping(preferVisionRef.current);
        if (mountedRef.current && rttMs > 0) {
          setMeasuredLatencyMs(rttMs);
        }
      } catch (e) {
        // ignore transient ping error
      }
    }, STREAM_TIMING.LATENCY_PING_MS);

    return () => {
      clearInterval(probeInterval);
      clearInterval(latencyInterval);
    };
  }, [establishBestProvider, isCooledDown]);

  // Multi-provider cascading candle fetcher
  const fetchCandlesFromChain = useCallback(
    async (symbol, interval = '1h', limit = 500) => {
      const tier = activeTierRef.current;
      const chain = [];

      if (tier === 0) {
        chain.push(() => backendAdapter.fetchKlines(symbol, interval, limit));
      }
      if (isCooledDown('BINANCE') || isCooledDown('BINANCE_VISION')) {
        chain.push(() =>
          binanceSpotAdapter.fetchKlines(symbol, interval, limit, preferVisionRef.current)
        );
      }
      if (isCooledDown('BYBIT')) {
        chain.push(() => bybitAdapter.fetchKlines(symbol, interval, limit));
      }
      if (isCooledDown('OKX')) {
        chain.push(() => okxAdapter.fetchKlines(symbol, interval, limit));
      }
      // Ensure at least one direct attempt if all marked cooled down
      if (chain.length === 0) {
        chain.push(() => binanceSpotAdapter.fetchKlines(symbol, interval, limit, true));
      }

      let lastErr = null;
      for (const fn of chain) {
        try {
          const res = await fn();
          if (mountedRef.current && res?.rttMs) {
            setMeasuredLatencyMs(res.rttMs);
          }
          return res.candles;
        } catch (err) {
          recordProviderError(err);
          lastErr = err;
        }
      }
      throw lastErr || new Error(`Unable to fetch klines for ${symbol}`);
    },
    [isCooledDown, recordProviderError]
  );

  const fetchCandles = useCallback(
    async (symbol, interval = '1h', limit = 500, forceRefresh = false) => {
      if (!symbol) return [];
      return getOrFetchCandles(
        symbol,
        interval,
        limit,
        fetchCandlesFromChain,
        forceRefresh
      );
    },
    [fetchCandlesFromChain]
  );

  const fetchAnalysis = useCallback(
    async (symbol, interval = '1h', includeSeries = false, forceRefresh = false) => {
      if (!symbol) return null;
      const candles = await fetchCandles(symbol, interval, 500, forceRefresh);
      if (!candles || candles.length === 0) return null;
      return computeCachedAnalysis(symbol, interval, candles, includeSeries);
    },
    [fetchCandles]
  );

  const subscribeKline = useCallback((symbol, interval, callback) => {
    if (!symbol || !interval || typeof callback !== 'function') {
      return () => {};
    }
    const cleanSym = String(symbol).toUpperCase();
    const key = `${cleanSym}:${interval}`;

    let set = klineSubsRef.current.get(key);
    if (!set) {
      set = new Set();
      klineSubsRef.current.set(key, set);
      if (streamHandleRef.current) {
        streamHandleRef.current.subscribeKline(cleanSym, interval);
      }
    }
    set.add(callback);

    return () => {
      const existing = klineSubsRef.current.get(key);
      if (!existing) return;
      existing.delete(callback);
      if (existing.size === 0) {
        klineSubsRef.current.delete(key);
        if (streamHandleRef.current) {
          streamHandleRef.current.unsubscribeKline(cleanSym, interval);
        }
      }
    };
  }, []);

  const tickersList = useMemo(() => Object.values(tickersMap), [tickersMap]);

  const metaValue = useMemo(
    () => ({
      availableCoins,
      connectionState,
      activeProvider,
      measuredLatencyMs,
      fetchCandles,
      fetchAnalysis,
      subscribeKline,
    }),
    [
      availableCoins,
      connectionState,
      activeProvider,
      measuredLatencyMs,
      fetchCandles,
      fetchAnalysis,
      subscribeKline,
    ]
  );

  const contextValue = useMemo(
    () => ({
      availableCoins,
      tickersMap,
      tickersList,
      connectionState,
      activeProvider,
      measuredLatencyMs,
      lastUpdatedAt,
      fetchCandles,
      fetchAnalysis,
      subscribeKline,
    }),
    [
      availableCoins,
      tickersMap,
      tickersList,
      connectionState,
      activeProvider,
      measuredLatencyMs,
      lastUpdatedAt,
      fetchCandles,
      fetchAnalysis,
      subscribeKline,
    ]
  );

  return (
    <MarketStreamMetaContext.Provider value={metaValue}>
      <MarketStreamContext.Provider value={contextValue}>
        {children}
      </MarketStreamContext.Provider>
    </MarketStreamMetaContext.Provider>
  );
}

export function useMarketStreamMeta() {
  const ctx = useContext(MarketStreamMetaContext);
  if (!ctx) {
    throw new Error('useMarketStreamMeta must be used within a MarketStreamProvider');
  }
  return ctx;
}

export function useMarketStream() {
  const ctx = useContext(MarketStreamContext);
  if (!ctx) {
    throw new Error('useMarketStream must be used within a MarketStreamProvider');
  }
  return ctx;
}
