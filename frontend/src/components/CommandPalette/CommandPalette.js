/**
 * Global Ctrl+K / Cmd+K Command Palette (CommandPalette.js)
 * - Instant keyboard-navigable (ArrowUp / ArrowDown / Enter / Escape) search across:
 *     1. All 400+ live USDT pairs (with live price & 24h % change)
 *     2. Navigation & Views (Dashboard, Analytics, Trade Calculator, Paper Portfolio, Alerts Manager)
 *     3. Quick Actions & Timeframes (Favorites, Long/Short, Futures/Spot, Heatmap Toggle, 1m..1d)
 */
import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Dialog, Box, Typography, Chip } from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import DashboardIcon from '@mui/icons-material/Dashboard';
import AssessmentIcon from '@mui/icons-material/Assessment';
import CompareArrowsIcon from '@mui/icons-material/CompareArrows';
import AccountBalanceWalletIcon from '@mui/icons-material/AccountBalanceWallet';
import NotificationsActiveIcon from '@mui/icons-material/NotificationsActive';
import StarIcon from '@mui/icons-material/Star';
import BoltIcon from '@mui/icons-material/Bolt';
import AccessTimeIcon from '@mui/icons-material/AccessTime';
import GridViewIcon from '@mui/icons-material/GridView';
import ShowChartIcon from '@mui/icons-material/ShowChart';
import { useMarketStream } from '../../context/MarketStreamContext';
import { getCoinCategory } from '../../services/screenerClient';

function fmtPalettePrice(n) {
  const num = Number(n);
  if (!Number.isFinite(num) || num <= 0) return '—';
  if (num >= 1000) {
    return `$${num.toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  if (num >= 1) return `$${num.toFixed(4).replace(/0+$/, '').replace(/\.$/, '.00')}`;
  if (num >= 0.01) return `$${num.toFixed(6).replace(/0+$/, '')}`;
  const leadingZeros = Math.max(0, Math.floor(-Math.log10(num)));
  const prec = Math.min(leadingZeros + 4, 12);
  return `$${num.toFixed(prec).replace(/0+$/, '')}`;
}

function fuzzyMatchScore(queryLower, targetStr) {
  if (!queryLower || !targetStr) return 0;
  const target = targetStr.toLowerCase();
  if (target === queryLower) return 1000;
  if (target.startsWith(queryLower)) return 750;
  const idx = target.indexOf(queryLower);
  if (idx !== -1) return 500 - idx * 2;

  // Subsequence fuzzy check
  let qi = 0;
  for (let ti = 0; ti < target.length && qi < queryLower.length; ti += 1) {
    if (target[ti] === queryLower[qi]) qi += 1;
  }
  return qi === queryLower.length ? 220 : 0;
}

function CommandPalette({
  open,
  onOpen,
  onClose,
  selectedCoin,
  favorites = [],
  onToggleFavorite,
  onSelectCoin,
  onViewModeChange,
  onOpenAlerts,
  onSetCalcPositionType,
  onSetCalcMarketType,
  onSetCalcLeverage,
  onSelectTimeframe,
}) {
  const { availableCoins, tickersMap } = useMarketStream();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  // Global Ctrl+K / Cmd+K Hotkey Listener
  useEffect(() => {
    const handleGlobalKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && String(e.key).toLowerCase() === 'k') {
        e.preventDefault();
        if (open) {
          onClose();
        } else if (onOpen) {
          onOpen();
        }
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [open, onOpen, onClose]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => {
        if (inputRef.current) inputRef.current.focus();
      }, 40);
    }
  }, [open]);

  const currentBase = selectedCoin?.baseAsset || 'BTC';
  const currentSym = selectedCoin?.symbol || 'BTCUSDT';
  const isFav = favorites.includes(currentBase);

  const dispatchAppCommand = useCallback((detail) => {
    window.dispatchEvent(new CustomEvent('eclipvion:command', { detail }));
  }, []);

  const staticCommands = useMemo(
    () => [
      {
        id: 'nav_market',
        group: 'Navigation',
        title: 'Go to Market Dashboard & Screener',
        subtitle: 'Live 24h Screener, Volume Heatmap & 5-TF Confluence',
        keywords: 'dashboard market screener home overview',
        icon: <DashboardIcon sx={{ fontSize: 17, color: '#00e5ff' }} />,
        action: () => onViewModeChange('market'),
      },
      {
        id: 'nav_analysis',
        group: 'Navigation',
        title: 'Go to Pro Analytics & Charts',
        subtitle: '500-Bar Candlestick Chart, Order Book, Indicators & Patterns',
        keywords: 'analytics charts technical tradingview orderbook futures',
        icon: <AssessmentIcon sx={{ fontSize: 17, color: '#00e676' }} />,
        action: () => onViewModeChange('analysis'),
      },
      {
        id: 'nav_calculator',
        group: 'Navigation',
        title: 'Go to Trade Calculator',
        subtitle: 'PnL, Liquidation, Position Sizing, DCA & Risk Templates',
        keywords: 'calculator trade pnl leverage risk sizing dca',
        icon: <CompareArrowsIcon sx={{ fontSize: 17, color: '#ffab00' }} />,
        action: () => onViewModeChange('calculator'),
      },
      {
        id: 'nav_portfolio',
        group: 'Navigation',
        title: 'Go to Paper Portfolio & Journal',
        subtitle: 'Virtual Demo Positions, Limit Orders, Equity Curve & CSV Export',
        keywords: 'portfolio paper simulator wallet journal positions',
        icon: <AccountBalanceWalletIcon sx={{ fontSize: 17, color: '#b388ff' }} />,
        action: () => onViewModeChange('portfolio'),
      },
      {
        id: 'nav_alerts',
        group: 'Navigation',
        title: 'Open Price & RSI Alerts Manager',
        subtitle: `Manage Price, 24h %, 1h RSI & Volume Breakout alerts (${currentBase}/USDT)`,
        keywords: 'alerts notifications bell push rsi breakout alarm',
        icon: <NotificationsActiveIcon sx={{ fontSize: 17, color: '#00e5ff' }} />,
        action: () => onOpenAlerts && onOpenAlerts(currentSym),
      },
      {
        id: 'act_heatmap',
        group: 'Quick Actions',
        title: 'Toggle Chart / Screener Volume Heatmap View',
        subtitle: 'Switch Market Screener between Table & Squarified Volume Treemap',
        keywords: 'heatmap treemap volume visual tiles toggle',
        icon: <GridViewIcon sx={{ fontSize: 17, color: '#00e5ff' }} />,
        action: () => {
          onViewModeChange('market');
          setTimeout(() => dispatchAppCommand({ action: 'toggle-heatmap' }), 30);
        },
      },
      {
        id: 'act_fav',
        group: 'Quick Actions',
        title: `${isFav ? 'Remove' : 'Add'} ${currentBase}/USDT ${
          isFav ? 'from' : 'to'
        } Favorites`,
        subtitle: 'Toggle Watchlist Star for Current Coin',
        keywords: `favorite star watchlist ${currentBase}`,
        icon: <StarIcon sx={{ fontSize: 17, color: '#ffab00' }} />,
        action: () => onToggleFavorite && onToggleFavorite(currentBase),
      },
      {
        id: 'act_calc_long',
        group: 'Quick Actions',
        title: 'Switch Calculator to LONG (Bullish)',
        subtitle: 'Open Trade Calculator configured for a LONG setup',
        keywords: 'long buy bullish calculator side',
        icon: <BoltIcon sx={{ fontSize: 17, color: '#00e676' }} />,
        action: () => {
          if (onSetCalcPositionType) onSetCalcPositionType('long');
          onViewModeChange('calculator');
        },
      },
      {
        id: 'act_calc_short',
        group: 'Quick Actions',
        title: 'Switch Calculator to SHORT (Futures)',
        subtitle: 'Open Trade Calculator configured for a USDT Futures SHORT setup',
        keywords: 'short sell bearish calculator futures',
        icon: <BoltIcon sx={{ fontSize: 17, color: '#ff3d00' }} />,
        action: () => {
          if (onSetCalcMarketType) onSetCalcMarketType('futures');
          if (onSetCalcPositionType) onSetCalcPositionType('short');
          onViewModeChange('calculator');
        },
      },
      {
        id: 'act_calc_futures',
        group: 'Quick Actions',
        title: 'Switch Calculator to USDT Futures (10x)',
        subtitle: 'Set Calculator market mode to leveraged USDT Futures',
        keywords: 'futures perpetual leverage calculator',
        icon: <CompareArrowsIcon sx={{ fontSize: 17, color: '#00e5ff' }} />,
        action: () => {
          if (onSetCalcMarketType) onSetCalcMarketType('futures');
          if (onSetCalcLeverage) onSetCalcLeverage(10);
          onViewModeChange('calculator');
        },
      },
      {
        id: 'act_calc_spot',
        group: 'Quick Actions',
        title: 'Switch Calculator to Spot (1x)',
        subtitle: 'Set Calculator market mode to unleveraged 1x Spot',
        keywords: 'spot 1x unleveraged calculator',
        icon: <CompareArrowsIcon sx={{ fontSize: 17, color: '#00e676' }} />,
        action: () => {
          if (onSetCalcMarketType) onSetCalcMarketType('spot');
          if (onSetCalcLeverage) onSetCalcLeverage(1);
          if (onSetCalcPositionType) onSetCalcPositionType('long');
          onViewModeChange('calculator');
        },
      },
      {
        id: 'act_reset_wallet',
        group: 'Quick Actions',
        title: 'Reset Paper Wallet View',
        subtitle: 'Open Paper Portfolio Reset Drawer ($10,000 Demo USDT)',
        keywords: 'reset paper wallet demo clear balance',
        icon: <AccountBalanceWalletIcon sx={{ fontSize: 17, color: '#ffab00' }} />,
        action: () => {
          onViewModeChange('portfolio');
          setTimeout(() => dispatchAppCommand({ action: 'open-reset-wallet' }), 50);
        },
      },
      ...['1m', '5m', '15m', '1h', '4h', '1d'].map((tf) => ({
        id: `tf_${tf}`,
        group: 'Timeframes',
        title: `Timeframe: ${tf}`,
        subtitle: `Switch active chart & analysis interval to ${tf}`,
        keywords: `timeframe interval chart ${tf} candles`,
        icon: <AccessTimeIcon sx={{ fontSize: 17, color: '#00e5ff' }} />,
        action: () => {
          if (onSelectTimeframe) onSelectTimeframe(tf);
          dispatchAppCommand({ action: 'set-timeframe', timeframe: tf });
        },
      })),
    ],
    [
      currentBase,
      currentSym,
      isFav,
      onViewModeChange,
      onOpenAlerts,
      onToggleFavorite,
      onSetCalcPositionType,
      onSetCalcMarketType,
      onSetCalcLeverage,
      onSelectTimeframe,
      dispatchAppCommand,
    ]
  );

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    const coins = availableCoins || [];

    if (!q) {
      // Show top navigation/actions + top 10 liquid USDT pairs
      const topPairs = [...coins]
        .sort(
          (a, b) =>
            (Number(tickersMap[b.symbol]?.quoteVolume) || 0) -
            (Number(tickersMap[a.symbol]?.quoteVolume) || 0)
        )
        .slice(0, 10)
        .map((coin) => {
          const live = tickersMap[coin.symbol];
          const cat = coin.category || getCoinCategory(coin.baseAsset);
          return {
            id: `pair_${coin.symbol}`,
            isCoin: true,
            group: 'Top Liquid Pairs',
            coin,
            title: `${coin.baseAsset}/USDT`,
            subtitle: `${cat} • ${coin.symbol}`,
            price: live?.price ?? null,
            changePct: live?.priceChangePercent ?? null,
            action: (jumpToChart = false) => {
              if (onSelectCoin) onSelectCoin(coin);
              if (jumpToChart) onViewModeChange('analysis');
            },
          };
        });

      return [...staticCommands.slice(0, 10), ...topPairs, ...staticCommands.slice(10)];
    }

    const matchedCommands = staticCommands
      .map((cmd) => {
        const sTitle = fuzzyMatchScore(q, cmd.title);
        const sKey = fuzzyMatchScore(q, cmd.keywords);
        const score = Math.max(sTitle, Math.round(sKey * 0.85));
        return score > 0 ? { ...cmd, score } : null;
      })
      .filter(Boolean);

    const matchedCoins = [];
    for (let i = 0; i < coins.length; i += 1) {
      const coin = coins[i];
      const cat = coin.category || getCoinCategory(coin.baseAsset);
      const sBase = fuzzyMatchScore(q, coin.baseAsset);
      const sSym = fuzzyMatchScore(q, coin.symbol);
      const sCat = cat.toLowerCase() === q ? 650 : 0;
      const best = Math.max(sBase, sSym, sCat);
      if (best > 0) {
        const live = tickersMap[coin.symbol];
        const volBoost = Math.min(40, Math.log10(Math.max(1, live?.quoteVolume || 1)) * 4);
        matchedCoins.push({
          id: `pair_${coin.symbol}`,
          isCoin: true,
          group: 'Live USDT Pairs',
          coin,
          title: `${coin.baseAsset}/USDT`,
          subtitle: `${cat} • ${coin.symbol}`,
          price: live?.price ?? null,
          changePct: live?.priceChangePercent ?? null,
          score: best + volBoost,
          action: (jumpToChart = false) => {
            if (onSelectCoin) onSelectCoin(coin);
            if (jumpToChart) onViewModeChange('analysis');
          },
        });
      }
    }

    return [...matchedCoins, ...matchedCommands]
      .sort((a, b) => b.score - a.score)
      .slice(0, 38);
  }, [query, availableCoins, tickersMap, staticCommands, onSelectCoin, onViewModeChange]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!listRef.current) return;
    const activeNode = listRef.current.querySelector(`[data-cmd-idx="${activeIndex}"]`);
    if (activeNode && typeof activeNode.scrollIntoView === 'function') {
      activeNode.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex]);

  const handleInputKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (results.length > 0) {
        setActiveIndex((prev) => (prev + 1) % results.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (results.length > 0) {
        setActiveIndex((prev) => (prev - 1 + results.length) % results.length);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const item = results[activeIndex];
      if (item && item.action) {
        item.action(Boolean(e.shiftKey));
        onClose();
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth="sm"
      fullWidth
      PaperProps={{
        sx: {
          bgcolor: 'rgba(11, 15, 24, 0.98)',
          border: '1px solid rgba(0, 229, 255, 0.28)',
          borderRadius: '14px',
          backgroundImage: 'none',
          boxShadow: '0 24px 70px rgba(0, 0, 0, 0.8)',
          overflow: 'hidden',
          mt: { xs: 2, sm: 6 },
          alignSelf: 'flex-start',
        },
      }}
    >
      {/* Search Bar */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1.25,
          px: 2,
          py: 1.4,
          borderBottom: '1px solid rgba(255,255,255,0.08)',
          bgcolor: 'rgba(6, 9, 15, 0.85)',
        }}
      >
        <SearchIcon sx={{ color: '#00e5ff', fontSize: 20 }} />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={handleInputKeyDown}
          placeholder={`Search ${(availableCoins || []).length || '400+'} USDT pairs, views, alerts, timeframes…`}
          aria-label="Command Palette Search"
          style={{
            flex: 1,
            background: 'transparent',
            border: 'none',
            outline: 'none',
            color: '#f8fafc',
            fontFamily: "'Space Grotesk', sans-serif",
            fontSize: '0.95rem',
            fontWeight: 600,
          }}
        />
        <Chip
          size="small"
          label="ESC"
          onClick={onClose}
          clickable
          sx={{
            height: 20,
            fontSize: '0.62rem',
            fontFamily: "'JetBrains Mono', monospace",
            color: 'text.secondary',
          }}
        />
      </Box>

      {/* Results List */}
      <Box
        ref={listRef}
        sx={{
          maxHeight: { xs: '62vh', sm: 410 },
          overflowY: 'auto',
          p: 1,
          display: 'flex',
          flexDirection: 'column',
          gap: 0.4,
        }}
      >
        {results.length === 0 ? (
          <Box sx={{ py: 4, textAlign: 'center' }}>
            <Typography variant="body2" color="text.secondary">
              No matching pairs or commands for "{query}".
            </Typography>
          </Box>
        ) : (
          results.map((item, idx) => {
            const isActive = idx === activeIndex;
            const prevGroup = idx > 0 ? results[idx - 1].group : null;
            const showGroupHeader = item.group !== prevGroup;

            return (
              <React.Fragment key={item.id}>
                {showGroupHeader && (
                  <Typography
                    variant="caption"
                    sx={{
                      px: 1.2,
                      pt: idx === 0 ? 0.3 : 1,
                      pb: 0.2,
                      fontSize: '0.64rem',
                      fontWeight: 800,
                      letterSpacing: '0.8px',
                      textTransform: 'uppercase',
                      color: 'rgba(148, 163, 184, 0.7)',
                      fontFamily: "'Space Grotesk', sans-serif",
                    }}
                  >
                    {item.group}
                  </Typography>
                )}

                <Box
                  data-cmd-idx={idx}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => {
                    item.action(false);
                    onClose();
                  }}
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 1.5,
                    px: 1.4,
                    py: 0.9,
                    borderRadius: '9px',
                    cursor: 'pointer',
                    bgcolor: isActive ? 'rgba(0, 229, 255, 0.12)' : 'transparent',
                    border: `1px solid ${
                      isActive ? 'rgba(0, 229, 255, 0.32)' : 'transparent'
                    }`,
                    transition: 'background 0.1s ease',
                  }}
                >
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
                    {item.isCoin ? (
                      <Box
                        sx={{
                          width: 28,
                          height: 28,
                          borderRadius: '7px',
                          bgcolor: 'rgba(0, 229, 255, 0.1)',
                          border: '1px solid rgba(0, 229, 255, 0.25)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontFamily: "'Space Grotesk', sans-serif",
                          fontWeight: 800,
                          fontSize: '0.68rem',
                          color: '#00e5ff',
                          flexShrink: 0,
                        }}
                      >
                        {item.coin.baseAsset.slice(0, 4)}
                      </Box>
                    ) : (
                      <Box sx={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
                        {item.icon}
                      </Box>
                    )}

                    <Box sx={{ minWidth: 0 }}>
                      <Typography
                        sx={{
                          fontFamily: "'Space Grotesk', sans-serif",
                          fontWeight: 700,
                          fontSize: '0.84rem',
                          color: '#f8fafc',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {item.title}
                      </Typography>
                      <Typography
                        variant="caption"
                        sx={{
                          color: 'text.secondary',
                          fontSize: '0.7rem',
                          display: 'block',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {item.subtitle}
                      </Typography>
                    </Box>
                  </Box>

                  {item.isCoin ? (
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexShrink: 0 }}>
                      <Box sx={{ textAlign: 'right' }}>
                        <Typography
                          sx={{
                            fontFamily: "'JetBrains Mono', monospace",
                            fontSize: '0.78rem',
                            fontWeight: 700,
                            color: '#f8fafc',
                          }}
                        >
                          {fmtPalettePrice(item.price)}
                        </Typography>
                        {item.changePct !== null && (
                          <Typography
                            sx={{
                              fontFamily: "'JetBrains Mono', monospace",
                              fontSize: '0.66rem',
                              fontWeight: 700,
                              color: item.changePct >= 0 ? '#00e676' : '#ff3d00',
                            }}
                          >
                            {item.changePct >= 0 ? '+' : ''}
                            {Number(item.changePct).toFixed(2)}%
                          </Typography>
                        )}
                      </Box>
                      <Chip
                        size="small"
                        icon={<ShowChartIcon sx={{ fontSize: '13px !important' }} />}
                        label="Chart"
                        clickable
                        onClick={(e) => {
                          e.stopPropagation();
                          item.action(true);
                          onClose();
                        }}
                        sx={{
                          height: 22,
                          fontSize: '0.64rem',
                          color: '#00e5ff',
                          borderColor: 'rgba(0,229,255,0.28)',
                        }}
                      />
                    </Box>
                  ) : (
                    isActive && (
                      <Typography
                        variant="caption"
                        sx={{
                          fontFamily: "'JetBrains Mono', monospace",
                          fontSize: '0.64rem',
                          color: '#00e5ff',
                          flexShrink: 0,
                        }}
                      >
                        ↵ Run
                      </Typography>
                    )
                  )}
                </Box>
              </React.Fragment>
            );
          })
        )}
      </Box>

      {/* Keyboard Hints Footer */}
      <Box
        sx={{
          px: 2,
          py: 0.85,
          borderTop: '1px solid rgba(255,255,255,0.06)',
          bgcolor: 'rgba(6, 9, 15, 0.9)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 1,
        }}
      >
        <Typography variant="caption" sx={{ fontSize: '0.68rem', color: 'text.secondary' }}>
          <strong>↑↓</strong> Navigate • <strong>Enter</strong> Select • <strong>Shift+Enter</strong> Open Pair in Analytics
        </Typography>
        <Typography
          variant="caption"
          sx={{ fontSize: '0.66rem', color: '#00e5ff', fontFamily: "'JetBrains Mono', monospace" }}
        >
          Ctrl+K / ⌘K
        </Typography>
      </Box>
    </Dialog>
  );
}

export default CommandPalette;
