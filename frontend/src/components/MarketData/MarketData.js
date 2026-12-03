/**
 * MarketData Component — Responsive Neon-Glass Dashboard & Pro Screener (100% Real Stream & OHLCV TA)
 * - Left Pane: Selected coin real-time 24h exchange metrics, 500-candle OHLCV TA gauge, and 5-TF Confluence Matrix
 * - Right Pane: Toggleable Screener Table vs Squarified Volume Treemap Heatmap (`MarketHeatmap`)
 * - Sector & Technical Filter Chips (Favorites, L1..Infra, Vol>$10M, Vol>$100M, RSI<30, RSI>70, Vol Breakout 2x)
 * - Sortable Column Headers (Price, 24h %, 1h %, 24h Vol, Trades, ATR%) + BUY / SELL quick-trade handoff
 */
import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Typography,
  Box,
  Autocomplete,
  TextField,
  CircularProgress,
  IconButton,
  Tooltip,
} from '@mui/material';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import TrendingDownIcon from '@mui/icons-material/TrendingDown';
import WhatshotIcon from '@mui/icons-material/Whatshot';
import AssessmentIcon from '@mui/icons-material/Assessment';
import SearchIcon from '@mui/icons-material/Search';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import ShowChartIcon from '@mui/icons-material/ShowChart';
import SignalCellularAltIcon from '@mui/icons-material/SignalCellularAlt';
import StarIcon from '@mui/icons-material/Star';
import StarBorderIcon from '@mui/icons-material/StarBorder';
import TableRowsIcon from '@mui/icons-material/TableRows';
import GridViewIcon from '@mui/icons-material/GridView';
import BoltIcon from '@mui/icons-material/Bolt';
import NotificationsActiveOutlinedIcon from '@mui/icons-material/NotificationsActiveOutlined';
import { useMarketStream } from '../../context/MarketStreamContext';
import { ALL_TIMEFRAMES } from '../../services/providers/providerConfig';
import { subscribeOrderBook, fetchFuturesIntel } from '../../services/marketIntelClient';
import {
  SCREENER_SECTORS,
  getCoinCategory,
  subscribeScreenerUpdates,
  syncScreenerSnapshot,
  buildEnrichedScreenerPayload,
} from '../../services/screenerClient';
import MarketHeatmap from './MarketHeatmap';
import ConfluenceMatrix from './ConfluenceMatrix';
import './MarketData.css';

/* ─────────────────────────── helpers ─────────────────────────── */
const fmt = (n, dec = 2) =>
  Number(n).toLocaleString(undefined, {
    minimumFractionDigits: dec,
    maximumFractionDigits: dec,
  });

const fmtPrice = (n) => {
  const num = Number(n);
  if (!Number.isFinite(num) || num === 0) return '0.00';
  const abs = Math.abs(num);
  if (abs >= 1000) return fmt(num, 2);
  if (abs >= 10) return fmt(num, 3);
  if (abs >= 1) return fmt(num, 4);
  if (abs >= 0.01) return num.toFixed(6);
  const leadingZeros = Math.max(0, Math.floor(-Math.log10(abs)));
  const prec = Math.min(leadingZeros + 4, 12);
  const minDec = Math.min(leadingZeros + 2, prec);
  const trimmed = num.toFixed(prec).replace(/0+$/, '');
  const curDec = trimmed.includes('.') ? trimmed.split('.')[1].length : 0;
  return curDec < minDec ? num.toFixed(minDec) : trimmed;
};

const fmtVol = (n) => {
  const num = Number(n);
  if (!Number.isFinite(num) || num < 0) return 'Unavailable';
  if (num >= 1e9) return `$${(num / 1e9).toFixed(2)}B`;
  if (num >= 1e6) return `$${(num / 1e6).toFixed(2)}M`;
  if (num >= 1e3) return `$${(num / 1e3).toFixed(1)}K`;
  return `$${num.toFixed(2)}`;
};

const fmtTrades = (n) => {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return '—';
  const num = Number(n);
  if (num >= 1e6) return `${(num / 1e6).toFixed(2)}M`;
  if (num >= 1e3) return `${(num / 1e3).toFixed(1)}K`;
  return num.toLocaleString();
};

/**
 * Plots real 24-candle closing series for the selected coin
 */
const renderSelectedSparkline = (closes) => {
  if (!Array.isArray(closes) || closes.length < 2) return null;
  const min = Math.min(...closes);
  const max = Math.max(...closes);
  const range = max - min;
  const width = 180;
  const height = 26;

  const pts = closes
    .map((val, idx) => {
      const x = (idx / (closes.length - 1)) * width;
      const y = range > 0 ? height - 3 - ((val - min) / range) * (height - 6) : height / 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const bullish = closes[closes.length - 1] >= closes[0];
  const stroke = bullish ? 'var(--neon-green)' : 'var(--accent-negative)';

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width="100%"
      height="26"
      style={{ display: 'block', overflow: 'visible' }}
    >
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={pts}
      />
    </svg>
  );
};

function getSignalStyle(signalLabel) {
  switch (signalLabel) {
    case 'Strong Buy':
      return { label: 'Strong Buy', color: 'var(--neon-green)' };
    case 'Buy':
      return { label: 'Buy', color: '#66bb6a' };
    case 'Strong Sell':
      return { label: 'Strong Sell', color: 'var(--accent-negative)' };
    case 'Sell':
      return { label: 'Sell', color: '#ef5350' };
    default:
      return { label: signalLabel || 'Neutral', color: '#f59e0b' };
  }
}

function SpeedometerGauge({ buy, sell, neutral, signal, color }) {
  const total = buy + sell + neutral;
  const score = total > 0 ? (buy - sell) / total : 0;
  const valPct = (score + 1) * 50;
  const needleRotation = (valPct / 100) * 180 - 90;

  return (
    <svg viewBox="0 0 200 130" className="speedometer-gauge-svg">
      <defs>
        <linearGradient id="gauge-grad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="var(--accent-negative)" />
          <stop offset="40%" stopColor="#f59e0b" />
          <stop offset="60%" stopColor="#f59e0b" />
          <stop offset="100%" stopColor="var(--neon-green)" />
        </linearGradient>
      </defs>
      <path
        d="M 20 110 A 80 80 0 0 1 180 110"
        fill="none"
        stroke="rgba(255,255,255,0.04)"
        strokeWidth="10"
        strokeLinecap="round"
      />
      <path
        d="M 20 110 A 80 80 0 0 1 180 110"
        fill="none"
        stroke="url(#gauge-grad)"
        strokeWidth="10"
        strokeLinecap="round"
      />
      <text
        x="18"
        y="125"
        textAnchor="middle"
        fill="var(--text-secondary)"
        fontSize="10"
        fontFamily="'Space Grotesk',sans-serif"
        fontWeight="600"
      >
        SELL
      </text>
      <text
        x="100"
        y="22"
        textAnchor="middle"
        fill="var(--text-secondary)"
        fontSize="10"
        fontFamily="'Space Grotesk',sans-serif"
        fontWeight="600"
      >
        NEUTRAL
      </text>
      <text
        x="182"
        y="125"
        textAnchor="middle"
        fill="var(--text-secondary)"
        fontSize="10"
        fontFamily="'Space Grotesk',sans-serif"
        fontWeight="600"
      >
        BUY
      </text>

      <circle cx="100" cy="110" r="14" fill="rgba(255,255,255,0.03)" />
      <circle cx="100" cy="110" r="8" fill="rgba(255,255,255,0.12)" />
      <circle cx="100" cy="110" r="4" fill="#f8fafc" />

      <line
        x1="100"
        y1="110"
        x2="100"
        y2="42"
        stroke="#f8fafc"
        strokeWidth="2.5"
        strokeLinecap="round"
        transform={`rotate(${needleRotation} 100 110)`}
        style={{ transition: 'transform 0.5s cubic-bezier(0.4, 0, 0.2, 1)' }}
      />

      <text
        x="100"
        y="95"
        textAnchor="middle"
        fill={color}
        fontSize="13"
        fontWeight="800"
        fontFamily="'Space Grotesk',sans-serif"
        letterSpacing="0.5"
      >
        {String(signal || 'NEUTRAL').toUpperCase()}
      </text>
    </svg>
  );
}

/* ─────────────────────────── component ─────────────────────────── */
function MarketData({
  availableCoins: propAvailableCoins,
  onCoinSelect,
  onCoinSelChange,
  selectedCoin: propSelectedCoin,
  favorites,
  onToggleFavorite,
  onQuickTrade,
  onOpenAlerts,
  externalTimeframe,
}) {
  const {
    availableCoins: streamCoins,
    tickersMap,
    tickersList,
    connectionState,
    activeProvider,
    fetchCandles,
    fetchAnalysis,
    subscribeKline,
  } = useMarketStream();

  const availableCoins =
    propAvailableCoins && propAvailableCoins.length > 0 ? propAvailableCoins : streamCoins;

  const [timeframe, setTimeframe] = useState('1h');
  const [inputValue, setInputValue] = useState('');
  const [selectedCoin, setSelectedCoin] = useState(null);

  // Screener View & Filter State
  const [screenerDisplayMode, setScreenerDisplayMode] = useState('table'); // 'table' | 'heatmap'
  const [marketType, setMarketType] = useState('hotCoins'); // 'hotCoins' | 'gainers' | 'losers' | 'strategy'
  const [selectedSector, setSelectedSector] = useState('All'); // 'All' | 'Favorites' | sector
  const [techFilters, setTechFilters] = useState({
    vol10m: false,
    vol100m: false,
    rsiOversold: false,
    rsiOverbought: false,
    volBreakout: false,
  });
  const [sortConfig, setSortConfig] = useState({ key: 'quoteVolume', dir: 'desc' });
  const [visibleLimit, setVisibleLimit] = useState(45);
  const [screenerTick, setScreenerTick] = useState(0);

  const [analysis, setAnalysis] = useState(null);
  const [analysisLoading, setAnalysisLoading] = useState(true);
  const [spreadInfo, setSpreadInfo] = useState({
    loading: true,
    spreadBps: null,
    spreadUsd: null,
    source: '',
  });
  const [fundingInfo, setFundingInfo] = useState({
    loading: true,
    available: false,
    ratePct: null,
    isSpotOnly: false,
    reason: '',
  });
  const lastLiveRefreshRef = useRef(0);
  const lastSpreadEmitRef = useRef(0);

  const TABS = [
    { id: 'hotCoins', label: 'Top Vol', icon: <WhatshotIcon sx={{ fontSize: 15 }} /> },
    { id: 'gainers', label: 'Gainers', icon: <TrendingUpIcon sx={{ fontSize: 15 }} /> },
    { id: 'losers', label: 'Losers', icon: <TrendingDownIcon sx={{ fontSize: 15 }} /> },
    { id: 'strategy', label: '24h Momentum', icon: <AssessmentIcon sx={{ fontSize: 15 }} /> },
  ];

  const TF = ALL_TIMEFRAMES;

  // Respond to external timeframe or CommandPalette custom events
  useEffect(() => {
    if (externalTimeframe && ALL_TIMEFRAMES.includes(externalTimeframe)) {
      setTimeframe(externalTimeframe);
    }
  }, [externalTimeframe]);

  useEffect(() => {
    const onCommand = (e) => {
      const detail = e?.detail || {};
      if (detail.action === 'toggle-heatmap') {
        setScreenerDisplayMode((prev) => (prev === 'heatmap' ? 'table' : 'heatmap'));
      } else if (detail.action === 'set-heatmap') {
        setScreenerDisplayMode('heatmap');
      } else if (detail.action === 'set-table') {
        setScreenerDisplayMode('table');
      } else if (detail.action === 'set-timeframe' && ALL_TIMEFRAMES.includes(detail.timeframe)) {
        setTimeframe(detail.timeframe);
      }
    };
    window.addEventListener('eclipvion:command', onCommand);
    return () => window.removeEventListener('eclipvion:command', onCommand);
  }, []);

  // Subscribe to progressive Top-100 Screener updates & trigger sync
  useEffect(() => {
    const unsub = subscribeScreenerUpdates((ts) => {
      setScreenerTick(ts);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!tickersList || tickersList.length === 0) return undefined;
    syncScreenerSnapshot({
      tickersList,
      tickersMap,
      activeProvider,
      fetchCandles,
      force: false,
    });

    const timer = setInterval(() => {
      syncScreenerSnapshot({
        tickersList,
        tickersMap,
        activeProvider,
        fetchCandles,
        force: false,
      });
    }, 22000);

    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tickersList.length, activeProvider, fetchCandles]);

  const highlightMatch = (text, query) => {
    if (!query) return text;
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const parts = text.split(new RegExp(`(${escaped})`, 'gi'));
    return (
      <span>
        {parts.map((p, i) =>
          p.toLowerCase() === query.toLowerCase() ? (
            <span key={i} className="search-highlight">
              {p}
            </span>
          ) : (
            p
          )
        )}
      </span>
    );
  };

  useEffect(() => {
    if (propSelectedCoin) {
      setSelectedCoin((prev) =>
        !prev || propSelectedCoin.symbol !== prev.symbol ? propSelectedCoin : prev
      );
    }
  }, [propSelectedCoin]);

  useEffect(() => {
    if (!selectedCoin && availableCoins && availableCoins.length > 0) {
      const def = availableCoins.find((p) => p.baseAsset === 'BTC') || availableCoins[0];
      setSelectedCoin(def);
      if (onCoinSelect) onCoinSelect(def);
      if (onCoinSelChange) onCoinSelChange(def.baseAsset);
    }
  }, [availableCoins, selectedCoin, onCoinSelect, onCoinSelChange]);

  const activeSymbol = selectedCoin?.symbol || 'BTCUSDT';
  const baseAsset = selectedCoin?.baseAsset || activeSymbol.replace(/USDT$/, '');
  const liveTicker = tickersMap[activeSymbol] || null;

  // Enriched Screener Payload (merges live tickers + Top-100 1h indicators)
  const screenerPayload = useMemo(
    () => buildEnrichedScreenerPayload(tickersList, activeProvider),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tickersList, activeProvider, screenerTick]
  );

  const volumeRankMap = useMemo(() => {
    const ranks = {};
    const list = screenerPayload.items;
    for (let i = 0; i < list.length; i += 1) {
      ranks[list[i].symbol] = list[i].rank;
    }
    return ranks;
  }, [screenerPayload.items]);

  const handlePresetTabClick = (tabId) => {
    setMarketType(tabId);
    if (tabId === 'gainers') {
      setSortConfig({ key: 'priceChangePercent', dir: 'desc' });
    } else if (tabId === 'losers') {
      setSortConfig({ key: 'priceChangePercent', dir: 'asc' });
    } else {
      setSortConfig({ key: 'quoteVolume', dir: 'desc' });
    }
  };

  const handleColumnSort = (colKey) => {
    setSortConfig((prev) => {
      if (prev.key === colKey) {
        return { key: colKey, dir: prev.dir === 'desc' ? 'asc' : 'desc' };
      }
      return { key: colKey, dir: 'desc' };
    });
  };

  const toggleTechFilter = (filterKey) => {
    setTechFilters((prev) => {
      const next = { ...prev, [filterKey]: !prev[filterKey] };
      if (filterKey === 'vol100m' && next.vol100m) next.vol10m = false;
      if (filterKey === 'vol10m' && next.vol10m) next.vol100m = false;
      if (filterKey === 'rsiOversold' && next.rsiOversold) next.rsiOverbought = false;
      if (filterKey === 'rsiOverbought' && next.rsiOverbought) next.rsiOversold = false;
      return next;
    });
  };

  const hasActiveFilters =
    selectedSector !== 'All' ||
    techFilters.vol10m ||
    techFilters.vol100m ||
    techFilters.rsiOversold ||
    techFilters.rsiOverbought ||
    techFilters.volBreakout;

  const clearAllFilters = () => {
    setSelectedSector('All');
    setTechFilters({
      vol10m: false,
      vol100m: false,
      rsiOversold: false,
      rsiOverbought: false,
      volBreakout: false,
    });
  };

  const filteredAndSortedRows = useMemo(() => {
    let rows = screenerPayload.items;
    if (!rows || rows.length === 0) return [];

    // 1. Preset scope
    if (marketType === 'strategy') {
      rows = rows.filter((c) => c.quoteVolume >= 500000);
    }

    // 2. Sector / Favorites filter
    if (selectedSector === 'Favorites') {
      const favSet = new Set(favorites || []);
      rows = rows.filter((c) => favSet.has(c.baseAsset));
    } else if (selectedSector && selectedSector !== 'All') {
      rows = rows.filter((c) => c.category === selectedSector);
    }

    // 3. Technical & Volume filters
    if (techFilters.vol100m) {
      rows = rows.filter((c) => (Number(c.quoteVolume) || 0) >= 100000000);
    } else if (techFilters.vol10m) {
      rows = rows.filter((c) => (Number(c.quoteVolume) || 0) >= 10000000);
    }
    if (techFilters.rsiOversold) {
      rows = rows.filter(
        (c) => c.indicatorStatus === 'READY' && c.rsi14 !== null && c.rsi14 < 30
      );
    }
    if (techFilters.rsiOverbought) {
      rows = rows.filter(
        (c) => c.indicatorStatus === 'READY' && c.rsi14 !== null && c.rsi14 > 70
      );
    }
    if (techFilters.volBreakout) {
      rows = rows.filter((c) => c.indicatorStatus === 'READY' && c.volumeBreakout === true);
    }

    // 4. Sort column (always push null/missing values to bottom)
    const { key, dir } = sortConfig;
    const mult = dir === 'asc' ? 1 : -1;

    const sorted = [...rows].sort((a, b) => {
      const va = a[key];
      const vb = b[key];
      const aValid = va !== null && va !== undefined && Number.isFinite(Number(va));
      const bValid = vb !== null && vb !== undefined && Number.isFinite(Number(vb));
      if (!aValid && !bValid) return (a.rank || 9999) - (b.rank || 9999);
      if (!aValid) return 1;
      if (!bValid) return -1;
      const diff = Number(va) - Number(vb);
      if (diff !== 0) return diff * mult;
      return (a.rank || 9999) - (b.rank || 9999);
    });

    return sorted;
  }, [
    screenerPayload.items,
    marketType,
    selectedSector,
    favorites,
    techFilters,
    sortConfig,
  ]);

  useEffect(() => {
    setVisibleLimit(45);
  }, [marketType, selectedSector, techFilters, sortConfig]);

  const displayedRows = useMemo(
    () => filteredAndSortedRows.slice(0, visibleLimit),
    [filteredAndSortedRows, visibleLimit]
  );

  // Load real 500-candle OHLCV Technical Analysis + live Kline updates for selected coin
  useEffect(() => {
    let active = true;
    setAnalysisLoading(true);

    fetchAnalysis(activeSymbol, timeframe, true)
      .then((res) => {
        if (active) {
          setAnalysis(res);
          setAnalysisLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setAnalysis(null);
          setAnalysisLoading(false);
        }
      });

    const unsubscribe = subscribeKline(activeSymbol, timeframe, () => {
      const now = Date.now();
      if (now - lastLiveRefreshRef.current < 1800) return;
      lastLiveRefreshRef.current = now;
      fetchAnalysis(activeSymbol, timeframe, true)
        .then((res) => {
          if (active && res) setAnalysis(res);
        })
        .catch(() => {});
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [activeSymbol, timeframe, fetchAnalysis, subscribeKline]);

  // Real Order Book Spread (BPS) & Public Futures Funding Rate for selected coin
  useEffect(() => {
    let active = true;
    lastSpreadEmitRef.current = 0;
    setSpreadInfo({ loading: true, spreadBps: null, spreadUsd: null, source: '' });
    setFundingInfo({
      loading: true,
      available: false,
      ratePct: null,
      isSpotOnly: false,
      reason: '',
    });

    const unsubBook = subscribeOrderBook(activeSymbol, (book) => {
      if (!active || !book) return;
      const now = Date.now();
      if (lastSpreadEmitRef.current !== 0 && now - lastSpreadEmitRef.current < 750) return;
      lastSpreadEmitRef.current = now;
      setSpreadInfo({
        loading: false,
        spreadBps: book.spreadBps,
        spreadUsd: book.spreadUsd,
        source: book.source || '',
      });
    });

    const refreshFunding = (force = false) => {
      fetchFuturesIntel(activeSymbol, force)
        .then((res) => {
          if (!active) return;
          if (res?.funding?.available) {
            setFundingInfo({
              loading: false,
              available: true,
              ratePct: res.funding.fundingRatePct,
              isSpotOnly: false,
              reason: '',
            });
          } else {
            setFundingInfo({
              loading: false,
              available: false,
              ratePct: null,
              isSpotOnly: Boolean(res?.isSpotOnly),
              reason: res?.funding?.reason || 'Unavailable',
            });
          }
        })
        .catch(() => {
          if (active) {
            setFundingInfo({
              loading: false,
              available: false,
              ratePct: null,
              isSpotOnly: false,
              reason: 'Unavailable',
            });
          }
        });
    };

    refreshFunding(false);
    const fundingTimer = setInterval(() => refreshFunding(true), 25000);

    return () => {
      active = false;
      unsubBook();
      clearInterval(fundingTimer);
    };
  }, [activeSymbol]);

  const handleSelectCoinRow = (coinObj) => {
    if (!coinObj) return;
    const found = availableCoins.find((c) => c.symbol === coinObj.symbol) || {
      symbol: coinObj.symbol,
      baseAsset: coinObj.baseAsset || String(coinObj.symbol).replace(/USDT$/, ''),
      quoteAsset: 'USDT',
    };
    setSelectedCoin(found);
    if (onCoinSelect) onCoinSelect(found);
    if (onCoinSelChange) onCoinSelChange(found.baseAsset);
  };

  const isStreamLoading =
    !liveTicker && (connectionState === 'CONNECTING' || connectionState === 'RECONNECTING');

  if (!liveTicker) {
    return (
      <Box className="md-shell md-loading">
        {isStreamLoading ? (
          <>
            <CircularProgress size={32} sx={{ color: 'var(--neon-cyan)' }} />
            <Typography
              sx={{
                color: 'var(--text-secondary)',
                mt: 1.5,
                fontFamily: "'Space Grotesk',sans-serif",
              }}
            >
              Loading…
            </Typography>
          </>
        ) : (
          <Typography
            sx={{
              color: 'var(--text-secondary)',
              fontFamily: "'Space Grotesk',sans-serif",
            }}
          >
            Market feed unavailable ({connectionState})
          </Typography>
        )}
      </Box>
    );
  }

  const isStrategy = marketType === 'strategy';
  const pctNum = Number(liveTicker.priceChangePercent) || 0;
  const volRank = volumeRankMap[activeSymbol];
  const sector = getCoinCategory(baseAsset);

  const summary = analysis?.summary || null;
  const totalVotes = summary ? Math.max(1, summary.total) : 1;
  const buyPct = summary ? (summary.buy / totalVotes) * 100 : 0;
  const neuPct = summary ? (summary.neutral / totalVotes) * 100 : 0;
  const sellPct = summary ? (summary.sell / totalVotes) * 100 : 0;
  const signalMeta = summary
    ? getSignalStyle(summary.signal)
    : { label: analysisLoading ? 'Loading…' : 'Unavailable', color: '#94a3b8' };

  const rsiVal = analysis?.rsi14;
  const rsiMeta =
    rsiVal !== null && rsiVal !== undefined
      ? {
          text: `${rsiVal.toFixed(2)} (${
            rsiVal > 70 ? 'Overbought' : rsiVal < 30 ? 'Oversold' : 'Neutral'
          })`,
          color:
            rsiVal > 70
              ? 'var(--accent-negative)'
              : rsiVal < 30
              ? 'var(--neon-green)'
              : '#f59e0b',
        }
      : {
          text: analysisLoading ? 'Loading…' : 'Insufficient data',
          color: 'var(--text-secondary)',
        };

  const macdHist = analysis?.macd?.histogram;
  const macdLine = analysis?.macd?.macd;
  const macdMeta =
    macdHist !== null && macdHist !== undefined && macdLine !== null && macdLine !== undefined
      ? {
          text: `${macdHist >= 0 ? 'Bullish' : 'Bearish'} (${macdHist >= 0 ? '+' : ''}${fmtPrice(
            macdHist
          )})`,
          color: macdHist >= 0 ? 'var(--neon-green)' : 'var(--accent-negative)',
        }
      : {
          text: analysisLoading ? 'Loading…' : 'Insufficient data',
          color: 'var(--text-secondary)',
        };

  const atrVal = analysis?.atr14;
  const atrPctVal = analysis?.atrPct;
  const atrText =
    atrVal !== null && atrVal !== undefined
      ? `$${fmtPrice(atrVal)}${atrPctVal !== null ? ` (${atrPctVal.toFixed(2)}%)` : ''}`
      : analysisLoading
      ? 'Loading…'
      : 'Insufficient data';

  const pivots = analysis?.pivots || null;
  const sparkCloses = analysis?.series?.sparklineCloses || null;
  const { meta: screenerMeta } = screenerPayload;
  const progressPct =
    screenerMeta.topScopeCount > 0
      ? Math.min(100, Math.round((screenerMeta.readyCount / screenerMeta.topScopeCount) * 100))
      : 0;

  const renderSortArrow = (colKey) => {
    if (sortConfig.key !== colKey) {
      return <span className="md-sort-arrow idle">↕</span>;
    }
    return (
      <span className="md-sort-arrow active">
        {sortConfig.dir === 'desc' ? '↓' : '↑'}
      </span>
    );
  };

  return (
    <div className="md-shell">
      {/* ── HEADER ── */}
      <div className="md-header">
        <div className="md-header-left">
          <ShowChartIcon className="md-header-icon" />
          <span className="md-header-title">Market Data</span>
          {baseAsset && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
              <span className="md-header-coin">{baseAsset}/USDT</span>
              {favorites && onToggleFavorite && (
                <IconButton
                  size="small"
                  onClick={() => onToggleFavorite(baseAsset)}
                  sx={{
                    color: favorites.includes(baseAsset) ? '#ffab00' : 'text.secondary',
                    p: 0.4,
                    '&:hover': { color: '#ffb300' },
                  }}
                  title={
                    favorites.includes(baseAsset) ? 'Remove from Favorites' : 'Add to Favorites'
                  }
                >
                  {favorites.includes(baseAsset) ? (
                    <StarIcon sx={{ fontSize: 18 }} />
                  ) : (
                    <StarBorderIcon sx={{ fontSize: 18 }} />
                  )}
                </IconButton>
              )}
              {onOpenAlerts && (
                <Tooltip title={`Set Price / RSI Alert for ${baseAsset}/USDT`}>
                  <IconButton
                    size="small"
                    onClick={() => onOpenAlerts(activeSymbol)}
                    sx={{
                      color: 'var(--neon-cyan)',
                      p: 0.4,
                      '&:hover': { bgcolor: 'rgba(0,229,255,0.1)' },
                    }}
                  >
                    <NotificationsActiveOutlinedIcon sx={{ fontSize: 17 }} />
                  </IconButton>
                </Tooltip>
              )}
            </div>
          )}
        </div>
        <div className="md-live-dot">
          <span className="live-pulse" />
          <span className="live-label">
            {connectionState === 'LIVE' ? `LIVE • ${activeProvider}` : connectionState}
          </span>
        </div>
      </div>

      {/* ── SPLIT LAYOUT CONTENT ── */}
      <div className="md-content-split">
        {/* ── LEFT PANE: Selected Coin Overview, TA Gauge & 5-TF Confluence Matrix ── */}
        <div className="md-left-pane">
          {/* Search + Timeframe */}
          <div className="md-controls">
            <div className="md-search-wrap">
              <Autocomplete
                options={availableCoins}
                getOptionLabel={(o) => (typeof o === 'string' ? o : o.baseAsset || '')}
                isOptionEqualToValue={(opt, val) => opt?.symbol === val?.symbol}
                value={selectedCoin}
                inputValue={inputValue}
                onInputChange={(_, v) => setInputValue(v)}
                onChange={(_, v) => {
                  if (v && typeof v === 'object') {
                    setSelectedCoin(v);
                    if (onCoinSelect) onCoinSelect(v);
                    if (onCoinSelChange) onCoinSelChange(v.baseAsset);
                  }
                }}
                renderInput={(params) => (
                  <TextField
                    {...params}
                    placeholder="Search coin…"
                    variant="outlined"
                    size="small"
                    fullWidth
                    InputProps={{
                      ...params.InputProps,
                      startAdornment: <SearchIcon className="md-search-icon" />,
                      endAdornment: (
                        <>
                          {availableCoins.length === 0 ? (
                            <CircularProgress size={16} sx={{ color: 'var(--neon-cyan)' }} />
                          ) : null}
                          {params.InputProps.endAdornment}
                        </>
                      ),
                    }}
                    sx={{
                      '& .MuiOutlinedInput-root': {
                        background: 'rgba(255,255,255,0.03)',
                        borderRadius: '10px',
                        color: 'var(--text-primary)',
                        '& fieldset': { border: '1px solid rgba(255,255,255,0.08)' },
                        '&:hover fieldset': { border: '1px solid rgba(0,229,255,0.3)' },
                        '&.Mui-focused fieldset': {
                          border: '1px solid var(--neon-cyan)',
                          boxShadow: '0 0 8px rgba(0,229,255,0.15)',
                        },
                      },
                      '& .MuiInputBase-input': {
                        color: 'var(--text-primary)',
                        fontSize: '0.9rem',
                        fontFamily: "'Space Grotesk',sans-serif",
                      },
                      '& .MuiAutocomplete-endAdornment .MuiSvgIcon-root': {
                        color: 'var(--text-secondary)',
                      },
                    }}
                  />
                )}
                renderOption={(props, option) => (
                  <li {...props} key={option.symbol} className="md-option">
                    <span className="md-option-base">
                      {highlightMatch(option.baseAsset, inputValue)}
                    </span>
                    <span className="md-option-sym">{option.symbol}</span>
                  </li>
                )}
                PaperComponent={({ children, ...p }) => (
                  <div {...p} className="md-dropdown-paper">
                    {children}
                  </div>
                )}
                popupIcon={<KeyboardArrowDownIcon />}
              />
            </div>

            <div className="md-tf-select-wrap">
              <select
                value={timeframe}
                onChange={(e) => setTimeframe(e.target.value)}
                className="md-tf-select"
                aria-label="Select Timeframe"
              >
                {TF.map((tf) => (
                  <option key={tf} value={tf}>
                    {tf}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* 100% Real 24h Ticker Stat Cards */}
          <div className="md-stats-grid">
            <div className="md-stat-card">
              <span className="md-stat-label">Price</span>
              <span className="md-stat-value">${fmtPrice(liveTicker.price)}</span>
            </div>
            <div className={`md-stat-card ${pctNum >= 0 ? 'positive' : 'negative'}`}>
              <span className="md-stat-label">24h Change</span>
              <span className="md-stat-value">
                {pctNum >= 0 ? '+' : ''}
                {pctNum.toFixed(2)}%
              </span>
            </div>
            <div className="md-stat-card">
              <span className="md-stat-label">24h High</span>
              <span className="md-stat-value high">${fmtPrice(liveTicker.highPrice)}</span>
            </div>
            <div className="md-stat-card">
              <span className="md-stat-label">24h Low</span>
              <span className="md-stat-value low">${fmtPrice(liveTicker.lowPrice)}</span>
            </div>
            <div className="md-stat-card">
              <span className="md-stat-label">24h Quote Volume</span>
              <span className="md-stat-value">{fmtVol(liveTicker.quoteVolume)}</span>
            </div>
            <div className="md-stat-card">
              <span className="md-stat-label">Volume Rank</span>
              <span className="md-stat-value">{volRank ? `#${volRank}` : 'Unavailable'}</span>
            </div>
            <div className="md-stat-card">
              <span className="md-stat-label">24h Trades</span>
              <span className="md-stat-value">
                {liveTicker.count !== null && liveTicker.count !== undefined
                  ? Number(liveTicker.count).toLocaleString()
                  : 'Unavailable'}
              </span>
            </div>
            <div className="md-stat-card">
              <span className="md-stat-label">Sector</span>
              <span className="md-stat-value" style={{ color: 'var(--neon-cyan)' }}>
                {sector}
              </span>
            </div>
            <div
              className="md-stat-card"
              title={spreadInfo.source ? `Source: ${spreadInfo.source}` : undefined}
            >
              <span className="md-stat-label">Spread (BPS)</span>
              <span
                className="md-stat-value"
                style={{ color: 'var(--neon-cyan)', fontSize: '0.86rem' }}
              >
                {spreadInfo.loading
                  ? 'Loading…'
                  : spreadInfo.spreadBps !== null && spreadInfo.spreadBps !== undefined
                  ? `${spreadInfo.spreadBps.toFixed(2)} bps`
                  : 'Unavailable'}
              </span>
            </div>
            <div className="md-stat-card" title={fundingInfo.reason || undefined}>
              <span className="md-stat-label">Funding Rate</span>
              <span
                className="md-stat-value"
                style={{
                  fontSize: '0.86rem',
                  color: fundingInfo.loading
                    ? 'var(--text-secondary)'
                    : fundingInfo.available
                    ? fundingInfo.ratePct >= 0
                      ? 'var(--neon-green)'
                      : 'var(--accent-negative)'
                    : '#f59e0b',
                }}
              >
                {fundingInfo.loading
                  ? 'Loading…'
                  : fundingInfo.available
                  ? `${fundingInfo.ratePct >= 0 ? '+' : ''}${fundingInfo.ratePct.toFixed(4)}%`
                  : fundingInfo.isSpotOnly
                  ? 'Spot Only'
                  : 'Unavailable'}
              </span>
            </div>
            <div className="md-stat-card wide">
              <span className="md-stat-label">
                24-Candle Close Trend (<span style={{ textTransform: 'none' }}>{timeframe}</span>)
              </span>
              <div style={{ paddingTop: '2px' }}>
                {sparkCloses && sparkCloses.length >= 2 ? (
                  renderSelectedSparkline(sparkCloses)
                ) : (
                  <span
                    className="md-stat-value"
                    style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}
                  >
                    {analysisLoading ? 'Loading…' : 'Insufficient data'}
                  </span>
                )}
              </div>
            </div>
            <div className="md-stat-card wide">
              <span className="md-stat-label">
                ATR (14) Volatility (<span style={{ textTransform: 'none' }}>{timeframe}</span>)
              </span>
              <span className="md-stat-value" style={{ color: '#f59e0b' }}>
                {atrText}
              </span>
            </div>
          </div>

          {/* Multi-Timeframe Confluence Matrix (5m, 15m, 1h, 4h, 1d) */}
          <ConfluenceMatrix
            symbol={activeSymbol}
            activeTimeframe={timeframe}
            onSelectTimeframe={setTimeframe}
          />

          {/* Real OHLCV Technical Analysis Gauge */}
          <div className="md-ta-card">
            <div className="md-ta-header">
              <SignalCellularAltIcon sx={{ fontSize: 16, color: 'var(--neon-cyan)' }} />
              <span>Technical Analysis</span>
              <span className="md-ta-tf-badge" style={{ textTransform: 'none' }}>
                {timeframe}
              </span>
            </div>

            <div className="md-ta-body">
              <SpeedometerGauge
                buy={summary ? summary.buy : 0}
                sell={summary ? summary.sell : 0}
                neutral={summary ? summary.neutral : 0}
                signal={signalMeta.label}
                color={signalMeta.color}
              />

              <div className="md-ta-bars">
                <div className="md-ta-bar-row">
                  <span className="md-ta-bar-label buy-lbl">BUY</span>
                  <div className="md-ta-bar-track">
                    <div className="md-ta-bar-fill buy-fill" style={{ width: `${buyPct}%` }} />
                  </div>
                  <span className="md-ta-bar-count">{summary ? summary.buy : '—'}</span>
                </div>
                <div className="md-ta-bar-row">
                  <span className="md-ta-bar-label neu-lbl">NEU</span>
                  <div className="md-ta-bar-track">
                    <div className="md-ta-bar-fill neu-fill" style={{ width: `${neuPct}%` }} />
                  </div>
                  <span className="md-ta-bar-count">{summary ? summary.neutral : '—'}</span>
                </div>
                <div className="md-ta-bar-row">
                  <span className="md-ta-bar-label sell-lbl">SELL</span>
                  <div className="md-ta-bar-track">
                    <div className="md-ta-bar-fill sell-fill" style={{ width: `${sellPct}%` }} />
                  </div>
                  <span className="md-ta-bar-count">{summary ? summary.sell : '—'}</span>
                </div>
                <div
                  className="md-ta-signal-badge"
                  style={{
                    color: signalMeta.color,
                    borderColor: signalMeta.color.startsWith('#')
                      ? `${signalMeta.color}55`
                      : signalMeta.color,
                    background: 'rgba(255,255,255,0.03)',
                  }}
                >
                  {signalMeta.label}
                </div>
              </div>
            </div>

            <div className="md-ta-extra">
              <div className="md-ta-extra-sec">
                <div className="md-ta-extra-title">Signals Breakdown</div>
                <div className="md-ta-extra-grid">
                  <div className="md-ta-extra-row">
                    <span className="lbl">RSI (14)</span>
                    <span className="val" style={{ color: rsiMeta.color }}>
                      {rsiMeta.text}
                    </span>
                  </div>
                  <div className="md-ta-extra-row">
                    <span className="lbl">MACD (12,26,9)</span>
                    <span className="val" style={{ color: macdMeta.color }}>
                      {macdMeta.text}
                    </span>
                  </div>
                  <div className="md-ta-extra-row">
                    <span className="lbl">ATR (14)</span>
                    <span className="val">{atrText}</span>
                  </div>
                </div>
              </div>

              <div className="md-ta-extra-sec">
                <div className="md-ta-extra-title">Classic Pivots (Closed Candle)</div>
                <div className="md-ta-extra-grid">
                  <div className="md-ta-extra-row">
                    <span className="lbl">Resistance 1 (R1)</span>
                    <span className="val high">
                      {pivots
                        ? `$${fmtPrice(pivots.r1)}`
                        : analysisLoading
                        ? 'Loading…'
                        : 'Insufficient data'}
                    </span>
                  </div>
                  <div className="md-ta-extra-row">
                    <span className="lbl">Pivot Point (PP)</span>
                    <span className="val">
                      {pivots
                        ? `$${fmtPrice(pivots.pivot)}`
                        : analysisLoading
                        ? 'Loading…'
                        : 'Insufficient data'}
                    </span>
                  </div>
                  <div className="md-ta-extra-row">
                    <span className="lbl">Support 1 (S1)</span>
                    <span className="val low">
                      {pivots
                        ? `$${fmtPrice(pivots.s1)}`
                        : analysisLoading
                        ? 'Loading…'
                        : 'Insufficient data'}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* ── RIGHT PANE: Pro Market Screener & Volume Treemap Heatmap ── */}
        <div className="md-right-pane">
          {/* Row 1: Preset Tabs + Table / Heatmap View Mode Toggle */}
          <div className="md-screener-topbar">
            <div className="md-tab-group">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`md-tab ${marketType === t.id && screenerDisplayMode === 'table' ? 'active' : ''}`}
                  onClick={() => {
                    setScreenerDisplayMode('table');
                    handlePresetTabClick(t.id);
                  }}
                >
                  {t.icon}
                  <span>{t.label}</span>
                </button>
              ))}
            </div>

            <div className="md-view-toggle-pill">
              <button
                type="button"
                className={`md-view-btn ${screenerDisplayMode === 'table' ? 'active' : ''}`}
                onClick={() => setScreenerDisplayMode('table')}
              >
                <TableRowsIcon sx={{ fontSize: 15 }} />
                <span>Table</span>
              </button>
              <button
                type="button"
                className={`md-view-btn ${screenerDisplayMode === 'heatmap' ? 'active' : ''}`}
                onClick={() => setScreenerDisplayMode('heatmap')}
              >
                <GridViewIcon sx={{ fontSize: 15 }} />
                <span>Volume Heatmap</span>
              </button>
            </div>
          </div>

          {/* Row 2: Sector & Technical Filter Chips (Table Mode) */}
          {screenerDisplayMode === 'table' && (
            <>
              <div className="md-filter-strip">
                <button
                  type="button"
                  className={`md-filter-chip ${selectedSector === 'All' ? 'active' : ''}`}
                  onClick={() => setSelectedSector('All')}
                >
                  All
                </button>
                <button
                  type="button"
                  className={`md-filter-chip fav ${selectedSector === 'Favorites' ? 'active' : ''}`}
                  onClick={() =>
                    setSelectedSector((prev) => (prev === 'Favorites' ? 'All' : 'Favorites'))
                  }
                >
                  ★ Favorites
                </button>
                {SCREENER_SECTORS.filter((s) => s !== 'All').map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    className={`md-filter-chip ${selectedSector === sec ? 'active' : ''}`}
                    onClick={() => setSelectedSector((prev) => (prev === sec ? 'All' : sec))}
                  >
                    {sec}
                  </button>
                ))}
              </div>

              <div className="md-filter-strip tech-row">
                <button
                  type="button"
                  className={`md-filter-chip tech ${techFilters.vol10m ? 'active' : ''}`}
                  onClick={() => toggleTechFilter('vol10m')}
                >
                  Vol &gt; $10M
                </button>
                <button
                  type="button"
                  className={`md-filter-chip tech ${techFilters.vol100m ? 'active' : ''}`}
                  onClick={() => toggleTechFilter('vol100m')}
                >
                  Vol &gt; $100M
                </button>
                <button
                  type="button"
                  className={`md-filter-chip tech bull ${techFilters.rsiOversold ? 'active' : ''}`}
                  onClick={() => toggleTechFilter('rsiOversold')}
                  title="Top-100 1h RSI(14) < 30"
                >
                  RSI &lt; 30
                </button>
                <button
                  type="button"
                  className={`md-filter-chip tech bear ${techFilters.rsiOverbought ? 'active' : ''}`}
                  onClick={() => toggleTechFilter('rsiOverbought')}
                  title="Top-100 1h RSI(14) > 70"
                >
                  RSI &gt; 70
                </button>
                <button
                  type="button"
                  className={`md-filter-chip tech accent ${techFilters.volBreakout ? 'active' : ''}`}
                  onClick={() => toggleTechFilter('volBreakout')}
                  title="Top-100 Closed 1h Volume >= 2x 20-period SMA"
                >
                  <BoltIcon sx={{ fontSize: 13 }} /> Vol Breakout (2x)
                </button>

                {hasActiveFilters && (
                  <button
                    type="button"
                    className="md-filter-chip clear"
                    onClick={clearAllFilters}
                  >
                    Reset Filters
                  </button>
                )}

                <div className="md-scope-status">
                  <span>
                    1h Indicators (Top-100 Vol):{' '}
                    <strong style={{ color: 'var(--neon-cyan)' }}>
                      {screenerMeta.readyCount}/{screenerMeta.topScopeCount}
                    </strong>
                  </span>
                  {screenerMeta.readyCount < screenerMeta.topScopeCount && (
                    <span className="md-scope-bar">
                      <span
                        className="md-scope-bar-fill"
                        style={{ width: `${progressPct}%` }}
                      />
                    </span>
                  )}
                </div>
              </div>
            </>
          )}

          {/* Main Screener Content:Volume Heatmap OR Sortable Table */}
          {screenerDisplayMode === 'heatmap' ? (
            <MarketHeatmap
              items={screenerPayload.items}
              activeSymbol={activeSymbol}
              onSelectCoin={handleSelectCoinRow}
              selectedSector={selectedSector === 'Favorites' ? 'All' : selectedSector}
              onSelectSector={setSelectedSector}
              sourceLabel={screenerMeta.source || activeProvider}
              updatedAt={screenerMeta.updatedAt}
              readyCount={screenerMeta.readyCount}
              topScopeCount={screenerMeta.topScopeCount}
            />
          ) : (
            <div className="md-table-wrap">
              <div className="md-table-scroll-x">
                <div className="md-table-head">
                  <span className="md-col-coin">Coin / Sector</span>
                  <button
                    type="button"
                    className={`md-th-sort ${sortConfig.key === 'price' ? 'sorted' : ''}`}
                    onClick={() => handleColumnSort('price')}
                  >
                    Price {renderSortArrow('price')}
                  </button>
                  <button
                    type="button"
                    className={`md-th-sort ${
                      sortConfig.key === 'priceChangePercent' ? 'sorted' : ''
                    }`}
                    onClick={() => handleColumnSort('priceChangePercent')}
                  >
                    24h % {renderSortArrow('priceChangePercent')}
                  </button>
                  <button
                    type="button"
                    className={`md-th-sort ${sortConfig.key === 'change1hPct' ? 'sorted' : ''}`}
                    onClick={() => handleColumnSort('change1hPct')}
                    title="Real 1h % from 1h candles (Top-100 liquid pairs)"
                  >
                    1h % {renderSortArrow('change1hPct')}
                  </button>
                  <button
                    type="button"
                    className={`md-th-sort ${sortConfig.key === 'quoteVolume' ? 'sorted' : ''}`}
                    onClick={() => handleColumnSort('quoteVolume')}
                  >
                    24h Vol {renderSortArrow('quoteVolume')}
                  </button>
                  <button
                    type="button"
                    className={`md-th-sort ${sortConfig.key === 'count' ? 'sorted' : ''}`}
                    onClick={() => handleColumnSort('count')}
                  >
                    Trades {renderSortArrow('count')}
                  </button>
                  <button
                    type="button"
                    className={`md-th-sort ${sortConfig.key === 'atrPct' ? 'sorted' : ''}`}
                    onClick={() => handleColumnSort('atrPct')}
                    title="1h ATR(14) % & RSI(14) — Top-100 liquid pairs"
                  >
                    ATR% / RSI {renderSortArrow('atrPct')}
                  </button>
                  <span className="md-col-action" style={{ textAlign: 'right' }}>
                    Trade
                  </span>
                </div>

                <div className="md-table-body">
                  {filteredAndSortedRows.length === 0 ? (
                    <div className="md-empty-rows">
                      {screenerMeta.isComputing &&
                      (techFilters.rsiOversold ||
                        techFilters.rsiOverbought ||
                        techFilters.volBreakout)
                        ? `Scanning Top-100 1h OHLCV indicators (${screenerMeta.readyCount}/${screenerMeta.topScopeCount})…`
                        : 'No USDT pairs currently match the selected filters.'}
                    </div>
                  ) : (
                    <>
                      {displayedRows.map((coin, i) => {
                      const outsideTop100 = coin.indicatorStatus === 'OUTSIDE_TOP_100';
                      const indTooltip = outsideTop100
                        ? 'Indicator not calculated (Outside Top-100 24h Volume)'
                        : coin.indicatorStatus === 'LOADING'
                        ? 'Computing real 1h OHLCV indicators…'
                        : coin.rsi14 !== null
                        ? `1h RSI(14): ${coin.rsi14.toFixed(1)} | ATR%: ${
                            coin.atrPct !== null ? `${coin.atrPct.toFixed(2)}%` : '—'
                          }${coin.volumeRatio ? ` | Vol: ${coin.volumeRatio}x SMA20` : ''}`
                        : 'Insufficient candle history';

                      return (
                        <div
                          key={coin.symbol || i}
                          className={`md-table-row ${
                            activeSymbol === coin.symbol ? 'selected' : ''
                          }`}
                          onClick={() => handleSelectCoinRow(coin)}
                        >
                          <span className="md-row-coin">
                            <span className="md-row-rank">
                              #{String(coin.rank || i + 1).padStart(2, '0')}
                            </span>
                            <span className="md-row-name">{coin.baseAsset}</span>
                            {isStrategy ? (
                              <span
                                className={`md-row-strategy ${
                                  coin.strategy === 'LONG' ? 'long' : 'short'
                                }`}
                              >
                                {coin.strategy}
                              </span>
                            ) : (
                              <span className="cat-badge">{coin.category}</span>
                            )}
                            {coin.volumeBreakout && (
                              <span className="md-breakout-pill" title="Closed 1h Vol >= 2x SMA20">
                                2xV
                              </span>
                            )}
                          </span>

                          <span className="md-row-price">${fmtPrice(coin.price)}</span>

                          <span
                            className={`md-row-change ${
                              coin.priceChangePercent >= 0 ? 'pos' : 'neg'
                            }`}
                          >
                            {coin.priceChangePercent >= 0 ? '+' : ''}
                            {Number(coin.priceChangePercent || 0).toFixed(2)}%
                          </span>

                          <span
                            className={`md-row-change ${
                              coin.change1hPct === null
                                ? 'muted'
                                : coin.change1hPct >= 0
                                ? 'pos'
                                : 'neg'
                            }`}
                            title={indTooltip}
                          >
                            {coin.change1hPct !== null && coin.change1hPct !== undefined
                              ? `${coin.change1hPct >= 0 ? '+' : ''}${coin.change1hPct.toFixed(2)}%`
                              : outsideTop100
                              ? 'N/A'
                              : '…'}
                          </span>

                          <span className="md-row-mono">{fmtVol(coin.quoteVolume)}</span>

                          <span className="md-row-mono muted">{fmtTrades(coin.count)}</span>

                          <span className="md-row-ind" title={indTooltip}>
                            {outsideTop100 ? (
                              <span className="md-ind-na">Not calc</span>
                            ) : coin.indicatorStatus === 'LOADING' ? (
                              <span className="md-ind-na">Loading…</span>
                            ) : (
                              <>
                                <span className="md-ind-atr">
                                  {coin.atrPct !== null ? `${coin.atrPct.toFixed(2)}%` : '—'}
                                </span>
                                {coin.rsi14 !== null && (
                                  <span
                                    className="md-ind-rsi"
                                    style={{
                                      color:
                                        coin.rsi14 < 30
                                          ? 'var(--neon-green)'
                                          : coin.rsi14 > 70
                                          ? 'var(--accent-negative)'
                                          : 'var(--text-secondary)',
                                    }}
                                  >
                                    R:{Math.round(coin.rsi14)}
                                  </span>
                                )}
                              </>
                            )}
                          </span>

                          <span className="md-row-action">
                            <button
                              type="button"
                              className="md-btn-buy"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (onQuickTrade) onQuickTrade(coin, 'BUY', coin.price);
                              }}
                            >
                              BUY
                            </button>
                            <button
                              type="button"
                              className="md-btn-sell"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (onQuickTrade) onQuickTrade(coin, 'SELL', coin.price);
                              }}
                            >
                              SELL
                            </button>
                          </span>
                        </div>
                      );
                    })}
                      {filteredAndSortedRows.length > visibleLimit && (
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '10px',
                            padding: '10px 12px',
                            borderTop: '1px solid rgba(255,255,255,0.06)',
                          }}
                        >
                          <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>
                            Showing {displayedRows.length} of {filteredAndSortedRows.length} pairs
                          </span>
                          <button
                            type="button"
                            className="md-btn-buy"
                            onClick={() => setVisibleLimit((prev) => prev + 80)}
                          >
                            +80 More
                          </button>
                          <button
                            type="button"
                            className="md-tab"
                            style={{ padding: '3px 10px', fontSize: '0.7rem' }}
                            onClick={() => setVisibleLimit(filteredAndSortedRows.length)}
                          >
                            Show All
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default MarketData;
