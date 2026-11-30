const http = require('node:http');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');

const env = require('./config/env');
const { candleCache: defaultCandleCache } = require('./services/candleCache');
const { upstreamManager: defaultUpstreamManager } = require('./services/upstreamManager');
const { taWorkerService: defaultTaWorkerService } = require('./services/taWorkerService');
const { createClientHub } = require('./ws/clientHub');
const { createMarketRouter } = require('./routes/market.routes');

function buildCorsOptions(corsOrigin = env.CORS_ORIGIN) {
  if (!corsOrigin || corsOrigin === '*') {
    return { origin: '*' };
  }
  const origins = String(corsOrigin)
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  return { origin: origins.length === 1 ? origins[0] : origins };
}

function createApp(options = {}) {
  const upstreamManager = options.upstreamManager || defaultUpstreamManager;
  const candleCache = options.candleCache || upstreamManager.candleCache || defaultCandleCache;
  const taWorkerService = options.taWorkerService || defaultTaWorkerService;

  const app = express();
  app.disable('x-powered-by');

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );
  app.use(compression());
  app.use(cors(buildCorsOptions(options.corsOrigin)));
  app.use(express.json({ limit: '1mb' }));

  // Expose core services on app.locals for downstream route extensions
  app.locals.upstreamManager = upstreamManager;
  app.locals.candleCache = candleCache;
  app.locals.taWorkerService = taWorkerService;

  app.use('/api', createMarketRouter({ upstreamManager, candleCache, taWorkerService }));

  app.use((req, res) => {
    res.status(404).json({
      ok: false,
      error: `Route not found: ${req.method} ${req.originalUrl}`,
    });
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    const status =
      err?.status && err.status >= 400 && err.status < 600 ? Number(err.status) : 502;
    res.status(status).json({
      ok: false,
      error: err && err.message ? err.message : 'Internal server error',
      provider: err?.provider || undefined,
    });
  });

  return app;
}

function createServer(options = {}) {
  const upstreamManager = options.upstreamManager || defaultUpstreamManager;
  const candleCache = options.candleCache || upstreamManager.candleCache || defaultCandleCache;
  const taWorkerService = options.taWorkerService || defaultTaWorkerService;
  const startUpstream =
    options.startUpstream !== undefined
      ? Boolean(options.startUpstream)
      : !env.DISABLE_UPSTREAM_AUTOSTART;

  const app = createApp({
    ...options,
    upstreamManager,
    candleCache,
    taWorkerService,
  });

  const server = http.createServer(app);
  const clientHub = createClientHub({
    server,
    upstreamManager,
    path: '/ws',
    batchIntervalMs: options.batchIntervalMs || env.TICKER_BATCH_INTERVAL_MS,
  });

  let closed = false;

  async function listen(port = env.PORT, host) {
    if (startUpstream) {
      upstreamManager.start().catch(() => {});
    }

    await new Promise((resolve, reject) => {
      const onError = (err) => {
        server.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.off('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      if (host) {
        server.listen(port, host);
      } else {
        server.listen(port);
      }
    });

    const addr = server.address();
    const actualPort = typeof addr === 'object' && addr ? addr.port : port;
    return {
      port: actualPort,
      url: `http://127.0.0.1:${actualPort}`,
      wsUrl: `ws://127.0.0.1:${actualPort}/ws`,
    };
  }

  async function close() {
    if (closed) return;
    closed = true;

    await clientHub.close();
    await upstreamManager.stop();
    await taWorkerService.shutdown();

    if (server.listening) {
      if (typeof server.closeIdleConnections === 'function') {
        server.closeIdleConnections();
      }
      if (typeof server.closeAllConnections === 'function') {
        server.closeAllConnections();
      }
      await new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  }

  return {
    app,
    server,
    httpServer: server,
    clientHub,
    upstreamManager,
    candleCache,
    taWorkerService,
    listen,
    close,
  };
}

module.exports = {
  createApp,
  createServer,
};
