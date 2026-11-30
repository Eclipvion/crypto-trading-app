import React, { useMemo } from 'react';
import { Box, Typography } from '@mui/material';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import TrendingDownIcon from '@mui/icons-material/TrendingDown';
import { useMarketStream } from '../../../context/MarketStreamContext';
import './WatchlistPanel.css';

const formatWatchPrice = (price, isConnecting) => {
  if (price === null || price === undefined || price <= 0) {
    return isConnecting ? 'Loading…' : 'Unavailable';
  }
  if (price >= 1000) {
    return `$${price.toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  if (price >= 1) return `$${price.toFixed(4)}`;
  if (price >= 0.01) return `$${price.toFixed(6)}`;
  const leadingZeros = Math.max(0, Math.floor(-Math.log10(price)));
  const prec = Math.min(leadingZeros + 4, 12);
  return `$${price.toFixed(prec).replace(/0+$/, '')}`;
};

function WatchlistPanel({
  availableCoins: propCoins,
  onCoinSelect,
  onCoinSelChange,
  currentSymbol,
  favorites,
}) {
  const { tickersMap, availableCoins: streamCoins, connectionState } = useMarketStream();
  const coins = propCoins && propCoins.length > 0 ? propCoins : streamCoins;
  const isConnecting = connectionState === 'CONNECTING' || connectionState === 'RECONNECTING';

  const watchlistData = useMemo(() => {
    if (!Array.isArray(favorites) || favorites.length === 0) return [];
    return favorites.map((favName) => {
      const symbol = `${favName}USDT`;
      const live = tickersMap[symbol];
      return {
        symbol,
        name: favName,
        price: live ? live.price : null,
        change: live ? live.priceChangePercent : null,
      };
    });
  }, [favorites, tickersMap]);

  const handleSelect = (name) => {
    if (!coins || !coins.length) return;
    const matchedCoin = coins.find((c) => c.baseAsset === name);
    if (matchedCoin) {
      onCoinSelect(matchedCoin);
      onCoinSelChange(name);
    }
  };

  return (
    <Box className="watchlist-panel-container" sx={{ mt: 0.5 }}>
      <Typography variant="caption" className="panel-title">
        FAVORITES WATCHLIST
      </Typography>

      <Box className="watchlist-items-list">
        {watchlistData.length === 0 ? (
          <Typography
            variant="caption"
            sx={{ color: 'text.secondary', px: 1.5, py: 1, fontStyle: 'italic' }}
          >
            No starred favorites.
          </Typography>
        ) : (
          watchlistData.map((item) => {
            const isSelected = currentSymbol === item.name;
            const hasChange = item.change !== null && item.change !== undefined;
            const isPositive = hasChange ? item.change >= 0 : true;

            return (
              <Box
                key={item.symbol}
                className={`watchlist-item ${isSelected ? 'selected' : ''}`}
                onClick={() => handleSelect(item.name)}
              >
                <Box className="item-left">
                  <Typography className="item-name">{item.name}</Typography>
                  <Typography className="item-pair">/USDT</Typography>
                </Box>

                <Box className="item-right">
                  <Typography className="item-price">
                    {formatWatchPrice(item.price, isConnecting)}
                  </Typography>
                  {hasChange ? (
                    <Box className={`item-change ${isPositive ? 'positive' : 'negative'}`}>
                      {isPositive ? (
                        <TrendingUpIcon className="change-icon" />
                      ) : (
                        <TrendingDownIcon className="change-icon" />
                      )}
                      <span>
                        {isPositive ? '+' : ''}
                        {item.change.toFixed(2)}%
                      </span>
                    </Box>
                  ) : (
                    <Typography variant="caption" sx={{ fontSize: '0.66rem', color: 'text.secondary' }}>
                      {isConnecting ? 'Loading…' : '—'}
                    </Typography>
                  )}
                </Box>
              </Box>
            );
          })
        )}
      </Box>
    </Box>
  );
}

export default WatchlistPanel;
