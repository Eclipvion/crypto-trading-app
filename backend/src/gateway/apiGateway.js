const crypto = require('node:crypto');
const cluster = require('node:cluster');
const express = require('express');

const DEFAULT_ROUTE_TTLS = Object.freeze([
  { prefix: '/api/v1/market/exchange-info', ttlMs: 60000 },
  { prefix: '/api/v1/screener/confluence/', ttlMs: 5000 },
  { prefix: '/api/v1/screener/snapshot', ttlMs: 2000 },
  { prefix: '/api/v1/market/indicators', ttlMs: 2000 },
  { prefix: '/api/v1/market/klines', ttlMs: 1500 },
  { prefix: '/api/v1/intel/', ttlMs: 1000 },
  { prefix: '/api/v1/market/tickers', ttlMs: 500 },
  { prefix: '/api/v1/market/ticker/', ttlMs: 500 },
  { prefix: '/api/market-data/', ttlMs: 500 },
  { prefix: '/api/v1/health', ttlMs: 500 },
]);

const PRIVATE_ROUTE_PREFIXES = Object.freeze([
  '/api/v1/auth',
  '/api/v1/portfolio',
  '/api/v1/alerts',
  '/api/v1/account',
  '/api/v1/sync',
  '/api/v1/gateway',
]);

function computeWeakEtag(bodyBuf) {
  const hash = crypto.createHash('sha1').update(bodyBuf).digest('base64url').slice(0, 20);
  return `W/"${bodyBuf.length}-${hash}"`;
}

function normalizeEtagToken(token) {
  return String(token || '')
    .trim()
    .replace(/^W\//i, '')
    .replace(/-(gzip|br|deflate)"$/, '"');
}

function matchesIfNoneMatch(ifNoneMatchHeader, targetEtag) {
  if (!ifNoneMatchHeader || !targetEtag) return false;
  const raw = String(ifNoneMatchHeader).trim();
  if (raw === '*') return true;
  const targetNorm = normalizeEtagToken(targetEtag);
  return raw
    .split(',')
    .some((candidate) => normalizeEtagToken(candidate) === targetNorm);
}

function createApiGateway(options = {}) {
  const enabled = options.enabled !== undefined ? Boolean(options.enabled) : true;
  const maxEntries = Math.max(32, Number(options.maxEntries) || 500);
  const routeTtls = Array.isArray(options.routeTtls) ? options.routeTtls : DEFAULT_ROUTE_TTLS;
  const startedAt = Date.now();
  const workerPrefix = cluster.isWorker ? `w${cluster.worker.id}` : 'p0';

  let reqSeq = 0;
  const microCache = new Map(); // cacheKey -> { rawBody, statusCode, etag, expiresAt, ttlMs }
  const inflightMap = new Map(); // cacheKey -> Array<waiterFn>

  const stats = {
    totalRequests: 0,
    cacheHits: 0,
    cacheMisses: 0,
    coalescedRequests: 0,
    notModified304: 0,
    bypassedRequests: 0,
  };

  function resolveRouteTtlMs(req) {
    if (!enabled) return 0;
    if (req.method !== 'GET') return 0;

    if (req.query && req.query.refresh === 'true') return 0;
    const cc = String(req.headers['cache-control'] || '').toLowerCase();
    if (cc.includes('no-store')) return 0;

    const pathOnly = req.path || String(req.originalUrl || '').split('?')[0];
    for (const priv of PRIVATE_ROUTE_PREFIXES) {
      if (pathOnly.startsWith(priv)) return 0;
    }

    for (const rule of routeTtls) {
      if (rule && rule.prefix && pathOnly.startsWith(rule.prefix)) {
        return Math.max(0, Number(rule.ttlMs) || 0);
      }
    }
    return 0;
  }

  function evictIfNeeded() {
    if (microCache.size < maxEntries) return;
    const now = Date.now();
    for (const [key, entry] of microCache.entries()) {
      if (now >= entry.expiresAt) {
        microCache.delete(key);
      }
      if (microCache.size < maxEntries) return;
    }
    // Evict oldest insertion entry (Map preserves insertion order)
    const oldestKey = microCache.keys().next().value;
    if (oldestKey !== undefined) {
      microCache.delete(oldestKey);
    }
  }

  function sendCachedEntry(req, res, entry, cacheStatus) {
    const maxAgeSec = Math.max(0, Math.ceil((entry.expiresAt - Date.now()) / 1000));
    res.setHeader('ETag', entry.etag);
    res.setHeader('X-Gateway-Cache', cacheStatus);
    res.setHeader('Cache-Control', `public, max-age=${maxAgeSec}`);

    if (matchesIfNoneMatch(req.headers['if-none-match'], entry.etag)) {
      stats.notModified304 += 1;
      return res.status(304).end();
    }

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.status(entry.statusCode);
    return res.end(entry.bodyBuf);
  }

  function attachTelemetryHeaders(req, res) {
    reqSeq = (reqSeq + 1) % 1000000000;
    const requestId =
      req.headers['x-request-id'] ||
      `${workerPrefix}-${Date.now().toString(36)}-${reqSeq.toString(36)}`;
    const startHr = process.hrtime.bigint();

    req.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);
    res.setHeader('X-Worker-Pid', String(process.pid));

    const origWriteHead = res.writeHead;
    res.writeHead = function patchedWriteHead(...args) {
      if (!res.headersSent) {
        const elapsedMs = Number(process.hrtime.bigint() - startHr) / 1e6;
        res.setHeader('X-Response-Time', `${elapsedMs.toFixed(2)}ms`);
      }
      return origWriteHead.apply(this, args);
    };
  }

  function middleware(req, res, next) {
    stats.totalRequests += 1;
    attachTelemetryHeaders(req, res);

    const ttlMs = resolveRouteTtlMs(req);
    if (ttlMs <= 0) {
      stats.bypassedRequests += 1;
      res.setHeader('X-Gateway-Cache', 'BYPASS');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      return next();
    }

    const cacheKey = `${req.method}:${req.originalUrl}`;
    const now = Date.now();
    const cached = microCache.get(cacheKey);

    if (cached && now < cached.expiresAt) {
      stats.cacheHits += 1;
      return sendCachedEntry(req, res, cached, 'HIT');
    }

    if (cached) {
      microCache.delete(cacheKey);
    }

    // Coalesce concurrent identical cacheable GET requests
    const existingWaiters = inflightMap.get(cacheKey);
    if (existingWaiters) {
      stats.coalescedRequests += 1;
      existingWaiters.push((result) => {
        if (res.headersSent || res.writableEnded) return;
        if (result && result.okEntry) {
          sendCachedEntry(req, res, result.okEntry, 'COALESCED');
        } else if (result && result.rawError) {
          res.setHeader('X-Gateway-Cache', 'BYPASS');
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.status(result.rawError.statusCode).send(result.rawError.rawBody);
        } else {
          res.setHeader('X-Gateway-Cache', 'BYPASS');
          next();
        }
      });
      return undefined;
    }

    stats.cacheMisses += 1;
    const waiters = [];
    inflightMap.set(cacheKey, waiters);
    let settled = false;

    const settleWaiters = (outcome) => {
      if (settled) return;
      settled = true;
      inflightMap.delete(cacheKey);
      for (const waiter of waiters) {
        try {
          waiter(outcome);
        } catch (_err) {
          // Isolate follower failures
        }
      }
    };

    res.once('close', () => {
      settleWaiters(null);
    });

    const origJson = res.json.bind(res);
    res.json = (body) => {
      const statusCode = res.statusCode || 200;
      const rawBody = JSON.stringify(body);
      const bodyBuf = Buffer.from(rawBody, 'utf8');

      if (statusCode >= 200 && statusCode < 300) {
        const entry = {
          rawBody,
          bodyBuf,
          statusCode,
          etag: computeWeakEtag(bodyBuf),
          ttlMs,
          expiresAt: Date.now() + ttlMs,
        };
        evictIfNeeded();
        microCache.set(cacheKey, entry);

        const maxAgeSec = Math.max(0, Math.ceil(ttlMs / 1000));
        res.setHeader('ETag', entry.etag);
        res.setHeader('X-Gateway-Cache', 'MISS');
        res.setHeader('Cache-Control', `public, max-age=${maxAgeSec}`);

        let leaderResult;
        if (matchesIfNoneMatch(req.headers['if-none-match'], entry.etag)) {
          stats.notModified304 += 1;
          leaderResult = res.status(304).end();
        } else {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.status(statusCode);
          leaderResult = res.end(entry.bodyBuf);
        }

        settleWaiters({ okEntry: entry });
        return leaderResult;
      }

      res.setHeader('X-Gateway-Cache', 'BYPASS');
      const errResult = origJson(body);
      settleWaiters({
        rawError: {
          statusCode,
          rawBody,
        },
      });
      return errResult;
    };

    return next();
  }

  function getStats() {
    return {
      ok: true,
      enabled,
      workerPid: process.pid,
      workerId: cluster.isWorker ? cluster.worker.id : 0,
      isClusterWorker: Boolean(cluster.isWorker),
      uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
      totalRequests: stats.totalRequests,
      cacheHits: stats.cacheHits,
      cacheMisses: stats.cacheMisses,
      coalescedRequests: stats.coalescedRequests,
      notModified304: stats.notModified304,
      bypassedRequests: stats.bypassedRequests,
      cacheEntries: microCache.size,
      activeInflight: inflightMap.size,
    };
  }

  function clearCache() {
    microCache.clear();
  }

  function invalidatePrefix(prefix) {
    if (!prefix) return;
    for (const key of microCache.keys()) {
      if (key.startsWith(prefix)) {
        microCache.delete(key);
      }
    }
  }

  const upstreamManager = options.upstreamManager || null;
  const onUpstreamStatus = () => invalidatePrefix('GET:/api/v1/health');
  if (upstreamManager && typeof upstreamManager.on === 'function') {
    upstreamManager.on('status', onUpstreamStatus);
  }

  function shutdown() {
    if (upstreamManager && typeof upstreamManager.off === 'function') {
      upstreamManager.off('status', onUpstreamStatus);
    }
    microCache.clear();
    inflightMap.clear();
  }

  function createRouter() {
    const router = express.Router();
    router.get('/stats', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store');
      res.json(getStats());
    });
    return router;
  }

  return {
    middleware,
    createRouter,
    getStats,
    clearCache,
    invalidatePrefix,
    shutdown,
  };
}

module.exports = {
  createApiGateway,
  DEFAULT_ROUTE_TTLS,
  PRIVATE_ROUTE_PREFIXES,
};
