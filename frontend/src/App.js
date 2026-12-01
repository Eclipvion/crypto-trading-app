/**
 * Main Application Component
 * Sets up theme, responsive top bar, 100% real exchange macro metrics, live stream ticker,
 * provider status badge, sidebar navigation, and shared state across views.
 */
import React, { useState, useEffect, useMemo } from 'react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import CssBaseline from '@mui/material/CssBaseline';
import { Box, Typography, AppBar, Toolbar, IconButton, Tooltip, Snackbar, Alert, Button } from '@mui/material';
import MenuIcon from '@mui/icons-material/Menu';
import MarketData from './components/MarketData/MarketData';
import TradingCalculator from './components/TradingCalculator/TradingCalculator';
import TradingAnalysis from './components/TradingAnalysis/TradingAnalysis';
import PortfolioView from './components/Portfolio/PortfolioView';
import Sidebar from './components/Sidebar/Sidebar';
import { useMarketStream } from './context/MarketStreamContext';
import { usePaperTrading } from './context/PaperTradingContext';
import './App.css';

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
          backgroundColor: 'rgba(18, 22, 33, 0.92)',
          backdropFilter: 'blur(16px)',
          border: '1px solid rgba(255, 255, 255, 0.06)',
          boxShadow: '0 8px 32px 0 rgba(0, 0, 0, 0.35)',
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

function PriceTicker({ onSelectSymbol }) {
  const { tickersMap, connectionState } = useMarketStream();

  const tickers = useMemo(
    () =>
      CAROUSEL_BASES.map((base) => {
        const symbol = `${base}USDT`;
        const live = tickersMap[symbol];
        return {
          symbol,
          name: base,
          price: live ? live.price : null,
          change: live ? live.priceChangePercent : null,
        };
      }),
    [tickersMap]
  );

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
}

function App() {
  const {
    availableCoins,
    tickersMap,
    tickersList,
    connectionState,
    activeProvider,
    measuredLatencyMs,
    lastUpdatedAt,
  } = useMarketStream();
  const { activeToast, dismissToast } = usePaperTrading();

  const [selectedCoin, setSelectedCoin] = useState(null);
  const [coinSel, setCoinSel] = useState('');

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
      return next;
    });
  };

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

  // 100% Real Exchange Macro Metrics computed from live USDT tickers
  const macroMetrics = useMemo(() => {
    const isConnecting = connectionState === 'CONNECTING' || connectionState === 'RECONNECTING';
    if (!tickersList || tickersList.length === 0) {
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

    let totalQuoteVol = 0;
    let advancers = 0;
    let decliners = 0;

    for (let i = 0; i < tickersList.length; i++) {
      const t = tickersList[i];
      if (Number.isFinite(t.quoteVolume) && t.quoteVolume > 0) {
        totalQuoteVol += t.quoteVolume;
      }
      if (t.priceChangePercent > 0) advancers++;
      else if (t.priceChangePercent < 0) decliners++;
    }

    const totalDirectional = advancers + decliners;
    const advPct = totalDirectional > 0 ? Math.round((advancers / totalDirectional) * 100) : null;
    const decPct = advPct !== null ? 100 - advPct : null;

    const btcQuoteVol = tickersMap.BTCUSDT?.quoteVolume;
    const btcShare =
      Number.isFinite(btcQuoteVol) && totalQuoteVol > 0
        ? `${((btcQuoteVol / totalQuoteVol) * 100).toFixed(1)}%`
        : 'Unavailable';

    return {
      hasData: true,
      volText: formatCompactUsdVolume(totalQuoteVol),
      breadthAdvPct: advPct,
      breadthDecPct: decPct,
      breadthText: advPct !== null ? `${advPct}% Adv / ${decPct}% Dec` : 'Unavailable',
      btcVolShareText: btcShare,
    };
  }, [tickersList, tickersMap, connectionState]);

  const handleSelectCoinChange = (nextCoin) => {
    if (!nextCoin) return;
    setSelectedCoin((prev) => {
      if (prev && prev.symbol && nextCoin.symbol && prev.symbol !== nextCoin.symbol) {
        setCalcEntryPrice('');
        setCalcExitPrice('');
        setCalcStopLossPrice('');
      }
      return nextCoin;
    });
  };

  const handleSelectByBase = (baseAsset) => {
    const found = availableCoins.find((c) => c.baseAsset === baseAsset);
    if (found) {
      handleSelectCoinChange(found);
      setCoinSel(found.baseAsset);
    }
  };

  // Quick-trade handoff from MarketData BUY/SELL buttons straight into Trade Calculator
  const handleQuickTrade = (coinObj, side, livePrice) => {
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
    setViewMode('calculator');
  };

  const statusColor = getStatusColor(connectionState);
  const formattedUpdatedTime = lastUpdatedAt
    ? new Date(lastUpdatedAt).toLocaleTimeString()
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
            viewMode={viewMode}
            onViewModeChange={setViewMode}
            availableCoins={availableCoins}
            onCoinSelect={handleSelectCoinChange}
            onCoinSelChange={setCoinSel}
            currentSymbol={coinSel}
            favorites={favorites}
            mobileMenuOpen={mobileMenuOpen}
            onMobileMenuClose={() => setMobileMenuOpen(false)}
          />

          {/* Main Content Area */}
          <Box className="main-content-area">
            <Box className={`trading-layout ${viewMode}-view`}>
              {viewMode === 'market' && (
                <Box className="market-data-section">
                  <MarketData
                    availableCoins={availableCoins}
                    onCoinSelect={handleSelectCoinChange}
                    onCoinSelChange={setCoinSel}
                    selectedCoin={selectedCoin}
                    favorites={favorites}
                    onToggleFavorite={toggleFavorite}
                    onQuickTrade={handleQuickTrade}
                  />
                </Box>
              )}

              {viewMode === 'analysis' && (
                <Box className="analysis-section">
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
                    onOpenCalculator={() => setViewMode('calculator')}
                  />
                </Box>
              )}

              {viewMode === 'calculator' && (
                <Box className="calculator-section">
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
                    onOpenPortfolio={() => setViewMode('portfolio')}
                  />
                </Box>
              )}

              {viewMode === 'portfolio' && (
                <Box className="portfolio-section">
                  <PortfolioView
                    selectedCoin={selectedCoin}
                    coinSel={coinSel}
                    availableCoins={availableCoins}
                    onCoinSelect={handleSelectCoinChange}
                    onCoinSelChange={setCoinSel}
                  />
                </Box>
              )}
            </Box>
          </Box>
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
            const active = viewMode === tab.id;
            return (
              <Box
                key={tab.id}
                onClick={() => setViewMode(tab.id)}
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
                      setViewMode('portfolio');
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
      </Box>
    </ThemeProvider>
  );
}

export default App;
