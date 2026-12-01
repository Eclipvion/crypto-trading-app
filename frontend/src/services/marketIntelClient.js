/**
 * Real Market Intelligence Service Client (marketIntelClient.js)
 *
 * Architecture:
 *   - Tier-0 Backend Gateway Mode (when /api/v1/health & /api/v1/intel/* are active):
 *       REST: GET /api/v1/intel/depth/:symbol
 *             GET /api/v1/intel/large-trades/:symbol?minValueUsdt=...
 *             GET /api/v1/intel/futures/:symbol
 *       WS:   Subscribes to `depth:<SYMBOL>` and `trades:<SYMBOL>` over backendAdapter's `/ws`
 *
 *   - Direct Browser Mode (automatic fallback when backend or intel route is offline):
 *       1. Order Book (`subscribeOrderBook`):
 *          Multiplexes `<symbol_lower>@depth@100ms` (Binance WS -> Binance Vision WS),
 *          buffers diff events, fetches `/api/v3/depth?symbol=<SYMBOL>&limit=50`
 *          (fallback `data-api.binance.vision` -> Bybit V5 -> OKX V5),
 *          drops `u <= lastUpdateId`, validates `U <= lastUpdateId + 1 <= u` and `U === prev_u + 1`
 *          (re-snapshotting automatically on sequence gap), and emits Top-20 synchronized ladder.
 *       2. Large Market Trades (`subscribeMarketTrades`):
 *          Seeds from `/api/v3/aggTrades?symbol=<SYMBOL>&limit=80` + streams `<symbol_lower>@aggTrade`
 *          (`m === true` -> 'SELL', `m === false` -> 'BUY'), labeled honestly as Large Market Trades.
 *       3. Public Futures Intelligence (`fetchFuturesIntel`):
 *          Queries `https://fapi.binance.com` (`premiumIndex`, `openInterest`,
 *          `globalLongShortAccountRatio`, `takerlongshortRatio`) with Bybit V5 linear perpetual
 *          fallback if `fapi` is blocked, returning explicit `{ available: false, reason }`
 *          per metric when unavailable or Spot-only.
 */
import { PROVIDER_CONFIG, fetchJsonWithMetrics } from './providers/providerConfig';
import { backendAdapter } from './providers/backendProvider';

const BINANCE_FAPI_BASE = 'https://fapi.binance.com';
const TOP_LEVELS = 20;
const MAX_TRADES_BUFFER = 200;
const BOOK_EMIT_THROTTLE_MS = 160;
const RESNAPSHOT_COOLDOWN_MS = 1600;
const BACKEND_INTEL_COOLDOWN_MS = 25000;
const FUTURES_CACHE_TTL_MS = 8000;

let backendIntelBlockedUntil = 0;
let lastHealthCheckAt = 0;
let lastHealthOk = false;

async function checkBackendIntelReady() {
  if (Date.now() < backendIntelBlockedUntil) return false;
  if (backendAdapter.isStreamConnected()) {
    lastHealthOk = true;
    lastHealthCheckAt = Date.now();
    return true;
  }
  if (Date.now() - lastHealthCheckAt < 12000) {
    return lastHealthOk;
  }
  try {
    await backendAdapter.checkHealth();
    lastHealthOk = true;
    lastHealthCheckAt = Date.now();
    return true;
  } catch (e) {
    lastHealthOk = false;
    lastHealthCheckAt = Date.now();
    return false;
  }
}

function markBackendIntelUnavailable() {
  backendIntelBlockedUntil = Date.now() + BACKEND_INTEL_COOLDOWN_MS;
}

function toOkxInstId(symbol) {
  const s = String(symbol).toUpperCase();
  if (s.includes('-')) return s;
  if (s.endsWith('USDT')) return `${s.slice(0, -4)}-USDT`;
  return `${s}-USDT`;
}

async function fetchBinanceSpotRest(path) {
  const endpoints = [
    { base: PROVIDER_CONFIG.binance.restBase, id: 'BINANCE', label: 'BINANCE SPOT' },
    { base: PROVIDER_CONFIG.binanceVision.restBase, id: 'BINANCE_VISION', label: 'BINANCE VISION' },
  ];
  let lastErr = null;
  for (const ep of endpoints) {
    try {
      const { data, rttMs } = await fetchJsonWithMetrics(`${ep.base}${path}`, {
        providerId: ep.id,
        timeoutMs: 6500,
      });
      return { data, rttMs, providerId: ep.id, providerLabel: ep.label };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Binance Spot REST unreachable');
}

/* ═══════════════════════════════════════════════════════════════════════════
   SHARED MULTIPLEXED BINANCE / VISION INTEL WEBSOCKET HUB
   ═══════════════════════════════════════════════════════════════════════════ */
const directWsHub = (() => {
  let ws = null;
  let connecting = false;
  let useVision = false;
  let reqId = 1;
  let reconnectTimer = null;
  let providerLabel = 'BINANCE WS';
  // streamName -> Set<{ onData, onReconnect }>
  const streamSubs = new Map();

  function sendJson(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify(obj));
      } catch (e) {
        // ignore transient send error
      }
    }
  }

  function closeIfIdle() {
    if (streamSubs.size > 0) return;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (ws) {
      const target = ws;
      ws = null;
      connecting = false;
      try {
        target.close();
      } catch (e) {
        // ignore
      }
    }
  }

  function ensureConnected() {
    if (streamSubs.size === 0) return;
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    if (connecting) return;
    connecting = true;

    const endpoints = useVision
      ? [
          { base: PROVIDER_CONFIG.binanceVision.wsBase, label: 'BINANCE VISION WS', vision: true },
          { base: PROVIDER_CONFIG.binance.wsBase, label: 'BINANCE WS', vision: false },
        ]
      : [
          { base: PROVIDER_CONFIG.binance.wsBase, label: 'BINANCE WS', vision: false },
          { base: PROVIDER_CONFIG.binanceVision.wsBase, label: 'BINANCE VISION WS', vision: true },
        ];

    const tryEndpoint = (idx) => {
      if (streamSubs.size === 0) {
        connecting = false;
        return;
      }
      const ep = endpoints[idx];
      const initialStreams = Array.from(streamSubs.keys());
      const url =
        initialStreams.length > 0
          ? `${ep.base}?streams=${initialStreams.join('/')}`
          : ep.base;

      let opened = false;
      let socket;
      try {
        socket = new WebSocket(url);
      } catch (err) {
        if (idx + 1 < endpoints.length) {
          tryEndpoint(idx + 1);
        } else {
          connecting = false;
        }
        return;
      }

      ws = socket;

      socket.onopen = () => {
        opened = true;
        connecting = false;
        useVision = ep.vision;
        providerLabel = ep.label;

        // Subscribe any streams added while socket was handshaking
        const currentStreams = Array.from(streamSubs.keys());
        const missing = currentStreams.filter((s) => !initialStreams.includes(s));
        if (missing.length > 0) {
          sendJson({ method: 'SUBSCRIBE', params: missing, id: reqId++ });
        }

        // Notify subscribers of fresh socket open so order books can verify/resync
        streamSubs.forEach((listeners) => {
          listeners.forEach((sub) => {
            if (sub.onOpen) {
              try {
                sub.onOpen(providerLabel);
              } catch (e) {
                // ignore
              }
            }
          });
        });
      };

      socket.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (!msg || msg.result !== undefined) return;
          const streamName = msg.stream || '';
          const data = msg.data ?? msg;

          if (streamName && streamSubs.has(streamName)) {
            const set = streamSubs.get(streamName);
            set.forEach((sub) => {
              try {
                sub.onData(data, providerLabel);
              } catch (e) {
                // ignore
              }
            });
            return;
          }

          // Fallback match by event payload when single stream frame arrives
          if (data && data.s) {
            const symLower = String(data.s).toLowerCase();
            if (data.e === 'depthUpdate') {
              const key = `${symLower}@depth@100ms`;
              streamSubs.get(key)?.forEach((sub) => sub.onData(data, providerLabel));
            } else if (data.e === 'aggTrade') {
              const key = `${symLower}@aggTrade`;
              streamSubs.get(key)?.forEach((sub) => sub.onData(data, providerLabel));
            }
          }
        } catch (err) {
          // ignore malformed frame
        }
      };

      socket.onerror = () => {
        if (!opened && idx + 1 < endpoints.length) {
          try {
            socket.close();
          } catch (e) {
            // ignore
          }
          tryEndpoint(idx + 1);
        }
      };

      socket.onclose = () => {
        if (ws === socket) {
          ws = null;
          connecting = false;
        }
        if (!opened && idx + 1 < endpoints.length) {
          tryEndpoint(idx + 1);
          return;
        }
        if (streamSubs.size > 0) {
          if (reconnectTimer) clearTimeout(reconnectTimer);
          reconnectTimer = setTimeout(() => {
            ensureConnected();
          }, 2200);
        }
      };
    };

    tryEndpoint(0);
  }

  return {
    subscribe(streamName, handlers) {
      let set = streamSubs.get(streamName);
      const isFirst = !set || set.size === 0;
      if (!set) {
        set = new Set();
        streamSubs.set(streamName, set);
      }
      set.add(handlers);

      if (ws && ws.readyState === WebSocket.OPEN) {
        if (isFirst) {
          sendJson({ method: 'SUBSCRIBE', params: [streamName], id: reqId++ });
        }
        if (handlers.onOpen) {
          setTimeout(() => handlers.onOpen(providerLabel), 0);
        }
      } else {
        ensureConnected();
      }

      return () => {
        const existing = streamSubs.get(streamName);
        if (!existing) return;
        existing.delete(handlers);
        if (existing.size === 0) {
          streamSubs.delete(streamName);
          if (ws && ws.readyState === WebSocket.OPEN) {
            sendJson({ method: 'UNSUBSCRIBE', params: [streamName], id: reqId++ });
          }
          closeIfIdle();
        }
      };
    },
    getProviderLabel: () => providerLabel,
  };
})();

/* ═══════════════════════════════════════════════════════════════════════════
   1. ORDER BOOK SYNCHRONIZATION & NORMALIZATION
   ═══════════════════════════════════════════════════════════════════════════ */
function buildOrderBookPayload({
  symbol,
  rawBids,
  rawAsks,
  synced = true,
  sequenceValidated = true,
  lastUpdateId = null,
  gapResyncs = 0,
  source = 'BINANCE WS',
  updatedAt = Date.now(),
}) {
  const normLevel = (entry) => {
    if (!entry) return null;
    const price = Array.isArray(entry) ? Number(entry[0]) : Number(entry.price ?? entry.p);
    const qty = Array.isArray(entry) ? Number(entry[1]) : Number(entry.qty ?? entry.quantity ?? entry.size ?? entry.q);
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(qty) || qty <= 0) return null;
    return { price, qty };
  };

  const sortedBids = (rawBids || [])
    .map(normLevel)
    .filter(Boolean)
    .sort((a, b) => b.price - a.price)
    .slice(0, TOP_LEVELS);

  const sortedAsks = (rawAsks || [])
    .map(normLevel)
    .filter(Boolean)
    .sort((a, b) => a.price - b.price)
    .slice(0, TOP_LEVELS);

  let cumBidQty = 0;
  let cumBidUsdt = 0;
  const bids = sortedBids.map((lvl) => {
    const totalUsdt = lvl.price * lvl.qty;
    cumBidQty += lvl.qty;
    cumBidUsdt += totalUsdt;
    return {
      price: lvl.price,
      qty: lvl.qty,
      totalUsdt,
      cumQty: cumBidQty,
      cumUsdt: cumBidUsdt,
    };
  });

  let cumAskQty = 0;
  let cumAskUsdt = 0;
  const asks = sortedAsks.map((lvl) => {
    const totalUsdt = lvl.price * lvl.qty;
    cumAskQty += lvl.qty;
    cumAskUsdt += totalUsdt;
    return {
      price: lvl.price,
      qty: lvl.qty,
      totalUsdt,
      cumQty: cumAskQty,
      cumUsdt: cumAskUsdt,
    };
  });

  const bestBid = bids.length > 0 ? bids[0].price : null;
  const bestAsk = asks.length > 0 ? asks[0].price : null;
  const midPrice = bestBid !== null && bestAsk !== null ? (bestBid + bestAsk) / 2 : bestBid ?? bestAsk ?? null;
  const spreadUsd =
    bestBid !== null && bestAsk !== null ? Math.max(0, bestAsk - bestBid) : null;
  const spreadBps =
    spreadUsd !== null && midPrice && midPrice > 0 ? (spreadUsd / midPrice) * 10000 : null;

  const totalCombinedUsdt = cumBidUsdt + cumAskUsdt;
  const bidSharePct = totalCombinedUsdt > 0 ? (cumBidUsdt / totalCombinedUsdt) * 100 : 50;
  const askSharePct = totalCombinedUsdt > 0 ? 100 - bidSharePct : 50;
  const imbalancePct =
    totalCombinedUsdt > 0 ? ((cumBidUsdt - cumAskUsdt) / totalCombinedUsdt) * 100 : 0;

  return {
    symbol: String(symbol).toUpperCase(),
    bids,
    asks,
    bestBid,
    bestAsk,
    midPrice,
    spreadUsd,
    spreadBps,
    totalBidUsdt: cumBidUsdt,
    totalAskUsdt: cumAskUsdt,
    bidSharePct,
    askSharePct,
    imbalancePct,
    synced: Boolean(synced),
    sequenceValidated: Boolean(sequenceValidated),
    lastUpdateId,
    gapResyncs,
    source,
    updatedAt: Number(updatedAt) || Date.now(),
  };
}

function normalizeBackendDepthResponse(symbol, raw) {
  if (!raw) return null;
  const payload = raw.data || raw;
  const bids = payload.bids || payload.b || [];
  const asks = payload.asks || payload.a || [];
  if (!Array.isArray(bids) && !Array.isArray(asks)) return null;
  return buildOrderBookPayload({
    symbol,
    rawBids: bids,
    rawAsks: asks,
    synced: payload.synced !== undefined ? Boolean(payload.synced) : true,
    sequenceValidated:
      payload.sequenceValidated !== undefined ? Boolean(payload.sequenceValidated) : true,
    lastUpdateId: payload.lastUpdateId ?? null,
    gapResyncs: payload.gapResyncs ?? 0,
    source: payload.source
      ? String(payload.source).includes('BACKEND')
        ? payload.source
        : `BACKEND • ${payload.source}`
      : 'BACKEND GATEWAY',
    updatedAt: payload.updatedAt || payload.ts || Date.now(),
  });
}

async function fetchFallbackSpotDepth(symbol) {
  const cleanSym = encodeURIComponent(String(symbol).toUpperCase());
  // Try Bybit V5 Spot Orderbook
  try {
    const url = `${PROVIDER_CONFIG.bybit.restBase}/v5/market/orderbook?category=spot&symbol=${cleanSym}&limit=50`;
    const { data } = await fetchJsonWithMetrics(url, { providerId: 'BYBIT', timeoutMs: 6500 });
    const res = data?.result;
    if (res && Array.isArray(res.b) && Array.isArray(res.a) && (res.b.length > 0 || res.a.length > 0)) {
      return buildOrderBookPayload({
        symbol,
        rawBids: res.b,
        rawAsks: res.a,
        synced: true,
        sequenceValidated: false,
        lastUpdateId: res.u || null,
        source: 'BYBIT V5 SPOT',
        updatedAt: Number(res.ts || data?.time) || Date.now(),
      });
    }
  } catch (e) {
    // continue to OKX V5
  }

  // Try OKX V5 Spot Orderbook
  const instId = encodeURIComponent(toOkxInstId(symbol));
  const okxUrl = `${PROVIDER_CONFIG.okx.restBase}/api/v5/market/books?instId=${instId}&sz=50`;
  const { data } = await fetchJsonWithMetrics(okxUrl, { providerId: 'OKX', timeoutMs: 6500 });
  const book = Array.isArray(data?.data) ? data.data[0] : null;
  if (!book || (!Array.isArray(book.bids) && !Array.isArray(book.asks))) {
    throw new Error(`Unable to load order book for ${symbol}`);
  }
  return buildOrderBookPayload({
    symbol,
    rawBids: book.bids,
    rawAsks: book.asks,
    synced: true,
    sequenceValidated: false,
    lastUpdateId: book.seqId || null,
    source: 'OKX V5 SPOT',
    updatedAt: Number(book.ts) || Date.now(),
  });
}

const activeOrderBookFeeds = new Map();

function createOrderBookFeed(symbol) {
  const symUpper = String(symbol).toUpperCase();
  const symLower = symUpper.toLowerCase();
  const listeners = new Set();

  let latestSnapshot = null;
  let destroyed = false;
  let cleanupTransport = null;
  let emitTimer = null;
  let dirty = false;

  const notifyAll = (book) => {
    latestSnapshot = book;
    listeners.forEach((cb) => {
      try {
        cb(book);
      } catch (e) {
        // ignore listener error
      }
    });
  };

  const startDirectMode = () => {
    if (destroyed) return;
    if (cleanupTransport) {
      cleanupTransport();
      cleanupTransport = null;
    }

    const bidsMap = new Map();
    const asksMap = new Map();
    let lastUpdateId = 0;
    let prevU = null;
    let synced = false;
    let snapshotInFlight = false;
    let lastSnapshotAttemptAt = 0;
    let gapResyncs = 0;
    let wsSourceLabel = 'BINANCE WS';
    let lastEventTs = Date.now();
    let eventBuffer = [];
    let pollFallbackTimer = null;
    let unsubWs = null;

    const applySideLevels = (map, levels) => {
      if (!Array.isArray(levels)) return;
      for (let i = 0; i < levels.length; i++) {
        const entry = levels[i];
        const p = Number(entry[0]);
        const q = Number(entry[1]);
        if (!Number.isFinite(p) || p <= 0 || !Number.isFinite(q)) continue;
        if (q === 0) {
          map.delete(p);
        } else {
          map.set(p, q);
        }
      }
    };

    const emitCurrentMaps = (forceImmediate = false) => {
      if (destroyed) return;
      const fire = () => {
        dirty = false;
        emitTimer = null;
        if (destroyed || (bidsMap.size === 0 && asksMap.size === 0)) return;
        const rawBids = Array.from(bidsMap.entries());
        const rawAsks = Array.from(asksMap.entries());
        notifyAll(
          buildOrderBookPayload({
            symbol: symUpper,
            rawBids,
            rawAsks,
            synced,
            sequenceValidated: true,
            lastUpdateId,
            gapResyncs,
            source: wsSourceLabel,
            updatedAt: lastEventTs || Date.now(),
          })
        );
      };

      if (forceImmediate) {
        if (emitTimer) {
          clearTimeout(emitTimer);
          emitTimer = null;
        }
        fire();
        return;
      }

      dirty = true;
      if (!emitTimer) {
        emitTimer = setTimeout(() => {
          if (dirty) fire();
        }, BOOK_EMIT_THROTTLE_MS);
      }
    };

    const startRestFallbackLoop = async () => {
      if (destroyed) return;
      if (unsubWs) {
        unsubWs();
        unsubWs = null;
      }
      const pollOnce = async () => {
        if (destroyed) return;
        try {
          const snap = await fetchFallbackSpotDepth(symUpper);
          if (!destroyed && snap) notifyAll(snap);
        } catch (err) {
          if (!destroyed && !latestSnapshot) {
            notifyAll({
              symbol: symUpper,
              bids: [],
              asks: [],
              bestBid: null,
              bestAsk: null,
              midPrice: null,
              spreadUsd: null,
              spreadBps: null,
              totalBidUsdt: 0,
              totalAskUsdt: 0,
              bidSharePct: 50,
              askSharePct: 50,
              imbalancePct: 0,
              synced: false,
              sequenceValidated: false,
              lastUpdateId: null,
              gapResyncs,
              source: 'UNAVAILABLE',
              error: 'Order book feed unavailable across public exchanges.',
              updatedAt: Date.now(),
            });
          }
        }
      };
      await pollOnce();
      if (!destroyed) {
        pollFallbackTimer = setInterval(pollOnce, 2500);
      }
    };

    const requestSnapshot = async (isGapResync = false) => {
      if (destroyed || snapshotInFlight) return;
      const now = Date.now();
      const waitMs = Math.max(0, RESNAPSHOT_COOLDOWN_MS - (now - lastSnapshotAttemptAt));
      if (waitMs > 0) {
        setTimeout(() => requestSnapshot(isGapResync), waitMs);
        return;
      }

      snapshotInFlight = true;
      lastSnapshotAttemptAt = Date.now();
      if (isGapResync) {
        gapResyncs += 1;
      }

      try {
        const { data, providerLabel } = await fetchBinanceSpotRest(
          `/api/v3/depth?symbol=${encodeURIComponent(symUpper)}&limit=50`
        );
        if (destroyed) return;

        const snapId = Number(data?.lastUpdateId);
        if (!Number.isFinite(snapId) || !Array.isArray(data?.bids) || !Array.isArray(data?.asks)) {
          throw new Error('Malformed Binance depth snapshot');
        }

        bidsMap.clear();
        asksMap.clear();
        applySideLevels(bidsMap, data.bids);
        applySideLevels(asksMap, data.asks);
        lastUpdateId = snapId;
        prevU = null;
        if (!wsSourceLabel || wsSourceLabel === 'BINANCE WS') {
          wsSourceLabel = providerLabel.includes('VISION') ? 'BINANCE VISION' : 'BINANCE WS';
        }

        // Replay buffered diff events strictly per Binance local book specification:
        // 1. Drop any event where u <= lastUpdateId
        // 2. First processed event must have U <= lastUpdateId + 1 <= u
        // 3. Subsequent events must have U === prev_u + 1
        const pending = eventBuffer.filter((ev) => Number(ev.u) > lastUpdateId);
        eventBuffer = [];

        let gapDetected = false;
        for (let i = 0; i < pending.length; i++) {
          const ev = pending[i];
          const U = Number(ev.U);
          const u = Number(ev.u);
          if (prevU === null) {
            if (U > lastUpdateId + 1) {
              gapDetected = true;
              break;
            }
            if (U <= lastUpdateId + 1 && u >= lastUpdateId + 1) {
              applySideLevels(bidsMap, ev.b);
              applySideLevels(asksMap, ev.a);
              prevU = u;
              lastUpdateId = u;
              lastEventTs = Number(ev.E) || Date.now();
            }
          } else {
            if (u <= prevU) continue;
            if (U > prevU + 1) {
              gapDetected = true;
              break;
            }
            applySideLevels(bidsMap, ev.b);
            applySideLevels(asksMap, ev.a);
            prevU = u;
            lastUpdateId = u;
            lastEventTs = Number(ev.E) || Date.now();
          }
        }

        if (gapDetected) {
          synced = false;
          snapshotInFlight = false;
          requestSnapshot(true);
          return;
        }

        synced = true;
        snapshotInFlight = false;
        emitCurrentMaps(true);
      } catch (err) {
        snapshotInFlight = false;
        // Both Binance & Binance Vision REST failed -> switch to Bybit V5 / OKX V5 fallback
        startRestFallbackLoop();
      }
    };

    const handleDiffFrame = (ev, label) => {
      if (destroyed || !ev) return;
      if (label) wsSourceLabel = label;

      const U = Number(ev.U);
      const u = Number(ev.u);
      if (!Number.isFinite(U) || !Number.isFinite(u)) return;

      if (!synced || snapshotInFlight) {
        eventBuffer.push(ev);
        if (eventBuffer.length > 300) {
          eventBuffer.shift();
        }
        return;
      }

      if (prevU === null) {
        if (u <= lastUpdateId) return;
        if (U > lastUpdateId + 1) {
          // Sequence gap between REST snapshot and first WS diff -> resnapshot
          synced = false;
          eventBuffer = [ev];
          requestSnapshot(true);
          return;
        }
        applySideLevels(bidsMap, ev.b);
        applySideLevels(asksMap, ev.a);
        prevU = u;
        lastUpdateId = u;
        lastEventTs = Number(ev.E) || Date.now();
        emitCurrentMaps(false);
        return;
      }

      if (u <= prevU) return;
      if (U !== prevU + 1 && U > prevU + 1) {
        // Strict sequence gap -> resnapshot immediately
        synced = false;
        prevU = null;
        eventBuffer = [ev];
        requestSnapshot(true);
        return;
      }

      applySideLevels(bidsMap, ev.b);
      applySideLevels(asksMap, ev.a);
      prevU = u;
      lastUpdateId = u;
      lastEventTs = Number(ev.E) || Date.now();
      emitCurrentMaps(false);
    };

    unsubWs = directWsHub.subscribe(`${symLower}@depth@100ms`, {
      onData: handleDiffFrame,
      onOpen: (label) => {
        if (destroyed) return;
        wsSourceLabel = label || 'BINANCE WS';
        if (!synced && !snapshotInFlight) {
          requestSnapshot(false);
        }
      },
    });

    // Trigger snapshot fetch immediately while WS buffers initial diffs
    requestSnapshot(false);

    cleanupTransport = () => {
      if (unsubWs) {
        unsubWs();
        unsubWs = null;
      }
      if (pollFallbackTimer) {
        clearInterval(pollFallbackTimer);
        pollFallbackTimer = null;
      }
      if (emitTimer) {
        clearTimeout(emitTimer);
        emitTimer = null;
      }
    };
  };

  const init = async () => {
    const backendReady = await checkBackendIntelReady();
    if (destroyed) return;

    if (backendReady) {
      try {
        const { data } = await backendAdapter.fetchIntelDepth(symUpper, TOP_LEVELS);
        if (destroyed) return;
        const initialBook = normalizeBackendDepthResponse(symUpper, data);
        if (!initialBook || (initialBook.bids.length === 0 && initialBook.asks.length === 0)) {
          throw new Error('Empty backend depth response');
        }
        notifyAll(initialBook);

        const unsubBackend = backendAdapter.subscribeChannel(`depth:${symUpper}`, (msg) => {
          if (destroyed) return;
          const normalized = normalizeBackendDepthResponse(symUpper, msg.data || msg);
          if (normalized && (normalized.bids.length > 0 || normalized.asks.length > 0)) {
            notifyAll(normalized);
          }
        });

        cleanupTransport = () => {
          unsubBackend();
        };
        return;
      } catch (err) {
        markBackendIntelUnavailable();
      }
    }

    startDirectMode();
  };

  init();

  return {
    addListener(cb) {
      listeners.add(cb);
      if (latestSnapshot) {
        setTimeout(() => {
          if (!destroyed && listeners.has(cb)) cb(latestSnapshot);
        }, 0);
      }
      return () => {
        listeners.delete(cb);
        if (listeners.size === 0) {
          destroyed = true;
          activeOrderBookFeeds.delete(symUpper);
          if (cleanupTransport) cleanupTransport();
        }
      };
    },
  };
}

export function subscribeOrderBook(symbol, onUpdate) {
  if (!symbol || typeof onUpdate !== 'function') return () => {};
  const symUpper = String(symbol).toUpperCase();
  let feed = activeOrderBookFeeds.get(symUpper);
  if (!feed) {
    feed = createOrderBookFeed(symUpper);
    activeOrderBookFeeds.set(symUpper, feed);
  }
  return feed.addListener(onUpdate);
}

/* ═══════════════════════════════════════════════════════════════════════════
   2. LARGE MARKET TRADES STREAM & SEEDER
   ═══════════════════════════════════════════════════════════════════════════ */
function normalizeTradeItem(raw, defaultSource = 'BINANCE SPOT') {
  if (!raw) return null;
  const price = Number(raw.price ?? raw.p ?? raw.px);
  const qty = Number(raw.qty ?? raw.quantity ?? raw.q ?? raw.size ?? raw.sz);
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(qty) || qty <= 0) return null;

  let side = 'BUY';
  if (typeof raw.side === 'string') {
    side = raw.side.toUpperCase() === 'SELL' ? 'SELL' : 'BUY';
  } else if (typeof raw.m === 'boolean') {
    // Binance aggTrade: m === true means buyer was market maker -> aggressor was SELLER
    side = raw.m ? 'SELL' : 'BUY';
  } else if (typeof raw.isBuyerMaker === 'boolean') {
    side = raw.isBuyerMaker ? 'SELL' : 'BUY';
  }

  const timestamp = Number(raw.timestamp ?? raw.time ?? raw.T ?? raw.ts ?? raw.E) || Date.now();
  const id = String(
    raw.id ?? raw.aggTradeId ?? raw.a ?? raw.tradeId ?? `${timestamp}-${price}-${qty}-${side}`
  );
  const valueUsdt = Number.isFinite(Number(raw.valueUsdt)) ? Number(raw.valueUsdt) : price * qty;

  return {
    id,
    price,
    qty,
    valueUsdt,
    side,
    timestamp,
    source: raw.source || defaultSource,
  };
}

function mergeTradesList(existing, incoming) {
  const map = new Map();
  for (let i = 0; i < existing.length; i++) {
    const t = existing[i];
    if (t && t.id) map.set(t.id, t);
  }
  for (let i = 0; i < incoming.length; i++) {
    const t = incoming[i];
    if (t && t.id) map.set(t.id, t);
  }
  return Array.from(map.values())
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, MAX_TRADES_BUFFER);
}

async function fetchDirectSeedTrades(symbol) {
  const symUpper = String(symbol).toUpperCase();
  const cleanSym = encodeURIComponent(symUpper);

  // Primary: Binance / Binance Vision aggTrades
  try {
    const { data, providerLabel } = await fetchBinanceSpotRest(
      `/api/v3/aggTrades?symbol=${cleanSym}&limit=80`
    );
    if (Array.isArray(data)) {
      const trades = data
        .map((item) => normalizeTradeItem(item, providerLabel))
        .filter(Boolean)
        .sort((a, b) => b.timestamp - a.timestamp);
      return { trades, source: providerLabel, supportsWs: true };
    }
  } catch (e) {
    // fallback to Bybit V5
  }

  // Fallback 1: Bybit V5 recent-trade
  try {
    const url = `${PROVIDER_CONFIG.bybit.restBase}/v5/market/recent-trade?category=spot&symbol=${cleanSym}&limit=80`;
    const { data } = await fetchJsonWithMetrics(url, { providerId: 'BYBIT', timeoutMs: 6500 });
    const list = Array.isArray(data?.result?.list) ? data.result.list : [];
    const trades = list
      .map((item) =>
        normalizeTradeItem(
          {
            id: item.execId,
            price: item.price,
            qty: item.size,
            side: String(item.side).toUpperCase() === 'SELL' ? 'SELL' : 'BUY',
            timestamp: Number(item.time),
          },
          'BYBIT V5 SPOT'
        )
      )
      .filter(Boolean)
      .sort((a, b) => b.timestamp - a.timestamp);
    return { trades, source: 'BYBIT V5 SPOT', supportsWs: false };
  } catch (e) {
    // fallback to OKX V5
  }

  // Fallback 2: OKX V5 trades
  const instId = encodeURIComponent(toOkxInstId(symUpper));
  const okxUrl = `${PROVIDER_CONFIG.okx.restBase}/api/v5/market/trades?instId=${instId}&limit=80`;
  const { data } = await fetchJsonWithMetrics(okxUrl, { providerId: 'OKX', timeoutMs: 6500 });
  const list = Array.isArray(data?.data) ? data.data : [];
  const trades = list
    .map((item) =>
      normalizeTradeItem(
        {
          id: item.tradeId,
          price: item.px,
          qty: item.sz,
          side: String(item.side).toUpperCase() === 'SELL' ? 'SELL' : 'BUY',
          timestamp: Number(item.ts),
        },
        'OKX V5 SPOT'
      )
    )
    .filter(Boolean)
    .sort((a, b) => b.timestamp - a.timestamp);
  return { trades, source: 'OKX V5 SPOT', supportsWs: false };
}

const activeTradeFeeds = new Map();

function createMarketTradesFeed(symbol) {
  const symUpper = String(symbol).toUpperCase();
  const symLower = symUpper.toLowerCase();
  const listeners = new Set();

  let tradesBuffer = [];
  let sourceLabel = 'CONNECTING…';
  let updatedAt = Date.now();
  let isBackendMode = false;
  let hasLoadedOnce = false;
  let errorText = null;
  let destroyed = false;
  let cleanupTransport = null;
  let flushTimer = null;
  let pendingBatch = [];

  const buildPayload = () => ({
    symbol: symUpper,
    trades: tradesBuffer,
    source: sourceLabel,
    updatedAt,
    isBackendMode,
    loaded: hasLoadedOnce,
    error: errorText,
  });

  const emitAll = () => {
    const snap = buildPayload();
    listeners.forEach((cb) => {
      try {
        cb(snap);
      } catch (e) {
        // ignore
      }
    });
  };

  const queueTrade = (trade) => {
    if (!trade) return;
    pendingBatch.push(trade);
    if (!flushTimer) {
      flushTimer = setTimeout(() => {
        flushTimer = null;
        if (destroyed || pendingBatch.length === 0) return;
        const batch = pendingBatch;
        pendingBatch = [];
        tradesBuffer = mergeTradesList(tradesBuffer, batch);
        updatedAt = batch[batch.length - 1]?.timestamp || Date.now();
        hasLoadedOnce = true;
        errorText = null;
        emitAll();
      }, 180);
    }
  };

  const startDirectTrades = async () => {
    if (destroyed) return;
    isBackendMode = false;
    let pollTimer = null;
    let unsubWs = null;

    try {
      const seeded = await fetchDirectSeedTrades(symUpper);
      if (destroyed) return;
      tradesBuffer = seeded.trades;
      sourceLabel = seeded.source;
      updatedAt = Date.now();
      hasLoadedOnce = true;
      errorText = null;
      emitAll();

      if (seeded.supportsWs) {
        unsubWs = directWsHub.subscribe(`${symLower}@aggTrade`, {
          onData: (raw, wsLabel) => {
            if (destroyed) return;
            sourceLabel = wsLabel || sourceLabel;
            const norm = normalizeTradeItem(raw, sourceLabel);
            if (norm) queueTrade(norm);
          },
          onOpen: (wsLabel) => {
            if (!destroyed && wsLabel) sourceLabel = wsLabel;
          },
        });
      } else {
        pollTimer = setInterval(async () => {
          if (destroyed) return;
          try {
            const next = await fetchDirectSeedTrades(symUpper);
            if (!destroyed) {
              tradesBuffer = mergeTradesList(tradesBuffer, next.trades);
              sourceLabel = next.source;
              updatedAt = Date.now();
              emitAll();
            }
          } catch (e) {
            // keep existing buffer
          }
        }, 4500);
      }
    } catch (err) {
      if (destroyed) return;
      hasLoadedOnce = true;
      sourceLabel = 'UNAVAILABLE';
      errorText = 'Market trades feed unavailable across public exchanges.';
      emitAll();
    }

    cleanupTransport = () => {
      if (unsubWs) unsubWs();
      if (pollTimer) clearInterval(pollTimer);
      if (flushTimer) clearTimeout(flushTimer);
    };
  };

  const init = async () => {
    const backendReady = await checkBackendIntelReady();
    if (destroyed) return;

    if (backendReady) {
      try {
        const { data } = await backendAdapter.fetchIntelLargeTrades(symUpper, 0, 100);
        if (destroyed) return;
        const rawList = Array.isArray(data)
          ? data
          : Array.isArray(data?.trades)
          ? data.trades
          : [];
        isBackendMode = true;
        sourceLabel = data?.source
          ? String(data.source).includes('BACKEND')
            ? data.source
            : `BACKEND • ${data.source}`
          : 'BACKEND GATEWAY';
        tradesBuffer = rawList
          .map((t) => normalizeTradeItem(t, sourceLabel))
          .filter(Boolean)
          .sort((a, b) => b.timestamp - a.timestamp)
          .slice(0, MAX_TRADES_BUFFER);
        updatedAt = Number(data?.updatedAt) || Date.now();
        hasLoadedOnce = true;
        errorText = null;
        emitAll();

        const unsubBackend = backendAdapter.subscribeChannel(`trades:${symUpper}`, (msg) => {
          if (destroyed) return;
          const payload = msg.data ?? msg.trades ?? msg.trade ?? msg;
          const items = Array.isArray(payload) ? payload : [payload];
          items.forEach((it) => {
            const norm = normalizeTradeItem(it, sourceLabel);
            if (norm) queueTrade(norm);
          });
        });

        cleanupTransport = () => {
          unsubBackend();
          if (flushTimer) clearTimeout(flushTimer);
        };
        return;
      } catch (err) {
        markBackendIntelUnavailable();
      }
    }

    startDirectTrades();
  };

  init();

  return {
    addListener(cb) {
      listeners.add(cb);
      if (hasLoadedOnce) {
        setTimeout(() => {
          if (!destroyed && listeners.has(cb)) cb(buildPayload());
        }, 0);
      }
      return () => {
        listeners.delete(cb);
        if (listeners.size === 0) {
          destroyed = true;
          activeTradeFeeds.delete(symUpper);
          if (cleanupTransport) cleanupTransport();
        }
      };
    },
    async refreshWithBackendMinFilter(minValueUsdt) {
      if (!isBackendMode || destroyed) return;
      try {
        const { data } = await backendAdapter.fetchIntelLargeTrades(symUpper, minValueUsdt, 100);
        if (destroyed) return;
        const rawList = Array.isArray(data) ? data : Array.isArray(data?.trades) ? data.trades : [];
        const normalized = rawList.map((t) => normalizeTradeItem(t, sourceLabel)).filter(Boolean);
        tradesBuffer = mergeTradesList(tradesBuffer, normalized);
        updatedAt = Date.now();
        emitAll();
      } catch (e) {
        // keep buffered trades
      }
    },
  };
}

export function subscribeMarketTrades(symbol, onUpdate) {
  if (!symbol || typeof onUpdate !== 'function') return () => {};
  const symUpper = String(symbol).toUpperCase();
  let feed = activeTradeFeeds.get(symUpper);
  if (!feed) {
    feed = createMarketTradesFeed(symUpper);
    activeTradeFeeds.set(symUpper, feed);
  }
  return feed.addListener(onUpdate);
}

export function requestBackendFilteredTrades(symbol, minValueUsdt = 0) {
  const symUpper = String(symbol || '').toUpperCase();
  const feed = activeTradeFeeds.get(symUpper);
  if (feed && typeof feed.refreshWithBackendMinFilter === 'function') {
    feed.refreshWithBackendMinFilter(minValueUsdt);
  }
}

/* ═══════════════════════════════════════════════════════════════════════════
   3. PUBLIC FUTURES INTELLIGENCE (BINANCE FAPI -> BYBIT V5 LINEAR FALLBACK)
   ═══════════════════════════════════════════════════════════════════════════ */
function makeUnavailableMetric(reason) {
  return {
    available: false,
    reason: reason || 'Unavailable for this pair',
  };
}

function normalizeBackendFutures(symbol, raw) {
  if (!raw || typeof raw !== 'object') return null;
  const srcBase = raw.source
    ? String(raw.source).includes('BACKEND')
      ? raw.source
      : `BACKEND • ${raw.source}`
    : 'BACKEND • FUTURES';
  const ts = Number(raw.updatedAt || raw.ts) || Date.now();

  if (raw.available === false && !raw.markIndex && !raw.markPrice) {
    const reason = raw.reason || 'Spot-only pair (no perpetual futures contract)';
    return {
      symbol,
      available: false,
      isSpotOnly: Boolean(raw.isSpotOnly || /spot/i.test(reason)),
      source: srcBase,
      updatedAt: ts,
      markIndex: makeUnavailableMetric(reason),
      funding: makeUnavailableMetric(reason),
      openInterest: makeUnavailableMetric(reason),
      longShortAccountRatio: makeUnavailableMetric(reason),
      takerVolumeRatio: makeUnavailableMetric(reason),
    };
  }

  // Support either nested or flat backend payloads seamlessly
  const markPrice = Number(raw.markIndex?.markPrice ?? raw.markPrice);
  const indexPrice = Number(raw.markIndex?.indexPrice ?? raw.indexPrice);
  const markIndex =
    raw.markIndex?.available === false
      ? makeUnavailableMetric(raw.markIndex.reason)
      : Number.isFinite(markPrice) && markPrice > 0
      ? {
          available: true,
          markPrice,
          indexPrice: Number.isFinite(indexPrice) && indexPrice > 0 ? indexPrice : null,
          basisPct:
            Number.isFinite(indexPrice) && indexPrice > 0
              ? ((markPrice - indexPrice) / indexPrice) * 100
              : null,
          source: raw.markIndex?.source || srcBase,
          updatedAt: Number(raw.markIndex?.updatedAt) || ts,
        }
      : makeUnavailableMetric(raw.markIndex?.reason || 'Mark/Index unavailable');

  const fRate = Number(raw.funding?.fundingRate ?? raw.fundingRate ?? raw.lastFundingRate);
  const nextFundingTime = Number(raw.funding?.nextFundingTime ?? raw.nextFundingTime) || null;
  const funding =
    raw.funding?.available === false
      ? makeUnavailableMetric(raw.funding.reason)
      : Number.isFinite(fRate)
      ? {
          available: true,
          fundingRate: fRate,
          fundingRatePct: fRate * 100,
          nextFundingTime,
          source: raw.funding?.source || srcBase,
          updatedAt: Number(raw.funding?.updatedAt) || ts,
        }
      : makeUnavailableMetric(raw.funding?.reason || 'Funding rate unavailable');

  const oiCoins = Number(
    raw.openInterest?.openInterestCoins ??
      raw.openInterest?.openInterest ??
      (typeof raw.openInterest === 'number' || typeof raw.openInterest === 'string'
        ? raw.openInterest
        : NaN)
  );
  const oiUsdtRaw = Number(
    raw.openInterest?.openInterestUsdt ?? raw.openInterestUsdt ?? raw.openInterestValue
  );
  const oiUsdt = Number.isFinite(oiUsdtRaw) && oiUsdtRaw > 0
    ? oiUsdtRaw
    : Number.isFinite(oiCoins) && Number.isFinite(markPrice) && markPrice > 0
    ? oiCoins * markPrice
    : null;
  const openInterest =
    raw.openInterest?.available === false
      ? makeUnavailableMetric(raw.openInterest.reason)
      : Number.isFinite(oiCoins) && oiCoins >= 0
      ? {
          available: true,
          openInterestCoins: oiCoins,
          openInterestUsdt: oiUsdt,
          source: raw.openInterest?.source || srcBase,
          updatedAt: Number(raw.openInterest?.updatedAt) || ts,
        }
      : makeUnavailableMetric(raw.openInterest?.reason || 'Open interest unavailable');

  const lsNode = raw.longShortAccountRatio || raw.longShortRatio || null;
  const lsRatioVal = Number(
    typeof lsNode === 'object' && lsNode !== null
      ? lsNode.ratio ?? lsNode.longShortRatio
      : lsNode
  );
  const longPctRaw = Number(lsNode?.longPct ?? (lsNode?.longAccount !== undefined ? Number(lsNode.longAccount) * 100 : NaN));
  const shortPctRaw = Number(lsNode?.shortPct ?? (lsNode?.shortAccount !== undefined ? Number(lsNode.shortAccount) * 100 : NaN));
  const computedLongPct = Number.isFinite(longPctRaw)
    ? longPctRaw
    : Number.isFinite(lsRatioVal) && lsRatioVal > 0
    ? (lsRatioVal / (1 + lsRatioVal)) * 100
    : NaN;
  const longShortAccountRatio =
    lsNode?.available === false
      ? makeUnavailableMetric(lsNode.reason)
      : Number.isFinite(computedLongPct)
      ? {
          available: true,
          ratio: Number.isFinite(lsRatioVal)
            ? lsRatioVal
            : computedLongPct / Math.max(0.01, 100 - computedLongPct),
          longPct: computedLongPct,
          shortPct: Number.isFinite(shortPctRaw) ? shortPctRaw : Math.max(0, 100 - computedLongPct),
          period: lsNode?.period || '5m',
          source: lsNode?.source || srcBase,
          updatedAt: Number(lsNode?.updatedAt) || ts,
        }
      : makeUnavailableMetric(lsNode?.reason || 'Account L/S ratio unavailable');

  const tkNode = raw.takerVolumeRatio || raw.takerLongShortRatio || null;
  const tkRatioVal = Number(tkNode?.buySellRatio ?? tkNode?.ratio);
  const tkBuyVol = Number(tkNode?.buyVol);
  const tkSellVol = Number(tkNode?.sellVol);
  const tkTotalVol =
    Number.isFinite(tkBuyVol) && Number.isFinite(tkSellVol) ? tkBuyVol + tkSellVol : 0;
  const tkBuyPct =
    tkTotalVol > 0
      ? (tkBuyVol / tkTotalVol) * 100
      : Number.isFinite(tkRatioVal) && tkRatioVal > 0
      ? (tkRatioVal / (1 + tkRatioVal)) * 100
      : NaN;
  const takerVolumeRatio =
    tkNode?.available === false
      ? makeUnavailableMetric(tkNode.reason)
      : Number.isFinite(tkRatioVal) && tkRatioVal > 0
      ? {
          available: true,
          buySellRatio: tkRatioVal,
          buyVol: Number.isFinite(tkBuyVol) ? tkBuyVol : null,
          sellVol: Number.isFinite(tkSellVol) ? tkSellVol : null,
          buyPct: tkBuyPct,
          sellPct: Math.max(0, 100 - tkBuyPct),
          period: tkNode?.period || '5m',
          source: tkNode?.source || srcBase,
          updatedAt: Number(tkNode?.updatedAt) || ts,
        }
      : makeUnavailableMetric(tkNode?.reason || 'Taker volume ratio unavailable');

  const anyAvailable =
    markIndex.available ||
    funding.available ||
    openInterest.available ||
    longShortAccountRatio.available ||
    takerVolumeRatio.available;

  return {
    symbol,
    available: anyAvailable,
    isSpotOnly: Boolean(raw.isSpotOnly),
    source: srcBase,
    updatedAt: ts,
    markIndex,
    funding,
    openInterest,
    longShortAccountRatio,
    takerVolumeRatio,
  };
}

async function fetchBybitLinearFallback(symUpper, fallbackReasonPrefix = '') {
  const cleanSym = encodeURIComponent(symUpper);
  const tickerUrl = `${PROVIDER_CONFIG.bybit.restBase}/v5/market/tickers?category=linear&symbol=${cleanSym}`;
  const ratioUrl = `${PROVIDER_CONFIG.bybit.restBase}/v5/market/account-ratio?category=linear&symbol=${cleanSym}&period=5min&limit=1`;

  const [tickerSettled, ratioSettled] = await Promise.allSettled([
    fetchJsonWithMetrics(tickerUrl, { providerId: 'BYBIT_LINEAR', timeoutMs: 6500 }),
    fetchJsonWithMetrics(ratioUrl, { providerId: 'BYBIT_LINEAR', timeoutMs: 6500 }),
  ]);

  if (tickerSettled.status !== 'fulfilled') {
    const reason = fallbackReasonPrefix || 'Unavailable (Futures endpoints regionally restricted or offline)';
    return {
      symbol: symUpper,
      available: false,
      isSpotOnly: false,
      source: 'UNAVAILABLE',
      updatedAt: Date.now(),
      markIndex: makeUnavailableMetric(reason),
      funding: makeUnavailableMetric(reason),
      openInterest: makeUnavailableMetric(reason),
      longShortAccountRatio: makeUnavailableMetric(reason),
      takerVolumeRatio: makeUnavailableMetric(reason),
    };
  }

  const tData = tickerSettled.value.data;
  const item = Array.isArray(tData?.result?.list) ? tData.result.list[0] : null;
  const ts = Number(tData?.time) || Date.now();

  if (!item || String(item.symbol || '').toUpperCase() !== symUpper) {
    const spotReason = 'Spot-only pair (no linear perpetual contract listed)';
    return {
      symbol: symUpper,
      available: false,
      isSpotOnly: true,
      source: 'BYBIT V5 LINEAR',
      updatedAt: ts,
      markIndex: makeUnavailableMetric(spotReason),
      funding: makeUnavailableMetric(spotReason),
      openInterest: makeUnavailableMetric(spotReason),
      longShortAccountRatio: makeUnavailableMetric(spotReason),
      takerVolumeRatio: makeUnavailableMetric(spotReason),
    };
  }

  const markPrice = Number(item.markPrice);
  const indexPrice = Number(item.indexPrice);
  const fRate = item.fundingRate !== undefined && item.fundingRate !== '' ? Number(item.fundingRate) : NaN;
  const nextFundingTime = Number(item.nextFundingTime) || null;
  const oiCoins = Number(item.openInterest);
  const oiValue = Number(item.openInterestValue);

  const markIndex =
    Number.isFinite(markPrice) && markPrice > 0
      ? {
          available: true,
          markPrice,
          indexPrice: Number.isFinite(indexPrice) && indexPrice > 0 ? indexPrice : null,
          basisPct:
            Number.isFinite(indexPrice) && indexPrice > 0
              ? ((markPrice - indexPrice) / indexPrice) * 100
              : null,
          source: 'BYBIT V5 LINEAR',
          updatedAt: ts,
        }
      : makeUnavailableMetric('Mark/Index unavailable');

  const funding = Number.isFinite(fRate)
    ? {
        available: true,
        fundingRate: fRate,
        fundingRatePct: fRate * 100,
        nextFundingTime,
        source: 'BYBIT V5 LINEAR',
        updatedAt: ts,
      }
    : makeUnavailableMetric('Funding rate unavailable');

  const openInterest =
    Number.isFinite(oiCoins) && oiCoins >= 0
      ? {
          available: true,
          openInterestCoins: oiCoins,
          openInterestUsdt:
            Number.isFinite(oiValue) && oiValue > 0
              ? oiValue
              : Number.isFinite(markPrice)
              ? oiCoins * markPrice
              : null,
          source: 'BYBIT V5 LINEAR',
          updatedAt: ts,
        }
      : makeUnavailableMetric('Open interest unavailable');

  let longShortAccountRatio = makeUnavailableMetric('Account L/S ratio unavailable');
  if (ratioSettled.status === 'fulfilled') {
    const rList = ratioSettled.value.data?.result?.list;
    const rItem = Array.isArray(rList) ? rList[0] : null;
    if (rItem) {
      const buyRatio = Number(rItem.buyRatio);
      const sellRatio = Number(rItem.sellRatio);
      if (Number.isFinite(buyRatio) && Number.isFinite(sellRatio) && buyRatio + sellRatio > 0) {
        const longPct = buyRatio * 100;
        const shortPct = sellRatio * 100;
        longShortAccountRatio = {
          available: true,
          ratio: sellRatio > 0 ? buyRatio / sellRatio : buyRatio,
          longPct,
          shortPct,
          period: '5m',
          source: 'BYBIT V5 LINEAR',
          updatedAt: Number(rItem.timestamp) || ts,
        };
      }
    }
  }

  return {
    symbol: symUpper,
    available: markIndex.available || funding.available || openInterest.available,
    isSpotOnly: false,
    source: 'BYBIT V5 LINEAR',
    updatedAt: ts,
    markIndex,
    funding,
    openInterest,
    longShortAccountRatio,
    takerVolumeRatio: makeUnavailableMetric(
      'Unavailable on Bybit public fallback (Binance Futures restricted)'
    ),
  };
}

const futuresCache = new Map(); // symUpper -> { data, fetchedAt }
const futuresInflight = new Map(); // symUpper -> Promise

export async function fetchFuturesIntel(symbol, forceRefresh = false) {
  if (!symbol) return null;
  const symUpper = String(symbol).toUpperCase();

  const cached = futuresCache.get(symUpper);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < FUTURES_CACHE_TTL_MS) {
    return cached.data;
  }

  if (futuresInflight.has(symUpper)) {
    return futuresInflight.get(symUpper);
  }

  const reqPromise = (async () => {
    try {
      // 1. Tier-0 Backend Gateway if available
      const backendReady = await checkBackendIntelReady();
      if (backendReady) {
        try {
          const { data } = await backendAdapter.fetchIntelFutures(symUpper);
          const normalized = normalizeBackendFutures(symUpper, data);
          if (normalized) {
            futuresCache.set(symUpper, { data: normalized, fetchedAt: Date.now() });
            return normalized;
          }
        } catch (err) {
          markBackendIntelUnavailable();
        }
      }

      // 2. Direct Public Binance USD-M Futures (`fapi.binance.com`)
      const cleanSym = encodeURIComponent(symUpper);
      const [premRes, oiRes, lsRes, takerRes] = await Promise.allSettled([
        fetchJsonWithMetrics(`${BINANCE_FAPI_BASE}/fapi/v1/premiumIndex?symbol=${cleanSym}`, {
          providerId: 'BINANCE_FAPI',
          timeoutMs: 6500,
        }),
        fetchJsonWithMetrics(`${BINANCE_FAPI_BASE}/fapi/v1/openInterest?symbol=${cleanSym}`, {
          providerId: 'BINANCE_FAPI',
          timeoutMs: 6500,
        }),
        fetchJsonWithMetrics(
          `${BINANCE_FAPI_BASE}/futures/data/globalLongShortAccountRatio?symbol=${cleanSym}&period=5m&limit=1`,
          { providerId: 'BINANCE_FAPI', timeoutMs: 6500 }
        ),
        fetchJsonWithMetrics(
          `${BINANCE_FAPI_BASE}/futures/data/takerlongshortRatio?symbol=${cleanSym}&period=5m&limit=1`,
          { providerId: 'BINANCE_FAPI', timeoutMs: 6500 }
        ),
      ]);

      // Check if premiumIndex explicitly rejected symbol as Spot-only (HTTP 400) vs regional block (451/403/network)
      if (premRes.status === 'rejected') {
        const errStatus = premRes.reason?.status;
        if (errStatus === 400) {
          // Verify on Bybit Linear just in case Bybit lists a perp even if Binance doesn't
          const bybitCheck = await fetchBybitLinearFallback(symUpper);
          if (bybitCheck.available) {
            futuresCache.set(symUpper, { data: bybitCheck, fetchedAt: Date.now() });
            return bybitCheck;
          }
          const spotReason = 'Spot-only pair (no perpetual futures contract)';
          const spotResult = {
            symbol: symUpper,
            available: false,
            isSpotOnly: true,
            source: 'BINANCE FUTURES',
            updatedAt: Date.now(),
            markIndex: makeUnavailableMetric(spotReason),
            funding: makeUnavailableMetric(spotReason),
            openInterest: makeUnavailableMetric(spotReason),
            longShortAccountRatio: makeUnavailableMetric(spotReason),
            takerVolumeRatio: makeUnavailableMetric(spotReason),
          };
          futuresCache.set(symUpper, { data: spotResult, fetchedAt: Date.now() });
          return spotResult;
        }

        // Regional restriction / network error on fapi.binance.com -> fallback to Bybit V5 Linear
        const fallback = await fetchBybitLinearFallback(
          symUpper,
          errStatus === 451
            ? 'Regionally restricted (HTTP 451)'
            : 'Futures feed unreachable'
        );
        futuresCache.set(symUpper, { data: fallback, fetchedAt: Date.now() });
        return fallback;
      }

      const prem = premRes.value.data;
      const nowTs = Number(prem?.time) || Date.now();
      const markPrice = Number(prem?.markPrice);
      const indexPrice = Number(prem?.indexPrice);
      const fRate = prem?.lastFundingRate !== undefined ? Number(prem.lastFundingRate) : NaN;
      const nextFundingTime = Number(prem?.nextFundingTime) || null;

      const markIndex =
        Number.isFinite(markPrice) && markPrice > 0
          ? {
              available: true,
              markPrice,
              indexPrice: Number.isFinite(indexPrice) && indexPrice > 0 ? indexPrice : null,
              basisPct:
                Number.isFinite(indexPrice) && indexPrice > 0
                  ? ((markPrice - indexPrice) / indexPrice) * 100
                  : null,
              source: 'BINANCE FUTURES',
              updatedAt: nowTs,
            }
          : makeUnavailableMetric('Mark/Index unavailable');

      const funding = Number.isFinite(fRate)
        ? {
            available: true,
            fundingRate: fRate,
            fundingRatePct: fRate * 100,
            nextFundingTime,
            source: 'BINANCE FUTURES',
            updatedAt: nowTs,
          }
        : makeUnavailableMetric('Funding rate unavailable');

      let openInterest = makeUnavailableMetric('Open interest unavailable');
      if (oiRes.status === 'fulfilled' && oiRes.value.data) {
        const oiCoins = Number(oiRes.value.data.openInterest);
        if (Number.isFinite(oiCoins) && oiCoins >= 0) {
          openInterest = {
            available: true,
            openInterestCoins: oiCoins,
            openInterestUsdt:
              Number.isFinite(markPrice) && markPrice > 0 ? oiCoins * markPrice : null,
            source: 'BINANCE FUTURES',
            updatedAt: Number(oiRes.value.data.time) || nowTs,
          };
        }
      }

      let longShortAccountRatio = makeUnavailableMetric('Account L/S ratio unavailable');
      if (lsRes.status === 'fulfilled' && Array.isArray(lsRes.value.data) && lsRes.value.data[0]) {
        const row = lsRes.value.data[0];
        const ratio = Number(row.longShortRatio);
        const longAcc = Number(row.longAccount);
        const shortAcc = Number(row.shortAccount);
        if (Number.isFinite(ratio) && ratio > 0) {
          const longPct = Number.isFinite(longAcc) ? longAcc * 100 : (ratio / (1 + ratio)) * 100;
          const shortPct = Number.isFinite(shortAcc) ? shortAcc * 100 : Math.max(0, 100 - longPct);
          longShortAccountRatio = {
            available: true,
            ratio,
            longPct,
            shortPct,
            period: '5m',
            source: 'BINANCE FUTURES',
            updatedAt: Number(row.timestamp) || nowTs,
          };
        }
      }

      let takerVolumeRatio = makeUnavailableMetric('Taker buy/sell volume unavailable');
      if (
        takerRes.status === 'fulfilled' &&
        Array.isArray(takerRes.value.data) &&
        takerRes.value.data[0]
      ) {
        const row = takerRes.value.data[0];
        const buySellRatio = Number(row.buySellRatio);
        const buyVol = Number(row.buyVol);
        const sellVol = Number(row.sellVol);
        if (Number.isFinite(buySellRatio) && buySellRatio > 0) {
          const totalV =
            Number.isFinite(buyVol) && Number.isFinite(sellVol) && buyVol + sellVol > 0
              ? buyVol + sellVol
              : 0;
          const buyPct =
            totalV > 0 ? (buyVol / totalV) * 100 : (buySellRatio / (1 + buySellRatio)) * 100;
          takerVolumeRatio = {
            available: true,
            buySellRatio,
            buyVol: Number.isFinite(buyVol) ? buyVol : null,
            sellVol: Number.isFinite(sellVol) ? sellVol : null,
            buyPct,
            sellPct: Math.max(0, 100 - buyPct),
            period: '5m',
            source: 'BINANCE FUTURES',
            updatedAt: Number(row.timestamp) || nowTs,
          };
        }
      }

      const result = {
        symbol: symUpper,
        available:
          markIndex.available ||
          funding.available ||
          openInterest.available ||
          longShortAccountRatio.available ||
          takerVolumeRatio.available,
        isSpotOnly: false,
        source: 'BINANCE FUTURES',
        updatedAt: nowTs,
        markIndex,
        funding,
        openInterest,
        longShortAccountRatio,
        takerVolumeRatio,
      };
      futuresCache.set(symUpper, { data: result, fetchedAt: Date.now() });
      return result;
    } finally {
      futuresInflight.delete(symUpper);
    }
  })();

  futuresInflight.set(symUpper, reqPromise);
  return reqPromise;
}
