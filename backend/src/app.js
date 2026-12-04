const http = require('node:http');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');

const env = require('./config/env');
const { candleCache: defaultCandleCache } = require('./services/candleCache');
const { upstreamManager: defaultUpstreamManager } = require('./services/upstreamManager');
const { taWorkerService: defaultTaWorkerService } = require('./services/taWorkerService');
const { createDepthSyncService } = require('./services/depthSync.service');
const { createTradesBufferService } = require('./services/tradesBuffer.service');
const {
  binanceFuturesProvider: defaultFuturesProvider,
} = require('./providers/binanceFuturesProvider');
const { createSqliteDb } = require('./db/sqlite');
const { createPaperTradeEngine } = require('./services/paperTrade.engine');
const { createScreenerService } = require('./services/screener.service');
const { createAlertPushService } = require('./services/alertPush.service');
const { createAuthService } = require('./services/auth.service');
const { createRateLimiter, createApiTokenAuth } = require('./middleware/security');
const { createApiGateway } = require('./gateway/apiGateway');
const { createClientHub } = require('./ws/clientHub');
const { createMarketRouter } = require('./routes/market.routes');
const { createIntelligenceRouter } = require('./routes/intelligence.routes');
const { createPortfolioRouter } = require('./routes/portfolio.routes');
const { createSyncRouter } = require('./routes/sync.routes');
const { createScreenerRouter } = require('./routes/screener.routes');
const { createAlertsRouter } = require('./routes/alerts.routes');
const { createAuthRouter } = require('./routes/auth.routes');
const { createAccountRouter } = require('./routes/account.routes');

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
  const depthSyncService =
    options.depthSyncService || createDepthSyncService({ upstreamManager });
  const tradesBufferService =
    options.tradesBufferService || createTradesBufferService({ upstreamManager });
  const futuresProvider = options.futuresProvider || defaultFuturesProvider;
  const sqliteDb = options.sqliteDb || createSqliteDb({ dbPath: options.dbPath });
  const paperTradeEngine =
    options.paperTradeEngine ||
    createPaperTradeEngine({
      sqliteDb,
      upstreamManager,
      depthSyncService,
      symbolFilters: options.symbolFilters,
      passiveTickMatching: options.passiveTickMatching,
    });
  const screenerService =
    options.screenerService ||
    createScreenerService({
      upstreamManager,
      taWorkerService,
      concurrency: options.screenerConcurrency,
      cacheTtlMs: options.screenerCacheTtlMs,
    });
  const alertPushService =
    options.alertPushService ||
    createAlertPushService({
      sqliteDb,
      upstreamManager,
      screenerService,
      vapidKeys: options.vapidKeys,
      vapidPath: options.vapidPath,
      vapidSubject: options.vapidSubject,
      sendNotification: options.sendNotification,
      taThrottleMs: options.alertTaThrottleMs,
      passiveTickEvaluation: options.passiveTickEvaluation,
    });
  const authService =
    options.authService ||
    createAuthService({
      sqliteDb,
      otpTtlMs: options.otpTtlMs,
      otpMaxAttempts: options.otpMaxAttempts,
      otpResendCooldownMs: options.otpResendCooldownMs,
      silentOtpConsole: options.silentOtpConsole,
    });
  const apiGateway =
    options.apiGateway ||
    createApiGateway({
      enabled: options.gatewayCacheEnabled !== undefined ? options.gatewayCacheEnabled : true,
      routeTtls: options.gatewayRouteTtls,
      maxEntries: options.gatewayMaxEntries,
      upstreamManager,
    });

  const app = express();
  app.disable('x-powered-by');

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );
  app.use(compression());
  app.use(cors(buildCorsOptions(options.corsOrigin)));
  app.use(express.json({ limit: '2mb' }));

  app.use(
    createRateLimiter({
      maxPerMinute:
        options.rateLimitMaxPerMin !== undefined
          ? options.rateLimitMaxPerMin
          : env.RATE_LIMIT_MAX_PER_MIN,
    })
  );
  app.use(
    createApiTokenAuth({
      apiToken: options.apiToken !== undefined ? options.apiToken : env.API_TOKEN,
      requireToken:
        options.requireApiToken !== undefined ? options.requireApiToken : env.REQUIRE_API_TOKEN,
    })
  );
  app.use(apiGateway.middleware);

  // Expose core services on app.locals for downstream route extensions
  app.locals.upstreamManager = upstreamManager;
  app.locals.candleCache = candleCache;
  app.locals.taWorkerService = taWorkerService;
  app.locals.depthSyncService = depthSyncService;
  app.locals.tradesBufferService = tradesBufferService;
  app.locals.futuresProvider = futuresProvider;
  app.locals.sqliteDb = sqliteDb;
  app.locals.paperTradeEngine = paperTradeEngine;
  app.locals.screenerService = screenerService;
  app.locals.alertPushService = alertPushService;
  app.locals.authService = authService;
  app.locals.apiGateway = apiGateway;

  app.use('/api/v1/gateway', apiGateway.createRouter());

  app.use(
    '/api/v1/auth',
    createAuthRouter({
      authService,
      paperTradeEngine,
    })
  );
  app.use(
    '/api/v1/account',
    authService.attachAuthSession,
    createAccountRouter({
      sqliteDb,
      paperTradeEngine,
      authService,
    })
  );
  app.use(
    '/api/v1/portfolio',
    authService.attachAuthSession,
    createPortfolioRouter({
      paperTradeEngine,
      upstreamManager,
    })
  );
  app.use(
    '/api/v1/sync',
    authService.attachAuthSession,
    createSyncRouter({
      sqliteDb,
      paperTradeEngine,
      alertPushService,
    })
  );
  app.use(
    '/api/v1/intel',
    createIntelligenceRouter({
      depthSyncService,
      tradesBufferService,
      futuresProvider,
    })
  );
  app.use(
    '/api/v1/screener',
    createScreenerRouter({
      screenerService,
    })
  );
  app.use(
    '/api/v1/alerts',
    authService.attachAuthSession,
    createAlertsRouter({
      alertPushService,
    })
  );
  app.use(
    '/api',
    createMarketRouter({
      upstreamManager,
      candleCache,
      taWorkerService,
      alertPushService,
    })
  );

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
      code: err?.code || undefined,
      error: err && err.message ? err.message : 'Internal server error',
      provider: err?.provider || undefined,
      verificationRequired: err?.verificationRequired || undefined,
      email: err?.email || undefined,
      username: err?.username || undefined,
      expiresAt: err?.expiresAt || undefined,
      dispatchMode: err?.dispatchMode || undefined,
      smtpConfigured: err?.smtpConfigured !== undefined ? err.smtpConfigured : undefined,
      smtpError: err?.smtpError || undefined,
      verificationPreviewCode: err?.verificationPreviewCode || undefined,
      retryAfterSec: err?.retryAfterSec || undefined,
    });
  });

  return app;
}

function createServer(options = {}) {
  const upstreamManager = options.upstreamManager || defaultUpstreamManager;
  const candleCache = options.candleCache || upstreamManager.candleCache || defaultCandleCache;
  const taWorkerService = options.taWorkerService || defaultTaWorkerService;
  const ownsDepthSync = !options.depthSyncService;
  const ownsTradesBuffer = !options.tradesBufferService;
  const ownsSqliteDb = !options.sqliteDb;
  const ownsPaperEngine = !options.paperTradeEngine;
  const ownsScreenerService = !options.screenerService;
  const ownsAlertPushService = !options.alertPushService;
  const ownsApiGateway = !options.apiGateway;

  const depthSyncService =
    options.depthSyncService || createDepthSyncService({ upstreamManager });
  const tradesBufferService =
    options.tradesBufferService || createTradesBufferService({ upstreamManager });
  const futuresProvider = options.futuresProvider || defaultFuturesProvider;
  const sqliteDb = options.sqliteDb || createSqliteDb({ dbPath: options.dbPath });
  const paperTradeEngine =
    options.paperTradeEngine ||
    createPaperTradeEngine({
      sqliteDb,
      upstreamManager,
      depthSyncService,
      symbolFilters: options.symbolFilters,
      passiveTickMatching: options.passiveTickMatching,
    });
  const screenerService =
    options.screenerService ||
    createScreenerService({
      upstreamManager,
      taWorkerService,
      concurrency: options.screenerConcurrency,
      cacheTtlMs: options.screenerCacheTtlMs,
    });
  const alertPushService =
    options.alertPushService ||
    createAlertPushService({
      sqliteDb,
      upstreamManager,
      screenerService,
      vapidKeys: options.vapidKeys,
      vapidPath: options.vapidPath,
      vapidSubject: options.vapidSubject,
      sendNotification: options.sendNotification,
      taThrottleMs: options.alertTaThrottleMs,
      passiveTickEvaluation: options.passiveTickEvaluation,
    });
  const authService =
    options.authService ||
    createAuthService({
      sqliteDb,
      otpTtlMs: options.otpTtlMs,
      otpMaxAttempts: options.otpMaxAttempts,
      otpResendCooldownMs: options.otpResendCooldownMs,
      silentOtpConsole: options.silentOtpConsole,
    });
  const apiGateway =
    options.apiGateway ||
    createApiGateway({
      enabled: options.gatewayCacheEnabled !== undefined ? options.gatewayCacheEnabled : true,
      routeTtls: options.gatewayRouteTtls,
      maxEntries: options.gatewayMaxEntries,
      upstreamManager,
    });

  const startUpstream =
    options.startUpstream !== undefined
      ? Boolean(options.startUpstream)
      : !env.DISABLE_UPSTREAM_AUTOSTART;

  const app = createApp({
    ...options,
    upstreamManager,
    candleCache,
    taWorkerService,
    depthSyncService,
    tradesBufferService,
    futuresProvider,
    sqliteDb,
    paperTradeEngine,
    screenerService,
    alertPushService,
    authService,
    apiGateway,
  });

  const server = http.createServer(app);
  const clientHub = createClientHub({
    server,
    upstreamManager,
    depthSyncService,
    tradesBufferService,
    paperTradeEngine,
    alertPushService,
    authService,
    path: '/ws',
    batchIntervalMs: options.batchIntervalMs || env.TICKER_BATCH_INTERVAL_MS,
    intelBatchIntervalMs: options.intelBatchIntervalMs || 250,
    maxClients: options.wsMaxClients || env.WS_MAX_CLIENTS,
    apiToken: options.apiToken !== undefined ? options.apiToken : env.API_TOKEN,
    requireApiToken:
      options.requireApiToken !== undefined ? options.requireApiToken : env.REQUIRE_API_TOKEN,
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
    if (ownsAlertPushService) {
      await alertPushService.shutdown();
    }
    if (ownsApiGateway) {
      apiGateway.shutdown();
    }
    if (ownsScreenerService) {
      screenerService.shutdown();
    }
    if (ownsPaperEngine) {
      paperTradeEngine.shutdown();
    }
    if (ownsDepthSync) {
      depthSyncService.shutdown();
    }
    if (ownsTradesBuffer) {
      tradesBufferService.shutdown();
    }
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

    if (ownsSqliteDb) {
      sqliteDb.close();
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
    depthSyncService,
    tradesBufferService,
    futuresProvider,
    sqliteDb,
    paperTradeEngine,
    screenerService,
    alertPushService,
    authService,
    apiGateway,
    listen,
    close,
  };
}

module.exports = {
  createApp,
  createServer,
};
