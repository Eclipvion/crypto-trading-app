const { WebSocketServer, WebSocket } = require('ws');
const env = require('../config/env');
const { normalizeSymbol, normalizeInterval } = require('../providers/providerUtils');
const { createDepthSyncService } = require('../services/depthSync.service');
const { createTradesBufferService } = require('../services/tradesBuffer.service');
const { isRequestAuthorized } = require('../middleware/security');

const MAX_BUFFERED_BYTES = 1024 * 1024; // 1 MB backpressure threshold
const DEFAULT_INTEL_BATCH_MS = 250;

function safeSend(ws, serializedPayload) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  if (ws.bufferedAmount > MAX_BUFFERED_BYTES) return false;
  try {
    ws.send(serializedPayload);
    return true;
  } catch (_err) {
    return false;
  }
}

function parseKlineChannel(rawChannel) {
  if (typeof rawChannel !== 'string' || !rawChannel.startsWith('kline:')) return null;
  const parts = rawChannel.split(':');
  if (parts.length < 3) return null;
  const symbol = normalizeSymbol(parts[1]);
  const interval = normalizeInterval(parts[2]);
  if (!symbol || !interval) return null;
  return {
    symbol,
    interval,
    key: `${symbol}:${interval}`,
    canonicalChannel: `kline:${symbol}:${interval}`,
  };
}

function parseDepthChannel(rawChannel) {
  if (typeof rawChannel !== 'string' || !rawChannel.startsWith('depth:')) return null;
  const parts = rawChannel.split(':');
  if (parts.length < 2 || !parts[1]) return null;
  const symbol = normalizeSymbol(parts[1]);
  if (!symbol) return null;
  return {
    symbol,
    canonicalChannel: `depth:${symbol}`,
  };
}

function parseTradesChannel(rawChannel) {
  if (typeof rawChannel !== 'string' || !rawChannel.startsWith('trades:')) return null;
  const parts = rawChannel.split(':');
  if (parts.length < 2 || !parts[1]) return null;
  const symbol = normalizeSymbol(parts[1]);
  if (!symbol) return null;
  return {
    symbol,
    canonicalChannel: `trades:${symbol}`,
  };
}

function createClientHub({
  server,
  upstreamManager,
  depthSyncService: externalDepthSync,
  tradesBufferService: externalTradesBuffer,
  paperTradeEngine = null,
  alertPushService = null,
  authService = null,
  path = '/ws',
  batchIntervalMs = env.TICKER_BATCH_INTERVAL_MS,
  intelBatchIntervalMs = DEFAULT_INTEL_BATCH_MS,
  maxClients = env.WS_MAX_CLIENTS,
  apiToken = env.API_TOKEN,
  requireApiToken = env.REQUIRE_API_TOKEN,
}) {
  const wss = new WebSocketServer({ server, path });
  const clients = new Set();
  const effectiveMaxClients = Math.max(1, Number(maxClients) || 100);
  const pendingTickerDeltas = new Map();
  const pendingDepthUpdates = new Map(); // symbol -> formatted order book
  const pendingTradeBatches = new Map(); // symbol -> trade[]

  const ownsDepthSync = !externalDepthSync;
  const ownsTradesBuffer = !externalTradesBuffer;
  const depthSyncService =
    externalDepthSync || createDepthSyncService({ upstreamManager });
  const tradesBufferService =
    externalTradesBuffer || createTradesBufferService({ upstreamManager });

  const onTickers = (tickers) => {
    if (!Array.isArray(tickers) || tickers.length === 0) return;
    for (const t of tickers) {
      if (t && t.symbol) {
        pendingTickerDeltas.set(t.symbol, t);
      }
    }
  };

  const onKline = ({ symbol, interval, kline, source, updatedAt }) => {
    const normSym = normalizeSymbol(symbol);
    const normIntv = normalizeInterval(interval);
    const channel = `kline:${normSym}:${normIntv}`;
    let serialized = null;

    for (const client of clients) {
      if (client.readyState !== WebSocket.OPEN) continue;
      if (!client._channels || !client._channels.has(channel)) continue;
      if (serialized === null) {
        serialized = JSON.stringify({
          type: 'kline',
          channel,
          symbol: normSym,
          interval: normIntv,
          data: kline,
          kline,
          source: source || upstreamManager.activeProvider,
          ts: updatedAt || Date.now(),
        });
      }
      safeSend(client, serialized);
    }
  };

  const onStatus = (health) => {
    let serialized = null;
    for (const client of clients) {
      if (client.readyState !== WebSocket.OPEN) continue;
      if (!client._channels || !client._channels.has('status:provider')) continue;
      if (serialized === null) {
        serialized = JSON.stringify({
          type: 'status:provider',
          channel: 'status:provider',
          data: health,
          ts: Date.now(),
        });
      }
      safeSend(client, serialized);
    }
  };

  const onDepth = (book) => {
    if (!book || !book.symbol) return;
    pendingDepthUpdates.set(book.symbol, book);
  };

  const onTrade = ({ symbol, trade }) => {
    if (!symbol || !trade) return;
    let batch = pendingTradeBatches.get(symbol);
    if (!batch) {
      batch = [];
      pendingTradeBatches.set(symbol, batch);
    }
    batch.push(trade);
    if (batch.length > 200) {
      batch.splice(0, batch.length - 200);
    }
  };

  const onPortfolioEvent = (eventPayload) => {
    const targetUserId = String(eventPayload?.userId || 'default').trim() || 'default';
    let serialized = null;
    for (const client of clients) {
      if (client.readyState !== WebSocket.OPEN) continue;
      if (!client._channels || !client._channels.has('portfolio:events')) continue;
      if ((client._userId || 'default') !== targetUserId) continue;
      if (serialized === null) {
        serialized = JSON.stringify({
          type: 'portfolio:event',
          channel: 'portfolio:events',
          eventType: eventPayload?.eventType || 'portfolio:event',
          data: eventPayload,
          ts: eventPayload?.ts || Date.now(),
        });
      }
      safeSend(client, serialized);
    }
  };

  const onAlertTriggered = (payload) => {
    const targetUserId = String(payload?.userId || 'default').trim() || 'default';
    let serialized = null;
    for (const client of clients) {
      if (client.readyState !== WebSocket.OPEN) continue;
      if (!client._channels || !client._channels.has('alerts:events')) continue;
      if ((client._userId || 'default') !== targetUserId) continue;
      if (serialized === null) {
        serialized = JSON.stringify({
          type: 'alert:triggered',
          channel: 'alerts:events',
          data: payload,
          ts: payload?.triggeredAt || Date.now(),
        });
      }
      safeSend(client, serialized);
    }
  };

  upstreamManager.on('tickers', onTickers);
  upstreamManager.on('kline', onKline);
  upstreamManager.on('status', onStatus);
  depthSyncService.on('depth', onDepth);
  tradesBufferService.on('trade', onTrade);
  if (paperTradeEngine && typeof paperTradeEngine.on === 'function') {
    paperTradeEngine.on('portfolio:event', onPortfolioEvent);
  }
  if (alertPushService && typeof alertPushService.on === 'function') {
    alertPushService.on('alert:triggered', onAlertTriggered);
  }

  const batchTimer = setInterval(() => {
    if (pendingTickerDeltas.size === 0) return;
    const deltas = Array.from(pendingTickerDeltas.values());
    pendingTickerDeltas.clear();

    let serialized = null;
    for (const client of clients) {
      if (client.readyState !== WebSocket.OPEN) continue;
      if (!client._channels || !client._channels.has('tickers:all')) continue;
      if (serialized === null) {
        serialized = JSON.stringify({
          type: 'tickers:delta',
          channel: 'tickers:all',
          data: deltas,
          ts: Date.now(),
        });
      }
      safeSend(client, serialized);
    }
  }, batchIntervalMs);
  batchTimer.unref();

  const intelBatchTimer = setInterval(() => {
    if (pendingDepthUpdates.size > 0) {
      const depthEntries = Array.from(pendingDepthUpdates.entries());
      pendingDepthUpdates.clear();

      for (const [symbol, book] of depthEntries) {
        const channel = `depth:${symbol}`;
        let serialized = null;
        for (const client of clients) {
          if (client.readyState !== WebSocket.OPEN) continue;
          if (!client._channels || !client._channels.has(channel)) continue;
          if (serialized === null) {
            serialized = JSON.stringify({
              type: 'depth',
              channel,
              symbol,
              data: book,
              depth: book,
              source: book.source,
              ts: book.updatedAt || Date.now(),
            });
          }
          safeSend(client, serialized);
        }
      }
    }

    if (pendingTradeBatches.size > 0) {
      const tradeEntries = Array.from(pendingTradeBatches.entries());
      pendingTradeBatches.clear();

      for (const [symbol, batch] of tradeEntries) {
        if (batch.length === 0) continue;
        const channel = `trades:${symbol}`;
        const ordered = batch.slice().reverse();
        const largeTrades = ordered.filter((t) => t.isLarge);
        let serialized = null;

        for (const client of clients) {
          if (client.readyState !== WebSocket.OPEN) continue;
          if (!client._channels || !client._channels.has(channel)) continue;
          if (serialized === null) {
            serialized = JSON.stringify({
              type: 'trades:delta',
              channel,
              symbol,
              data: ordered,
              trades: ordered,
              largeTrades,
              ts: Date.now(),
            });
          }
          safeSend(client, serialized);
        }
      }
    }
  }, intelBatchIntervalMs);
  intelBatchTimer.unref();

  function cleanupClientSubscriptions(ws) {
    if (ws._klineKeys) {
      for (const key of ws._klineKeys) {
        const [sym, intv] = key.split(':');
        if (sym && intv) {
          upstreamManager.unsubscribeSymbolKline(sym, intv);
        }
      }
      ws._klineKeys.clear();
    }

    if (ws._depthSymbols) {
      for (const sym of ws._depthSymbols) {
        depthSyncService.unsubscribe(sym);
      }
      ws._depthSymbols.clear();
    }

    if (ws._tradeSymbols) {
      for (const sym of ws._tradeSymbols) {
        tradesBufferService.unsubscribe(sym);
      }
      ws._tradeSymbols.clear();
    }

    if (ws._channels) ws._channels.clear();
  }

  wss.on('connection', (ws, req) => {
    ws.on('error', () => {});

    if (
      !isRequestAuthorized(req, {
        apiToken,
        requireToken: requireApiToken,
        allowQuery: true,
      })
    ) {
      safeSend(
        ws,
        JSON.stringify({
          type: 'error',
          error: 'Unauthorized: valid API token required.',
          ts: Date.now(),
        })
      );
      try {
        ws.close(1008, 'Unauthorized');
      } catch (_err) {}
      return;
    }

    if (clients.size >= effectiveMaxClients) {
      try {
        ws.close(1013, 'Try Again Later');
      } catch (_err) {}
      return;
    }

    ws._channels = new Set();
    ws._klineKeys = new Set();
    ws._depthSymbols = new Set();
    ws._tradeSymbols = new Set();
    ws._userId = 'default';

    if (authService && req?.url) {
      try {
        const parsedUrl = new URL(req.url, 'http://localhost');
        const qSession =
          parsedUrl.searchParams.get('sessionToken') ||
          req.headers?.['x-session-token'] ||
          null;
        if (qSession) {
          const resolved = authService.resolveSessionToken(qSession);
          if (resolved?.user?.id) {
            ws._userId = resolved.user.id;
          }
        }
      } catch (_err) {}
    }

    clients.add(ws);

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch (_err) {
        safeSend(
          ws,
          JSON.stringify({ type: 'error', error: 'Invalid JSON frame', ts: Date.now() })
        );
        return;
      }

      if (!msg || typeof msg !== 'object') return;
      const op = String(msg.op || '').toLowerCase();

      if (op === 'ping') {
        safeSend(
          ws,
          JSON.stringify({
            type: 'pong',
            op: 'pong',
            ts: msg.ts !== undefined ? msg.ts : Date.now(),
            serverTime: Date.now(),
          })
        );
        return;
      }

      if (op === 'auth') {
        const token = typeof msg.sessionToken === 'string' ? msg.sessionToken.trim() : '';
        if (token && authService && typeof authService.resolveSessionToken === 'function') {
          const resolved = authService.resolveSessionToken(token);
          if (resolved?.user?.id) {
            ws._userId = resolved.user.id;
            safeSend(
              ws,
              JSON.stringify({
                type: 'auth:ok',
                userId: ws._userId,
                username: resolved.user.username,
                ts: Date.now(),
              })
            );
            return;
          }
        }
        ws._userId = 'default';
        safeSend(
          ws,
          JSON.stringify({
            type: 'auth:guest',
            userId: 'default',
            ts: Date.now(),
          })
        );
        return;
      }

      if (op === 'subscribe' && Array.isArray(msg.channels)) {
        const subscribed = [];

        for (const ch of msg.channels) {
          if (typeof ch !== 'string') continue;
          const trimmed = ch.trim();

          if (trimmed === 'tickers:all') {
            ws._channels.add('tickers:all');
            subscribed.push('tickers:all');
            safeSend(
              ws,
              JSON.stringify({
                type: 'tickers:snapshot',
                channel: 'tickers:all',
                data: upstreamManager.getCachedTickers(),
                ts: Date.now(),
              })
            );
          } else if (trimmed === 'status:provider') {
            ws._channels.add('status:provider');
            subscribed.push('status:provider');
            safeSend(
              ws,
              JSON.stringify({
                type: 'status:provider',
                channel: 'status:provider',
                data: upstreamManager.getHealth(),
                ts: Date.now(),
              })
            );
          } else if (trimmed === 'portfolio:events') {
            ws._channels.add('portfolio:events');
            subscribed.push('portfolio:events');
          } else if (trimmed === 'alerts:events') {
            ws._channels.add('alerts:events');
            subscribed.push('alerts:events');
          } else if (trimmed.startsWith('kline:')) {
            const parsed = parseKlineChannel(trimmed);
            if (parsed) {
              ws._channels.add(parsed.canonicalChannel);
              subscribed.push(parsed.canonicalChannel);
              if (!ws._klineKeys.has(parsed.key)) {
                ws._klineKeys.add(parsed.key);
                upstreamManager.subscribeSymbolKline(parsed.symbol, parsed.interval);
              }
            }
          } else if (trimmed.startsWith('depth:')) {
            const parsed = parseDepthChannel(trimmed);
            if (parsed) {
              ws._channels.add(parsed.canonicalChannel);
              subscribed.push(parsed.canonicalChannel);

              let syncPromise;
              if (!ws._depthSymbols.has(parsed.symbol)) {
                ws._depthSymbols.add(parsed.symbol);
                syncPromise = depthSyncService.subscribe(parsed.symbol).syncPromise;
              } else {
                const existing = depthSyncService.getSnapshotIfSynced(parsed.symbol);
                syncPromise = Promise.resolve(existing);
              }

              Promise.resolve(syncPromise)
                .then((book) => {
                  if (
                    !book ||
                    ws.readyState !== WebSocket.OPEN ||
                    !ws._channels.has(parsed.canonicalChannel)
                  ) {
                    return;
                  }
                  safeSend(
                    ws,
                    JSON.stringify({
                      type: 'depth',
                      isSnapshot: true,
                      channel: parsed.canonicalChannel,
                      symbol: parsed.symbol,
                      data: book,
                      depth: book,
                      source: book.source,
                      ts: book.updatedAt || Date.now(),
                    })
                  );
                })
                .catch(() => {});
            }
          } else if (trimmed.startsWith('trades:')) {
            const parsed = parseTradesChannel(trimmed);
            if (parsed) {
              ws._channels.add(parsed.canonicalChannel);
              subscribed.push(parsed.canonicalChannel);

              let seedPromise;
              if (!ws._tradeSymbols.has(parsed.symbol)) {
                ws._tradeSymbols.add(parsed.symbol);
                seedPromise = tradesBufferService.subscribe(parsed.symbol).seedPromise;
              } else {
                seedPromise = Promise.resolve();
              }

              Promise.resolve(seedPromise)
                .catch(() => {})
                .then(() => {
                  if (
                    ws.readyState !== WebSocket.OPEN ||
                    !ws._channels.has(parsed.canonicalChannel)
                  ) {
                    return;
                  }
                  const snap = tradesBufferService.getSnapshotSync(parsed.symbol);
                  safeSend(
                    ws,
                    JSON.stringify({
                      type: 'trades:snapshot',
                      channel: parsed.canonicalChannel,
                      symbol: parsed.symbol,
                      data: snap.trades,
                      trades: snap.trades,
                      largeTrades: snap.largeTrades,
                      source: snap.source,
                      ts: snap.updatedAt || Date.now(),
                    })
                  );
                });
            }
          }
        }

        safeSend(
          ws,
          JSON.stringify({
            type: 'subscribed',
            channels: subscribed,
            ts: Date.now(),
          })
        );
        return;
      }

      if (op === 'unsubscribe' && Array.isArray(msg.channels)) {
        const unsubscribed = [];

        for (const ch of msg.channels) {
          if (typeof ch !== 'string') continue;
          const trimmed = ch.trim();

          if (
            trimmed === 'tickers:all' ||
            trimmed === 'status:provider' ||
            trimmed === 'portfolio:events' ||
            trimmed === 'alerts:events'
          ) {
            ws._channels.delete(trimmed);
            unsubscribed.push(trimmed);
          } else if (trimmed.startsWith('kline:')) {
            const parsed = parseKlineChannel(trimmed);
            if (parsed) {
              ws._channels.delete(parsed.canonicalChannel);
              unsubscribed.push(parsed.canonicalChannel);
              if (ws._klineKeys.has(parsed.key)) {
                ws._klineKeys.delete(parsed.key);
                upstreamManager.unsubscribeSymbolKline(parsed.symbol, parsed.interval);
              }
            }
          } else if (trimmed.startsWith('depth:')) {
            const parsed = parseDepthChannel(trimmed);
            if (parsed) {
              ws._channels.delete(parsed.canonicalChannel);
              unsubscribed.push(parsed.canonicalChannel);
              if (ws._depthSymbols.has(parsed.symbol)) {
                ws._depthSymbols.delete(parsed.symbol);
                depthSyncService.unsubscribe(parsed.symbol);
              }
            }
          } else if (trimmed.startsWith('trades:')) {
            const parsed = parseTradesChannel(trimmed);
            if (parsed) {
              ws._channels.delete(parsed.canonicalChannel);
              unsubscribed.push(parsed.canonicalChannel);
              if (ws._tradeSymbols.has(parsed.symbol)) {
                ws._tradeSymbols.delete(parsed.symbol);
                tradesBufferService.unsubscribe(parsed.symbol);
              }
            }
          }
        }

        safeSend(
          ws,
          JSON.stringify({
            type: 'unsubscribed',
            channels: unsubscribed,
            ts: Date.now(),
          })
        );
      }
    });

    ws.on('error', () => {});

    ws.on('close', () => {
      cleanupClientSubscriptions(ws);
      clients.delete(ws);
    });
  });

  async function close() {
    clearInterval(batchTimer);
    clearInterval(intelBatchTimer);
    pendingTickerDeltas.clear();
    pendingDepthUpdates.clear();
    pendingTradeBatches.clear();

    upstreamManager.off('tickers', onTickers);
    upstreamManager.off('kline', onKline);
    upstreamManager.off('status', onStatus);
    depthSyncService.off('depth', onDepth);
    tradesBufferService.off('trade', onTrade);
    if (paperTradeEngine && typeof paperTradeEngine.off === 'function') {
      paperTradeEngine.off('portfolio:event', onPortfolioEvent);
    }
    if (alertPushService && typeof alertPushService.off === 'function') {
      alertPushService.off('alert:triggered', onAlertTriggered);
    }

    for (const client of clients) {
      cleanupClientSubscriptions(client);
      try {
        client.terminate();
      } catch (_e) {}
    }
    clients.clear();

    if (ownsDepthSync) {
      depthSyncService.shutdown();
    }
    if (ownsTradesBuffer) {
      tradesBufferService.shutdown();
    }

    await new Promise((resolve) => {
      wss.close(() => resolve());
    });
  }

  return {
    wss,
    clients,
    depthSyncService,
    tradesBufferService,
    paperTradeEngine,
    alertPushService,
    broadcastPortfolioEvent: onPortfolioEvent,
    broadcastAlertTriggered: onAlertTriggered,
    close,
    getConnectedCount: () => clients.size,
  };
}

module.exports = {
  createClientHub,
  parseKlineChannel,
  parseDepthChannel,
  parseTradesChannel,
};
