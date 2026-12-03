const crypto = require('node:crypto');
const express = require('express');
const { PaperTradeError } = require('../services/paperTrade.engine');
const { normalizeConditionType } = require('../services/alertPush.service');
const { normalizeSymbol } = require('../providers/providerUtils');
const { DEFAULT_WALLET } = require('../db/sqlite');

function makeImportId(prefix) {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

function buildScopedPrefKey(userId, key) {
  const uid = String(userId || 'default').trim() || 'default';
  return uid === 'default' ? key : `${uid}::${key}`;
}

function readPreferencesMap(db, userId = 'default') {
  const uid = String(userId || 'default').trim() || 'default';
  const rows = db
    .prepare('SELECT key, value_json, updated_at FROM user_preferences ORDER BY key ASC')
    .all();
  const preferences = {};
  let latestUpdatedAt = 0;
  const prefix = `${uid}::`;

  for (const row of rows) {
    let exposedKey = null;
    if (uid === 'default') {
      if (!row.key.includes('::')) {
        exposedKey = row.key;
      }
    } else if (row.key.startsWith(prefix)) {
      exposedKey = row.key.slice(prefix.length);
    }

    if (!exposedKey) continue;
    if (row.updated_at > latestUpdatedAt) {
      latestUpdatedAt = row.updated_at;
    }
    try {
      preferences[exposedKey] = JSON.parse(row.value_json);
    } catch (_err) {
      preferences[exposedKey] = row.value_json;
    }
  }

  return { preferences, updatedAt: latestUpdatedAt || null };
}

function createSyncRouter({ sqliteDb, paperTradeEngine, alertPushService = null }) {
  const router = express.Router();
  const db = sqliteDb.db;

  const upsertPrefStmt = db.prepare(`
    INSERT INTO user_preferences (key, value_json, updated_at)
    VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET
      value_json = excluded.value_json,
      updated_at = excluded.updated_at
  `);

  // GET /api/v1/sync/preferences
  router.get('/preferences', (req, res, next) => {
    try {
      const userId = req.userId || 'default';
      const { preferences, updatedAt } = readPreferencesMap(db, userId);
      return res.json({
        ok: true,
        preferences,
        updatedAt,
        data: preferences,
      });
    } catch (err) {
      return next(err);
    }
  });

  // PUT /api/v1/sync/preferences/:key
  router.put('/preferences/:key', (req, res, next) => {
    try {
      const userId = req.userId || 'default';
      const key = String(req.params.key || '').trim();
      if (!key || key.length > 128 || key.includes('::')) {
        throw new PaperTradeError('Valid preference key (1-128 chars) is required', 400);
      }

      const body = req.body;
      const value =
        body && typeof body === 'object' && Object.prototype.hasOwnProperty.call(body, 'value')
          ? body.value
          : body;

      if (value === undefined) {
        throw new PaperTradeError('Preference value is required', 400);
      }

      const now = Date.now();
      const scopedKey = buildScopedPrefKey(userId, key);
      upsertPrefStmt.run(scopedKey, JSON.stringify(value), now);

      return res.json({
        ok: true,
        key,
        value,
        updatedAt: now,
      });
    } catch (err) {
      return next(err);
    }
  });

  // POST /api/v1/sync/import-local
  router.post('/import-local', (req, res, next) => {
    try {
      const userId = req.userId || 'default';
      const payload = req.body;
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new PaperTradeError('Import payload must be a JSON object', 400);
      }

      const replaceExisting = payload.replace !== false;

      const runImportTx = sqliteDb.transaction(() => {
        const now = Date.now();
        sqliteDb.ensureUserWallet(userId, DEFAULT_WALLET.initialBalanceUsdt);
        const counts = {
          wallet: false,
          openPositions: 0,
          openOrders: 0,
          trades: 0,
          equityCurve: 0,
          alerts: 0,
          preferences: 0,
        };

        // 1. Wallet
        if (payload.wallet !== undefined && payload.wallet !== null) {
          if (typeof payload.wallet !== 'object' || Array.isArray(payload.wallet)) {
            throw new PaperTradeError('wallet must be an object', 400);
          }
          const w = payload.wallet;
          const balanceUsdt = Number(
            w.balanceUsdt ?? w.balance_usdt ?? w.balance ?? DEFAULT_WALLET.balanceUsdt
          );
          const initialBalanceUsdt = Number(
            w.initialBalanceUsdt ??
              w.initial_balance_usdt ??
              w.initialBalance ??
              DEFAULT_WALLET.initialBalanceUsdt
          );
          const realizedPnl = Number(w.realizedPnl ?? w.realized_pnl ?? 0);
          const spotFeeRate = Number(
            w.spotFeeRate ?? w.spot_fee_rate ?? DEFAULT_WALLET.spotFeeRate
          );
          const futuresMakerFeeRate = Number(
            w.futuresMakerFeeRate ??
              w.futures_maker_fee_rate ??
              DEFAULT_WALLET.futuresMakerFeeRate
          );
          const futuresTakerFeeRate = Number(
            w.futuresTakerFeeRate ??
              w.futures_taker_fee_rate ??
              DEFAULT_WALLET.futuresTakerFeeRate
          );

          if (!Number.isFinite(balanceUsdt) || balanceUsdt < 0) {
            throw new PaperTradeError('Imported wallet balanceUsdt must be >= 0', 400);
          }
          if (!Number.isFinite(initialBalanceUsdt) || initialBalanceUsdt <= 0) {
            throw new PaperTradeError('Imported wallet initialBalanceUsdt must be > 0', 400);
          }

          db.prepare(`
            UPDATE wallets
            SET balance_usdt = ?,
                initial_balance_usdt = ?,
                realized_pnl = ?,
                spot_fee_rate = ?,
                futures_maker_fee_rate = ?,
                futures_taker_fee_rate = ?,
                updated_at = ?
            WHERE id = ?
          `).run(
            balanceUsdt,
            initialBalanceUsdt,
            Number.isFinite(realizedPnl) ? realizedPnl : 0,
            Number.isFinite(spotFeeRate) && spotFeeRate >= 0 ? spotFeeRate : DEFAULT_WALLET.spotFeeRate,
            Number.isFinite(futuresMakerFeeRate) && futuresMakerFeeRate >= 0
              ? futuresMakerFeeRate
              : DEFAULT_WALLET.futuresMakerFeeRate,
            Number.isFinite(futuresTakerFeeRate) && futuresTakerFeeRate >= 0
              ? futuresTakerFeeRate
              : DEFAULT_WALLET.futuresTakerFeeRate,
            now,
            userId
          );
          counts.wallet = true;
        }

        // 2. Open Orders
        if (payload.openOrders !== undefined) {
          if (!Array.isArray(payload.openOrders)) {
            throw new PaperTradeError('openOrders must be an array', 400);
          }
          if (replaceExisting) {
            db.prepare("DELETE FROM orders WHERE user_id = ? AND status = 'open'").run(userId);
          }

          const insertOrd = db.prepare(`
            INSERT OR REPLACE INTO orders (
              id, user_id, symbol, market_type, side, order_type, price, quantity,
              locked_margin_usdt, leverage, tp_price, sl_price, status,
              fee_usdt, reject_reason, created_at, filled_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);

          for (const ord of payload.openOrders) {
            const symbol = normalizeSymbol(ord?.symbol);
            const price = Number(ord?.price);
            const quantity = Number(ord?.quantity ?? ord?.qty);
            if (!symbol || !Number.isFinite(price) || price <= 0 || !Number.isFinite(quantity) || quantity <= 0) {
              throw new PaperTradeError('Invalid openOrder entry in import payload', 400);
            }
            const marketType =
              String(ord.marketType || ord.market_type || 'futures').toLowerCase() === 'spot'
                ? 'spot'
                : 'futures';
            const side =
              String(ord.side || 'long').toLowerCase() === 'short' ? 'short' : 'long';
            const leverage = marketType === 'spot' ? 1 : Math.max(1, Math.floor(Number(ord.leverage) || 1));
            const lockedMargin = Number(
              ord.lockedMarginUsdt ?? ord.locked_margin_usdt ?? (price * quantity) / leverage
            );

            const ordId =
              userId === 'default' && ord.id ? String(ord.id) : makeImportId('ord');
            insertOrd.run(
              ordId,
              userId,
              symbol,
              marketType,
              side,
              String(ord.orderType || ord.order_type || 'limit').toLowerCase(),
              price,
              quantity,
              Number.isFinite(lockedMargin) && lockedMargin >= 0 ? lockedMargin : 0,
              leverage,
              ord.tpPrice ?? ord.tp_price ?? null,
              ord.slPrice ?? ord.sl_price ?? null,
              String(ord.status || 'open').toLowerCase(),
              Number(ord.feeUsdt ?? ord.fee_usdt) || 0,
              ord.rejectReason ?? ord.reject_reason ?? null,
              Number(ord.createdAt ?? ord.created_at) || now,
              ord.filledAt ?? ord.filled_at ?? null
            );
            counts.openOrders += 1;
          }
        }

        // 3. Open Positions
        if (payload.openPositions !== undefined) {
          if (!Array.isArray(payload.openPositions)) {
            throw new PaperTradeError('openPositions must be an array', 400);
          }
          if (replaceExisting) {
            db.prepare("DELETE FROM positions WHERE user_id = ? AND status = 'open'").run(userId);
          }

          const insertPos = db.prepare(`
            INSERT OR REPLACE INTO positions (
              id, user_id, symbol, market_type, side, entry_price, quantity, margin_usdt,
              leverage, liq_price, tp_price, sl_price, realized_pnl,
              funding_paid_usdt, last_funding_time, status, opened_at, closed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);

          for (const pos of payload.openPositions) {
            const symbol = normalizeSymbol(pos?.symbol);
            const entryPrice = Number(pos?.entryPrice ?? pos?.entry_price);
            const quantity = Number(pos?.quantity ?? pos?.qty);
            if (
              !symbol ||
              !Number.isFinite(entryPrice) ||
              entryPrice <= 0 ||
              !Number.isFinite(quantity) ||
              quantity <= 0
            ) {
              throw new PaperTradeError('Invalid openPosition entry in import payload', 400);
            }

            const marketType =
              String(pos.marketType || pos.market_type || 'futures').toLowerCase() === 'spot'
                ? 'spot'
                : 'futures';
            const side =
              String(pos.side || 'long').toLowerCase() === 'short' ? 'short' : 'long';
            const leverage =
              marketType === 'spot' ? 1 : Math.max(1, Math.floor(Number(pos.leverage) || 1));
            const marginUsdt = Number(
              pos.marginUsdt ?? pos.margin_usdt ?? (entryPrice * quantity) / leverage
            );
            const filters = paperTradeEngine.getSymbolFilters(symbol);
            const rawLiq = pos.liqPrice ?? pos.liq_price;
            const liqPrice =
              rawLiq !== undefined && rawLiq !== null
                ? Number(rawLiq)
                : paperTradeEngine._computeLiqPrice({
                    side,
                    marketType,
                    entryPrice,
                    leverage,
                    tickSize: filters.tickSize,
                  });

            const posId =
              userId === 'default' && pos.id ? String(pos.id) : makeImportId('pos');
            insertPos.run(
              posId,
              userId,
              symbol,
              marketType,
              side,
              entryPrice,
              quantity,
              Number.isFinite(marginUsdt) && marginUsdt > 0
                ? marginUsdt
                : (entryPrice * quantity) / leverage,
              leverage,
              liqPrice,
              pos.tpPrice ?? pos.tp_price ?? null,
              pos.slPrice ?? pos.sl_price ?? null,
              Number(pos.realizedPnl ?? pos.realized_pnl) || 0,
              Number(pos.fundingPaidUsdt ?? pos.funding_paid_usdt) || 0,
              pos.lastFundingTime ?? pos.last_funding_time ?? null,
              String(pos.status || 'open').toLowerCase(),
              Number(pos.openedAt ?? pos.opened_at) || now,
              pos.closedAt ?? pos.closed_at ?? null
            );
            counts.openPositions += 1;
          }
        }

        // 4. Trades Journal
        if (payload.trades !== undefined) {
          if (!Array.isArray(payload.trades)) {
            throw new PaperTradeError('trades must be an array', 400);
          }
          if (replaceExisting) {
            db.prepare('DELETE FROM trades_journal WHERE user_id = ?').run(userId);
          }

          const insertTrade = db.prepare(`
            INSERT OR REPLACE INTO trades_journal (
              id, user_id, position_id, order_id, symbol, market_type, side, action,
              exec_price, quantity, fee_usdt, pnl_usdt, roe_pct, notes, executed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);

          for (const trd of payload.trades) {
            const symbol = normalizeSymbol(trd?.symbol);
            const execPrice = Number(trd?.execPrice ?? trd?.exec_price ?? trd?.price);
            const quantity = Number(trd?.quantity ?? trd?.qty);
            if (
              !symbol ||
              !Number.isFinite(execPrice) ||
              execPrice <= 0 ||
              !Number.isFinite(quantity) ||
              quantity <= 0
            ) {
              throw new PaperTradeError('Invalid trade entry in import payload', 400);
            }

            const trdId =
              userId === 'default' && trd.id ? String(trd.id) : makeImportId('trd');
            insertTrade.run(
              trdId,
              userId,
              trd.positionId ?? trd.position_id ?? null,
              trd.orderId ?? trd.order_id ?? null,
              symbol,
              String(trd.marketType || trd.market_type || 'futures').toLowerCase(),
              String(trd.side || 'long').toLowerCase(),
              String(trd.action || 'close').toLowerCase(),
              execPrice,
              quantity,
              Number(trd.feeUsdt ?? trd.fee_usdt) || 0,
              Number(trd.pnlUsdt ?? trd.pnl_usdt ?? trd.pnl) || 0,
              Number(trd.roePct ?? trd.roe_pct) || 0,
              trd.notes ?? null,
              Number(trd.executedAt ?? trd.executed_at ?? trd.timestamp) || now
            );
            counts.trades += 1;
          }
        }

        // 5. Equity Curve
        if (payload.equityCurve !== undefined) {
          if (!Array.isArray(payload.equityCurve)) {
            throw new PaperTradeError('equityCurve must be an array', 400);
          }
          if (replaceExisting) {
            db.prepare('DELETE FROM equity_snapshots WHERE user_id = ?').run(userId);
          }

          const insertSnap = db.prepare(`
            INSERT INTO equity_snapshots (
              user_id, timestamp, total_equity, available_balance, used_margin, unrealized_pnl, realized_pnl
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
          `);

          for (const snap of payload.equityCurve) {
            const totalEquity = Number(snap?.totalEquity ?? snap?.total_equity ?? snap?.equity);
            if (!Number.isFinite(totalEquity)) {
              throw new PaperTradeError('Invalid equityCurve snapshot in import payload', 400);
            }
            insertSnap.run(
              userId,
              Number(snap.timestamp ?? snap.ts) || now,
              totalEquity,
              Number(snap.availableBalance ?? snap.available_balance ?? totalEquity),
              Number(snap.usedMargin ?? snap.used_margin) || 0,
              Number(snap.unrealizedPnl ?? snap.unrealized_pnl) || 0,
              Number(snap.realizedPnl ?? snap.realized_pnl) || 0
            );
            counts.equityCurve += 1;
          }
        }

        // 6. Alerts
        if (payload.alerts !== undefined) {
          if (!Array.isArray(payload.alerts)) {
            throw new PaperTradeError('alerts must be an array', 400);
          }
          if (replaceExisting) {
            db.prepare('DELETE FROM alerts WHERE user_id = ?').run(userId);
          }

          const insertAlertFallback = db.prepare(`
            INSERT OR REPLACE INTO alerts (
              id, user_id, symbol, condition_type, threshold, timeframe, note,
              active, triggered_count, last_triggered_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);

          for (const al of payload.alerts) {
            const altId =
              userId === 'default' && al?.id ? String(al.id) : makeImportId('alt');
            if (alertPushService && typeof alertPushService.createAlert === 'function') {
              alertPushService.createAlert(
                {
                  id: altId,
                  symbol: al?.symbol,
                  conditionType:
                    al?.conditionType ?? al?.condition_type ?? al?.condition ?? al?.type,
                  threshold: al?.threshold ?? al?.targetPrice ?? al?.value,
                  timeframe: al?.timeframe ?? null,
                  note: al?.note ?? null,
                  active: al?.active !== undefined ? Boolean(al.active) : true,
                  triggeredCount: al?.triggeredCount ?? al?.triggered_count ?? 0,
                  lastTriggeredAt: al?.lastTriggeredAt ?? al?.last_triggered_at ?? null,
                  createdAt: Number(al?.createdAt ?? al?.created_at) || now,
                  allowReplace: true,
                },
                userId
              );
            } else {
              const symbol = normalizeSymbol(al?.symbol);
              const conditionType = normalizeConditionType(
                al?.conditionType ?? al?.condition_type ?? al?.condition ?? al?.type
              );
              const rawThr = al?.threshold ?? al?.targetPrice ?? al?.value;
              const threshold =
                conditionType === 'volume_breakout' && (rawThr === undefined || Number(rawThr) === 0)
                  ? 2
                  : Number(rawThr);
              if (!symbol || !Number.isFinite(threshold)) {
                throw new PaperTradeError('Invalid alert entry in import payload', 400);
              }
              insertAlertFallback.run(
                altId,
                userId,
                symbol,
                conditionType,
                threshold,
                al?.timeframe ? String(al.timeframe) : null,
                al?.note ? String(al.note) : null,
                al?.active === undefined ? 1 : al.active ? 1 : 0,
                Number(al?.triggeredCount ?? al?.triggered_count) || 0,
                al?.lastTriggeredAt ?? al?.last_triggered_at ?? null,
                Number(al?.createdAt ?? al?.created_at) || now
              );
            }
            counts.alerts += 1;
          }
        }

        // 7. User Preferences
        if (payload.preferences !== undefined && payload.preferences !== null) {
          if (typeof payload.preferences !== 'object' || Array.isArray(payload.preferences)) {
            throw new PaperTradeError('preferences must be an object map', 400);
          }
          for (const [key, val] of Object.entries(payload.preferences)) {
            const cleanKey = String(key).trim();
            if (!cleanKey || cleanKey.includes('::')) continue;
            upsertPrefStmt.run(buildScopedPrefKey(userId, cleanKey), JSON.stringify(val), now);
            counts.preferences += 1;
          }
        }

        return counts;
      });

      const imported = runImportTx();
      const summary = paperTradeEngine.getSummary(userId);
      const { preferences } = readPreferencesMap(db, userId);
      const alerts =
        alertPushService && typeof alertPushService.listAlerts === 'function'
          ? alertPushService.listAlerts({ userId })
          : db.prepare('SELECT * FROM alerts WHERE user_id = ? ORDER BY created_at DESC').all(userId);
      paperTradeEngine._emitPortfolioEvent('sync_imported', { userId, summary });

      return res.json({
        ok: true,
        imported,
        summary,
        alerts,
        preferences,
      });
    } catch (err) {
      return next(err);
    }
  });

  // GET /api/v1/sync/export-all
  router.get('/export-all', (req, res, next) => {
    try {
      const userId = req.userId || 'default';
      const summary = paperTradeEngine.getSummary(userId);
      const journal = paperTradeEngine.getJournal(userId);
      const { preferences } = readPreferencesMap(db, userId);
      const positionHistory = db
        .prepare('SELECT * FROM positions WHERE user_id = ? ORDER BY opened_at DESC LIMIT 1000')
        .all(userId);
      const alerts =
        alertPushService && typeof alertPushService.listAlerts === 'function'
          ? alertPushService.listAlerts({ userId })
          : db.prepare('SELECT * FROM alerts WHERE user_id = ? ORDER BY created_at DESC').all(userId);

      const exportBundle = {
        version: '2.0.0',
        userId,
        user: req.user || null,
        exportedAt: Date.now(),
        wallet: summary.wallet,
        openPositions: summary.openPositions,
        openOrders: summary.openOrders,
        orderHistory: journal.orderHistory,
        positionHistory,
        trades: journal.trades,
        equityCurve: journal.equityCurve,
        alerts,
        preferences,
      };

      return res.json({
        ok: true,
        ...exportBundle,
        data: exportBundle,
      });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = {
  createSyncRouter,
  readPreferencesMap,
  buildScopedPrefKey,
};
