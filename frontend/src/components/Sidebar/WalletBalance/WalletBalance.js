import React, { useMemo } from 'react';
import { Box, Typography, Tooltip } from '@mui/material';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import TrendingDownIcon from '@mui/icons-material/TrendingDown';
import AccountBalanceWalletIcon from '@mui/icons-material/AccountBalanceWallet';
import EclipvionLogo from '../../Branding/EclipvionLogo';
import { usePaperTrading } from '../../../context/PaperTradingContext';
import { useAuth } from '../../../context/AuthContext';
import './WalletBalance.css';

function buildSparklineGeometry(equityCurve, initialBalance) {
  const baseInit = Number.isFinite(Number(initialBalance)) ? Number(initialBalance) : 0;
  const values = (equityCurve || [])
    .slice(-40)
    .map((p) => Number(p?.totalEquityUsdt))
    .filter((v) => Number.isFinite(v) && v >= 0);

  if (values.length === 0) {
    values.push(baseInit, baseInit);
  } else if (values.length === 1) {
    values.unshift(baseInit);
  }

  const width = 120;
  const height = 28;
  const padY = 4;
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const span = maxVal - minVal;

  const coords = values.map((val, idx) => {
    const x = values.length > 1 ? (idx / (values.length - 1)) * (width - 4) + 2 : width / 2;
    let y;
    if (span < 0.005) {
      y = height / 2;
    } else {
      const ratio = (val - minVal) / span;
      y = height - padY - ratio * (height - padY * 2);
    }
    return { x: Number(x.toFixed(2)), y: Number(y.toFixed(2)) };
  });

  const linePath = coords
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x} ${pt.y}`)
    .join(' ');
  const first = coords[0];
  const last = coords[coords.length - 1];
  const areaPath = `${linePath} L ${last.x} ${height} L ${first.x} ${height} Z`;

  return { linePath, areaPath, last };
}

function WalletBalance({ onOpenPortfolio, isActive = false }) {
  const { wallet, openPositions, equityCurve } = usePaperTrading();
  const { user, isAuthenticated, openAuthModal } = useAuth();

  const totalEquity = isAuthenticated ? Number(wallet?.totalEquityUsdt ?? 0) : 0;
  const available = isAuthenticated ? Number(wallet?.availableBalanceUsdt ?? 0) : 0;
  const initial = isAuthenticated ? Number(wallet?.initialBalanceUsdt ?? 0) : 0;
  const uPnl = isAuthenticated ? Number(wallet?.unrealizedPnlUsdt ?? 0) : 0;
  const rPnl = isAuthenticated ? Number(wallet?.realizedPnlUsdt ?? 0) : 0;
  const totalPnl = uPnl + rPnl;
  const totalPnlPct = initial > 0 ? (totalPnl / initial) * 100 : 0;
  const isPositive = totalPnl >= 0;
  const accentColor = isPositive ? '#0ECB81' : '#F6465D';

  const spark = useMemo(
    () => buildSparklineGeometry(isAuthenticated ? equityCurve : [], initial),
    [isAuthenticated, equityCurve, initial]
  );

  // ── BEFORE SIGN UP / LOGIN: Pro Exchange Branding Poster Card (Zero Overlap!) ──
  if (!isAuthenticated) {
    return (
      <Tooltip
        title="Sign Up or Log In to start your Eclipvion Paper Trading session (24/7 Backend DB Engine)"
        placement="right"
        arrow
      >
        <Box
          className={`wallet-balance-container promo-locked ${isActive ? 'active' : ''}`}
          onClick={onOpenPortfolio}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if ((e.key === 'Enter' || e.key === ' ') && onOpenPortfolio) {
              e.preventDefault();
              onOpenPortfolio();
            }
          }}
        >
          <Box className="wallet-header">
            <EclipvionLogo size={22} />
            <Box component="span" className="wallet-sim-pill">
              PAPER
            </Box>
          </Box>

          <Box sx={{ mt: 0.2 }}>
            <Typography
              sx={{
                fontFamily: "'Space Grotesk', sans-serif",
                fontWeight: 900,
                fontSize: '0.84rem',
                lineHeight: 1.25,
                color: '#F7A600',
                letterSpacing: '0.2px',
              }}
            >
              Trade With Eclipvion
            </Typography>
            <Typography
              variant="caption"
              sx={{
                display: 'block',
                color: '#cbd5e1',
                fontSize: '0.66rem',
                fontWeight: 600,
                lineHeight: 1.35,
                mt: 0.25,
              }}
            >
              Spot &amp; 125x Futures Paper Trading • 24/7 Live DB Engine
            </Typography>
          </Box>

          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.6, flexWrap: 'wrap' }}>
            <Box
              component="span"
              sx={{
                px: 0.7,
                py: 0.15,
                borderRadius: '4px',
                fontSize: '0.56rem',
                fontWeight: 800,
                bgcolor: 'rgba(14, 203, 129, 0.14)',
                color: '#0ECB81',
                border: '1px solid rgba(14, 203, 129, 0.3)',
              }}
            >
              REAL MARKET FEED
            </Box>
            <Box
              component="span"
              sx={{
                px: 0.7,
                py: 0.15,
                borderRadius: '4px',
                fontSize: '0.56rem',
                fontWeight: 800,
                bgcolor: 'rgba(255, 255, 255, 0.05)',
                color: '#94a3b8',
                border: '1px solid rgba(255, 255, 255, 0.1)',
              }}
            >
              $0 UNTIL SIGNUP
            </Box>
          </Box>

          <button
            type="button"
            className="wallet-cta-btn"
            onClick={(e) => {
              e.stopPropagation();
              openAuthModal('register');
            }}
          >
            Sign Up / Start Trading →
          </button>
        </Box>
      </Tooltip>
    );
  }

  // ── ACTIVE LOGGED-IN SESSION: Live Backend SQLite Equity & Running Trades ──
  const pnlTooltip = `Active Session @${user?.username} | uPnL: ${
    uPnl >= 0 ? '+' : ''
  }$${uPnl.toFixed(2)} | rPnL: ${rPnl >= 0 ? '+' : ''}$${rPnl.toFixed(2)}`;

  return (
    <Tooltip title={pnlTooltip} placement="right" arrow>
      <Box
        className={`wallet-balance-container ${isActive ? 'active' : ''}`}
        onClick={onOpenPortfolio}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && onOpenPortfolio) {
            e.preventDefault();
            onOpenPortfolio();
          }
        }}
      >
        <Box className="wallet-header">
          <Box className="wallet-header-left">
            <AccountBalanceWalletIcon className="wallet-icon" />
            <Typography variant="caption" className="wallet-title">
              EQUITY
            </Typography>
          </Box>
          <Box
            component="span"
            className="wallet-sim-pill"
            onClick={(e) => {
              e.stopPropagation();
              openAuthModal('profile');
            }}
            sx={{
              cursor: 'pointer',
              color: '#0ECB81 !important',
              background: 'rgba(14, 203, 129, 0.12) !important',
              borderColor: 'rgba(14, 203, 129, 0.35) !important',
            }}
          >
            @{user?.username}
          </Box>
        </Box>

        <Typography className="balance-amount">
          $
          {totalEquity.toLocaleString(undefined, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })}{' '}
          <span className="balance-currency">USDT</span>
        </Typography>

        <Box className="wallet-avail-row">
          <Typography variant="caption" className="wallet-avail-text">
            Avail: $
            {available.toLocaleString(undefined, {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })}
          </Typography>
          {openPositions.length > 0 && (
            <Box component="span" className="wallet-open-pill">
              {openPositions.length} LIVE
            </Box>
          )}
        </Box>

        <Box className="pnl-row">
          <Typography variant="caption" className="pnl-label">
            TOTAL PNL:
          </Typography>
          <Box className="pnl-chip" sx={{ color: `${accentColor} !important` }}>
            {isPositive ? (
              <TrendingUpIcon className="pnl-icon" />
            ) : (
              <TrendingDownIcon className="pnl-icon" />
            )}
            <span>
              {isPositive ? '+' : '-'}${Math.abs(totalPnl).toFixed(2)} ({isPositive ? '+' : ''}
              {totalPnlPct.toFixed(2)}%)
            </span>
          </Box>
        </Box>

        <Box className="sparkline-chart">
          <svg viewBox="0 0 120 28" width="100%" height="28" style={{ display: 'block' }}>
            <defs>
              <linearGradient id="paperWalletSparkGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={accentColor} stopOpacity="0.28" />
                <stop offset="100%" stopColor={accentColor} stopOpacity="0.0" />
              </linearGradient>
            </defs>
            <path d={spark.areaPath} fill="url(#paperWalletSparkGrad)" />
            <path
              d={spark.linePath}
              fill="none"
              stroke={accentColor}
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {spark.last && (
              <circle cx={spark.last.x} cy={spark.last.y} r="2.3" fill={accentColor} />
            )}
          </svg>
        </Box>
      </Box>
    </Tooltip>
  );
}

export default WalletBalance;
