/**
 * Main Application Component
 * Sets up theme, responsive top bar, 100% real exchange macro metrics, live stream ticker,
 * provider status badge, sidebar navigation, and shared state across views.
 */
import React, { useState, useEffect, useMemo, useCallback, Suspense, lazy, startTransition } from 'react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import CssBaseline from '@mui/material/CssBaseline';
import {
  Box,
  Typography,
  AppBar,
  Toolbar,
  IconButton,
  Tooltip,
  Snackbar,
  Alert,
  Button,
  Badge,
  CircularProgress,
} from '@mui/material';
import MenuIcon from '@mui/icons-material/Menu';
import SearchIcon from '@mui/icons-material/Search';
import NotificationsActiveIcon from '@mui/icons-material/NotificationsActive';
import NotificationsNoneIcon from '@mui/icons-material/NotificationsNone';
import PersonOutlineIcon from '@mui/icons-material/PersonOutline';
import VerifiedUserIcon from '@mui/icons-material/VerifiedUser';
import MarketData from './components/MarketData/MarketData';
import Sidebar from './components/Sidebar/Sidebar';
import { useMarketStreamMeta } from './context/MarketStreamContext';
import { useThrottledMacro, useCarouselTickers } from './services/marketTickerStore';
import { useAuth } from './context/AuthContext';
import { usePaperTrading } from './context/PaperTradingContext';
import { useAlerts } from './context/AlertsContext';
import { PROVIDER_CONFIG, buildBackendAuthHeaders } from './services/providers/providerConfig';
import './App.css';

const loadTradingAnalysis = () => import('./components/TradingAnalysis/TradingAnalysis');
const loadTradingCalculator = () => import('./components/TradingCalculator/TradingCalculator');
const loadPortfolioView = () => import('./components/Portfolio/PortfolioView');
const loadAlertsModal = () => import('./components/Alerts/AlertsModal');
const loadCommandPalette = () => import('./components/CommandPalette/CommandPalette');
const loadVirtualAccountModal = () => import('./components/Auth/VirtualAccountModal');

const TradingAnalysis = lazy(loadTradingAnalysis);
const TradingCalculator = lazy(loadTradingCalculator);
const PortfolioView = lazy(loadPortfolioView);
const AlertsModal = lazy(loadAlertsModal);
const CommandPalette = lazy(loadCommandPalette);
const VirtualAccountModal = lazy(loadVirtualAccountModal);

const theme = createTheme({
  palette: {
    mode: 'dark',
    primary: {
      main: '#00e5ff',
      light: '#33ebff',
      dark: '#00a0b2',
      contrastText: '#06090e',
    },
    secondary: {
      main: '#ff3d00',
      light: '#ff6333',
      dark: '#b22a00',
      contrastText: '#FFFFFF',
    },
    background: {
      default: '#08090d',
      paper: '#121621',
    },
    text: {
      primary: '#f8fafc',
      secondary: '#94a3b8',
    },
    success: {
      main: '#00e676',
      light: '#33eb91',
      dark: '#00a152',
    },
    error: {
      main: '#ff3d00',
      light: '#ff6333',
      dark: '#b22a00',
    },
    divider: 'rgba(255, 255, 255, 0.06)',
  },
  typography: {
    fontFamily: '"Outfit", "Space Grotesk", "Inter", sans-serif',
    h4: {
      fontWeight: 700,
      letterSpacing: '0.5px',
      fontFamily: '"Space Grotesk", sans-serif',
    },
    h5: {
      fontWeight: 800,
      letterSpacing: '1px',
      fontFamily: '"Space Grotesk", sans-serif',
    },
    h6: {
      fontWeight: 600,
      letterSpacing: '0.25px',
      fontFamily: '"Space Grotesk", sans-serif',
    },
    subtitle1: {
      fontWeight: 500,
    },
    body1: {
      fontSize: '0.95rem',
      lineHeight: 1.5,
    },
  },
  shape: {
    borderRadius: 12,
  },
  components: {
    MuiPaper: {
      styleOverrides: {
        root: {
          backgroundImage: 'none',
          backgroundColor: 'rgba(18, 22, 33, 0.96)',
          border: '1px solid rgba(255, 255, 255, 0.06)',
          boxShadow: '0 8px 24px 0 rgba(0, 0, 0, 0.35)',
        },
      },
    },
    MuiButton: {
      styleOverrides: {
        root: {
          textTransform: 'none',
          fontWeight: 600,
          transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)',
          borderRadius: 10,
        },
        containedPrimary: {
          backgroundColor: '#00e5ff',
          color: '#06090e',
          boxShadow: '0 4px 15px rgba(0, 229, 255, 0.2)',
          '&:hover': {
            backgroundColor: '#33ebff',
            boxShadow: '0 6px 20px rgba(0, 229, 255, 0.35)',
          },
        },
        containedSecondary: {
          backgroundColor: '#ff3d00',
          color: '#FFFFFF',
          boxShadow: '0 4px 15px rgba(255, 61, 0, 0.2)',
          '&:hover': {
            backgroundColor: '#ff6333',
            boxShadow: '0 6px 20px rgba(255, 61, 0, 0.35)',
          },
        },
        outlined: {
          borderColor: 'rgba(255, 255, 255, 0.12)',
          color: '#f8fafc',
          '&:hover': {
            borderColor: '#00e5ff',
            backgroundColor: 'rgba(0, 229, 255, 0.06)',
          },
        },
      },
    },
    MuiTextField: {
      styleOverrides: {
        root: {
          '& .MuiOutlinedInput-root': {
            backgroundColor: 'rgba(8, 10, 15, 0.45)',
            transition: 'all 0.25s ease',
            borderRadius: 10,
            '& fieldset': {
              borderColor: 'rgba(255, 255, 255, 0.08)',
              transition: 'all 0.25s ease',
            },
            '&:hover fieldset': {
              borderColor: 'rgba(255, 255, 255, 0.18)',
            },
            '&.Mui-focused fieldset': {
              borderColor: '#00e5ff',
              borderWidth: '1px',
              boxShadow: '0 0 12px rgba(0, 229, 255, 0.15)',
            },
          },
        },
      },
    },
    MuiToggleButton: {
      styleOverrides: {
        root: {
          border: '1px solid rgba(255, 255, 255, 0.06)',
          color: '#94a3b8',
          textTransform: 'none',
          fontWeight: 600,
          borderRadius: 8,
          transition: 'all 0.25s ease',
          '&.Mui-selected': {
            backgroundColor: 'rgba(0, 229, 255, 0.1)',
            color: '#00e5ff',
            borderColor: 'rgba(0, 229, 255, 0.25)',
            '&:hover': {
              backgroundColor: 'rgba(0, 229, 255, 0.15)',
            },
          },
          '&:hover': {
            backgroundColor: 'rgba(255, 255, 255, 0.03)',
            color: '#f8fafc',
          },
        },
      },
    },
    MuiTableCell: {
      styleOverrides: {
        root: {
          borderColor: 'rgba(255, 255, 255, 0.05)',
          padding: '10px 12px',
        },
        head: {
          fontWeight: 600,
          backgroundColor: 'rgba(8, 10, 15, 0.5)',
          color: '#94a3b8',
          fontFamily: '"Space Grotesk", sans-serif',
          textTransform: 'uppercase',
          fontSize: '0.72rem',
          letterSpacing: '0.5px',
        },
      },
    },
    MuiChip: {
      styleOverrides: {
        root: {
          backgroundColor: 'rgba(255, 255, 255, 0.04)',
          border: '1px solid rgba(255, 255, 255, 0.06)',
          borderRadius: 8,
          fontWeight: 600,
          fontSize: '0.78rem',
        },
      },
    },
  },
});

const CAROUSEL_BASES = ['BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'ADA', 'DOGE'];

function formatCompactUsdVolume(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return 'Unavailable';
  if (num >= 1e12) return `$${(num / 1e12).toFixed(2)}T`;
  if (num >= 1e9) return `$${(num / 1e9).toFixed(2)}B`;
  if (num >= 1e6) return `$${(num / 1e6).toFixed(2)}M`;
  if (num >= 1e3) return `$${(num / 1e3).toFixed(2)}K`;
  return `$${num.toFixed(2)}`;
}

function getStatusColor(connectionState) {
  switch (connectionState) {
    case 'LIVE':
      return '#00e676';
    case 'REST_FALLBACK':
    case 'BACKUP_EXCHANGE':
      return '#00e5ff';
    case 'CONNECTING':
    case 'RECONNECTING':
      return '#ffab00';
    case 'STALE':
    case 'DISCONNECTED':
    default:
      return '#ff3d00';
  }
}

const PriceTicker = React.memo(function PriceTicker({ onSelectSymbol }) {
  const { connectionState } = useMarketStreamMeta();
  const tickers = useCarouselTickers(CAROUSEL_BASES);

  const tripleTickers = useMemo(() => [...tickers, ...tickers, ...tickers], [tickers]);
  const isInitialLoading = connectionState === 'CONNECTING' || connectionState === 'RECONNECTING';

  return (
    <Box className="ticker-wrap">
      <Box className="ticker-move">
        {tripleTickers.map((ticker, index) => (
          <Box
            key={`${ticker.symbol}-${index}`}
            className="ticker-item"
            onClick={() => onSelectSymbol && onSelectSymbol(ticker.name)}
            sx={{ cursor: 'pointer', '&:hover': { bgcolor: 'rgba(255,255,255,0.03)' } }}
          >
            <Typography
              variant="body2"
              sx={{
                fontWeight: 700,
                fontSize: { xs: '0.76rem', sm: '0.82rem' },
                color: 'text.primary',
                fontFamily: '"Space Grotesk", sans-serif',
              }}
            >
              {ticker.name}/USDT
            </Typography>
            <Typography
              variant="body2"
              sx={{
                fontWeight: 600,
                fontSize: { xs: '0.76rem', sm: '0.82rem' },
                fontFamily: '"JetBrains Mono", "Space Grotesk", monospace',
                color: 'primary.light',
              }}
            >
              {ticker.price !== null && ticker.price > 0
                ? `$${
                    ticker.price >= 1
                      ? ticker.price.toLocaleString(undefined, {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })
                      : ticker.price.toFixed(4)
                  }`
                : isInitialLoading
                ? 'Loading…'
                : 'Unavailable'}
            </Typography>
            {ticker.change !== null ? (
              <Typography
                variant="caption"
                className={ticker.change >= 0 ? 'positive-change' : 'negative-change'}
                sx={{ fontSize: '0.72rem' }}
              >
                {ticker.change >= 0 ? '+' : ''}
                {ticker.change.toFixed(2)}%
              </Typography>
            ) : null}
          </Box>
        ))}
      </Box>
    </Box>
  );
});

function App() {
  const {
    availableCoins,
    connectionState,
    activeProvider,
    measuredLatencyMs,
  } = useMarketStreamMeta();
  const throttledMacro = useThrottledMacro();
  const { user: authUser, isAuthenticated, openAuthModal } = useAuth();
  const { activeToast, dismissToast } = usePaperTrading();
  const {
    activeAlertsCount,
    openAlertsModal,
    activeAlertToast,
    dismissAlertToast,
  } = useAlerts();

  const [selectedCoin, setSelectedCoin] = useState(null);
  const [coinSel, setCoinSel] = useState('');
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [externalTimeframe, setExternalTimeframe] = useState(null);

  // Shared states between Calculator and Technical Chart
  const [calcEntryPrice, setCalcEntryPrice] = useState('');
  const [calcExitPrice, setCalcExitPrice] = useState('');
  const [calcStopLossPrice, setCalcStopLossPrice] = useState('');
  const [calcPositionType, setCalcPositionType] = useState('long');
  const [calcLeverage, setCalcLeverage] = useState(10);
  const [calcMarketType, setCalcMarketType] = useState('futures');

  const calcLiquidationPrice = useMemo(() => {
    const numEntry = parseFloat(calcEntryPrice);
    const numLev = calcMarketType === 'futures' ? parseInt(calcLeverage, 10) || 1 : 1;
    if (!Number.isFinite(numEntry) || numEntry <= 0 || calcMarketType !== 'futures' || numLev <= 1) {
      return null;
    }
    const maintAdj = 0.004 / numLev;
    const liq =
      calcPositionType === 'long'
        ? numEntry * (1 - 1 / numLev + maintAdj)
        : numEntry * (1 + 1 / numLev - maintAdj);
    return Number.isFinite(liq) && liq > 0 ? liq : null;
  }, [calcEntryPrice, calcPositionType, calcLeverage, calcMarketType]);

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [viewMode, setViewMode] = useState('market');
  const [activeNavView, setActiveNavView] = useState('market');
  const [visitedViews, setVisitedViews] = useState(() => ({ market: true }));

  const switchViewMode = useCallback((nextView) => {
    if (!nextView) return;
    setActiveNavView(nextView);
    setVisitedViews((prev) => (prev[nextView] ? prev : { ...prev, [nextView]: true }));
    startTransition(() => {
      setViewMode(nextView);
    });
    if (typeof window !== 'undefined') {
      requestAnimationFrame(() => {
        window.dispatchEvent(new Event('resize'));
      });
    }
  }, []);

  // Preload lazy tab & modal chunks during browser idle time after initial paint
  useEffect(() => {
    const preloadAll = () => {
      loadTradingAnalysis();
      loadTradingCalculator();
      loadPortfolioView();
      loadCommandPalette();
      loadAlertsModal();
      loadVirtualAccountModal();
    };
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(preloadAll, { timeout: 2000 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = setTimeout(preloadAll, 900);
    return () => clearTimeout(timer);
  }, []);

  const [favorites, setFavorites] = useState(() => {
    try {
      const saved = localStorage.getItem('fav_coins');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.every((x) => typeof x === 'string')) {
          return parsed;
        }
      }
    } catch (e) {
      console.warn('Error loading favorites from localStorage:', e);
    }
    return ['BTC', 'ETH', 'SOL', 'BNB'];
  });

  const toggleFavorite = (coinName) => {
    if (!coinName) return;
    setFavorites((prev) => {
      const next = prev.includes(coinName)
        ? prev.filter((c) => c !== coinName)
        : [...prev, coinName];
      localStorage.setItem('fav_coins', JSON.stringify(next));
      if (activeProvider && String(activeProvider).toUpperCase().startsWith('BACKEND')) {
        fetch(`${PROVIDER_CONFIG.backend.httpBase}/api/v1/sync/preferences/favorites`, {
          method: 'PUT',
          headers: buildBackendAuthHeaders({
            'Content-Type': 'application/json',
            Accept: 'application/json',
          }),
          body: JSON.stringify({ value: next }),
        }).catch(() => {});
      }
      return next;
    });
  };

  // Hydrate favorites from Backend `/api/v1/sync/preferences` when Backend comes online
  useEffect(() => {
    if (!activeProvider || !String(activeProvider).toUpperCase().startsWith('BACKEND')) {
      return undefined;
    }
    let cancelled = false;
    fetch(`${PROVIDER_CONFIG.backend.httpBase}/api/v1/sync/preferences`, {
      headers: buildBackendAuthHeaders({ Accept: 'application/json' }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (cancelled || !json) return;
        const prefs = json.preferences || json.data?.preferences || json.data || json;
        let favVal = null;
        if (Array.isArray(prefs)) {
          const hit = prefs.find((x) => x && x.key === 'favorites');
          favVal = hit ? hit.value : null;
        } else if (prefs && typeof prefs === 'object' && 'favorites' in prefs) {
          favVal = prefs.favorites;
        }
        if (typeof favVal === 'string') {
          try {
            favVal = JSON.parse(favVal);
          } catch (e) {
            favVal = null;
          }
        }
        if (Array.isArray(favVal) && favVal.length > 0 && favVal.every((x) => typeof x === 'string')) {
          setFavorites(favVal);
          localStorage.setItem('fav_coins', JSON.stringify(favVal));
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeProvider]);

  // Initialize or enrich selectedCoin once exchangeInfo symbols arrive
  useEffect(() => {
    if (!availableCoins || availableCoins.length === 0) return;
    setSelectedCoin((prev) => {
      if (!prev) {
        const defaultCoin = availableCoins.find((p) => p.baseAsset === 'BTC') || availableCoins[0];
        setCoinSel(defaultCoin.baseAsset);
        return defaultCoin;
      }
      const enriched = availableCoins.find((p) => p.symbol === prev.symbol);
      return enriched || prev;
    });
  }, [availableCoins]);

  useEffect(() => {
    let viewport = document.querySelector('meta[name="viewport"]');
    if (!viewport) {
      viewport = document.createElement('meta');
      viewport.name = 'viewport';
      document.head.appendChild(viewport);
    }
    viewport.content = 'width=device-width, initial-scale=1.0, viewport-fit=cover';
  }, []);

  // 100% Real Exchange Macro Metrics from throttled (1.5s) external ticker store
  const macroMetrics = useMemo(() => {
    const isConnecting = connectionState === 'CONNECTING' || connectionState === 'RECONNECTING';
    if (!throttledMacro.hasData) {
      const fallbackText = isConnecting ? 'Loading…' : 'Unavailable';
      return {
        hasData: false,
        volText: fallbackText,
        breadthAdvPct: null,
        breadthDecPct: null,
        breadthText: fallbackText,
        btcVolShareText: fallbackText,
      };
    }

    return {
      hasData: true,
      volText: formatCompactUsdVolume(throttledMacro.totalQuoteVol),
      breadthAdvPct: throttledMacro.advPct,
      breadthDecPct: throttledMacro.decPct,
      breadthText:
        throttledMacro.advPct !== null
          ? `${throttledMacro.advPct}% Adv / ${throttledMacro.decPct}% Dec`
          : 'Unavailable',
      btcVolShareText:
        throttledMacro.btcSharePct !== null ? `${throttledMacro.btcSharePct.toFixed(1)}%` : 'Unavailable',
    };
  }, [throttledMacro, connectionState]);

  const handleSelectCoinChange = useCallback((nextCoin) => {
    if (!nextCoin) return;
    setSelectedCoin((prev) => {
      if (prev && prev.symbol && nextCoin.symbol && prev.symbol !== nextCoin.symbol) {
        setCalcEntryPrice('');
        setCalcExitPrice('');
        setCalcStopLossPrice('');
      }
      return nextCoin;
    });
  }, []);

  const handleSelectByBase = useCallback(
    (baseAsset) => {
      const found = availableCoins.find((c) => c.baseAsset === baseAsset);
      if (found) {
        handleSelectCoinChange(found);
        setCoinSel(found.baseAsset);
      }
    },
    [availableCoins, handleSelectCoinChange]
  );

  // Quick-trade handoff from MarketData BUY/SELL buttons straight into Trade Calculator
  const handleQuickTrade = useCallback(
    (coinObj, side, livePrice) => {
      const found =
        availableCoins.find((c) => c.symbol === coinObj.symbol) || {
          symbol: coinObj.symbol,
          baseAsset: coinObj.baseAsset,
          quoteAsset: 'USDT',
        };
      setSelectedCoin(found);
      setCoinSel(found.baseAsset);
      setCalcPositionType(side === 'SELL' ? 'short' : 'long');
      setCalcExitPrice('');
      setCalcStopLossPrice('');
      if (livePrice) {
        setCalcEntryPrice(String(livePrice));
      }
      switchViewMode('calculator');
    },
    [availableCoins, switchViewMode]
  );

  const statusColor = getStatusColor(connectionState);
  const formattedUpdatedTime = throttledMacro.computedAt
    ? new Date(throttledMacro.computedAt).toLocaleTimeString()
    : 'Awaiting first tick';
  const statusTooltip = `State: ${connectionState} | Provider: ${activeProvider} | Latency: ${
    measuredLatencyMs !== null ? `${measuredLatencyMs}ms` : 'Measuring…'
  } | Last Updated: ${formattedUpdatedTime}`;

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />

      {/* App Header - Responsive Glassmorphic Toolbar */}
      <AppBar
        position="static"
        sx={{
          background: 'rgba(8, 10, 15, 0.85) !important',
          backdropFilter: 'blur(20px)',
          borderBottom: '1px solid rgba(255, 255, 255, 0.06)',
          boxShadow: 'none',
          flexShrink: 0,
        }}
      >
        <Toolbar
          variant="dense"
          sx={{
            minHeight: { xs: 48, sm: 54 },
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 1,
            px: { xs: 1.5, sm: 2.5, md: 3 },
          }}
        >
          {/* Brand + Mobile Hamburger */}
          <Box sx={{ display: 'flex', alignItems: 'center', gap: { xs: 0.75, sm: 1.25 }, minWidth: 0 }}>
            <IconButton
              color="inherit"
              aria-label="open navigation menu"
              edge="start"
              onClick={() => setMobileMenuOpen(true)}
              sx={{
                display: { xs: 'inline-flex', md: 'none' },
                color: 'var(--neon-cyan)',
                p: 0.75,
              }}
            >
              <MenuIcon sx={{ fontSize: '1.35rem' }} />
            </IconButton>

            <Typography
              component="div"
              sx={{
                fontFamily: "'Space Grotesk', sans-serif",
                fontWeight: 800,
                fontSize: { xs: '1.05rem', sm: '1.25rem', md: '1.35rem' },
                letterSpacing: { xs: '1px', sm: '1.5px' },
                display: 'flex',
                alignItems: 'center',
                gap: 1,
                whiteSpace: 'nowrap',
              }}
            >
              <Box
                component="span"
                sx={{
                  background: 'linear-gradient(135deg, #00e5ff 0%, #7c4dff 100%)',
                  WebkitBackgroundClip: 'text',
                  WebkitTextFillColor: 'transparent',
                  textTransform: 'uppercase',
                }}
              >
                Eclipvion
              </Box>
              <Box
                component="span"
                sx={{
                  display: { xs: 'none', sm: 'inline-block' },
                  color: 'text.secondary',
                  fontSize: '0.72rem',
                  fontWeight: 700,
                  letterSpacing: '1.2px',
                  px: 1,
                  py: 0.2,
                  borderRadius: '6px',
                  border: '1px solid rgba(255, 255, 255, 0.08)',
                  background: 'rgba(255, 255, 255, 0.02)',
                }}
              >
                TRADE
              </Box>
            </Typography>

            <Box
              sx={{
                display: { xs: 'none', xl: 'inline-flex' },
                bgcolor: 'rgba(0, 229, 255, 0.1)',
                color: '#00e5ff',
                fontSize: '0.7rem',
                px: 1.2,
                py: 0.15,
                borderRadius: '99px',
                border: '1px solid rgba(0, 229, 255, 0.2)',
                fontFamily: "'Space Grotesk', sans-serif",
                fontWeight: 600,
              }}
            >
              v2026.1
            </Box>
          </Box>

          {/* Desktop/Tablet Landscape Real Exchange Macro Stats (md+) */}
          <Box
            sx={{
              display: { xs: 'none', md: 'flex' },
              alignItems: 'center',
              gap: { md: 1.75, lg: 3 },
              mx: 'auto',
              whiteSpace: 'nowrap',
            }}
          >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
              <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 700, fontFamily: "'Space Grotesk', sans-serif" }}>
                24H USDT VOL:
              </Typography>
              <Typography variant="caption" sx={{ color: '#f8fafc', fontWeight: 700, fontFamily: "'JetBrains Mono', 'Space Grotesk', monospace" }}>
                {macroMetrics.volText}
              </Typography>
            </Box>

            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
              <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 700, fontFamily: "'Space Grotesk', sans-serif" }}>
                BREADTH:
              </Typography>
              {macroMetrics.breadthAdvPct !== null ? (
                <Typography variant="caption" sx={{ fontWeight: 700, fontFamily: "'Space Grotesk', sans-serif" }}>
                  <Box component="span" sx={{ color: 'success.main' }}>
                    {macroMetrics.breadthAdvPct}% Adv
                  </Box>
                  <Box component="span" sx={{ color: 'text.secondary', mx: 0.5 }}>
                    /
                  </Box>
                  <Box component="span" sx={{ color: 'error.main' }}>
                    {macroMetrics.breadthDecPct}% Dec
                  </Box>
                </Typography>
              ) : (
                <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 700, fontFamily: "'Space Grotesk', sans-serif" }}>
                  {macroMetrics.breadthText}
                </Typography>
              )}
            </Box>

            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
              <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 700, fontFamily: "'Space Grotesk', sans-serif" }}>
                BTC VOL SHARE:
              </Typography>
              <Typography variant="caption" sx={{ color: '#00e5ff', fontWeight: 700, fontFamily: "'JetBrains Mono', 'Space Grotesk', monospace" }}>
                {macroMetrics.btcVolShareText}
              </Typography>
            </Box>
          </Box>

          {/* Right Header Actions: Search / Ctrl+K Pill + Alerts Bell + Live Provider Status */}
          <Box sx={{ display: 'flex', alignItems: 'center', gap: { xs: 0.65, sm: 1 }, flexShrink: 0 }}>
            {/* Search / Ctrl+K Trigger Pill */}
            <Tooltip title="Quick Search & Command Palette (Ctrl+K)" arrow placement="bottom">
              <Box
                role="button"
                tabIndex={0}
                onClick={() => setCommandPaletteOpen(true)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setCommandPaletteOpen(true);
                  }
                }}
                sx={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 0.7,
                  px: { xs: 0.85, sm: 1.15 },
                  py: 0.4,
                  borderRadius: '99px',
                  bgcolor: 'rgba(255, 255, 255, 0.04)',
                  border: '1px solid rgba(0, 229, 255, 0.22)',
                  color: 'text.secondary',
                  cursor: 'pointer',
                  transition: 'all 0.18s ease',
                  '&:hover': {
                    bgcolor: 'rgba(0, 229, 255, 0.1)',
                    borderColor: '#00e5ff',
                    color: '#f8fafc',
                  },
                }}
              >
                <SearchIcon sx={{ fontSize: 15, color: '#00e5ff' }} />
                <Typography
                  variant="caption"
                  sx={{
                    display: { xs: 'none', sm: 'inline' },
                    fontFamily: "'Space Grotesk', sans-serif",
                    fontWeight: 700,
                    fontSize: '0.7rem',
                  }}
                >
                  Search
                </Typography>
                <Box
                  component="span"
                  sx={{
                    display: { xs: 'none', lg: 'inline-block' },
                    px: 0.55,
                    py: 0.05,
                    borderRadius: '4px',
                    bgcolor: 'rgba(0, 0, 0, 0.45)',
                    border: '1px solid rgba(255,255,255,0.1)',
                    fontFamily: "'JetBrains Mono', monospace",
                    fontSize: '0.6rem',
                    color: '#00e5ff',
                  }}
                >
                  Ctrl+K
                </Box>
              </Box>
            </Tooltip>

            {/* Price & RSI Alerts Bell IconButton */}
            <Tooltip title="Price, RSI & Breakout Alerts" arrow placement="bottom">
              <IconButton
                size="small"
                aria-label="open alerts manager"
                onClick={() => openAlertsModal(selectedCoin?.symbol)}
                sx={{
                  color: activeAlertsCount > 0 ? '#00e5ff' : 'text.secondary',
                  p: 0.65,
                  border: '1px solid rgba(255,255,255,0.08)',
                  bgcolor: activeAlertsCount > 0 ? 'rgba(0,229,255,0.08)' : 'rgba(255,255,255,0.02)',
                  '&:hover': {
                    color: '#00e5ff',
                    borderColor: 'rgba(0,229,255,0.35)',
                  },
                }}
              >
                <Badge
                  badgeContent={activeAlertsCount}
                  color="primary"
                  sx={{
                    '& .MuiBadge-badge': {
                      fontSize: '0.58rem',
                      height: 15,
                      minWidth: 15,
                      fontWeight: 800,
                    },
                  }}
                >
                  {activeAlertsCount > 0 ? (
                    <NotificationsActiveIcon sx={{ fontSize: 17 }} />
                  ) : (
                    <NotificationsNoneIcon sx={{ fontSize: 17 }} />
                  )}
                </Badge>
              </IconButton>
            </Tooltip>

            {/* Virtual Paper Trading Account Switcher Pill */}
            <Tooltip
              title={
                isAuthenticated
                  ? `Virtual Account @${authUser?.username} (Verified Local SQLite) — click for Profile & Statement Report`
                  : 'Sign In or Create Free Virtual Paper Trading Account (6-Digit OTP + Local DB)'
              }
              arrow
            >
              <Button
                size="small"
                variant="outlined"
                onClick={() => openAuthModal(isAuthenticated ? 'profile' : 'login')}
                startIcon={
                  isAuthenticated ? (
                    <VerifiedUserIcon sx={{ fontSize: '15px !important', color: '#00e676' }} />
                  ) : (
                    <PersonOutlineIcon sx={{ fontSize: '16px !important', color: '#00e5ff' }} />
                  )
                }
                sx={{
                  py: 0.35,
                  px: { xs: 1, sm: 1.3 },
                  minWidth: 0,
                  borderRadius: '99px',
                  fontSize: '0.73rem',
                  fontWeight: 700,
                  borderColor: isAuthenticated
                    ? 'rgba(0, 230, 118, 0.38)'
                    : 'rgba(0, 229, 255, 0.28)',
                  bgcolor: isAuthenticated
                    ? 'rgba(0, 230, 118, 0.08)'
                    : 'rgba(0, 229, 255, 0.05)',
                  color: isAuthenticated ? '#00e676' : '#f8fafc',
                }}
              >
                <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>
                  {isAuthenticated ? `@${authUser?.username}` : 'Virtual Account'}
                </Box>
                <Box component="span" sx={{ display: { xs: 'inline', sm: 'none' } }}>
                  {isAuthenticated ? `@${String(authUser?.username || '').slice(0, 8)}` : 'Account'}
                </Box>
              </Button>
            </Tooltip>

            {/* Live Provider Status Pill with Tooltip */}
            <Tooltip title={statusTooltip} arrow placement="bottom-end">
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 0.85,
                  flexShrink: 0,
                  px: { xs: 1, sm: 1.25 },
                  py: 0.4,
                  borderRadius: '99px',
                  bgcolor: 'rgba(255, 255, 255, 0.03)',
                  border: `1px solid ${statusColor}33`,
                  cursor: 'default',
                }}
              >
                <Box
                  sx={{
                    width: 7,
                    height: 7,
                    borderRadius: '50%',
                    bgcolor: statusColor,
                    boxShadow: `0 0 8px ${statusColor}`,
                    flexShrink: 0,
                  }}
                />
                <Typography
                  variant="caption"
                  sx={{
                    color: '#f8fafc',
                    fontWeight: 700,
                    fontFamily: "'Space Grotesk', sans-serif",
                    letterSpacing: '0.4px',
                    fontSize: { xs: '0.68rem', sm: '0.72rem' },
                    whiteSpace: 'nowrap',
                  }}
                >
                  <Box component="span" sx={{ color: statusColor }}>
                    {connectionState}
                  </Box>
                  <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' }, color: 'text.secondary' }}>
                    {' • '}
                    {activeProvider}
                  </Box>
                  {measuredLatencyMs !== null && (
                    <Box
                      component="span"
                      sx={{
                        color: 'text.secondary',
                        fontFamily: "'JetBrains Mono', monospace",
                        ml: 0.6,
                        fontSize: '0.68rem',
                      }}
                    >
                      {measuredLatencyMs}ms
                    </Box>
                  )}
                </Typography>
              </Box>
            </Tooltip>
          </Box>
        </Toolbar>

        {/* Compact Mobile/Tablet Portrait Real Exchange Macro Strip (< md) */}
        <Box
          sx={{
            display: { xs: 'flex', md: 'none' },
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 2,
            px: 1.5,
            py: 0.4,
            borderTop: '1px solid rgba(255,255,255,0.04)',
            bgcolor: 'rgba(5, 7, 12, 0.75)',
            overflowX: 'auto',
            whiteSpace: 'nowrap',
            '&::-webkit-scrollbar': { display: 'none' },
          }}
        >
          <Typography variant="caption" sx={{ fontSize: '0.68rem', fontFamily: "'Space Grotesk', sans-serif", color: 'text.secondary' }}>
            24H VOL: <strong style={{ color: '#f8fafc' }}>{macroMetrics.volText}</strong>
          </Typography>
          <Typography variant="caption" sx={{ fontSize: '0.68rem', fontFamily: "'Space Grotesk', sans-serif", color: 'text.secondary' }}>
            BREADTH:{' '}
            {macroMetrics.breadthAdvPct !== null ? (
              <strong>
                <span style={{ color: '#00e676' }}>{macroMetrics.breadthAdvPct}%↑</span>
                {' / '}
                <span style={{ color: '#ff3d00' }}>{macroMetrics.breadthDecPct}%↓</span>
              </strong>
            ) : (
              <strong style={{ color: '#94a3b8' }}>{macroMetrics.breadthText}</strong>
            )}
          </Typography>
          <Typography variant="caption" sx={{ fontSize: '0.68rem', fontFamily: "'Space Grotesk', sans-serif", color: 'text.secondary' }}>
            BTC VOL: <strong style={{ color: '#00e5ff' }}>{macroMetrics.btcVolShareText}</strong>
          </Typography>
        </Box>
      </AppBar>

      {/* Horizontal Price Ticker Carousel */}
      <PriceTicker onSelectSymbol={handleSelectByBase} />

      {/* Main application container */}
      <Box className="app-container">
        <Box className="dashboard-wrapper">
          {/* Mobile backdrop blur overlay */}
          {mobileMenuOpen && (
            <Box
              onClick={() => setMobileMenuOpen(false)}
              sx={{
                position: 'fixed',
                inset: 0,
                bgcolor: 'rgba(5, 7, 10, 0.65)',
                backdropFilter: 'blur(6px)',
                zIndex: 9999,
              }}
            />
          )}

          {/* Left Sidebar Navigation */}
          <Sidebar
            viewMode={activeNavView}
            onViewModeChange={switchViewMode}
            availableCoins={availableCoins}
            onCoinSelect={handleSelectCoinChange}
            onCoinSelChange={setCoinSel}
            currentSymbol={coinSel}
            favorites={favorites}
            mobileMenuOpen={mobileMenuOpen}
            onMobileMenuClose={() => setMobileMenuOpen(false)}
          />

          {/* Main Content Area (Visited Views Keep-Alive for Instant <16ms Tab Switching) */}
          <Box className="main-content-area">
            <Box className={`trading-layout ${viewMode}-view`}>
              <Box
                className="market-data-section"
                style={{ display: viewMode === 'market' ? undefined : 'none' }}
              >
                <MarketData
                  availableCoins={availableCoins}
                  onCoinSelect={handleSelectCoinChange}
                  onCoinSelChange={setCoinSel}
                  selectedCoin={selectedCoin}
                  favorites={favorites}
                  onToggleFavorite={toggleFavorite}
                  onQuickTrade={handleQuickTrade}
                  onOpenAlerts={openAlertsModal}
                  externalTimeframe={externalTimeframe}
                />
              </Box>

              <Suspense
                fallback={
                  <Box
                    sx={{
                      flex: 1,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 1.5,
                    }}
                  >
                    <CircularProgress size={24} sx={{ color: '#00e5ff' }} />
                    <Typography variant="body2" sx={{ color: 'text.secondary', fontWeight: 600 }}>
                      Opening workspace…
                    </Typography>
                  </Box>
                }
              >
                {visitedViews.analysis && (
                  <Box
                    className="analysis-section"
                    style={{ display: viewMode === 'analysis' ? undefined : 'none' }}
                  >
                    <TradingAnalysis
                      selectedCoin={selectedCoin}
                      coinSel={coinSel}
                      availableCoins={availableCoins}
                      onCoinSelect={handleSelectCoinChange}
                      onCoinSelChange={setCoinSel}
                      calcEntryPrice={calcEntryPrice}
                      setCalcEntryPrice={setCalcEntryPrice}
                      calcExitPrice={calcExitPrice}
                      setCalcExitPrice={setCalcExitPrice}
                      calcStopLossPrice={calcStopLossPrice}
                      setCalcStopLossPrice={setCalcStopLossPrice}
                      calcPositionType={calcPositionType}
                      setCalcPositionType={setCalcPositionType}
                      calcLiquidationPrice={calcLiquidationPrice}
                      calcLeverage={calcLeverage}
                      onOpenCalculator={() => switchViewMode('calculator')}
                      externalTimeframe={externalTimeframe}
                    />
                  </Box>
                )}

                {visitedViews.calculator && (
                  <Box
                    className="calculator-section"
                    style={{ display: viewMode === 'calculator' ? undefined : 'none' }}
                  >
                    <TradingCalculator
                      selectedCoin={selectedCoin}
                      coinSel={coinSel}
                      availableCoins={availableCoins}
                      onCoinSelect={handleSelectCoinChange}
                      onCoinSelChange={setCoinSel}
                      calcEntryPrice={calcEntryPrice}
                      setCalcEntryPrice={setCalcEntryPrice}
                      calcExitPrice={calcExitPrice}
                      setCalcExitPrice={setCalcExitPrice}
                      calcStopLossPrice={calcStopLossPrice}
                      setCalcStopLossPrice={setCalcStopLossPrice}
                      calcPositionType={calcPositionType}
                      setCalcPositionType={setCalcPositionType}
                      calcLeverage={calcLeverage}
                      setCalcLeverage={setCalcLeverage}
                      calcMarketType={calcMarketType}
                      setCalcMarketType={setCalcMarketType}
                      onOpenPortfolio={() => switchViewMode('portfolio')}
                    />
                  </Box>
                )}

                {visitedViews.portfolio && (
                  <Box
                    className="portfolio-section"
                    style={{ display: viewMode === 'portfolio' ? undefined : 'none' }}
                  >
                    <PortfolioView
                      selectedCoin={selectedCoin}
                      coinSel={coinSel}
                      availableCoins={availableCoins}
                      onCoinSelect={handleSelectCoinChange}
                      onCoinSelChange={setCoinSel}
                      onOpenChart={() => switchViewMode('analysis')}
                    />
                  </Box>
                )}
              </Suspense>
            </Box>
          </Box>
        </Box>

        {/* Slim Legal & Live Public Data Attribution Footer */}
        <Box
          component="footer"
          sx={{
            px: { xs: 1.5, sm: 2.5 },
            py: 0.45,
            borderTop: '1px solid rgba(255, 255, 255, 0.05)',
            bgcolor: 'rgba(6, 8, 13, 0.92)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            textAlign: 'center',
            flexShrink: 0,
          }}
        >
          <Typography
            variant="caption"
            sx={{
              fontSize: { xs: '0.62rem', sm: '0.68rem' },
              color: 'rgba(148, 163, 184, 0.85)',
              fontFamily: "'Space Grotesk', sans-serif",
              letterSpacing: '0.2px',
              lineHeight: 1.35,
            }}
          >
            Paper trading simulator for educational purposes only — not financial advice. Live market data via public exchange endpoints (
            <Box component="span" sx={{ color: '#00e5ff', fontWeight: 700 }}>
              {activeProvider}
            </Box>
            ).
          </Typography>
        </Box>

        {/* Mobile Bottom Navigation Bar (< md) for instant 1-tap switching */}
        <Box
          sx={{
            display: { xs: 'grid', md: 'none' },
            gridTemplateColumns: 'repeat(4, 1fr)',
            borderTop: '1px solid rgba(255, 255, 255, 0.08)',
            bgcolor: 'rgba(8, 10, 16, 0.96)',
            backdropFilter: 'blur(20px)',
            flexShrink: 0,
            pb: 'env(safe-area-inset-bottom, 0px)',
            zIndex: 100,
          }}
        >
          {[
            { id: 'market', label: 'Dashboard' },
            { id: 'analysis', label: 'Analytics' },
            { id: 'calculator', label: 'Trade Calc' },
            { id: 'portfolio', label: 'Portfolio' },
          ].map((tab) => {
            const active = activeNavView === tab.id;
            return (
              <Box
                key={tab.id}
                onClick={() => switchViewMode(tab.id)}
                sx={{
                  py: 1.1,
                  px: 0.25,
                  textAlign: 'center',
                  cursor: 'pointer',
                  position: 'relative',
                  color: active ? '#00e5ff' : 'text.secondary',
                  bgcolor: active ? 'rgba(0, 229, 255, 0.06)' : 'transparent',
                  fontFamily: "'Space Grotesk', sans-serif",
                  fontWeight: active ? 800 : 600,
                  fontSize: { xs: '0.7rem', sm: '0.78rem' },
                  letterSpacing: '0.3px',
                  whiteSpace: 'nowrap',
                  transition: 'all 0.2s ease',
                }}
              >
                {active && (
                  <Box
                    sx={{
                      position: 'absolute',
                      top: 0,
                      left: '20%',
                      right: '20%',
                      height: '2px',
                      bgcolor: '#00e5ff',
                      boxShadow: '0 0 8px #00e5ff',
                    }}
                  />
                )}
                {tab.label}
              </Box>
            );
          })}
        </Box>

        {/* Global Paper Simulator Event Toast Notifications */}
        <Snackbar
          open={Boolean(activeToast)}
          autoHideDuration={4500}
          onClose={dismissToast}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        >
          {activeToast ? (
            <Alert
              severity={activeToast.severity || 'info'}
              variant="filled"
              onClose={dismissToast}
              action={
                viewMode !== 'portfolio' ? (
                  <Button
                    color="inherit"
                    size="small"
                    onClick={() => {
                      switchViewMode('portfolio');
                      dismissToast();
                    }}
                  >
                    Portfolio
                  </Button>
                ) : null
              }
              sx={{
                fontWeight: 700,
                fontFamily: "'Space Grotesk', sans-serif",
                boxShadow: '0 8px 28px rgba(0, 0, 0, 0.55)',
              }}
            >
              [SIMULATOR] {activeToast.message}
            </Alert>
          ) : undefined}
        </Snackbar>
        {/* Global Price / RSI / Breakout Triggered Alert Toast */}
        <Snackbar
          open={Boolean(activeAlertToast)}
          autoHideDuration={5500}
          onClose={dismissAlertToast}
          anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
        >
          {activeAlertToast ? (
            <Alert
              severity={activeAlertToast.severity || 'info'}
              variant="filled"
              onClose={dismissAlertToast}
              action={
                <Button
                  color="inherit"
                  size="small"
                  onClick={() => {
                    openAlertsModal(activeAlertToast.symbol);
                    dismissAlertToast();
                  }}
                >
                  Alerts
                </Button>
              }
              sx={{
                fontWeight: 700,
                fontFamily: "'Space Grotesk', sans-serif",
                boxShadow: '0 8px 28px rgba(0, 0, 0, 0.65)',
              }}
            >
              [ALERT] {activeAlertToast.message}
            </Alert>
          ) : undefined}
        </Snackbar>

        {/* Global Ctrl+K Command Palette & Alerts Modal (Lazy-loaded) */}
        <Suspense fallback={null}>
          <CommandPalette
            open={commandPaletteOpen}
            onOpen={() => setCommandPaletteOpen(true)}
            onClose={() => setCommandPaletteOpen(false)}
            selectedCoin={selectedCoin}
            favorites={favorites}
            onToggleFavorite={toggleFavorite}
            onSelectCoin={(coin) => {
              handleSelectCoinChange(coin);
              setCoinSel(coin.baseAsset);
            }}
            onViewModeChange={switchViewMode}
            onOpenAlerts={openAlertsModal}
            onSetCalcPositionType={setCalcPositionType}
            onSetCalcMarketType={setCalcMarketType}
            onSetCalcLeverage={setCalcLeverage}
            onSelectTimeframe={setExternalTimeframe}
          />

          <AlertsModal
            selectedCoin={selectedCoin}
            onSelectCoin={(coin) => {
              handleSelectCoinChange(coin);
              setCoinSel(coin.baseAsset);
            }}
          />

          <VirtualAccountModal />
        </Suspense>
      </Box>
    </ThemeProvider>
  );
}

export default App;
