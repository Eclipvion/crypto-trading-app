/**
 * Main Application Component
 * Sets up theme, responsive top bar, macro metrics, live ticker, sidebar navigation,
 * and shared state across MarketData, TradingAnalysis, and TradingCalculator.
 */
import React, { useState, useEffect } from 'react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import CssBaseline from '@mui/material/CssBaseline';
import { Box, Typography, AppBar, Toolbar, IconButton } from '@mui/material';
import MenuIcon from '@mui/icons-material/Menu';
import MarketData from './components/MarketData/MarketData';
import TradingCalculator from './components/TradingCalculator/TradingCalculator';
import TradingAnalysis from './components/TradingAnalysis/TradingAnalysis';
import Sidebar from './components/Sidebar/Sidebar';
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

function PriceTicker({ onSelectSymbol }) {
  const [tickers, setTickers] = useState([
    { symbol: 'BTCUSDT', name: 'BTC', price: 0, change: 0 },
    { symbol: 'ETHUSDT', name: 'ETH', price: 0, change: 0 },
    { symbol: 'SOLUSDT', name: 'SOL', price: 0, change: 0 },
    { symbol: 'BNBUSDT', name: 'BNB', price: 0, change: 0 },
    { symbol: 'XRPUSDT', name: 'XRP', price: 0, change: 0 },
    { symbol: 'ADAUSDT', name: 'ADA', price: 0, change: 0 },
    { symbol: 'DOGEUSDT', name: 'DOGE', price: 0, change: 0 },
  ]);

  useEffect(() => {
    const fetchTickers = async () => {
      try {
        const response = await fetch('https://api.binance.com/api/v3/ticker/24hr');
        const data = await response.json();

        setTickers((prev) =>
          prev.map((ticker) => {
            const coinData = data.find((c) => c.symbol === ticker.symbol);
            if (coinData) {
              return {
                ...ticker,
                price: parseFloat(coinData.lastPrice),
                change: parseFloat(coinData.priceChangePercent),
              };
            }
            return ticker;
          })
        );
      } catch (err) {
        console.error('Error fetching ticker prices:', err);
      }
    };

    fetchTickers();
    const interval = setInterval(fetchTickers, 10000);
    return () => clearInterval(interval);
  }, []);

  const tripleTickers = [...tickers, ...tickers, ...tickers];

  return (
    <Box className="ticker-wrap">
      <Box className="ticker-move">
        {tripleTickers.map((ticker, index) => (
          <Box
            key={index}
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
              $
              {ticker.price > 0
                ? ticker.price > 1
                  ? ticker.price.toLocaleString(undefined, {
                      minimumFractionDigits: 2,
                      maximumFractionDigits: 2,
                    })
                  : ticker.price.toFixed(4)
                : '...'}
            </Typography>
            <Typography
              variant="caption"
              className={ticker.change >= 0 ? 'positive-change' : 'negative-change'}
              sx={{ fontSize: '0.72rem' }}
            >
              {ticker.change >= 0 ? '+' : ''}
              {ticker.change.toFixed(2)}%
            </Typography>
          </Box>
        ))}
      </Box>
    </Box>
  );
}

function App() {
  const [selectedCoin, setSelectedCoin] = useState(null);
  const [coinSel, setCoinSel] = useState('');

  // Shared states between Calculator and Technical Chart
  const [calcEntryPrice, setCalcEntryPrice] = useState('');
  const [calcExitPrice, setCalcExitPrice] = useState('');
  const [calcPositionType, setCalcPositionType] = useState('long');

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [viewMode, setViewMode] = useState('market');
  const [availableCoins, setAvailableCoins] = useState([]);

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

  const [globalStats, setGlobalStats] = useState({ mcap: '$2.54T', change: 1.8, loading: true });
  const [fearGreed, setFearGreed] = useState({ value: 68, classification: 'Greed', loading: true });
  const [gasFees, setGasFees] = useState({ value: 18, loading: true });

  useEffect(() => {
    const fetchNavbarData = async () => {
      try {
        const res = await fetch('https://api.coinlore.net/api/global/');
        if (res.ok) {
          const data = await res.json();
          if (data && data[0]) {
            const mcapTrillion = (data[0].total_mcap / 1e12).toFixed(2);
            const change = parseFloat(data[0].mcap_change);
            setGlobalStats({ mcap: `$${mcapTrillion}T`, change, loading: false });
          }
        }
      } catch (e) {
        console.warn('Error fetching global mcap from Coinlore:', e);
      }

      try {
        const res = await fetch('https://api.alternative.me/fng/');
        if (res.ok) {
          const data = await res.json();
          if (data && data.data && data.data[0]) {
            const value = parseInt(data.data[0].value, 10);
            const classification = data.data[0].value_classification;
            setFearGreed({ value, classification, loading: false });
          }
        }
      } catch (e) {
        console.warn('Error fetching fear & greed:', e);
      }

      try {
        const res = await fetch('https://cloudflare-eth.com', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'eth_gasPrice',
            params: [],
          }),
        });
        if (res.ok) {
          const json = await res.json();
          if (json && json.result) {
            const gasPriceWei = parseInt(json.result, 16);
            const gasPriceGwei = Math.round(gasPriceWei / 1e9);
            setGasFees({ value: gasPriceGwei, loading: false });
          }
        }
      } catch (e) {
        console.warn('Error fetching ETH gas price:', e);
      }
    };

    fetchNavbarData();
    const interval = setInterval(fetchNavbarData, 30000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    const fetchAvailableCoins = async () => {
      try {
        const res = await fetch('https://api.binance.com/api/v3/exchangeInfo');
        const data = await res.json();
        const pairs = data.symbols
          .filter((s) => s.status === 'TRADING' && s.quoteAsset === 'USDT')
          .map((s) => ({ symbol: s.symbol, baseAsset: s.baseAsset, quoteAsset: s.quoteAsset }))
          .sort((a, b) => a.baseAsset.localeCompare(b.baseAsset));
        setAvailableCoins(pairs);
        if (pairs.length) {
          const defaultCoin = pairs.find((p) => p.baseAsset === 'BTC') || pairs[0];
          setSelectedCoin(defaultCoin);
          setCoinSel(defaultCoin.baseAsset);
        }
      } catch (e) {
        console.error('Error fetching exchange info:', e);
      }
    };
    fetchAvailableCoins();
  }, []);

  useEffect(() => {
    let viewport = document.querySelector('meta[name="viewport"]');
    if (!viewport) {
      viewport = document.createElement('meta');
      viewport.name = 'viewport';
      document.head.appendChild(viewport);
    }
    viewport.content = 'width=device-width, initial-scale=1.0, viewport-fit=cover';
  }, []);

  const handleSelectByBase = (baseAsset) => {
    const found = availableCoins.find((c) => c.baseAsset === baseAsset);
    if (found) {
      setSelectedCoin(found);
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
    if (livePrice) {
      setCalcEntryPrice(String(livePrice));
    }
    setViewMode('calculator');
  };

  const fgColor =
    fearGreed.value >= 75 ? 'success.main' : fearGreed.value >= 55 ? '#ffab00' : '#ff3d00';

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

          {/* Desktop/Tablet Landscape Macro Stats (md+) */}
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
                MCAP:
              </Typography>
              <Typography variant="caption" sx={{ color: '#f8fafc', fontWeight: 700, fontFamily: "'Space Grotesk', sans-serif" }}>
                {globalStats.mcap}
              </Typography>
              <Typography
                variant="caption"
                sx={{
                  color: globalStats.change >= 0 ? 'success.main' : 'error.main',
                  fontWeight: 700,
                  fontSize: '0.7rem',
                  fontFamily: "'Space Grotesk', sans-serif",
                }}
              >
                {globalStats.change >= 0 ? '+' : ''}
                {globalStats.change.toFixed(1)}%
              </Typography>
            </Box>

            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
              <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 700, fontFamily: "'Space Grotesk', sans-serif" }}>
                FEAR & GREED:
              </Typography>
              <Typography variant="caption" sx={{ color: fgColor, fontWeight: 700, fontFamily: "'Space Grotesk', sans-serif" }}>
                {fearGreed.value} ({fearGreed.classification})
              </Typography>
            </Box>

            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
              <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 700, fontFamily: "'Space Grotesk', sans-serif" }}>
                GAS:
              </Typography>
              <Typography variant="caption" sx={{ color: '#00e5ff', fontWeight: 700, fontFamily: "'Space Grotesk', sans-serif" }}>
                {gasFees.value} Gwei
              </Typography>
            </Box>
          </Box>

          {/* Feed Status Pill + Quick Mobile Nav Pills */}
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexShrink: 0 }}>
            <Box
              sx={{
                width: 7,
                height: 7,
                borderRadius: '50%',
                bgcolor: '#00e676',
                boxShadow: '0 0 8px #00e676',
              }}
            />
            <Typography
              variant="caption"
              sx={{
                color: 'text.secondary',
                fontWeight: 600,
                fontFamily: "'Space Grotesk', sans-serif",
                letterSpacing: '0.4px',
                fontSize: { xs: '0.7rem', sm: '0.75rem' },
                whiteSpace: 'nowrap',
              }}
            >
              <Box component="span" sx={{ display: { xs: 'none', sm: 'inline' } }}>
                EcliFeed{' '}
              </Box>
              Live
            </Typography>
          </Box>
        </Toolbar>

        {/* Compact Mobile/Tablet Portrait Macro Strip (< md) */}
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
            MCAP: <strong style={{ color: '#f8fafc' }}>{globalStats.mcap}</strong>{' '}
            <span style={{ color: globalStats.change >= 0 ? '#00e676' : '#ff3d00', fontWeight: 700 }}>
              {globalStats.change >= 0 ? '+' : ''}
              {globalStats.change.toFixed(1)}%
            </span>
          </Typography>
          <Typography variant="caption" sx={{ fontSize: '0.68rem', fontFamily: "'Space Grotesk', sans-serif", color: 'text.secondary' }}>
            F&amp;G:{' '}
            <strong style={{ color: fearGreed.value >= 75 ? '#00e676' : fearGreed.value >= 55 ? '#ffab00' : '#ff3d00' }}>
              {fearGreed.value} ({fearGreed.classification})
            </strong>
          </Typography>
          <Typography variant="caption" sx={{ fontSize: '0.68rem', fontFamily: "'Space Grotesk', sans-serif", color: 'text.secondary' }}>
            GAS: <strong style={{ color: '#00e5ff' }}>{gasFees.value} Gwei</strong>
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
            onCoinSelect={setSelectedCoin}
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
                    onCoinSelect={setSelectedCoin}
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
                    onCoinSelect={setSelectedCoin}
                    onCoinSelChange={setCoinSel}
                    calcEntryPrice={calcEntryPrice}
                    calcExitPrice={calcExitPrice}
                    calcPositionType={calcPositionType}
                  />
                </Box>
              )}

              {viewMode === 'calculator' && (
                <Box className="calculator-section">
                  <TradingCalculator
                    selectedCoin={selectedCoin}
                    coinSel={coinSel}
                    availableCoins={availableCoins}
                    onCoinSelect={setSelectedCoin}
                    onCoinSelChange={setCoinSel}
                    calcEntryPrice={calcEntryPrice}
                    setCalcEntryPrice={setCalcEntryPrice}
                    calcExitPrice={calcExitPrice}
                    setCalcExitPrice={setCalcExitPrice}
                    calcPositionType={calcPositionType}
                    setCalcPositionType={setCalcPositionType}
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
            gridTemplateColumns: 'repeat(3, 1fr)',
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
          ].map((tab) => {
            const active = viewMode === tab.id;
            return (
              <Box
                key={tab.id}
                onClick={() => setViewMode(tab.id)}
                sx={{
                  py: 1.1,
                  textAlign: 'center',
                  cursor: 'pointer',
                  position: 'relative',
                  color: active ? '#00e5ff' : 'text.secondary',
                  bgcolor: active ? 'rgba(0, 229, 255, 0.06)' : 'transparent',
                  fontFamily: "'Space Grotesk', sans-serif",
                  fontWeight: active ? 800 : 600,
                  fontSize: '0.78rem',
                  letterSpacing: '0.4px',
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
      </Box>
    </ThemeProvider>
  );
}

export default App;
