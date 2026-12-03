import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Box,
  Typography,
  Button,
  TextField,
  Autocomplete,
  ToggleButtonGroup,
  ToggleButton,
  Slider,
  Chip,
  Tabs,
  Tab,
  Table,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
  Alert,
  Tooltip,
  IconButton,
  Divider,
} from '@mui/material';
import AccountBalanceWalletIcon from '@mui/icons-material/AccountBalanceWallet';
import ScienceIcon from '@mui/icons-material/Science';
import StorageIcon from '@mui/icons-material/Storage';
import CloudSyncIcon from '@mui/icons-material/CloudSync';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import AddCardIcon from '@mui/icons-material/AddCard';
import TuneIcon from '@mui/icons-material/Tune';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import TrendingDownIcon from '@mui/icons-material/TrendingDown';
import EditIcon from '@mui/icons-material/Edit';
import CheckIcon from '@mui/icons-material/Check';
import CloseIcon from '@mui/icons-material/Close';
import DownloadIcon from '@mui/icons-material/Download';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdf';
import VerifiedUserIcon from '@mui/icons-material/VerifiedUser';
import PersonAddAlt1Icon from '@mui/icons-material/PersonAddAlt1';
import ShowChartIcon from '@mui/icons-material/ShowChart';
import ImageIcon from '@mui/icons-material/Image';
import { useMarketStream } from '../../context/MarketStreamContext';
import { useAuth } from '../../context/AuthContext';
import { usePaperTrading } from '../../context/PaperTradingContext';
import {
  roundPrice,
  roundQuantity,
  validateOrderFilters,
  calculatePaperPositionMetrics,
} from '../../utils/exchangeFilters';
import { DEFAULT_FEES } from '../../services/storage';
import { exportTradeCardPng } from '../../utils/shareCardExporter';
import { exportAccountReport } from '../../utils/accountReportExporter';
import './PortfolioView.css';

function formatUsd(val, decimals = 2) {
  const num = Number(val);
  if (!Number.isFinite(num)) return '$0.00';
  const sign = num < 0 ? '-' : '';
  return `${sign}$${Math.abs(num).toLocaleString(undefined, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

function formatSmartPrice(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return '—';
  if (num < 0.001) return `$${num.toFixed(8).replace(/0+$/, '')}`;
  if (num < 1) return `$${num.toFixed(6).replace(/0+$/, '').replace(/\.$/, '.00')}`;
  if (num < 10) return `$${num.toFixed(4)}`;
  return `$${num.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatQty(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return '0';
  if (num >= 1000) return num.toLocaleString(undefined, { maximumFractionDigits: 2 });
  return Number(num.toFixed(6)).toString();
}

function formatDateTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString([], {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function triggerFileDownload(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// ─── Interactive Real SVG Equity Curve Chart ─────────────────────────────────
function EquityCurveChart({ equityCurve, initialBalance }) {
  const [hoverIdx, setHoverIdx] = useState(null);
  const svgRef = useRef(null);

  const points = useMemo(() => {
    const raw = Array.isArray(equityCurve) ? equityCurve : [];
    const valid = raw.filter((p) => p && Number.isFinite(Number(p.totalEquityUsdt)));
    if (valid.length >= 2) return valid;
    const base = Number(initialBalance) || 10000;
    return [
      { timestamp: Date.now() - 60000, totalEquityUsdt: base, balanceUsdt: base, unrealizedPnlUsdt: 0, event: 'INIT' },
      { timestamp: Date.now(), totalEquityUsdt: base, balanceUsdt: base, unrealizedPnlUsdt: 0, event: 'LIVE' },
    ];
  }, [equityCurve, initialBalance]);

  const chart = useMemo(() => {
    const width = 760;
    const height = 210;
    const padLeft = 64;
    const padRight = 18;
    const padTop = 18;
    const padBottom = 28;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    const values = points.map((p) => Number(p.totalEquityUsdt));
    const baseVal = Number(initialBalance) || values[0] || 10000;
    const rawMin = Math.min(...values, baseVal);
    const rawMax = Math.max(...values, baseVal);
    const margin = Math.max((rawMax - rawMin) * 0.14, baseVal * 0.005, 5);
    const minY = Math.max(0, rawMin - margin);
    const maxY = rawMax + margin;
    const spanY = Math.max(1, maxY - minY);

    const toY = (v) => padTop + (1 - (v - minY) / spanY) * plotH;
    const toX = (i) =>
      points.length > 1 ? padLeft + (i / (points.length - 1)) * plotW : padLeft + plotW / 2;

    const coords = points.map((p, i) => ({
      x: Number(toX(i).toFixed(2)),
      y: Number(toY(Number(p.totalEquityUsdt)).toFixed(2)),
      point: p,
    }));

    const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x} ${c.y}`).join(' ');
    const areaPath = `${linePath} L ${coords[coords.length - 1].x} ${padTop + plotH} L ${
      coords[0].x
    } ${padTop + plotH} Z`;
    const baselineY = Number(toY(baseVal).toFixed(2));
    const latestVal = values[values.length - 1] ?? baseVal;
    const isPositive = latestVal >= baseVal;

    return {
      width,
      height,
      padLeft,
      padRight,
      padTop,
      plotW,
      plotH,
      minY,
      maxY,
      midY: (minY + maxY) / 2,
      coords,
      linePath,
      areaPath,
      baselineY,
      isPositive,
      strokeColor: isPositive ? '#00e676' : '#ff3d00',
    };
  }, [points, initialBalance]);

  const handlePointerMove = (e) => {
    if (!svgRef.current || chart.coords.length === 0) return;
    const rect = svgRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const relX = ((e.clientX - rect.left) / rect.width) * chart.width;
    const clamped = Math.max(chart.padLeft, Math.min(chart.padLeft + chart.plotW, relX));
    const ratio = chart.plotW > 0 ? (clamped - chart.padLeft) / chart.plotW : 0;
    const idx = Math.round(ratio * (chart.coords.length - 1));
    setHoverIdx(Math.max(0, Math.min(chart.coords.length - 1, idx)));
  };

  const hovered = hoverIdx !== null ? chart.coords[hoverIdx] : chart.coords[chart.coords.length - 1];

  return (
    <Box sx={{ width: '100%' }}>
      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 1,
          mb: 1,
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <ShowChartIcon sx={{ fontSize: 18, color: chart.strokeColor }} />
          <Typography
            sx={{
              fontFamily: "'Space Grotesk', sans-serif",
              fontWeight: 800,
              fontSize: '0.84rem',
              letterSpacing: '0.6px',
              textTransform: 'uppercase',
            }}
          >
            Simulated Equity Curve
          </Typography>
          <Chip
            size="small"
            label={`${points.length} snapshots`}
            sx={{ height: 20, fontSize: '0.66rem', color: 'text.secondary' }}
          />
        </Box>

        {hovered && (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
            <Typography variant="caption" className="portfolio-mono" sx={{ color: 'text.secondary' }}>
              {formatDateTime(hovered.point.timestamp)}
            </Typography>
            <Typography
              variant="caption"
              className="portfolio-mono"
              sx={{ fontWeight: 800, color: chart.strokeColor }}
            >
              Equity: {formatUsd(hovered.point.totalEquityUsdt)}
            </Typography>
            <Typography variant="caption" className="portfolio-mono" sx={{ color: 'text.secondary' }}>
              uPnL: {hovered.point.unrealizedPnlUsdt >= 0 ? '+' : ''}
              {formatUsd(hovered.point.unrealizedPnlUsdt)}
            </Typography>
          </Box>
        )}
      </Box>

      <Box
        sx={{
          width: '100%',
          bgcolor: 'rgba(6, 9, 15, 0.65)',
          borderRadius: '10px',
          border: '1px solid rgba(255,255,255,0.05)',
          p: { xs: 0.5, sm: 1 },
        }}
      >
        <svg
          ref={svgRef}
          viewBox={`0 0 ${chart.width} ${chart.height}`}
          preserveAspectRatio="xMidYMid meet"
          width="100%"
          style={{
            display: 'block',
            width: '100%',
            height: 'auto',
            minHeight: '140px',
            maxHeight: '220px',
            touchAction: 'pan-y',
            cursor: 'crosshair',
          }}
          onPointerMove={handlePointerMove}
          onMouseLeave={() => setHoverIdx(null)}
        >
          <defs>
            <linearGradient id="portfolioEquityFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={chart.strokeColor} stopOpacity="0.28" />
              <stop offset="100%" stopColor={chart.strokeColor} stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {/* Horizontal Grid Lines & Y Labels */}
          {[
            { y: chart.padTop, label: formatUsd(chart.maxY, 0) },
            { y: chart.padTop + chart.plotH / 2, label: formatUsd(chart.midY, 0) },
            { y: chart.padTop + chart.plotH, label: formatUsd(chart.minY, 0) },
          ].map((g, idx) => (
            <g key={idx}>
              <line
                x1={chart.padLeft}
                y1={g.y}
                x2={chart.padLeft + chart.plotW}
                y2={g.y}
                stroke="rgba(255,255,255,0.05)"
                strokeWidth="1"
              />
              <text
                x={chart.padLeft - 8}
                y={g.y + 4}
                textAnchor="end"
                fill="#64748b"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                {g.label}
              </text>
            </g>
          ))}

          {/* Initial Balance Reference Line */}
          <line
            x1={chart.padLeft}
            y1={chart.baselineY}
            x2={chart.padLeft + chart.plotW}
            y2={chart.baselineY}
            stroke="rgba(0, 229, 255, 0.35)"
            strokeDasharray="4 4"
            strokeWidth="1"
          />

          {/* Equity Area & Stroke */}
          <path d={chart.areaPath} fill="url(#portfolioEquityFill)" />
          <path
            d={chart.linePath}
            fill="none"
            stroke={chart.strokeColor}
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Hover Crosshair & Active Point */}
          {hovered && (
            <g>
              <line
                x1={hovered.x}
                y1={chart.padTop}
                x2={hovered.x}
                y2={chart.padTop + chart.plotH}
                stroke="rgba(255,255,255,0.18)"
                strokeDasharray="3 3"
                strokeWidth="1"
              />
              <circle
                cx={hovered.x}
                cy={hovered.y}
                r="4.2"
                fill={chart.strokeColor}
                stroke="#08090d"
                strokeWidth="1.5"
              />
            </g>
          )}

          {/* Start / End Time Axis Labels */}
          <text
            x={chart.padLeft}
            y={chart.height - 6}
            textAnchor="start"
            fill="#64748b"
            fontSize="10"
            fontFamily="JetBrains Mono, monospace"
          >
            {formatDateTime(points[0]?.timestamp)}
          </text>
          <text
            x={chart.padLeft + chart.plotW}
            y={chart.height - 6}
            textAnchor="end"
            fill="#64748b"
            fontSize="10"
            fontFamily="JetBrains Mono, monospace"
          >
            Live Now
          </text>
        </svg>
      </Box>
    </Box>
  );
}

// ─── Main PortfolioView Component ────────────────────────────────────────────
function PortfolioView({
  selectedCoin,
  coinSel,
  availableCoins: propCoins,
  onCoinSelect,
  onCoinSelChange,
  onOpenChart,
}) {
  const { tickersMap, availableCoins: streamCoins, activeProvider } = useMarketStream();
  const { user: authUser, isAuthenticated, openAuthModal } = useAuth();
  const [reportRange, setReportRange] = useState('all');
  const {
    storageMode,
    isSyncing,
    hasLocalDataToSync,
    wallet,
    openPositions,
    openOrders,
    trades,
    orderHistory,
    equityCurve,
    stats,
    coinsBySymbol,
    placePaperOrder,
    cancelPaperOrder,
    updatePositionTpSl,
    closePaperPosition,
    resetPaperWallet,
    topUpPaperWallet,
    updatePaperFees,
    syncLocalToBackend,
  } = usePaperTrading();

  const coins = useMemo(
    () => (propCoins && propCoins.length > 0 ? propCoins : streamCoins || []),
    [propCoins, streamCoins]
  );

  // Header control panels: 'reset' | 'topup' | 'fees' | null
  const [activeControlPanel, setActiveControlPanel] = useState(null);
  const [resetAmountInput, setResetAmountInput] = useState('10000');
  const [topUpAmountInput, setTopUpAmountInput] = useState('5000');
  const [spotFeePctInput, setSpotFeePctInput] = useState('0.10');
  const [makerFeePctInput, setMakerFeePctInput] = useState('0.02');
  const [takerFeePctInput, setTakerFeePctInput] = useState('0.05');
  const [walletActionError, setWalletActionError] = useState('');
  const [walletActionBusy, setWalletActionBusy] = useState(false);

  useEffect(() => {
    if (wallet) {
      setSpotFeePctInput(((wallet.spotFeeRate ?? DEFAULT_FEES.spotFeeRate) * 100).toFixed(3).replace(/0+$/, '').replace(/\.$/, '.00'));
      setMakerFeePctInput(((wallet.futuresMakerFeeRate ?? DEFAULT_FEES.futuresMakerFeeRate) * 100).toFixed(3).replace(/0+$/, '').replace(/\.$/, '.00'));
      setTakerFeePctInput(((wallet.futuresTakerFeeRate ?? DEFAULT_FEES.futuresTakerFeeRate) * 100).toFixed(3).replace(/0+$/, '').replace(/\.$/, '.00'));
    }
  }, [wallet]);

  useEffect(() => {
    const onCommand = (e) => {
      if (e?.detail?.action === 'open-reset-wallet') {
        setWalletActionError('');
        setActiveControlPanel('reset');
      }
    };
    window.addEventListener('eclipvion:command', onCommand);
    return () => window.removeEventListener('eclipvion:command', onCommand);
  }, []);

  // Order Ticket State
  const activeCoinObj = useMemo(() => {
    if (selectedCoin && selectedCoin.symbol) {
      return coins.find((c) => c.symbol === selectedCoin.symbol) || selectedCoin;
    }
    const targetSym = coinSel ? `${coinSel}USDT` : 'BTCUSDT';
    return (
      coins.find((c) => c.symbol === targetSym) ||
      coins[0] || {
        symbol: 'BTCUSDT',
        baseAsset: 'BTC',
        quoteAsset: 'USDT',
        tickSize: '0.01',
        stepSize: '0.00001',
        minQty: '0.00001',
        minNotional: '5',
      }
    );
  }, [selectedCoin, coinSel, coins]);

  const [marketType, setMarketType] = useState('futures'); // 'spot' | 'futures'
  const [side, setSide] = useState('long'); // 'long' | 'short'
  const [orderType, setOrderType] = useState('market'); // 'market' | 'limit'
  const [leverage, setLeverage] = useState(10);
  const [limitPriceInput, setLimitPriceInput] = useState('');
  const [marginInput, setMarginInput] = useState('250');
  const [qtyInput, setQtyInput] = useState('');
  const [sizingMode, setSizingMode] = useState('margin'); // 'margin' | 'qty'
  const [allocPercent, setAllocPercent] = useState(null);
  const [tpInput, setTpInput] = useState('');
  const [slInput, setSlInput] = useState('');
  const [ticketError, setTicketError] = useState('');
  const [submittingOrder, setSubmittingOrder] = useState(false);

  // Active Book & Journal Tabs
  const [positionsTab, setPositionsTab] = useState(0); // 0=Positions, 1=Limit Orders
  const [journalTab, setJournalTab] = useState(0); // 0=Trades, 1=Order History

  // Inline TP/SL Editor for Open Positions
  const [editingPosId, setEditingPosId] = useState(null);
  const [editTpVal, setEditTpVal] = useState('');
  const [editSlVal, setEditSlVal] = useState('');
  const [posActionError, setPosActionError] = useState('');
  const [busyPositionId, setBusyPositionId] = useState(null);

  const activeSymbol = activeCoinObj.symbol;
  const baseAsset = activeCoinObj.baseAsset || activeSymbol.replace(/USDT$/, '');
  const coinFilters = coinsBySymbol.get(activeSymbol) || activeCoinObj;
  const liveTicker = tickersMap[activeSymbol] || null;
  const liveMarkPrice = liveTicker?.price || 0;

  const effectiveLev = marketType === 'futures' ? leverage : 1;
  const effectivePrice = useMemo(() => {
    if (orderType === 'limit') {
      const p = Number(limitPriceInput);
      return Number.isFinite(p) && p > 0 ? roundPrice(p, coinFilters.tickSize) : 0;
    }
    return liveMarkPrice > 0 ? roundPrice(liveMarkPrice, coinFilters.tickSize) : 0;
  }, [orderType, limitPriceInput, liveMarkPrice, coinFilters.tickSize]);

  // Seed limit price when switching symbol or toggling to Limit order
  useEffect(() => {
    if (orderType === 'limit' && !limitPriceInput && liveMarkPrice > 0) {
      setLimitPriceInput(String(roundPrice(liveMarkPrice, coinFilters.tickSize)));
    }
  }, [orderType, liveMarkPrice, limitPriceInput, coinFilters.tickSize]);

  // Keep synchronized quantity when sizing by margin
  useEffect(() => {
    if (sizingMode !== 'margin') return;
    const m = Number(marginInput);
    if (!Number.isFinite(m) || m <= 0 || effectivePrice <= 0) {
      setQtyInput('');
      return;
    }
    const rawQ = (m * effectiveLev) / effectivePrice;
    const cleanQ = roundQuantity(rawQ, coinFilters.stepSize);
    setQtyInput(cleanQ > 0 ? String(cleanQ) : '');
  }, [marginInput, effectiveLev, effectivePrice, sizingMode, coinFilters.stepSize]);

  const handleSelectBalancePct = (pct) => {
    setAllocPercent(pct);
    setSizingMode('margin');
    setTicketError('');
    const avail = Number(wallet?.availableBalanceUsdt || 0);
    if (avail <= 0) {
      setMarginInput('0');
      return;
    }
    const feeRate =
      marketType === 'spot'
        ? wallet.spotFeeRate
        : orderType === 'limit'
        ? wallet.futuresMakerFeeRate
        : wallet.futuresTakerFeeRate;
    // Size margin so margin + entryFee <= availableBalanceUsdt * (pct/100)
    const maxSafeMargin = avail / (1 + effectiveLev * feeRate);
    const chosen = Math.max(0, (maxSafeMargin * pct) / 100);
    setMarginInput(chosen.toFixed(2));
  };

  const handleMarginTextChange = (val) => {
    const clean = val.replace(/[^0-9.]/g, '');
    setSizingMode('margin');
    setAllocPercent(null);
    setTicketError('');
    setMarginInput(clean);
  };

  const handleQtyTextChange = (val) => {
    const clean = val.replace(/[^0-9.]/g, '');
    setSizingMode('qty');
    setAllocPercent(null);
    setTicketError('');
    setQtyInput(clean);
    const q = Number(clean);
    if (Number.isFinite(q) && q > 0 && effectivePrice > 0) {
      const m = (q * effectivePrice) / effectiveLev;
      setMarginInput(m.toFixed(2));
    } else {
      setMarginInput('');
    }
  };

  const setQuickLimitOffset = (offsetPct) => {
    if (liveMarkPrice <= 0) return;
    const next = roundPrice(liveMarkPrice * (1 + offsetPct / 100), coinFilters.tickSize);
    setLimitPriceInput(String(next));
  };

  const setQuickTpPct = (gainPct) => {
    const ref = effectivePrice || liveMarkPrice;
    if (ref <= 0) return;
    const raw = side === 'long' ? ref * (1 + gainPct / 100) : ref * (1 - gainPct / 100);
    setTpInput(String(roundPrice(raw, coinFilters.tickSize)));
  };

  const setQuickSlPct = (lossPct) => {
    const ref = effectivePrice || liveMarkPrice;
    if (ref <= 0) return;
    const raw = side === 'long' ? ref * (1 - lossPct / 100) : ref * (1 + lossPct / 100);
    setSlInput(String(roundPrice(raw, coinFilters.tickSize)));
  };

  // Real-Time Order Validation & Preview
  const orderPreview = useMemo(() => {
    if (orderType === 'market' && liveMarkPrice <= 0) {
      return {
        valid: false,
        reason: `Waiting for real incoming ${activeSymbol} price from exchange stream…`,
        notional: 0,
        marginReq: 0,
        estFee: 0,
        liqPrice: null,
        cleanQty: 0,
      };
    }

    if (effectivePrice <= 0) {
      return {
        valid: false,
        reason: 'Enter a valid Limit Price above $0',
        notional: 0,
        marginReq: 0,
        estFee: 0,
        liqPrice: null,
        cleanQty: 0,
      };
    }

    const rawQ =
      sizingMode === 'qty'
        ? Number(qtyInput || 0)
        : (Number(marginInput || 0) * effectiveLev) / effectivePrice;

    const filterCheck = validateOrderFilters(effectivePrice, rawQ, coinFilters);
    const feeRate =
      marketType === 'spot'
        ? wallet.spotFeeRate
        : orderType === 'limit'
        ? wallet.futuresMakerFeeRate
        : wallet.futuresTakerFeeRate;

    const notional = filterCheck.notional;
    const marginReq = effectiveLev > 0 ? notional / effectiveLev : notional;
    const estFee = notional * feeRate;
    const totalReq = marginReq + estFee;

    const posMetrics = calculatePaperPositionMetrics({
      side,
      marketType,
      entryPrice: filterCheck.cleanPrice,
      markPrice: filterCheck.cleanPrice,
      quantity: filterCheck.cleanQty,
      leverage: effectiveLev,
    });

    if (!filterCheck.valid) {
      return {
        valid: false,
        reason: filterCheck.reason,
        notional,
        marginReq,
        estFee,
        liqPrice: posMetrics.liquidationPrice,
        cleanQty: filterCheck.cleanQty,
      };
    }

    if (totalReq > (wallet?.availableBalanceUsdt || 0) + 0.0001) {
      return {
        valid: false,
        reason: `Insufficient available balance (${formatUsd(wallet?.availableBalanceUsdt)} < ${formatUsd(totalReq)} incl. fee)`,
        notional,
        marginReq,
        estFee,
        liqPrice: posMetrics.liquidationPrice,
        cleanQty: filterCheck.cleanQty,
      };
    }

    const tpNum = Number(tpInput);
    if (tpInput && Number.isFinite(tpNum) && tpNum > 0) {
      if (side === 'long' && tpNum <= filterCheck.cleanPrice) {
        return {
          valid: false,
          reason: 'Take Profit must be above entry price for LONG',
          notional,
          marginReq,
          estFee,
          liqPrice: posMetrics.liquidationPrice,
          cleanQty: filterCheck.cleanQty,
        };
      }
      if (side === 'short' && tpNum >= filterCheck.cleanPrice) {
        return {
          valid: false,
          reason: 'Take Profit must be below entry price for SHORT',
          notional,
          marginReq,
          estFee,
          liqPrice: posMetrics.liquidationPrice,
          cleanQty: filterCheck.cleanQty,
        };
      }
    }

    const slNum = Number(slInput);
    if (slInput && Number.isFinite(slNum) && slNum > 0) {
      if (side === 'long' && slNum >= filterCheck.cleanPrice) {
        return {
          valid: false,
          reason: 'Stop Loss must be below entry price for LONG',
          notional,
          marginReq,
          estFee,
          liqPrice: posMetrics.liquidationPrice,
          cleanQty: filterCheck.cleanQty,
        };
      }
      if (side === 'short' && slNum <= filterCheck.cleanPrice) {
        return {
          valid: false,
          reason: 'Stop Loss must be above entry price for SHORT',
          notional,
          marginReq,
          estFee,
          liqPrice: posMetrics.liquidationPrice,
          cleanQty: filterCheck.cleanQty,
        };
      }
      if (posMetrics.liquidationPrice) {
        if (side === 'long' && slNum <= posMetrics.liquidationPrice) {
          return {
            valid: false,
            reason: `Stop Loss must stay above liquidation (${formatSmartPrice(posMetrics.liquidationPrice)})`,
            notional,
            marginReq,
            estFee,
            liqPrice: posMetrics.liquidationPrice,
            cleanQty: filterCheck.cleanQty,
          };
        }
        if (side === 'short' && slNum >= posMetrics.liquidationPrice) {
          return {
            valid: false,
            reason: `Stop Loss must stay below liquidation (${formatSmartPrice(posMetrics.liquidationPrice)})`,
            notional,
            marginReq,
            estFee,
            liqPrice: posMetrics.liquidationPrice,
            cleanQty: filterCheck.cleanQty,
          };
        }
      }
    }

    return {
      valid: true,
      reason: null,
      notional,
      marginReq,
      estFee,
      liqPrice: posMetrics.liquidationPrice,
      cleanQty: filterCheck.cleanQty,
    };
  }, [
    orderType,
    liveMarkPrice,
    activeSymbol,
    effectivePrice,
    sizingMode,
    qtyInput,
    marginInput,
    effectiveLev,
    coinFilters,
    marketType,
    wallet,
    side,
    tpInput,
    slInput,
  ]);

  const handleSubmitOrder = async () => {
    setTicketError('');
    setSubmittingOrder(true);
    try {
      const res = await placePaperOrder({
        symbol: activeSymbol,
        marketType,
        side,
        orderType,
        price: orderType === 'limit' ? Number(limitPriceInput) : liveMarkPrice,
        livePrice: liveMarkPrice,
        quantity: orderPreview.cleanQty,
        marginUsdt: Number(marginInput || orderPreview.marginReq),
        preferMarginSizing: sizingMode === 'margin',
        leverage: effectiveLev,
        tpPrice: tpInput ? Number(tpInput) : null,
        slPrice: slInput ? Number(slInput) : null,
      });
      setTpInput('');
      setSlInput('');
      if (res?.order?.status === 'OPEN') {
        setPositionsTab(1);
      } else {
        setPositionsTab(0);
      }
    } catch (err) {
      setTicketError(err.message || 'Unable to place simulated order');
    } finally {
      setSubmittingOrder(false);
    }
  };

  // Wallet Header Actions
  const handleConfirmReset = async () => {
    setWalletActionError('');
    setWalletActionBusy(true);
    try {
      await resetPaperWallet(Number(resetAmountInput) || 10000);
      setActiveControlPanel(null);
    } catch (err) {
      setWalletActionError(err.message || 'Reset failed');
    } finally {
      setWalletActionBusy(false);
    }
  };

  const handleConfirmTopUp = async () => {
    setWalletActionError('');
    setWalletActionBusy(true);
    try {
      await topUpPaperWallet(Number(topUpAmountInput));
      setActiveControlPanel(null);
    } catch (err) {
      setWalletActionError(err.message || 'Top-up failed');
    } finally {
      setWalletActionBusy(false);
    }
  };

  const handleSaveFees = async () => {
    setWalletActionError('');
    setWalletActionBusy(true);
    try {
      await updatePaperFees({
        spotFeeRate: (Number(spotFeePctInput) || 0) / 100,
        futuresMakerFeeRate: (Number(makerFeePctInput) || 0) / 100,
        futuresTakerFeeRate: (Number(takerFeePctInput) || 0) / 100,
      });
      setActiveControlPanel(null);
    } catch (err) {
      setWalletActionError(err.message || 'Failed to save fee rates');
    } finally {
      setWalletActionBusy(false);
    }
  };

  // Position Actions
  const startEditTpSl = (pos) => {
    setPosActionError('');
    setEditingPosId(pos.id);
    setEditTpVal(pos.tpPrice ? String(pos.tpPrice) : '');
    setEditSlVal(pos.slPrice ? String(pos.slPrice) : '');
  };

  const saveEditTpSl = async (posId) => {
    setPosActionError('');
    setBusyPositionId(posId);
    try {
      await updatePositionTpSl(posId, {
        tpPrice: editTpVal ? Number(editTpVal) : null,
        slPrice: editSlVal ? Number(editSlVal) : null,
      });
      setEditingPosId(null);
    } catch (err) {
      setPosActionError(err.message || 'Failed to update TP/SL');
    } finally {
      setBusyPositionId(null);
    }
  };

  const handleCloseSlice = async (posId, fraction) => {
    setPosActionError('');
    setBusyPositionId(posId);
    try {
      await closePaperPosition(posId, fraction);
    } catch (err) {
      setPosActionError(err.message || 'Failed to close position');
    } finally {
      setBusyPositionId(null);
    }
  };

  // Export CSV & JSON
  const handleExportCsv = () => {
    const dateSlug = new Date().toISOString().slice(0, 10);
    if (journalTab === 1) {
      const headers = [
        'Order ID',
        'Created At',
        'Symbol',
        'Market',
        'Order Type',
        'Side',
        'Leverage',
        'Price',
        'Filled Price',
        'Quantity',
        'Margin USDT',
        'Fee USDT',
        'Status',
      ];
      const rows = orderHistory.map((o) => [
        o.id,
        new Date(o.createdAt).toISOString(),
        o.symbol,
        o.marketType,
        o.orderType,
        o.side,
        o.leverage,
        o.price,
        o.filledPrice ?? '',
        o.quantity,
        o.marginUsdt,
        o.feeUsdt,
        o.status,
      ]);
      const csv = [headers, ...rows]
        .map((r) => r.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','))
        .join('\n');
      triggerFileDownload(`eclipvion-paper-orders-${dateSlug}.csv`, csv, 'text/csv;charset=utf-8;');
      return;
    }

    const headers = [
      'Trade ID',
      'Closed At',
      'Symbol',
      'Market',
      'Side',
      'Leverage',
      'Entry Price',
      'Exit Price',
      'Quantity',
      'Margin USDT',
      'Gross PnL USDT',
      'Fee USDT',
      'Net Realized PnL USDT',
      'ROE %',
      'Close Reason',
    ];
    const rows = trades.map((t) => [
      t.id,
      new Date(t.closedAt).toISOString(),
      t.symbol,
      t.marketType,
      t.side,
      t.leverage,
      t.entryPrice,
      t.exitPrice,
      t.quantity,
      t.marginUsdt,
      t.grossPnlUsdt,
      t.feeUsdt,
      t.realizedPnlUsdt,
      t.roePct,
      t.closeReason,
    ]);
    const csv = [headers, ...rows]
      .map((r) => r.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','))
      .join('\n');
    triggerFileDownload(`eclipvion-paper-trades-${dateSlug}.csv`, csv, 'text/csv;charset=utf-8;');
  };

  const handleExportJson = () => {
    const dateSlug = new Date().toISOString().slice(0, 10);
    const payload = {
      simulator: true,
      storageMode,
      exportedAt: new Date().toISOString(),
      wallet,
      stats,
      openPositions,
      openOrders,
      trades,
      orderHistory,
      equityCurve,
    };
    triggerFileDownload(
      `eclipvion-paper-portfolio-${dateSlug}.json`,
      JSON.stringify(payload, null, 2),
      'application/json'
    );
  };

  const totalReturnUsdt = (wallet?.unrealizedPnlUsdt || 0) + (wallet?.realizedPnlUsdt || 0);
  const totalReturnPct =
    wallet?.initialBalanceUsdt > 0 ? (totalReturnUsdt / wallet.initialBalanceUsdt) * 100 : 0;

  useEffect(() => {
    if (!isAuthenticated) {
      setActiveControlPanel(null);
    }
  }, [isAuthenticated]);

  return (
    <Box className="portfolio-workspace">
      {/* ── 0. POSTER BANNER: TRADE WITH ECLIP — PAPER TRADING ── */}
      <Box
        className="portfolio-glass-card"
        sx={{
          p: { xs: 2, sm: 2.5 },
          background: isAuthenticated
            ? 'linear-gradient(135deg, rgba(0, 229, 255, 0.09) 0%, rgba(0, 230, 118, 0.07) 100%)'
            : 'linear-gradient(135deg, rgba(0, 229, 255, 0.14) 0%, rgba(18, 22, 33, 0.98) 65%, rgba(255, 171, 0, 0.10) 100%)',
          border: isAuthenticated
            ? '1px solid rgba(0, 230, 118, 0.30)'
            : '1px solid rgba(0, 229, 255, 0.38)',
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 2,
        }}
      >
        <Box sx={{ flex: '1 1 320px' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mb: 0.6 }}>
            <Typography
              sx={{
                fontFamily: "'Space Grotesk', sans-serif",
                fontWeight: 900,
                fontSize: { xs: '1.15rem', sm: '1.38rem' },
                letterSpacing: '0.8px',
                background: 'linear-gradient(90deg, #00e5ff 0%, #00e676 100%)',
                WebkitBackgroundClip: 'text',
                WebkitTextFillColor: 'transparent',
              }}
            >
              Trade With Eclip — Paper Trading
            </Typography>
            <Chip
              size="small"
              label={
                isAuthenticated
                  ? `ACTIVE • @${authUser?.username}`
                  : 'INITIAL BALANCE: $0.00 (LOCKED)'
              }
              sx={{
                height: 22,
                fontSize: '0.66rem',
                fontWeight: 800,
                color: isAuthenticated ? '#00e676' : '#ffab00',
                bgcolor: isAuthenticated ? 'rgba(0,230,118,0.14)' : 'rgba(255,171,0,0.14)',
                borderColor: isAuthenticated ? 'rgba(0,230,118,0.38)' : 'rgba(255,171,0,0.4)',
              }}
            />
          </Box>
          <Typography variant="body2" sx={{ color: 'text.secondary', fontSize: '0.85rem' }}>
            {isAuthenticated
              ? `Welcome back, ${
                  authUser?.displayName || authUser?.username
                }! Your personal SQLite Virtual Account is live — Spot/Futures order execution, 24/7 TP/SL triggers, wallet controls, and PDF/CSV statements are active.`
              : 'Your virtual balance stays $0.00 until you create or sign in to your free Virtual Account (6-Digit OTP verification + permanent local SQLite storage). Sign up to unlock your virtual USDT balance, live Spot & Futures execution, and downloadable statements!'}
          </Typography>
        </Box>

        {!isAuthenticated ? (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
            <Button
              variant="contained"
              startIcon={<PersonAddAlt1Icon />}
              onClick={() => openAuthModal('register')}
              sx={{ fontWeight: 800, px: 2 }}
            >
              Create Free Virtual Account
            </Button>
            <Button
              variant="outlined"
              onClick={() => openAuthModal('login')}
              sx={{ fontWeight: 700 }}
            >
              Sign In
            </Button>
          </Box>
        ) : (
          <Button
            size="small"
            variant="outlined"
            startIcon={<VerifiedUserIcon sx={{ color: '#00e676' }} />}
            onClick={() => openAuthModal('profile')}
            sx={{
              borderColor: 'rgba(0, 230, 118, 0.4)',
              color: '#00e676',
              fontWeight: 700,
            }}
          >
            Account &amp; Statements (@{authUser?.username})
          </Button>
        )}
      </Box>

      {/* ── 1. SIMULATOR BANNER & STORAGE / WALLET CONTROLS ── */}
      <Box className="simulator-banner">
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, flexWrap: 'wrap' }}>
          <Box
            sx={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 0.6,
              px: 1.2,
              py: 0.4,
              borderRadius: '99px',
              bgcolor: 'rgba(255, 171, 0, 0.16)',
              border: '1px solid rgba(255, 171, 0, 0.45)',
              color: '#ffab00',
              fontFamily: "'Space Grotesk', sans-serif",
              fontWeight: 800,
              fontSize: '0.72rem',
              letterSpacing: '0.7px',
            }}
          >
            <ScienceIcon sx={{ fontSize: 15 }} />
            PAPER TRADING SIMULATOR (REAL MARKET PRICES)
          </Box>

          {/* Storage Mode Badge */}
          <Tooltip
            title={
              storageMode === 'backend'
                ? 'Connected to local Node/SQLite backend — Limit orders, TP/SL, and liquidations run 24/7 on the server.'
                : 'Standalone Browser Mode — Wallet stored in localStorage and trade history stored in IndexedDB.'
            }
            arrow
          >
            <Box
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 0.6,
                px: 1.1,
                py: 0.35,
                borderRadius: '99px',
                bgcolor:
                  storageMode === 'backend'
                    ? 'rgba(0, 230, 118, 0.12)'
                    : 'rgba(0, 229, 255, 0.1)',
                border: `1px solid ${
                  storageMode === 'backend'
                    ? 'rgba(0, 230, 118, 0.35)'
                    : 'rgba(0, 229, 255, 0.3)'
                }`,
                color: storageMode === 'backend' ? '#00e676' : '#00e5ff',
                fontFamily: "'Space Grotesk', sans-serif",
                fontWeight: 700,
                fontSize: '0.68rem',
                letterSpacing: '0.5px',
              }}
            >
              <StorageIcon sx={{ fontSize: 14 }} />
              {storageMode === 'backend' ? '24/7 SQLITE SERVER' : 'BROWSER INDEXEDDB'}
            </Box>
          </Tooltip>

          {storageMode === 'backend' && (
            <Button
              size="small"
              variant={hasLocalDataToSync ? 'contained' : 'outlined'}
              startIcon={<CloudSyncIcon sx={{ fontSize: 15 }} />}
              disabled={isSyncing}
              onClick={() => syncLocalToBackend().catch((e) => setWalletActionError(e.message))}
              sx={{
                py: 0.35,
                px: 1.25,
                fontSize: '0.72rem',
                borderRadius: '99px',
              }}
            >
              {isSyncing
                ? 'Syncing…'
                : hasLocalDataToSync
                ? 'Sync Local → Server (Data Ready)'
                : 'Sync Local → Server'}
            </Button>
          )}

          <Button
            size="small"
            variant={isAuthenticated ? 'outlined' : 'contained'}
            startIcon={
              isAuthenticated ? (
                <VerifiedUserIcon sx={{ fontSize: 15, color: '#00e676' }} />
              ) : (
                <PersonAddAlt1Icon sx={{ fontSize: 15 }} />
              )
            }
            onClick={() => openAuthModal(isAuthenticated ? 'profile' : 'register')}
            sx={{
              py: 0.35,
              px: 1.35,
              fontSize: '0.72rem',
              borderRadius: '99px',
              ...(isAuthenticated
                ? {
                    borderColor: 'rgba(0, 230, 118, 0.4)',
                    bgcolor: 'rgba(0, 230, 118, 0.08)',
                    color: '#00e676',
                  }
                : {}),
            }}
          >
            {isAuthenticated
              ? `@${authUser?.username} • Verified Account`
              : '+ Create Virtual Account'}
          </Button>
        </Box>

        {/* Wallet Controls: Reset, Top Up, Fee Settings (Enabled when Virtual Account is active) */}
        <Box className="simulator-banner-actions">
          <Button
            size="small"
            disabled={!isAuthenticated}
            variant={activeControlPanel === 'reset' ? 'contained' : 'outlined'}
            startIcon={<RestartAltIcon sx={{ fontSize: 15 }} />}
            onClick={() => {
              setWalletActionError('');
              setActiveControlPanel((p) => (p === 'reset' ? null : 'reset'));
            }}
            sx={{ py: 0.45, px: 1.25, fontSize: '0.74rem' }}
          >
            Reset Wallet
          </Button>
          <Button
            size="small"
            disabled={!isAuthenticated}
            variant={activeControlPanel === 'topup' ? 'contained' : 'outlined'}
            startIcon={<AddCardIcon sx={{ fontSize: 15 }} />}
            onClick={() => {
              setWalletActionError('');
              setActiveControlPanel((p) => (p === 'topup' ? null : 'topup'));
            }}
            sx={{ py: 0.45, px: 1.25, fontSize: '0.74rem' }}
          >
            + Top Up
          </Button>
          <Button
            size="small"
            disabled={!isAuthenticated}
            variant={activeControlPanel === 'fees' ? 'contained' : 'outlined'}
            startIcon={<TuneIcon sx={{ fontSize: 15 }} />}
            onClick={() => {
              setWalletActionError('');
              setActiveControlPanel((p) => (p === 'fees' ? null : 'fees'));
            }}
            sx={{ py: 0.45, px: 1.25, fontSize: '0.74rem' }}
          >
            Fee Settings
          </Button>
        </Box>
      </Box>

      {/* Highlighted Wallet Action Drawer (Reset / Top Up / Fee Schedule) */}
      {Boolean(activeControlPanel) && (
        <Box className="portfolio-glass-card wallet-action-drawer" sx={{ p: { xs: 2, sm: 2.5 } }}>
          {walletActionError && (
            <Alert severity="error" sx={{ mb: 1.5 }} onClose={() => setWalletActionError('')}>
              {walletActionError}
            </Alert>
          )}

          {activeControlPanel === 'reset' && (
            <Box
              sx={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 2,
              }}
            >
              <Box sx={{ minWidth: 220, flex: 1 }}>
                <Typography sx={{ fontWeight: 800, fontSize: '0.95rem', color: '#ffab00' }}>
                  Reset Paper Simulator Wallet &amp; Clear Demo Journal?
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Clears all simulated open positions, pending limit orders, and closed trade history, restoring fresh virtual USDT.
                </Typography>
              </Box>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                {[1000, 5000, 10000, 50000].map((amt) => (
                  <Chip
                    key={`rst_${amt}`}
                    label={`$${amt.toLocaleString()}`}
                    clickable
                    onClick={() => setResetAmountInput(String(amt))}
                    sx={{
                      borderColor:
                        Number(resetAmountInput) === amt ? '#ffab00' : 'rgba(255,255,255,0.12)',
                      color: Number(resetAmountInput) === amt ? '#ffab00' : 'text.secondary',
                    }}
                  />
                ))}
                <TextField
                  size="small"
                  label="Starting Balance (USDT)"
                  value={resetAmountInput}
                  onChange={(e) => setResetAmountInput(e.target.value.replace(/[^0-9.]/g, ''))}
                  sx={{ width: { xs: '100%', sm: 175 } }}
                />
                <Button
                  variant="contained"
                  color="secondary"
                  disabled={walletActionBusy}
                  onClick={handleConfirmReset}
                >
                  Confirm Reset
                </Button>
                <Button variant="outlined" onClick={() => setActiveControlPanel(null)}>
                  Close
                </Button>
              </Box>
            </Box>
          )}

          {activeControlPanel === 'topup' && (
            <Box
              sx={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 2,
              }}
            >
              <Box sx={{ minWidth: 220, flex: 1 }}>
                <Typography sx={{ fontWeight: 800, fontSize: '0.95rem', color: '#00e5ff' }}>
                  Add Virtual USDT Funds (+ Top Up)
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Instantly deposit additional demo USDT into your Paper Trading Simulator balance.
                </Typography>
              </Box>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                {[1000, 5000, 10000, 25000].map((amt) => (
                  <Chip
                    key={amt}
                    label={`+$${amt.toLocaleString()}`}
                    clickable
                    onClick={() => setTopUpAmountInput(String(amt))}
                    sx={{
                      borderColor:
                        Number(topUpAmountInput) === amt ? '#00e5ff' : 'rgba(255,255,255,0.12)',
                      color: Number(topUpAmountInput) === amt ? '#00e5ff' : 'text.secondary',
                      bgcolor:
                        Number(topUpAmountInput) === amt
                          ? 'rgba(0, 229, 255, 0.14)'
                          : 'rgba(255, 255, 255, 0.03)',
                    }}
                  />
                ))}
                <TextField
                  size="small"
                  label="Top-Up USDT"
                  value={topUpAmountInput}
                  onChange={(e) => setTopUpAmountInput(e.target.value.replace(/[^0-9.]/g, ''))}
                  sx={{ width: { xs: '100%', sm: 150 } }}
                />
                <Button
                  variant="contained"
                  disabled={walletActionBusy}
                  onClick={handleConfirmTopUp}
                >
                  + Add Funds
                </Button>
                <Button variant="outlined" onClick={() => setActiveControlPanel(null)}>
                  Close
                </Button>
              </Box>
            </Box>
          )}

          {activeControlPanel === 'fees' && (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              <Box
                sx={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 1.5,
                }}
              >
                <Box>
                  <Typography sx={{ fontWeight: 800, fontSize: '0.95rem', color: '#00e5ff' }}>
                    Simulated Exchange Fee Schedule
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    Trading fees (Spot / Futures Maker / Futures Taker) are deducted on every simulated fill.
                  </Typography>
                </Box>
                <Button
                  size="small"
                  variant="outlined"
                  onClick={() => {
                    setSpotFeePctInput('0.10');
                    setMakerFeePctInput('0.02');
                    setTakerFeePctInput('0.05');
                  }}
                >
                  Restore Binance Defaults
                </Button>
              </Box>

              <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.5 }}>
                <TextField
                  size="small"
                  label="Spot Fee (%)"
                  value={spotFeePctInput}
                  onChange={(e) => setSpotFeePctInput(e.target.value.replace(/[^0-9.]/g, ''))}
                  sx={{ width: { xs: '100%', sm: 145 } }}
                />
                <TextField
                  size="small"
                  label="Futures Maker (%)"
                  value={makerFeePctInput}
                  onChange={(e) => setMakerFeePctInput(e.target.value.replace(/[^0-9.]/g, ''))}
                  sx={{ width: { xs: '100%', sm: 165 } }}
                />
                <TextField
                  size="small"
                  label="Futures Taker (%)"
                  value={takerFeePctInput}
                  onChange={(e) => setTakerFeePctInput(e.target.value.replace(/[^0-9.]/g, ''))}
                  sx={{ width: { xs: '100%', sm: 165 } }}
                />
                <Button variant="contained" disabled={walletActionBusy} onClick={handleSaveFees}>
                  Save Fee Schedule
                </Button>
                <Button variant="outlined" onClick={() => setActiveControlPanel(null)}>
                  Close
                </Button>
              </Box>
            </Box>
          )}
        </Box>
      )}

      {/* ── 2. WALLET SUMMARY KPI CARDS ── */}
      <Box className="portfolio-kpi-grid">
        <Box className="portfolio-glass-card" sx={{ p: 1.75 }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 700 }}>
              TOTAL VIRTUAL EQUITY
            </Typography>
            <AccountBalanceWalletIcon sx={{ fontSize: 16, color: '#00e5ff' }} />
          </Box>
          <Typography
            className="portfolio-mono"
            sx={{ fontSize: '1.32rem', fontWeight: 800, mt: 0.4, color: '#f8fafc' }}
          >
            {formatUsd(wallet?.totalEquityUsdt)}
          </Typography>
          <Typography
            variant="caption"
            className="portfolio-mono"
            sx={{
              color: totalReturnUsdt >= 0 ? '#00e676' : '#ff3d00',
              fontWeight: 700,
            }}
          >
            {totalReturnUsdt >= 0 ? '+' : ''}
            {formatUsd(totalReturnUsdt)} ({totalReturnPct >= 0 ? '+' : ''}
            {totalReturnPct.toFixed(2)}% vs {formatUsd(wallet?.initialBalanceUsdt, 0)})
          </Typography>
        </Box>

        <Box className="portfolio-glass-card" sx={{ p: 1.75 }}>
          <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 700 }}>
            AVAILABLE BALANCE
          </Typography>
          <Typography
            className="portfolio-mono"
            sx={{ fontSize: '1.32rem', fontWeight: 800, mt: 0.4, color: '#00e5ff' }}
          >
            {formatUsd(wallet?.availableBalanceUsdt)}
          </Typography>
          <Typography variant="caption" className="portfolio-mono" sx={{ color: 'text.secondary' }}>
            Locked Margin: {formatUsd(wallet?.usedMarginUsdt)}
          </Typography>
        </Box>

        <Box className="portfolio-glass-card" sx={{ p: 1.75 }}>
          <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 700 }}>
            LIVE UNREALIZED PNL
          </Typography>
          <Typography
            className="portfolio-mono"
            sx={{
              fontSize: '1.32rem',
              fontWeight: 800,
              mt: 0.4,
              color: (wallet?.unrealizedPnlUsdt || 0) >= 0 ? '#00e676' : '#ff3d00',
            }}
          >
            {(wallet?.unrealizedPnlUsdt || 0) >= 0 ? '+' : ''}
            {formatUsd(wallet?.unrealizedPnlUsdt)}
          </Typography>
          <Typography variant="caption" sx={{ color: 'text.secondary' }}>
            {openPositions.length} open position{openPositions.length === 1 ? '' : 's'} • {openOrders.length} open order{openOrders.length === 1 ? '' : 's'}
          </Typography>
        </Box>

        <Box className="portfolio-glass-card" sx={{ p: 1.75 }}>
          <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 700 }}>
            REALIZED PNL (NET OF FEES)
          </Typography>
          <Typography
            className="portfolio-mono"
            sx={{
              fontSize: '1.32rem',
              fontWeight: 800,
              mt: 0.4,
              color: (wallet?.realizedPnlUsdt || 0) >= 0 ? '#00e676' : '#ff3d00',
            }}
          >
            {(wallet?.realizedPnlUsdt || 0) >= 0 ? '+' : ''}
            {formatUsd(wallet?.realizedPnlUsdt)}
          </Typography>
          <Typography variant="caption" className="portfolio-mono" sx={{ color: 'text.secondary' }}>
            Spot {((wallet?.spotFeeRate || 0) * 100).toFixed(2)}% • M {((wallet?.futuresMakerFeeRate || 0) * 100).toFixed(2)}% / T {((wallet?.futuresTakerFeeRate || 0) * 100).toFixed(2)}%
          </Typography>
        </Box>
      </Box>

      {/* ── 3. MAIN WORKSPACE: ORDER TICKET (LEFT) + POSITIONS & EQUITY CURVE (RIGHT) ── */}
      <Box className="portfolio-main-grid">
        {/* LEFT COLUMN: INTERACTIVE PAPER ORDER TICKET */}
        <Box className="portfolio-glass-card" sx={{ p: { xs: 1.75, sm: 2.25 } }}>
          <Box
            sx={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              mb: 1.5,
              pb: 1,
              borderBottom: '1px solid rgba(255,255,255,0.06)',
            }}
          >
            <Typography
              sx={{
                fontFamily: "'Space Grotesk', sans-serif",
                fontWeight: 800,
                fontSize: '0.88rem',
                letterSpacing: '0.8px',
                textTransform: 'uppercase',
                color: '#00e5ff',
              }}
            >
              Paper Order Ticket
            </Typography>
            <Chip
              size="small"
              label="DEMO EXECUTION"
              sx={{
                height: 20,
                fontSize: '0.62rem',
                fontWeight: 800,
                color: '#ffab00',
                bgcolor: 'rgba(255,171,0,0.1)',
                borderColor: 'rgba(255,171,0,0.3)',
              }}
            />
          </Box>

          {/* Coin Autocomplete */}
          <Autocomplete
            size="small"
            options={coins}
            value={activeCoinObj}
            isOptionEqualToValue={(opt, val) => opt.symbol === val.symbol}
            getOptionLabel={(opt) => (opt ? `${opt.baseAsset}/USDT (${opt.symbol})` : '')}
            onChange={(_, next) => {
              if (!next) return;
              if (onCoinSelect) onCoinSelect(next);
              if (onCoinSelChange) onCoinSelChange(next.baseAsset);
              setTicketError('');
              const nextLive = tickersMap[next.symbol]?.price;
              if (nextLive > 0) {
                setLimitPriceInput(String(roundPrice(nextLive, next.tickSize)));
              } else {
                setLimitPriceInput('');
              }
            }}
            renderOption={(props, option) => {
              const { key, ...restProps } = props;
              const live = tickersMap[option.symbol]?.price;
              return (
                <Box
                  component="li"
                  key={key}
                  {...restProps}
                  sx={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}
                >
                  <Typography sx={{ fontWeight: 700, fontSize: '0.82rem' }}>
                    {option.baseAsset}/USDT
                  </Typography>
                  <Typography
                    className="portfolio-mono"
                    sx={{ fontSize: '0.76rem', color: '#00e5ff', ml: 'auto' }}
                  >
                    {live ? formatSmartPrice(live) : '—'}
                  </Typography>
                </Box>
              );
            }}
            renderInput={(params) => <TextField {...params} label="Trading Pair" />}
            sx={{ mb: 1.25 }}
          />

          {/* Live Mark Price + Exchange Filter Strip */}
          <Box
            sx={{
              p: 1.1,
              mb: 1.5,
              borderRadius: '9px',
              bgcolor: 'rgba(8, 10, 16, 0.72)',
              border: '1px solid rgba(255,255,255,0.06)',
              display: 'flex',
              flexDirection: 'column',
              gap: 0.6,
            }}
          >
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 700 }}>
                LIVE MARK ({activeProvider}):
              </Typography>
              <Typography
                className="portfolio-mono"
                sx={{
                  fontWeight: 800,
                  fontSize: '0.92rem',
                  color: liveMarkPrice > 0 ? '#00e676' : '#ffab00',
                }}
              >
                {liveMarkPrice > 0 ? formatSmartPrice(liveMarkPrice) : 'Awaiting tick…'}
              </Typography>
            </Box>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75 }}>
              <Typography variant="caption" className="portfolio-mono" sx={{ fontSize: '0.64rem', color: 'text.secondary' }}>
                tickSize: <strong style={{ color: '#f8fafc' }}>{coinFilters.tickSize}</strong>
              </Typography>
              <Typography variant="caption" className="portfolio-mono" sx={{ fontSize: '0.64rem', color: 'text.secondary' }}>
                • stepSize: <strong style={{ color: '#f8fafc' }}>{coinFilters.stepSize}</strong>
              </Typography>
              <Typography variant="caption" className="portfolio-mono" sx={{ fontSize: '0.64rem', color: 'text.secondary' }}>
                • minNotional: <strong style={{ color: '#f8fafc' }}>${coinFilters.minNotional}</strong>
              </Typography>
            </Box>
          </Box>

          {/* Market Type: Spot vs USDT Futures */}
          <ToggleButtonGroup
            exclusive
            fullWidth
            size="small"
            value={marketType}
            onChange={(_, val) => {
              if (!val) return;
              setMarketType(val);
              if (val === 'spot') {
                setLeverage(1);
                setSide('long');
              } else if (leverage === 1) {
                setLeverage(10);
              }
            }}
            sx={{ mb: 1.25 }}
          >
            <ToggleButton value="spot">Spot (1x)</ToggleButton>
            <ToggleButton value="futures">USDT Futures</ToggleButton>
          </ToggleButtonGroup>

          {/* Side: LONG vs SHORT */}
          <ToggleButtonGroup
            exclusive
            fullWidth
            size="small"
            value={side}
            onChange={(_, val) => val && setSide(val)}
            sx={{ mb: 1.25 }}
          >
            <ToggleButton
              value="long"
              sx={{
                whiteSpace: 'nowrap',
                fontSize: { xs: '0.72rem', sm: '0.82rem' },
                px: { xs: 0.75, sm: 1.5 },
                '&.Mui-selected': {
                  bgcolor: 'rgba(0, 230, 118, 0.16) !important',
                  color: '#00e676 !important',
                  borderColor: 'rgba(0, 230, 118, 0.45) !important',
                },
              }}
            >
              <TrendingUpIcon sx={{ fontSize: 16, mr: 0.5 }} /> LONG / BUY
            </ToggleButton>
            <Tooltip title={marketType === 'spot' ? 'Switch to USDT Futures to open a SHORT position' : ''}>
              <span style={{ flex: 1, display: 'flex' }}>
                <ToggleButton
                  value="short"
                  disabled={marketType === 'spot'}
                  sx={{
                    width: '100%',
                    whiteSpace: 'nowrap',
                    fontSize: { xs: '0.72rem', sm: '0.82rem' },
                    px: { xs: 0.75, sm: 1.5 },
                    '&.Mui-selected': {
                      bgcolor: 'rgba(255, 61, 0, 0.16) !important',
                      color: '#ff3d00 !important',
                      borderColor: 'rgba(255, 61, 0, 0.45) !important',
                    },
                  }}
                >
                  <TrendingDownIcon sx={{ fontSize: 16, mr: 0.5 }} /> SHORT / SELL
                </ToggleButton>
              </span>
            </Tooltip>
          </ToggleButtonGroup>

          {/* Order Type: Market vs Limit */}
          <ToggleButtonGroup
            exclusive
            fullWidth
            size="small"
            value={orderType}
            onChange={(_, val) => {
              if (!val) return;
              setOrderType(val);
              if (val === 'limit' && liveMarkPrice > 0) {
                setLimitPriceInput(String(roundPrice(liveMarkPrice, coinFilters.tickSize)));
              }
            }}
            sx={{ mb: 1.5 }}
          >
            <ToggleButton value="market">Market Order</ToggleButton>
            <ToggleButton value="limit">Limit Order</ToggleButton>
          </ToggleButtonGroup>

          {/* Limit Price Input when Limit is selected */}
          {orderType === 'limit' && (
            <Box sx={{ mb: 1.5 }}>
              <TextField
                fullWidth
                size="small"
                label="Limit Price (USDT)"
                value={limitPriceInput}
                onChange={(e) => setLimitPriceInput(e.target.value.replace(/[^0-9.]/g, ''))}
              />
              <Box sx={{ display: 'flex', gap: 0.6, flexWrap: 'wrap', mt: 0.6 }}>
                {[
                  { label: 'Live', pct: 0 },
                  { label: '-2%', pct: -2 },
                  { label: '-1%', pct: -1 },
                  { label: '-0.5%', pct: -0.5 },
                  { label: '+0.5%', pct: 0.5 },
                  { label: '+1%', pct: 1 },
                ].map((b) => (
                  <Chip
                    key={b.label}
                    size="small"
                    label={b.label}
                    clickable
                    onClick={() => setQuickLimitOffset(b.pct)}
                    sx={{ height: 21, fontSize: '0.65rem' }}
                  />
                ))}
              </Box>
            </Box>
          )}

          {/* Leverage Slider (USDT Futures) */}
          {marketType === 'futures' && (
            <Box sx={{ mb: 1.5 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 0.4 }}>
                <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 700 }}>
                  Leverage: <strong style={{ color: '#00e5ff' }}>{leverage}x</strong>
                </Typography>
                <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                  {[1, 2, 5, 10, 20, 50, 100].map((lev) => (
                    <Chip
                      key={lev}
                      size="small"
                      label={`${lev}x`}
                      clickable
                      onClick={() => setLeverage(lev)}
                      sx={{
                        height: 20,
                        fontSize: '0.64rem',
                        color: leverage === lev ? '#00e5ff' : 'text.secondary',
                        borderColor: leverage === lev ? '#00e5ff' : 'rgba(255,255,255,0.08)',
                      }}
                    />
                  ))}
                </Box>
              </Box>
              <Slider
                size="small"
                min={1}
                max={100}
                step={1}
                value={leverage}
                onChange={(_, v) => setLeverage(v)}
              />
            </Box>
          )}

          {/* Margin & Quantity Synchronized Inputs */}
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' },
              gap: 1.25,
              mb: 1,
            }}
          >
            <TextField
              fullWidth
              size="small"
              label={marketType === 'spot' ? 'Cost (USDT)' : 'Margin (USDT)'}
              value={marginInput}
              onChange={(e) => handleMarginTextChange(e.target.value)}
            />
            <TextField
              fullWidth
              size="small"
              label={`Qty (${baseAsset})`}
              value={qtyInput}
              onChange={(e) => handleQtyTextChange(e.target.value)}
            />
          </Box>

          {/* % of Available Balance Quick Chips */}
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1.5, gap: 0.5, flexWrap: 'wrap' }}>
            <Typography variant="caption" sx={{ color: 'text.secondary', fontSize: '0.68rem' }}>
              % Available:
            </Typography>
            <Box sx={{ display: 'flex', gap: 0.6, flexWrap: 'wrap' }}>
              {[10, 25, 50, 75, 100].map((pct) => (
                <Chip
                  key={pct}
                  size="small"
                  label={`${pct}%`}
                  clickable
                  onClick={() => handleSelectBalancePct(pct)}
                  sx={{
                    height: 22,
                    fontSize: '0.68rem',
                    fontWeight: 700,
                    color: allocPercent === pct ? '#00e5ff' : 'text.secondary',
                    borderColor: allocPercent === pct ? '#00e5ff' : 'rgba(255,255,255,0.1)',
                    bgcolor: allocPercent === pct ? 'rgba(0,229,255,0.12)' : 'rgba(255,255,255,0.03)',
                  }}
                />
              ))}
            </Box>
          </Box>

          <Divider sx={{ mb: 1.5 }} />

          {/* Optional Take Profit & Stop Loss */}
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' },
              gap: 1.25,
              mb: 0.75,
            }}
          >
            <TextField
              fullWidth
              size="small"
              label="Take Profit ($ Optional)"
              value={tpInput}
              onChange={(e) => setTpInput(e.target.value.replace(/[^0-9.]/g, ''))}
            />
            <TextField
              fullWidth
              size="small"
              label="Stop Loss ($ Optional)"
              value={slInput}
              onChange={(e) => setSlInput(e.target.value.replace(/[^0-9.]/g, ''))}
            />
          </Box>

          <Box sx={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 0.5, mb: 1.5 }}>
            <Box sx={{ display: 'flex', gap: 0.5 }}>
              {[2, 5, 10].map((g) => (
                <Chip
                  key={`tp_${g}`}
                  size="small"
                  label={`TP +${g}%`}
                  clickable
                  onClick={() => setQuickTpPct(g)}
                  sx={{ height: 20, fontSize: '0.62rem', color: '#00e676', borderColor: 'rgba(0,230,118,0.28)' }}
                />
              ))}
            </Box>
            <Box sx={{ display: 'flex', gap: 0.5 }}>
              {[1, 2, 5].map((l) => (
                <Chip
                  key={`sl_${l}`}
                  size="small"
                  label={`SL -${l}%`}
                  clickable
                  onClick={() => setQuickSlPct(l)}
                  sx={{ height: 20, fontSize: '0.62rem', color: '#ff3d00', borderColor: 'rgba(255,61,0,0.28)' }}
                />
              ))}
            </Box>
          </Box>

          {/* Live Order Summary & Filter Validation Feedback */}
          <Box
            sx={{
              p: 1.25,
              mb: 1.5,
              borderRadius: '9px',
              bgcolor: 'rgba(6, 9, 15, 0.75)',
              border: `1px solid ${
                orderPreview.valid ? 'rgba(0, 230, 118, 0.22)' : 'rgba(255, 171, 0, 0.3)'
              }`,
              display: 'flex',
              flexDirection: 'column',
              gap: 0.45,
            }}
          >
            <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
              <Typography variant="caption" color="text.secondary">
                Order Notional:
              </Typography>
              <Typography variant="caption" className="portfolio-mono" sx={{ fontWeight: 700 }}>
                {formatUsd(orderPreview.notional)}
              </Typography>
            </Box>
            <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
              <Typography variant="caption" color="text.secondary">
                Est. Sim Fee ({orderType === 'limit' ? 'Maker' : 'Taker'}):
              </Typography>
              <Typography variant="caption" className="portfolio-mono" sx={{ fontWeight: 700 }}>
                {formatUsd(orderPreview.estFee, 4)}
              </Typography>
            </Box>
            {marketType === 'futures' && effectiveLev > 1 && (
              <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                <Typography variant="caption" color="text.secondary">
                  Est. Liquidation Price:
                </Typography>
                <Typography
                  variant="caption"
                  className="portfolio-mono"
                  sx={{ fontWeight: 700, color: '#ffab00' }}
                >
                  {orderPreview.liqPrice ? formatSmartPrice(orderPreview.liqPrice) : '—'}
                </Typography>
              </Box>
            )}
            {tpInput && Number(tpInput) > 0 && effectivePrice > 0 && orderPreview.cleanQty > 0 && (
              <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                <Typography variant="caption" sx={{ color: '#00e676', fontWeight: 700 }}>
                  Target TP ({formatSmartPrice(Number(tpInput))}):
                </Typography>
                <Typography
                  variant="caption"
                  className="portfolio-mono"
                  sx={{ fontWeight: 800, color: '#00e676' }}
                >
                  {(() => {
                    const tpPnl =
                      (side === 'long'
                        ? Number(tpInput) - effectivePrice
                        : effectivePrice - Number(tpInput)) * orderPreview.cleanQty;
                    const tpRoe =
                      orderPreview.marginReq > 0 ? (tpPnl / orderPreview.marginReq) * 100 : 0;
                    return `${tpPnl >= 0 ? '+' : ''}${formatUsd(tpPnl)} (${
                      tpRoe >= 0 ? '+' : ''
                    }${tpRoe.toFixed(1)}%)`;
                  })()}
                </Typography>
              </Box>
            )}
            {slInput && Number(slInput) > 0 && effectivePrice > 0 && orderPreview.cleanQty > 0 && (
              <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                <Typography variant="caption" sx={{ color: '#ff3d00', fontWeight: 700 }}>
                  Stop SL ({formatSmartPrice(Number(slInput))}):
                </Typography>
                <Typography
                  variant="caption"
                  className="portfolio-mono"
                  sx={{ fontWeight: 800, color: '#ff3d00' }}
                >
                  {(() => {
                    const slPnl =
                      (side === 'long'
                        ? Number(slInput) - effectivePrice
                        : effectivePrice - Number(slInput)) * orderPreview.cleanQty;
                    const slRoe =
                      orderPreview.marginReq > 0 ? (slPnl / orderPreview.marginReq) * 100 : 0;
                    return `${slPnl >= 0 ? '+' : ''}${formatUsd(slPnl)} (${
                      slRoe >= 0 ? '+' : ''
                    }${slRoe.toFixed(1)}%)`;
                  })()}
                </Typography>
              </Box>
            )}
            <Typography
              variant="caption"
              sx={{
                mt: 0.3,
                fontWeight: 700,
                color: orderPreview.valid ? '#00e676' : '#ffab00',
              }}
            >
              {orderPreview.valid
                ? `Filter Check Passed • ${formatQty(orderPreview.cleanQty)} ${baseAsset}`
                : orderPreview.reason}
            </Typography>
          </Box>

          {ticketError && (
            <Alert severity="error" sx={{ mb: 1.25, py: 0.25 }} onClose={() => setTicketError('')}>
              {ticketError}
            </Alert>
          )}

          {!isAuthenticated ? (
            <Button
              fullWidth
              variant="contained"
              startIcon={<PersonAddAlt1Icon />}
              onClick={() => openAuthModal('register')}
              sx={{
                py: 1.2,
                fontWeight: 800,
                letterSpacing: '0.4px',
              }}
            >
              Create Virtual Account to Start Paper Trading ($0.00)
            </Button>
          ) : (
            <Button
              fullWidth
              variant="contained"
              disabled={!orderPreview.valid || submittingOrder}
              onClick={handleSubmitOrder}
              sx={{
                py: 1.2,
                fontWeight: 800,
                letterSpacing: '0.5px',
                bgcolor: side === 'long' ? '#00e676' : '#ff3d00',
                color: side === 'long' ? '#06090e' : '#ffffff',
                '&:hover': {
                  bgcolor: side === 'long' ? '#33eb91' : '#ff6333',
                },
              }}
            >
              {submittingOrder
                ? 'Executing Simulated Order…'
                : `Place Simulated ${side.toUpperCase()} ${orderType === 'limit' ? 'Limit' : 'Market'} Order`}
            </Button>
          )}
        </Box>

        {/* RIGHT COLUMN: OPEN POSITIONS / PENDING LIMIT ORDERS + EQUITY CURVE */}
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: '18px', minWidth: 0 }}>
          {/* Open Positions & Pending Limit Orders Card */}
          <Box className="portfolio-glass-card" sx={{ p: { xs: 1.5, sm: 2 } }}>
            <Box
              sx={{
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                alignItems: 'center',
                borderBottom: '1px solid rgba(255,255,255,0.06)',
                mb: 1.25,
                gap: 1,
              }}
            >
              <Tabs
                value={positionsTab}
                onChange={(_, v) => setPositionsTab(v)}
                variant="scrollable"
                scrollButtons="auto"
                sx={{
                  minHeight: 36,
                  '& .MuiTab-root': { minHeight: 36, fontWeight: 700, fontSize: '0.8rem' },
                }}
              >
                <Tab label={`Open Positions (${openPositions.length})`} />
                <Tab label={`Open Limit Orders (${openOrders.length})`} />
              </Tabs>
            </Box>

            {posActionError && (
              <Alert severity="error" sx={{ mb: 1.25 }} onClose={() => setPosActionError('')}>
                {posActionError}
              </Alert>
            )}

            {/* TAB 0: OPEN POSITIONS */}
            {positionsTab === 0 && (
              <Box className="portfolio-table-scroll">
                {openPositions.length === 0 ? (
                  <Box sx={{ py: 4, textAlign: 'center' }}>
                    <Typography variant="body2" color="text.secondary">
                      No open simulated positions. Place a Market or Limit order on the left ticket or from the Trade Calculator.
                    </Typography>
                  </Box>
                ) : (
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>Pair / Side</TableCell>
                        <TableCell align="right">Entry / Live Mark</TableCell>
                        <TableCell align="right">Qty / Margin</TableCell>
                        <TableCell align="right">Liq. Price</TableCell>
                        <TableCell align="right">Live uPnL (ROE%)</TableCell>
                        <TableCell>Take Profit / Stop Loss (Live)</TableCell>
                        <TableCell align="right">Actions</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {openPositions.map((pos) => {
                        const isPosPnl = pos.unrealizedPnlUsdt >= 0;
                        const isEditing = editingPosId === pos.id;
                        const isBusy = busyPositionId === pos.id;
                        const hasTpOrSl = Boolean(pos.tpPrice || pos.slPrice);
                        const tpDistPct =
                          pos.tpPrice && pos.markPrice > 0
                            ? ((pos.tpPrice - pos.markPrice) / pos.markPrice) * 100
                            : null;
                        const slDistPct =
                          pos.slPrice && pos.markPrice > 0
                            ? ((pos.slPrice - pos.markPrice) / pos.markPrice) * 100
                            : null;
                        const posCoinFilters = coinsBySymbol.get(pos.symbol) || {
                          tickSize: '0.00000001',
                        };
                        return (
                          <React.Fragment key={pos.id}>
                            <TableRow hover>
                              <TableCell sx={{ whiteSpace: 'nowrap' }}>
                                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.4 }}>
                                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.6 }}>
                                    <Typography
                                      component="span"
                                      sx={{
                                        fontWeight: 800,
                                        fontSize: '0.84rem',
                                        cursor: 'pointer',
                                        color: '#00e5ff',
                                      }}
                                      onClick={() => {
                                        const found = coins.find((c) => c.symbol === pos.symbol);
                                        if (found && onCoinSelect) {
                                          onCoinSelect(found);
                                          if (onCoinSelChange) onCoinSelChange(found.baseAsset);
                                        }
                                      }}
                                    >
                                      {pos.symbol.replace(/USDT$/, '')}/USDT
                                    </Typography>
                                    {onOpenChart && (
                                      <Tooltip title="View Live Entry / TP / SL Lines on Real-Time Chart">
                                        <Chip
                                          size="small"
                                          icon={
                                            <ShowChartIcon
                                              sx={{ fontSize: '12px !important', color: '#00e5ff !important' }}
                                            />
                                          }
                                          label="Chart"
                                          clickable
                                          onClick={() => {
                                            const found = coins.find((c) => c.symbol === pos.symbol) || {
                                              symbol: pos.symbol,
                                              baseAsset: pos.symbol.replace(/USDT$/, ''),
                                              quoteAsset: 'USDT',
                                            };
                                            if (onCoinSelect) onCoinSelect(found);
                                            if (onCoinSelChange) onCoinSelChange(found.baseAsset);
                                            onOpenChart();
                                          }}
                                          sx={{
                                            height: 19,
                                            fontSize: '0.6rem',
                                            fontWeight: 700,
                                            color: '#00e5ff',
                                            bgcolor: 'rgba(0,229,255,0.08)',
                                            borderColor: 'rgba(0,229,255,0.3)',
                                          }}
                                        />
                                      </Tooltip>
                                    )}
                                  </Box>
                                  <Box>
                                    <Chip
                                      size="small"
                                      label={`${pos.side.toUpperCase()} ${
                                        pos.marketType === 'spot' ? 'SPOT' : `${pos.leverage}x`
                                      }`}
                                      sx={{
                                        height: 20,
                                        fontSize: '0.64rem',
                                        fontWeight: 800,
                                        color: pos.side === 'long' ? '#00e676' : '#ff3d00',
                                        bgcolor:
                                          pos.side === 'long'
                                            ? 'rgba(0,230,118,0.1)'
                                            : 'rgba(255,61,0,0.1)',
                                        borderColor:
                                          pos.side === 'long'
                                            ? 'rgba(0,230,118,0.3)'
                                            : 'rgba(255,61,0,0.3)',
                                      }}
                                    />
                                  </Box>
                                </Box>
                              </TableCell>

                              <TableCell align="right" className="portfolio-mono" sx={{ whiteSpace: 'nowrap' }}>
                                <Box sx={{ fontSize: '0.74rem', color: 'text.secondary' }}>
                                  In: {formatSmartPrice(pos.entryPrice)}
                                </Box>
                                <Box sx={{ fontSize: '0.82rem', fontWeight: 800, color: '#f8fafc' }}>
                                  Mark: {formatSmartPrice(pos.markPrice)}
                                </Box>
                              </TableCell>

                              <TableCell align="right" className="portfolio-mono" sx={{ whiteSpace: 'nowrap' }}>
                                <Box sx={{ fontSize: '0.8rem', fontWeight: 700 }}>
                                  {formatQty(pos.quantity)}
                                </Box>
                                <Box sx={{ fontSize: '0.7rem', color: 'text.secondary' }}>
                                  {formatUsd(pos.marginUsdt)}
                                </Box>
                              </TableCell>

                              <TableCell align="right" className="portfolio-mono" sx={{ whiteSpace: 'nowrap', color: '#ffab00' }}>
                                {pos.liquidationPrice ? formatSmartPrice(pos.liquidationPrice) : '—'}
                              </TableCell>

                              <TableCell
                                align="right"
                                className="portfolio-mono"
                                sx={{
                                  whiteSpace: 'nowrap',
                                  fontWeight: 800,
                                  color: isPosPnl ? '#00e676' : '#ff3d00',
                                }}
                              >
                                <Box sx={{ fontSize: '0.84rem' }}>
                                  {isPosPnl ? '+' : ''}
                                  {formatUsd(pos.unrealizedPnlUsdt)}
                                </Box>
                                <Box sx={{ fontSize: '0.72rem' }}>
                                  ({isPosPnl ? '+' : ''}
                                  {pos.roePct.toFixed(2)}%)
                                </Box>
                              </TableCell>

                              <TableCell sx={{ whiteSpace: 'nowrap' }}>
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                                  {hasTpOrSl ? (
                                    <Box sx={{ fontSize: '0.72rem', lineHeight: 1.45 }} className="portfolio-mono">
                                      <Box sx={{ color: pos.tpPrice ? '#00e676' : 'text.secondary', fontWeight: 700 }}>
                                        TP: {pos.tpPrice ? formatSmartPrice(pos.tpPrice) : 'Not set'}
                                        {tpDistPct !== null && (
                                          <span style={{ opacity: 0.8, marginLeft: 4 }}>
                                            ({tpDistPct >= 0 ? '+' : ''}
                                            {tpDistPct.toFixed(2)}%)
                                          </span>
                                        )}
                                      </Box>
                                      <Box sx={{ color: pos.slPrice ? '#ff5252' : 'text.secondary', fontWeight: 700 }}>
                                        SL: {pos.slPrice ? formatSmartPrice(pos.slPrice) : 'Not set'}
                                        {slDistPct !== null && (
                                          <span style={{ opacity: 0.8, marginLeft: 4 }}>
                                            ({slDistPct >= 0 ? '+' : ''}
                                            {slDistPct.toFixed(2)}%)
                                          </span>
                                        )}
                                      </Box>
                                    </Box>
                                  ) : (
                                    <Button
                                      size="small"
                                      variant="outlined"
                                      startIcon={<EditIcon sx={{ fontSize: 13 }} />}
                                      onClick={() => (isEditing ? setEditingPosId(null) : startEditTpSl(pos))}
                                      sx={{
                                        py: 0.3,
                                        px: 1,
                                        fontSize: '0.68rem',
                                        borderColor: 'rgba(0, 229, 255, 0.38)',
                                        color: '#00e5ff',
                                      }}
                                    >
                                      + Set TP / SL
                                    </Button>
                                  )}

                                  {hasTpOrSl && (
                                    <Tooltip title="Edit Take Profit / Stop Loss">
                                      <IconButton
                                        size="small"
                                        onClick={() => (isEditing ? setEditingPosId(null) : startEditTpSl(pos))}
                                        sx={{
                                          color: '#00e5ff',
                                          p: 0.45,
                                          border: '1px solid rgba(0,229,255,0.25)',
                                          borderRadius: '6px',
                                        }}
                                      >
                                        <EditIcon sx={{ fontSize: 14 }} />
                                      </IconButton>
                                    </Tooltip>
                                  )}
                                </Box>
                              </TableCell>

                              <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                                <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
                                  <Tooltip title="Download Shareable Paper Position PNG Card">
                                    <IconButton
                                      size="small"
                                      onClick={() =>
                                        exportTradeCardPng({
                                          mode: 'SIMULATED_RESULT',
                                          isClosed: false,
                                          symbol: pos.symbol,
                                          side: pos.side,
                                          marketType: pos.marketType,
                                          leverage: pos.leverage,
                                          entryPrice: pos.entryPrice,
                                          exitOrMarkPrice: pos.markPrice,
                                          quantity: pos.quantity,
                                          margin: pos.marginUsdt,
                                          pnl: pos.unrealizedPnlUsdt,
                                          roi: pos.roePct,
                                          fees: pos.entryFeeUsdt,
                                          statusLabel: 'OPEN PAPER POSITION',
                                          timestamp: Date.now(),
                                        }).catch(() => {})
                                      }
                                      sx={{
                                        color: '#ffab00',
                                        p: 0.4,
                                        border: '1px solid rgba(255,171,0,0.3)',
                                        borderRadius: '6px',
                                        mr: 0.25,
                                      }}
                                    >
                                      <ImageIcon sx={{ fontSize: 14 }} />
                                    </IconButton>
                                  </Tooltip>
                                  {[
                                    { label: '25%', frac: 0.25 },
                                    { label: '50%', frac: 0.5 },
                                    { label: '100%', frac: 1 },
                                  ].map((btn) => (
                                    <Button
                                      key={btn.label}
                                      size="small"
                                      variant={btn.frac === 1 ? 'contained' : 'outlined'}
                                      color={btn.frac === 1 ? 'secondary' : 'primary'}
                                      disabled={isBusy}
                                      onClick={() => handleCloseSlice(pos.id, btn.frac)}
                                      sx={{ minWidth: 40, px: 0.75, py: 0.25, fontSize: '0.68rem' }}
                                    >
                                      {btn.label}
                                    </Button>
                                  ))}
                                </Box>
                              </TableCell>
                            </TableRow>

                            {/* Inline TP / SL Edit Row with Real-Time Presets */}
                            {isEditing && (
                              <TableRow sx={{ bgcolor: 'rgba(0, 229, 255, 0.05)' }}>
                                <TableCell colSpan={7}>
                                  <Box
                                    sx={{
                                      display: 'flex',
                                      flexDirection: 'column',
                                      gap: 1,
                                      py: 0.75,
                                    }}
                                  >
                                    <Box
                                      sx={{
                                        display: 'flex',
                                        flexWrap: 'wrap',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        gap: 1,
                                      }}
                                    >
                                      <Typography variant="caption" sx={{ fontWeight: 800, color: '#00e5ff' }}>
                                        Set Real-Time Auto TP / SL for {pos.symbol} ({pos.side.toUpperCase()} @ Entry{' '}
                                        {formatSmartPrice(pos.entryPrice)} | Live Mark {formatSmartPrice(pos.markPrice)}):
                                      </Typography>
                                      <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                                        {[2, 5, 10].map((g) => (
                                          <Chip
                                            key={`pos_tp_${g}`}
                                            size="small"
                                            label={`TP +${g}%`}
                                            clickable
                                            onClick={() => {
                                              const base = pos.markPrice || pos.entryPrice;
                                              const target =
                                                pos.side === 'long' ? base * (1 + g / 100) : base * (1 - g / 100);
                                              setEditTpVal(String(roundPrice(target, posCoinFilters.tickSize)));
                                            }}
                                            sx={{
                                              height: 21,
                                              fontSize: '0.64rem',
                                              color: '#00e676',
                                              borderColor: 'rgba(0,230,118,0.35)',
                                            }}
                                          />
                                        ))}
                                        {[1, 2, 5].map((l) => (
                                          <Chip
                                            key={`pos_sl_${l}`}
                                            size="small"
                                            label={`SL -${l}%`}
                                            clickable
                                            onClick={() => {
                                              const base = pos.markPrice || pos.entryPrice;
                                              const stop =
                                                pos.side === 'long' ? base * (1 - l / 100) : base * (1 + l / 100);
                                              setEditSlVal(String(roundPrice(stop, posCoinFilters.tickSize)));
                                            }}
                                            sx={{
                                              height: 21,
                                              fontSize: '0.64rem',
                                              color: '#ff5252',
                                              borderColor: 'rgba(255,82,82,0.35)',
                                            }}
                                          />
                                        ))}
                                      </Box>
                                    </Box>

                                    <Box
                                      sx={{
                                        display: 'flex',
                                        flexWrap: 'wrap',
                                        alignItems: 'center',
                                        gap: 1.25,
                                      }}
                                    >
                                      <TextField
                                        size="small"
                                        label="Take Profit ($)"
                                        placeholder="Leave blank to clear"
                                        value={editTpVal}
                                        onChange={(e) => setEditTpVal(e.target.value.replace(/[^0-9.]/g, ''))}
                                        sx={{ width: { xs: '100%', sm: 175 } }}
                                      />
                                      <TextField
                                        size="small"
                                        label="Stop Loss ($)"
                                        placeholder="Leave blank to clear"
                                        value={editSlVal}
                                        onChange={(e) => setEditSlVal(e.target.value.replace(/[^0-9.]/g, ''))}
                                        sx={{ width: { xs: '100%', sm: 175 } }}
                                      />
                                      <Button
                                        size="small"
                                        variant="contained"
                                        startIcon={<CheckIcon sx={{ fontSize: 15 }} />}
                                        disabled={isBusy}
                                        onClick={() => saveEditTpSl(pos.id)}
                                      >
                                        Save Live TP/SL
                                      </Button>
                                      <Button
                                        size="small"
                                        variant="outlined"
                                        startIcon={<CloseIcon sx={{ fontSize: 15 }} />}
                                        onClick={() => setEditingPosId(null)}
                                      >
                                        Cancel
                                      </Button>
                                    </Box>
                                  </Box>
                                </TableCell>
                              </TableRow>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </TableBody>
                  </Table>
                )}
              </Box>
            )}

            {/* TAB 1: OPEN LIMIT ORDERS */}
            {positionsTab === 1 && (
              <Box className="portfolio-table-scroll">
                {openOrders.length === 0 ? (
                  <Box sx={{ py: 4, textAlign: 'center' }}>
                    <Typography variant="body2" color="text.secondary">
                      No pending simulated Limit orders. Resting Limit orders fill automatically when real incoming prices reach your target.
                    </Typography>
                  </Box>
                ) : (
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>Pair</TableCell>
                        <TableCell>Side / Lev</TableCell>
                        <TableCell align="right">Limit Price</TableCell>
                        <TableCell align="right">Live Price</TableCell>
                        <TableCell align="right">Qty</TableCell>
                        <TableCell align="right">Locked Margin</TableCell>
                        <TableCell>TP / SL</TableCell>
                        <TableCell>Created</TableCell>
                        <TableCell align="right">Action</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {openOrders.map((ord) => {
                        const liveP = tickersMap[ord.symbol]?.price || 0;
                        const distPct =
                          liveP > 0 ? ((ord.price - liveP) / liveP) * 100 : null;
                        return (
                          <TableRow key={ord.id} hover>
                            <TableCell sx={{ fontWeight: 800, color: '#00e5ff', whiteSpace: 'nowrap' }}>
                              {ord.symbol.replace(/USDT$/, '')}/USDT
                            </TableCell>
                            <TableCell sx={{ whiteSpace: 'nowrap' }}>
                              <Chip
                                size="small"
                                label={`LIMIT ${ord.side.toUpperCase()} ${
                                  ord.marketType === 'spot' ? 'SPOT' : `${ord.leverage}x`
                                }`}
                                sx={{
                                  height: 21,
                                  fontSize: '0.65rem',
                                  fontWeight: 800,
                                  color: ord.side === 'long' ? '#00e676' : '#ff3d00',
                                }}
                              />
                            </TableCell>
                            <TableCell align="right" className="portfolio-mono" sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
                              {formatSmartPrice(ord.price)}
                            </TableCell>
                            <TableCell align="right" className="portfolio-mono" sx={{ whiteSpace: 'nowrap' }}>
                              {liveP > 0 ? formatSmartPrice(liveP) : '—'}
                              {distPct !== null && (
                                <Typography
                                  component="span"
                                  variant="caption"
                                  sx={{ ml: 0.6, color: 'text.secondary', fontSize: '0.64rem' }}
                                >
                                  ({distPct >= 0 ? '+' : ''}
                                  {distPct.toFixed(2)}%)
                                </Typography>
                              )}
                            </TableCell>
                            <TableCell align="right" className="portfolio-mono" sx={{ whiteSpace: 'nowrap' }}>
                              {formatQty(ord.quantity)}
                            </TableCell>
                            <TableCell align="right" className="portfolio-mono" sx={{ whiteSpace: 'nowrap' }}>
                              {formatUsd(ord.lockedMarginUsdt)}
                            </TableCell>
                            <TableCell className="portfolio-mono" sx={{ fontSize: '0.68rem', whiteSpace: 'nowrap' }}>
                              TP: {ord.tpPrice ? formatSmartPrice(ord.tpPrice) : '—'} / SL:{' '}
                              {ord.slPrice ? formatSmartPrice(ord.slPrice) : '—'}
                            </TableCell>
                            <TableCell sx={{ fontSize: '0.72rem', color: 'text.secondary', whiteSpace: 'nowrap' }}>
                              {formatDateTime(ord.createdAt)}
                            </TableCell>
                            <TableCell align="right">
                              <Button
                                size="small"
                                variant="outlined"
                                color="secondary"
                                onClick={() =>
                                  cancelPaperOrder(ord.id).catch((e) => setPosActionError(e.message))
                                }
                                sx={{ py: 0.25, px: 1, fontSize: '0.7rem' }}
                              >
                                Cancel
                              </Button>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                )}
              </Box>
            )}
          </Box>

          {/* Real SVG Equity Curve Card */}
          <Box className="portfolio-glass-card" sx={{ p: { xs: 1.5, sm: 2 } }}>
            <EquityCurveChart
              equityCurve={equityCurve}
              initialBalance={wallet?.initialBalanceUsdt}
            />
          </Box>
        </Box>
      </Box>

      {/* ── 4. TRADE JOURNAL & PERFORMANCE ANALYTICS ── */}
      <Box className="portfolio-glass-card" sx={{ p: { xs: 1.75, sm: 2.25 } }}>
        <Box
          sx={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 1.5,
            mb: 1.75,
          }}
        >
          <Box>
            <Typography
              sx={{
                fontFamily: "'Space Grotesk', sans-serif",
                fontWeight: 800,
                fontSize: '0.95rem',
                letterSpacing: '0.7px',
                textTransform: 'uppercase',
              }}
            >
              Paper Trade Journal &amp; Performance Analytics
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Closed demo trades, order execution log, realized win/loss analytics, and downloadable CSV / JSON exports.
            </Typography>
          </Box>

          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
            {[
              { id: '7d', label: '7D' },
              { id: '30d', label: '30D' },
              { id: 'all', label: 'ALL' },
            ].map((r) => (
              <Chip
                key={r.id}
                size="small"
                clickable
                label={r.label}
                onClick={() => setReportRange(r.id)}
                sx={{
                  height: 24,
                  fontSize: '0.68rem',
                  fontWeight: 800,
                  borderColor:
                    reportRange === r.id ? '#00e5ff' : 'rgba(255,255,255,0.12)',
                  color: reportRange === r.id ? '#00e5ff' : 'text.secondary',
                }}
              />
            ))}
            <Button
              size="small"
              variant="contained"
              disabled={!isAuthenticated}
              startIcon={<PictureAsPdfIcon sx={{ fontSize: 15 }} />}
              onClick={() =>
                exportAccountReport({
                  format: 'pdf',
                  range: reportRange,
                  storageMode,
                  fallbackContext: {
                    user: authUser,
                    wallet,
                    openPositions,
                    openOrders,
                    trades,
                    equityCurve,
                    stats,
                  },
                })
              }
              sx={{ fontSize: '0.74rem' }}
            >
              PDF / Print Statement
            </Button>
            <Button
              size="small"
              variant="outlined"
              disabled={!isAuthenticated}
              startIcon={<DownloadIcon sx={{ fontSize: 15 }} />}
              onClick={() => {
                if (journalTab === 1) {
                  handleExportCsv();
                  return;
                }
                exportAccountReport({
                  format: 'csv',
                  range: reportRange,
                  storageMode,
                  fallbackContext: {
                    user: authUser,
                    wallet,
                    openPositions,
                    openOrders,
                    trades,
                    equityCurve,
                    stats,
                  },
                });
              }}
              sx={{ fontSize: '0.74rem' }}
            >
              {journalTab === 1 ? 'Orders CSV' : 'Statement CSV'}
            </Button>
            <Button
              size="small"
              variant="outlined"
              disabled={!isAuthenticated}
              startIcon={<DownloadIcon sx={{ fontSize: 15 }} />}
              onClick={handleExportJson}
              sx={{ fontSize: '0.74rem' }}
            >
              Export JSON
            </Button>
          </Box>
        </Box>

        {/* 6 Performance KPI Cards */}
        <Box className="journal-kpi-grid" sx={{ mb: 2 }}>
          {[
            {
              label: 'Win Rate %',
              value: `${Number(stats?.winRatePct || 0).toFixed(1)}%`,
              sub: `${stats?.winCount || 0}W / ${stats?.lossCount || 0}L`,
              color: (stats?.winRatePct || 0) >= 50 ? '#00e676' : '#f8fafc',
            },
            {
              label: 'Profit Factor',
              value:
                stats?.profitFactor === null
                  ? '∞'
                  : Number(stats?.profitFactor || 0).toFixed(2),
              sub: 'Gross Win / Loss',
              color: '#00e5ff',
            },
            {
              label: 'Avg Win ($)',
              value: `+${formatUsd(stats?.avgWinUsdt || 0)}`,
              sub: `${stats?.winCount || 0} winning trades`,
              color: '#00e676',
            },
            {
              label: 'Avg Loss ($)',
              value: formatUsd(stats?.avgLossUsdt || 0),
              sub: `${stats?.lossCount || 0} losing trades`,
              color: '#ff3d00',
            },
            {
              label: 'Realized PnL ($)',
              value: `${(stats?.netRealizedPnlUsdt || 0) >= 0 ? '+' : ''}${formatUsd(
                stats?.netRealizedPnlUsdt || 0
              )}`,
              sub: 'Net after sim fees',
              color: (stats?.netRealizedPnlUsdt || 0) >= 0 ? '#00e676' : '#ff3d00',
            },
            {
              label: 'Total Closed Trades',
              value: String(stats?.totalTrades || 0),
              sub: `${orderHistory.length} total orders`,
              color: '#f8fafc',
            },
          ].map((kpi) => (
            <Box
              key={kpi.label}
              sx={{
                p: 1.35,
                borderRadius: '10px',
                bgcolor: 'rgba(8, 10, 16, 0.68)',
                border: '1px solid rgba(255,255,255,0.05)',
              }}
            >
              <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 700, fontSize: '0.65rem' }}>
                {kpi.label}
              </Typography>
              <Typography
                className="portfolio-mono"
                sx={{ fontWeight: 800, fontSize: '1.05rem', color: kpi.color, mt: 0.25 }}
              >
                {kpi.value}
              </Typography>
              <Typography variant="caption" sx={{ color: 'text.secondary', fontSize: '0.64rem' }}>
                {kpi.sub}
              </Typography>
            </Box>
          ))}
        </Box>

        {/* Journal Sub-Tabs: Trade History | Order History */}
        <Tabs
          value={journalTab}
          onChange={(_, v) => setJournalTab(v)}
          variant="scrollable"
          scrollButtons="auto"
          allowScrollButtonsMobile
          sx={{
            minHeight: 36,
            mb: 1.25,
            borderBottom: '1px solid rgba(255,255,255,0.06)',
            '& .MuiTab-root': { minHeight: 36, fontWeight: 700, fontSize: '0.8rem' },
          }}
        >
          <Tab label={`Trade History (${trades.length})`} />
          <Tab label={`Order History (${orderHistory.length})`} />
        </Tabs>

        {journalTab === 0 && (
          <Box className="portfolio-table-scroll">
            {trades.length === 0 ? (
              <Box sx={{ py: 3.5, textAlign: 'center' }}>
                <Typography variant="body2" color="text.secondary">
                  No closed paper trades yet. Close an open position or let Take Profit / Stop Loss execute to populate your journal.
                </Typography>
              </Box>
            ) : (
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Closed Time</TableCell>
                    <TableCell>Pair</TableCell>
                    <TableCell>Side / Lev</TableCell>
                    <TableCell align="right">Entry Price</TableCell>
                    <TableCell align="right">Exit Price</TableCell>
                    <TableCell align="right">Qty</TableCell>
                    <TableCell align="right">Fees</TableCell>
                    <TableCell align="right">Realized PnL (ROE%)</TableCell>
                    <TableCell>Trigger</TableCell>
                    <TableCell align="right">Share</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {trades.map((t) => {
                    const win = t.realizedPnlUsdt >= 0;
                    return (
                      <TableRow key={t.id} hover>
                        <TableCell sx={{ fontSize: '0.74rem', color: 'text.secondary', whiteSpace: 'nowrap' }}>
                          {formatDateTime(t.closedAt)}
                        </TableCell>
                        <TableCell sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
                          {t.symbol.replace(/USDT$/, '')}/USDT
                        </TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>
                          <Chip
                            size="small"
                            label={`${t.side.toUpperCase()} ${
                              t.marketType === 'spot' ? 'SPOT' : `${t.leverage}x`
                            }`}
                            sx={{
                              height: 20,
                              fontSize: '0.64rem',
                              color: t.side === 'long' ? '#00e676' : '#ff3d00',
                            }}
                          />
                        </TableCell>
                        <TableCell align="right" className="portfolio-mono" sx={{ whiteSpace: 'nowrap' }}>
                          {formatSmartPrice(t.entryPrice)}
                        </TableCell>
                        <TableCell align="right" className="portfolio-mono" sx={{ whiteSpace: 'nowrap' }}>
                          {formatSmartPrice(t.exitPrice)}
                        </TableCell>
                        <TableCell align="right" className="portfolio-mono" sx={{ whiteSpace: 'nowrap' }}>
                          {formatQty(t.quantity)}
                        </TableCell>
                        <TableCell align="right" className="portfolio-mono" sx={{ color: 'text.secondary', whiteSpace: 'nowrap' }}>
                          {formatUsd(t.feeUsdt, 4)}
                        </TableCell>
                        <TableCell
                          align="right"
                          className="portfolio-mono"
                          sx={{
                            fontWeight: 800,
                            color: win ? '#00e676' : '#ff3d00',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {win ? '+' : ''}
                          {formatUsd(t.realizedPnlUsdt)} ({win ? '+' : ''}
                          {t.roePct.toFixed(2)}%)
                        </TableCell>
                        <TableCell sx={{ whiteSpace: 'nowrap' }}>
                          <Chip
                            size="small"
                            label={t.closeReason.replace(/_/g, ' ')}
                            sx={{
                              height: 20,
                              fontSize: '0.62rem',
                              color:
                                t.closeReason === 'LIQUIDATION'
                                  ? '#ff3d00'
                                  : t.closeReason === 'TAKE_PROFIT'
                                  ? '#00e676'
                                  : '#00e5ff',
                            }}
                          />
                        </TableCell>
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                          <Tooltip title="Download Shareable Paper Trade PNG Card">
                            <Chip
                              size="small"
                              icon={<ImageIcon sx={{ fontSize: '13px !important', color: '#ffab00 !important' }} />}
                              label="PNG Card"
                              clickable
                              onClick={() =>
                                exportTradeCardPng({
                                  mode: 'SIMULATED_RESULT',
                                  isClosed: true,
                                  symbol: t.symbol,
                                  side: t.side,
                                  marketType: t.marketType,
                                  leverage: t.leverage,
                                  entryPrice: t.entryPrice,
                                  exitOrMarkPrice: t.exitPrice,
                                  quantity: t.quantity,
                                  margin: t.marginUsdt,
                                  pnl: t.realizedPnlUsdt,
                                  roi: t.roePct,
                                  fees: t.feeUsdt,
                                  statusLabel: String(t.closeReason || 'CLOSED').replace(/_/g, ' '),
                                  timestamp: t.closedAt,
                                }).catch(() => {})
                              }
                              sx={{
                                height: 22,
                                fontSize: '0.64rem',
                                fontWeight: 700,
                                color: '#ffab00',
                                bgcolor: 'rgba(255, 171, 0, 0.1)',
                                borderColor: 'rgba(255, 171, 0, 0.32)',
                              }}
                            />
                          </Tooltip>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </Box>
        )}

        {journalTab === 1 && (
          <Box className="portfolio-table-scroll">
            {orderHistory.length === 0 ? (
              <Box sx={{ py: 3.5, textAlign: 'center' }}>
                <Typography variant="body2" color="text.secondary">
                  No paper orders submitted yet.
                </Typography>
              </Box>
            ) : (
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>Time</TableCell>
                    <TableCell>Pair</TableCell>
                    <TableCell>Type / Side</TableCell>
                    <TableCell align="right">Order Price</TableCell>
                    <TableCell align="right">Fill Price</TableCell>
                    <TableCell align="right">Qty</TableCell>
                    <TableCell align="right">Margin</TableCell>
                    <TableCell align="right">Fee</TableCell>
                    <TableCell>Status</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {orderHistory.map((o) => (
                    <TableRow key={o.id} hover>
                      <TableCell sx={{ fontSize: '0.74rem', color: 'text.secondary', whiteSpace: 'nowrap' }}>
                        {formatDateTime(o.createdAt)}
                      </TableCell>
                      <TableCell sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
                        {o.symbol.replace(/USDT$/, '')}/USDT
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        <Chip
                          size="small"
                          label={`${o.orderType.toUpperCase()} ${o.side.toUpperCase()} ${
                            o.marketType === 'spot' ? 'SPOT' : `${o.leverage}x`
                          }`}
                          sx={{
                            height: 20,
                            fontSize: '0.64rem',
                            color: o.side === 'long' ? '#00e676' : '#ff3d00',
                          }}
                        />
                      </TableCell>
                      <TableCell align="right" className="portfolio-mono" sx={{ whiteSpace: 'nowrap' }}>
                        {formatSmartPrice(o.price)}
                      </TableCell>
                      <TableCell align="right" className="portfolio-mono" sx={{ whiteSpace: 'nowrap' }}>
                        {o.filledPrice ? formatSmartPrice(o.filledPrice) : '—'}
                      </TableCell>
                      <TableCell align="right" className="portfolio-mono" sx={{ whiteSpace: 'nowrap' }}>
                        {formatQty(o.quantity)}
                      </TableCell>
                      <TableCell align="right" className="portfolio-mono" sx={{ whiteSpace: 'nowrap' }}>
                        {formatUsd(o.marginUsdt)}
                      </TableCell>
                      <TableCell align="right" className="portfolio-mono" sx={{ whiteSpace: 'nowrap' }}>
                        {formatUsd(o.feeUsdt, 4)}
                      </TableCell>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        <Chip
                          size="small"
                          label={o.status}
                          sx={{
                            height: 20,
                            fontSize: '0.62rem',
                            color:
                              o.status === 'FILLED'
                                ? '#00e676'
                                : o.status === 'OPEN'
                                ? '#00e5ff'
                                : 'text.secondary',
                          }}
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Box>
        )}
      </Box>
    </Box>
  );
}

export default PortfolioView;
