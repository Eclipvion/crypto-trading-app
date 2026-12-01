/**
 * Multi-Timeframe Confluence Matrix (ConfluenceMatrix.js)
 * Evaluates the selected coin across 5m, 15m, 1h, 4h, and 1d using real OHLCV indicators.
 * Explicitly discloses the 5-check rule and non-advisory disclaimer.
 */
import React, { useState, useEffect, useCallback } from 'react';
import { IconButton, Tooltip } from '@mui/material';
import HubIcon from '@mui/icons-material/Hub';
import RefreshIcon from '@mui/icons-material/Refresh';
import { useMarketStream } from '../../context/MarketStreamContext';
import {
  CONFLUENCE_TIMEFRAMES,
  CONFLUENCE_RULE_TEXT,
  CONFLUENCE_DISCLAIMER,
  fetchMultiTimeframeConfluence,
} from '../../services/screenerClient';

function getStateTheme(state) {
  if (state === 'Bullish') {
    return {
      color: 'var(--neon-green)',
      bg: 'rgba(0, 230, 118, 0.1)',
      border: 'rgba(0, 230, 118, 0.32)',
    };
  }
  if (state === 'Bearish') {
    return {
      color: 'var(--accent-negative)',
      bg: 'rgba(255, 61, 0, 0.1)',
      border: 'rgba(255, 61, 0, 0.32)',
    };
  }
  if (state === 'Neutral') {
    return {
      color: '#f59e0b',
      bg: 'rgba(245, 158, 11, 0.1)',
      border: 'rgba(245, 158, 11, 0.32)',
    };
  }
  return {
    color: 'var(--text-secondary)',
    bg: 'rgba(255, 255, 255, 0.03)',
    border: 'rgba(255, 255, 255, 0.08)',
  };
}

function ConfluenceMatrix({ symbol, activeTimeframe, onSelectTimeframe }) {
  const { activeProvider, fetchCandles } = useMarketStream();
  const [matrix, setMatrix] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const loadConfluence = useCallback(
    async (force = false) => {
      if (!symbol) return;
      if (force) setRefreshing(true);
      else setLoading(true);

      try {
        const res = await fetchMultiTimeframeConfluence(symbol, {
          activeProvider,
          fetchCandles,
          forceRefresh: force,
        });
        setMatrix(res);
      } catch (err) {
        setMatrix(null);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [symbol, activeProvider, fetchCandles]
  );

  useEffect(() => {
    let mounted = true;
    setLoading(true);

    fetchMultiTimeframeConfluence(symbol, {
      activeProvider,
      fetchCandles,
      forceRefresh: false,
    })
      .then((res) => {
        if (mounted) {
          setMatrix(res);
          setLoading(false);
        }
      })
      .catch(() => {
        if (mounted) {
          setMatrix(null);
          setLoading(false);
        }
      });

    const interval = setInterval(() => {
      fetchMultiTimeframeConfluence(symbol, {
        activeProvider,
        fetchCandles,
        forceRefresh: true,
      })
        .then((res) => {
          if (mounted && res) setMatrix(res);
        })
        .catch(() => {});
    }, 32000);

    return () => {
      mounted = false;
      clearInterval(interval);
    };
  }, [symbol, activeProvider, fetchCandles]);

  const summary = matrix?.summary || null;
  const summaryStyle = getStateTheme(summary?.overallState);

  return (
    <div className="md-confluence-card">
      <div className="md-confluence-head">
        <div className="md-confluence-title">
          <HubIcon sx={{ fontSize: 15, color: 'var(--neon-cyan)' }} />
          <span>Multi-TF Confluence</span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span
            className="md-confluence-overall"
            style={{
              color: summaryStyle.color,
              background: summaryStyle.bg,
              borderColor: summaryStyle.border,
            }}
          >
            {loading && !matrix ? 'Scanning 5 TFs…' : summary?.label || 'Unavailable'}
          </span>

          <Tooltip title="Refresh 5-Timeframe Confluence">
            <IconButton
              size="small"
              onClick={() => loadConfluence(true)}
              sx={{ p: 0.3, color: 'var(--text-secondary)', '&:hover': { color: 'var(--neon-cyan)' } }}
            >
              <RefreshIcon
                sx={{
                  fontSize: 14,
                  transition: 'transform 0.4s ease',
                  transform: refreshing ? 'rotate(180deg)' : 'none',
                }}
              />
            </IconButton>
          </Tooltip>
        </div>
      </div>

      {/* 5-Timeframe Matrix Pills */}
      <div className="md-confluence-grid">
        {CONFLUENCE_TIMEFRAMES.map((tf) => {
          const item = matrix?.timeframes?.[tf] || null;
          const stateLabel = loading && !item ? 'Loading…' : item?.state || 'Unavailable';
          const theme = getStateTheme(item?.state);
          const isSelectedTf = activeTimeframe === tf;

          return (
            <button
              key={tf}
              type="button"
              className={`md-conf-cell ${isSelectedTf ? 'selected-tf' : ''}`}
              onClick={() => onSelectTimeframe && onSelectTimeframe(tf)}
              style={{
                borderColor: isSelectedTf ? 'var(--neon-cyan)' : theme.border,
                background: theme.bg,
              }}
              title={`Click to inspect ${tf} timeframe in Technical Analysis`}
            >
              <div className="md-conf-tf-top">
                <span className="md-conf-tf-name">{tf}</span>
                {item && item.state !== 'Unavailable' && (
                  <span className="md-conf-score">
                    {item.bullCount}B/{item.bearCount}S
                  </span>
                )}
              </div>

              <div className="md-conf-state" style={{ color: theme.color }}>
                {stateLabel}
              </div>

              <div className="md-conf-rsi">
                {item && item.rsi14 !== null && item.rsi14 !== undefined
                  ? `RSI ${Number(item.rsi14).toFixed(1)}`
                  : 'RSI —'}
              </div>
            </button>
          );
        })}
      </div>

      {/* Explicit Rule & Advisory Disclosure */}
      <div className="md-confluence-foot">
        <div className="md-confluence-rule">
          Rule: {matrix?.rule || CONFLUENCE_RULE_TEXT}
        </div>
        <div className="md-confluence-disclaimer">
          {matrix?.disclaimer || CONFLUENCE_DISCLAIMER}
        </div>
      </div>
    </div>
  );
}

export default ConfluenceMatrix;
