import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Box,
  Typography,
  Tabs,
  Tab,
  TextField,
  FormControl,
  Select,
  MenuItem,
  Button,
  Tooltip,
  Collapse,
  Chip,
} from '@mui/material';

import ShieldIcon from '@mui/icons-material/Shield';
import TrackChangesIcon from '@mui/icons-material/TrackChanges';
import LayersIcon from '@mui/icons-material/Layers';
import AutoGraphIcon from '@mui/icons-material/AutoGraph';
import BoltIcon from '@mui/icons-material/Bolt';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import TrendingDownIcon from '@mui/icons-material/TrendingDown';
import RefreshIcon from '@mui/icons-material/Refresh';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import KeyboardArrowUpIcon from '@mui/icons-material/KeyboardArrowUp';
import BookmarkAddIcon from '@mui/icons-material/BookmarkAdd';
import BookmarkBorderIcon from '@mui/icons-material/BookmarkBorder';

import PnlCalculatorTab from './PnlCalculatorTab';
import RiskPositionSizeTab from './RiskPositionSizeTab';
import TargetPriceTab from './TargetPriceTab';
import DcaCalculatorTab from './DcaCalculatorTab';
import CompoundGrowthTab from './CompoundGrowthTab';
import ScaleOutCalculatorTab from './ScaleOutCalculatorTab';
import { useMarketStream } from '../../context/MarketStreamContext';
import { PROVIDER_CONFIG } from '../../services/providers/providerConfig';

import './TradingCalculator.css';

const NEON_GREEN = '#39ff14';
const NEON_RED = '#ff3d00';
const NEON_CYAN = '#00f0ff';
const AMBER = '#ffab00';

const CALC_TEMPLATES_KEY = 'eclipvion_calc_templates_v1';

const STARTER_PRESETS = [
  {
    id: 'preset_scalp_20x',
    name: 'Scalp 20x • 10% Margin',
    builtIn: true,
    marketType: 'futures',
    orderType: 'market',
    positionType: 'long',
    leverage: 20,
    walletPercent: 10,
    entryAmount: '100',
  },
  {
    id: 'preset_swing_5x',
    name: 'Swing 5x • 20% Margin',
    builtIn: true,
    marketType: 'futures',
    orderType: 'limit',
    positionType: 'long',
    leverage: 5,
    walletPercent: 20,
    entryAmount: '200',
  },
  {
    id: 'preset_spot_1x',
    name: 'Spot Swing 1x • 25%',
    builtIn: true,
    marketType: 'spot',
    orderType: 'limit',
    positionType: 'long',
    leverage: 1,
    walletPercent: 25,
    entryAmount: '250',
  },
];

function loadCustomTemplates() {
  try {
    const raw = localStorage.getItem(CALC_TEMPLATES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => x && x.id && x.name) : [];
  } catch (e) {
    return [];
  }
}

function extractBackendCalcTemplates(res) {
  if (!res || typeof res !== 'object') return null;
  const prefs = res.preferences || res.data?.preferences || res.data || res;
  let val = null;
  if (Array.isArray(prefs)) {
    const found = prefs.find((item) => item && item.key === 'calcTemplates');
    val = found ? found.value : null;
  } else if (prefs && typeof prefs === 'object' && 'calcTemplates' in prefs) {
    val = prefs.calcTemplates;
  }
  if (typeof val === 'string') {
    try {
      val = JSON.parse(val);
    } catch (e) {
      return null;
    }
  }
  return Array.isArray(val) ? val.filter((x) => x && x.id && x.name) : null;
}

const fmtPrice = (val) => {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return 'Loading…';
  const num = Number(val);
  if (num === 0) return '0.00';
  const abs = Math.abs(num);
  if (abs < 0.01) {
    const leadingZeros = Math.max(0, Math.floor(-Math.log10(abs)));
    const prec = Math.min(leadingZeros + 4, 12);
    return num.toFixed(prec).replace(/0+$/, '');
  }
  if (abs < 1) return num.toFixed(6);
  if (abs < 10) return num.toFixed(4);
  return num.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

const TradingCalculator = ({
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
  calcLeverage = 10,
  setCalcLeverage,
  calcMarketType = 'futures',
  setCalcMarketType,
  onOpenPortfolio,
}) => {
  const {
    availableCoins: streamCoins,
    tickersMap,
    connectionState,
    activeProvider,
    fetchAnalysis,
  } = useMarketStream();

  const availableCoins = propCoins && propCoins.length > 0 ? propCoins : streamCoins;
  const isBackendOnline = Boolean(
    activeProvider && String(activeProvider).toUpperCase().startsWith('BACKEND')
  );

  const [activeTab, setActiveTab] = useState(0);
  const [watchlistQuery, setWatchlistQuery] = useState('');
  const [pivots, setPivots] = useState(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [mobileWatchlistOpen, setMobileWatchlistOpen] = useState(false);

  const [entryPrice, setEntryPrice] = useState(calcEntryPrice || '');
  const [exitPrice, setExitPrice] = useState(calcExitPrice || '');
  const [positionType, setPositionType] = useState(calcPositionType || 'long');
  const [marketType, setMarketType] = useState(calcMarketType || 'futures');
  const [exchangeName, setExchangeName] = useState('binance');
  const [orderType, setOrderType] = useState('limit');
  const [leverage, setLeverage] = useState(calcLeverage || 10);
  const [walletBalance, setWalletBalance] = useState('1000');
  const [entryAmount, setEntryAmount] = useState('250');
  const [walletPercent, setWalletPercent] = useState(25);
  const [hasTokenDiscount, setHasTokenDiscount] = useState(false);
  const [stopLossPrice, setStopLossPrice] = useState(calcStopLossPrice || '');

  // Saved Calculator Risk Templates State
  const [customTemplates, setCustomTemplates] = useState(() => loadCustomTemplates());
  const [activeTemplateId, setActiveTemplateId] = useState(null);
  const [showSaveTemplateInput, setShowSaveTemplateInput] = useState(false);
  const [newTemplateName, setNewTemplateName] = useState('');

  const lastSymbolRef = useRef(null);

  const persistTemplates = useCallback(
    async (nextTemplates) => {
      setCustomTemplates(nextTemplates);
      try {
        localStorage.setItem(CALC_TEMPLATES_KEY, JSON.stringify(nextTemplates));
      } catch (e) {
        // ignore quota errors
      }
      if (isBackendOnline) {
        try {
          await fetch(
            `${PROVIDER_CONFIG.backend.httpBase}/api/v1/sync/preferences/calcTemplates`,
            {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
              body: JSON.stringify({ value: nextTemplates }),
            }
          );
        } catch (err) {
          // standalone fallback already saved in localStorage
        }
      }
    },
    [isBackendOnline]
  );

  // Hydrate saved templates from Backend `/api/v1/sync/preferences` when Backend is active
  useEffect(() => {
    if (!isBackendOnline) return undefined;
    let cancelled = false;

    fetch(`${PROVIDER_CONFIG.backend.httpBase}/api/v1/sync/preferences`, {
      headers: { Accept: 'application/json' },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (cancelled || !json) return;
        const remoteList = extractBackendCalcTemplates(json);
        if (remoteList && remoteList.length > 0) {
          setCustomTemplates(remoteList);
          try {
            localStorage.setItem(CALC_TEMPLATES_KEY, JSON.stringify(remoteList));
          } catch (e) {
            // ignore
          }
        } else {
          const existingLocal = loadCustomTemplates();
          if (existingLocal.length > 0) {
            fetch(`${PROVIDER_CONFIG.backend.httpBase}/api/v1/sync/preferences/calcTemplates`, {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
              body: JSON.stringify({ value: existingLocal }),
            }).catch(() => {});
          }
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [isBackendOnline]);

  useEffect(() => {
    if (calcEntryPrice !== undefined && calcEntryPrice !== entryPrice) setEntryPrice(calcEntryPrice);
    if (calcExitPrice !== undefined && calcExitPrice !== exitPrice) setExitPrice(calcExitPrice);
    if (calcStopLossPrice !== undefined && calcStopLossPrice !== stopLossPrice) {
      setStopLossPrice(calcStopLossPrice);
    }
    if (calcPositionType && calcPositionType !== positionType) setPositionType(calcPositionType);
    if (calcMarketType && calcMarketType !== marketType) setMarketType(calcMarketType);
    if (calcLeverage && calcLeverage !== leverage) setLeverage(calcLeverage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    calcEntryPrice,
    calcExitPrice,
    calcStopLossPrice,
    calcPositionType,
    calcMarketType,
    calcLeverage,
  ]);

  useEffect(() => {
    if (setCalcEntryPrice && entryPrice !== calcEntryPrice) setCalcEntryPrice(entryPrice);
    if (setCalcExitPrice && exitPrice !== calcExitPrice) setCalcExitPrice(exitPrice);
    if (setCalcStopLossPrice && stopLossPrice !== calcStopLossPrice) {
      setCalcStopLossPrice(stopLossPrice);
    }
    if (setCalcPositionType && positionType !== calcPositionType) setCalcPositionType(positionType);
    if (setCalcLeverage && leverage !== calcLeverage) setCalcLeverage(leverage);
    if (setCalcMarketType && marketType !== calcMarketType) setCalcMarketType(marketType);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entryPrice, exitPrice, stopLossPrice, positionType, leverage, marketType]);

  const activeSymbol = selectedCoin
    ? selectedCoin.symbol
    : coinSel
    ? `${coinSel}USDT`
    : 'BTCUSDT';

  const baseAsset = selectedCoin ? selectedCoin.baseAsset : coinSel || 'BTC';
  const coinData = tickersMap[activeSymbol] || null;
  const isConnecting = connectionState === 'CONNECTING' || connectionState === 'RECONNECTING';

  // Sync entry price when user switches symbols or when initial stream price arrives
  useEffect(() => {
    const symbolChanged =
      lastSymbolRef.current !== null && lastSymbolRef.current !== activeSymbol;
    if (symbolChanged) {
      lastSymbolRef.current = activeSymbol;
      if (coinData && coinData.price > 0) {
        setEntryPrice(String(coinData.price));
      } else {
        setEntryPrice('');
      }
      setExitPrice('');
      setStopLossPrice('');
      return;
    }

    if (lastSymbolRef.current === null) {
      lastSymbolRef.current = activeSymbol;
    }

    if (coinData && coinData.price > 0) {
      setEntryPrice((prev) => prev || String(coinData.price));
    }
  }, [activeSymbol, coinData]);

  // Load real closed-candle Classic Pivots for the top reference strip
  useEffect(() => {
    let active = true;
    setPivots(null);
    fetchAnalysis(activeSymbol, '1h', false)
      .then((res) => {
        if (active && res?.pivots) {
          setPivots(res.pivots);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [activeSymbol, fetchAnalysis]);

  const handleManualSync = () => {
    setIsRefreshing(true);
    if (coinData && coinData.price > 0) {
      setEntryPrice(String(coinData.price));
    }
    fetchAnalysis(activeSymbol, '1h', false, true)
      .then((res) => {
        if (res?.pivots) setPivots(res.pivots);
      })
      .catch(() => {})
      .finally(() => {
        setTimeout(() => setIsRefreshing(false), 350);
      });
  };

  const handleApplyTemplate = (tpl) => {
    if (!tpl) return;
    setActiveTemplateId(tpl.id);
    const nextMarket = tpl.marketType === 'spot' ? 'spot' : 'futures';
    const nextLev = nextMarket === 'spot' ? 1 : Math.max(1, Number(tpl.leverage) || 1);
    const nextSide = nextMarket === 'spot' ? 'long' : tpl.positionType || 'long';
    const nextOrder = tpl.orderType === 'market' ? 'market' : 'limit';
    const nextPct = Math.min(100, Math.max(1, Number(tpl.walletPercent) || 20));

    setMarketType(nextMarket);
    setLeverage(nextLev);
    setPositionType(nextSide);
    setOrderType(nextOrder);
    setWalletPercent(nextPct);

    const bal = parseFloat(walletBalance);
    if (Number.isFinite(bal) && bal > 0) {
      setEntryAmount(((bal * nextPct) / 100).toFixed(2));
    } else if (tpl.entryAmount) {
      setEntryAmount(String(tpl.entryAmount));
    }

    if (nextOrder === 'market' && coinData?.price > 0) {
      setEntryPrice(String(coinData.price));
    }
    if (activeTab !== 0) {
      setActiveTab(0);
    }
  };

  const handleSaveCurrentSetup = (e) => {
    if (e) e.preventDefault();
    const defaultLabel = `${
      marketType === 'spot' ? 'Spot 1x' : `${leverage}x ${positionType.toUpperCase()}`
    } • ${walletPercent}%`;
    const cleanName = String(newTemplateName || '').trim() || defaultLabel;
    const item = {
      id: `tpl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: cleanName.slice(0, 36),
      marketType,
      orderType,
      positionType,
      leverage: marketType === 'spot' ? 1 : leverage,
      walletPercent,
      entryAmount,
    };
    const next = [item, ...customTemplates].slice(0, 12);
    persistTemplates(next);
    setActiveTemplateId(item.id);
    setNewTemplateName('');
    setShowSaveTemplateInput(false);
  };

  const handleDeleteCustomTemplate = (tplId) => {
    const next = customTemplates.filter((t) => t.id !== tplId);
    persistTemplates(next);
    if (activeTemplateId === tplId) setActiveTemplateId(null);
  };

  const TABS = [
    { label: 'PnL & Futures', icon: <BoltIcon sx={{ fontSize: 15 }} /> },
    { label: 'Risk & Position', icon: <ShieldIcon sx={{ fontSize: 15 }} /> },
    { label: 'Target Exit Price', icon: <TrackChangesIcon sx={{ fontSize: 15 }} /> },
    { label: 'DCA Grid Averager', icon: <LayersIcon sx={{ fontSize: 15 }} /> },
    { label: 'Compound Growth', icon: <AutoGraphIcon sx={{ fontSize: 15 }} /> },
    { label: 'Scaling Targets', icon: <TrackChangesIcon sx={{ fontSize: 15 }} /> },
  ];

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
        const changePct = ticker ? ticker.priceChangePercent : null;
        const isPos = changePct >= 0;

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
                  fontFamily: "'JetBrains Mono', monospace",
                  fontWeight: 700,
                  fontSize: '0.76rem',
                  color: '#f8fafc',
                }}
              >
                {priceVal !== null ? `$${fmtPrice(priceVal)}` : isConnecting ? 'Loading…' : 'Unavailable'}
              </Typography>
              {changePct !== null && (
                <Typography
                  sx={{
                    fontFamily: "'Space Grotesk', sans-serif",
                    fontWeight: 700,
                    fontSize: '0.66rem',
                    color: isPos ? NEON_GREEN : NEON_RED,
                  }}
                >
                  {isPos ? '+' : ''}
                  {changePct.toFixed(2)}%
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
              {baseAsset}/USDT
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
                ${fmtPrice(coinData.price)}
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

      {/* ── DESKTOP WATCHLIST SIDEBAR (md+) ── */}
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

      {/* ── RIGHT PANEL ── */}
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
          {/* Mobile Tab Select (< sm) */}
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
                  {t.icon} {t.label}
                </MenuItem>
              ))}
            </Select>
          </FormControl>

          {/* Desktop/Tablet Scrollable Tabs (sm+) */}
          <Box
            sx={{
              display: { xs: 'none', sm: 'flex' },
              alignItems: 'center',
              gap: 1,
              minWidth: 0,
              flex: 1,
              overflow: 'hidden',
            }}
          >
            <BoltIcon sx={{ fontSize: 18, color: NEON_GREEN, flexShrink: 0 }} />
            <Tabs
              value={activeTab}
              onChange={(_, v) => setActiveTab(v)}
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

          {/* Right: Live Price Capsule + Sync Entry (md+) */}
          <Box sx={{ display: { xs: 'none', md: 'flex' }, alignItems: 'center', gap: 1, flexShrink: 0 }}>
            <Box
              sx={{
                px: 1,
                height: '28px',
                display: 'flex',
                alignItems: 'center',
                borderRadius: '6px',
                bgcolor: 'rgba(57, 255, 20, 0.08)',
                border: '1px solid rgba(57, 255, 20, 0.2)',
                fontFamily: "'Space Grotesk', sans-serif",
                fontSize: '0.74rem',
                fontWeight: 700,
                color: NEON_GREEN,
              }}
            >
              {baseAsset}/USDT
            </Box>

            {coinData && (
              <Box
                sx={{
                  px: 1,
                  height: '28px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 0.6,
                  borderRadius: '6px',
                  bgcolor:
                    coinData.priceChangePercent >= 0
                      ? 'rgba(57, 255, 20, 0.06)'
                      : 'rgba(255, 61, 0, 0.08)',
                  border: `1px solid ${
                    coinData.priceChangePercent >= 0
                      ? 'rgba(57, 255, 20, 0.25)'
                      : 'rgba(255, 61, 0, 0.25)'
                  }`,
                }}
              >
                <Typography
                  sx={{
                    fontFamily: "'JetBrains Mono', monospace",
                    fontSize: '0.76rem',
                    fontWeight: 700,
                    color: '#f8fafc',
                  }}
                >
                  ${fmtPrice(coinData.price)}
                </Typography>
                {coinData.priceChangePercent >= 0 ? (
                  <TrendingUpIcon sx={{ fontSize: 12, color: NEON_GREEN }} />
                ) : (
                  <TrendingDownIcon sx={{ fontSize: 12, color: NEON_RED }} />
                )}
                <Typography
                  sx={{
                    fontFamily: "'Space Grotesk', sans-serif",
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    color: coinData.priceChangePercent >= 0 ? NEON_GREEN : NEON_RED,
                  }}
                >
                  {coinData.priceChangePercent >= 0 ? '+' : ''}
                  {coinData.priceChangePercent.toFixed(2)}%
                </Typography>
              </Box>
            )}

            <Tooltip title="Sync Entry to Live Market Price">
              <Button
                size="small"
                onClick={handleManualSync}
                sx={{ minWidth: 28, height: 28, p: 0, color: NEON_GREEN }}
              >
                <RefreshIcon sx={{ fontSize: 16 }} className={isRefreshing ? 'spin-icon' : ''} />
              </Button>
            </Tooltip>
          </Box>
        </Box>

        {/* ── LIVE PRICE TICKER STRIP ── */}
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
              { label: 'Price', value: `$${fmtPrice(coinData.price)}`, color: '#f8fafc' },
              { label: '24h High', value: `$${fmtPrice(coinData.highPrice)}`, color: NEON_GREEN },
              { label: '24h Low', value: `$${fmtPrice(coinData.lowPrice)}`, color: NEON_RED },
              { label: 'Open', value: `$${fmtPrice(coinData.openPrice)}`, color: NEON_CYAN },
              {
                label: 'Volume',
                value: `$${(coinData.quoteVolume / 1e6).toFixed(2)}M`,
                color: '#f8fafc',
              },
              {
                label: 'Pivot (1h)',
                value: pivots ? `$${fmtPrice(pivots.pivot)}` : 'Loading…',
                color: AMBER,
              },
              {
                label: 'Support (S1)',
                value: pivots ? `$${fmtPrice(pivots.s1)}` : 'Loading…',
                color: NEON_GREEN,
              },
              {
                label: 'Resistance (R1)',
                value: pivots ? `$${fmtPrice(pivots.r1)}` : 'Loading…',
                color: NEON_RED,
              },
              {
                label: '24h Change',
                value: `${
                  coinData.priceChangePercent >= 0 ? '+' : ''
                }${coinData.priceChangePercent.toFixed(2)}%`,
                color: coinData.priceChangePercent >= 0 ? NEON_GREEN : NEON_RED,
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
                    textTransform: 'uppercase',
                  }}
                >
                  {item.label}
                </Typography>
                <Typography
                  sx={{
                    fontSize: '0.76rem',
                    color: item.color,
                    fontFamily: "'JetBrains Mono', monospace",
                    fontWeight: 700,
                  }}
                >
                  {item.value}
                </Typography>
              </Box>
            ))}
          </Box>
        )}

        {/* ── SAVED CALCULATOR RISK TEMPLATES BAR ── */}
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 0.75,
            px: { xs: 1.5, sm: 2 },
            py: 0.75,
            borderBottom: '1px solid rgba(255,255,255,0.05)',
            bgcolor: 'rgba(6, 9, 15, 0.85)',
            overflowX: 'auto',
            flexShrink: 0,
            '&::-webkit-scrollbar': { display: 'none' },
          }}
        >
          <Typography
            variant="caption"
            sx={{
              fontFamily: "'Space Grotesk', sans-serif",
              fontWeight: 800,
              fontSize: '0.66rem',
              letterSpacing: '0.6px',
              color: 'rgba(255,255,255,0.45)',
              textTransform: 'uppercase',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 0.4,
              flexShrink: 0,
            }}
          >
            <BookmarkBorderIcon sx={{ fontSize: 14, color: NEON_CYAN }} />
            Templates:
          </Typography>

          {STARTER_PRESETS.map((tpl) => {
            const isSel = activeTemplateId === tpl.id;
            return (
              <Chip
                key={tpl.id}
                size="small"
                label={tpl.name}
                clickable
                onClick={() => handleApplyTemplate(tpl)}
                sx={{
                  height: 23,
                  fontSize: '0.68rem',
                  fontWeight: 700,
                  flexShrink: 0,
                  color: isSel ? '#06090e' : '#e2e8f0',
                  bgcolor: isSel ? NEON_CYAN : 'rgba(255,255,255,0.04)',
                  borderColor: isSel ? NEON_CYAN : 'rgba(255,255,255,0.1)',
                }}
              />
            );
          })}

          {customTemplates.map((tpl) => {
            const isSel = activeTemplateId === tpl.id;
            return (
              <Chip
                key={tpl.id}
                size="small"
                label={tpl.name}
                clickable
                onClick={() => handleApplyTemplate(tpl)}
                onDelete={() => handleDeleteCustomTemplate(tpl.id)}
                sx={{
                  height: 23,
                  fontSize: '0.68rem',
                  fontWeight: 700,
                  flexShrink: 0,
                  color: isSel ? '#06090e' : NEON_GREEN,
                  bgcolor: isSel ? NEON_GREEN : 'rgba(57, 255, 20, 0.08)',
                  borderColor: 'rgba(57, 255, 20, 0.3)',
                  '& .MuiChip-deleteIcon': {
                    color: isSel ? '#06090e' : 'rgba(255,255,255,0.5)',
                    fontSize: 14,
                    '&:hover': { color: '#ff3d00' },
                  },
                }}
              />
            );
          })}

          <Box sx={{ ml: 'auto', display: 'flex', alignItems: 'center', gap: 0.6, flexShrink: 0 }}>
            {showSaveTemplateInput ? (
              <Box
                component="form"
                onSubmit={handleSaveCurrentSetup}
                sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}
              >
                <TextField
                  size="small"
                  placeholder={`${
                    marketType === 'spot' ? 'Spot 1x' : `${leverage}x ${positionType.toUpperCase()}`
                  } • ${walletPercent}%`}
                  value={newTemplateName}
                  onChange={(e) => setNewTemplateName(e.target.value)}
                  sx={{
                    width: 165,
                    '& .MuiOutlinedInput-root': {
                      height: 26,
                      fontSize: '0.72rem',
                      bgcolor: 'rgba(0,0,0,0.45)',
                    },
                  }}
                />
                <Button
                  type="submit"
                  size="small"
                  variant="contained"
                  sx={{ height: 26, minWidth: 50, px: 1, fontSize: '0.68rem' }}
                >
                  Save
                </Button>
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() => setShowSaveTemplateInput(false)}
                  sx={{ height: 26, minWidth: 44, px: 0.8, fontSize: '0.68rem' }}
                >
                  Cancel
                </Button>
              </Box>
            ) : (
              <Chip
                size="small"
                icon={<BookmarkAddIcon sx={{ fontSize: '14px !important', color: '#00e5ff !important' }} />}
                label="Save Current Setup"
                clickable
                onClick={() => setShowSaveTemplateInput(true)}
                sx={{
                  height: 24,
                  fontSize: '0.68rem',
                  fontWeight: 700,
                  color: '#00e5ff',
                  bgcolor: 'rgba(0, 229, 255, 0.08)',
                  borderColor: 'rgba(0, 229, 255, 0.3)',
                }}
              />
            )}
          </Box>
        </Box>

        {/* ── CALCULATOR WORKSPACE ── */}
        <Box
          sx={{
            flex: 1,
            minHeight: 0,
            overflowY: { xs: 'visible', md: 'auto' },
            overflowX: 'hidden',
            p: { xs: 1.5, sm: 2, lg: 2.5 },
          }}
        >
          {activeTab === 0 && (
            <PnlCalculatorTab
              selectedCoin={selectedCoin}
              coinSel={coinSel}
              entryPrice={entryPrice}
              setEntryPrice={setEntryPrice}
              exitPrice={exitPrice}
              setExitPrice={setExitPrice}
              positionType={positionType}
              setPositionType={setPositionType}
              marketType={marketType}
              setMarketType={setMarketType}
              exchangeName={exchangeName}
              setExchangeName={setExchangeName}
              orderType={orderType}
              setOrderType={setOrderType}
              leverage={leverage}
              setLeverage={setLeverage}
              walletBalance={walletBalance}
              setWalletBalance={setWalletBalance}
              entryAmount={entryAmount}
              setEntryAmount={setEntryAmount}
              walletPercent={walletPercent}
              setWalletPercent={setWalletPercent}
              hasTokenDiscount={hasTokenDiscount}
              setHasTokenDiscount={setHasTokenDiscount}
              stopLossPrice={stopLossPrice}
              setStopLossPrice={setStopLossPrice}
              currentPrice={coinData ? coinData.price : null}
              onOpenPortfolio={onOpenPortfolio}
            />
          )}

          {activeTab === 1 && (
            <RiskPositionSizeTab
              selectedCoin={selectedCoin}
              coinSel={coinSel}
              entryPrice={entryPrice}
              setEntryPrice={setEntryPrice}
              stopLossPrice={stopLossPrice}
              setStopLossPrice={setStopLossPrice}
              exitPrice={exitPrice}
              setExitPrice={setExitPrice}
              positionType={positionType}
              setPositionType={setPositionType}
              currentPrice={coinData ? coinData.price : null}
            />
          )}

          {activeTab === 2 && (
            <TargetPriceTab
              selectedCoin={selectedCoin}
              coinSel={coinSel}
              entryPrice={entryPrice}
              setEntryPrice={setEntryPrice}
              positionType={positionType}
              setPositionType={setPositionType}
              currentPrice={coinData ? coinData.price : null}
            />
          )}

          {activeTab === 3 && (
            <DcaCalculatorTab
              selectedCoin={selectedCoin}
              coinSel={coinSel}
              currentPrice={coinData ? coinData.price : null}
            />
          )}

          {activeTab === 4 && <CompoundGrowthTab />}

          {activeTab === 5 && (
            <ScaleOutCalculatorTab
              selectedCoin={selectedCoin}
              coinSel={coinSel}
              currentPrice={coinData ? coinData.price : null}
              entryPrice={entryPrice}
              setEntryPrice={setEntryPrice}
              positionType={positionType}
              setPositionType={setPositionType}
            />
          )}
        </Box>
      </Box>
    </Box>
  );
};

export default TradingCalculator;
