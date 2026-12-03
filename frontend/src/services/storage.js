/**
 * Swappable Paper Trading Storage & Local Execution Engine (storage.js)
 *
 * Drivers:
 *   1. LocalIndexedDbDriver:
 *      - Stores wallet config/preferences in localStorage ('eclipvion_wallet_v2')
 *      - Stores orders, positions, trades, and equitySnapshots in native IndexedDB
 *        ('eclipvion_paper_db_v2') with automatic in-memory fallback if IndexedDB is unavailable.
 *      - Executes real-price-only Market & Limit orders, 25%/50%/100% partial/full closes,
 *        TP/SL edits, and central evaluatePriceTick(tickersMap) for Limit fills, TP, SL & Liquidations.
 *   2. BackendSyncDriver:
 *      - Routes all operations to /api/v1/portfolio/* and /api/v1/sync/import-local when Tier-0
 *        Backend Gateway is online.
 */
import { PROVIDER_CONFIG, buildBackendAuthHeaders } from './providers/providerConfig';
import {
  roundPrice,
  roundQuantity,
  validateOrderFilters,
  calculatePaperPositionMetrics,
} from '../utils/exchangeFilters';

export const WALLET_STORAGE_KEY = 'eclipvion_wallet_v2';
export const IDB_NAME = 'eclipvion_paper_db_v2';
export const IDB_VERSION = 1;
export const IDB_STORES = ['orders', 'positions', 'trades', 'equitySnapshots'];

export const DEFAULT_INITIAL_BALANCE = 10000;
export const DEFAULT_FEES = {
  spotFeeRate: 0.001, // 0.10%
  futuresMakerFeeRate: 0.0002, // 0.02%
  futuresTakerFeeRate: 0.0005, // 0.05%
};

const MAX_EQUITY_SNAPSHOTS = 600;

function makeId(prefix = 'sim') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function toTimestampMs(val, fallback = Date.now()) {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val > 1e11 ? val : Math.round(val * 1000);
  }
  if (typeof val === 'string' && val.trim()) {
    const asNum = Number(val);
    if (Number.isFinite(asNum) && asNum > 0) {
      return asNum > 1e11 ? asNum : Math.round(asNum * 1000);
    }
    const parsed = Date.parse(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function normalizeSide(rawSide) {
  const s = String(rawSide || 'long').toLowerCase();
  if (s === 'short' || s === 'sell') return 'short';
  return 'long';
}

function normalizeMarketType(rawMarket) {
  const m = String(rawMarket || 'futures').toLowerCase();
  return m === 'spot' ? 'spot' : 'futures';
}

function normalizeOrderType(rawType) {
  const t = String(rawType || 'market').toLowerCase();
  return t === 'limit' ? 'limit' : 'market';
}

export function normalizePosition(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const symbol = String(raw.symbol || '').toUpperCase();
  if (!symbol) return null;
  const marketType = normalizeMarketType(raw.marketType ?? raw.market_type);
  const side = normalizeSide(raw.side);
  const entryPrice = Number(raw.entryPrice ?? raw.entry_price ?? 0);
  const quantity = Number(raw.quantity ?? raw.qty ?? 0);
  const leverage = marketType === 'futures' ? Math.max(1, Number(raw.leverage || 1)) : 1;
  const notionalUsdt = Number(raw.notionalUsdt ?? raw.notional ?? entryPrice * quantity);
  const marginUsdt = Number(raw.marginUsdt ?? raw.margin ?? (leverage > 0 ? notionalUsdt / leverage : notionalUsdt));
  const markPrice = Number(raw.markPrice ?? raw.mark_price ?? entryPrice);

  const metrics = calculatePaperPositionMetrics({
    side,
    marketType,
    entryPrice,
    markPrice,
    quantity,
    leverage,
  });

  const tpRaw = raw.tpPrice ?? raw.tp_price ?? raw.takeProfitPrice ?? null;
  const slRaw = raw.slPrice ?? raw.sl_price ?? raw.stopLossPrice ?? null;
  const liqRaw = raw.liquidationPrice ?? raw.liquidation_price ?? metrics.liquidationPrice;

  return {
    id: String(raw.id ?? makeId('pos')),
    symbol,
    marketType,
    side,
    entryPrice,
    markPrice,
    quantity,
    initialQuantity: Number(raw.initialQuantity ?? raw.initial_quantity ?? quantity),
    leverage,
    marginUsdt: Number(marginUsdt.toFixed(6)),
    notionalUsdt: Number(notionalUsdt.toFixed(6)),
    liquidationPrice: liqRaw !== null && liqRaw !== undefined && Number(liqRaw) > 0 ? Number(liqRaw) : null,
    tpPrice: tpRaw !== null && tpRaw !== undefined && Number(tpRaw) > 0 ? Number(tpRaw) : null,
    slPrice: slRaw !== null && slRaw !== undefined && Number(slRaw) > 0 ? Number(slRaw) : null,
    entryFeeUsdt: Number(raw.entryFeeUsdt ?? raw.entry_fee_usdt ?? raw.feeUsdt ?? 0),
    unrealizedPnlUsdt: Number(
      (raw.unrealizedPnlUsdt ?? raw.unrealizedPnl ?? metrics.unrealizedPnl).toFixed(6)
    ),
    roePct: Number((raw.roePct ?? metrics.roePct).toFixed(4)),
    status: String(raw.status || 'OPEN').toUpperCase(),
    openedAt: toTimestampMs(raw.openedAt ?? raw.opened_at ?? raw.createdAt),
    updatedAt: toTimestampMs(raw.updatedAt ?? raw.updated_at ?? Date.now()),
  };
}

export function normalizeOrder(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const symbol = String(raw.symbol || '').toUpperCase();
  if (!symbol) return null;
  const marketType = normalizeMarketType(raw.marketType ?? raw.market_type);
  const side = normalizeSide(raw.side);
  const orderType = normalizeOrderType(raw.orderType ?? raw.order_type ?? raw.type);
  const price = Number(raw.price ?? raw.limitPrice ?? raw.filledPrice ?? 0);
  const filledPriceRaw = raw.filledPrice ?? raw.filled_price ?? raw.avgFillPrice ?? null;
  const quantity = Number(raw.quantity ?? raw.qty ?? 0);
  const leverage = marketType === 'futures' ? Math.max(1, Number(raw.leverage || 1)) : 1;
  const marginUsdt = Number(
    raw.marginUsdt ?? raw.margin ?? (price > 0 && quantity > 0 ? (price * quantity) / leverage : 0)
  );
  const tpRaw = raw.tpPrice ?? raw.tp_price ?? null;
  const slRaw = raw.slPrice ?? raw.sl_price ?? null;

  return {
    id: String(raw.id ?? makeId('ord')),
    symbol,
    marketType,
    side,
    orderType,
    price,
    filledPrice:
      filledPriceRaw !== null && filledPriceRaw !== undefined && Number(filledPriceRaw) > 0
        ? Number(filledPriceRaw)
        : null,
    quantity,
    marginUsdt: Number(marginUsdt.toFixed(6)),
    lockedMarginUsdt: Number((raw.lockedMarginUsdt ?? raw.locked_margin_usdt ?? marginUsdt).toFixed(6)),
    leverage,
    tpPrice: tpRaw !== null && tpRaw !== undefined && Number(tpRaw) > 0 ? Number(tpRaw) : null,
    slPrice: slRaw !== null && slRaw !== undefined && Number(slRaw) > 0 ? Number(slRaw) : null,
    feeUsdt: Number(raw.feeUsdt ?? raw.fee_usdt ?? raw.fee ?? 0),
    status: String(raw.status || 'OPEN').toUpperCase(),
    reason: raw.reason || null,
    createdAt: toTimestampMs(raw.createdAt ?? raw.created_at),
    updatedAt: toTimestampMs(raw.updatedAt ?? raw.updated_at ?? raw.createdAt),
  };
}

export function normalizeTrade(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const symbol = String(raw.symbol || '').toUpperCase();
  if (!symbol) return null;
  const marketType = normalizeMarketType(raw.marketType ?? raw.market_type);
  const side = normalizeSide(raw.side);
  const entryPrice = Number(raw.entryPrice ?? raw.entry_price ?? 0);
  const exitPrice = Number(raw.exitPrice ?? raw.exit_price ?? raw.price ?? 0);
  const quantity = Number(raw.quantity ?? raw.qty ?? 0);
  const leverage = marketType === 'futures' ? Math.max(1, Number(raw.leverage || 1)) : 1;
  const marginUsdt = Number(
    raw.marginUsdt ?? raw.margin ?? (entryPrice > 0 && quantity > 0 ? (entryPrice * quantity) / leverage : 0)
  );
  const feeUsdt = Number(raw.feeUsdt ?? raw.fee_usdt ?? raw.totalFeeUsdt ?? raw.fee ?? 0);
  const diff = side === 'long' ? exitPrice - entryPrice : entryPrice - exitPrice;
  const grossPnlUsdt = Number(raw.grossPnlUsdt ?? raw.gross_pnl_usdt ?? diff * quantity);
  const realizedPnlUsdt = Number(
    raw.realizedPnlUsdt ?? raw.realized_pnl_usdt ?? raw.netPnlUsdt ?? raw.pnlUsdt ?? grossPnlUsdt - feeUsdt
  );
  const roePct =
    raw.roePct !== undefined && raw.roePct !== null
      ? Number(raw.roePct)
      : marginUsdt > 0
      ? (realizedPnlUsdt / marginUsdt) * 100
      : 0;

  return {
    id: String(raw.id ?? makeId('trd')),
    positionId: raw.positionId ?? raw.position_id ?? null,
    orderId: raw.orderId ?? raw.order_id ?? null,
    symbol,
    marketType,
    side,
    leverage,
    entryPrice,
    exitPrice,
    quantity,
    marginUsdt: Number(marginUsdt.toFixed(6)),
    grossPnlUsdt: Number(grossPnlUsdt.toFixed(6)),
    feeUsdt: Number(feeUsdt.toFixed(6)),
    realizedPnlUsdt: Number(realizedPnlUsdt.toFixed(6)),
    roePct: Number(roePct.toFixed(2)),
    closeReason: String(raw.closeReason ?? raw.close_reason ?? raw.reason ?? 'MANUAL').toUpperCase(),
    openedAt: toTimestampMs(raw.openedAt ?? raw.opened_at ?? raw.createdAt),
    closedAt: toTimestampMs(raw.closedAt ?? raw.closed_at ?? raw.createdAt ?? raw.timestamp),
  };
}

export function normalizeEquityPoint(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const totalEquityUsdt = Number(
    raw.totalEquityUsdt ?? raw.total_equity_usdt ?? raw.equityUsdt ?? raw.equity ?? raw.balanceUsdt ?? 0
  );
  if (!Number.isFinite(totalEquityUsdt)) return null;
  const balanceUsdt = Number(raw.balanceUsdt ?? raw.balance_usdt ?? totalEquityUsdt);
  const unrealizedPnlUsdt = Number(
    raw.unrealizedPnlUsdt ?? raw.unrealized_pnl_usdt ?? totalEquityUsdt - balanceUsdt
  );
  return {
    id: String(raw.id ?? makeId('eq')),
    timestamp: toTimestampMs(raw.timestamp ?? raw.ts ?? raw.createdAt ?? raw.created_at ?? raw.time),
    balanceUsdt: Number(balanceUsdt.toFixed(2)),
    unrealizedPnlUsdt: Number(unrealizedPnlUsdt.toFixed(2)),
    totalEquityUsdt: Number(totalEquityUsdt.toFixed(2)),
    event: String(raw.event ?? raw.reason ?? 'SNAPSHOT'),
  };
}

export function computeJournalStats(trades = []) {
  const list = Array.isArray(trades) ? trades : [];
  const totalTrades = list.length;
  if (totalTrades === 0) {
    return {
      totalTrades: 0,
      winCount: 0,
      lossCount: 0,
      winRatePct: 0,
      profitFactor: 0,
      avgWinUsdt: 0,
      avgLossUsdt: 0,
      netRealizedPnlUsdt: 0,
    };
  }

  let winCount = 0;
  let lossCount = 0;
  let grossWins = 0;
  let grossLossesAbs = 0;
  let netRealizedPnlUsdt = 0;

  for (let i = 0; i < list.length; i++) {
    const pnl = Number(list[i].realizedPnlUsdt) || 0;
    netRealizedPnlUsdt += pnl;
    if (pnl > 0) {
      winCount += 1;
      grossWins += pnl;
    } else if (pnl < 0) {
      lossCount += 1;
      grossLossesAbs += Math.abs(pnl);
    }
  }

  const winRatePct = totalTrades > 0 ? (winCount / totalTrades) * 100 : 0;
  const profitFactor =
    grossLossesAbs > 0 ? Number((grossWins / grossLossesAbs).toFixed(2)) : grossWins > 0 ? null : 0;
  const avgWinUsdt = winCount > 0 ? grossWins / winCount : 0;
  const avgLossUsdt = lossCount > 0 ? -(grossLossesAbs / lossCount) : 0;

  return {
    totalTrades,
    winCount,
    lossCount,
    winRatePct: Number(winRatePct.toFixed(2)),
    profitFactor,
    avgWinUsdt: Number(avgWinUsdt.toFixed(2)),
    avgLossUsdt: Number(avgLossUsdt.toFixed(2)),
    netRealizedPnlUsdt: Number(netRealizedPnlUsdt.toFixed(2)),
  };
}

export function computeLivePortfolioSummary(rawWallet, openPositions = [], openOrders = [], tickersMap = {}) {
  const baseBalance = Number(rawWallet?.balanceUsdt ?? DEFAULT_INITIAL_BALANCE);
  const initialBalance = Number(rawWallet?.initialBalanceUsdt ?? DEFAULT_INITIAL_BALANCE);
  const realizedPnl = Number(rawWallet?.realizedPnlUsdt ?? 0);
  const spotFeeRate = Number(rawWallet?.spotFeeRate ?? DEFAULT_FEES.spotFeeRate);
  const futuresMakerFeeRate = Number(rawWallet?.futuresMakerFeeRate ?? DEFAULT_FEES.futuresMakerFeeRate);
  const futuresTakerFeeRate = Number(rawWallet?.futuresTakerFeeRate ?? DEFAULT_FEES.futuresTakerFeeRate);

  let usedPositionsMargin = 0;
  let unrealizedPnl = 0;

  const enrichedPositions = openPositions.map((pos) => {
    const livePrice = Number(tickersMap?.[pos.symbol]?.price);
    const markPrice = Number.isFinite(livePrice) && livePrice > 0 ? livePrice : pos.markPrice || pos.entryPrice;
    const metrics = calculatePaperPositionMetrics({
      side: pos.side,
      marketType: pos.marketType,
      entryPrice: pos.entryPrice,
      markPrice,
      quantity: pos.quantity,
      leverage: pos.leverage,
    });
    const posMargin = Number(pos.marginUsdt ?? metrics.margin);
    usedPositionsMargin += posMargin;
    unrealizedPnl += metrics.unrealizedPnl;

    return {
      ...pos,
      markPrice,
      notionalUsdt: Number((markPrice * pos.quantity).toFixed(6)),
      unrealizedPnlUsdt: metrics.unrealizedPnl,
      roePct: metrics.roePct,
      liquidationPrice: pos.liquidationPrice ?? metrics.liquidationPrice,
    };
  });

  let lockedOrdersMargin = 0;
  for (let i = 0; i < openOrders.length; i++) {
    const ord = openOrders[i];
    if (ord.status === 'OPEN') {
      lockedOrdersMargin += Number(ord.lockedMarginUsdt ?? ord.marginUsdt ?? 0);
    }
  }

  const usedMarginUsdt = Number((usedPositionsMargin + lockedOrdersMargin).toFixed(6));
  const availableBalanceUsdt = Number(Math.max(0, baseBalance - usedMarginUsdt).toFixed(6));
  const unrealizedPnlUsdt = Number(unrealizedPnl.toFixed(6));
  const totalEquityUsdt = Number((baseBalance + unrealizedPnlUsdt).toFixed(6));

  return {
    wallet: {
      balanceUsdt: Number(baseBalance.toFixed(6)),
      initialBalanceUsdt: Number(initialBalance.toFixed(2)),
      usedMarginUsdt,
      availableBalanceUsdt,
      unrealizedPnlUsdt,
      realizedPnlUsdt: Number(realizedPnl.toFixed(6)),
      totalEquityUsdt,
      spotFeeRate,
      futuresMakerFeeRate,
      futuresTakerFeeRate,
      updatedAt: toTimestampMs(rawWallet?.updatedAt),
    },
    openPositions: enrichedPositions,
    openOrders,
  };
}

// ══════════════════════════════════════════════════════════════════════════════
// IndexedDB Wrapper with Automatic In-Memory Fallback
// ══════════════════════════════════════════════════════════════════════════════

class PaperIdbStore {
  constructor() {
    this.dbPromise = null;
    this.useMemory = false;
    this.memory = {
      orders: new Map(),
      positions: new Map(),
      trades: new Map(),
      equitySnapshots: new Map(),
    };
  }

  async getDb() {
    if (this.useMemory) return null;
    if (typeof window === 'undefined' || typeof window.indexedDB === 'undefined') {
      this.useMemory = true;
      return null;
    }
    if (!this.dbPromise) {
      this.dbPromise = new Promise((resolve) => {
        try {
          const req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
          req.onupgradeneeded = (event) => {
            const db = event.target.result;
            for (const storeName of IDB_STORES) {
              if (!db.objectStoreNames.contains(storeName)) {
                db.createObjectStore(storeName, { keyPath: 'id' });
              }
            }
          };
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => {
            this.useMemory = true;
            resolve(null);
          };
          req.onblocked = () => {
            this.useMemory = true;
            resolve(null);
          };
        } catch (err) {
          this.useMemory = true;
          resolve(null);
        }
      });
    }
    return this.dbPromise;
  }

  async getAll(storeName) {
    const db = await this.getDb();
    if (!db) {
      return Array.from(this.memory[storeName]?.values() || []);
    }
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readonly');
        const store = tx.objectStore(storeName);
        const req = store.getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => resolve(Array.from(this.memory[storeName]?.values() || []));
      } catch (e) {
        resolve(Array.from(this.memory[storeName]?.values() || []));
      }
    });
  }

  async put(storeName, record) {
    if (!record || !record.id) return record;
    this.memory[storeName]?.set(record.id, record);
    const db = await this.getDb();
    if (!db) return record;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(record);
        tx.oncomplete = () => resolve(record);
        tx.onerror = () => resolve(record);
      } catch (e) {
        resolve(record);
      }
    });
  }

  async delete(storeName, id) {
    this.memory[storeName]?.delete(id);
    const db = await this.getDb();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch (e) {
        resolve();
      }
    });
  }

  async clearAll() {
    for (const name of IDB_STORES) {
      this.memory[name]?.clear();
    }
    const db = await this.getDb();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORES, 'readwrite');
        for (const name of IDB_STORES) {
          tx.objectStore(name).clear();
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch (e) {
        resolve();
      }
    });
  }
}

// ══════════════════════════════════════════════════════════════════════════════
// 1. LocalIndexedDbDriver (Browser-Local Paper Engine)
// ══════════════════════════════════════════════════════════════════════════════

export class LocalIndexedDbDriver {
  constructor() {
    this.mode = 'local';
    this.idb = new PaperIdbStore();
    this.hydrated = false;
    this.hydratingPromise = null;

    this.wallet = this.loadWalletFromLocalStorage();
    this.orders = []; // all orders (OPEN, FILLED, CANCELLED)
    this.positions = []; // OPEN positions
    this.trades = []; // closed trade records
    this.equitySnapshots = []; // sorted ascending by timestamp
  }

  loadWalletFromLocalStorage() {
    try {
      const raw = localStorage.getItem(WALLET_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && Number.isFinite(Number(parsed.balanceUsdt))) {
          return {
            balanceUsdt: Number(parsed.balanceUsdt),
            initialBalanceUsdt: Number(parsed.initialBalanceUsdt ?? DEFAULT_INITIAL_BALANCE),
            realizedPnlUsdt: Number(parsed.realizedPnlUsdt ?? 0),
            spotFeeRate: Number(parsed.spotFeeRate ?? DEFAULT_FEES.spotFeeRate),
            futuresMakerFeeRate: Number(parsed.futuresMakerFeeRate ?? DEFAULT_FEES.futuresMakerFeeRate),
            futuresTakerFeeRate: Number(parsed.futuresTakerFeeRate ?? DEFAULT_FEES.futuresTakerFeeRate),
            createdAt: toTimestampMs(parsed.createdAt),
            updatedAt: toTimestampMs(parsed.updatedAt),
          };
        }
      }
    } catch (e) {
      // ignore corrupted localStorage entry
    }
    const fresh = {
      balanceUsdt: DEFAULT_INITIAL_BALANCE,
      initialBalanceUsdt: DEFAULT_INITIAL_BALANCE,
      realizedPnlUsdt: 0,
      ...DEFAULT_FEES,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    this.saveWalletToLocalStorage(fresh);
    return fresh;
  }

  saveWalletToLocalStorage(walletObj = this.wallet) {
    this.wallet = { ...walletObj, updatedAt: Date.now() };
    try {
      localStorage.setItem(WALLET_STORAGE_KEY, JSON.stringify(this.wallet));
    } catch (e) {
      // ignore storage quota errors
    }
  }

  async ensureHydrated() {
    if (this.hydrated) return;
    if (this.hydratingPromise) return this.hydratingPromise;

    this.hydratingPromise = (async () => {
      const [rawOrders, rawPositions, rawTrades, rawEquity] = await Promise.all([
        this.idb.getAll('orders'),
        this.idb.getAll('positions'),
        this.idb.getAll('trades'),
        this.idb.getAll('equitySnapshots'),
      ]);

      this.orders = rawOrders
        .map(normalizeOrder)
        .filter(Boolean)
        .sort((a, b) => b.createdAt - a.createdAt);

      this.positions = rawPositions
        .map(normalizePosition)
        .filter((p) => p && p.status === 'OPEN')
        .sort((a, b) => b.openedAt - a.openedAt);

      this.trades = rawTrades
        .map(normalizeTrade)
        .filter(Boolean)
        .sort((a, b) => b.closedAt - a.closedAt);

      this.equitySnapshots = rawEquity
        .map(normalizeEquityPoint)
        .filter(Boolean)
        .sort((a, b) => a.timestamp - b.timestamp);

      if (this.equitySnapshots.length === 0) {
        const initPoint = normalizeEquityPoint({
          id: makeId('eq'),
          timestamp: this.wallet.createdAt || Date.now(),
          balanceUsdt: this.wallet.balanceUsdt,
          unrealizedPnlUsdt: 0,
          totalEquityUsdt: this.wallet.balanceUsdt,
          event: 'INIT',
        });
        this.equitySnapshots = [initPoint];
        await this.idb.put('equitySnapshots', initPoint);
      }

      this.hydrated = true;
      this.hydratingPromise = null;
    })();

    return this.hydratingPromise;
  }

  async recordEquitySnapshot(event = 'SNAPSHOT', tickersMap = {}) {
    await this.ensureHydrated();
    const openOrders = this.orders.filter((o) => o.status === 'OPEN');
    const summary = computeLivePortfolioSummary(this.wallet, this.positions, openOrders, tickersMap);
    const snap = normalizeEquityPoint({
      id: makeId('eq'),
      timestamp: Date.now(),
      balanceUsdt: summary.wallet.balanceUsdt,
      unrealizedPnlUsdt: summary.wallet.unrealizedPnlUsdt,
      totalEquityUsdt: summary.wallet.totalEquityUsdt,
      event,
    });
    this.equitySnapshots.push(snap);
    await this.idb.put('equitySnapshots', snap);

    if (this.equitySnapshots.length > MAX_EQUITY_SNAPSHOTS) {
      const overflow = this.equitySnapshots.splice(0, this.equitySnapshots.length - MAX_EQUITY_SNAPSHOTS);
      for (const old of overflow) {
        await this.idb.delete('equitySnapshots', old.id);
      }
    }
    return snap;
  }

  getEntryFeeRate(marketType, isMaker = false) {
    if (marketType === 'spot') return this.wallet.spotFeeRate;
    return isMaker ? this.wallet.futuresMakerFeeRate : this.wallet.futuresTakerFeeRate;
  }

  getExitFeeRate(marketType, isMaker = false) {
    if (marketType === 'spot') return this.wallet.spotFeeRate;
    return isMaker ? this.wallet.futuresMakerFeeRate : this.wallet.futuresTakerFeeRate;
  }

  async getSummary(tickersMap = {}) {
    await this.ensureHydrated();
    const openOrders = this.orders.filter((o) => o.status === 'OPEN');
    const computed = computeLivePortfolioSummary(this.wallet, this.positions, openOrders, tickersMap);
    return {
      mode: 'local',
      simulator: true,
      ...computed,
    };
  }

  async getJournal() {
    await this.ensureHydrated();
    const stats = computeJournalStats(this.trades);
    return {
      trades: [...this.trades],
      orderHistory: [...this.orders],
      equityCurve: [...this.equitySnapshots],
      stats,
    };
  }

  async resetWallet(initialBalanceUsdt = DEFAULT_INITIAL_BALANCE) {
    await this.ensureHydrated();
    const cleanInit = Math.max(100, Number(initialBalanceUsdt) || DEFAULT_INITIAL_BALANCE);
    await this.idb.clearAll();
    this.orders = [];
    this.positions = [];
    this.trades = [];
    this.equitySnapshots = [];

    const nextWallet = {
      balanceUsdt: cleanInit,
      initialBalanceUsdt: cleanInit,
      realizedPnlUsdt: 0,
      spotFeeRate: this.wallet.spotFeeRate,
      futuresMakerFeeRate: this.wallet.futuresMakerFeeRate,
      futuresTakerFeeRate: this.wallet.futuresTakerFeeRate,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    this.saveWalletToLocalStorage(nextWallet);
    await this.recordEquitySnapshot('RESET');
    return this.getSummary();
  }

  async topUpWallet(amountUsdt) {
    await this.ensureHydrated();
    const add = Number(amountUsdt);
    if (!Number.isFinite(add) || add <= 0) {
      throw new Error('Top-up amount must be greater than $0 USDT');
    }
    const nextWallet = {
      ...this.wallet,
      balanceUsdt: Number((this.wallet.balanceUsdt + add).toFixed(6)),
      initialBalanceUsdt: Number((this.wallet.initialBalanceUsdt + add).toFixed(2)),
    };
    this.saveWalletToLocalStorage(nextWallet);
    await this.recordEquitySnapshot('TOP_UP');
    return this.getSummary();
  }

  async updateFees({ spotFeeRate, futuresMakerFeeRate, futuresTakerFeeRate }) {
    await this.ensureHydrated();
    const clampFee = (val, fallback) => {
      const n = Number(val);
      if (!Number.isFinite(n) || n < 0 || n > 0.05) return fallback;
      return Number(n.toFixed(6));
    };
    const nextWallet = {
      ...this.wallet,
      spotFeeRate: clampFee(spotFeeRate, this.wallet.spotFeeRate),
      futuresMakerFeeRate: clampFee(futuresMakerFeeRate, this.wallet.futuresMakerFeeRate),
      futuresTakerFeeRate: clampFee(futuresTakerFeeRate, this.wallet.futuresTakerFeeRate),
    };
    this.saveWalletToLocalStorage(nextWallet);
    return this.getSummary();
  }

  async placeOrder(params, context = {}) {
    await this.ensureHydrated();
    const tickersMap = context.tickersMap || {};
    const coinsBySymbol = context.coinsBySymbol || new Map();

    const symbol = String(params.symbol || '').toUpperCase();
    if (!symbol || !symbol.endsWith('USDT')) {
      throw new Error('Select a valid USDT trading pair');
    }

    const marketType = normalizeMarketType(params.marketType);
    const side = normalizeSide(params.side);
    const orderType = normalizeOrderType(params.orderType);

    if (marketType === 'spot' && side === 'short') {
      throw new Error('Spot simulator supports 1x LONG (Buy) only. Select USDT Futures to open a SHORT.');
    }

    const leverage =
      marketType === 'futures'
        ? Math.min(100, Math.max(1, Math.round(Number(params.leverage) || 1)))
        : 1;

    const coinMeta = coinsBySymbol.get(symbol) || {
      tickSize: '0.00000001',
      stepSize: '0.000001',
      minQty: '0.000001',
      minNotional: '5',
    };

    const liveTicker = tickersMap[symbol];
    const livePrice = Number(params.livePrice ?? liveTicker?.price ?? 0);

    if (orderType === 'market' && (!Number.isFinite(livePrice) || livePrice <= 0)) {
      throw new Error(`Real incoming market price unavailable for ${symbol}. Waiting for live exchange tick.`);
    }

    const rawOrderPrice = orderType === 'market' ? livePrice : Number(params.price);
    if (!Number.isFinite(rawOrderPrice) || rawOrderPrice <= 0) {
      throw new Error('Enter a valid order price greater than $0');
    }

    const cleanTargetPrice = roundPrice(rawOrderPrice, coinMeta.tickSize);

    // Determine if Limit order is immediately marketable against live incoming price
    const isImmediateLimit =
      orderType === 'limit' &&
      Number.isFinite(livePrice) &&
      livePrice > 0 &&
      ((side === 'long' && cleanTargetPrice >= livePrice) ||
        (side === 'short' && cleanTargetPrice <= livePrice));

    const effectiveExecPrice =
      orderType === 'market' || isImmediateLimit
        ? roundPrice(livePrice, coinMeta.tickSize)
        : cleanTargetPrice;

    let rawQuantity = Number(params.quantity || 0);
    if ((!rawQuantity || params.preferMarginSizing) && Number(params.marginUsdt) > 0) {
      rawQuantity = (Number(params.marginUsdt) * leverage) / effectiveExecPrice;
    }

    const filterCheck = validateOrderFilters(effectiveExecPrice, rawQuantity, coinMeta);
    if (!filterCheck.valid) {
      throw new Error(filterCheck.reason);
    }

    const { cleanPrice, cleanQty, notional } = filterCheck;
    const marginUsdt = Number((notional / leverage).toFixed(6));

    // Validate optional TP / SL
    const cleanTp =
      params.tpPrice !== null && params.tpPrice !== undefined && Number(params.tpPrice) > 0
        ? roundPrice(Number(params.tpPrice), coinMeta.tickSize)
        : null;
    const cleanSl =
      params.slPrice !== null && params.slPrice !== undefined && Number(params.slPrice) > 0
        ? roundPrice(Number(params.slPrice), coinMeta.tickSize)
        : null;

    const previewMetrics = calculatePaperPositionMetrics({
      side,
      marketType,
      entryPrice: cleanPrice,
      markPrice: cleanPrice,
      quantity: cleanQty,
      leverage,
    });

    if (cleanTp !== null) {
      if (side === 'long' && cleanTp <= cleanPrice) {
        throw new Error(`Take Profit ($${cleanTp}) must be higher than entry price ($${cleanPrice}) for LONG`);
      }
      if (side === 'short' && cleanTp >= cleanPrice) {
        throw new Error(`Take Profit ($${cleanTp}) must be lower than entry price ($${cleanPrice}) for SHORT`);
      }
    }

    if (cleanSl !== null) {
      if (side === 'long' && cleanSl >= cleanPrice) {
        throw new Error(`Stop Loss ($${cleanSl}) must be lower than entry price ($${cleanPrice}) for LONG`);
      }
      if (side === 'short' && cleanSl <= cleanPrice) {
        throw new Error(`Stop Loss ($${cleanSl}) must be higher than entry price ($${cleanPrice}) for SHORT`);
      }
      if (previewMetrics.liquidationPrice) {
        const cleanLiq = roundPrice(previewMetrics.liquidationPrice, coinMeta.tickSize);
        if (side === 'long' && cleanSl <= previewMetrics.liquidationPrice) {
          throw new Error(`Stop Loss ($${cleanSl}) must stay above liquidation price ($${cleanLiq})`);
        }
        if (side === 'short' && cleanSl >= previewMetrics.liquidationPrice) {
          throw new Error(`Stop Loss ($${cleanSl}) must stay below liquidation price ($${cleanLiq})`);
        }
      }
    }

    const isImmediateFill = orderType === 'market' || isImmediateLimit;
    const feeRate = this.getEntryFeeRate(marketType, !isImmediateFill);
    const entryFeeUsdt = Number((notional * feeRate).toFixed(6));
    const totalRequired = Number((marginUsdt + entryFeeUsdt).toFixed(6));

    const openOrders = this.orders.filter((o) => o.status === 'OPEN');
    const currentSummary = computeLivePortfolioSummary(
      this.wallet,
      this.positions,
      openOrders,
      tickersMap
    );

    if (totalRequired > currentSummary.wallet.availableBalanceUsdt + 0.0001) {
      throw new Error(
        `Insufficient virtual USDT. Required $${totalRequired.toFixed(2)} (margin + fee), available $${currentSummary.wallet.availableBalanceUsdt.toFixed(2)}.`
      );
    }

    const now = Date.now();

    if (isImmediateFill) {
      const orderRecord = normalizeOrder({
        id: makeId('ord'),
        symbol,
        marketType,
        side,
        orderType,
        price: cleanTargetPrice,
        filledPrice: cleanPrice,
        quantity: cleanQty,
        marginUsdt,
        lockedMarginUsdt: 0,
        leverage,
        tpPrice: cleanTp,
        slPrice: cleanSl,
        feeUsdt: entryFeeUsdt,
        status: 'FILLED',
        createdAt: now,
        updatedAt: now,
      });

      const posRecord = normalizePosition({
        id: makeId('pos'),
        symbol,
        marketType,
        side,
        entryPrice: cleanPrice,
        markPrice: cleanPrice,
        quantity: cleanQty,
        initialQuantity: cleanQty,
        leverage,
        marginUsdt,
        notionalUsdt: notional,
        liquidationPrice: previewMetrics.liquidationPrice,
        tpPrice: cleanTp,
        slPrice: cleanSl,
        entryFeeUsdt,
        status: 'OPEN',
        openedAt: now,
        updatedAt: now,
      });

      this.saveWalletToLocalStorage({
        ...this.wallet,
        balanceUsdt: Number((this.wallet.balanceUsdt - entryFeeUsdt).toFixed(6)),
      });

      this.orders.unshift(orderRecord);
      this.positions.unshift(posRecord);
      await Promise.all([
        this.idb.put('orders', orderRecord),
        this.idb.put('positions', posRecord),
      ]);
      await this.recordEquitySnapshot('ORDER_FILL', tickersMap);

      return {
        order: orderRecord,
        position: posRecord,
        event: {
          id: makeId('evt'),
          type: 'ORDER_FILLED',
          severity: 'success',
          symbol,
          side,
          orderType,
          price: cleanPrice,
          quantity: cleanQty,
          message: `Paper ${side.toUpperCase()} ${symbol} filled @ $${cleanPrice.toLocaleString()} (${cleanQty} ${symbol.slice(0, -4)})`,
          timestamp: now,
        },
      };
    }

    // Resting Limit Order
    const limitOrder = normalizeOrder({
      id: makeId('ord'),
      symbol,
      marketType,
      side,
      orderType: 'limit',
      price: cleanTargetPrice,
      filledPrice: null,
      quantity: cleanQty,
      marginUsdt,
      lockedMarginUsdt: totalRequired,
      leverage,
      tpPrice: cleanTp,
      slPrice: cleanSl,
      feeUsdt: 0,
      status: 'OPEN',
      createdAt: now,
      updatedAt: now,
    });

    this.orders.unshift(limitOrder);
    await this.idb.put('orders', limitOrder);

    return {
      order: limitOrder,
      position: null,
      event: {
        id: makeId('evt'),
        type: 'ORDER_PLACED',
        severity: 'info',
        symbol,
        side,
        orderType: 'limit',
        price: cleanTargetPrice,
        quantity: cleanQty,
        message: `Paper LIMIT ${side.toUpperCase()} ${symbol} placed @ $${cleanTargetPrice.toLocaleString()}`,
        timestamp: now,
      },
    };
  }

  async cancelOrder(orderId) {
    await this.ensureHydrated();
    const idx = this.orders.findIndex((o) => o.id === String(orderId) && o.status === 'OPEN');
    if (idx === -1) {
      throw new Error('Open limit order not found or already executed');
    }
    const updated = {
      ...this.orders[idx],
      status: 'CANCELLED',
      lockedMarginUsdt: 0,
      updatedAt: Date.now(),
    };
    this.orders[idx] = updated;
    await this.idb.put('orders', updated);
    return { order: updated };
  }

  async updatePositionTpSl(positionId, { tpPrice, slPrice }, context = {}) {
    await this.ensureHydrated();
    const tickersMap = context.tickersMap || {};
    const coinsBySymbol = context.coinsBySymbol || new Map();

    const idx = this.positions.findIndex((p) => p.id === String(positionId) && p.status === 'OPEN');
    if (idx === -1) {
      throw new Error('Open position not found');
    }

    const pos = this.positions[idx];
    const coinMeta = coinsBySymbol.get(pos.symbol) || { tickSize: '0.00000001' };
    const markPrice = Number(tickersMap[pos.symbol]?.price || pos.markPrice || pos.entryPrice);

    const cleanTp =
      tpPrice !== null && tpPrice !== undefined && String(tpPrice).trim() !== '' && Number(tpPrice) > 0
        ? roundPrice(Number(tpPrice), coinMeta.tickSize)
        : null;
    const cleanSl =
      slPrice !== null && slPrice !== undefined && String(slPrice).trim() !== '' && Number(slPrice) > 0
        ? roundPrice(Number(slPrice), coinMeta.tickSize)
        : null;

    if (cleanTp !== null && markPrice > 0) {
      if (pos.side === 'long' && cleanTp <= markPrice) {
        throw new Error(`Take Profit ($${cleanTp}) must be above live mark price ($${markPrice})`);
      }
      if (pos.side === 'short' && cleanTp >= markPrice) {
        throw new Error(`Take Profit ($${cleanTp}) must be below live mark price ($${markPrice})`);
      }
    }

    if (cleanSl !== null && markPrice > 0) {
      if (pos.side === 'long' && cleanSl >= markPrice) {
        throw new Error(`Stop Loss ($${cleanSl}) must be below live mark price ($${markPrice})`);
      }
      if (pos.side === 'short' && cleanSl <= markPrice) {
        throw new Error(`Stop Loss ($${cleanSl}) must be above live mark price ($${markPrice})`);
      }
      if (pos.liquidationPrice) {
        if (pos.side === 'long' && cleanSl <= pos.liquidationPrice) {
          throw new Error('Stop Loss must be above position liquidation price');
        }
        if (pos.side === 'short' && cleanSl >= pos.liquidationPrice) {
          throw new Error('Stop Loss must be below position liquidation price');
        }
      }
    }

    const updated = {
      ...pos,
      tpPrice: cleanTp,
      slPrice: cleanSl,
      updatedAt: Date.now(),
    };
    this.positions[idx] = updated;
    await this.idb.put('positions', updated);
    return { position: updated };
  }

  async closePosition(positionId, fraction = 1, context = {}) {
    await this.ensureHydrated();
    const tickersMap = context.tickersMap || {};
    const coinsBySymbol = context.coinsBySymbol || new Map();

    const idx = this.positions.findIndex((p) => p.id === String(positionId) && p.status === 'OPEN');
    if (idx === -1) {
      throw new Error('Open position not found or already closed');
    }

    const pos = this.positions[idx];
    const livePrice = Number(context.executionPrice ?? tickersMap[pos.symbol]?.price ?? 0);
    if (!Number.isFinite(livePrice) || livePrice <= 0) {
      throw new Error(`Live market price unavailable for ${pos.symbol}. Cannot execute close without real price.`);
    }

    const coinMeta = coinsBySymbol.get(pos.symbol) || {
      tickSize: '0.00000001',
      stepSize: '0.000001',
      minQty: '0.000001',
    };

    const exitPrice = roundPrice(livePrice, coinMeta.tickSize);
    const cleanFraction = Math.min(1, Math.max(0.01, Number(fraction) || 1));
    const minQty = Number(coinMeta.minQty || coinMeta.stepSize || 0);

    let closeQty =
      cleanFraction >= 0.999
        ? pos.quantity
        : roundQuantity(pos.quantity * cleanFraction, coinMeta.stepSize);

    if (closeQty <= 0) {
      closeQty = pos.quantity;
    }

    const remainingQty = Number((pos.quantity - closeQty).toFixed(8));
    const isFullClose = remainingQty <= 0 || remainingQty < minQty;
    if (isFullClose) {
      closeQty = pos.quantity;
    }

    const shareRatio = pos.quantity > 0 ? closeQty / pos.quantity : 1;
    const marginReleased = Number((pos.marginUsdt * shareRatio).toFixed(6));
    const entryFeeShare = Number((pos.entryFeeUsdt * shareRatio).toFixed(6));
    const closeReason = context.closeReason || (isFullClose ? 'MANUAL' : 'PARTIAL_CLOSE');

    const now = Date.now();
    let grossPnlUsdt;
    let exitFeeUsdt;
    let cashDeltaToBalance;
    let realizedPnlUsdt;

    if (closeReason === 'LIQUIDATION') {
      // Isolated margin liquidation loses remaining margin
      exitFeeUsdt = 0;
      grossPnlUsdt = Number((-marginReleased).toFixed(6));
      cashDeltaToBalance = -marginReleased;
      realizedPnlUsdt = Number((-marginReleased - entryFeeShare).toFixed(6));
    } else {
      const diff = pos.side === 'long' ? exitPrice - pos.entryPrice : pos.entryPrice - exitPrice;
      grossPnlUsdt = Number((diff * closeQty).toFixed(6));
      const exitFeeRate = this.getExitFeeRate(pos.marketType, false);
      exitFeeUsdt = Number((closeQty * exitPrice * exitFeeRate).toFixed(6));
      // Entry fee was already deducted from balanceUsdt on open
      cashDeltaToBalance = grossPnlUsdt - exitFeeUsdt;
      realizedPnlUsdt = Number((grossPnlUsdt - entryFeeShare - exitFeeUsdt).toFixed(6));
    }

    const roePct = marginReleased > 0 ? Number(((realizedPnlUsdt / marginReleased) * 100).toFixed(2)) : 0;

    const tradeRecord = normalizeTrade({
      id: makeId('trd'),
      positionId: pos.id,
      symbol: pos.symbol,
      marketType: pos.marketType,
      side: pos.side,
      leverage: pos.leverage,
      entryPrice: pos.entryPrice,
      exitPrice,
      quantity: closeQty,
      marginUsdt: marginReleased,
      grossPnlUsdt,
      feeUsdt: Number((entryFeeShare + exitFeeUsdt).toFixed(6)),
      realizedPnlUsdt,
      roePct,
      closeReason,
      openedAt: pos.openedAt,
      closedAt: now,
    });

    this.saveWalletToLocalStorage({
      ...this.wallet,
      balanceUsdt: Number(Math.max(0, this.wallet.balanceUsdt + cashDeltaToBalance).toFixed(6)),
      realizedPnlUsdt: Number((this.wallet.realizedPnlUsdt + realizedPnlUsdt).toFixed(6)),
    });

    this.trades.unshift(tradeRecord);
    await this.idb.put('trades', tradeRecord);

    if (isFullClose) {
      this.positions.splice(idx, 1);
      await this.idb.delete('positions', pos.id);
    } else {
      const updatedPos = {
        ...pos,
        quantity: remainingQty,
        marginUsdt: Number(Math.max(0, pos.marginUsdt - marginReleased).toFixed(6)),
        notionalUsdt: Number((pos.entryPrice * remainingQty).toFixed(6)),
        entryFeeUsdt: Number(Math.max(0, pos.entryFeeUsdt - entryFeeShare).toFixed(6)),
        updatedAt: now,
      };
      this.positions[idx] = updatedPos;
      await this.idb.put('positions', updatedPos);
    }

    if (!context.skipSnapshot) {
      await this.recordEquitySnapshot('TRADE_CLOSE', tickersMap);
    }

    const pnlSign = realizedPnlUsdt >= 0 ? '+' : '';
    return {
      trade: tradeRecord,
      closedFull: isFullClose,
      event: {
        id: makeId('evt'),
        type: closeReason,
        severity:
          closeReason === 'LIQUIDATION'
            ? 'error'
            : realizedPnlUsdt >= 0
            ? 'success'
            : 'warning',
        symbol: pos.symbol,
        side: pos.side,
        price: exitPrice,
        quantity: closeQty,
        realizedPnlUsdt,
        message: `${pos.symbol} ${pos.side.toUpperCase()} ${closeReason.replace('_', ' ')} @ $${exitPrice.toLocaleString()} (${pnlSign}$${realizedPnlUsdt.toFixed(2)})`,
        timestamp: now,
      },
    };
  }

  /**
   * Central Batched Real-Price Evaluator:
   * Evaluates pending Limit orders, Take Profit, Stop Loss, and Liquidations strictly against
   * incoming real exchange prices in tickersMap. Zero IndexedDB I/O when no triggers hit.
   */
  async evaluatePriceTick(tickersMap = {}, coinsBySymbol = new Map()) {
    await this.ensureHydrated();
    const openOrders = this.orders.filter((o) => o.status === 'OPEN');
    if (openOrders.length === 0 && this.positions.length === 0) {
      return { events: [], changed: false };
    }

    const events = [];
    let changed = false;
    const now = Date.now();

    // 1. Evaluate resting OPEN Limit orders
    for (let i = 0; i < openOrders.length; i++) {
      const ord = openOrders[i];
      const livePrice = Number(tickersMap[ord.symbol]?.price);
      if (!Number.isFinite(livePrice) || livePrice <= 0) continue;

      const shouldFill =
        (ord.side === 'long' && livePrice <= ord.price) ||
        (ord.side === 'short' && livePrice >= ord.price);

      if (!shouldFill) continue;

      const coinMeta = coinsBySymbol.get(ord.symbol) || { tickSize: '0.00000001' };
      const fillPrice = roundPrice(ord.price, coinMeta.tickSize);
      const notional = Number((fillPrice * ord.quantity).toFixed(6));
      const makerFeeRate = this.getEntryFeeRate(ord.marketType, true);
      const entryFeeUsdt = Number((notional * makerFeeRate).toFixed(6));
      const marginUsdt = Number((notional / ord.leverage).toFixed(6));

      const metrics = calculatePaperPositionMetrics({
        side: ord.side,
        marketType: ord.marketType,
        entryPrice: fillPrice,
        markPrice: livePrice,
        quantity: ord.quantity,
        leverage: ord.leverage,
      });

      const ordIdx = this.orders.findIndex((o) => o.id === ord.id);
      if (ordIdx === -1 || this.orders[ordIdx].status !== 'OPEN') continue;

      const filledOrder = {
        ...this.orders[ordIdx],
        filledPrice: fillPrice,
        feeUsdt: entryFeeUsdt,
        lockedMarginUsdt: 0,
        status: 'FILLED',
        updatedAt: now,
      };
      this.orders[ordIdx] = filledOrder;

      const newPos = normalizePosition({
        id: makeId('pos'),
        symbol: ord.symbol,
        marketType: ord.marketType,
        side: ord.side,
        entryPrice: fillPrice,
        markPrice: livePrice,
        quantity: ord.quantity,
        initialQuantity: ord.quantity,
        leverage: ord.leverage,
        marginUsdt,
        notionalUsdt: notional,
        liquidationPrice: metrics.liquidationPrice,
        tpPrice: ord.tpPrice,
        slPrice: ord.slPrice,
        entryFeeUsdt,
        status: 'OPEN',
        openedAt: now,
        updatedAt: now,
      });

      this.saveWalletToLocalStorage({
        ...this.wallet,
        balanceUsdt: Number(Math.max(0, this.wallet.balanceUsdt - entryFeeUsdt).toFixed(6)),
      });

      this.positions.unshift(newPos);
      await Promise.all([
        this.idb.put('orders', filledOrder),
        this.idb.put('positions', newPos),
      ]);

      changed = true;
      events.push({
        id: makeId('evt'),
        type: 'LIMIT_FILLED',
        severity: 'info',
        symbol: ord.symbol,
        side: ord.side,
        price: fillPrice,
        quantity: ord.quantity,
        message: `LIMIT ${ord.side.toUpperCase()} ${ord.symbol} filled @ $${fillPrice.toLocaleString()}`,
        timestamp: now,
      });
    }

    // 2. Evaluate open positions for Liquidation, Stop Loss, and Take Profit
    const positionsSnapshot = [...this.positions];
    for (let i = 0; i < positionsSnapshot.length; i++) {
      const pos = positionsSnapshot[i];
      const livePrice = Number(tickersMap[pos.symbol]?.price);
      if (!Number.isFinite(livePrice) || livePrice <= 0) continue;

      let triggerReason = null;

      if (pos.marketType === 'futures' && pos.liquidationPrice && pos.liquidationPrice > 0) {
        if (
          (pos.side === 'long' && livePrice <= pos.liquidationPrice) ||
          (pos.side === 'short' && livePrice >= pos.liquidationPrice)
        ) {
          triggerReason = 'LIQUIDATION';
        }
      }

      if (!triggerReason && pos.slPrice && pos.slPrice > 0) {
        if (
          (pos.side === 'long' && livePrice <= pos.slPrice) ||
          (pos.side === 'short' && livePrice >= pos.slPrice)
        ) {
          triggerReason = 'STOP_LOSS';
        }
      }

      if (!triggerReason && pos.tpPrice && pos.tpPrice > 0) {
        if (
          (pos.side === 'long' && livePrice >= pos.tpPrice) ||
          (pos.side === 'short' && livePrice <= pos.tpPrice)
        ) {
          triggerReason = 'TAKE_PROFIT';
        }
      }

      if (triggerReason) {
        const res = await this.closePosition(pos.id, 1, {
          tickersMap,
          coinsBySymbol,
          executionPrice: livePrice,
          closeReason: triggerReason,
          skipSnapshot: true,
        });
        changed = true;
        if (res?.event) events.push(res.event);
      }
    }

    if (changed) {
      await this.recordEquitySnapshot('AUTO_TRIGGER', tickersMap);
    }

    return { events, changed };
  }

  async exportLocalBundle(tickersMap = {}) {
    await this.ensureHydrated();
    const openOrders = this.orders.filter((o) => o.status === 'OPEN');
    const summary = computeLivePortfolioSummary(this.wallet, this.positions, openOrders, tickersMap);
    return {
      wallet: summary.wallet,
      openPositions: [...this.positions],
      openOrders,
      trades: [...this.trades],
      orderHistory: [...this.orders],
      equityCurve: [...this.equitySnapshots],
      preferences: {
        spotFeeRate: this.wallet.spotFeeRate,
        futuresMakerFeeRate: this.wallet.futuresMakerFeeRate,
        futuresTakerFeeRate: this.wallet.futuresTakerFeeRate,
      },
    };
  }
}

// ══════════════════════════════════════════════════════════════════════════════
// 2. BackendSyncDriver (/api/v1/portfolio/* & /api/v1/sync/*)
// ══════════════════════════════════════════════════════════════════════════════

async function backendRequest(path, { method = 'GET', body = undefined, timeoutMs = 8000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const url = `${PROVIDER_CONFIG.backend.httpBase}${path}`;

  try {
    const res = await fetch(url, {
      method,
      cache: 'no-store',
      signal: controller.signal,
      headers: buildBackendAuthHeaders({
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      }),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

    let json = null;
    try {
      json = await res.json();
    } catch (e) {
      json = null;
    }

    if (!res.ok) {
      const msg =
        json?.error?.message ||
        (typeof json?.error === 'string' ? json.error : null) ||
        json?.message ||
        `Backend error (${res.status})`;
      const err = new Error(msg);
      err.status = res.status;
      throw err;
    }

    if (json && typeof json === 'object' && json.data && typeof json.data === 'object') {
      if (json.wallet || json.trades || json.openPositions) return json;
      return json.data;
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

export class BackendSyncDriver {
  constructor(localDriver) {
    this.mode = 'backend';
    this.localDriver = localDriver;
  }

  async getSummary(tickersMap = {}) {
    const raw = await backendRequest('/api/v1/portfolio/summary');
    const openPositions = (raw?.openPositions || [])
      .map(normalizePosition)
      .filter(Boolean);
    const openOrders = (raw?.openOrders || [])
      .map(normalizeOrder)
      .filter(Boolean);

    // Backend SQLite stores post-margin available cash in wallet.balanceUsdt,
    // whereas computeLivePortfolioSummary expects pre-margin total cash (available + locked margin).
    const backendAvail = Number(
      raw?.wallet?.availableBalanceUsdt ?? raw?.availableBalance ?? raw?.wallet?.balanceUsdt ?? DEFAULT_INITIAL_BALANCE
    );
    const backendUsed = Number(
      raw?.wallet?.usedMarginUsdt ?? raw?.usedMargin ?? 0
    );
    const normalizedRawWallet = {
      ...(raw?.wallet || {}),
      balanceUsdt: Number((backendAvail + backendUsed).toFixed(6)),
    };

    const computed = computeLivePortfolioSummary(
      normalizedRawWallet,
      openPositions,
      openOrders,
      tickersMap
    );
    return {
      mode: raw?.mode || 'backend',
      simulator: true,
      wallet: computed.wallet,
      openPositions: computed.openPositions,
      openOrders: computed.openOrders,
    };
  }

  async getJournal() {
    const raw = await backendRequest('/api/v1/portfolio/journal');
    const trades = (raw?.trades || []).map(normalizeTrade).filter(Boolean);
    const orderHistory = (raw?.orderHistory || []).map(normalizeOrder).filter(Boolean);
    const equityCurve = (raw?.equityCurve || [])
      .map(normalizeEquityPoint)
      .filter(Boolean)
      .sort((a, b) => a.timestamp - b.timestamp);
    const fallbackStats = computeJournalStats(trades);
    const s = raw?.stats || {};

    return {
      trades,
      orderHistory,
      equityCurve,
      stats: {
        totalTrades: Number(s.totalTrades ?? fallbackStats.totalTrades),
        winCount: Number(s.winCount ?? fallbackStats.winCount),
        lossCount: Number(s.lossCount ?? fallbackStats.lossCount),
        winRatePct: Number(s.winRatePct ?? fallbackStats.winRatePct),
        profitFactor:
          s.profitFactor !== undefined ? s.profitFactor : fallbackStats.profitFactor,
        avgWinUsdt: Number(s.avgWinUsdt ?? fallbackStats.avgWinUsdt),
        avgLossUsdt: Number(s.avgLossUsdt ?? fallbackStats.avgLossUsdt),
        netRealizedPnlUsdt: Number(
          s.netRealizedPnlUsdt ?? fallbackStats.netRealizedPnlUsdt
        ),
      },
    };
  }

  async resetWallet(initialBalanceUsdt = DEFAULT_INITIAL_BALANCE) {
    await backendRequest('/api/v1/portfolio/wallet/reset', {
      method: 'POST',
      body: { initialBalanceUsdt: Number(initialBalanceUsdt) || DEFAULT_INITIAL_BALANCE },
    });
    return this.getSummary();
  }

  async topUpWallet(amountUsdt) {
    await backendRequest('/api/v1/portfolio/wallet/topup', {
      method: 'POST',
      body: { amountUsdt: Number(amountUsdt) },
    });
    return this.getSummary();
  }

  async updateFees({ spotFeeRate, futuresMakerFeeRate, futuresTakerFeeRate }) {
    await backendRequest('/api/v1/portfolio/wallet/fees', {
      method: 'PATCH',
      body: {
        spotFeeRate: Number(spotFeeRate),
        futuresMakerFeeRate: Number(futuresMakerFeeRate),
        futuresTakerFeeRate: Number(futuresTakerFeeRate),
      },
    });
    return this.getSummary();
  }

  async placeOrder(params, context = {}) {
    const tickersMap = context.tickersMap || {};
    const coinsBySymbol = context.coinsBySymbol || new Map();

    const symbol = String(params.symbol || '').toUpperCase();
    const marketType = normalizeMarketType(params.marketType);
    const side = normalizeSide(params.side);
    const orderType = normalizeOrderType(params.orderType);

    if (marketType === 'spot' && side === 'short') {
      throw new Error('Spot simulator supports 1x LONG (Buy) only. Select USDT Futures to open a SHORT.');
    }

    const leverage =
      marketType === 'futures'
        ? Math.min(100, Math.max(1, Math.round(Number(params.leverage) || 1)))
        : 1;

    const coinMeta = coinsBySymbol.get(symbol) || {
      tickSize: '0.00000001',
      stepSize: '0.000001',
      minQty: '0.000001',
      minNotional: '5',
    };

    const livePrice = Number(params.livePrice ?? tickersMap[symbol]?.price ?? 0);
    if (orderType === 'market' && (!Number.isFinite(livePrice) || livePrice <= 0)) {
      throw new Error(`Real incoming market price unavailable for ${symbol}.`);
    }

    const rawPrice = orderType === 'market' ? livePrice : Number(params.price);
    const cleanPrice = roundPrice(rawPrice, coinMeta.tickSize);

    let rawQty = Number(params.quantity || 0);
    if ((!rawQty || params.preferMarginSizing) && Number(params.marginUsdt) > 0) {
      rawQty = (Number(params.marginUsdt) * leverage) / cleanPrice;
    }

    const check = validateOrderFilters(cleanPrice, rawQty, coinMeta);
    if (!check.valid) {
      throw new Error(check.reason);
    }

    const marginUsdt = Number((check.notional / leverage).toFixed(6));
    const tpPrice =
      params.tpPrice !== null && params.tpPrice !== undefined && Number(params.tpPrice) > 0
        ? roundPrice(Number(params.tpPrice), coinMeta.tickSize)
        : null;
    const slPrice =
      params.slPrice !== null && params.slPrice !== undefined && Number(params.slPrice) > 0
        ? roundPrice(Number(params.slPrice), coinMeta.tickSize)
        : null;

    const res = await backendRequest('/api/v1/portfolio/orders', {
      method: 'POST',
      body: {
        symbol,
        marketType,
        side,
        orderType,
        price: cleanPrice,
        quantity: check.cleanQty,
        marginUsdt,
        leverage,
        tpPrice,
        slPrice,
      },
    });

    const order = res?.order ? normalizeOrder(res.order) : normalizeOrder(res);
    const position = res?.position ? normalizePosition(res.position) : null;
    const isFilled = order?.status === 'FILLED' || Boolean(position);

    return {
      order,
      position,
      event: {
        id: makeId('evt'),
        type: isFilled ? 'ORDER_FILLED' : 'ORDER_PLACED',
        severity: isFilled ? 'success' : 'info',
        symbol,
        side,
        orderType,
        price: order?.filledPrice || cleanPrice,
        quantity: check.cleanQty,
        message: isFilled
          ? `Paper ${side.toUpperCase()} ${symbol} filled @ $${(order?.filledPrice || cleanPrice).toLocaleString()}`
          : `Paper LIMIT ${side.toUpperCase()} ${symbol} placed @ $${cleanPrice.toLocaleString()}`,
        timestamp: Date.now(),
      },
    };
  }

  async cancelOrder(orderId) {
    const res = await backendRequest(`/api/v1/portfolio/orders/${encodeURIComponent(orderId)}`, {
      method: 'DELETE',
    });
    return { order: res?.order ? normalizeOrder(res.order) : null };
  }

  async updatePositionTpSl(positionId, { tpPrice, slPrice }) {
    const cleanTp =
      tpPrice !== null && tpPrice !== undefined && String(tpPrice).trim() !== '' && Number(tpPrice) > 0
        ? Number(tpPrice)
        : null;
    const cleanSl =
      slPrice !== null && slPrice !== undefined && String(slPrice).trim() !== '' && Number(slPrice) > 0
        ? Number(slPrice)
        : null;

    const res = await backendRequest(`/api/v1/portfolio/positions/${encodeURIComponent(positionId)}`, {
      method: 'PATCH',
      body: { tpPrice: cleanTp, slPrice: cleanSl },
    });
    return { position: res?.position ? normalizePosition(res.position) : null };
  }

  async closePosition(positionId, fraction = 1) {
    const res = await backendRequest(
      `/api/v1/portfolio/positions/${encodeURIComponent(positionId)}/close`,
      {
        method: 'POST',
        body: { fraction: Number(fraction) || 1 },
      }
    );
    const trade = res?.trade ? normalizeTrade(res.trade) : null;
    const pnl = trade?.realizedPnlUsdt ?? 0;
    const sign = pnl >= 0 ? '+' : '';
    return {
      trade,
      closedFull: Number(fraction) >= 0.999,
      event: trade
        ? {
            id: makeId('evt'),
            type: 'MANUAL',
            severity: pnl >= 0 ? 'success' : 'warning',
            symbol: trade.symbol,
            side: trade.side,
            price: trade.exitPrice,
            quantity: trade.quantity,
            realizedPnlUsdt: pnl,
            message: `Closed ${Math.round((Number(fraction) || 1) * 100)}% ${trade.symbol} @ $${trade.exitPrice.toLocaleString()} (${sign}$${pnl.toFixed(2)})`,
            timestamp: Date.now(),
          }
        : null,
    };
  }

  async syncLocalToBackend(tickersMap = {}) {
    const bundle = await this.localDriver.exportLocalBundle(tickersMap);
    const res = await backendRequest('/api/v1/sync/import-local', {
      method: 'POST',
      body: {
        wallet: {
          ...bundle.wallet,
          // Backend SQLite wallets.balance_usdt stores available (unlocked) balance
          balanceUsdt: Number(bundle.wallet.availableBalanceUsdt ?? bundle.wallet.balanceUsdt ?? DEFAULT_INITIAL_BALANCE),
        },
        openPositions: bundle.openPositions,
        openOrders: bundle.openOrders,
        trades: bundle.trades,
        equityCurve: bundle.equityCurve,
        preferences: bundle.preferences,
      },
    });
    return res;
  }
}

export const localPaperDriver = new LocalIndexedDbDriver();
export const backendPaperDriver = new BackendSyncDriver(localPaperDriver);
