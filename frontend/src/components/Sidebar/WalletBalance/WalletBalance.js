import React, { useMemo } from 'react';
import { Box, Typography, Tooltip } from '@mui/material';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import TrendingDownIcon from '@mui/icons-material/TrendingDown';
import AccountBalanceWalletIcon from '@mui/icons-material/AccountBalanceWallet';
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
  const accentColor = !isAuthenticated ? '#00e5ff' : isPositive ? '#00e676' : '#ff3d00';

  const spark = useMemo(
    () => buildSparklineGeometry(isAuthenticated ? equityCurve : [], initial),
    [isAuthenticated, equityCurve, initial]
  );

  const pnlTooltip = isAuthenticated
    ? `Active Account @${user?.username} | uPnL: ${uPnl >= 0 ? '+' : ''}$${uPnl.toFixed(
        2
      )} | rPnL: ${rPnl >= 0 ? '+' : ''}$${rPnl.toFixed(2)}`
    : 'Balance is $0.00 until you create or sign in to your Virtual Paper Trading Account';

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
              {isAuthenticated ? 'VIRTUAL EQUITY' : 'PAPER WALLET ($0)'}
            </Typography>
          </Box>
          <Box
            component="span"
            className="wallet-sim-pill"
            onClick={(e) => {
              e.stopPropagation();
              openAuthModal(isAuthenticated ? 'profile' : 'register');
            }}
            sx={{
              cursor: 'pointer',
              color: isAuthenticated ? '#00e676 !important' : '#00e5ff !important',
              borderColor: isAuthenticated
                ? 'rgba(0, 230, 118, 0.35) !important'
                : 'rgba(0, 229, 255, 0.4) !important',
            }}
          >
            {isAuthenticated ? `@${user?.username}` : '+ SIGN UP'}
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

        <Typography
          variant="caption"
          sx={{
            display: 'block',
            fontSize: '0.63rem',
            fontWeight: 700,
            letterSpacing: '0.4px',
            color: '#00e5ff',
            mb: 0.35,
          }}
        >
          Trade With Eclip • Paper Trading
        </Typography>

        <Box className="wallet-avail-row">
          <Typography variant="caption" className="wallet-avail-text">
            {isAuthenticated
              ? `Avail: $${available.toLocaleString(undefined, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}`
              : 'Create account to fund wallet'}
          </Typography>
          {isAuthenticated && openPositions.length > 0 && (
            <Box component="span" className="wallet-open-pill">
              {openPositions.length} OPEN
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
