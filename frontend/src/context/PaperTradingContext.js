/**
 * Paper Trading Simulator React Context (PaperTradingContext.js)
 *
 * - Consumes real market prices and symbol filters from useMarketStream()
 * - Automatically switches between BackendSyncDriver (24/7 SQLite Server + WS portfolio:events)
 *   when Tier-0 Backend Gateway is active, and LocalIndexedDbDriver (Browser IndexedDB + batched
 *   evaluatePriceTick) when running standalone.
 * - Computes live mark-to-market unrealizedPnlUsdt, roePct, and totalEquityUsdt on every tick.
 * - Surfaces real-time toast notifications on Limit fills, Take Profit, Stop Loss, and Liquidations.
 */
import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
} from 'react';
import { useMarketStream } from './MarketStreamContext';
import { useAuth } from './AuthContext';
import { backendAdapter } from '../services/providers/backendProvider';
import {
  localPaperDriver,
  backendPaperDriver,
  computeLivePortfolioSummary,
  DEFAULT_INITIAL_BALANCE,
  DEFAULT_FEES,
} from '../services/storage';

const PaperTradingContext = createContext(null);

const LOCKED_ZERO_WALLET = {
  balanceUsdt: 0,
  initialBalanceUsdt: 0,
  usedMarginUsdt: 0,
  availableBalanceUsdt: 0,
  unrealizedPnlUsdt: 0,
  realizedPnlUsdt: 0,
  totalEquityUsdt: 0,
  ...DEFAULT_FEES,
  updatedAt: Date.now(),
};

const INITIAL_JOURNAL = {
  trades: [],
  orderHistory: [],
  equityCurve: [],
  stats: {
    totalTrades: 0,
    winCount: 0,
    lossCount: 0,
    winRatePct: 0,
    profitFactor: 0,
    avgWinUsdt: 0,
    avgLossUsdt: 0,
    netRealizedPnlUsdt: 0,
  },
};

function formatBackendWsNotification(msg) {
  const payload = msg?.data || msg?.payload || msg || {};
  const evtType = String(
    payload.eventType || payload.type || payload.reason || msg?.event || 'PORTFOLIO_UPDATE'
  ).toUpperCase();

  if (
    evtType === 'PORTFOLIO_UPDATE' ||
    evtType === 'SUMMARY' ||
    evtType === 'SNAPSHOT' ||
    evtType === 'SUBSCRIBED'
  ) {
    if (!payload.message) return null;
  }

  const symbol = payload.symbol || payload.order?.symbol || payload.position?.symbol || payload.trade?.symbol || '';
  const side = String(
    payload.side || payload.order?.side || payload.position?.side || payload.trade?.side || ''
  ).toUpperCase();
  const price = Number(
    payload.price ?? payload.exitPrice ?? payload.filledPrice ?? payload.trade?.exitPrice ?? payload.order?.filledPrice ?? 0
  );
  const pnl = payload.realizedPnlUsdt ?? payload.trade?.realizedPnlUsdt;

  let severity = 'info';
  if (evtType.includes('LIQUIDAT')) severity = 'error';
  else if (evtType.includes('STOP_LOSS') || evtType === 'SL_HIT') severity = 'warning';
  else if (evtType.includes('TAKE_PROFIT') || evtType === 'TP_HIT' || evtType.includes('FILL')) {
    severity = 'success';
  } else if (typeof pnl === 'number') {
    severity = pnl >= 0 ? 'success' : 'warning';
  }

  const fallbackMessage = symbol
    ? `Simulator ${evtType.replace(/_/g, ' ')}: ${side} ${symbol}${
        price > 0 ? ` @ $${price.toLocaleString()}` : ''
      }${
        typeof pnl === 'number'
          ? ` (${pnl >= 0 ? '+' : ''}$${Number(pnl).toFixed(2)})`
          : ''
      }`
    : payload.message || null;

  const finalMessage = payload.message || fallbackMessage;
  if (!finalMessage) return null;

  return {
    id: `ws_evt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    type: evtType,
    severity,
    symbol,
    message: finalMessage,
    timestamp: Date.now(),
  };
}

export function PaperTradingProvider({ children }) {
  const { tickersMap, availableCoins, activeProvider, connectionState } = useMarketStream();
  const { isAuthenticated, user: authUser, openAuthModal } = useAuth();

  const [storageMode, setStorageMode] = useState('backend'); // 'local' | 'backend'
  const [baseWallet, setBaseWallet] = useState(LOCKED_ZERO_WALLET);
  const [rawOpenPositions, setRawOpenPositions] = useState([]);
  const [openOrders, setOpenOrders] = useState([]);
  const [journal, setJournal] = useState(INITIAL_JOURNAL);
  const [isLoading, setIsLoading] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [hasLocalDataToSync, setHasLocalDataToSync] = useState(false);
  const [toastQueue, setToastQueue] = useState([]);

  const mountedRef = useRef(true);
  const tickersMapRef = useRef(tickersMap);
  const storageModeRef = useRef(storageMode);
  const evalBusyRef = useRef(false);
  const lastPeriodicSnapRef = useRef(Date.now());

  useEffect(() => {
    tickersMapRef.current = tickersMap;
  }, [tickersMap]);

  useEffect(() => {
    storageModeRef.current = storageMode;
  }, [storageMode]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const coinsBySymbol = useMemo(() => {
    const map = new Map();
    if (Array.isArray(availableCoins)) {
      for (let i = 0; i < availableCoins.length; i++) {
        const c = availableCoins[i];
        if (c && c.symbol) {
          map.set(c.symbol.toUpperCase(), c);
        }
      }
    }
    return map;
  }, [availableCoins]);

  const coinsBySymbolRef = useRef(coinsBySymbol);
  useEffect(() => {
    coinsBySymbolRef.current = coinsBySymbol;
  }, [coinsBySymbol]);

  const pushToast = useCallback((evt) => {
    if (!evt || !evt.message) return;
    setToastQueue((prev) => {
      const next = [
        ...prev,
        {
          id: evt.id || `sim_toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          severity: evt.severity || 'info',
          type: evt.type || 'INFO',
          symbol: evt.symbol || '',
          message: evt.message,
          timestamp: evt.timestamp || Date.now(),
        },
      ];
      return next.slice(-8);
    });
  }, []);

  const dismissToast = useCallback(() => {
    setToastQueue((prev) => prev.slice(1));
  }, []);

  const checkLocalSyncCandidate = useCallback(async () => {
    try {
      const bundle = await localPaperDriver.exportLocalBundle(tickersMapRef.current);
      const hasActivity =
        bundle.openPositions.length > 0 ||
        bundle.openOrders.length > 0 ||
        bundle.trades.length > 0 ||
        Math.abs(bundle.wallet.balanceUsdt - DEFAULT_INITIAL_BALANCE) > 0.01;
      if (mountedRef.current) {
        setHasLocalDataToSync(hasActivity);
      }
    } catch (e) {
      // ignore
    }
  }, []);

  const loadFromDriver = useCallback(async (driver) => {
    const [summaryRes, journalRes] = await Promise.all([
      driver.getSummary(tickersMapRef.current),
      driver.getJournal(),
    ]);
    if (!mountedRef.current) return;
    setBaseWallet(summaryRes.wallet);
    setRawOpenPositions(summaryRes.openPositions || []);
    setOpenOrders(summaryRes.openOrders || []);
    setJournal(journalRes);
  }, []);

  // Detect Backend Gateway availability vs Local IndexedDB mode
  const isBackendProviderActive = useMemo(
    () => Boolean(activeProvider && String(activeProvider).toUpperCase().startsWith('BACKEND')),
    [activeProvider]
  );

  useEffect(() => {
    let cancelled = false;

    async function syncActiveDriver() {
      if (!isAuthenticated) {
        if (cancelled || !mountedRef.current) return;
        setStorageMode(isBackendProviderActive ? 'backend' : 'local');
        setBaseWallet({ ...LOCKED_ZERO_WALLET, updatedAt: Date.now() });
        setRawOpenPositions([]);
        setOpenOrders([]);
        setJournal(INITIAL_JOURNAL);
        setHasLocalDataToSync(false);
        setIsLoading(false);
        return;
      }

      try {
        const [summaryRes, journalRes] = await Promise.all([
          backendPaperDriver.getSummary(tickersMapRef.current),
          backendPaperDriver.getJournal(),
        ]);
        if (cancelled || !mountedRef.current) return;
        setStorageMode('backend');
        setBaseWallet(summaryRes.wallet);
        setRawOpenPositions(summaryRes.openPositions || []);
        setOpenOrders(summaryRes.openOrders || []);
        setJournal(journalRes);
        setIsLoading(false);
        checkLocalSyncCandidate();
        return;
      } catch (err) {
        // Fallback to local driver only if backend is unreachable while authenticated
      }

      try {
        const [summaryRes, journalRes] = await Promise.all([
          localPaperDriver.getSummary(tickersMapRef.current),
          localPaperDriver.getJournal(),
        ]);
        if (cancelled || !mountedRef.current) return;
        setStorageMode('local');
        setBaseWallet(summaryRes.wallet);
        setRawOpenPositions(summaryRes.openPositions || []);
        setOpenOrders(summaryRes.openOrders || []);
        setJournal(journalRes);
      } finally {
        if (!cancelled && mountedRef.current) {
          setIsLoading(false);
        }
      }
    }

    syncActiveDriver();

    const handleAuthChanged = () => {
      syncActiveDriver();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('eclipvion:auth-changed', handleAuthChanged);
    }

    return () => {
      cancelled = true;
      if (typeof window !== 'undefined') {
        window.removeEventListener('eclipvion:auth-changed', handleAuthChanged);
      }
    };
  }, [isAuthenticated, authUser?.id, isBackendProviderActive, checkLocalSyncCandidate]);

  const refreshPortfolio = useCallback(async () => {
    if (!isAuthenticated) {
      setBaseWallet({ ...LOCKED_ZERO_WALLET, updatedAt: Date.now() });
      setRawOpenPositions([]);
      setOpenOrders([]);
      setJournal(INITIAL_JOURNAL);
      return;
    }
    const activeDriver =
      storageModeRef.current === 'backend' ? backendPaperDriver : localPaperDriver;
    try {
      await loadFromDriver(activeDriver);
    } catch (err) {
      if (storageModeRef.current === 'backend') {
        setStorageMode('local');
        await loadFromDriver(localPaperDriver);
      }
    }
  }, [isAuthenticated, loadFromDriver]);

  // Subscribe to backend WebSocket 'portfolio:events' when in backend mode
  useEffect(() => {
    if (!isAuthenticated || storageMode !== 'backend') return undefined;

    const unsubscribe = backendAdapter.subscribeChannel('portfolio:events', (msg) => {
      if (!mountedRef.current) return;
      const toast = formatBackendWsNotification(msg);
      if (toast) {
        pushToast(toast);
      }
      refreshPortfolio();
    });

    const safetyPoll = setInterval(() => {
      if (mountedRef.current && storageModeRef.current === 'backend') {
        refreshPortfolio();
      }
    }, 15000);

    return () => {
      unsubscribe();
      clearInterval(safetyPoll);
    };
  }, [isAuthenticated, storageMode, pushToast, refreshPortfolio]);

  // Central Batched Price Evaluator in Local Mode (triggers Limit fills, TP, SL, Liquidations)
  useEffect(() => {
    if (!isAuthenticated || storageMode !== 'local') return;
    if (!tickersMap || Object.keys(tickersMap).length === 0) return;
    if (evalBusyRef.current) return;

    evalBusyRef.current = true;
    localPaperDriver
      .evaluatePriceTick(tickersMap, coinsBySymbolRef.current)
      .then(async ({ events, changed }) => {
        if (!mountedRef.current) return;
        if (changed) {
          await loadFromDriver(localPaperDriver);
          if (Array.isArray(events)) {
            events.forEach((evt) => pushToast(evt));
          }
          lastPeriodicSnapRef.current = Date.now();
          return;
        }

        // Record periodic mark-to-market snapshot every 30s when open positions exist
        if (
          rawOpenPositions.length > 0 &&
          Date.now() - lastPeriodicSnapRef.current >= 30000
        ) {
          lastPeriodicSnapRef.current = Date.now();
          await localPaperDriver.recordEquitySnapshot('MARK_TO_MARKET', tickersMap);
          if (mountedRef.current) {
            const nextJournal = await localPaperDriver.getJournal();
            if (mountedRef.current) setJournal(nextJournal);
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        evalBusyRef.current = false;
      });
  }, [isAuthenticated, tickersMap, storageMode, rawOpenPositions.length, loadFromDriver, pushToast]);

  // Real-time Mark-to-Market Wallet & Open Positions computation on every price tick
  const livePortfolio = useMemo(
    () => computeLivePortfolioSummary(baseWallet, rawOpenPositions, openOrders, tickersMap),
    [baseWallet, rawOpenPositions, openOrders, tickersMap]
  );

  const liveEquityCurve = useMemo(() => {
    const baseCurve = Array.isArray(journal.equityCurve) ? journal.equityCurve : [];
    const livePoint = {
      id: 'live_mark',
      timestamp: Date.now(),
      balanceUsdt: Number(livePortfolio.wallet.balanceUsdt.toFixed(2)),
      unrealizedPnlUsdt: Number(livePortfolio.wallet.unrealizedPnlUsdt.toFixed(2)),
      totalEquityUsdt: Number(livePortfolio.wallet.totalEquityUsdt.toFixed(2)),
      event: 'LIVE',
    };
    if (baseCurve.length === 0) {
      return [
        {
          id: 'init_baseline',
          timestamp: Date.now() - 60000,
          balanceUsdt: livePortfolio.wallet.initialBalanceUsdt,
          unrealizedPnlUsdt: 0,
          totalEquityUsdt: livePortfolio.wallet.initialBalanceUsdt,
          event: 'INIT',
        },
        livePoint,
      ];
    }
    return [...baseCurve, livePoint];
  }, [journal.equityCurve, livePortfolio.wallet]);

  // ─── User Actions (Routed through Active Storage Driver) ─────────────────────

  const getActiveDriver = useCallback(
    () => (storageModeRef.current === 'backend' ? backendPaperDriver : localPaperDriver),
    []
  );

  const ensureAccountUnlocked = useCallback(() => {
    if (!isAuthenticated) {
      openAuthModal('register');
      throw new Error(
        'Create or Sign In to your Virtual Account to unlock Paper Trading ($0.00 until account activation).'
      );
    }
  }, [isAuthenticated, openAuthModal]);

  const placePaperOrder = useCallback(
    async (orderParams) => {
      ensureAccountUnlocked();
      const driver = getActiveDriver();
      const result = await driver.placeOrder(orderParams, {
        tickersMap: tickersMapRef.current,
        coinsBySymbol: coinsBySymbolRef.current,
      });
      await loadFromDriver(driver);
      if (result?.event) {
        pushToast(result.event);
      }
      return result;
    },
    [ensureAccountUnlocked, getActiveDriver, loadFromDriver, pushToast]
  );

  const cancelPaperOrder = useCallback(
    async (orderId) => {
      ensureAccountUnlocked();
      const driver = getActiveDriver();
      const res = await driver.cancelOrder(orderId);
      await loadFromDriver(driver);
      pushToast({
        severity: 'info',
        type: 'ORDER_CANCELLED',
        message: 'Pending limit order cancelled and locked margin released',
      });
      return res;
    },
    [ensureAccountUnlocked, getActiveDriver, loadFromDriver, pushToast]
  );

  const updatePositionTpSl = useCallback(
    async (positionId, tpSlPayload) => {
      ensureAccountUnlocked();
      const driver = getActiveDriver();
      const res = await driver.updatePositionTpSl(positionId, tpSlPayload, {
        tickersMap: tickersMapRef.current,
        coinsBySymbol: coinsBySymbolRef.current,
      });
      await loadFromDriver(driver);
      pushToast({
        severity: 'success',
        type: 'TPSL_UPDATED',
        message: 'Position Take Profit / Stop Loss triggers updated',
      });
      return res;
    },
    [ensureAccountUnlocked, getActiveDriver, loadFromDriver, pushToast]
  );

  const closePaperPosition = useCallback(
    async (positionId, fraction = 1) => {
      ensureAccountUnlocked();
      const driver = getActiveDriver();
      const res = await driver.closePosition(positionId, fraction, {
        tickersMap: tickersMapRef.current,
        coinsBySymbol: coinsBySymbolRef.current,
      });
      await loadFromDriver(driver);
      if (res?.event) {
        pushToast(res.event);
      }
      return res;
    },
    [ensureAccountUnlocked, getActiveDriver, loadFromDriver, pushToast]
  );

  const resetPaperWallet = useCallback(
    async (initialBalanceUsdt = DEFAULT_INITIAL_BALANCE) => {
      ensureAccountUnlocked();
      const driver = getActiveDriver();
      const res = await driver.resetWallet(initialBalanceUsdt);
      await loadFromDriver(driver);
      pushToast({
        severity: 'info',
        type: 'WALLET_RESET',
        message: `Paper Simulator wallet reset to $${Number(initialBalanceUsdt).toLocaleString()} USDT`,
      });
      return res;
    },
    [ensureAccountUnlocked, getActiveDriver, loadFromDriver, pushToast]
  );

  const topUpPaperWallet = useCallback(
    async (amountUsdt) => {
      ensureAccountUnlocked();
      const driver = getActiveDriver();
      const res = await driver.topUpWallet(amountUsdt);
      await loadFromDriver(driver);
      pushToast({
        severity: 'success',
        type: 'WALLET_TOPUP',
        message: `Added +$${Number(amountUsdt).toLocaleString()} virtual USDT to Paper Wallet`,
      });
      return res;
    },
    [ensureAccountUnlocked, getActiveDriver, loadFromDriver, pushToast]
  );

  const updatePaperFees = useCallback(
    async (feesPayload) => {
      ensureAccountUnlocked();
      const driver = getActiveDriver();
      const res = await driver.updateFees(feesPayload);
      await loadFromDriver(driver);
      pushToast({
        severity: 'success',
        type: 'FEES_UPDATED',
        message: 'Simulated fee schedule updated',
      });
      return res;
    },
    [ensureAccountUnlocked, getActiveDriver, loadFromDriver, pushToast]
  );

  const syncLocalToBackend = useCallback(async () => {
    setIsSyncing(true);
    try {
      const res = await backendPaperDriver.syncLocalToBackend(tickersMapRef.current);
      await loadFromDriver(backendPaperDriver);
      setHasLocalDataToSync(false);
      pushToast({
        severity: 'success',
        type: 'LOCAL_SYNCED',
        message: 'Local browser paper-trading portfolio synced to 24/7 SQLite server',
      });
      return res;
    } finally {
      if (mountedRef.current) {
        setIsSyncing(false);
      }
    }
  }, [loadFromDriver, pushToast]);

  const activeToast = toastQueue.length > 0 ? toastQueue[0] : null;

  const contextValue = useMemo(
    () => ({
      simulator: true,
      isAccountActive: isAuthenticated,
      storageMode,
      isLoading,
      isSyncing,
      hasLocalDataToSync,
      connectionState,
      activeProvider,
      wallet: livePortfolio.wallet,
      openPositions: livePortfolio.openPositions,
      openOrders: livePortfolio.openOrders,
      trades: journal.trades,
      orderHistory: journal.orderHistory,
      equityCurve: liveEquityCurve,
      stats: journal.stats,
      coinsBySymbol,
      activeToast,
      dismissToast,
      pushToast,
      placePaperOrder,
      cancelPaperOrder,
      updatePositionTpSl,
      closePaperPosition,
      resetPaperWallet,
      topUpPaperWallet,
      updatePaperFees,
      syncLocalToBackend,
      refreshPortfolio,
    }),
    [
      isAuthenticated,
      storageMode,
      isLoading,
      isSyncing,
      hasLocalDataToSync,
      connectionState,
      activeProvider,
      livePortfolio.wallet,
      livePortfolio.openPositions,
      livePortfolio.openOrders,
      journal.trades,
      journal.orderHistory,
      journal.stats,
      liveEquityCurve,
      coinsBySymbol,
      activeToast,
      dismissToast,
      pushToast,
      placePaperOrder,
      cancelPaperOrder,
      updatePositionTpSl,
      closePaperPosition,
      resetPaperWallet,
      topUpPaperWallet,
      updatePaperFees,
      syncLocalToBackend,
      refreshPortfolio,
    ]
  );

  return (
    <PaperTradingContext.Provider value={contextValue}>
      {children}
    </PaperTradingContext.Provider>
  );
}

export function usePaperTrading() {
  const ctx = useContext(PaperTradingContext);
  if (!ctx) {
    throw new Error('usePaperTrading must be used within a PaperTradingProvider');
  }
  return ctx;
}
