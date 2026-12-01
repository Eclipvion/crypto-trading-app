import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Box, Typography, CircularProgress, IconButton, Tooltip } from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import VerifiedIcon from '@mui/icons-material/Verified';
import AccessTimeIcon from '@mui/icons-material/AccessTime';

import {
  subscribeOrderBook,
  subscribeMarketTrades,
  requestBackendFilteredTrades,
  fetchFuturesIntel,
} from '../../services/marketIntelClient';
import {
  NEON_GREEN,
  NEON_RED,
  NEON_CYAN,
  AMBER,
  glassCard,
  fmtPrice,
  formatRawPrice,
} from './constants';

const TRADE_FILTERS = [
  { label: 'All', minUsdt: 0 },
  { label: '>= $5K', minUsdt: 5000 },
  { label: '>= $25K', minUsdt: 25000 },
  { label: '>= $100K', minUsdt: 100000 },
];

function fmtCompactUsdt(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return '—';
  if (num >= 1e9) return `$${(num / 1e9).toFixed(2)}B`;
  if (num >= 1e6) return `$${(num / 1e6).toFixed(2)}M`;
  if (num >= 1e3) return `$${(num / 1e3).toFixed(2)}K`;
  return `$${num.toFixed(2)}`;
}

function fmtCoinQty(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return '0';
  if (num >= 1e6) return `${(num / 1e6).toFixed(2)}M`;
  if (num >= 1e3) return num.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (num >= 1) return num.toFixed(4);
  return num.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
}

function fmtClockTime(ts) {
  const num = Number(ts);
  if (!Number.isFinite(num) || num <= 0) return '—';
  try {
    return new Date(num).toLocaleTimeString([], { hour12: false });
  } catch (e) {
    return '—';
  }
}

function fmtCountdown(targetMs, nowMs) {
  const target = Number(targetMs);
  if (!Number.isFinite(target) || target <= 0) return '—';
  const diff = Math.max(0, Math.floor((target - nowMs) / 1000));
  const hrs = String(Math.floor(diff / 3600)).padStart(2, '0');
  const mins = String(Math.floor((diff % 3600) / 60)).padStart(2, '0');
  const secs = String(diff % 60).padStart(2, '0');
  return `${hrs}:${mins}:${secs}`;
}

/**
 * Real-time Cumulative Liquidity Wall SVG Curve (Bids vs Asks)
 */
function CumulativeDepthSvg({ bids, asks, midPrice }) {
  if (!Array.isArray(bids) || !Array.isArray(asks) || (bids.length < 2 && asks.length < 2)) {
    return (
      <Box
        sx={{
          height: '185px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'rgba(255,255,255,0.38)',
          fontFamily: "'Space Grotesk', sans-serif",
          fontSize: '0.78rem',
        }}
      >
        Awaiting order book depth levels…
      </Box>
    );
  }

  const W = 640;
  const H = 185;
  const PAD_L = 52;
  const PAD_R = 16;
  const PAD_T = 16;
  const PAD_B = 26;
  const plotW = W - PAD_L - PAD_R;
  const plotH = H - PAD_T - PAD_B;
  const centerX = PAD_L + plotW / 2;
  const baseY = PAD_T + plotH;

  // Bids come sorted highest -> lowest (bestBid at index 0)
  // Asks come sorted lowest -> highest (bestAsk at index 0)
  const maxCumUsdt = Math.max(
    bids[bids.length - 1]?.cumUsdt || 0,
    asks[asks.length - 1]?.cumUsdt || 0,
    1
  );

  const getY = (cumVal) => baseY - (Math.min(cumVal, maxCumUsdt) / maxCumUsdt) * plotH;

  // Map bid index 0..(N-1) from centerX leftward to PAD_L (staircase wall)
  const bidStepPts = [];
  if (bids.length > 0) {
    bidStepPts.push(`${centerX - 2},${baseY}`);
    const denom = Math.max(1, bids.length - 1);
    for (let i = 0; i < bids.length; i++) {
      const x = centerX - 2 - (i / denom) * (plotW / 2 - 4);
      const y = getY(bids[i].cumUsdt);
      if (i > 0) {
        const prevY = getY(bids[i - 1].cumUsdt);
        bidStepPts.push(`${x.toFixed(1)},${prevY.toFixed(1)}`);
      }
      bidStepPts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }
  }
  const bidLineStr = bidStepPts.join(' ');
  const bidAreaStr =
    bidStepPts.length > 0 ? `${bidLineStr} ${PAD_L},${baseY} ${centerX - 2},${baseY}` : '';

  // Map ask index 0..(M-1) from centerX rightward to PAD_L + plotW (staircase wall)
  const askStepPts = [];
  if (asks.length > 0) {
    askStepPts.push(`${centerX + 2},${baseY}`);
    const denom = Math.max(1, asks.length - 1);
    for (let i = 0; i < asks.length; i++) {
      const x = centerX + 2 + (i / denom) * (plotW / 2 - 4);
      const y = getY(asks[i].cumUsdt);
      if (i > 0) {
        const prevY = getY(asks[i - 1].cumUsdt);
        askStepPts.push(`${x.toFixed(1)},${prevY.toFixed(1)}`);
      }
      askStepPts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }
  }
  const askLineStr = askStepPts.join(' ');
  const askAreaStr =
    askStepPts.length > 0
      ? `${askLineStr} ${PAD_L + plotW},${baseY} ${centerX + 2},${baseY}`
      : '';

  const yTicks = [0.25, 0.5, 0.75, 1.0];
  const minBidPrice = bids[bids.length - 1]?.price;
  const maxAskPrice = asks[asks.length - 1]?.price;

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      style={{ width: '100%', height: '185px', display: 'block' }}
    >
      <defs>
        <linearGradient id="depthBidGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={NEON_GREEN} stopOpacity="0.34" />
          <stop offset="100%" stopColor={NEON_GREEN} stopOpacity="0.02" />
        </linearGradient>
        <linearGradient id="depthAskGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={NEON_RED} stopOpacity="0.34" />
          <stop offset="100%" stopColor={NEON_RED} stopOpacity="0.02" />
        </linearGradient>
      </defs>

      {/* Horizontal cumulative USDT grid lines */}
      {yTicks.map((ratio, idx) => {
        const y = baseY - ratio * plotH;
        return (
          <g key={idx}>
            <line
              x1={PAD_L}
              y1={y}
              x2={W - PAD_R}
              y2={y}
              stroke="rgba(255,255,255,0.05)"
              strokeDasharray="3 3"
            />
            <text
              x={PAD_L - 6}
              y={y + 3}
              textAnchor="end"
              fill="rgba(255,255,255,0.42)"
              fontSize="9.5"
              fontFamily="'JetBrains Mono', monospace"
            >
              {fmtCompactUsdt(maxCumUsdt * ratio)}
            </text>
          </g>
        );
      })}

      {/* Baseline */}
      <line x1={PAD_L} y1={baseY} x2={W - PAD_R} y2={baseY} stroke="rgba(255,255,255,0.1)" />

      {/* Mid-price divider */}
      <line
        x1={centerX}
        y1={PAD_T}
        x2={centerX}
        y2={baseY}
        stroke="rgba(0,229,255,0.38)"
        strokeDasharray="4 3"
      />

      {/* Cumulative Bid Liquidity Wall */}
      {bidAreaStr && <polygon points={bidAreaStr} fill="url(#depthBidGrad)" />}
      {bidLineStr && (
        <polyline
          points={bidLineStr}
          fill="none"
          stroke={NEON_GREEN}
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
      )}

      {/* Cumulative Ask Liquidity Wall */}
      {askAreaStr && <polygon points={askAreaStr} fill="url(#depthAskGrad)" />}
      {askLineStr && (
        <polyline
          points={askLineStr}
          fill="none"
          stroke={NEON_RED}
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
      )}

      {/* X-axis price bounds */}
      {minBidPrice && (
        <text
          x={PAD_L + 2}
          y={H - 7}
          textAnchor="start"
          fill={NEON_GREEN}
          fontSize="10"
          fontFamily="'JetBrains Mono', monospace"
        >
          {fmtPrice(minBidPrice)}
        </text>
      )}
      {midPrice && (
        <text
          x={centerX}
          y={H - 7}
          textAnchor="middle"
          fill={NEON_CYAN}
          fontSize="10"
          fontWeight="700"
          fontFamily="'JetBrains Mono', monospace"
        >
          Mid {fmtPrice(midPrice)}
        </text>
      )}
      {maxAskPrice && (
        <text
          x={W - PAD_R - 2}
          y={H - 7}
          textAnchor="end"
          fill={NEON_RED}
          fontSize="10"
          fontFamily="'JetBrains Mono', monospace"
        >
          {fmtPrice(maxAskPrice)}
        </text>
      )}
    </svg>
  );
}

const MarketIntelTab = ({ symbol, coinName = 'BTC' }) => {
  const activeSymbol = symbol || `${coinName}USDT`;

  const [book, setBook] = useState(null);
  const [bookLoading, setBookLoading] = useState(true);

  const [tradesFeed, setTradesFeed] = useState({
    trades: [],
    source: 'CONNECTING…',
    updatedAt: null,
    loaded: false,
    error: null,
  });
  const [minTradeFilter, setMinTradeFilter] = useState(0);

  const [futures, setFutures] = useState(null);
  const [futuresLoading, setFuturesLoading] = useState(true);
  const [refreshingFutures, setRefreshingFutures] = useState(false);

  const [nowMs, setNowMs] = useState(() => Date.now());

  // 1s live clock for Next-Funding Countdown HH:MM:SS
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Subscribe to synchronized Top-20 Order Book
  useEffect(() => {
    if (!activeSymbol) return undefined;
    setBook(null);
    setBookLoading(true);

    const unsub = subscribeOrderBook(activeSymbol, (nextBook) => {
      setBook(nextBook);
      setBookLoading(false);
    });

    return () => {
      unsub();
    };
  }, [activeSymbol]);

  // Subscribe to Market Trades stream
  useEffect(() => {
    if (!activeSymbol) return undefined;
    setTradesFeed({
      trades: [],
      source: 'CONNECTING…',
      updatedAt: null,
      loaded: false,
      error: null,
    });

    const unsub = subscribeMarketTrades(activeSymbol, (payload) => {
      setTradesFeed(payload);
    });

    return () => {
      unsub();
    };
  }, [activeSymbol]);

  const handleSelectTradeFilter = (minUsdt) => {
    setMinTradeFilter(minUsdt);
    requestBackendFilteredTrades(activeSymbol, minUsdt);
  };

  const loadFutures = useCallback(
    async (force = false) => {
      if (!activeSymbol) return;
      if (force) setRefreshingFutures(true);
      else setFuturesLoading(true);

      try {
        const res = await fetchFuturesIntel(activeSymbol, force);
        setFutures(res);
      } catch (e) {
        setFutures(null);
      } finally {
        setFuturesLoading(false);
        setRefreshingFutures(false);
      }
    },
    [activeSymbol]
  );

  // Initial + periodic 20s refresh for Public Futures Intelligence
  useEffect(() => {
    loadFutures(false);
    const interval = setInterval(() => {
      loadFutures(true);
    }, 20000);
    return () => clearInterval(interval);
  }, [loadFutures]);

  const filteredTrades = useMemo(() => {
    const all = tradesFeed.trades || [];
    if (minTradeFilter <= 0) return all.slice(0, 60);
    return all.filter((t) => t.valueUsdt >= minTradeFilter).slice(0, 60);
  }, [tradesFeed.trades, minTradeFilter]);

  const tapeFlowSummary = useMemo(() => {
    let buyUsdt = 0;
    let sellUsdt = 0;
    for (let i = 0; i < filteredTrades.length; i++) {
      const t = filteredTrades[i];
      if (t.side === 'BUY') buyUsdt += t.valueUsdt;
      else sellUsdt += t.valueUsdt;
    }
    const tot = buyUsdt + sellUsdt;
    return {
      buyUsdt,
      sellUsdt,
      buyPct: tot > 0 ? (buyUsdt / tot) * 100 : 50,
    };
  }, [filteredTrades]);

  const maxBookSideCum = useMemo(() => {
    if (!book) return 1;
    const maxB = book.bids?.[book.bids.length - 1]?.cumUsdt || 0;
    const maxA = book.asks?.[book.asks.length - 1]?.cumUsdt || 0;
    return Math.max(maxB, maxA, 1);
  }, [book]);

  const renderMetricFooter = (metric) => (
    <Box
      sx={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        mt: 'auto',
        pt: 1,
        borderTop: '1px solid rgba(255,255,255,0.04)',
      }}
    >
      <Typography
        sx={{
          fontSize: '0.6rem',
          color: 'rgba(255,255,255,0.38)',
          fontFamily: "'Space Grotesk', sans-serif",
          fontWeight: 600,
        }}
      >
        {metric?.source || futures?.source || 'EXCHANGE'}
      </Typography>
      <Typography
        sx={{
          fontSize: '0.6rem',
          color: 'rgba(255,255,255,0.38)',
          fontFamily: "'JetBrains Mono', monospace",
        }}
      >
        {fmtClockTime(metric?.updatedAt || futures?.updatedAt)}
      </Typography>
    </Box>
  );

  const renderUnavailableState = (reason) => (
    <Box
      sx={{
        py: 1.5,
        px: 1.25,
        borderRadius: '8px',
        bgcolor: 'rgba(255,255,255,0.02)',
        border: '1px dashed rgba(255,255,255,0.1)',
        my: 0.75,
      }}
    >
      <Typography
        sx={{
          fontSize: '0.74rem',
          fontWeight: 700,
          color: AMBER,
          fontFamily: "'Space Grotesk', sans-serif",
          mb: 0.25,
        }}
      >
        Unavailable
      </Typography>
      <Typography
        sx={{
          fontSize: '0.66rem',
          color: 'rgba(255,255,255,0.45)',
          fontFamily: "'Space Grotesk', sans-serif",
          lineHeight: 1.35,
        }}
      >
        {reason || 'Spot-only pair or regionally restricted endpoint.'}
      </Typography>
    </Box>
  );

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.25, width: '100%' }}>
      {/* ══ SECTION 1: PUBLIC FUTURES INTELLIGENCE DASHBOARD ══ */}
      <Box sx={{ ...glassCard, p: { xs: 1.5, sm: 2.25 } }}>
        <Box
          sx={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 1,
            mb: 1.75,
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
            <Typography
              sx={{
                fontSize: '0.72rem',
                color: NEON_CYAN,
                fontFamily: "'Space Grotesk', sans-serif",
                fontWeight: 800,
                textTransform: 'uppercase',
                letterSpacing: '0.9px',
              }}
            >
              Public Perpetual Futures Intelligence · {activeSymbol}
            </Typography>
            {futures?.isSpotOnly && (
              <Box
                sx={{
                  px: 1,
                  py: 0.2,
                  borderRadius: '6px',
                  bgcolor: 'rgba(245, 158, 11, 0.12)',
                  border: '1px solid rgba(245, 158, 11, 0.35)',
                  color: AMBER,
                  fontSize: '0.64rem',
                  fontWeight: 700,
                  fontFamily: "'Space Grotesk', sans-serif",
                }}
              >
                SPOT-ONLY PAIR
              </Box>
            )}
          </Box>

          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            {futures?.updatedAt && (
              <Typography
                sx={{
                  fontSize: '0.66rem',
                  color: 'rgba(255,255,255,0.45)',
                  fontFamily: "'JetBrains Mono', monospace",
                }}
              >
                {futures.source} • {fmtClockTime(futures.updatedAt)}
              </Typography>
            )}
            <Tooltip title="Refresh Public Futures Data">
              <IconButton
                size="small"
                onClick={() => loadFutures(true)}
                sx={{
                  color: NEON_CYAN,
                  border: '1px solid rgba(0,229,255,0.25)',
                  borderRadius: '7px',
                  p: 0.45,
                }}
              >
                <RefreshIcon
                  sx={{
                    fontSize: 15,
                    animation: refreshingFutures ? 'spin 0.9s linear infinite' : 'none',
                    '@keyframes spin': {
                      '0%': { transform: 'rotate(0deg)' },
                      '100%': { transform: 'rotate(360deg)' },
                    },
                  }}
                />
              </IconButton>
            </Tooltip>
          </Box>
        </Box>

        {futuresLoading && !futures ? (
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', py: 3, gap: 1.5 }}>
            <CircularProgress size={20} sx={{ color: NEON_CYAN }} />
            <Typography sx={{ fontSize: '0.78rem', color: 'rgba(255,255,255,0.45)', fontFamily: "'Space Grotesk', sans-serif" }}>
              Querying public perpetual futures metrics…
            </Typography>
          </Box>
        ) : (
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: {
                xs: '1fr',
                sm: 'repeat(2, minmax(0, 1fr))',
                xl: 'repeat(5, minmax(0, 1fr))',
              },
              gap: 1.5,
            }}
          >
            {/* Card 1: Mark Price & Index Price */}
            <Box
              sx={{
                p: 1.5,
                borderRadius: '10px',
                bgcolor: 'rgba(255,255,255,0.02)',
                border: '1px solid rgba(255,255,255,0.06)',
                display: 'flex',
                flexDirection: 'column',
              }}
            >
              <Typography
                sx={{
                  fontSize: '0.63rem',
                  color: 'rgba(255,255,255,0.45)',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.5px',
                  fontFamily: "'Space Grotesk', sans-serif",
                  mb: 0.75,
                }}
              >
                Mark &amp; Index Price
              </Typography>
              {futures?.markIndex?.available ? (
                <Box sx={{ mb: 1 }}>
                  <Typography
                    sx={{
                      fontSize: '1.02rem',
                      fontWeight: 800,
                      color: '#f8fafc',
                      fontFamily: "'JetBrains Mono', monospace",
                    }}
                  >
                    {fmtPrice(futures.markIndex.markPrice)}
                  </Typography>
                  <Typography
                    sx={{
                      fontSize: '0.72rem',
                      color: 'rgba(255,255,255,0.58)',
                      fontFamily: "'JetBrains Mono', monospace",
                      mt: 0.3,
                    }}
                  >
                    Index:{' '}
                    {futures.markIndex.indexPrice !== null
                      ? fmtPrice(futures.markIndex.indexPrice)
                      : 'N/A'}
                  </Typography>
                  {futures.markIndex.basisPct !== null && (
                    <Typography
                      sx={{
                        fontSize: '0.66rem',
                        fontWeight: 700,
                        color: futures.markIndex.basisPct >= 0 ? NEON_GREEN : NEON_RED,
                        fontFamily: "'JetBrains Mono', monospace",
                        mt: 0.25,
                      }}
                    >
                      Basis: {futures.markIndex.basisPct >= 0 ? '+' : ''}
                      {futures.markIndex.basisPct.toFixed(4)}%
                    </Typography>
                  )}
                </Box>
              ) : (
                renderUnavailableState(futures?.markIndex?.reason)
              )}
              {renderMetricFooter(futures?.markIndex)}
            </Box>

            {/* Card 2: Funding Rate + Live Next-Funding Countdown */}
            <Box
              sx={{
                p: 1.5,
                borderRadius: '10px',
                bgcolor: 'rgba(255,255,255,0.02)',
                border: '1px solid rgba(255,255,255,0.06)',
                display: 'flex',
                flexDirection: 'column',
              }}
            >
              <Typography
                sx={{
                  fontSize: '0.63rem',
                  color: 'rgba(255,255,255,0.45)',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.5px',
                  fontFamily: "'Space Grotesk', sans-serif",
                  mb: 0.75,
                }}
              >
                Funding Rate &amp; Countdown
              </Typography>
              {futures?.funding?.available ? (
                <Box sx={{ mb: 1 }}>
                  <Typography
                    sx={{
                      fontSize: '1.05rem',
                      fontWeight: 800,
                      color: futures.funding.fundingRatePct >= 0 ? NEON_GREEN : NEON_RED,
                      fontFamily: "'JetBrains Mono', monospace",
                    }}
                  >
                    {futures.funding.fundingRatePct >= 0 ? '+' : ''}
                    {futures.funding.fundingRatePct.toFixed(4)}%
                  </Typography>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.6, mt: 0.5 }}>
                    <AccessTimeIcon sx={{ fontSize: 13, color: NEON_CYAN }} />
                    <Typography
                      sx={{
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        color: NEON_CYAN,
                        fontFamily: "'JetBrains Mono', monospace",
                      }}
                    >
                      Next: {fmtCountdown(futures.funding.nextFundingTime, nowMs)}
                    </Typography>
                  </Box>
                </Box>
              ) : (
                renderUnavailableState(futures?.funding?.reason)
              )}
              {renderMetricFooter(futures?.funding)}
            </Box>

            {/* Card 3: Open Interest (Coins & USDT) */}
            <Box
              sx={{
                p: 1.5,
                borderRadius: '10px',
                bgcolor: 'rgba(255,255,255,0.02)',
                border: '1px solid rgba(255,255,255,0.06)',
                display: 'flex',
                flexDirection: 'column',
              }}
            >
              <Typography
                sx={{
                  fontSize: '0.63rem',
                  color: 'rgba(255,255,255,0.45)',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.5px',
                  fontFamily: "'Space Grotesk', sans-serif",
                  mb: 0.75,
                }}
              >
                Open Interest
              </Typography>
              {futures?.openInterest?.available ? (
                <Box sx={{ mb: 1 }}>
                  <Typography
                    sx={{
                      fontSize: '1.02rem',
                      fontWeight: 800,
                      color: '#f8fafc',
                      fontFamily: "'JetBrains Mono', monospace",
                    }}
                  >
                    {futures.openInterest.openInterestUsdt !== null
                      ? fmtCompactUsdt(futures.openInterest.openInterestUsdt)
                      : `${fmtCoinQty(futures.openInterest.openInterestCoins)} ${coinName}`}
                  </Typography>
                  <Typography
                    sx={{
                      fontSize: '0.72rem',
                      color: 'rgba(255,255,255,0.58)',
                      fontFamily: "'JetBrains Mono', monospace",
                      mt: 0.35,
                    }}
                  >
                    {fmtCoinQty(futures.openInterest.openInterestCoins)} {coinName}
                  </Typography>
                </Box>
              ) : (
                renderUnavailableState(futures?.openInterest?.reason)
              )}
              {renderMetricFooter(futures?.openInterest)}
            </Box>

            {/* Card 4: Global Long/Short Account Ratio */}
            <Box
              sx={{
                p: 1.5,
                borderRadius: '10px',
                bgcolor: 'rgba(255,255,255,0.02)',
                border: '1px solid rgba(255,255,255,0.06)',
                display: 'flex',
                flexDirection: 'column',
              }}
            >
              <Typography
                sx={{
                  fontSize: '0.63rem',
                  color: 'rgba(255,255,255,0.45)',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.5px',
                  fontFamily: "'Space Grotesk', sans-serif",
                  mb: 0.75,
                }}
              >
                Global L/S Account Ratio (5m)
              </Typography>
              {futures?.longShortAccountRatio?.available ? (
                <Box sx={{ mb: 1 }}>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', mb: 0.5 }}>
                    <Typography
                      sx={{
                        fontSize: '0.95rem',
                        fontWeight: 800,
                        color:
                          futures.longShortAccountRatio.ratio >= 1 ? NEON_GREEN : NEON_RED,
                        fontFamily: "'JetBrains Mono', monospace",
                      }}
                    >
                      {futures.longShortAccountRatio.ratio.toFixed(2)}x
                    </Typography>
                    <Typography
                      sx={{
                        fontSize: '0.66rem',
                        color: 'rgba(255,255,255,0.55)',
                        fontFamily: "'JetBrains Mono', monospace",
                      }}
                    >
                      {futures.longShortAccountRatio.longPct.toFixed(1)}% L /{' '}
                      {futures.longShortAccountRatio.shortPct.toFixed(1)}% S
                    </Typography>
                  </Box>
                  <Box
                    sx={{
                      height: 8,
                      width: '100%',
                      borderRadius: '99px',
                      bgcolor: 'rgba(255,85,85,0.28)',
                      overflow: 'hidden',
                    }}
                  >
                    <Box
                      sx={{
                        width: `${Math.min(100, Math.max(0, futures.longShortAccountRatio.longPct))}%`,
                        height: '100%',
                        bgcolor: NEON_GREEN,
                        transition: 'width 0.35s ease',
                      }}
                    />
                  </Box>
                </Box>
              ) : (
                renderUnavailableState(futures?.longShortAccountRatio?.reason)
              )}
              {renderMetricFooter(futures?.longShortAccountRatio)}
            </Box>

            {/* Card 5: Taker Buy/Sell Volume Ratio */}
            <Box
              sx={{
                p: 1.5,
                borderRadius: '10px',
                bgcolor: 'rgba(255,255,255,0.02)',
                border: '1px solid rgba(255,255,255,0.06)',
                display: 'flex',
                flexDirection: 'column',
              }}
            >
              <Typography
                sx={{
                  fontSize: '0.63rem',
                  color: 'rgba(255,255,255,0.45)',
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.5px',
                  fontFamily: "'Space Grotesk', sans-serif",
                  mb: 0.75,
                }}
              >
                Taker Buy/Sell Vol Ratio (5m)
              </Typography>
              {futures?.takerVolumeRatio?.available ? (
                <Box sx={{ mb: 1 }}>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', mb: 0.5 }}>
                    <Typography
                      sx={{
                        fontSize: '0.95rem',
                        fontWeight: 800,
                        color:
                          futures.takerVolumeRatio.buySellRatio >= 1 ? NEON_GREEN : NEON_RED,
                        fontFamily: "'JetBrains Mono', monospace",
                      }}
                    >
                      {futures.takerVolumeRatio.buySellRatio.toFixed(2)}x
                    </Typography>
                    <Typography
                      sx={{
                        fontSize: '0.66rem',
                        color: 'rgba(255,255,255,0.55)',
                        fontFamily: "'JetBrains Mono', monospace",
                      }}
                    >
                      {futures.takerVolumeRatio.buyPct.toFixed(1)}% Buy
                    </Typography>
                  </Box>
                  <Box
                    sx={{
                      height: 8,
                      width: '100%',
                      borderRadius: '99px',
                      bgcolor: 'rgba(255,85,85,0.28)',
                      overflow: 'hidden',
                    }}
                  >
                    <Box
                      sx={{
                        width: `${Math.min(100, Math.max(0, futures.takerVolumeRatio.buyPct))}%`,
                        height: '100%',
                        bgcolor: NEON_GREEN,
                        transition: 'width 0.35s ease',
                      }}
                    />
                  </Box>
                </Box>
              ) : (
                renderUnavailableState(futures?.takerVolumeRatio?.reason)
              )}
              {renderMetricFooter(futures?.takerVolumeRatio)}
            </Box>
          </Box>
        )}
      </Box>

      {/* ══ SECTION 2: ORDER BOOK LADDER + DEPTH WALL SVG | LARGE MARKET TRADES TAPE ══ */}
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', xl: 'minmax(0, 1.32fr) minmax(0, 1fr)' },
          gap: 2.25,
          alignItems: 'start',
        }}
      >
        {/* LEFT COLUMN: Synchronized Top-20 Order Book + Cumulative Depth SVG */}
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.25, minWidth: 0 }}>
          {/* Visual Cumulative Depth Chart Card */}
          <Box sx={{ ...glassCard, p: { xs: 1.5, sm: 2 } }}>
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
              <Typography
                sx={{
                  fontSize: '0.7rem',
                  color: 'rgba(255,255,255,0.65)',
                  fontFamily: "'Space Grotesk', sans-serif",
                  fontWeight: 700,
                  textTransform: 'uppercase',
                  letterSpacing: '0.7px',
                }}
              >
                Cumulative Liquidity Depth Curve (Top-20 Bids vs Asks)
              </Typography>
              {book && (
                <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center' }}>
                  <Typography
                    sx={{
                      fontSize: '0.66rem',
                      color: NEON_GREEN,
                      fontWeight: 700,
                      fontFamily: "'JetBrains Mono', monospace",
                    }}
                  >
                    Bids: {fmtCompactUsdt(book.totalBidUsdt)}
                  </Typography>
                  <Typography
                    sx={{
                      fontSize: '0.66rem',
                      color: NEON_RED,
                      fontWeight: 700,
                      fontFamily: "'JetBrains Mono', monospace",
                    }}
                  >
                    Asks: {fmtCompactUsdt(book.totalAskUsdt)}
                  </Typography>
                </Box>
              )}
            </Box>
            <CumulativeDepthSvg
              bids={book?.bids || []}
              asks={book?.asks || []}
              midPrice={book?.midPrice || null}
            />
          </Box>

          {/* Top-20 Order Book Ladder Card */}
          <Box sx={{ ...glassCard, p: { xs: 1.5, sm: 2 } }}>
            {/* Header & Sync Badge */}
            <Box
              sx={{
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 1,
                mb: 1.25,
              }}
            >
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                <Typography
                  sx={{
                    fontSize: '0.72rem',
                    color: '#f8fafc',
                    fontFamily: "'Space Grotesk', sans-serif",
                    fontWeight: 800,
                    textTransform: 'uppercase',
                    letterSpacing: '0.8px',
                  }}
                >
                  Top-20 Order Book Ladder
                </Typography>

                {book?.synced ? (
                  <Tooltip
                    title={
                      book.lastUpdateId
                        ? `Last Update ID: ${book.lastUpdateId} | Gap Resyncs: ${book.gapResyncs || 0}`
                        : 'Live Order Book Snapshot'
                    }
                  >
                    <Box
                      sx={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 0.5,
                        px: 1,
                        py: 0.2,
                        borderRadius: '99px',
                        bgcolor: book.sequenceValidated
                          ? 'rgba(57, 255, 20, 0.1)'
                          : 'rgba(0, 229, 255, 0.1)',
                        border: `1px solid ${
                          book.sequenceValidated
                            ? 'rgba(57, 255, 20, 0.35)'
                            : 'rgba(0, 229, 255, 0.35)'
                        }`,
                        color: book.sequenceValidated ? NEON_GREEN : NEON_CYAN,
                        fontSize: '0.62rem',
                        fontWeight: 700,
                        fontFamily: "'Space Grotesk', sans-serif",
                      }}
                    >
                      <VerifiedIcon sx={{ fontSize: 12 }} />
                      <span>
                        {book.sequenceValidated
                          ? 'SYNCED • Sequence Validated'
                          : 'SYNCED • Snapshot'}
                      </span>
                    </Box>
                  </Tooltip>
                ) : (
                  <Box
                    sx={{
                      px: 1,
                      py: 0.2,
                      borderRadius: '99px',
                      bgcolor: 'rgba(245, 158, 11, 0.12)',
                      border: '1px solid rgba(245, 158, 11, 0.3)',
                      color: AMBER,
                      fontSize: '0.62rem',
                      fontWeight: 700,
                      fontFamily: "'Space Grotesk', sans-serif",
                    }}
                  >
                    {bookLoading ? 'BUFFERING & SYNCING…' : 'UNAVAILABLE'}
                  </Box>
                )}
              </Box>

              {book && (
                <Typography
                  sx={{
                    fontSize: '0.64rem',
                    color: 'rgba(255,255,255,0.45)',
                    fontFamily: "'JetBrains Mono', monospace",
                  }}
                >
                  {book.source} • {fmtClockTime(book.updatedAt)}
                </Typography>
              )}
            </Box>

            {/* Spread ($ & BPS) + Bid/Ask Imbalance Bar */}
            {book && (book.bids.length > 0 || book.asks.length > 0) && (
              <Box
                sx={{
                  p: 1.25,
                  mb: 1.5,
                  borderRadius: '9px',
                  bgcolor: 'rgba(0,0,0,0.32)',
                  border: '1px solid rgba(255,255,255,0.06)',
                }}
              >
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
                  <Typography
                    sx={{
                      fontSize: '0.72rem',
                      fontFamily: "'JetBrains Mono', monospace",
                      color: NEON_GREEN,
                      fontWeight: 700,
                    }}
                  >
                    Best Bid: {book.bestBid ? fmtPrice(book.bestBid) : '—'}
                  </Typography>

                  <Box
                    sx={{
                      px: 1.1,
                      py: 0.25,
                      borderRadius: '6px',
                      bgcolor: 'rgba(0, 229, 255, 0.08)',
                      border: '1px solid rgba(0, 229, 255, 0.22)',
                    }}
                  >
                    <Typography
                      sx={{
                        fontSize: '0.7rem',
                        fontFamily: "'JetBrains Mono', monospace",
                        color: NEON_CYAN,
                        fontWeight: 700,
                      }}
                    >
                      Spread:{' '}
                      {book.spreadUsd !== null
                        ? `$${formatRawPrice(book.spreadUsd)} (${book.spreadBps.toFixed(2)} bps)`
                        : '—'}
                    </Typography>
                  </Box>

                  <Typography
                    sx={{
                      fontSize: '0.72rem',
                      fontFamily: "'JetBrains Mono', monospace",
                      color: NEON_RED,
                      fontWeight: 700,
                    }}
                  >
                    Best Ask: {book.bestAsk ? fmtPrice(book.bestAsk) : '—'}
                  </Typography>
                </Box>

                {/* Bid vs Ask Imbalance Bar */}
                <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.4 }}>
                  <Typography
                    sx={{
                      fontSize: '0.64rem',
                      fontWeight: 700,
                      color: NEON_GREEN,
                      fontFamily: "'Space Grotesk', sans-serif",
                    }}
                  >
                    BID DEPTH {book.bidSharePct.toFixed(1)}%
                  </Typography>
                  <Typography
                    sx={{
                      fontSize: '0.64rem',
                      fontWeight: 700,
                      color: book.imbalancePct >= 0 ? NEON_GREEN : NEON_RED,
                      fontFamily: "'JetBrains Mono', monospace",
                    }}
                  >
                    Imbalance: {book.imbalancePct >= 0 ? '+' : ''}
                    {book.imbalancePct.toFixed(1)}%
                  </Typography>
                  <Typography
                    sx={{
                      fontSize: '0.64rem',
                      fontWeight: 700,
                      color: NEON_RED,
                      fontFamily: "'Space Grotesk', sans-serif",
                    }}
                  >
                    ASK DEPTH {book.askSharePct.toFixed(1)}%
                  </Typography>
                </Box>
                <Box
                  sx={{
                    height: 8,
                    borderRadius: '99px',
                    bgcolor: 'rgba(255, 85, 85, 0.28)',
                    overflow: 'hidden',
                  }}
                >
                  <Box
                    sx={{
                      width: `${Math.min(100, Math.max(0, book.bidSharePct))}%`,
                      height: '100%',
                      background: `linear-gradient(90deg, #10b981, ${NEON_GREEN})`,
                      transition: 'width 0.25s ease',
                    }}
                  />
                </Box>
              </Box>
            )}

            {bookLoading && !book ? (
              <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
                <CircularProgress size={24} sx={{ color: NEON_GREEN }} />
              </Box>
            ) : book?.error && book.bids.length === 0 ? (
              renderUnavailableState(book.error)
            ) : (
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
                  gap: 1.5,
                }}
              >
                {/* BIDS TABLE */}
                <Box sx={{ minWidth: 0 }}>
                  <Box
                    sx={{
                      display: 'grid',
                      gridTemplateColumns: '1.1fr 0.95fr 1fr',
                      px: 1,
                      pb: 0.6,
                      borderBottom: '1px solid rgba(57,255,20,0.15)',
                    }}
                  >
                    <Typography sx={{ fontSize: '0.62rem', color: 'rgba(255,255,255,0.42)', fontWeight: 700 }}>
                      BID PRICE
                    </Typography>
                    <Typography
                      sx={{ fontSize: '0.62rem', color: 'rgba(255,255,255,0.42)', fontWeight: 700, textAlign: 'right' }}
                    >
                      QTY ({coinName})
                    </Typography>
                    <Typography
                      sx={{ fontSize: '0.62rem', color: 'rgba(255,255,255,0.42)', fontWeight: 700, textAlign: 'right' }}
                    >
                      TOTAL (USDT)
                    </Typography>
                  </Box>

                  <Box sx={{ display: 'flex', flexDirection: 'column', gap: '2px', mt: 0.5 }}>
                    {(book?.bids || []).map((lvl, idx) => {
                      const depthPct = Math.min(100, (lvl.cumUsdt / maxBookSideCum) * 100);
                      return (
                        <Box
                          key={`bid-${lvl.price}-${idx}`}
                          sx={{
                            position: 'relative',
                            display: 'grid',
                            gridTemplateColumns: '1.1fr 0.95fr 1fr',
                            px: 1,
                            py: 0.42,
                            borderRadius: '4px',
                            overflow: 'hidden',
                            '&:hover': { bgcolor: 'rgba(57,255,20,0.08)' },
                          }}
                        >
                          <Box
                            sx={{
                              position: 'absolute',
                              top: 0,
                              bottom: 0,
                              right: 0,
                              width: `${depthPct}%`,
                              bgcolor: 'rgba(57, 255, 20, 0.11)',
                              pointerEvents: 'none',
                              transition: 'width 0.2s ease',
                            }}
                          />
                          <Typography
                            sx={{
                              position: 'relative',
                              fontSize: '0.73rem',
                              fontWeight: 700,
                              color: NEON_GREEN,
                              fontFamily: "'JetBrains Mono', monospace",
                            }}
                          >
                            {formatRawPrice(lvl.price)}
                          </Typography>
                          <Typography
                            sx={{
                              position: 'relative',
                              fontSize: '0.72rem',
                              color: '#e2e8f0',
                              textAlign: 'right',
                              fontFamily: "'JetBrains Mono', monospace",
                            }}
                          >
                            {fmtCoinQty(lvl.qty)}
                          </Typography>
                          <Typography
                            sx={{
                              position: 'relative',
                              fontSize: '0.72rem',
                              color: 'rgba(255,255,255,0.7)',
                              textAlign: 'right',
                              fontFamily: "'JetBrains Mono', monospace",
                            }}
                          >
                            {fmtCompactUsdt(lvl.totalUsdt)}
                          </Typography>
                        </Box>
                      );
                    })}
                  </Box>
                </Box>

                {/* ASKS TABLE */}
                <Box sx={{ minWidth: 0 }}>
                  <Box
                    sx={{
                      display: 'grid',
                      gridTemplateColumns: '1.1fr 0.95fr 1fr',
                      px: 1,
                      pb: 0.6,
                      borderBottom: '1px solid rgba(255,85,85,0.18)',
                    }}
                  >
                    <Typography sx={{ fontSize: '0.62rem', color: 'rgba(255,255,255,0.42)', fontWeight: 700 }}>
                      ASK PRICE
                    </Typography>
                    <Typography
                      sx={{ fontSize: '0.62rem', color: 'rgba(255,255,255,0.42)', fontWeight: 700, textAlign: 'right' }}
                    >
                      QTY ({coinName})
                    </Typography>
                    <Typography
                      sx={{ fontSize: '0.62rem', color: 'rgba(255,255,255,0.42)', fontWeight: 700, textAlign: 'right' }}
                    >
                      TOTAL (USDT)
                    </Typography>
                  </Box>

                  <Box sx={{ display: 'flex', flexDirection: 'column', gap: '2px', mt: 0.5 }}>
                    {(book?.asks || []).map((lvl, idx) => {
                      const depthPct = Math.min(100, (lvl.cumUsdt / maxBookSideCum) * 100);
                      return (
                        <Box
                          key={`ask-${lvl.price}-${idx}`}
                          sx={{
                            position: 'relative',
                            display: 'grid',
                            gridTemplateColumns: '1.1fr 0.95fr 1fr',
                            px: 1,
                            py: 0.42,
                            borderRadius: '4px',
                            overflow: 'hidden',
                            '&:hover': { bgcolor: 'rgba(255,85,85,0.08)' },
                          }}
                        >
                          <Box
                            sx={{
                              position: 'absolute',
                              top: 0,
                              bottom: 0,
                              left: 0,
                              width: `${depthPct}%`,
                              bgcolor: 'rgba(255, 85, 85, 0.12)',
                              pointerEvents: 'none',
                              transition: 'width 0.2s ease',
                            }}
                          />
                          <Typography
                            sx={{
                              position: 'relative',
                              fontSize: '0.73rem',
                              fontWeight: 700,
                              color: NEON_RED,
                              fontFamily: "'JetBrains Mono', monospace",
                            }}
                          >
                            {formatRawPrice(lvl.price)}
                          </Typography>
                          <Typography
                            sx={{
                              position: 'relative',
                              fontSize: '0.72rem',
                              color: '#e2e8f0',
                              textAlign: 'right',
                              fontFamily: "'JetBrains Mono', monospace",
                            }}
                          >
                            {fmtCoinQty(lvl.qty)}
                          </Typography>
                          <Typography
                            sx={{
                              position: 'relative',
                              fontSize: '0.72rem',
                              color: 'rgba(255,255,255,0.7)',
                              textAlign: 'right',
                              fontFamily: "'JetBrains Mono', monospace",
                            }}
                          >
                            {fmtCompactUsdt(lvl.totalUsdt)}
                          </Typography>
                        </Box>
                      );
                    })}
                  </Box>
                </Box>
              </Box>
            )}
          </Box>
        </Box>

        {/* RIGHT COLUMN: Large Market Trades Live Tape */}
        <Box sx={{ ...glassCard, p: { xs: 1.5, sm: 2 }, minWidth: 0 }}>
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
            <Typography
              sx={{
                fontSize: '0.72rem',
                color: '#f8fafc',
                fontFamily: "'Space Grotesk', sans-serif",
                fontWeight: 800,
                textTransform: 'uppercase',
                letterSpacing: '0.8px',
              }}
            >
              Large Market Trades Tape
            </Typography>
            <Typography
              sx={{
                fontSize: '0.64rem',
                color: 'rgba(255,255,255,0.45)',
                fontFamily: "'JetBrains Mono', monospace",
              }}
            >
              {tradesFeed.source}
              {tradesFeed.updatedAt ? ` • ${fmtClockTime(tradesFeed.updatedAt)}` : ''}
            </Typography>
          </Box>

          {/* Honest Attribution Disclaimer */}
          <Typography
            sx={{
              fontSize: '0.65rem',
              color: 'rgba(255,255,255,0.48)',
              fontFamily: "'Space Grotesk', sans-serif",
              fontStyle: 'italic',
              mb: 1.25,
            }}
          >
            Aggregated exchange market trades — not verified individual identities.
          </Typography>

          {/* Minimum USDT Filter Chips */}
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mb: 1.25 }}>
            {TRADE_FILTERS.map((f) => {
              const active = minTradeFilter === f.minUsdt;
              return (
                <Box
                  key={f.minUsdt}
                  onClick={() => handleSelectTradeFilter(f.minUsdt)}
                  sx={{
                    px: 1.15,
                    py: 0.4,
                    borderRadius: '99px',
                    cursor: 'pointer',
                    fontSize: '0.68rem',
                    fontWeight: 700,
                    fontFamily: "'Space Grotesk', sans-serif",
                    color: active ? '#06090e' : 'rgba(255,255,255,0.72)',
                    bgcolor: active ? NEON_CYAN : 'rgba(255,255,255,0.04)',
                    border: `1px solid ${active ? NEON_CYAN : 'rgba(255,255,255,0.1)'}`,
                    transition: 'all 0.18s ease',
                    '&:hover': {
                      borderColor: NEON_CYAN,
                      bgcolor: active ? NEON_CYAN : 'rgba(0,229,255,0.1)',
                    },
                  }}
                >
                  {f.label}
                </Box>
              );
            })}
          </Box>

          {/* Aggressor Flow Bar across visible tape */}
          {filteredTrades.length > 0 && (
            <Box sx={{ mb: 1.25 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.35 }}>
                <Typography sx={{ fontSize: '0.62rem', color: NEON_GREEN, fontWeight: 700, fontFamily: "'JetBrains Mono', monospace" }}>
                  Taker Buy: {fmtCompactUsdt(tapeFlowSummary.buyUsdt)}
                </Typography>
                <Typography sx={{ fontSize: '0.62rem', color: NEON_RED, fontWeight: 700, fontFamily: "'JetBrains Mono', monospace" }}>
                  Taker Sell: {fmtCompactUsdt(tapeFlowSummary.sellUsdt)}
                </Typography>
              </Box>
              <Box sx={{ height: 6, borderRadius: '99px', bgcolor: 'rgba(255,85,85,0.28)', overflow: 'hidden' }}>
                <Box
                  sx={{
                    width: `${tapeFlowSummary.buyPct}%`,
                    height: '100%',
                    bgcolor: NEON_GREEN,
                    transition: 'width 0.25s ease',
                  }}
                />
              </Box>
            </Box>
          )}

          {/* Tape Table Header */}
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: '0.58fr 1.05fr 0.9fr 1fr 0.85fr',
              px: 1,
              pb: 0.6,
              borderBottom: '1px solid rgba(255,255,255,0.08)',
            }}
          >
            <Typography sx={{ fontSize: '0.6rem', color: 'rgba(255,255,255,0.42)', fontWeight: 700 }}>
              SIDE
            </Typography>
            <Typography sx={{ fontSize: '0.6rem', color: 'rgba(255,255,255,0.42)', fontWeight: 700 }}>
              PRICE
            </Typography>
            <Typography
              sx={{ fontSize: '0.6rem', color: 'rgba(255,255,255,0.42)', fontWeight: 700, textAlign: 'right' }}
            >
              QTY
            </Typography>
            <Typography
              sx={{ fontSize: '0.6rem', color: 'rgba(255,255,255,0.42)', fontWeight: 700, textAlign: 'right' }}
            >
              VALUE
            </Typography>
            <Typography
              sx={{ fontSize: '0.6rem', color: 'rgba(255,255,255,0.42)', fontWeight: 700, textAlign: 'right' }}
            >
              TIME
            </Typography>
          </Box>

          {/* Scrolling Prints */}
          <Box
            sx={{
              maxHeight: '590px',
              overflowY: 'auto',
              mt: 0.5,
              display: 'flex',
              flexDirection: 'column',
              gap: '2px',
              '&::-webkit-scrollbar': { width: '4px' },
              '&::-webkit-scrollbar-thumb': {
                bgcolor: 'rgba(0,229,255,0.22)',
                borderRadius: '4px',
              },
            }}
          >
            {!tradesFeed.loaded ? (
              <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
                <CircularProgress size={22} sx={{ color: NEON_CYAN }} />
              </Box>
            ) : tradesFeed.error ? (
              renderUnavailableState(tradesFeed.error)
            ) : filteredTrades.length === 0 ? (
              <Box sx={{ py: 4, textAlign: 'center' }}>
                <Typography
                  sx={{
                    fontSize: '0.76rem',
                    color: 'rgba(255,255,255,0.45)',
                    fontFamily: "'Space Grotesk', sans-serif",
                  }}
                >
                  No recent market trades matching &gt;= ${minTradeFilter.toLocaleString()} USDT yet.
                  Listening live…
                </Typography>
              </Box>
            ) : (
              filteredTrades.map((t) => {
                const isBuy = t.side === 'BUY';
                const isLarge = t.valueUsdt >= 25000;
                const isBlock = t.valueUsdt >= 100000;
                return (
                  <Box
                    key={t.id}
                    sx={{
                      display: 'grid',
                      gridTemplateColumns: '0.58fr 1.05fr 0.9fr 1fr 0.85fr',
                      alignItems: 'center',
                      px: 1,
                      py: 0.5,
                      borderRadius: '5px',
                      bgcolor: isBlock
                        ? isBuy
                          ? 'rgba(57,255,20,0.12)'
                          : 'rgba(255,85,85,0.12)'
                        : isLarge
                        ? 'rgba(255,255,255,0.03)'
                        : 'transparent',
                      borderLeft: isBlock
                        ? `2px solid ${isBuy ? NEON_GREEN : NEON_RED}`
                        : '2px solid transparent',
                      '&:hover': { bgcolor: 'rgba(255,255,255,0.04)' },
                    }}
                  >
                    <Typography
                      sx={{
                        fontSize: '0.66rem',
                        fontWeight: 800,
                        color: isBuy ? NEON_GREEN : NEON_RED,
                        fontFamily: "'Space Grotesk', sans-serif",
                      }}
                    >
                      {t.side}
                    </Typography>
                    <Typography
                      sx={{
                        fontSize: '0.72rem',
                        fontWeight: 700,
                        color: isBuy ? NEON_GREEN : NEON_RED,
                        fontFamily: "'JetBrains Mono', monospace",
                      }}
                    >
                      {formatRawPrice(t.price)}
                    </Typography>
                    <Typography
                      sx={{
                        fontSize: '0.7rem',
                        color: '#e2e8f0',
                        textAlign: 'right',
                        fontFamily: "'JetBrains Mono', monospace",
                      }}
                    >
                      {fmtCoinQty(t.qty)}
                    </Typography>
                    <Typography
                      sx={{
                        fontSize: '0.72rem',
                        fontWeight: isLarge ? 800 : 600,
                        color: isBlock ? AMBER : '#f8fafc',
                        textAlign: 'right',
                        fontFamily: "'JetBrains Mono', monospace",
                      }}
                    >
                      {fmtCompactUsdt(t.valueUsdt)}
                    </Typography>
                    <Typography
                      sx={{
                        fontSize: '0.67rem',
                        color: 'rgba(255,255,255,0.48)',
                        textAlign: 'right',
                        fontFamily: "'JetBrains Mono', monospace",
                      }}
                    >
                      {fmtClockTime(t.timestamp)}
                    </Typography>
                  </Box>
                );
              })
            )}
          </Box>
        </Box>
      </Box>
    </Box>
  );
};

export default MarketIntelTab;
