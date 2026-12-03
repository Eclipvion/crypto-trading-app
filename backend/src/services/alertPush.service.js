const EventEmitter = require('node:events');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const webPush = require('web-push');

const env = require('../config/env');
const {
  normalizeSymbol,
  normalizeInterval,
  isSupportedInterval,
} = require('../providers/providerUtils');
const { analyzeCandles, calcSMA } = require('../shared/taEngine.mjs');

const DEFAULT_VAPID_PATH = path.resolve(__dirname, '../../data/vapid.json');
const RUNTIME_NOTE =
  'Closed-tab Web Push notifications fire only while the backend process is running.';

const CONDITION_ALIASES = Object.freeze({
  price_above: 'price_above',
  above: 'price_above',
  crosses_above: 'price_above',
  price_gte: 'price_above',

  price_below: 'price_below',
  below: 'price_below',
  crosses_below: 'price_below',
  price_lte: 'price_below',

  pct_rise: 'pct_rise',
  pct_change_up: 'pct_rise',
  '24h_pct_above': 'pct_rise',
  change_up: 'pct_rise',

  pct_drop: 'pct_drop',
  pct_change_down: 'pct_drop',
  '24h_pct_below': 'pct_drop',
  change_down: 'pct_drop',

  rsi_below: 'rsi_below',
  rsi_oversold: 'rsi_below',
  rsi_lte: 'rsi_below',

  rsi_above: 'rsi_above',
  rsi_overbought: 'rsi_above',
  rsi_gte: 'rsi_above',

  volume_breakout: 'volume_breakout',
  vol_breakout: 'volume_breakout',
  volume_spike: 'volume_breakout',
});

const TECHNICAL_CONDITIONS = new Set(['rsi_below', 'rsi_above', 'volume_breakout']);

class AlertError extends Error {
  constructor(message, status = 400, code = 'ALERT_ERROR') {
    super(message);
    this.name = 'AlertError';
    this.status = status;
    this.code = code;
  }
}

function makeId(prefix) {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

function normalizeConditionType(rawCondition) {
  if (typeof rawCondition !== 'string' || !rawCondition.trim()) {
    throw new AlertError(
      'conditionType is required (price_above, price_below, pct_rise, pct_drop, rsi_below, rsi_above, volume_breakout)',
      400
    );
  }
  const key = rawCondition
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  const canonical = CONDITION_ALIASES[key];
  if (!canonical) {
    throw new AlertError(`Unsupported alert conditionType: ${rawCondition}`, 400);
  }
  return canonical;
}

function normalizeThresholdAndTimeframe(conditionType, rawThreshold, rawTimeframe) {
  let threshold;
  if (conditionType === 'volume_breakout') {
    if (
      rawThreshold === undefined ||
      rawThreshold === null ||
      rawThreshold === '' ||
      Number(rawThreshold) === 0
    ) {
      threshold = 2;
    } else {
      threshold = Number(rawThreshold);
      if (!Number.isFinite(threshold) || threshold <= 0) {
        throw new AlertError('volume_breakout threshold must be a positive number (default 2)', 400);
      }
    }
  } else {
    if (rawThreshold === undefined || rawThreshold === null || rawThreshold === '') {
      throw new AlertError(`Numeric threshold is required for ${conditionType}`, 400);
    }
    threshold = Number(rawThreshold);
    if (!Number.isFinite(threshold)) {
      throw new AlertError(`Invalid numeric threshold for ${conditionType}`, 400);
    }

    if (conditionType === 'price_above' || conditionType === 'price_below') {
      if (threshold <= 0) {
        throw new AlertError(`${conditionType} threshold must be > 0`, 400);
      }
    } else if (conditionType === 'pct_rise' || conditionType === 'pct_drop') {
      if (Math.abs(threshold) <= 0) {
        throw new AlertError(`${conditionType} threshold must be non-zero`, 400);
      }
    } else if (conditionType === 'rsi_below' || conditionType === 'rsi_above') {
      if (threshold <= 0 || threshold >= 100) {
        throw new AlertError(`${conditionType} threshold must be between 0 and 100`, 400);
      }
    }
  }

  let timeframe = null;
  if (TECHNICAL_CONDITIONS.has(conditionType)) {
    const rawTf = rawTimeframe ? String(rawTimeframe).trim() : '1h';
    if (!isSupportedInterval(rawTf)) {
      throw new AlertError(`Unsupported alert timeframe: ${rawTf}`, 400);
    }
    timeframe = normalizeInterval(rawTf);
  } else if (rawTimeframe) {
    const rawTf = String(rawTimeframe).trim();
    if (!isSupportedInterval(rawTf)) {
      throw new AlertError(`Unsupported alert timeframe: ${rawTf}`, 400);
    }
    timeframe = normalizeInterval(rawTf);
  }

  return { threshold, timeframe };
}

function resolveUserId(rawUserId) {
  const clean = String(rawUserId || 'default').trim();
  return clean || 'default';
}

function mapAlertRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id || 'default',
    symbol: row.symbol,
    conditionType: row.condition_type,
    threshold: row.threshold,
    timeframe: row.timeframe || null,
    note: row.note || null,
    active: Boolean(row.active),
    triggeredCount: Number(row.triggered_count) || 0,
    lastTriggeredAt: row.last_triggered_at ?? null,
    createdAt: row.created_at,
  };
}

function resolveVapidKeys({ options = {}, sqliteDb }) {
  // 1. Explicit options.vapidKeys
  if (
    options.vapidKeys &&
    typeof options.vapidKeys.publicKey === 'string' &&
    options.vapidKeys.publicKey.trim() &&
    typeof options.vapidKeys.privateKey === 'string' &&
    options.vapidKeys.privateKey.trim()
  ) {
    return {
      publicKey: options.vapidKeys.publicKey.trim(),
      privateKey: options.vapidKeys.privateKey.trim(),
      source: 'options',
    };
  }

  // 2. Environment variables
  const envPub = String(options.vapidPublicKey || env.VAPID_PUBLIC_KEY || '').trim();
  const envPriv = String(options.vapidPrivateKey || env.VAPID_PRIVATE_KEY || '').trim();
  if (envPub && envPriv) {
    return {
      publicKey: envPub,
      privateKey: envPriv,
      source: 'env',
    };
  }

  // 3. In-memory DB without explicit vapidPath -> ephemeral in-memory keys (zero disk side effects in tests)
  const explicitFilePath = options.vapidPath || env.VAPID_FILE_PATH || '';
  if (sqliteDb?.dbPath === ':memory:' && !explicitFilePath) {
    const generated = webPush.generateVAPIDKeys();
    return {
      publicKey: generated.publicKey,
      privateKey: generated.privateKey,
      source: 'ephemeral',
    };
  }

  // 4. Persisted JSON file (load if valid, otherwise generate and save with 0o600)
  const targetPath = path.resolve(explicitFilePath || DEFAULT_VAPID_PATH);
  if (fs.existsSync(targetPath)) {
    try {
      const raw = fs.readFileSync(targetPath, 'utf8');
      const parsed = JSON.parse(raw);
      if (
        parsed &&
        typeof parsed.publicKey === 'string' &&
        parsed.publicKey.trim() &&
        typeof parsed.privateKey === 'string' &&
        parsed.privateKey.trim()
      ) {
        return {
          publicKey: parsed.publicKey.trim(),
          privateKey: parsed.privateKey.trim(),
          source: 'file',
          vapidPath: targetPath,
        };
      }
    } catch (_err) {
      // Regenerate below if file is unreadable or malformed
    }
  }

  const generated = webPush.generateVAPIDKeys();
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  fs.writeFileSync(
    targetPath,
    JSON.stringify(
      {
        publicKey: generated.publicKey,
        privateKey: generated.privateKey,
        createdAt: Date.now(),
      },
      null,
      2
    ),
    { mode: 0o600 }
  );

  return {
    publicKey: generated.publicKey,
    privateKey: generated.privateKey,
    source: 'generated_file',
    vapidPath: targetPath,
  };
}

function buildTriggerMessage(alert, triggerValue) {
  const sym = alert.symbol;
  const tf = alert.timeframe || '1h';
  let baseMsg;

  switch (alert.conditionType) {
    case 'price_above':
      baseMsg = `${sym} crossed above ${alert.threshold} (live: ${triggerValue})`;
      break;
    case 'price_below':
      baseMsg = `${sym} dropped below ${alert.threshold} (live: ${triggerValue})`;
      break;
    case 'pct_rise':
      baseMsg = `${sym} 24h change rose >= +${Math.abs(alert.threshold)}% (live: ${Number(
        triggerValue
      ).toFixed(2)}%)`;
      break;
    case 'pct_drop':
      baseMsg = `${sym} 24h change dropped <= -${Math.abs(alert.threshold)}% (live: ${Number(
        triggerValue
      ).toFixed(2)}%)`;
      break;
    case 'rsi_below':
      baseMsg = `${sym} (${tf}) RSI(14) reached ${Number(triggerValue).toFixed(2)} (<= ${
        alert.threshold
      })`;
      break;
    case 'rsi_above':
      baseMsg = `${sym} (${tf}) RSI(14) reached ${Number(triggerValue).toFixed(2)} (>= ${
        alert.threshold
      })`;
      break;
    case 'volume_breakout':
      baseMsg = `${sym} (${tf}) closed candle volume surged ${Number(triggerValue).toFixed(
        2
      )}x 20-SMA (>= ${alert.threshold}x)`;
      break;
    default:
      baseMsg = `${sym} alert triggered (${alert.conditionType}: ${triggerValue})`;
  }

  return alert.note ? `${baseMsg} — ${alert.note}` : baseMsg;
}

function createAlertPushService(options = {}) {
  const { sqliteDb, upstreamManager = null, screenerService = null } = options;
  if (!sqliteDb || !sqliteDb.db) {
    throw new Error('createAlertPushService requires sqliteDb');
  }

  const emitter = new EventEmitter();
  const db = sqliteDb.db;
  const taThrottleMs =
    options.taThrottleMs !== undefined ? Math.max(0, Number(options.taThrottleMs) || 0) : 30000;

  const vapidInfo = resolveVapidKeys({ options, sqliteDb });
  const vapidSubject = options.vapidSubject || env.VAPID_SUBJECT || 'mailto:alerts@eclipvion.local';
  const vapidDetails = {
    subject: vapidSubject,
    publicKey: vapidInfo.publicKey,
    privateKey: vapidInfo.privateKey,
  };

  webPush.setVapidDetails(vapidDetails.subject, vapidDetails.publicKey, vapidDetails.privateKey);

  const sendNotification =
    options.sendNotification ||
    options.pushSender ||
    ((sub, payload) => webPush.sendNotification(sub, payload, { vapidDetails }));

  // Prepared statements
  const listAllAlertsByUserStmt = db.prepare(
    'SELECT * FROM alerts WHERE user_id = ? ORDER BY created_at DESC, rowid DESC'
  );
  const listActiveAlertsByUserStmt = db.prepare(
    'SELECT * FROM alerts WHERE user_id = ? AND active = 1 ORDER BY created_at ASC'
  );
  const listActiveAlertsStmt = db.prepare(
    'SELECT * FROM alerts WHERE active = 1 ORDER BY created_at ASC'
  );
  const getAlertByIdStmt = db.prepare('SELECT * FROM alerts WHERE id = ?');
  const insertAlertStmt = db.prepare(`
    INSERT INTO alerts (
      id, user_id, symbol, condition_type, threshold, timeframe, note,
      active, triggered_count, last_triggered_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const upsertAlertStmt = db.prepare(`
    INSERT OR REPLACE INTO alerts (
      id, user_id, symbol, condition_type, threshold, timeframe, note,
      active, triggered_count, last_triggered_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const updateAlertStmt = db.prepare(`
    UPDATE alerts
    SET symbol = ?,
        condition_type = ?,
        threshold = ?,
        timeframe = ?,
        note = ?,
        active = ?
    WHERE id = ?
  `);
  const deleteAlertStmt = db.prepare('DELETE FROM alerts WHERE id = ?');
  const disarmTriggeredAlertStmt = db.prepare(`
    UPDATE alerts
    SET active = 0,
        triggered_count = triggered_count + 1,
        last_triggered_at = ?
    WHERE id = ? AND active = 1
  `);
  const countActiveAlertsStmt = db.prepare(
    'SELECT COUNT(*) AS cnt FROM alerts WHERE user_id = ? AND active = 1'
  );

  const upsertSubStmt = db.prepare(`
    INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET
      user_id = excluded.user_id,
      p256dh = excluded.p256dh,
      auth = excluded.auth
  `);
  const getSubByEndpointStmt = db.prepare(
    'SELECT * FROM push_subscriptions WHERE endpoint = ?'
  );
  const listSubsByUserStmt = db.prepare(
    'SELECT * FROM push_subscriptions WHERE user_id = ? ORDER BY created_at ASC'
  );
  const deleteSubByEndpointStmt = db.prepare(
    'DELETE FROM push_subscriptions WHERE endpoint = ?'
  );
  const countSubsStmt = db.prepare(
    'SELECT COUNT(*) AS cnt FROM push_subscriptions WHERE user_id = ?'
  );

  const lastTaCheckAt = new Map(); // 'BTCUSDT:1h' -> epoch ms
  const inflightTaChecks = new Map(); // 'BTCUSDT:1h' -> Promise
  const pendingDispatches = new Set();
  let closed = false;

  function isDbUsable() {
    return !closed && (typeof sqliteDb.isOpen !== 'function' || sqliteDb.isOpen());
  }

  function listAlerts({ activeOnly = false, userId = 'default' } = {}) {
    const uid = resolveUserId(userId);
    const rows = activeOnly
      ? listActiveAlertsByUserStmt.all(uid)
      : listAllAlertsByUserStmt.all(uid);
    return rows.map(mapAlertRow);
  }

  function getAlertById(id, userId = null) {
    if (!id) return null;
    const row = getAlertByIdStmt.get(String(id));
    if (!row) return null;
    if (userId !== null && userId !== undefined && resolveUserId(row.user_id) !== resolveUserId(userId)) {
      return null;
    }
    return mapAlertRow(row);
  }

  function createAlert(input = {}, userIdArg = null) {
    if (!input || typeof input !== 'object') {
      throw new AlertError('Alert payload must be an object', 400);
    }

    const uid = resolveUserId(userIdArg ?? input.userId);
    const symbol = normalizeSymbol(input.symbol);
    if (!symbol) {
      throw new AlertError('Valid trading pair symbol is required (e.g. BTCUSDT)', 400);
    }

    const rawCond = input.conditionType ?? input.condition_type ?? input.condition ?? input.type;
    const conditionType = normalizeConditionType(rawCond);
    const rawThreshold = input.threshold ?? input.targetPrice ?? input.value;
    const { threshold, timeframe } = normalizeThresholdAndTimeframe(
      conditionType,
      rawThreshold,
      input.timeframe
    );

    const id = input.id ? String(input.id).trim() : makeId('alt');
    const note =
      input.note !== undefined && input.note !== null && String(input.note).trim()
        ? String(input.note).trim().slice(0, 280)
        : null;
    const active = input.active === undefined ? 1 : input.active ? 1 : 0;
    const triggeredCount = Math.max(0, Math.floor(Number(input.triggeredCount) || 0));
    const lastTriggeredAt =
      input.lastTriggeredAt !== undefined && input.lastTriggeredAt !== null
        ? Number(input.lastTriggeredAt) || null
        : null;
    const createdAt = Number(input.createdAt) || Date.now();

    const stmt = input.allowReplace || input.id ? upsertAlertStmt : insertAlertStmt;
    stmt.run(
      id,
      uid,
      symbol,
      conditionType,
      threshold,
      timeframe,
      note,
      active,
      triggeredCount,
      lastTriggeredAt,
      createdAt
    );

    return getAlertById(id);
  }

  function updateAlert(id, patch = {}, userIdArg = null) {
    const cleanId = String(id || '').trim();
    if (!cleanId) {
      throw new AlertError('Alert id is required', 400);
    }

    const existing = getAlertByIdStmt.get(cleanId);
    if (!existing) {
      throw new AlertError(`Alert not found: ${cleanId}`, 404);
    }
    if (
      userIdArg !== null &&
      userIdArg !== undefined &&
      resolveUserId(existing.user_id) !== resolveUserId(userIdArg)
    ) {
      throw new AlertError(`Alert not found: ${cleanId}`, 404);
    }

    const nextSymbol =
      patch.symbol !== undefined ? normalizeSymbol(patch.symbol) : existing.symbol;
    if (!nextSymbol) {
      throw new AlertError('Valid trading pair symbol is required', 400);
    }

    const rawCond =
      patch.conditionType ?? patch.condition_type ?? patch.condition ?? existing.condition_type;
    const nextConditionType = normalizeConditionType(rawCond);

    const rawThreshold =
      patch.threshold !== undefined ? patch.threshold : existing.threshold;
    const rawTimeframe =
      patch.timeframe !== undefined ? patch.timeframe : existing.timeframe;

    const { threshold, timeframe } = normalizeThresholdAndTimeframe(
      nextConditionType,
      rawThreshold,
      rawTimeframe
    );

    const nextNote =
      patch.note !== undefined
        ? patch.note !== null && String(patch.note).trim()
          ? String(patch.note).trim().slice(0, 280)
          : null
        : existing.note;

    const nextActive =
      patch.active !== undefined ? (patch.active ? 1 : 0) : existing.active;

    updateAlertStmt.run(
      nextSymbol,
      nextConditionType,
      threshold,
      timeframe,
      nextNote,
      nextActive,
      cleanId
    );

    return getAlertById(cleanId);
  }

  function deleteAlert(id, userIdArg = null) {
    const cleanId = String(id || '').trim();
    if (!cleanId) return false;
    if (userIdArg !== null && userIdArg !== undefined) {
      const existing = getAlertByIdStmt.get(cleanId);
      if (!existing || resolveUserId(existing.user_id) !== resolveUserId(userIdArg)) {
        return false;
      }
    }
    const res = deleteAlertStmt.run(cleanId);
    return Number(res.changes) > 0;
  }

  function savePushSubscription(subInput = {}, userIdArg = 'default') {
    if (!subInput || typeof subInput !== 'object') {
      throw new AlertError('Push subscription object is required', 400);
    }

    const uid = resolveUserId(userIdArg ?? subInput.userId);
    const endpoint = typeof subInput.endpoint === 'string' ? subInput.endpoint.trim() : '';
    const p256dhRaw = subInput.keys?.p256dh ?? subInput.p256dh;
    const authRaw = subInput.keys?.auth ?? subInput.auth;
    const p256dh = typeof p256dhRaw === 'string' ? p256dhRaw.trim() : '';
    const auth = typeof authRaw === 'string' ? authRaw.trim() : '';

    if (!endpoint || !p256dh || !auth) {
      throw new AlertError(
        'Push subscription requires endpoint, keys.p256dh, and keys.auth',
        400
      );
    }

    const now = Date.now();
    const candidateId = subInput.id ? String(subInput.id).trim() : makeId('sub');
    upsertSubStmt.run(candidateId, uid, endpoint, p256dh, auth, now);

    const saved = getSubByEndpointStmt.get(endpoint);
    return {
      id: saved.id,
      userId: saved.user_id || 'default',
      endpoint: saved.endpoint,
      createdAt: saved.created_at,
    };
  }

  function removePushSubscription(endpoint) {
    const cleanEndpoint = typeof endpoint === 'string' ? endpoint.trim() : '';
    if (!cleanEndpoint) {
      throw new AlertError('Subscription endpoint is required', 400);
    }
    const res = deleteSubByEndpointStmt.run(cleanEndpoint);
    return Number(res.changes) > 0;
  }

  function listPushSubscriptions(userId = 'default') {
    const uid = resolveUserId(userId);
    return listSubsByUserStmt.all(uid).map((row) => ({
      id: row.id,
      userId: row.user_id || 'default',
      endpoint: row.endpoint,
      keys: {
        p256dh: row.p256dh,
        auth: row.auth,
      },
      createdAt: row.created_at,
    }));
  }

  function getStatus(userId = 'default') {
    const uid = resolveUserId(userId);
    const activeRow = countActiveAlertsStmt.get(uid);
    const subsRow = countSubsStmt.get(uid);
    return {
      vapidPublicKey: vapidInfo.publicKey,
      pushEnabled: true,
      activeAlertCount: Number(activeRow?.cnt) || 0,
      subscriptionCount: Number(subsRow?.cnt) || 0,
      runtimeNote: RUNTIME_NOTE,
    };
  }

  function _trackDispatch(promise) {
    const tracked = Promise.resolve(promise)
      .catch(() => {})
      .finally(() => {
        pendingDispatches.delete(tracked);
      });
    pendingDispatches.add(tracked);
    return tracked;
  }

  async function _dispatchWebPush(eventPayload) {
    if (!isDbUsable()) return;
    const ownerUid = resolveUserId(eventPayload.userId);
    const subs = listSubsByUserStmt.all(ownerUid);
    if (subs.length === 0) return;

    const pushBody = JSON.stringify({
      title: 'Eclipvion Trade Alert',
      body: eventPayload.message,
      symbol: eventPayload.symbol,
      conditionType: eventPayload.conditionType,
      triggerValue: eventPayload.triggerValue,
      triggeredAt: eventPayload.triggeredAt,
      url: '/',
    });

    await Promise.all(
      subs.map(async (subRow) => {
        const subObj = {
          endpoint: subRow.endpoint,
          keys: {
            p256dh: subRow.p256dh,
            auth: subRow.auth,
          },
        };
        try {
          await sendNotification(subObj, pushBody);
        } catch (err) {
          const statusCode = Number(err?.statusCode ?? err?.status);
          if ((statusCode === 410 || statusCode === 404) && isDbUsable()) {
            try {
              deleteSubByEndpointStmt.run(subRow.endpoint);
            } catch (_dbErr) {
              // Ignore cleanup errors if DB is shutting down
            }
          }
        }
      })
    );
  }

  function _triggerAlertRow(alertRow, { triggerValue, price, source }) {
    if (!isDbUsable()) return null;
    const now = Date.now();
    const res = disarmTriggeredAlertStmt.run(now, alertRow.id);
    if (!res || Number(res.changes) === 0) {
      return null;
    }

    const updatedAlert = mapAlertRow(getAlertByIdStmt.get(alertRow.id));
    const message = buildTriggerMessage(updatedAlert, triggerValue);

    const ownerUid = resolveUserId(alertRow.user_id);
    const eventPayload = {
      userId: ownerUid,
      alert: updatedAlert,
      triggerValue,
      price: Number.isFinite(Number(price)) ? Number(price) : null,
      symbol: updatedAlert.symbol,
      conditionType: updatedAlert.conditionType,
      threshold: updatedAlert.threshold,
      timeframe: updatedAlert.timeframe,
      message,
      source: source || upstreamManager?.activeProvider || 'live',
      triggeredAt: now,
    };

    emitter.emit('alert:triggered', eventPayload);

    const dispatchPromise = _trackDispatch(_dispatchWebPush(eventPayload));
    return { eventPayload, dispatchPromise };
  }

  function _evaluatePriceCondition(alertRow, tick) {
    if (!tick) return { matched: false, triggerValue: null };
    const price = Number(tick.price);
    const pct = Number(tick.priceChangePercent);

    switch (alertRow.condition_type) {
      case 'price_above':
        if (Number.isFinite(price) && price > 0 && price >= alertRow.threshold) {
          return { matched: true, triggerValue: price };
        }
        return { matched: false, triggerValue: null };

      case 'price_below':
        if (Number.isFinite(price) && price > 0 && price <= alertRow.threshold) {
          return { matched: true, triggerValue: price };
        }
        return { matched: false, triggerValue: null };

      case 'pct_rise':
        if (Number.isFinite(pct) && pct >= Math.abs(alertRow.threshold)) {
          return { matched: true, triggerValue: pct };
        }
        return { matched: false, triggerValue: null };

      case 'pct_drop':
        if (Number.isFinite(pct) && pct <= -Math.abs(alertRow.threshold)) {
          return { matched: true, triggerValue: pct };
        }
        return { matched: false, triggerValue: null };

      default:
        return { matched: false, triggerValue: null };
    }
  }

  async function _resolveTechnicalSnapshot(symbol, timeframe, indicatorOverrides) {
    const pairKey = `${symbol}:${timeframe}`;
    if (indicatorOverrides && typeof indicatorOverrides === 'object') {
      const ov = indicatorOverrides[pairKey] || indicatorOverrides[symbol];
      if (ov && typeof ov === 'object') {
        const volRatio =
          ov.volumeRatio !== undefined && ov.volumeRatio !== null
            ? Number(ov.volumeRatio)
            : ov.volumeBreakout === true
              ? 2.5
              : null;
        return {
          rsi14: ov.rsi14 !== undefined && ov.rsi14 !== null ? Number(ov.rsi14) : null,
          volumeRatio: volRatio,
          price: ov.price !== undefined && ov.price !== null ? Number(ov.price) : null,
          source: ov.source || 'override',
        };
      }
    }

    if (
      timeframe === '1h' &&
      screenerService &&
      typeof screenerService.getCachedIndicator === 'function'
    ) {
      const cached = screenerService.getCachedIndicator(symbol);
      if (cached && cached.status === 'READY') {
        return {
          rsi14: cached.rsi14,
          volumeRatio: cached.volumeRatio,
          price: cached.lastCandleClose,
          source: cached.source || 'screener_cache',
        };
      }
    }

    if (!upstreamManager || typeof upstreamManager.getKlines !== 'function') {
      return null;
    }

    const klineRes = await upstreamManager.getKlines(symbol, timeframe, 120);
    const candles = Array.isArray(klineRes) ? klineRes : klineRes?.candles || [];
    if (candles.length === 0) return null;

    const analysis = analyzeCandles(candles, false);
    const volumes = candles.map((c) => Number(c.volume) || 0);
    const volSma20 = calcSMA(volumes, 20);
    const closedIdx = candles.length >= 2 ? candles.length - 2 : 0;
    const closedVol = volumes[closedIdx] || 0;
    const avgVol = volSma20[closedIdx];
    const volumeRatio = avgVol !== null && avgVol !== undefined && avgVol > 0 ? closedVol / avgVol : null;

    return {
      rsi14: analysis?.rsi14 ?? null,
      volumeRatio,
      price: analysis?.price ?? null,
      source: klineRes?.source || upstreamManager.activeProvider || 'binance',
    };
  }

  function _evaluateTechnicalCondition(alertRow, taSnap) {
    if (!taSnap) return { matched: false, triggerValue: null };

    switch (alertRow.condition_type) {
      case 'rsi_below':
        if (
          taSnap.rsi14 !== null &&
          Number.isFinite(taSnap.rsi14) &&
          taSnap.rsi14 <= alertRow.threshold
        ) {
          return { matched: true, triggerValue: taSnap.rsi14 };
        }
        return { matched: false, triggerValue: null };

      case 'rsi_above':
        if (
          taSnap.rsi14 !== null &&
          Number.isFinite(taSnap.rsi14) &&
          taSnap.rsi14 >= alertRow.threshold
        ) {
          return { matched: true, triggerValue: taSnap.rsi14 };
        }
        return { matched: false, triggerValue: null };

      case 'volume_breakout': {
        const reqRatio = alertRow.threshold > 0 ? alertRow.threshold : 2;
        if (
          taSnap.volumeRatio !== null &&
          Number.isFinite(taSnap.volumeRatio) &&
          taSnap.volumeRatio >= reqRatio
        ) {
          return { matched: true, triggerValue: taSnap.volumeRatio };
        }
        return { matched: false, triggerValue: null };
      }

      default:
        return { matched: false, triggerValue: null };
    }
  }

  async function _evaluateTechnicalPairGroup(
    symbol,
    timeframe,
    alertRows,
    liveTick,
    indicatorOverrides
  ) {
    if (!isDbUsable() || alertRows.length === 0) return [];
    let taSnap = null;
    try {
      taSnap = await _resolveTechnicalSnapshot(symbol, timeframe, indicatorOverrides);
    } catch (_err) {
      return [];
    }
    if (!taSnap || !isDbUsable()) return [];

    const results = [];
    for (const row of alertRows) {
      const check = _evaluateTechnicalCondition(row, taSnap);
      if (check.matched) {
        const trig = _triggerAlertRow(row, {
          triggerValue: check.triggerValue,
          price: liveTick?.price ?? taSnap.price,
          source: taSnap.source || liveTick?.source,
        });
        if (trig) {
          results.push(trig);
        }
      }
    }
    return results;
  }

  function _onLiveTickers(tickerBatch) {
    if (!isDbUsable() || !Array.isArray(tickerBatch) || tickerBatch.length === 0) return;

    const activeRows = listActiveAlertsStmt.all();
    if (activeRows.length === 0) return;

    const neededSymbols = new Set(activeRows.map((r) => r.symbol));
    const tickBySymbol = new Map();
    for (const t of tickerBatch) {
      if (!t || !t.symbol) continue;
      const sym = String(t.symbol).toUpperCase();
      if (neededSymbols.has(sym)) {
        tickBySymbol.set(sym, t);
      }
    }

    if (tickBySymbol.size === 0) return;

    const taGroups = new Map(); // 'BTCUSDT:1h' -> { symbol, timeframe, rows: [], tick }

    for (const row of activeRows) {
      const tick = tickBySymbol.get(row.symbol);
      if (!tick) continue;

      if (TECHNICAL_CONDITIONS.has(row.condition_type)) {
        const tf = row.timeframe || '1h';
        const pairKey = `${row.symbol}:${tf}`;
        let group = taGroups.get(pairKey);
        if (!group) {
          group = { symbol: row.symbol, timeframe: tf, rows: [], tick };
          taGroups.set(pairKey, group);
        }
        group.rows.push(row);
      } else {
        const check = _evaluatePriceCondition(row, tick);
        if (check.matched) {
          _triggerAlertRow(row, {
            triggerValue: check.triggerValue,
            price: tick.price,
            source: tick.source,
          });
        }
      }
    }

    const now = Date.now();
    for (const [pairKey, group] of taGroups.entries()) {
      const lastChecked = lastTaCheckAt.get(pairKey) || 0;
      if (now - lastChecked < taThrottleMs) continue;
      if (inflightTaChecks.has(pairKey)) continue;

      lastTaCheckAt.set(pairKey, now);
      const p = _evaluateTechnicalPairGroup(
        group.symbol,
        group.timeframe,
        group.rows,
        group.tick,
        null
      )
        .catch(() => [])
        .finally(() => {
          inflightTaChecks.delete(pairKey);
        });
      inflightTaChecks.set(pairKey, p);
      _trackDispatch(p);
    }
  }

  async function evaluateNow({ tickers, indicatorOverrides } = {}) {
    if (!isDbUsable()) return { evaluatedCount: 0, triggered: [] };

    const activeRows = listActiveAlertsStmt.all();
    if (activeRows.length === 0) {
      return { evaluatedCount: 0, triggered: [] };
    }

    const sourceTickers = Array.isArray(tickers)
      ? tickers
      : upstreamManager && typeof upstreamManager.getCachedTickers === 'function'
        ? upstreamManager.getCachedTickers()
        : [];

    const tickBySymbol = new Map();
    for (const t of sourceTickers) {
      if (t && t.symbol) {
        tickBySymbol.set(String(t.symbol).toUpperCase(), t);
      }
    }

    const triggeredItems = [];
    const taGroups = new Map();

    for (const row of activeRows) {
      const tick = tickBySymbol.get(row.symbol);
      if (TECHNICAL_CONDITIONS.has(row.condition_type)) {
        const tf = row.timeframe || '1h';
        const pairKey = `${row.symbol}:${tf}`;
        let group = taGroups.get(pairKey);
        if (!group) {
          group = { symbol: row.symbol, timeframe: tf, rows: [], tick };
          taGroups.set(pairKey, group);
        }
        group.rows.push(row);
      } else if (tick) {
        const check = _evaluatePriceCondition(row, tick);
        if (check.matched) {
          const trig = _triggerAlertRow(row, {
            triggerValue: check.triggerValue,
            price: tick.price,
            source: tick.source,
          });
          if (trig) triggeredItems.push(trig);
        }
      }
    }

    for (const [, group] of taGroups.entries()) {
      const taTrigs = await _evaluateTechnicalPairGroup(
        group.symbol,
        group.timeframe,
        group.rows,
        group.tick,
        indicatorOverrides
      );
      for (const trig of taTrigs) {
        triggeredItems.push(trig);
      }
    }

    if (triggeredItems.length > 0) {
      await Promise.all(triggeredItems.map((item) => item.dispatchPromise));
    }

    return {
      evaluatedCount: activeRows.length,
      triggered: triggeredItems.map((item) => item.eventPayload),
    };
  }

  async function flushDispatches() {
    while (pendingDispatches.size > 0) {
      await Promise.allSettled(Array.from(pendingDispatches));
    }
  }

  const passiveTickEvaluation = Boolean(options.passiveTickEvaluation);

  if (!passiveTickEvaluation && upstreamManager && typeof upstreamManager.on === 'function') {
    upstreamManager.on('tickers', _onLiveTickers);
  }

  async function shutdown() {
    if (closed) return;
    closed = true;
    if (upstreamManager && typeof upstreamManager.off === 'function') {
      upstreamManager.off('tickers', _onLiveTickers);
    }
    await flushDispatches();
    inflightTaChecks.clear();
    lastTaCheckAt.clear();
  }

  return {
    on: emitter.on.bind(emitter),
    off: emitter.off.bind(emitter),
    once: emitter.once.bind(emitter),
    emit: emitter.emit.bind(emitter),
    listAlerts,
    getAlertById,
    createAlert,
    updateAlert,
    deleteAlert,
    savePushSubscription,
    removePushSubscription,
    listPushSubscriptions,
    getStatus,
    evaluateNow,
    flushDispatches,
    shutdown,
    vapidPublicKey: vapidInfo.publicKey,
    vapidSource: vapidInfo.source,
  };
}

module.exports = {
  createAlertPushService,
  AlertError,
  normalizeConditionType,
  RUNTIME_NOTE,
};
