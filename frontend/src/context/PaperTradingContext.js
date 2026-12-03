/**
 * Paper Trading Simulator React Context (PaperTradingContext.js)
 *
 * - 100% Backend SQLite Database Persistence (ZERO Browser IndexedDB / localStorage web cache)
 * - Active while tab session (`sessionStorage`) is logged in; locks balance at $0.00 until signup/login
 * - Open positions, resting limit orders, TP/SL, and liquidations KEEP RUNNING 24/7 in Backend SQLite DB
 *   even when the user closes the browser tab or logs out!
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

  const symbol =
    payload.symbol ||
    payload.order?.symbol ||
    payload.position?.symbol ||
    payload.trade?.symbol ||
    '';
  const side = String(
    payload.side || payload.order?.side || payload.position?.side || payload.trade?.side || ''
  ).toUpperCase();
  const price = Number(
    payload.price ??
      payload.exitPrice ??
      payload.filledPrice ??
      payload.trade?.exitPrice ??
      payload.order?.filledPrice ??
      0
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

  const storageMode = 'backend';
  const [baseWallet, setBaseWallet] = useState(LOCKED_ZERO_WALLET);
  const [rawOpenPositions, setRawOpenPositions] = useState([]);
  const [openOrders, setOpenOrders] = useState([]);
  const [journal, setJournal] = useState(INITIAL_JOURNAL);
  const [isLoading, setIsLoading] = useState(false);
  const [toastQueue, setToastQueue] = useState([]);

  const mountedRef = useRef(true);
  const tickersMapRef = useRef(tickersMap);

  useEffect(() => {
    tickersMapRef.current = tickersMap;
  }, [tickersMap]);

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

  const loadFromBackendDb = useCallback(async () => {
    const [summaryRes, journalRes] = await Promise.all([
      backendPaperDriver.getSummary(tickersMapRef.current),
      backendPaperDriver.getJournal(),
    ]);
    if (!mountedRef.current) return;
    setBaseWallet(summaryRes.wallet);
    setRawOpenPositions(summaryRes.openPositions || []);
    setOpenOrders(summaryRes.openOrders || []);
    setJournal(journalRes);
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function syncBackendAccountState() {
      if (!isAuthenticated) {
        if (cancelled || !mountedRef.current) return;
        setBaseWallet({ ...LOCKED_ZERO_WALLET, updatedAt: Date.now() });
        setRawOpenPositions([]);
        setOpenOrders([]);
        setJournal(INITIAL_JOURNAL);
        setIsLoading(false);
        return;
      }

      setIsLoading(true);
      try {
        const [summaryRes, journalRes] = await Promise.all([
          backendPaperDriver.getSummary(tickersMapRef.current),
          backendPaperDriver.getJournal(),
        ]);
        if (cancelled || !mountedRef.current) return;
        setBaseWallet(summaryRes.wallet);
        setRawOpenPositions(summaryRes.openPositions || []);
        setOpenOrders(summaryRes.openOrders || []);
        setJournal(journalRes);
      } catch (_err) {
        // Keep current in-memory state on transient network hiccup
      } finally {
        if (!cancelled && mountedRef.current) {
          setIsLoading(false);
        }
      }
    }

    syncBackendAccountState();

    const handleAuthChanged = () => {
      syncBackendAccountState();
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
  }, [isAuthenticated, authUser?.id]);

  const refreshPortfolio = useCallback(async () => {
    if (!isAuthenticated) {
      setBaseWallet({ ...LOCKED_ZERO_WALLET, updatedAt: Date.now() });
      setRawOpenPositions([]);
      setOpenOrders([]);
      setJournal(INITIAL_JOURNAL);
      return;
    }
    try {
      await loadFromBackendDb();
    } catch (_err) {
      // ignore transient poll error
    }
  }, [isAuthenticated, loadFromBackendDb]);

  // Subscribe to live 24/7 Backend SQLite 'portfolio:events' WebSocket updates
  useEffect(() => {
    if (!isAuthenticated) return undefined;

    const unsubscribe = backendAdapter.subscribeChannel('portfolio:events', (msg) => {
      if (!mountedRef.current) return;
      const toast = formatBackendWsNotification(msg);
      if (toast) {
        pushToast(toast);
      }
      refreshPortfolio();
    });

    const safetyPoll = setInterval(() => {
      if (mountedRef.current) {
        refreshPortfolio();
      }
    }, 15000);

    return () => {
      unsubscribe();
      clearInterval(safetyPoll);
    };
  }, [isAuthenticated, pushToast, refreshPortfolio]);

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

  const ensureAccountUnlocked = useCallback(() => {
    if (!isAuthenticated) {
      openAuthModal('register');
      throw new Error('Sign Up or Sign In to start your Eclipvion Paper Trading session.');
    }
  }, [isAuthenticated, openAuthModal]);

  const placePaperOrder = useCallback(
    async (orderParams) => {
      ensureAccountUnlocked();
      const result = await backendPaperDriver.placeOrder(orderParams, {
        tickersMap: tickersMapRef.current,
        coinsBySymbol: coinsBySymbolRef.current,
      });
      await loadFromBackendDb();
      if (result?.event) {
        pushToast(result.event);
      }
      return result;
    },
    [ensureAccountUnlocked, loadFromBackendDb, pushToast]
  );

  const cancelPaperOrder = useCallback(
    async (orderId) => {
      ensureAccountUnlocked();
      const res = await backendPaperDriver.cancelOrder(orderId);
      await loadFromBackendDb();
      pushToast({
        severity: 'info',
        type: 'ORDER_CANCELLED',
        message: 'Pending limit order cancelled in Backend SQLite DB',
      });
      return res;
    },
    [ensureAccountUnlocked, loadFromBackendDb, pushToast]
  );

  const updatePositionTpSl = useCallback(
    async (positionId, tpSlPayload) => {
      ensureAccountUnlocked();
      const res = await backendPaperDriver.updatePositionTpSl(positionId, tpSlPayload, {
        tickersMap: tickersMapRef.current,
        coinsBySymbol: coinsBySymbolRef.current,
      });
      await loadFromBackendDb();
      pushToast({
        severity: 'success',
        type: 'TPSL_UPDATED',
        message: '24/7 Server TP / SL triggers saved in Backend SQLite DB',
      });
      return res;
    },
    [ensureAccountUnlocked, loadFromBackendDb, pushToast]
  );

  const closePaperPosition = useCallback(
    async (positionId, fraction = 1) => {
      ensureAccountUnlocked();
      const res = await backendPaperDriver.closePosition(positionId, fraction, {
        tickersMap: tickersMapRef.current,
        coinsBySymbol: coinsBySymbolRef.current,
      });
      await loadFromBackendDb();
      if (res?.event) {
        pushToast(res.event);
      }
      return res;
    },
    [ensureAccountUnlocked, loadFromBackendDb, pushToast]
  );

  const resetPaperWallet = useCallback(
    async (initialBalanceUsdt = DEFAULT_INITIAL_BALANCE) => {
      ensureAccountUnlocked();
      const res = await backendPaperDriver.resetWallet(initialBalanceUsdt);
      await loadFromBackendDb();
      pushToast({
        severity: 'info',
        type: 'WALLET_RESET',
        message: `Virtual Account reset to $${Number(initialBalanceUsdt).toLocaleString()} USDT in SQLite DB`,
      });
      return res;
    },
    [ensureAccountUnlocked, loadFromBackendDb, pushToast]
  );

  const topUpPaperWallet = useCallback(
    async (amountUsdt) => {
      ensureAccountUnlocked();
      const res = await backendPaperDriver.topUpWallet(amountUsdt);
      await loadFromBackendDb();
      pushToast({
        severity: 'success',
        type: 'WALLET_TOPUP',
        message: `Added +$${Number(amountUsdt).toLocaleString()} USDT to SQLite Virtual Wallet`,
      });
      return res;
    },
    [ensureAccountUnlocked, loadFromBackendDb, pushToast]
  );

  const updatePaperFees = useCallback(
    async (feesPayload) => {
      ensureAccountUnlocked();
      const res = await backendPaperDriver.updateFees(feesPayload);
      await loadFromBackendDb();
      pushToast({
        severity: 'success',
        type: 'FEES_UPDATED',
        message: 'Simulated fee schedule saved to SQLite DB',
      });
      return res;
    },
    [ensureAccountUnlocked, loadFromBackendDb, pushToast]
  );

  const syncLocalToBackend = useCallback(async () => {
    await refreshPortfolio();
    return { ok: true };
  }, [refreshPortfolio]);

  const activeToast = toastQueue.length > 0 ? toastQueue[0] : null;

  const contextValue = useMemo(
    () => ({
      simulator: true,
      isAccountActive: isAuthenticated,
      storageMode,
      isLoading,
      isSyncing: false,
      hasLocalDataToSync: false,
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
