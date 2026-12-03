const cluster = require('node:cluster');
const os = require('node:os');
const env = require('./src/config/env');
const { getLanAddresses } = require('./src/config/networkInfo');
const { CandleCache } = require('./src/services/candleCache');
const { createUpstreamManager } = require('./src/services/upstreamManager');
const { createSqliteDb } = require('./src/db/sqlite');
const { createPaperTradeEngine } = require('./src/services/paperTrade.engine');
const { createScreenerService } = require('./src/services/screener.service');
const { createAlertPushService } = require('./src/services/alertPush.service');
const { taWorkerService } = require('./src/services/taWorkerService');
const { createServer } = require('./src/app');

// Force deterministic round-robin request distribution across workers (including Windows)
if (cluster.SCHED_RR) {
  cluster.schedulingPolicy = cluster.SCHED_RR;
}

function resolveWorkerCount(rawEnv = process.env.CLUSTER_WORKERS, cpuCount = os.cpus().length) {
  const parsed = Number(rawEnv);
  if (Number.isFinite(parsed) && parsed >= 1) {
    return Math.min(8, Math.floor(parsed));
  }
  return Math.min(Math.max(2, Number(cpuCount) || 2), 4);
}

function createPrimaryCoordinator({
  primaryUpstream,
  paperTradeEngine = null,
  alertPushService = null,
  getWorkers,
}) {
  const workerHeldSubs = new Map(); // workerId -> Set<subToken>

  function broadcast(message) {
    const workers = getWorkers();
    for (const worker of workers) {
      if (worker && worker.isConnected()) {
        try {
          worker.send(message);
        } catch (_err) {
          // Ignore transient IPC send race if worker is disconnecting
        }
      }
    }
  }

  function hydrateWorker(worker) {
    if (!worker || !worker.isConnected()) return;
    try {
      worker.send({
        type: 'cluster:hydrate',
        health: primaryUpstream.getHealth(),
        tickers: primaryUpstream.getCachedTickers(),
      });
    } catch (_err) {}
  }

  function applySubAction(channel, action, symbol, interval) {
    const isSub = action === 'sub';
    if (channel === 'kline') {
      if (isSub) primaryUpstream.subscribeSymbolKline(symbol, interval);
      else primaryUpstream.unsubscribeSymbolKline(symbol, interval);
    } else if (channel === 'depth') {
      if (isSub) primaryUpstream.subscribeSymbolDepth(symbol);
      else primaryUpstream.unsubscribeSymbolDepth(symbol);
    } else if (channel === 'aggTrade') {
      if (isSub) primaryUpstream.subscribeSymbolAggTrade(symbol);
      else primaryUpstream.unsubscribeSymbolAggTrade(symbol);
    }
  }

  function handleWorkerMessage(workerId, msg) {
    if (!msg || typeof msg !== 'object' || msg.type !== 'cluster:sub') return;
    const { channel, action, symbol, interval = '1h' } = msg;
    if (!channel || !symbol) return;

    const token = `${channel}|${symbol}|${interval}`;
    let held = workerHeldSubs.get(workerId);
    if (!held) {
      held = new Set();
      workerHeldSubs.set(workerId, held);
    }

    if (action === 'sub' && !held.has(token)) {
      held.add(token);
      applySubAction(channel, 'sub', symbol, interval);
    } else if (action === 'unsub' && held.has(token)) {
      held.delete(token);
      applySubAction(channel, 'unsub', symbol, interval);
    }
  }

  function releaseWorkerSubscriptions(workerId) {
    const held = workerHeldSubs.get(workerId);
    if (!held) return;
    workerHeldSubs.delete(workerId);
    for (const token of held) {
      const [channel, symbol, interval] = token.split('|');
      applySubAction(channel, 'unsub', symbol, interval);
    }
  }

  const onTickers = (tickers) => {
    broadcast({
      type: 'cluster:tickers',
      tickers,
      health: primaryUpstream.getHealth(),
    });
  };
  const onStatus = (health) => {
    broadcast({ type: 'cluster:status', health });
  };
  const onKline = (payload) => {
    broadcast({ type: 'cluster:kline', payload });
  };
  const onDepth = (payload) => {
    broadcast({ type: 'cluster:depth', payload });
  };
  const onAggTrade = (payload) => {
    broadcast({ type: 'cluster:aggTrade', payload });
  };
  const onPortfolioEvent = (payload) => {
    broadcast({ type: 'cluster:portfolio:event', payload });
  };
  const onAlertTriggered = (payload) => {
    broadcast({ type: 'cluster:alert:triggered', payload });
  };

  primaryUpstream.on('tickers', onTickers);
  primaryUpstream.on('status', onStatus);
  primaryUpstream.on('kline', onKline);
  primaryUpstream.on('depth', onDepth);
  primaryUpstream.on('aggTrade', onAggTrade);

  if (paperTradeEngine && typeof paperTradeEngine.on === 'function') {
    paperTradeEngine.on('portfolio:event', onPortfolioEvent);
  }
  if (alertPushService && typeof alertPushService.on === 'function') {
    alertPushService.on('alert:triggered', onAlertTriggered);
  }

  function detach() {
    primaryUpstream.off('tickers', onTickers);
    primaryUpstream.off('status', onStatus);
    primaryUpstream.off('kline', onKline);
    primaryUpstream.off('depth', onDepth);
    primaryUpstream.off('aggTrade', onAggTrade);
    if (paperTradeEngine && typeof paperTradeEngine.off === 'function') {
      paperTradeEngine.off('portfolio:event', onPortfolioEvent);
    }
    if (alertPushService && typeof alertPushService.off === 'function') {
      alertPushService.off('alert:triggered', onAlertTriggered);
    }
    workerHeldSubs.clear();
  }

  return {
    broadcast,
    hydrateWorker,
    handleWorkerMessage,
    releaseWorkerSubscriptions,
    detach,
  };
}

function createIpcUpstreamMirror(options = {}) {
  const sendToPrimary =
    options.sendToPrimary ||
    ((msg) => {
      if (typeof process.send === 'function') {
        try {
          process.send(msg);
        } catch (_err) {}
      }
    });

  const candleCache = options.candleCache || new CandleCache();
  const mirror = createUpstreamManager({
    ...options.baseUpstreamOptions,
    candleCache,
  });

  // Ensure worker mirror never opens its own duplicate upstream WebSocket
  mirror.start = async () => mirror.getHealth();

  const origSubKline = mirror.subscribeSymbolKline.bind(mirror);
  const origUnsubKline = mirror.unsubscribeSymbolKline.bind(mirror);
  const origSubDepth = mirror.subscribeSymbolDepth.bind(mirror);
  const origUnsubDepth = mirror.unsubscribeSymbolDepth.bind(mirror);
  const origSubAgg = mirror.subscribeSymbolAggTrade.bind(mirror);
  const origUnsubAgg = mirror.unsubscribeSymbolAggTrade.bind(mirror);

  mirror.subscribeSymbolKline = (symbol, interval = '1h') => {
    const count = origSubKline(symbol, interval);
    if (count === 1) {
      sendToPrimary({ type: 'cluster:sub', channel: 'kline', action: 'sub', symbol, interval });
    }
    return count;
  };

  mirror.unsubscribeSymbolKline = (symbol, interval = '1h') => {
    const prev = mirror.getSubscriptionCount(symbol, interval);
    const count = origUnsubKline(symbol, interval);
    if (prev > 0 && count === 0) {
      sendToPrimary({ type: 'cluster:sub', channel: 'kline', action: 'unsub', symbol, interval });
    }
    return count;
  };

  mirror.subscribeSymbolDepth = (symbol) => {
    const count = origSubDepth(symbol);
    if (count === 1) {
      sendToPrimary({ type: 'cluster:sub', channel: 'depth', action: 'sub', symbol });
    }
    return count;
  };

  mirror.unsubscribeSymbolDepth = (symbol) => {
    const prev = mirror.getDepthSubscriptionCount(symbol);
    const count = origUnsubDepth(symbol);
    if (prev > 0 && count === 0) {
      sendToPrimary({ type: 'cluster:sub', channel: 'depth', action: 'unsub', symbol });
    }
    return count;
  };

  mirror.subscribeSymbolAggTrade = (symbol) => {
    const prev = mirror.aggTradeRefCounts.get(String(symbol || '').toUpperCase()) || 0;
    const count = origSubAgg(symbol);
    if (prev === 0 && count === 1) {
      sendToPrimary({ type: 'cluster:sub', channel: 'aggTrade', action: 'sub', symbol });
    }
    return count;
  };

  mirror.unsubscribeSymbolAggTrade = (symbol) => {
    const prev = mirror.aggTradeRefCounts.get(String(symbol || '').toUpperCase()) || 0;
    const count = origUnsubAgg(symbol);
    if (prev > 0 && count === 0) {
      sendToPrimary({ type: 'cluster:sub', channel: 'aggTrade', action: 'unsub', symbol });
    }
    return count;
  };

  function applyHealthSnapshot(health) {
    if (!health || typeof health !== 'object') return;
    if (health.activeProvider) mirror.activeProvider = health.activeProvider;
    if (health.upstreamState) mirror.upstreamState = health.upstreamState;
    if (health.measuredLatencyMs !== undefined) {
      mirror.measuredLatencyMs = health.measuredLatencyMs;
    }
    if (health.lastUpdatedAt) {
      mirror.lastUpdatedAt = health.lastUpdatedAt;
    }
  }

  function handlePrimaryMessage(msg, services = {}) {
    if (!msg || typeof msg !== 'object') return;

    switch (msg.type) {
      case 'cluster:hydrate': {
        applyHealthSnapshot(msg.health);
        if (Array.isArray(msg.tickers) && msg.tickers.length > 0) {
          const seeded = mirror.seedTickers(msg.tickers, mirror.activeProvider);
          mirror.emit('tickers', seeded);
        }
        mirror.emit('status', mirror.getHealth());
        break;
      }
      case 'cluster:tickers': {
        applyHealthSnapshot(msg.health);
        if (Array.isArray(msg.tickers) && msg.tickers.length > 0) {
          const seeded = mirror.seedTickers(msg.tickers, mirror.activeProvider);
          mirror.emit('tickers', seeded);
        }
        break;
      }
      case 'cluster:status': {
        applyHealthSnapshot(msg.health);
        mirror.emit('status', mirror.getHealth());
        break;
      }
      case 'cluster:kline': {
        const payload = msg.payload;
        if (payload && payload.symbol && payload.interval && payload.kline) {
          mirror.candleCache.applyLiveKline(
            payload.symbol,
            payload.interval,
            payload.kline,
            payload.source || mirror.activeProvider
          );
          mirror.emit('kline', payload);
        }
        break;
      }
      case 'cluster:depth': {
        if (msg.payload) {
          mirror.emit('depth', msg.payload);
        }
        break;
      }
      case 'cluster:aggTrade': {
        if (msg.payload) {
          mirror.emit('aggTrade', msg.payload);
        }
        break;
      }
      case 'cluster:portfolio:event': {
        if (msg.payload && services.paperTradeEngine) {
          services.paperTradeEngine.emit('portfolio:event', msg.payload);
        }
        break;
      }
      case 'cluster:alert:triggered': {
        if (msg.payload && services.alertPushService) {
          services.alertPushService.emit('alert:triggered', msg.payload);
        }
        break;
      }
      default:
        break;
    }
  }

  return {
    mirror,
    handlePrimaryMessage,
  };
}

async function startClusterPrimary() {
  const workerCount = resolveWorkerCount();
  let shuttingDown = false;

  const primaryUpstream = createUpstreamManager();
  const sqliteDb = createSqliteDb();
  const paperTradeEngine = createPaperTradeEngine({
    sqliteDb,
    upstreamManager: primaryUpstream,
  });
  const screenerService = createScreenerService({
    upstreamManager: primaryUpstream,
    taWorkerService,
  });
  const alertPushService = createAlertPushService({
    sqliteDb,
    upstreamManager: primaryUpstream,
    screenerService,
  });

  const coordinator = createPrimaryCoordinator({
    primaryUpstream,
    paperTradeEngine,
    alertPushService,
    getWorkers: () => Object.values(cluster.workers || {}).filter(Boolean),
  });

  primaryUpstream.start().catch((err) => {
    console.error('[Eclipvion Cluster Primary] Upstream start warning:', err?.message || err);
  });

  const attachWorkerHandlers = (worker) => {
    worker.on('online', () => {
      coordinator.hydrateWorker(worker);
    });
    worker.on('message', (msg) => {
      coordinator.handleWorkerMessage(worker.id, msg);
    });
  };

  const lanList = getLanAddresses();
  console.log(
    `\n[Eclipvion Cluster Primary] PID ${process.pid} launching 1 shared Exchange Stream + ${workerCount} load-balanced API workers on ${env.HOST}:${env.PORT}...`
  );
  console.log(`  ➜ Local API & WS:    http://localhost:${env.PORT}`);
  for (const item of lanList) {
    console.log(
      `  ➜ Network (${item.name}): http://${item.address}:${env.PORT}  |  Frontend LAN: http://${item.address}:3000`
    );
  }

  for (let i = 0; i < workerCount; i += 1) {
    const worker = cluster.fork();
    attachWorkerHandlers(worker);
  }

  cluster.on('exit', (worker, code, signal) => {
    coordinator.releaseWorkerSubscriptions(worker.id);
    if (shuttingDown) return;
    console.warn(
      `[Eclipvion Cluster Primary] Worker #${worker.id} (PID ${worker.process.pid}) exited (${
        signal || code
      }). Respawning in 500ms...`
    );
    setTimeout(() => {
      if (shuttingDown) return;
      const replacement = cluster.fork();
      attachWorkerHandlers(replacement);
    }, 500).unref();
  });

  const shutdownPrimary = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[Eclipvion Cluster Primary] Received ${signal}, shutting down cluster cleanly...`);

    coordinator.detach();
    for (const worker of Object.values(cluster.workers || {})) {
      if (worker) {
        try {
          worker.kill('SIGTERM');
        } catch (_err) {}
      }
    }

    try {
      await alertPushService.shutdown();
      screenerService.shutdown();
      paperTradeEngine.shutdown();
      await primaryUpstream.stop();
      await taWorkerService.shutdown();
      sqliteDb.close();
      process.exit(0);
    } catch (err) {
      console.error('[Eclipvion Cluster Primary] Shutdown error:', err);
      process.exit(1);
    }
  };

  process.once('SIGINT', () => shutdownPrimary('SIGINT'));
  process.once('SIGTERM', () => shutdownPrimary('SIGTERM'));
}

async function startClusterWorker() {
  const { mirror, handlePrimaryMessage } = createIpcUpstreamMirror();
  const gateway = createServer({
    startUpstream: false,
    upstreamManager: mirror,
    passiveTickMatching: true,
    passiveTickEvaluation: true,
  });

  process.on('message', (msg) => {
    handlePrimaryMessage(msg, {
      paperTradeEngine: gateway.paperTradeEngine,
      alertPushService: gateway.alertPushService,
    });
  });

  await gateway.listen(env.PORT, env.HOST);
  console.log(
    `[Eclipvion Cluster Worker #${cluster.worker.id}] PID ${process.pid} sharing HTTP & WS (/ws) on ${env.HOST}:${env.PORT}`
  );

  const shutdownWorker = async () => {
    try {
      await gateway.close();
      process.exit(0);
    } catch (_err) {
      process.exit(1);
    }
  };

  process.once('SIGINT', shutdownWorker);
  process.once('SIGTERM', shutdownWorker);
}

if (require.main === module) {
  if (cluster.isPrimary) {
    startClusterPrimary();
  } else {
    startClusterWorker().catch((err) => {
      console.error(`[Eclipvion Cluster Worker] Fatal startup error:`, err);
      process.exit(1);
    });
  }
}

module.exports = {
  resolveWorkerCount,
  createPrimaryCoordinator,
  createIpcUpstreamMirror,
};
