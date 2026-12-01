import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Box,
  Typography,
  Tabs,
  Tab,
  TextField,
  CircularProgress,
  FormControl,
  Select,
  MenuItem,
  Collapse,
} from '@mui/material';

import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import TrendingDownIcon from '@mui/icons-material/TrendingDown';
import ShowChartIcon from '@mui/icons-material/ShowChart';
import BarChartIcon from '@mui/icons-material/BarChart';
import AssessmentIcon from '@mui/icons-material/Assessment';
import TimelineIcon from '@mui/icons-material/Timeline';
import LayersIcon from '@mui/icons-material/Layers';
import BoltIcon from '@mui/icons-material/Bolt';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import KeyboardArrowUpIcon from '@mui/icons-material/KeyboardArrowUp';

import TechnicalTab from './TechnicalTab';
import MarketIntelTab from './MarketIntelTab';
import PatternsTab from './PatternsTab';
import IndicatorsTab from './IndicatorsTab';
import PredictionsTab from './PredictionsTab';

import { useMarketStream } from '../../context/MarketStreamContext';
import { ALL_TIMEFRAMES } from '../../services/providers/providerConfig';
import { computeCachedAnalysis } from '../../services/taWorkerClient';
import { NEON_GREEN, NEON_RED, NEON_CYAN, AMBER, fmtPrice } from './constants';

const TradingAnalysis = ({
  selectedCoin,
  coinSel,
  availableCoins: propCoins,
  onCoinSelect,
  onCoinSelChange,
  calcEntryPrice,
  setCalcEntryPrice,
  calcExitPrice,
  setCalcExitPrice,
  calcStopLossPrice,
  setCalcStopLossPrice,
  calcPositionType,
  setCalcPositionType,
  calcLiquidationPrice,
  calcLeverage,
  onOpenCalculator,
  externalTimeframe,
}) => {
  const {
    availableCoins: streamCoins,
    tickersMap,
    connectionState,
    activeProvider,
    fetchCandles,
    subscribeKline,
  } = useMarketStream();

  const availableCoins = propCoins && propCoins.length > 0 ? propCoins : streamCoins;

  const [activeTab, setActiveTab] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [timeframe, setTimeframe] = useState('1h');
  const [chartMode, setChartMode] = useState('tradingview');
  const [watchlistQuery, setWatchlistQuery] = useState('');
  const [mobileWatchlistOpen, setMobileWatchlistOpen] = useState(false);

  const [candles, setCandles] = useState([]);
  const [analysis, setAnalysis] = useState(null);
  const candlesRef = useRef([]);
  const lastWorkerRunRef = useRef(0);

  useEffect(() => {
    if (externalTimeframe && ALL_TIMEFRAMES.includes(externalTimeframe)) {
      setTimeframe(externalTimeframe);
    }
  }, [externalTimeframe]);

  useEffect(() => {
    const onCommand = (e) => {
      const detail = e?.detail || {};
      if (detail.action === 'set-timeframe' && ALL_TIMEFRAMES.includes(detail.timeframe)) {
        setTimeframe(detail.timeframe);
      }
    };
    window.addEventListener('eclipvion:command', onCommand);
    return () => window.removeEventListener('eclipvion:command', onCommand);
  }, []);

  const handleTabChange = (_, newValue) => setActiveTab(newValue);

  const activeSymbol = selectedCoin?.symbol || (coinSel ? `${coinSel}USDT` : null);
  const liveTicker = activeSymbol ? tickersMap[activeSymbol] : null;
  const isConnecting = connectionState === 'CONNECTING' || connectionState === 'RECONNECTING';

  const loadCandlesAndAnalyze = useCallback(
    async (forceRefresh = false) => {
      if (!activeSymbol) return;
      setLoading(true);
      setError(null);
      try {
        const fetched = await fetchCandles(activeSymbol, timeframe, 500, forceRefresh);
        candlesRef.current = fetched;
        setCandles(fetched);
        const ta = await computeCachedAnalysis(activeSymbol, timeframe, fetched, true);
        setAnalysis(ta);
      } catch (err) {
        setError('Unable to fetch real OHLCV candles from active exchange providers.');
      } finally {
        setLoading(false);
      }
    },
    [activeSymbol, timeframe, fetchCandles]
  );

  useEffect(() => {
    if (!activeSymbol) return;
    let active = true;

    (async () => {
      setLoading(true);
      setError(null);
      try {
        const fetched = await fetchCandles(activeSymbol, timeframe, 500, false);
        if (!active) return;
        candlesRef.current = fetched;
        setCandles(fetched);
        const ta = await computeCachedAnalysis(activeSymbol, timeframe, fetched, true);
        if (!active) return;
        setAnalysis(ta);
      } catch (err) {
        if (active) {
          setError('Unable to fetch real OHLCV candles from active exchange providers.');
        }
      } finally {
        if (active) setLoading(false);
      }
    })();

    const unsubscribe = subscribeKline(activeSymbol, timeframe, (liveCandle) => {
      if (!active || !liveCandle) return;
      const curList = candlesRef.current.slice();
      if (curList.length === 0) return;

      const lastIdx = curList.length - 1;
      const last = curList[lastIdx];
      if (liveCandle.time === last.time) {
        curList[lastIdx] = {
          ...last,
          open: liveCandle.open ?? last.open,
          high: Math.max(last.high, liveCandle.high ?? liveCandle.close),
          low: Math.min(last.low, liveCandle.low ?? liveCandle.close),
          close: liveCandle.close,
          volume: liveCandle.volume ?? last.volume,
          quoteVolume: liveCandle.quoteVolume ?? last.quoteVolume,
          isClosed: Boolean(liveCandle.isClosed),
        };
      } else if (liveCandle.time > last.time) {
        curList[lastIdx] = { ...last, isClosed: true };
        curList.push({ ...liveCandle, isClosed: Boolean(liveCandle.isClosed) });
        if (curList.length > 500) curList.shift();
      } else {
        return;
      }

      candlesRef.current = curList;
      setCandles(curList);

      const now = Date.now();
      if (liveCandle.isClosed || now - lastWorkerRunRef.current >= 1200) {
        lastWorkerRunRef.current = now;
        computeCachedAnalysis(activeSymbol, timeframe, curList, true)
          .then((ta) => {
            if (active && ta) setAnalysis(ta);
          })
          .catch(() => {});
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [activeSymbol, timeframe, fetchCandles, subscribeKline]);

  // Build clean real coin snapshot combining 24h stream ticker + latest candle fallback if ticker still arriving
  const coinData = liveTicker
    ? {
        symbol: liveTicker.symbol,
        price: liveTicker.price,
        priceChangePercent: liveTicker.priceChangePercent,
        volume: liveTicker.volume,
        quoteVolume: liveTicker.quoteVolume,
        openPrice: liveTicker.openPrice,
        highPrice: liveTicker.highPrice,
        lowPrice: liveTicker.lowPrice,
        count: liveTicker.count,
        source: liveTicker.source || activeProvider,
      }
    : analysis
    ? {
        symbol: activeSymbol,
        price: analysis.price,
        priceChangePercent:
          analysis.open > 0 ? ((analysis.price - analysis.open) / analysis.open) * 100 : 0,
        volume: analysis.volume || 0,
        quoteVolume: (analysis.volume || 0) * (analysis.price || 0),
        openPrice: analysis.open,
        highPrice: analysis.high,
        lowPrice: analysis.low,
        count: null,
        source: activeProvider,
      }
    : null;

  const TABS = [
    { label: 'Technical', icon: <ShowChartIcon sx={{ fontSize: 15 }} /> },
    { label: 'Order Book & Futures', icon: <LayersIcon sx={{ fontSize: 15 }} /> },
    { label: 'Patterns', icon: <BarChartIcon sx={{ fontSize: 15 }} /> },
    { label: 'Indicators', icon: <AssessmentIcon sx={{ fontSize: 15 }} /> },
    { label: 'Predictions', icon: <TimelineIcon sx={{ fontSize: 15 }} /> },
  ];

  const handlePromoteMultiCell = useCallback(
    (sym, tf) => {
      if (tf) setTimeframe(tf);
      if (sym && sym !== activeSymbol && availableCoins?.length > 0) {
        const found = availableCoins.find((c) => c.symbol === sym);
        if (found) {
          if (onCoinSelect) onCoinSelect(found);
          if (onCoinSelChange) onCoinSelChange(found.baseAsset);
        }
      }
    },
    [activeSymbol, availableCoins, onCoinSelect, onCoinSelChange]
  );

  const filteredCoins = (availableCoins || []).filter(
    (c) =>
      c.baseAsset.toLowerCase().includes(watchlistQuery.toLowerCase()) ||
      c.symbol.toLowerCase().includes(watchlistQuery.toLowerCase())
  );

  const renderWatchlistItems = (closeOnSelect = false) => (
    <>
      {filteredCoins.map((coin) => {
        const ticker = tickersMap[coin.symbol];
        const isSelected = activeSymbol === coin.symbol;
        const priceVal = ticker ? ticker.price : null;
        const changePercent = ticker ? ticker.priceChangePercent : null;
        const isPos = changePercent >= 0;

        return (
          <Box
            key={coin.symbol}
            onClick={() => {
              if (onCoinSelect) {
                onCoinSelect(coin);
                if (onCoinSelChange) onCoinSelChange(coin.baseAsset);
              }
              if (closeOnSelect) setMobileWatchlistOpen(false);
            }}
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              px: 1.5,
              py: 0.9,
              borderRadius: '8px',
              cursor: 'pointer',
              border: isSelected ? `1px solid ${NEON_GREEN}` : '1px solid rgba(255,255,255,0.03)',
              bgcolor: isSelected ? 'rgba(57, 255, 20, 0.06)' : 'rgba(255,255,255,0.01)',
              transition: 'all 0.18s ease',
              '&:hover': {
                bgcolor: isSelected ? 'rgba(57, 255, 20, 0.08)' : 'rgba(255,255,255,0.04)',
              },
            }}
          >
            <Typography
              sx={{
                fontFamily: "'Space Grotesk', sans-serif",
                fontWeight: 700,
                fontSize: '0.8rem',
                color: isSelected ? NEON_GREEN : '#f8fafc',
              }}
            >
              {coin.baseAsset}
              <span style={{ fontSize: '0.65rem', color: 'rgba(255,255,255,0.3)', marginLeft: '4px' }}>
                /USDT
              </span>
            </Typography>
            <Box sx={{ textAlign: 'right' }}>
              <Typography
                sx={{
                  fontFamily: "'JetBrains Mono', 'Space Grotesk', monospace",
                  fontWeight: 700,
                  fontSize: '0.76rem',
                  color: '#f8fafc',
                }}
              >
                {priceVal !== null ? fmtPrice(priceVal) : isConnecting ? 'Loading…' : 'Unavailable'}
              </Typography>
              {changePercent !== null && (
                <Typography
                  sx={{
                    fontFamily: "'Space Grotesk', sans-serif",
                    fontWeight: 700,
                    fontSize: '0.66rem',
                    color: isPos ? NEON_GREEN : NEON_RED,
                  }}
                >
                  {isPos ? '+' : ''}
                  {changePercent.toFixed(2)}%
                </Typography>
              )}
            </Box>
          </Box>
        );
      })}
      {filteredCoins.length === 0 && (
        <Typography
          sx={{
            p: 2,
            color: 'rgba(255,255,255,0.3)',
            fontSize: '0.75rem',
            textAlign: 'center',
            fontFamily: "'Space Grotesk', sans-serif",
          }}
        >
          {isConnecting ? 'Loading…' : 'No matches found'}
        </Typography>
      )}
    </>
  );

  const pivots = analysis?.pivots || null;
  const atrPct = analysis?.atrPct ?? null;
  const overallSignal = analysis?.summary?.signal || 'Neutral';
  const signalColor = overallSignal.includes('Buy')
    ? NEON_GREEN
    : overallSignal.includes('Sell')
    ? NEON_RED
    : AMBER;

  return (
    <Box
      sx={{
        height: { xs: 'auto', md: '100%' },
        minHeight: { xs: '100%', md: 0 },
        display: 'flex',
        flexDirection: { xs: 'column', md: 'row' },
        bgcolor: '#08090d',
        overflow: { xs: 'visible', md: 'hidden' },
        width: '100%',
        minWidth: 0,
      }}
    >
      {/* ── MOBILE COLLAPSIBLE COIN SWITCHER (< md) ── */}
      <Box
        sx={{
          display: { xs: 'block', md: 'none' },
          borderBottom: '1px solid rgba(57, 255, 20, 0.12)',
          bgcolor: 'rgba(8, 10, 18, 0.96)',
        }}
      >
        <Box
          onClick={() => setMobileWatchlistOpen((prev) => !prev)}
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            px: 1.75,
            py: 1,
            cursor: 'pointer',
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <BoltIcon sx={{ fontSize: 16, color: NEON_GREEN }} />
            <Typography
              sx={{
                fontFamily: "'Space Grotesk', sans-serif",
                fontWeight: 800,
                fontSize: '0.8rem',
                color: NEON_GREEN,
                letterSpacing: '0.8px',
              }}
            >
              {coinSel || 'BTC'}/USDT
            </Typography>
            {coinData && (
              <Typography
                sx={{
                  fontFamily: "'JetBrains Mono', monospace",
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  color: '#f8fafc',
                }}
              >
                {fmtPrice(coinData.price)}
              </Typography>
            )}
          </Box>
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 0.5,
              px: 1,
              py: 0.3,
              borderRadius: '6px',
              border: '1px solid rgba(57,255,20,0.25)',
              bgcolor: 'rgba(57,255,20,0.06)',
              color: NEON_GREEN,
              fontSize: '0.7rem',
              fontFamily: "'Space Grotesk', sans-serif",
              fontWeight: 700,
            }}
          >
            <span>Switch Coin</span>
            {mobileWatchlistOpen ? (
              <KeyboardArrowUpIcon sx={{ fontSize: 16 }} />
            ) : (
              <KeyboardArrowDownIcon sx={{ fontSize: 16 }} />
            )}
          </Box>
        </Box>

        <Collapse in={mobileWatchlistOpen} timeout="auto" unmountOnExit>
          <Box sx={{ px: 1.75, pb: 1.5 }}>
            <TextField
              placeholder="Search coin…"
              variant="outlined"
              size="small"
              fullWidth
              value={watchlistQuery}
              onChange={(e) => setWatchlistQuery(e.target.value)}
              sx={{
                mb: 1,
                '& .MuiOutlinedInput-root': {
                  height: '34px',
                  bgcolor: 'rgba(0,0,0,0.35)',
                  borderRadius: '7px',
                  color: '#f8fafc',
                  fontSize: '0.8rem',
                  fontFamily: "'Space Grotesk', sans-serif",
                },
              }}
            />
            <Box
              sx={{
                maxHeight: '210px',
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: 0.6,
              }}
            >
              {renderWatchlistItems(true)}
            </Box>
          </Box>
        </Collapse>
      </Box>

      {/* ── DESKTOP LEFT WATCHLIST SIDEBAR (md+) ── */}
      <Box
        sx={{
          display: { xs: 'none', md: 'flex' },
          width: { md: '230px', lg: '265px', xl: '290px' },
          borderRight: '1px solid rgba(57, 255, 20, 0.12)',
          flexDirection: 'column',
          bgcolor: 'rgba(8, 10, 18, 0.95)',
          backdropFilter: 'blur(20px)',
          flexShrink: 0,
          height: '100%',
          minHeight: 0,
          overflow: 'hidden',
        }}
      >
        <Box sx={{ p: 1.75, borderBottom: '1px solid rgba(57, 255, 20, 0.08)' }}>
          <Typography
            sx={{
              fontFamily: "'Space Grotesk', sans-serif",
              fontWeight: 800,
              fontSize: '0.82rem',
              color: NEON_GREEN,
              letterSpacing: '1.4px',
              mb: 1.25,
              textTransform: 'uppercase',
              display: 'flex',
              alignItems: 'center',
              gap: 0.75,
            }}
          >
            <BoltIcon sx={{ fontSize: 16 }} /> WATCHLIST
          </Typography>
          <TextField
            placeholder="Search coin…"
            variant="outlined"
            size="small"
            fullWidth
            value={watchlistQuery}
            onChange={(e) => setWatchlistQuery(e.target.value)}
            sx={{
              '& .MuiOutlinedInput-root': {
                height: '32px',
                bgcolor: 'rgba(0,0,0,0.3)',
                borderRadius: '7px',
                color: '#f8fafc',
                fontSize: '0.78rem',
                fontFamily: "'Space Grotesk', sans-serif",
                '& fieldset': { border: '1px solid rgba(57,255,20,0.2)' },
                '&:hover fieldset': { border: '1px solid rgba(57,255,20,0.5)' },
                '&.Mui-focused fieldset': {
                  border: `1px solid ${NEON_GREEN}`,
                  boxShadow: '0 0 8px rgba(57,255,20,0.2)',
                },
              },
              '& .MuiInputBase-input': { padding: '4px 8px !important', color: '#f8fafc' },
            }}
          />
        </Box>
        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            p: 1.25,
            display: 'flex',
            flexDirection: 'column',
            gap: 0.65,
          }}
        >
          {renderWatchlistItems(false)}
        </Box>
      </Box>

      {/* ── RIGHT PANEL: TECHNICAL ANALYSIS TERMINAL ── */}
      <Box
        sx={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          overflow: { xs: 'visible', md: 'hidden' },
          minWidth: 0,
          width: '100%',
          height: { xs: 'auto', md: '100%' },
          minHeight: 0,
        }}
      >
        {/* ── TOP HEADER BAR ── */}
        <Box
          sx={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 1,
            px: { xs: 1.5, sm: 2 },
            py: 0.9,
            borderBottom: '1px solid rgba(57, 255, 20, 0.1)',
            bgcolor: 'rgba(8, 10, 18, 0.92)',
            backdropFilter: 'blur(20px)',
            flexShrink: 0,
            zIndex: 10,
          }}
        >
          {/* Tabs (Select dropdown on xs, scrollable Tabs on sm+) */}
          <Box sx={{ display: 'flex', alignItems: 'center', minWidth: 0, flex: { xs: '1 1 100%', lg: '1 1 auto' } }}>
            <FormControl
              size="small"
              sx={{
                display: { xs: 'flex', sm: 'none' },
                width: '100%',
                '& .MuiOutlinedInput-root': {
                  bgcolor: 'rgba(0,0,0,0.35)',
                  borderRadius: '8px',
                  color: NEON_GREEN,
                  fontSize: '0.8rem',
                  fontFamily: "'Space Grotesk', sans-serif",
                  fontWeight: 700,
                  '& fieldset': { border: '1px solid rgba(57,255,20,0.3)' },
                },
                '& .MuiSelect-select': { display: 'flex', alignItems: 'center', gap: 1, py: '6px' },
                '& .MuiSvgIcon-root': { color: NEON_GREEN },
              }}
            >
              <Select value={activeTab} onChange={(e) => setActiveTab(e.target.value)}>
                {TABS.map((t, i) => (
                  <MenuItem
                    key={i}
                    value={i}
                    sx={{
                      fontSize: '0.8rem',
                      fontFamily: "'Space Grotesk', sans-serif",
                      fontWeight: 600,
                      gap: 1.25,
                      color: '#f8fafc',
                    }}
                  >
                    {t.icon}
                    {t.label}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>

            <Box
              sx={{
                display: { xs: 'none', sm: 'flex' },
                alignItems: 'center',
                gap: 1,
                minWidth: 0,
                width: '100%',
              }}
            >
              <BoltIcon sx={{ fontSize: 18, color: NEON_GREEN, flexShrink: 0 }} />
              <Tabs
                value={activeTab}
                onChange={handleTabChange}
                variant="scrollable"
                scrollButtons="auto"
                sx={{
                  minHeight: '34px',
                  '& .MuiTab-root': {
                    minHeight: '34px',
                    px: 1.5,
                    py: 0.4,
                    fontWeight: 600,
                    fontSize: '0.78rem',
                    textTransform: 'none',
                    color: 'rgba(255,255,255,0.5)',
                    fontFamily: "'Space Grotesk', sans-serif",
                    minWidth: 'auto',
                    '&:hover': { color: NEON_GREEN, bgcolor: 'rgba(57,255,20,0.05)' },
                    '&.Mui-selected': { color: NEON_GREEN, bgcolor: 'rgba(57,255,20,0.08)' },
                  },
                  '& .MuiTabs-indicator': { bgcolor: NEON_GREEN, height: 2 },
                }}
              >
                {TABS.map((t, i) => (
                  <Tab key={i} icon={t.icon} iconPosition="start" label={t.label} />
                ))}
              </Tabs>
            </Box>
          </Box>

          {/* Controls: Coin Badge + Chart Mode + Timeframe */}
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 1,
              width: { xs: '100%', lg: 'auto' },
              justifyContent: { xs: 'space-between', sm: 'flex-end' },
            }}
          >
            {coinData && (
              <Box sx={{ display: { xs: 'none', md: 'flex' }, alignItems: 'center', gap: 0.8 }}>
                <Box
                  sx={{
                    px: 1,
                    height: '28px',
                    display: 'flex',
                    alignItems: 'center',
                    borderRadius: '6px',
                    bgcolor: 'rgba(57,255,20,0.08)',
                    border: '1px solid rgba(57,255,20,0.2)',
                    fontFamily: "'Space Grotesk', sans-serif",
                    fontSize: '0.74rem',
                    fontWeight: 700,
                    color: NEON_GREEN,
                  }}
                >
                  {coinSel}/USDT
                </Box>
                <Box
                  sx={{
                    px: 1,
                    height: '28px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 0.4,
                    borderRadius: '6px',
                    bgcolor:
                      coinData.priceChangePercent >= 0 ? 'rgba(57,255,20,0.06)' : 'rgba(255,85,85,0.06)',
                    border: `1px solid ${
                      coinData.priceChangePercent >= 0 ? 'rgba(57,255,20,0.2)' : 'rgba(255,85,85,0.2)'
                    }`,
                  }}
                >
                  {coinData.priceChangePercent >= 0 ? (
                    <TrendingUpIcon sx={{ fontSize: 12, color: NEON_GREEN }} />
                  ) : (
                    <TrendingDownIcon sx={{ fontSize: 12, color: NEON_RED }} />
                  )}
                  <Typography
                    sx={{
                      fontFamily: "'Space Grotesk', sans-serif",
                      fontSize: '0.73rem',
                      fontWeight: 700,
                      color: coinData.priceChangePercent >= 0 ? NEON_GREEN : NEON_RED,
                    }}
                  >
                    {coinData.priceChangePercent >= 0 ? '+' : ''}
                    {coinData.priceChangePercent.toFixed(2)}%
                  </Typography>
                </Box>
              </Box>
            )}

            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flex: { xs: 1, sm: 'none' } }}>
              <select
                value={chartMode}
                onChange={(e) => setChartMode(e.target.value)}
                aria-label="Chart Mode"
                style={{
                  flex: 1,
                  background: 'rgba(0,0,0,0.35)',
                  border: '1px solid rgba(57,255,20,0.3)',
                  color: NEON_GREEN,
                  padding: '3px 8px',
                  height: '28px',
                  borderRadius: '6px',
                  fontFamily: "'Space Grotesk', sans-serif",
                  fontSize: '0.74rem',
                  fontWeight: 700,
                  outline: 'none',
                  cursor: 'pointer',
                }}
              >
                <option value="tradingview" style={{ background: '#0e121a', color: '#f8fafc' }}>
                  TradingView (500 Bars)
                </option>
                <option value="simulated" style={{ background: '#0e121a', color: '#f8fafc' }}>
                  Compact SVG (OHLCV)
                </option>
              </select>

              <select
                value={timeframe}
                onChange={(e) => setTimeframe(e.target.value)}
                aria-label="Timeframe"
                style={{
                  background: 'rgba(0,0,0,0.35)',
                  border: '1px solid rgba(57,255,20,0.3)',
                  color: NEON_GREEN,
                  padding: '3px 8px',
                  height: '28px',
                  borderRadius: '6px',
                  fontFamily: "'Space Grotesk', sans-serif",
                  fontSize: '0.74rem',
                  fontWeight: 700,
                  outline: 'none',
                  cursor: 'pointer',
                  textTransform: 'none',
                }}
              >
                {ALL_TIMEFRAMES.map((tf) => (
                  <option key={tf} value={tf} style={{ background: '#0e121a', color: '#f8fafc' }}>
                    {tf}
                  </option>
                ))}
              </select>
            </Box>
          </Box>
        </Box>

        {/* ── ALL 13 TIMEFRAMES QUICK-SWITCH BAR (Case-Sensitive: 1m = 1 min, 1M = 1 month) ── */}
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 0.55,
            px: { xs: 1.5, sm: 2 },
            py: 0.55,
            borderBottom: '1px solid rgba(255,255,255,0.05)',
            bgcolor: 'rgba(6, 9, 15, 0.85)',
            overflowX: 'auto',
            flexShrink: 0,
            '&::-webkit-scrollbar': { display: 'none' },
          }}
        >
          <Typography
            sx={{
              fontSize: '0.6rem',
              color: 'rgba(255,255,255,0.38)',
              fontWeight: 700,
              fontFamily: "'Space Grotesk', sans-serif",
              mr: 0.4,
              flexShrink: 0,
            }}
          >
            TIMEFRAME:
          </Typography>
          {ALL_TIMEFRAMES.map((tf) => {
            const isSel = timeframe === tf;
            return (
              <Box
                key={tf}
                onClick={() => setTimeframe(tf)}
                title={tf === '1m' ? '1 Minute' : tf === '1M' ? '1 Month' : tf}
                sx={{
                  px: 0.9,
                  py: 0.2,
                  borderRadius: '5px',
                  cursor: 'pointer',
                  flexShrink: 0,
                  fontFamily: "'JetBrains Mono', 'Space Grotesk', monospace",
                  fontSize: '0.68rem',
                  fontWeight: isSel ? 800 : 600,
                  textTransform: 'none',
                  color: isSel ? '#06090e' : 'rgba(255,255,255,0.6)',
                  bgcolor: isSel ? NEON_GREEN : 'rgba(255,255,255,0.03)',
                  border: `1px solid ${isSel ? NEON_GREEN : 'rgba(255,255,255,0.07)'}`,
                  transition: 'all 0.15s ease',
                  '&:hover': {
                    color: isSel ? '#06090e' : '#f8fafc',
                    borderColor: isSel ? NEON_GREEN : 'rgba(57,255,20,0.35)',
                  },
                }}
              >
                {tf}
              </Box>
            );
          })}
        </Box>

        {/* ── LIVE REAL PRICE & CLOSED-CANDLE PIVOT STRIP ── */}
        {coinData && (
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              flexShrink: 0,
              borderBottom: '1px solid rgba(255,255,255,0.05)',
              bgcolor: 'rgba(8, 10, 18, 0.72)',
              backdropFilter: 'blur(12px)',
              overflowX: 'auto',
              '&::-webkit-scrollbar': { display: 'none' },
              width: '100%',
              minWidth: 0,
            }}
          >
            {[
              { label: 'Price', value: fmtPrice(coinData.price), color: '#f8fafc' },
              { label: '24h High', value: fmtPrice(coinData.highPrice), color: NEON_GREEN },
              { label: '24h Low', value: fmtPrice(coinData.lowPrice), color: NEON_RED },
              { label: '24h Open', value: fmtPrice(coinData.openPrice), color: NEON_CYAN },
              {
                label: '24h Vol',
                value: `$${(coinData.quoteVolume / 1e6).toFixed(2)}M`,
                color: '#f8fafc',
              },
              {
                label: `Pivot (${timeframe})`,
                value: pivots ? fmtPrice(pivots.pivot) : loading ? 'Loading…' : 'Insufficient data',
                color: AMBER,
              },
              {
                label: `Support S1`,
                value: pivots ? fmtPrice(pivots.s1) : loading ? 'Loading…' : 'Insufficient data',
                color: NEON_GREEN,
              },
              {
                label: `Resist R1`,
                value: pivots ? fmtPrice(pivots.r1) : loading ? 'Loading…' : 'Insufficient data',
                color: NEON_RED,
              },
              {
                label: `ATR% (${timeframe})`,
                value: atrPct !== null ? `${atrPct.toFixed(2)}%` : loading ? 'Loading…' : 'Insufficient data',
                color: atrPct !== null && atrPct > 4 ? NEON_RED : AMBER,
              },
              {
                label: `TA Signal`,
                value: analysis ? overallSignal : loading ? 'Loading…' : 'Unavailable',
                color: signalColor,
              },
            ].map((item, i) => (
              <Box
                key={i}
                sx={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  px: 2,
                  py: 0.7,
                  flexShrink: 0,
                  borderRight: '1px solid rgba(255,255,255,0.05)',
                  minWidth: '86px',
                }}
              >
                <Typography
                  sx={{
                    fontSize: '0.58rem',
                    color: 'rgba(255,255,255,0.4)',
                    fontFamily: "'Space Grotesk',sans-serif",
                    fontWeight: 600,
                    letterSpacing: '0.5px',
                  }}
                >
                  {item.label}
                </Typography>
                <Typography
                  sx={{
                    fontSize: '0.76rem',
                    color: item.color,
                    fontFamily: "'JetBrains Mono', 'Space Grotesk', monospace",
                    fontWeight: 700,
                  }}
                >
                  {item.value}
                </Typography>
              </Box>
            ))}
          </Box>
        )}

        {/* ── TAB CONTENT AREA ── */}
        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            overflowY: { xs: 'visible', md: 'auto' },
            overflowX: 'hidden',
            p: { xs: 1.25, sm: 2, lg: 2.5 },
          }}
        >
          {/* Order Book & Futures Tab renders immediately without waiting on 500 OHLCV bars */}
          {selectedCoin && activeTab === 1 && (
            <MarketIntelTab symbol={activeSymbol} coinName={coinSel || 'BTC'} />
          )}

          {activeTab !== 1 && loading && candles.length === 0 && (
            <Box
              sx={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                height: '280px',
                gap: 2,
              }}
            >
              <CircularProgress sx={{ color: NEON_GREEN }} />
              <Typography
                sx={{
                  color: 'rgba(255,255,255,0.4)',
                  fontFamily: "'Space Grotesk',sans-serif",
                  fontSize: '0.85rem',
                }}
              >
                Loading 500 OHLCV candles &amp; indicator engine…
              </Typography>
            </Box>
          )}

          {activeTab !== 1 && error && candles.length === 0 && (
            <Box
              sx={{
                p: 3,
                textAlign: 'center',
                bgcolor: 'rgba(255,85,85,0.08)',
                border: '1px solid rgba(255,85,85,0.25)',
                borderRadius: '12px',
              }}
            >
              <Typography color="error">{error}</Typography>
            </Box>
          )}

          {!selectedCoin && !loading && !error && (
            <Box
              sx={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                height: '320px',
                gap: 2.5,
              }}
            >
              <BoltIcon sx={{ fontSize: 52, color: 'rgba(57,255,20,0.3)' }} />
              <Box sx={{ textAlign: 'center' }}>
                <Typography
                  variant="h6"
                  sx={{
                    fontFamily: "'Space Grotesk',sans-serif",
                    fontWeight: 700,
                    color: '#f8fafc',
                    mb: 0.5,
                  }}
                >
                  Technical Analysis Terminal
                </Typography>
                <Typography
                  sx={{
                    color: 'rgba(255,255,255,0.4)',
                    fontFamily: "'Space Grotesk',sans-serif",
                    fontSize: '0.85rem',
                  }}
                >
                  Select a coin to begin analysis
                </Typography>
              </Box>
            </Box>
          )}

          {selectedCoin && coinData && activeTab !== 1 && (candles.length > 0 || !loading) && !error && (
            <>
              {activeTab === 0 && (
                <TechnicalTab
                  coin={coinData}
                  coinName={coinSel}
                  timeframe={timeframe}
                  chartMode={chartMode}
                  candles={candles}
                  analysis={analysis}
                  loadingCandles={loading}
                  activeProvider={activeProvider}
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
                  onPromoteMultiCell={handlePromoteMultiCell}
                  onOpenCalculator={onOpenCalculator}
                />
              )}
              {activeTab === 2 && (
                <PatternsTab
                  coin={coinData}
                  coinName={coinSel}
                  timeframe={timeframe}
                  analysis={analysis}
                  onRefreshCandles={() => loadCandlesAndAnalyze(true)}
                />
              )}
              {activeTab === 3 && (
                <IndicatorsTab
                  coin={coinData}
                  coinName={coinSel}
                  timeframe={timeframe}
                  analysis={analysis}
                />
              )}
              {activeTab === 4 && (
                <PredictionsTab
                  coin={coinData}
                  coinName={coinSel}
                  timeframe={timeframe}
                  candles={candles}
                  analysis={analysis}
                />
              )}
            </>
          )}
        </Box>
      </Box>
    </Box>
  );
};

export default TradingAnalysis;
