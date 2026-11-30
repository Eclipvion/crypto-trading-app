const { WebSocketServer, WebSocket } = require('ws');
const env = require('../config/env');
const { normalizeSymbol, normalizeInterval } = require('../providers/providerUtils');

const MAX_BUFFERED_BYTES = 1024 * 1024; // 1 MB backpressure threshold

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

function createClientHub({
  server,
  upstreamManager,
  path = '/ws',
  batchIntervalMs = env.TICKER_BATCH_INTERVAL_MS,
}) {
  const wss = new WebSocketServer({ server, path });
  const clients = new Set();
  const pendingTickerDeltas = new Map();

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

  upstreamManager.on('tickers', onTickers);
  upstreamManager.on('kline', onKline);
  upstreamManager.on('status', onStatus);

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

  function cleanupClientSubscriptions(ws) {
    if (!ws._klineKeys) return;
    for (const key of ws._klineKeys) {
      const [sym, intv] = key.split(':');
      if (sym && intv) {
        upstreamManager.unsubscribeSymbolKline(sym, intv);
      }
    }
    ws._klineKeys.clear();
    if (ws._channels) ws._channels.clear();
  }

  wss.on('connection', (ws) => {
    ws._channels = new Set();
    ws._klineKeys = new Set();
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

          if (trimmed === 'tickers:all' || trimmed === 'status:provider') {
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
    pendingTickerDeltas.clear();
    upstreamManager.off('tickers', onTickers);
    upstreamManager.off('kline', onKline);
    upstreamManager.off('status', onStatus);

    for (const client of clients) {
      cleanupClientSubscriptions(client);
      try {
        client.terminate();
      } catch (_e) {}
    }
    clients.clear();

    await new Promise((resolve) => {
      wss.close(() => resolve());
    });
  }

  return {
    wss,
    clients,
    close,
    getConnectedCount: () => clients.size,
  };
}

module.exports = {
  createClientHub,
  parseKlineChannel,
};
