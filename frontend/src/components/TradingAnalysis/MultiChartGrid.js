import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Box, Typography, CircularProgress, IconButton, Tooltip } from '@mui/material';
import OpenInFullIcon from '@mui/icons-material/OpenInFull';

import { useMarketStream } from '../../context/MarketStreamContext';
import { ALL_TIMEFRAMES } from '../../services/providers/providerConfig';
import { computeCachedAnalysis } from '../../services/taWorkerClient';
import {
  NEON_GREEN,
  NEON_RED,
  NEON_CYAN,
  AMBER,
  fmtPrice,
  getPricePrecision,
} from './constants';

/**
 * Self-contained Lightweight Charts Cell reading live OHLCV + tickers from useMarketStream()
 */
function MiniChartCell({
  symbol,
  timeframe,
  allowSymbolChange,
  availableCoins,
  chartHeight = 250,
  onChangeSymbol,
  onChangeTimeframe,
  onExpandToSingle,
}) {
  const { tickersMap, fetchCandles, subscribeKline } = useMarketStream();

  const containerRef = useRef(null);
  const chartObjRef = useRef(null);
  const candlesRef = useRef([]);
  const firstFitRef = useRef(true);
  const lastTaRunRef = useRef(0);

  const [candles, setCandles] = useState([]);
  const [analysis, setAnalysis] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [seriesType, setSeriesType] = useState('candles'); // 'candles' | 'heikin' | 'area'

  const liveTicker = tickersMap[symbol] || null;
  const baseAsset = symbol ? symbol.replace(/USDT$/, '') : 'BTC';

  useEffect(() => {
    firstFitRef.current = true;
  }, [symbol, timeframe, seriesType]);

  // Fetch 500 real candles + subscribe live klines for this cell
  useEffect(() => {
    if (!symbol || !timeframe) return undefined;
    let active = true;
    setLoading(true);
    setError(null);

    (async () => {
      try {
        const fetched = await fetchCandles(symbol, timeframe, 500, false);
        if (!active) return;
        candlesRef.current = fetched;
        setCandles(fetched);
        const ta = await computeCachedAnalysis(symbol, timeframe, fetched, true);
        if (!active) return;
        setAnalysis(ta);
      } catch (err) {
        if (active) setError('Feed unavailable');
      } finally {
        if (active) setLoading(false);
      }
    })();

    const unsub = subscribeKline(symbol, timeframe, (liveBar) => {
      if (!active || !liveBar) return;
      const list = candlesRef.current.slice();
      if (list.length === 0) return;
      const lastIdx = list.length - 1;
      const prev = list[lastIdx];

      if (liveBar.time === prev.time) {
        list[lastIdx] = {
          ...prev,
          open: liveBar.open ?? prev.open,
          high: Math.max(prev.high, liveBar.high ?? liveBar.close),
          low: Math.min(prev.low, liveBar.low ?? liveBar.close),
          close: liveBar.close,
          volume: liveBar.volume ?? prev.volume,
          isClosed: Boolean(liveBar.isClosed),
        };
      } else if (liveBar.time > prev.time) {
        list[lastIdx] = { ...prev, isClosed: true };
        list.push({ ...liveBar, isClosed: Boolean(liveBar.isClosed) });
        if (list.length > 500) list.shift();
      } else {
        return;
      }

      candlesRef.current = list;
      setCandles(list);

      const now = Date.now();
      if (liveBar.isClosed || now - lastTaRunRef.current >= 2200) {
        lastTaRunRef.current = now;
        computeCachedAnalysis(symbol, timeframe, list, true)
          .then((ta) => {
            if (active && ta) setAnalysis(ta);
          })
          .catch(() => {});
      }
    });

    return () => {
      active = false;
      unsub();
    };
  }, [symbol, timeframe, fetchCandles, subscribeKline]);

  // Mount Lightweight Charts instance per seriesType / chartHeight
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !window.LightweightCharts) return undefined;

    const { createChart, CrosshairMode } = window.LightweightCharts;
    const chart = createChart(el, {
      width: el.clientWidth || 360,
      height: chartHeight,
      layout: {
        background: { type: 'solid', color: 'transparent' },
        textColor: 'rgba(248, 250, 252, 0.72)',
        fontFamily: "'Space Grotesk', sans-serif",
        fontSize: 10,
      },
      grid: {
        vertLines: { color: 'rgba(57, 255, 20, 0.035)' },
        horzLines: { color: 'rgba(57, 255, 20, 0.035)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: 'rgba(0, 229, 255, 0.3)',
          width: 1,
          style: 3,
          labelBackgroundColor: 'rgba(10, 14, 23, 0.95)',
        },
        horzLine: {
          color: 'rgba(0, 229, 255, 0.3)',
          width: 1,
          style: 3,
          labelBackgroundColor: 'rgba(10, 14, 23, 0.95)',
        },
      },
      rightPriceScale: {
        borderColor: 'rgba(57, 255, 20, 0.14)',
        minimumWidth: 68,
        autoScale: true,
      },
      timeScale: {
        borderColor: 'rgba(57, 255, 20, 0.14)',
        timeVisible: true,
        secondsVisible: false,
      },
    });

    let mainSeries;
    if (seriesType === 'area') {
      mainSeries = chart.addAreaSeries({
        lineColor: NEON_CYAN,
        topColor: 'rgba(0, 229, 255, 0.25)',
        bottomColor: 'rgba(0, 229, 255, 0.01)',
        lineWidth: 2,
      });
    } else {
      mainSeries = chart.addCandlestickSeries({
        upColor: NEON_GREEN,
        downColor: NEON_RED,
        borderUpColor: NEON_GREEN,
        borderDownColor: NEON_RED,
        wickUpColor: NEON_GREEN,
        wickDownColor: NEON_RED,
      });
    }

    const ema9Series = chart.addLineSeries({
      color: NEON_CYAN,
      lineWidth: 1.5,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    const ema21Series = chart.addLineSeries({
      color: '#a855f7',
      lineWidth: 1.5,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    const volumeSeries = chart.addHistogramSeries({
      color: 'rgba(57, 255, 20, 0.14)',
      priceFormat: { type: 'volume' },
      priceScaleId: '',
    });
    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.78, bottom: 0 },
    });

    chartObjRef.current = {
      chart,
      mainSeries,
      ema9Series,
      ema21Series,
      volumeSeries,
      seriesType,
    };
    firstFitRef.current = true;

    const handleResize = () => {
      if (containerRef.current && chartObjRef.current) {
        chartObjRef.current.chart.applyOptions({
          width: containerRef.current.clientWidth,
          height: chartHeight,
        });
      }
    };

    let ro = null;
    if (window.ResizeObserver) {
      ro = new ResizeObserver(handleResize);
      ro.observe(el);
    }
    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
      if (ro) ro.disconnect();
      chart.remove();
      chartObjRef.current = null;
    };
  }, [seriesType, chartHeight]);

  // Populate data into mini chart
  useEffect(() => {
    const inst = chartObjRef.current;
    if (!inst || candles.length === 0) return;

    const highs = candles.map((c) => c.high);
    const lows = candles.map((c) => c.low);
    const range = Math.max(...highs) - Math.min(...lows);
    const refPrice = candles[candles.length - 1]?.close || 0;
    const prec = getPricePrecision(refPrice, range);
    const minMove = Number(Math.pow(10, -prec).toFixed(prec));
    const priceFormat = {
      type: 'custom',
      minMove,
      formatter: (p) => {
        const v = Number(p);
        if (!Number.isFinite(v)) return '';
        return v >= 1000
          ? v.toLocaleString(undefined, { minimumFractionDigits: prec, maximumFractionDigits: prec })
          : v.toFixed(prec);
      },
    };

    inst.mainSeries.applyOptions({ priceFormat });
    inst.ema9Series.applyOptions({ priceFormat });
    inst.ema21Series.applyOptions({ priceFormat });

    if (inst.seriesType === 'area') {
      inst.mainSeries.setData(candles.map((c) => ({ time: c.time, value: c.close })));
    } else if (inst.seriesType === 'heikin' && analysis?.series?.heikinAshi?.length > 0) {
      inst.mainSeries.setData(
        analysis.series.heikinAshi.map(({ time, open, high, low, close }) => ({
          time,
          open,
          high,
          low,
          close,
        }))
      );
    } else {
      inst.mainSeries.setData(
        candles.map(({ time, open, high, low, close }) => ({ time, open, high, low, close }))
      );
    }

    inst.ema9Series.setData(analysis?.series?.ema9 || []);
    inst.ema21Series.setData(analysis?.series?.ema21 || []);
    inst.volumeSeries.setData(
      candles.map((c) => ({
        time: c.time,
        value: c.volume,
        color: c.close >= c.open ? 'rgba(57, 255, 20, 0.16)' : 'rgba(255, 85, 85, 0.16)',
      }))
    );

    if (firstFitRef.current) {
      inst.chart.timeScale().fitContent();
      firstFitRef.current = false;
    }
  }, [candles, analysis]);

  // Apply live ticker updates onto the open bar
  useEffect(() => {
    const inst = chartObjRef.current;
    if (!inst || candles.length === 0 || !liveTicker?.price) return;
    const last = candles[candles.length - 1];
    const close = liveTicker.price;

    try {
      if (inst.seriesType === 'area') {
        inst.mainSeries.update({ time: last.time, value: close });
      } else if (inst.seriesType === 'candles') {
        inst.mainSeries.update({
          time: last.time,
          open: last.open,
          high: Math.max(last.high, close),
          low: Math.min(last.low, close),
          close,
        });
      }
    } catch (e) {
      // ignore transient update error
    }
  }, [liveTicker, candles]);

  const displayPrice = liveTicker?.price ?? analysis?.price ?? null;
  const displayChange = liveTicker?.priceChangePercent ?? null;
  const rsiVal = analysis?.rsi14 ?? null;
  const sig = analysis?.summary?.signal || null;

  return (
    <Box
      sx={{
        p: 1.25,
        borderRadius: '11px',
        bgcolor: 'rgba(8, 12, 20, 0.85)',
        border: '1px solid rgba(57, 255, 20, 0.14)',
        display: 'flex',
        flexDirection: 'column',
        minWidth: 0,
      }}
    >
      {/* Cell Toolbar */}
      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 0.75,
          mb: 0.85,
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.65, flexWrap: 'wrap' }}>
          {allowSymbolChange ? (
            <select
              value={symbol}
              onChange={(e) => onChangeSymbol && onChangeSymbol(e.target.value)}
              aria-label="Select grid coin"
              style={{
                background: 'rgba(0,0,0,0.45)',
                border: '1px solid rgba(0,229,255,0.3)',
                color: NEON_CYAN,
                borderRadius: '6px',
                padding: '2px 6px',
                height: '24px',
                fontSize: '0.72rem',
                fontWeight: 700,
                fontFamily: "'Space Grotesk', sans-serif",
                cursor: 'pointer',
                outline: 'none',
              }}
            >
              {availableCoins.map((c) => (
                <option key={c.symbol} value={c.symbol} style={{ background: '#0e121a', color: '#f8fafc' }}>
                  {c.baseAsset}/USDT
                </option>
              ))}
            </select>
          ) : (
            <Typography
              sx={{
                fontSize: '0.74rem',
                fontWeight: 800,
                color: NEON_GREEN,
                fontFamily: "'Space Grotesk', sans-serif",
              }}
            >
              {baseAsset}/USDT
            </Typography>
          )}

          <select
            value={timeframe}
            onChange={(e) => onChangeTimeframe && onChangeTimeframe(e.target.value)}
            aria-label="Select cell timeframe"
            style={{
              background: 'rgba(0,0,0,0.45)',
              border: '1px solid rgba(57,255,20,0.3)',
              color: NEON_GREEN,
              borderRadius: '6px',
              padding: '2px 6px',
              height: '24px',
              fontSize: '0.7rem',
              fontWeight: 700,
              fontFamily: "'Space Grotesk', sans-serif",
              cursor: 'pointer',
              outline: 'none',
            }}
          >
            {ALL_TIMEFRAMES.map((tf) => (
              <option key={tf} value={tf} style={{ background: '#0e121a', color: '#f8fafc' }}>
                {tf}
              </option>
            ))}
          </select>

          {/* Mini Series Mode Switcher */}
          <Box sx={{ display: 'flex', gap: 0.35 }}>
            {[
              { id: 'candles', label: 'OHLC' },
              { id: 'heikin', label: 'HA' },
              { id: 'area', label: 'Area' },
            ].map((m) => (
              <Box
                key={m.id}
                onClick={() => setSeriesType(m.id)}
                sx={{
                  px: 0.65,
                  py: 0.2,
                  borderRadius: '4px',
                  cursor: 'pointer',
                  fontSize: '0.6rem',
                  fontWeight: 700,
                  fontFamily: "'Space Grotesk', sans-serif",
                  color: seriesType === m.id ? '#06090e' : 'rgba(255,255,255,0.55)',
                  bgcolor: seriesType === m.id ? NEON_CYAN : 'rgba(255,255,255,0.04)',
                }}
              >
                {m.label}
              </Box>
            ))}
          </Box>
        </Box>

        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
          {displayPrice !== null && (
            <Typography
              sx={{
                fontSize: '0.73rem',
                fontWeight: 700,
                color: '#f8fafc',
                fontFamily: "'JetBrains Mono', monospace",
              }}
            >
              {fmtPrice(displayPrice)}
            </Typography>
          )}
          {displayChange !== null && (
            <Typography
              sx={{
                fontSize: '0.66rem',
                fontWeight: 700,
                color: displayChange >= 0 ? NEON_GREEN : NEON_RED,
                fontFamily: "'JetBrains Mono', monospace",
              }}
            >
              {displayChange >= 0 ? '+' : ''}
              {displayChange.toFixed(2)}%
            </Typography>
          )}
          {rsiVal !== null && (
            <Box
              sx={{
                px: 0.6,
                py: 0.1,
                borderRadius: '4px',
                bgcolor: 'rgba(255,255,255,0.04)',
                fontSize: '0.6rem',
                fontWeight: 700,
                color: rsiVal > 70 ? NEON_RED : rsiVal < 30 ? NEON_GREEN : AMBER,
                fontFamily: "'JetBrains Mono', monospace",
              }}
            >
              RSI {rsiVal.toFixed(0)}
            </Box>
          )}
          {sig && (
            <Box
              sx={{
                px: 0.65,
                py: 0.1,
                borderRadius: '4px',
                bgcolor: sig.includes('Buy')
                  ? 'rgba(57,255,20,0.1)'
                  : sig.includes('Sell')
                  ? 'rgba(255,85,85,0.1)'
                  : 'rgba(245,158,11,0.1)',
                color: sig.includes('Buy')
                  ? NEON_GREEN
                  : sig.includes('Sell')
                  ? NEON_RED
                  : AMBER,
                fontSize: '0.58rem',
                fontWeight: 800,
                fontFamily: "'Space Grotesk', sans-serif",
              }}
            >
              {sig.toUpperCase()}
            </Box>
          )}
          {onExpandToSingle && (
            <Tooltip title="Focus in Single 1x1 Chart">
              <IconButton
                size="small"
                onClick={() => onExpandToSingle(symbol, timeframe)}
                sx={{ p: 0.25, color: 'rgba(255,255,255,0.55)', '&:hover': { color: NEON_CYAN } }}
              >
                <OpenInFullIcon sx={{ fontSize: 13 }} />
              </IconButton>
            </Tooltip>
          )}
        </Box>
      </Box>

      {/* Chart Canvas Area */}
      <Box sx={{ position: 'relative', width: '100%', height: `${chartHeight}px` }}>
        {loading && candles.length === 0 && (
          <Box
            sx={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              zIndex: 2,
            }}
          >
            <CircularProgress size={20} sx={{ color: NEON_GREEN }} />
          </Box>
        )}
        {error && candles.length === 0 && !loading && (
          <Box
            sx={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Typography sx={{ fontSize: '0.72rem', color: NEON_RED }}>{error}</Typography>
          </Box>
        )}
        <Box
          ref={containerRef}
          sx={{
            width: '100%',
            height: `${chartHeight}px`,
            visibility: candles.length > 0 ? 'visible' : 'hidden',
          }}
        />
      </Box>
    </Box>
  );
}

const DEFAULT_QUAD_BASES = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT'];

const MultiChartGrid = ({
  layoutMode = '2x1',
  activeSymbol = 'BTCUSDT',
  primaryTimeframe = '15m',
  onPromoteCell,
}) => {
  const { availableCoins } = useMarketStream();

  // Dual-Timeframe (2x1) state: same coin across 2 selectable timeframes
  const [dualTfs, setDualTfs] = useState(() => [
    primaryTimeframe || '15m',
    primaryTimeframe === '4h' ? '1d' : '4h',
  ]);

  useEffect(() => {
    setDualTfs((prev) => [primaryTimeframe || prev[0], prev[1] === primaryTimeframe ? '4h' : prev[1]]);
  }, [primaryTimeframe]);

  // Quad 4-Coin Grid (2x2) state: 4 independent coin + timeframe cells
  const initialQuadCells = useMemo(() => {
    const picks = [activeSymbol];
    for (let i = 0; i < DEFAULT_QUAD_BASES.length && picks.length < 4; i++) {
      if (!picks.includes(DEFAULT_QUAD_BASES[i])) {
        picks.push(DEFAULT_QUAD_BASES[i]);
      }
    }
    const defaultTfs = [primaryTimeframe || '15m', '1h', '4h', '1d'];
    return picks.map((sym, idx) => ({
      symbol: sym,
      timeframe: defaultTfs[idx] || '1h',
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [quadCells, setQuadCells] = useState(initialQuadCells);

  // Keep cell 0 synced when user clicks a different coin in the left watchlist
  useEffect(() => {
    if (!activeSymbol) return;
    setQuadCells((prev) => {
      if (prev[0]?.symbol === activeSymbol) return prev;
      const next = prev.slice();
      next[0] = { ...next[0], symbol: activeSymbol };
      return next;
    });
  }, [activeSymbol]);

  const coinOptions = useMemo(() => {
    if (availableCoins && availableCoins.length > 0) return availableCoins;
    return DEFAULT_QUAD_BASES.map((sym) => ({
      symbol: sym,
      baseAsset: sym.replace(/USDT$/, ''),
    }));
  }, [availableCoins]);

  if (layoutMode === '2x1') {
    return (
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
          gap: 1.5,
          width: '100%',
        }}
      >
        {[0, 1].map((idx) => (
          <MiniChartCell
            key={`dual-${idx}`}
            symbol={activeSymbol}
            timeframe={dualTfs[idx]}
            allowSymbolChange={false}
            availableCoins={coinOptions}
            chartHeight={350}
            onChangeTimeframe={(nextTf) =>
              setDualTfs((prev) => {
                const copy = prev.slice();
                copy[idx] = nextTf;
                return copy;
              })
            }
            onExpandToSingle={onPromoteCell}
          />
        ))}
      </Box>
    );
  }

  return (
    <Box
      sx={{
        display: 'grid',
        gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' },
        gap: 1.5,
        width: '100%',
      }}
    >
      {quadCells.map((cell, idx) => (
        <MiniChartCell
          key={`quad-${idx}`}
          symbol={cell.symbol}
          timeframe={cell.timeframe}
          allowSymbolChange
          availableCoins={coinOptions}
          chartHeight={245}
          onChangeSymbol={(nextSym) =>
            setQuadCells((prev) => {
              const copy = prev.slice();
              copy[idx] = { ...copy[idx], symbol: nextSym };
              return copy;
            })
          }
          onChangeTimeframe={(nextTf) =>
            setQuadCells((prev) => {
              const copy = prev.slice();
              copy[idx] = { ...copy[idx], timeframe: nextTf };
              return copy;
            })
          }
          onExpandToSingle={onPromoteCell}
        />
      ))}
    </Box>
  );
};

export default MultiChartGrid;
