const EventEmitter = require('node:events');
const crypto = require('node:crypto');
const Decimal = require('decimal.js');
const {
  roundPrice,
  roundQuantity,
  validateOrderFilters,
} = require('../shared/exchangeFilters.mjs');
const { normalizeSymbol } = require('../providers/providerUtils');
const { DEFAULT_WALLET } = require('../db/sqlite');

const Dec = Decimal.clone({
  precision: 28,
  rounding: Decimal.ROUND_HALF_UP,
});

const DEFAULT_SYMBOL_FILTERS = Object.freeze({
  tickSize: '0.00000001',
  stepSize: '0.000001',
  minQty: '0.000001',
  minNotional: '5',
});

const MAINT_MARGIN_RATE = new Dec('0.004');

const CLOSED_TRADE_ACTIONS = new Set([
  'close',
  'partial_close',
  'tp_hit',
  'sl_hit',
  'liquidated',
]);

class PaperTradeError extends Error {
  constructor(message, status = 400, code = 'PAPER_TRADE_ERROR') {
    super(message);
    this.name = 'PaperTradeError';
    this.status = status;
    this.code = code;
  }
}

function toDbNum(val, decimals = 8) {
  return Number(new Dec(val || 0).toDecimalPlaces(decimals, Dec.ROUND_HALF_UP).toString());
}

function makeId(prefix) {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function mapWalletRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    balanceUsdt: row.balance_usdt,
    availableBalanceUsdt: row.balance_usdt,
    initialBalanceUsdt: row.initial_balance_usdt,
    realizedPnl: row.realized_pnl,
    realizedPnlUsdt: row.realized_pnl,
    spotFeeRate: row.spot_fee_rate,
    futuresMakerFeeRate: row.futures_maker_fee_rate,
    futuresTakerFeeRate: row.futures_taker_fee_rate,
    updatedAt: row.updated_at,
  };
}

function resolveUserId(rawUserId) {
  const clean = String(rawUserId || 'default').trim();
  return clean || 'default';
}

function mapOrderRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id || 'default',
    symbol: row.symbol,
    marketType: row.market_type,
    side: row.side,
    orderType: row.order_type,
    price: row.price,
    filledPrice: row.status === 'filled' ? row.price : null,
    quantity: row.quantity,
    lockedMarginUsdt: row.locked_margin_usdt,
    leverage: row.leverage,
    tpPrice: row.tp_price,
    slPrice: row.sl_price,
    status: row.status,
    feeUsdt: row.fee_usdt,
    rejectReason: row.reject_reason,
    createdAt: row.created_at,
    filledAt: row.filled_at,
  };
}

function mapPositionRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id || 'default',
    symbol: row.symbol,
    marketType: row.market_type,
    side: row.side,
    entryPrice: row.entry_price,
    quantity: row.quantity,
    marginUsdt: row.margin_usdt,
    leverage: row.leverage,
    liqPrice: row.liq_price,
    liquidationPrice: row.liq_price,
    tpPrice: row.tp_price,
    slPrice: row.sl_price,
    realizedPnl: row.realized_pnl,
    realizedPnlUsdt: row.realized_pnl,
    fundingPaidUsdt: row.funding_paid_usdt,
    lastFundingTime: row.last_funding_time,
    status: row.status,
    openedAt: row.opened_at,
    closedAt: row.closed_at,
  };
}

function mapTradeRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id || 'default',
    positionId: row.position_id,
    orderId: row.order_id,
    symbol: row.symbol,
    marketType: row.market_type,
    side: row.side,
    action: row.action,
    closeReason: row.action,
    entryPrice: row.pos_entry_price ?? row.exec_price,
    execPrice: row.exec_price,
    exitPrice: row.exec_price,
    leverage: row.pos_leverage ?? 1,
    quantity: row.quantity,
    feeUsdt: row.fee_usdt,
    pnlUsdt: row.pnl_usdt,
    realizedPnlUsdt: row.pnl_usdt,
    roePct: row.roe_pct,
    notes: row.notes,
    openedAt: row.pos_opened_at ?? row.executed_at,
    executedAt: row.executed_at,
    closedAt: row.executed_at,
  };
}

function mapSnapshotRow(row) {
  if (!row) return null;
  const balancePlusMargin = Number(((row.available_balance || 0) + (row.used_margin || 0)).toFixed(6));
  return {
    id: row.id,
    timestamp: row.timestamp,
    totalEquity: row.total_equity,
    totalEquityUsdt: row.total_equity,
    availableBalance: row.available_balance,
    balanceUsdt: balancePlusMargin,
    usedMargin: row.used_margin,
    unrealizedPnl: row.unrealized_pnl,
    unrealizedPnlUsdt: row.unrealized_pnl,
    realizedPnl: row.realized_pnl,
  };
}

function normalizePriceBatchInput(tickersInput) {
  const entries = [];
  if (!tickersInput) return entries;

  if (tickersInput instanceof Map) {
    for (const [rawSym, val] of tickersInput.entries()) {
      const symbol = normalizeSymbol(val?.symbol || rawSym);
      const price = typeof val === 'number' ? val : Number(val?.price ?? val?.lastPrice);
      if (symbol && Number.isFinite(price) && price > 0) {
        entries.push({
          symbol,
          price,
          bestBid: Number(val?.bestBid) > 0 ? Number(val.bestBid) : null,
          bestAsk: Number(val?.bestAsk) > 0 ? Number(val.bestAsk) : null,
          updatedAt: Number(val?.updatedAt) || Date.now(),
        });
      }
    }
    return entries;
  }

  if (Array.isArray(tickersInput)) {
    for (const item of tickersInput) {
      if (!item) continue;
      const symbol = normalizeSymbol(item.symbol);
      const price = Number(item.price ?? item.lastPrice);
      if (symbol && Number.isFinite(price) && price > 0) {
        entries.push({
          symbol,
          price,
          bestBid: Number(item.bestBid) > 0 ? Number(item.bestBid) : null,
          bestAsk: Number(item.bestAsk) > 0 ? Number(item.bestAsk) : null,
          updatedAt: Number(item.updatedAt) || Date.now(),
        });
      }
    }
    return entries;
  }

  if (typeof tickersInput === 'object') {
    for (const [rawSym, val] of Object.entries(tickersInput)) {
      const symbol = normalizeSymbol(val?.symbol || rawSym);
      const price = typeof val === 'number' ? val : Number(val?.price ?? val?.lastPrice);
      if (symbol && Number.isFinite(price) && price > 0) {
        entries.push({
          symbol,
          price,
          bestBid: Number(val?.bestBid) > 0 ? Number(val.bestBid) : null,
          bestAsk: Number(val?.bestAsk) > 0 ? Number(val.bestAsk) : null,
          updatedAt: Number(val?.updatedAt) || Date.now(),
        });
      }
    }
  }

  return entries;
}

class PaperTradeEngine extends EventEmitter {
  constructor({
    sqliteDb,
    upstreamManager = null,
    depthSyncService = null,
    symbolFilters = null,
    passiveTickMatching = false,
  }) {
    super();
    if (!sqliteDb) {
      throw new Error('PaperTradeEngine requires a sqliteDb instance');
    }

    this.sqlite = sqliteDb;
    this.db = sqliteDb.db;
    this.upstreamManager = upstreamManager;
    this.depthSyncService = depthSyncService;
    this.passiveTickMatching = Boolean(passiveTickMatching);

    this.livePrices = new Map(); // symbol -> { price, bestBid, bestAsk, updatedAt }
    this.symbolFiltersMap = new Map();
    this._lastExchangeInfoSyncAt = 0;

    if (symbolFilters) {
      this._loadCustomFilters(symbolFilters);
    }

    this._prepareStatements();

    this._onUpstreamTickers = (tickers) => {
      try {
        this.onPriceBatch(tickers);
      } catch (_err) {
        // Keep 24/7 stream resilient against individual malformed ticks
      }
    };

    this._onUpstreamKline = (payload) => {
      const price = Number(payload?.kline?.close);
      if (payload?.symbol && Number.isFinite(price) && price > 0) {
        try {
          this.onPriceBatch([
            {
              symbol: payload.symbol,
              price,
              updatedAt: Number(payload.updatedAt) || Date.now(),
            },
          ]);
        } catch (_err) {}
      }
    };

    this._onUpstreamAggTrade = (payload) => {
      const price = Number(payload?.p);
      if (payload?.symbol && Number.isFinite(price) && price > 0) {
        try {
          this.onPriceBatch([
            {
              symbol: payload.symbol,
              price,
              updatedAt: Number(payload.T || payload.E) || Date.now(),
            },
          ]);
        } catch (_err) {}
      }
    };

    if (this.upstreamManager && typeof this.upstreamManager.on === 'function') {
      this.upstreamManager.on('tickers', this._onUpstreamTickers);
      this.upstreamManager.on('kline', this._onUpstreamKline);
      this.upstreamManager.on('aggTrade', this._onUpstreamAggTrade);
    }
  }

  _loadCustomFilters(symbolFilters) {
    if (symbolFilters instanceof Map) {
      for (const [sym, f] of symbolFilters.entries()) {
        this.setSymbolFilters(sym, f);
      }
    } else if (Array.isArray(symbolFilters)) {
      for (const item of symbolFilters) {
        if (item && item.symbol) {
          this.setSymbolFilters(item.symbol, item);
        }
      }
    } else if (typeof symbolFilters === 'object') {
      for (const [sym, f] of Object.entries(symbolFilters)) {
        this.setSymbolFilters(sym, f);
      }
    }
  }

  setSymbolFilters(symbol, filters = {}) {
    const norm = normalizeSymbol(symbol);
    if (!norm) return;
    this.symbolFiltersMap.set(norm, {
      tickSize: String(filters.tickSize || DEFAULT_SYMBOL_FILTERS.tickSize),
      stepSize: String(filters.stepSize || DEFAULT_SYMBOL_FILTERS.stepSize),
      minQty: String(filters.minQty ?? DEFAULT_SYMBOL_FILTERS.minQty),
      minNotional: String(filters.minNotional ?? DEFAULT_SYMBOL_FILTERS.minNotional),
    });
  }

  _syncExchangeFiltersFromUpstream() {
    const cache = this.upstreamManager?.exchangeInfoCache;
    if (!cache || !Array.isArray(cache.symbols) || cache.symbols.length === 0) {
      return;
    }
    if (cache.updatedAt && cache.updatedAt === this._lastExchangeInfoSyncAt) {
      return;
    }
    for (const s of cache.symbols) {
      if (!s || !s.symbol) continue;
      this.symbolFiltersMap.set(String(s.symbol).toUpperCase(), {
        tickSize: String(s.tickSize || DEFAULT_SYMBOL_FILTERS.tickSize),
        stepSize: String(s.stepSize || DEFAULT_SYMBOL_FILTERS.stepSize),
        minQty: String(s.minQty ?? DEFAULT_SYMBOL_FILTERS.minQty),
        minNotional: String(s.minNotional ?? DEFAULT_SYMBOL_FILTERS.minNotional),
      });
    }
    this._lastExchangeInfoSyncAt = cache.updatedAt || Date.now();
  }

  getSymbolFilters(symbol) {
    this._syncExchangeFiltersFromUpstream();
    const norm = normalizeSymbol(symbol);
    return this.symbolFiltersMap.get(norm) || DEFAULT_SYMBOL_FILTERS;
  }

  _prepareStatements() {
    this.stmts = {
      getWallet: this.db.prepare('SELECT * FROM wallets WHERE id = ?'),
      updateWalletBalance: this.db.prepare(`
        UPDATE wallets
        SET balance_usdt = ?, realized_pnl = ?, updated_at = ?
        WHERE id = ?
      `),
      resetWallet: this.db.prepare(`
        UPDATE wallets
        SET balance_usdt = ?, initial_balance_usdt = ?, realized_pnl = 0, updated_at = ?
        WHERE id = ?
      `),
      topUpWallet: this.db.prepare(`
        UPDATE wallets
        SET balance_usdt = ?, initial_balance_usdt = ?, updated_at = ?
        WHERE id = ?
      `),
      updateWalletFees: this.db.prepare(`
        UPDATE wallets
        SET spot_fee_rate = ?, futures_maker_fee_rate = ?, futures_taker_fee_rate = ?, updated_at = ?
        WHERE id = ?
      `),
      insertOrder: this.db.prepare(`
        INSERT INTO orders (
          id, user_id, symbol, market_type, side, order_type, price, quantity,
          locked_margin_usdt, leverage, tp_price, sl_price, status,
          fee_usdt, reject_reason, created_at, filled_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),
      getOrderById: this.db.prepare('SELECT * FROM orders WHERE id = ?'),
      getOpenOrders: this.db.prepare(
        "SELECT * FROM orders WHERE user_id = ? AND status = 'open' ORDER BY created_at DESC"
      ),
      getOpenOrdersBySymbol: this.db.prepare(
        "SELECT * FROM orders WHERE status = 'open' AND symbol = ? ORDER BY created_at ASC"
      ),
      getAllOrders: this.db.prepare(
        'SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 500'
      ),
      updateOrderFilled: this.db.prepare(`
        UPDATE orders
        SET status = 'filled', locked_margin_usdt = 0, fee_usdt = ?, filled_at = ?
        WHERE id = ?
      `),
      updateOrderCancelled: this.db.prepare(`
        UPDATE orders
        SET status = 'cancelled', locked_margin_usdt = 0
        WHERE id = ?
      `),
      updateOrderRejected: this.db.prepare(`
        UPDATE orders
        SET status = 'rejected', locked_margin_usdt = 0, reject_reason = ?
        WHERE id = ?
      `),
      insertPosition: this.db.prepare(`
        INSERT INTO positions (
          id, user_id, symbol, market_type, side, entry_price, quantity, margin_usdt,
          leverage, liq_price, tp_price, sl_price, realized_pnl,
          funding_paid_usdt, last_funding_time, status, opened_at, closed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),
      getPositionById: this.db.prepare('SELECT * FROM positions WHERE id = ?'),
      getOpenPositions: this.db.prepare(
        "SELECT * FROM positions WHERE user_id = ? AND status = 'open' ORDER BY opened_at DESC"
      ),
      getOpenPositionsBySymbol: this.db.prepare(
        "SELECT * FROM positions WHERE status = 'open' AND symbol = ? ORDER BY opened_at ASC"
      ),
      updatePositionTpSl: this.db.prepare(`
        UPDATE positions
        SET tp_price = ?, sl_price = ?
        WHERE id = ?
      `),
      updatePositionPartial: this.db.prepare(`
        UPDATE positions
        SET quantity = ?, margin_usdt = ?, realized_pnl = ?
        WHERE id = ?
      `),
      updatePositionClosed: this.db.prepare(`
        UPDATE positions
        SET quantity = 0, margin_usdt = 0, realized_pnl = ?, status = ?, closed_at = ?
        WHERE id = ?
      `),
      insertTrade: this.db.prepare(`
        INSERT INTO trades_journal (
          id, user_id, position_id, order_id, symbol, market_type, side, action,
          exec_price, quantity, fee_usdt, pnl_usdt, roe_pct, notes, executed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `),
      getTradeById: this.db.prepare(`
        SELECT t.*, p.entry_price AS pos_entry_price, p.leverage AS pos_leverage, p.opened_at AS pos_opened_at
        FROM trades_journal t
        LEFT JOIN positions p ON p.id = t.position_id
        WHERE t.id = ?
      `),
      getAllTradesDesc: this.db.prepare(`
        SELECT t.*, p.entry_price AS pos_entry_price, p.leverage AS pos_leverage, p.opened_at AS pos_opened_at
        FROM trades_journal t
        LEFT JOIN positions p ON p.id = t.position_id
        WHERE t.user_id = ?
        ORDER BY t.executed_at DESC, t.rowid DESC
      `),
      insertSnapshot: this.db.prepare(`
        INSERT INTO equity_snapshots (
          user_id, timestamp, total_equity, available_balance, used_margin, unrealized_pnl, realized_pnl
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `),
      getEquitySnapshots: this.db.prepare(
        'SELECT * FROM equity_snapshots WHERE user_id = ? ORDER BY timestamp ASC, id ASC LIMIT 2000'
      ),
      getActiveSymbols: this.db.prepare(`
        SELECT DISTINCT symbol FROM orders WHERE status = 'open'
        UNION
        SELECT DISTINCT symbol FROM positions WHERE status = 'open'
      `),
      clearOrders: this.db.prepare('DELETE FROM orders WHERE user_id = ?'),
      clearPositions: this.db.prepare('DELETE FROM positions WHERE user_id = ?'),
      clearTrades: this.db.prepare('DELETE FROM trades_journal WHERE user_id = ?'),
      clearSnapshots: this.db.prepare('DELETE FROM equity_snapshots WHERE user_id = ?'),
    };
  }

  getLivePrice(symbol, direction = 'mid') {
    const norm = normalizeSymbol(symbol);
    if (!norm) return null;

    const localTick = this.livePrices.get(norm) || null;
    const upstreamTick = this.upstreamManager?.tickersMap?.get?.(norm) || null;
    const depthBook = this.depthSyncService?.getSnapshotIfSynced?.(norm) || null;

    let bestTicker = null;
    if (localTick && upstreamTick) {
      bestTicker =
        (localTick.updatedAt || 0) >= (upstreamTick.updatedAt || 0)
          ? localTick
          : upstreamTick;
    } else {
      bestTicker = localTick || upstreamTick;
    }

    if (depthBook && depthBook.synced) {
      const tickerTs = bestTicker?.updatedAt || 0;
      const depthTs = depthBook.updatedAt || 0;
      if (!bestTicker || depthTs >= tickerTs) {
        if (direction === 'buy' && Number(depthBook.bestAsk) > 0) {
          return Number(depthBook.bestAsk);
        }
        if (direction === 'sell' && Number(depthBook.bestBid) > 0) {
          return Number(depthBook.bestBid);
        }
        if (Number(depthBook.midPrice) > 0) {
          return Number(depthBook.midPrice);
        }
      }
    }

    if (!bestTicker) return null;

    if (direction === 'buy' && Number(bestTicker.bestAsk) > 0) {
      return Number(bestTicker.bestAsk);
    }
    if (direction === 'sell' && Number(bestTicker.bestBid) > 0) {
      return Number(bestTicker.bestBid);
    }

    const p = Number(bestTicker.price);
    return Number.isFinite(p) && p > 0 ? p : null;
  }

  _computeLiqPrice({ side, marketType, entryPrice, leverage, tickSize }) {
    if (marketType !== 'futures') return null;
    const lev = Number(leverage) || 1;
    const entryDec = new Dec(entryPrice);
    if (entryDec.lte(0)) return null;

    if (side === 'long') {
      if (lev <= 1) return null;
      const factor = new Dec(1).minus(new Dec(1).div(lev)).plus(MAINT_MARGIN_RATE);
      if (factor.lte(0)) return null;
      return roundPrice(entryDec.mul(factor).toNumber(), tickSize);
    }

    // short futures position
    const factor = new Dec(1).plus(new Dec(1).div(lev)).minus(MAINT_MARGIN_RATE);
    return roundPrice(entryDec.mul(factor).toNumber(), tickSize);
  }

  _parseOptionalPrice(rawVal, tickSize, fieldName) {
    if (rawVal === undefined || rawVal === null || rawVal === '') {
      return null;
    }
    const num = Number(rawVal);
    if (!Number.isFinite(num) || num <= 0) {
      throw new PaperTradeError(`Invalid ${fieldName}: must be a positive number`, 400);
    }
    const rounded = roundPrice(num, tickSize);
    if (rounded <= 0) {
      throw new PaperTradeError(`Invalid ${fieldName}: rounds to zero`, 400);
    }
    return rounded;
  }

  _validateTpSlBounds({ side, refPrice, tpPrice, slPrice }) {
    if (tpPrice !== null) {
      if (side === 'long' && tpPrice <= refPrice) {
        throw new PaperTradeError(
          `Take-profit (${tpPrice}) for a long position must be above reference price (${refPrice})`,
          400
        );
      }
      if (side === 'short' && tpPrice >= refPrice) {
        throw new PaperTradeError(
          `Take-profit (${tpPrice}) for a short position must be below reference price (${refPrice})`,
          400
        );
      }
    }

    if (slPrice !== null) {
      if (side === 'long' && slPrice >= refPrice) {
        throw new PaperTradeError(
          `Stop-loss (${slPrice}) for a long position must be below reference price (${refPrice})`,
          400
        );
      }
      if (side === 'short' && slPrice <= refPrice) {
        throw new PaperTradeError(
          `Stop-loss (${slPrice}) for a short position must be above reference price (${refPrice})`,
          400
        );
      }
    }
  }

  _enrichOpenPosition(row) {
    const pos = mapPositionRow(row);
    const liveMark = this.getLivePrice(pos.symbol, 'mid');
    const markPrice = liveMark && liveMark > 0 ? liveMark : pos.entryPrice;

    const entryDec = new Dec(pos.entryPrice);
    const markDec = new Dec(markPrice);
    const qtyDec = new Dec(pos.quantity);
    const marginDec = new Dec(pos.marginUsdt);

    const notionalDec = markDec.mul(qtyDec);
    const diffDec = pos.side === 'long' ? markDec.minus(entryDec) : entryDec.minus(markDec);
    const unrealizedDec = diffDec.mul(qtyDec);
    const roeDec = marginDec.gt(0) ? unrealizedDec.div(marginDec).mul(100) : new Dec(0);

    const unrealizedPnl = toDbNum(unrealizedDec, 6);
    return {
      ...pos,
      markPrice,
      notionalUsdt: toDbNum(notionalDec, 6),
      unrealizedPnl,
      unrealizedPnlUsdt: unrealizedPnl,
      roePct: toDbNum(roeDec, 4),
    };
  }

  _ensureWalletRow(userId = 'default') {
    const uid = resolveUserId(userId);
    let walletRow = this.stmts.getWallet.get(uid);
    if (!walletRow) {
      if (typeof this.sqlite.ensureUserWallet === 'function') {
        this.sqlite.ensureUserWallet(uid, DEFAULT_WALLET.initialBalanceUsdt);
      }
      walletRow = this.stmts.getWallet.get(uid);
    }
    return walletRow;
  }

  getSummary(userId = 'default') {
    const uid = resolveUserId(userId);
    const walletRow = this._ensureWalletRow(uid);
    const wallet = mapWalletRow(walletRow);
    const openPositionRows = this.stmts.getOpenPositions.all(uid);
    const openOrderRows = this.stmts.getOpenOrders.all(uid);

    const openPositions = openPositionRows.map((r) => this._enrichOpenPosition(r));
    const openOrders = openOrderRows.map((r) => mapOrderRow(r));

    let positionsMarginDec = new Dec(0);
    let unrealizedPnlDec = new Dec(0);
    for (const pos of openPositions) {
      positionsMarginDec = positionsMarginDec.plus(pos.marginUsdt);
      unrealizedPnlDec = unrealizedPnlDec.plus(pos.unrealizedPnl);
    }

    let lockedOrderMarginDec = new Dec(0);
    for (const ord of openOrders) {
      lockedOrderMarginDec = lockedOrderMarginDec.plus(ord.lockedMarginUsdt);
    }

    const availableDec = new Dec(wallet.balanceUsdt);
    const usedMarginDec = positionsMarginDec.plus(lockedOrderMarginDec);
    const totalEquityDec = availableDec.plus(usedMarginDec).plus(unrealizedPnlDec);
    const initialDec = new Dec(wallet.initialBalanceUsdt);
    const realizedDec = new Dec(wallet.realizedPnl);

    const totalReturnPct = initialDec.gt(0)
      ? toDbNum(totalEquityDec.minus(initialDec).div(initialDec).mul(100), 4)
      : 0;
    const marginUsagePct = totalEquityDec.gt(0)
      ? toDbNum(usedMarginDec.div(totalEquityDec).mul(100), 4)
      : 0;

    const availableBalance = toDbNum(availableDec, 6);
    const positionsMargin = toDbNum(positionsMarginDec, 6);
    const lockedOrderMargin = toDbNum(lockedOrderMarginDec, 6);
    const usedMargin = toDbNum(usedMarginDec, 6);
    const unrealizedPnl = toDbNum(unrealizedPnlDec, 6);
    const realizedPnl = toDbNum(realizedDec, 6);
    const totalEquity = toDbNum(totalEquityDec, 6);

    return {
      wallet: {
        ...wallet,
        availableBalanceUsdt: availableBalance,
        usedMarginUsdt: usedMargin,
        unrealizedPnlUsdt: unrealizedPnl,
        realizedPnlUsdt: realizedPnl,
        totalEquityUsdt: totalEquity,
      },
      availableBalance,
      positionsMargin,
      lockedOrderMargin,
      usedMargin,
      unrealizedPnl,
      realizedPnl,
      totalEquity,
      totalReturnPct,
      marginUsagePct,
      openPositions,
      openOrders,
      updatedAt: Date.now(),
    };
  }

  recordEquitySnapshot(timestamp = Date.now(), userId = 'default') {
    const uid = resolveUserId(userId);
    const summary = this.getSummary(uid);
    this.stmts.insertSnapshot.run(
      uid,
      timestamp,
      summary.totalEquity,
      summary.availableBalance,
      summary.usedMargin,
      summary.unrealizedPnl,
      summary.realizedPnl
    );
    return summary;
  }

  _emitPortfolioEvent(eventType, payload = {}) {
    const uid = resolveUserId(payload.userId);
    const event = {
      eventType,
      userId: uid,
      symbol: payload.symbol || null,
      order: payload.order || null,
      position: payload.position || null,
      trade: payload.trade || null,
      summary: payload.summary || this.getSummary(uid),
      ts: payload.ts || Date.now(),
    };
    this.emit('portfolio:event', event);
    return event;
  }

  placeOrder(params = {}) {
    const symbol = normalizeSymbol(params.symbol);
    if (!symbol) {
      throw new PaperTradeError('Valid trading pair symbol is required (e.g. BTCUSDT)', 400);
    }

    const marketType = String(params.marketType || params.market_type || 'futures')
      .toLowerCase()
      .trim();
    if (marketType !== 'spot' && marketType !== 'futures') {
      throw new PaperTradeError('marketType must be either "spot" or "futures"', 400);
    }

    const side = String(params.side || '')
      .toLowerCase()
      .trim();
    if (side !== 'long' && side !== 'short') {
      throw new PaperTradeError('side must be either "long" or "short"', 400);
    }

    if (marketType === 'spot' && side === 'short') {
      throw new PaperTradeError('Spot market does not support short positions', 400);
    }

    let leverage = 1;
    if (marketType === 'futures') {
      const rawLev = params.leverage !== undefined && params.leverage !== null ? Number(params.leverage) : 1;
      if (!Number.isFinite(rawLev) || rawLev < 1 || rawLev > 125) {
        throw new PaperTradeError('Futures leverage must be between 1 and 125', 400);
      }
      leverage = Math.floor(rawLev);
    }

    const orderType = String(params.orderType || params.order_type || 'market')
      .toLowerCase()
      .trim();
    if (orderType !== 'market' && orderType !== 'limit') {
      throw new PaperTradeError('orderType must be either "market" or "limit"', 400);
    }

    const filters = this.getSymbolFilters(symbol);
    const execDirection = side === 'long' ? 'buy' : 'sell';
    const currentPrice = this.getLivePrice(symbol, execDirection);

    let fillsImmediately = false;
    let execPrice = null;
    let orderPrice = null;

    if (orderType === 'market') {
      if (!currentPrice || currentPrice <= 0) {
        throw new PaperTradeError(
          `No live market price available for ${symbol}; cannot execute market order`,
          400
        );
      }
      execPrice = roundPrice(currentPrice, filters.tickSize);
      orderPrice = execPrice;
      fillsImmediately = true;
    } else {
      const rawLimitPrice = Number(params.price);
      if (!Number.isFinite(rawLimitPrice) || rawLimitPrice <= 0) {
        throw new PaperTradeError('Valid positive price is required for limit orders', 400);
      }
      orderPrice = roundPrice(rawLimitPrice, filters.tickSize);
      if (orderPrice <= 0) {
        throw new PaperTradeError('Limit price rounds to zero for symbol tickSize', 400);
      }

      if (currentPrice && currentPrice > 0) {
        const isMarketable =
          (side === 'long' && orderPrice >= currentPrice) ||
          (side === 'short' && orderPrice <= currentPrice);
        if (isMarketable) {
          fillsImmediately = true;
          execPrice = roundPrice(currentPrice, filters.tickSize);
        }
      }
    }

    const refPrice = fillsImmediately ? execPrice : orderPrice;

    let candidateQty;
    const hasExplicitQty =
      params.quantity !== undefined && params.quantity !== null && params.quantity !== '';
    const rawMarginInput = params.marginUsdt ?? params.margin_usdt;
    const hasMarginUsdt =
      rawMarginInput !== undefined && rawMarginInput !== null && rawMarginInput !== '';

    if (hasExplicitQty) {
      const numQty = Number(params.quantity);
      if (!Number.isFinite(numQty) || numQty <= 0) {
        throw new PaperTradeError('quantity must be greater than 0', 400);
      }
      candidateQty = roundQuantity(numQty, filters.stepSize);
    } else if (hasMarginUsdt) {
      const numMargin = Number(rawMarginInput);
      if (!Number.isFinite(numMargin) || numMargin <= 0) {
        throw new PaperTradeError('marginUsdt must be greater than 0', 400);
      }
      const rawQtyDec = new Dec(numMargin).mul(leverage).div(refPrice);
      candidateQty = roundQuantity(rawQtyDec.toNumber(), filters.stepSize);
    } else {
      throw new PaperTradeError('Either quantity or marginUsdt must be provided', 400);
    }

    const filterCheck = validateOrderFilters(refPrice, candidateQty, filters);
    if (!filterCheck.valid) {
      throw new PaperTradeError(filterCheck.reason, 400, 'FILTER_VALIDATION_FAILED');
    }

    const cleanPrice = filterCheck.cleanPrice;
    const cleanQty = filterCheck.cleanQty;

    const tpPrice = this._parseOptionalPrice(
      params.tpPrice ?? params.tp_price,
      filters.tickSize,
      'tpPrice'
    );
    const slPrice = this._parseOptionalPrice(
      params.slPrice ?? params.sl_price,
      filters.tickSize,
      'slPrice'
    );

    this._validateTpSlBounds({
      side,
      refPrice: cleanPrice,
      tpPrice,
      slPrice,
    });

    const uid = resolveUserId(params.userId);

    const tx = this.sqlite.transaction(() => {
      const now = Date.now();
      const wallet = this._ensureWalletRow(uid);
      const availDec = new Dec(wallet.balance_usdt);
      const notionalDec = new Dec(cleanPrice).mul(cleanQty);
      const marginDec = notionalDec.div(leverage);
      const orderId = makeId('ord');

      if (fillsImmediately) {
        const feeRateDec =
          marketType === 'spot'
            ? new Dec(wallet.spot_fee_rate)
            : new Dec(wallet.futures_taker_fee_rate);
        const feeDec = notionalDec.mul(feeRateDec);
        const requiredDec = marginDec.plus(feeDec);

        if (availDec.lt(requiredDec)) {
          throw new PaperTradeError(
            `Insufficient available balance: need $${requiredDec.toFixed(2)} USDT (margin + fee), have $${availDec.toFixed(2)} USDT`,
            400,
            'INSUFFICIENT_BALANCE'
          );
        }

        const nextBalanceDec = availDec.minus(requiredDec);
        this.stmts.updateWalletBalance.run(
          toDbNum(nextBalanceDec),
          wallet.realized_pnl,
          now,
          uid
        );

        const feeUsdt = toDbNum(feeDec);
        const marginUsdt = toDbNum(marginDec);
        const liqPrice = this._computeLiqPrice({
          side,
          marketType,
          entryPrice: cleanPrice,
          leverage,
          tickSize: filters.tickSize,
        });

        this.stmts.insertOrder.run(
          orderId,
          uid,
          symbol,
          marketType,
          side,
          orderType,
          orderType === 'limit' ? orderPrice : cleanPrice,
          cleanQty,
          0,
          leverage,
          tpPrice,
          slPrice,
          'filled',
          feeUsdt,
          null,
          now,
          now
        );

        const positionId = makeId('pos');
        this.stmts.insertPosition.run(
          positionId,
          uid,
          symbol,
          marketType,
          side,
          cleanPrice,
          cleanQty,
          marginUsdt,
          leverage,
          liqPrice,
          tpPrice,
          slPrice,
          0,
          0,
          null,
          'open',
          now,
          null
        );

        const tradeId = makeId('trd');
        const note =
          orderType === 'market' ? 'Market order filled' : 'Marketable limit order filled';
        this.stmts.insertTrade.run(
          tradeId,
          uid,
          positionId,
          orderId,
          symbol,
          marketType,
          side,
          'open',
          cleanPrice,
          cleanQty,
          feeUsdt,
          0,
          0,
          note,
          now
        );

        const summary = this.recordEquitySnapshot(now, uid);
        return {
          userId: uid,
          filled: true,
          symbol,
          order: mapOrderRow(this.stmts.getOrderById.get(orderId)),
          position: this._enrichOpenPosition(this.stmts.getPositionById.get(positionId)),
          trade: mapTradeRow(this.stmts.getTradeById.get(tradeId)),
          summary,
          ts: now,
        };
      }

      // Open (resting) Limit order: lock margin + maker fee reserve
      const makerFeeRateDec =
        marketType === 'spot'
          ? new Dec(wallet.spot_fee_rate)
          : new Dec(wallet.futures_maker_fee_rate);
      const makerFeeReserveDec = notionalDec.mul(makerFeeRateDec);
      const lockedMarginDec = marginDec.plus(makerFeeReserveDec);

      if (availDec.lt(lockedMarginDec)) {
        throw new PaperTradeError(
          `Insufficient available balance to place limit order: need $${lockedMarginDec.toFixed(2)} USDT, have $${availDec.toFixed(2)} USDT`,
          400,
          'INSUFFICIENT_BALANCE'
        );
      }

      const nextBalanceDec = availDec.minus(lockedMarginDec);
      this.stmts.updateWalletBalance.run(
        toDbNum(nextBalanceDec),
        wallet.realized_pnl,
        now,
        uid
      );

      this.stmts.insertOrder.run(
        orderId,
        uid,
        symbol,
        marketType,
        side,
        'limit',
        cleanPrice,
        cleanQty,
        toDbNum(lockedMarginDec),
        leverage,
        tpPrice,
        slPrice,
        'open',
        0,
        null,
        now,
        null
      );

      const summary = this.getSummary(uid);
      return {
        userId: uid,
        filled: false,
        symbol,
        order: mapOrderRow(this.stmts.getOrderById.get(orderId)),
        position: null,
        trade: null,
        summary,
        ts: now,
      };
    });

    const outcome = tx();
    this._emitPortfolioEvent(outcome.filled ? 'order_filled' : 'order_placed', outcome);
    return {
      order: outcome.order,
      position: outcome.position,
      trade: outcome.trade,
      summary: outcome.summary,
    };
  }

  cancelOrder(orderId, userId = null) {
    if (!orderId) {
      throw new PaperTradeError('orderId is required', 400);
    }

    const tx = this.sqlite.transaction(() => {
      const orderRow = this.stmts.getOrderById.get(orderId);
      if (!orderRow) {
        throw new PaperTradeError(`Order not found: ${orderId}`, 404);
      }
      const ownerUid = resolveUserId(orderRow.user_id);
      if (userId !== null && userId !== undefined && resolveUserId(userId) !== ownerUid) {
        throw new PaperTradeError(`Order not found: ${orderId}`, 404);
      }
      if (orderRow.status !== 'open') {
        throw new PaperTradeError(
          `Cannot cancel order in "${orderRow.status}" status`,
          400
        );
      }

      const now = Date.now();
      const wallet = this._ensureWalletRow(ownerUid);
      const refundedBalanceDec = new Dec(wallet.balance_usdt).plus(
        orderRow.locked_margin_usdt || 0
      );

      this.stmts.updateWalletBalance.run(
        toDbNum(refundedBalanceDec),
        wallet.realized_pnl,
        now,
        ownerUid
      );
      this.stmts.updateOrderCancelled.run(orderId);

      const updatedOrder = mapOrderRow(this.stmts.getOrderById.get(orderId));
      const summary = this.getSummary(ownerUid);
      return {
        userId: ownerUid,
        symbol: updatedOrder.symbol,
        order: updatedOrder,
        summary,
        ts: now,
      };
    });

    const outcome = tx();
    this._emitPortfolioEvent('order_cancelled', outcome);
    return {
      order: outcome.order,
      summary: outcome.summary,
    };
  }

  updatePositionTpSl(positionId, updates = {}, userId = null) {
    if (!positionId) {
      throw new PaperTradeError('positionId is required', 400);
    }

    const tx = this.sqlite.transaction(() => {
      const posRow = this.stmts.getPositionById.get(positionId);
      if (!posRow) {
        throw new PaperTradeError(`Position not found: ${positionId}`, 404);
      }
      const ownerUid = resolveUserId(posRow.user_id);
      if (userId !== null && userId !== undefined && resolveUserId(userId) !== ownerUid) {
        throw new PaperTradeError(`Position not found: ${positionId}`, 404);
      }
      if (posRow.status !== 'open') {
        throw new PaperTradeError(
          `Cannot update TP/SL for position in "${posRow.status}" status`,
          400
        );
      }

      const filters = this.getSymbolFilters(posRow.symbol);
      const hasTpKey =
        Object.prototype.hasOwnProperty.call(updates, 'tpPrice') ||
        Object.prototype.hasOwnProperty.call(updates, 'tp_price');
      const hasSlKey =
        Object.prototype.hasOwnProperty.call(updates, 'slPrice') ||
        Object.prototype.hasOwnProperty.call(updates, 'sl_price');

      const rawTp = Object.prototype.hasOwnProperty.call(updates, 'tpPrice')
        ? updates.tpPrice
        : updates.tp_price;
      const rawSl = Object.prototype.hasOwnProperty.call(updates, 'slPrice')
        ? updates.slPrice
        : updates.sl_price;

      const nextTp = hasTpKey
        ? rawTp === 0
          ? null
          : this._parseOptionalPrice(rawTp, filters.tickSize, 'tpPrice')
        : posRow.tp_price;

      const nextSl = hasSlKey
        ? rawSl === 0
          ? null
          : this._parseOptionalPrice(rawSl, filters.tickSize, 'slPrice')
        : posRow.sl_price;

      const livePrice = this.getLivePrice(posRow.symbol, 'mid');
      const refPrice = livePrice && livePrice > 0 ? livePrice : posRow.entry_price;

      this._validateTpSlBounds({
        side: posRow.side,
        refPrice,
        tpPrice: hasTpKey ? nextTp : null,
        slPrice: hasSlKey ? nextSl : null,
      });

      this.stmts.updatePositionTpSl.run(nextTp, nextSl, positionId);

      const updatedPosition = this._enrichOpenPosition(
        this.stmts.getPositionById.get(positionId)
      );
      const summary = this.getSummary(ownerUid);
      return {
        userId: ownerUid,
        symbol: updatedPosition.symbol,
        position: updatedPosition,
        summary,
        ts: Date.now(),
      };
    });

    const outcome = tx();
    this._emitPortfolioEvent('position_updated', outcome);
    return {
      position: outcome.position,
      summary: outcome.summary,
    };
  }

  closePosition(positionId, options = {}) {
    if (!positionId) {
      throw new PaperTradeError('positionId is required', 400);
    }

    const rawFraction = options.fraction !== undefined ? Number(options.fraction) : 1;
    if (!Number.isFinite(rawFraction) || rawFraction <= 0 || rawFraction > 1) {
      throw new PaperTradeError(
        'Close fraction must be greater than 0 and at most 1 (e.g. 0.25, 0.5, 1)',
        400
      );
    }

    const reason = String(options.reason || 'close').toLowerCase().trim();

    const tx = this.sqlite.transaction(() => {
      const posRow = this.stmts.getPositionById.get(positionId);
      if (!posRow) {
        throw new PaperTradeError(`Position not found: ${positionId}`, 404);
      }
      const ownerUid = resolveUserId(posRow.user_id);
      if (
        options.userId !== undefined &&
        options.userId !== null &&
        resolveUserId(options.userId) !== ownerUid
      ) {
        throw new PaperTradeError(`Position not found: ${positionId}`, 404);
      }
      if (posRow.status !== 'open') {
        throw new PaperTradeError(
          `Position ${positionId} is already ${posRow.status}`,
          400
        );
      }

      const filters = this.getSymbolFilters(posRow.symbol);
      let execPrice;

      if (options.execPriceOverride !== undefined && options.execPriceOverride !== null) {
        const overrideNum = Number(options.execPriceOverride);
        if (!Number.isFinite(overrideNum) || overrideNum <= 0) {
          throw new PaperTradeError('Invalid execPriceOverride', 400);
        }
        execPrice = roundPrice(overrideNum, filters.tickSize);
      } else {
        const exitDir = posRow.side === 'long' ? 'sell' : 'buy';
        const livePrice = this.getLivePrice(posRow.symbol, exitDir);
        if (!livePrice || livePrice <= 0) {
          throw new PaperTradeError(
            `No live market price available for ${posRow.symbol}; cannot close position`,
            400
          );
        }
        execPrice = roundPrice(livePrice, filters.tickSize);
      }

      const posQtyDec = new Dec(posRow.quantity);
      const posMarginDec = new Dec(posRow.margin_usdt);
      const fracDec = new Dec(rawFraction);

      let isFullClose = fracDec.gte(1) || reason === 'liquidated';
      let closeQtyDec = posQtyDec;

      if (!isFullClose) {
        const rawPartialQty = posQtyDec.mul(fracDec).toNumber();
        const steppedPartialQty = roundQuantity(rawPartialQty, filters.stepSize);
        if (steppedPartialQty <= 0) {
          throw new PaperTradeError(
            `Partial close quantity rounds to 0 for stepSize ${filters.stepSize}`,
            400
          );
        }
        const candidateDec = new Dec(steppedPartialQty);
        const remDec = posQtyDec.minus(candidateDec);
        if (remDec.lte(0)) {
          isFullClose = true;
          closeQtyDec = posQtyDec;
        } else {
          closeQtyDec = candidateDec;
        }
      }

      const releasedMarginDec = isFullClose
        ? posMarginDec
        : posMarginDec.mul(closeQtyDec).div(posQtyDec);
      const remainingMarginDec = isFullClose
        ? new Dec(0)
        : posMarginDec.minus(releasedMarginDec);
      const remainingQtyDec = isFullClose
        ? new Dec(0)
        : posQtyDec.minus(closeQtyDec);

      const wallet = this._ensureWalletRow(ownerUid);
      const entryDec = new Dec(posRow.entry_price);
      const execDec = new Dec(execPrice);

      const exitFeeRateDec =
        posRow.market_type === 'spot'
          ? new Dec(wallet.spot_fee_rate)
          : new Dec(wallet.futures_taker_fee_rate);
      const exitFeeDec = execDec.mul(closeQtyDec).mul(exitFeeRateDec);

      let netPnlDec;
      let creditToWalletDec;
      let roePctDec;

      if (reason === 'liquidated') {
        // Simulated isolated futures liquidation loses the remaining position margin
        netPnlDec = releasedMarginDec.negated();
        creditToWalletDec = new Dec(0);
        roePctDec = new Dec(-100);
      } else {
        const priceDiffDec =
          posRow.side === 'long' ? execDec.minus(entryDec) : entryDec.minus(execDec);
        const grossPnlDec = priceDiffDec.mul(closeQtyDec);
        netPnlDec = grossPnlDec.minus(exitFeeDec);
        creditToWalletDec = Dec.max(0, releasedMarginDec.plus(netPnlDec));
        roePctDec = releasedMarginDec.gt(0)
          ? netPnlDec.div(releasedMarginDec).mul(100)
          : new Dec(0);
      }

      const now = Date.now();
      const nextWalletBalanceDec = new Dec(wallet.balance_usdt).plus(creditToWalletDec);
      const nextWalletRealizedDec = new Dec(wallet.realized_pnl).plus(netPnlDec);

      this.stmts.updateWalletBalance.run(
        toDbNum(nextWalletBalanceDec),
        toDbNum(nextWalletRealizedDec),
        now,
        ownerUid
      );

      const nextPosRealizedDec = new Dec(posRow.realized_pnl || 0).plus(netPnlDec);

      let action;
      let eventType;
      let note;

      if (!isFullClose) {
        action = 'partial_close';
        eventType = 'position_partial_close';
        note = `Partial close (${Math.round(rawFraction * 100)}%)`;
        this.stmts.updatePositionPartial.run(
          toDbNum(remainingQtyDec),
          toDbNum(remainingMarginDec),
          toDbNum(nextPosRealizedDec),
          positionId
        );
      } else {
        if (reason === 'tp_hit') {
          action = 'tp_hit';
          eventType = 'tp_hit';
          note = 'Take-Profit triggered';
        } else if (reason === 'sl_hit') {
          action = 'sl_hit';
          eventType = 'sl_hit';
          note = 'Stop-Loss triggered';
        } else if (reason === 'liquidated') {
          action = 'liquidated';
          eventType = 'liquidated';
          note = 'Simulated Futures Liquidation';
        } else {
          action = 'close';
          eventType = 'position_closed';
          note = 'Position closed';
        }

        const closedStatus = reason === 'liquidated' ? 'liquidated' : 'closed';
        this.stmts.updatePositionClosed.run(
          toDbNum(nextPosRealizedDec),
          closedStatus,
          now,
          positionId
        );
      }

      const tradeId = makeId('trd');
      this.stmts.insertTrade.run(
        tradeId,
        ownerUid,
        positionId,
        null,
        posRow.symbol,
        posRow.market_type,
        posRow.side,
        action,
        execPrice,
        toDbNum(closeQtyDec),
        toDbNum(exitFeeDec),
        toDbNum(netPnlDec),
        toDbNum(roePctDec, 4),
        note,
        now
      );

      const updatedPosRow = this.stmts.getPositionById.get(positionId);
      const updatedPosition =
        updatedPosRow.status === 'open'
          ? this._enrichOpenPosition(updatedPosRow)
          : mapPositionRow(updatedPosRow);
      const trade = mapTradeRow(this.stmts.getTradeById.get(tradeId));
      const summary = this.recordEquitySnapshot(now, ownerUid);

      return {
        userId: ownerUid,
        eventType,
        symbol: posRow.symbol,
        position: updatedPosition,
        trade,
        summary,
        ts: now,
      };
    });

    const outcome = tx();
    this._emitPortfolioEvent(outcome.eventType, outcome);
    return {
      position: outcome.position,
      trade: outcome.trade,
      summary: outcome.summary,
    };
  }

  _fillRestingLimitOrder(orderId) {
    const tx = this.sqlite.transaction(() => {
      const orderRow = this.stmts.getOrderById.get(orderId);
      if (!orderRow || orderRow.status !== 'open') return null;

      const ownerUid = resolveUserId(orderRow.user_id);
      const now = Date.now();
      const wallet = this._ensureWalletRow(ownerUid);
      const filters = this.getSymbolFilters(orderRow.symbol);

      const execPrice = roundPrice(orderRow.price, filters.tickSize);
      const notionalDec = new Dec(execPrice).mul(orderRow.quantity);
      const marginDec = notionalDec.div(orderRow.leverage || 1);
      const makerFeeRateDec =
        orderRow.market_type === 'spot'
          ? new Dec(wallet.spot_fee_rate)
          : new Dec(wallet.futures_maker_fee_rate);
      const makerFeeDec = notionalDec.mul(makerFeeRateDec);

      const unlockedAvailDec = new Dec(wallet.balance_usdt).plus(
        orderRow.locked_margin_usdt || 0
      );
      const totalNeededDec = marginDec.plus(makerFeeDec);

      if (unlockedAvailDec.lt(totalNeededDec)) {
        this.stmts.updateWalletBalance.run(
          toDbNum(unlockedAvailDec),
          wallet.realized_pnl,
          now,
          ownerUid
        );
        this.stmts.updateOrderRejected.run(
          'Insufficient balance for maker fee at execution',
          orderId
        );
        return null;
      }

      const nextBalanceDec = unlockedAvailDec.minus(totalNeededDec);
      this.stmts.updateWalletBalance.run(
        toDbNum(nextBalanceDec),
        wallet.realized_pnl,
        now,
        ownerUid
      );

      const feeUsdt = toDbNum(makerFeeDec);
      const marginUsdt = toDbNum(marginDec);
      const liqPrice = this._computeLiqPrice({
        side: orderRow.side,
        marketType: orderRow.market_type,
        entryPrice: execPrice,
        leverage: orderRow.leverage || 1,
        tickSize: filters.tickSize,
      });

      this.stmts.updateOrderFilled.run(feeUsdt, now, orderId);

      const positionId = makeId('pos');
      this.stmts.insertPosition.run(
        positionId,
        ownerUid,
        orderRow.symbol,
        orderRow.market_type,
        orderRow.side,
        execPrice,
        orderRow.quantity,
        marginUsdt,
        orderRow.leverage || 1,
        liqPrice,
        orderRow.tp_price,
        orderRow.sl_price,
        0,
        0,
        null,
        'open',
        now,
        null
      );

      const tradeId = makeId('trd');
      this.stmts.insertTrade.run(
        tradeId,
        ownerUid,
        positionId,
        orderId,
        orderRow.symbol,
        orderRow.market_type,
        orderRow.side,
        'open',
        execPrice,
        orderRow.quantity,
        feeUsdt,
        0,
        0,
        'Limit order filled (Maker)',
        now
      );

      const summary = this.recordEquitySnapshot(now, ownerUid);
      return {
        userId: ownerUid,
        symbol: orderRow.symbol,
        order: mapOrderRow(this.stmts.getOrderById.get(orderId)),
        position: this._enrichOpenPosition(this.stmts.getPositionById.get(positionId)),
        trade: mapTradeRow(this.stmts.getTradeById.get(tradeId)),
        summary,
        ts: now,
      };
    });

    const outcome = tx();
    if (outcome) {
      this._emitPortfolioEvent('order_filled', outcome);
    }
    return outcome;
  }

  onPriceBatch(tickersInput) {
    const entries = normalizePriceBatchInput(tickersInput);
    if (entries.length === 0) return [];

    for (const entry of entries) {
      this.livePrices.set(entry.symbol, entry);
    }

    if (this.passiveTickMatching) return [];

    const activeRows = this.stmts.getActiveSymbols.all();
    if (activeRows.length === 0) return [];
    const activeSet = new Set(activeRows.map((r) => r.symbol));

    const triggeredEvents = [];

    for (const entry of entries) {
      if (!activeSet.has(entry.symbol)) continue;
      const { symbol, price } = entry;

      // 1. Evaluate open Limit orders (Maker fills)
      const openOrders = this.stmts.getOpenOrdersBySymbol.all(symbol);
      for (const ord of openOrders) {
        const shouldFill =
          (ord.side === 'long' && price <= ord.price) ||
          (ord.side === 'short' && price >= ord.price);
        if (shouldFill) {
          const filled = this._fillRestingLimitOrder(ord.id);
          if (filled) {
            triggeredEvents.push({ type: 'order_filled', ...filled });
          }
        }
      }

      // 2. Evaluate open Positions: Liquidation -> Stop-Loss -> Take-Profit
      const openPositions = this.stmts.getOpenPositionsBySymbol.all(symbol);
      for (const pos of openPositions) {
        if (pos.market_type === 'futures' && pos.liq_price !== null && pos.liq_price > 0) {
          const isLiquidated =
            (pos.side === 'long' && price <= pos.liq_price) ||
            (pos.side === 'short' && price >= pos.liq_price);
          if (isLiquidated) {
            const res = this.closePosition(pos.id, {
              fraction: 1,
              execPriceOverride: price,
              reason: 'liquidated',
            });
            triggeredEvents.push({ type: 'liquidated', symbol, ...res });
            continue;
          }
        }

        if (pos.sl_price !== null && pos.sl_price > 0) {
          const isSlHit =
            (pos.side === 'long' && price <= pos.sl_price) ||
            (pos.side === 'short' && price >= pos.sl_price);
          if (isSlHit) {
            const res = this.closePosition(pos.id, {
              fraction: 1,
              execPriceOverride: price,
              reason: 'sl_hit',
            });
            triggeredEvents.push({ type: 'sl_hit', symbol, ...res });
            continue;
          }
        }

        if (pos.tp_price !== null && pos.tp_price > 0) {
          const isTpHit =
            (pos.side === 'long' && price >= pos.tp_price) ||
            (pos.side === 'short' && price <= pos.tp_price);
          if (isTpHit) {
            const res = this.closePosition(pos.id, {
              fraction: 1,
              execPriceOverride: price,
              reason: 'tp_hit',
            });
            triggeredEvents.push({ type: 'tp_hit', symbol, ...res });
          }
        }
      }
    }

    return triggeredEvents;
  }

  resetWallet({ initialBalanceUsdt = DEFAULT_WALLET.initialBalanceUsdt, userId = 'default' } = {}) {
    const uid = resolveUserId(userId);
    const num = Number(initialBalanceUsdt);
    if (!Number.isFinite(num) || num <= 0) {
      throw new PaperTradeError('initialBalanceUsdt must be a positive number', 400);
    }
    const cleanBal = toDbNum(num, 6);

    const tx = this.sqlite.transaction(() => {
      const now = Date.now();
      this._ensureWalletRow(uid);
      this.stmts.clearOrders.run(uid);
      this.stmts.clearPositions.run(uid);
      this.stmts.clearTrades.run(uid);
      this.stmts.clearSnapshots.run(uid);
      this.stmts.resetWallet.run(cleanBal, cleanBal, now, uid);
      return this.recordEquitySnapshot(now, uid);
    });

    const summary = tx();
    this._emitPortfolioEvent('wallet_reset', { userId: uid, summary });
    return summary;
  }

  topUpWallet({ amountUsdt, userId = 'default' } = {}) {
    const uid = resolveUserId(userId);
    const num = Number(amountUsdt);
    if (!Number.isFinite(num) || num <= 0) {
      throw new PaperTradeError('amountUsdt must be a positive number', 400);
    }

    const tx = this.sqlite.transaction(() => {
      const now = Date.now();
      const wallet = this._ensureWalletRow(uid);
      const nextBal = new Dec(wallet.balance_usdt).plus(num);
      const nextInitial = new Dec(wallet.initial_balance_usdt).plus(num);
      this.stmts.topUpWallet.run(toDbNum(nextBal), toDbNum(nextInitial), now, uid);
      return this.recordEquitySnapshot(now, uid);
    });

    const summary = tx();
    this._emitPortfolioEvent('wallet_topup', { userId: uid, summary });
    return summary;
  }

  updateFeeRates(rates = {}, userIdArg = null) {
    const uid = resolveUserId(userIdArg ?? rates.userId);
    const wallet = this._ensureWalletRow(uid);
    const parseRate = (val, fallback, name) => {
      if (val === undefined || val === null) return fallback;
      const num = Number(val);
      if (!Number.isFinite(num) || num < 0 || num > 0.1) {
        throw new PaperTradeError(`${name} must be between 0 and 0.1 (0% to 10%)`, 400);
      }
      return toDbNum(num, 8);
    };

    const nextSpot = parseRate(rates.spotFeeRate, wallet.spot_fee_rate, 'spotFeeRate');
    const nextMaker = parseRate(
      rates.futuresMakerFeeRate,
      wallet.futures_maker_fee_rate,
      'futuresMakerFeeRate'
    );
    const nextTaker = parseRate(
      rates.futuresTakerFeeRate,
      wallet.futures_taker_fee_rate,
      'futuresTakerFeeRate'
    );

    const now = Date.now();
    this.stmts.updateWalletFees.run(nextSpot, nextMaker, nextTaker, now, uid);
    const summary = this.getSummary(uid);
    this._emitPortfolioEvent('wallet_fees_updated', { userId: uid, summary });
    return summary.wallet;
  }

  getJournal(userId = 'default') {
    const uid = resolveUserId(userId);
    const tradeRows = this.stmts.getAllTradesDesc.all(uid);
    const orderRows = this.stmts.getAllOrders.all(uid);
    const snapshotRows = this.stmts.getEquitySnapshots.all(uid);

    const trades = tradeRows.map((r) => mapTradeRow(r));
    const orderHistory = orderRows.map((r) => mapOrderRow(r));
    const equityCurve = snapshotRows.map((r) => mapSnapshotRow(r));

    const closedTrades = trades.filter((t) => CLOSED_TRADE_ACTIONS.has(t.action));
    const totalTrades = closedTrades.length;

    let winCount = 0;
    let lossCount = 0;
    let grossWinsDec = new Dec(0);
    let grossLossesDec = new Dec(0);
    let netRealizedDec = new Dec(0);

    for (const t of closedTrades) {
      const pnlDec = new Dec(t.pnlUsdt || 0);
      netRealizedDec = netRealizedDec.plus(pnlDec);
      if (pnlDec.gt(0)) {
        winCount += 1;
        grossWinsDec = grossWinsDec.plus(pnlDec);
      } else if (pnlDec.lt(0)) {
        lossCount += 1;
        grossLossesDec = grossLossesDec.plus(pnlDec);
      }
    }

    const winRatePct =
      totalTrades > 0
        ? toDbNum(new Dec(winCount).div(totalTrades).mul(100), 2)
        : 0;

    const absGrossLossesDec = grossLossesDec.abs();
    let profitFactor = 0;
    if (absGrossLossesDec.gt(0)) {
      profitFactor = toDbNum(grossWinsDec.div(absGrossLossesDec), 4);
    } else if (grossWinsDec.gt(0)) {
      profitFactor = null;
    }

    const avgWinUsdt = winCount > 0 ? toDbNum(grossWinsDec.div(winCount), 4) : 0;
    const avgLossUsdt = lossCount > 0 ? toDbNum(grossLossesDec.div(lossCount), 4) : 0;
    const netRealizedPnlUsdt = toDbNum(netRealizedDec, 6);
    const grossWinsUsdt = toDbNum(grossWinsDec, 6);
    const grossLossesUsdt = toDbNum(grossLossesDec, 6);

    const stats = {
      totalTrades,
      winCount,
      lossCount,
      winRatePct,
      profitFactor,
      avgWinUsdt,
      avgLossUsdt,
      grossWinsUsdt,
      grossLossesUsdt,
      netRealizedPnlUsdt,
    };

    return {
      ...stats,
      stats,
      equityCurve,
      trades,
      orderHistory,
    };
  }

  exportCsv(userId = 'default') {
    const uid = resolveUserId(userId);
    const tradeRows = this.stmts.getAllTradesDesc.all(uid);
    const trades = tradeRows.map((r) => mapTradeRow(r));

    const headers = [
      'id',
      'executedAt',
      'isoTime',
      'symbol',
      'marketType',
      'side',
      'action',
      'execPrice',
      'quantity',
      'feeUsdt',
      'pnlUsdt',
      'roePct',
      'positionId',
      'orderId',
      'notes',
    ];

    const lines = [headers.join(',')];
    for (const t of trades) {
      const isoTime = t.executedAt ? new Date(t.executedAt).toISOString() : '';
      const row = [
        t.id,
        t.executedAt,
        isoTime,
        t.symbol,
        t.marketType,
        t.side,
        t.action,
        t.execPrice,
        t.quantity,
        t.feeUsdt,
        t.pnlUsdt,
        t.roePct,
        t.positionId || '',
        t.orderId || '',
        t.notes || '',
      ].map(escapeCsvCell);
      lines.push(row.join(','));
    }

    return lines.join('\n');
  }

  shutdown() {
    if (this.upstreamManager && typeof this.upstreamManager.off === 'function') {
      this.upstreamManager.off('tickers', this._onUpstreamTickers);
      this.upstreamManager.off('kline', this._onUpstreamKline);
      this.upstreamManager.off('aggTrade', this._onUpstreamAggTrade);
    }
  }
}

function createPaperTradeEngine(options) {
  return new PaperTradeEngine(options);
}

module.exports = {
  PaperTradeEngine,
  PaperTradeError,
  createPaperTradeEngine,
  DEFAULT_SYMBOL_FILTERS,
  CLOSED_TRADE_ACTIONS,
};
