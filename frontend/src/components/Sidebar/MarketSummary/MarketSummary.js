import React from 'react';
import { Box, Typography, Tooltip, CircularProgress } from '@mui/material';
import ShowChartIcon from '@mui/icons-material/ShowChart';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import TrendingDownIcon from '@mui/icons-material/TrendingDown';
import { useMarketStreamMeta } from '../../../context/MarketStreamContext';
import { useThrottledMacro } from '../../../services/marketTickerStore';
import './MarketSummary.css';

function MarketSummary() {
  const { connectionState } = useMarketStreamMeta();
  const macro = useThrottledMacro();

  const bullishPct = macro.advPct !== null ? macro.advPct : 50;
  const isConnecting = connectionState === 'CONNECTING' || connectionState === 'RECONNECTING';

  const getMarketMood = () => {
    if (bullishPct > 53) {
      return {
        label: 'BULLISH',
        color: 'var(--neon-green)',
        desc: 'Advancing USDT pairs outnumber declining pairs over the past 24h.',
      };
    }
    if (bullishPct < 47) {
      return {
        label: 'BEARISH',
        color: 'var(--neon-red)',
        desc: 'Declining USDT pairs outnumber advancing pairs over the past 24h.',
      };
    }
    return {
      label: 'NEUTRAL',
      color: '#f59e0b',
      desc: 'Balanced 24h market breadth across active USDT pairs.',
    };
  };

  const mood = getMarketMood();

  return (
    <Box className="market-summary-container">
      <Box className="summary-header">
        <ShowChartIcon className="summary-icon" />
        <Typography variant="caption" className="summary-title">
          MARKET PULSE
        </Typography>
      </Box>

      {!macro.hasData ? (
        <Box className="summary-loading">
          {isConnecting ? (
            <>
              <CircularProgress size={20} sx={{ color: 'var(--neon-cyan)' }} />
              <Typography variant="caption" sx={{ color: 'text.secondary', ml: 1 }}>
                Loading…
              </Typography>
            </>
          ) : (
            <Typography variant="caption" sx={{ color: 'text.secondary' }}>
              Unavailable
            </Typography>
          )}
        </Box>
      ) : (
        <Box className="summary-content">
          <Box className="mood-row">
            <Typography className="mood-label">BREADTH</Typography>
            <span className={`mood-badge ${mood.label.toLowerCase()}`}>{mood.label}</span>
          </Box>

          {/* SVG Gauge Bar */}
          <Box className="gauge-bar-wrapper">
            <Tooltip title={mood.desc} arrow placement="top">
              <Box className="gauge-container">
                <Box
                  className="gauge-track"
                  style={{
                    background: `linear-gradient(90deg, var(--neon-red) 0%, #f59e0b 50%, var(--neon-green) 100%)`,
                  }}
                >
                  <Box
                    className="gauge-mask"
                    style={{
                      left: `${bullishPct}%`,
                    }}
                  />
                </Box>
                <Box className="gauge-needle" style={{ left: `${bullishPct}%` }} />
              </Box>
            </Tooltip>
            <Box className="gauge-labels">
              <span className="gauge-lbl-bear" style={{ color: 'var(--neon-red)' }}>
                {100 - bullishPct}% Bearish
              </span>
              <span className="gauge-lbl-bull" style={{ color: 'var(--neon-green)' }}>
                {bullishPct}% Bullish
              </span>
            </Box>
          </Box>

          <Box className="metrics-grid">
            <Box className="metric-box advancers-box">
              <TrendingUpIcon className="metric-icon positive" />
              <Box className="metric-data">
                <Typography className="metric-val">{macro.advancers}</Typography>
                <Typography className="metric-lbl">Advancers</Typography>
              </Box>
            </Box>

            <Box className="metric-box decliners-box">
              <TrendingDownIcon className="metric-icon negative" />
              <Box className="metric-data">
                <Typography className="metric-val">{macro.decliners}</Typography>
                <Typography className="metric-lbl">Decliners</Typography>
              </Box>
            </Box>
          </Box>
        </Box>
      )}
    </Box>
  );
}

export default React.memo(MarketSummary);
