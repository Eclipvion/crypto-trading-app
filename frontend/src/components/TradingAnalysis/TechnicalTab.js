import React, { useEffect, useRef, useMemo } from 'react';
import {
  Box,
  Typography,
  Divider,
  CircularProgress,
} from '@mui/material';

import {
  NEON_GREEN,
  NEON_RED,
  NEON_CYAN,
  AMBER,
  glassCard,
  statRow,
  fmtPrice,
  getPricePrecision,
} from './constants';

const FIB_COLORS = [
  NEON_RED,
  '#ff7733',
  AMBER,
  NEON_CYAN,
  NEON_GREEN,
  '#10b981',
  '#10b981',
];

const TechnicalTab = ({
  coin,
  coinName,
  timeframe,
  chartMode,
  candles: klineData = [],
  analysis,
  loadingCandles,
  activeProvider,
  calcEntryPrice,
  calcExitPrice,
  calcPositionType,
}) => {
  const chartContainerRef = useRef(null);
  const chartRef = useRef(null);
  const legendRef = useRef(null);
  const klineDataRef = useRef(klineData);
  const coinNameRef = useRef(coinName);
  const isFirstLoadRef = useRef(true);
  const entryLineRef = useRef(null);
  const exitLineRef = useRef(null);

  useEffect(() => {
    klineDataRef.current = klineData;
  }, [klineData]);

  useEffect(() => {
    coinNameRef.current = coinName;
  }, [coinName]);

  useEffect(() => {
    isFirstLoadRef.current = true;
  }, [coin?.symbol, timeframe]);

  // Real EMA 9 series from verified TA engine
  const emaData = useMemo(() => {
    return analysis?.series?.ema9 || [];
  }, [analysis]);

  // Real Volume histogram series
  const volumeData = useMemo(() => {
    return klineData.map((item) => ({
      time: item.time,
      value: item.volume,
      color: item.close >= item.open ? 'rgba(57, 255, 20, 0.18)' : 'rgba(255, 85, 85, 0.18)',
    }));
  }, [klineData]);

  // Initialize Lightweight Chart container once per chartMode switch
  useEffect(() => {
    if (chartMode !== 'tradingview') return;
    if (!chartContainerRef.current) return;
    if (!window.LightweightCharts) {
      return;
    }

    const { createChart, CrosshairMode } = window.LightweightCharts;

    const chart = createChart(chartContainerRef.current, {
      width: chartContainerRef.current.clientWidth || 500,
      height: 380,
      layout: {
        background: { type: 'solid', color: 'transparent' },
        textColor: 'rgba(248, 250, 252, 0.75)',
        fontFamily: "'Space Grotesk', sans-serif",
      },
      grid: {
        vertLines: { color: 'rgba(57, 255, 20, 0.04)' },
        horzLines: { color: 'rgba(57, 255, 20, 0.04)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: 'rgba(0, 229, 255, 0.35)',
          width: 1.2,
          style: 3,
          labelBackgroundColor: 'rgba(10, 14, 23, 0.95)',
        },
        horzLine: {
          color: 'rgba(0, 229, 255, 0.35)',
          width: 1.2,
          style: 3,
          labelBackgroundColor: 'rgba(10, 14, 23, 0.95)',
        },
      },
      rightPriceScale: {
        borderColor: 'rgba(57, 255, 20, 0.15)',
        textColor: 'rgba(248, 250, 252, 0.78)',
        axisLineVisible: true,
        autoScale: true,
        minimumWidth: 74,
      },
      timeScale: {
        borderColor: 'rgba(57, 255, 20, 0.15)',
        textColor: 'rgba(248, 250, 252, 0.7)',
        timeVisible: true,
        secondsVisible: false,
        axisLineVisible: true,
      },
    });

    const candlestickSeries = chart.addCandlestickSeries({
      upColor: NEON_GREEN,
      downColor: NEON_RED,
      borderUpColor: NEON_GREEN,
      borderDownColor: NEON_RED,
      wickUpColor: NEON_GREEN,
      wickDownColor: NEON_RED,
    });

    const emaSeries = chart.addLineSeries({
      color: NEON_CYAN,
      lineWidth: 2,
      priceLineVisible: false,
    });

    const volumeSeries = chart.addHistogramSeries({
      color: 'rgba(57, 255, 20, 0.15)',
      priceFormat: { type: 'volume' },
      priceScaleId: '',
    });

    volumeSeries.priceScale().applyOptions({
      scaleMargins: {
        top: 0.75,
        bottom: 0,
      },
    });

    chartRef.current = {
      chart,
      candlestickSeries,
      emaSeries,
      volumeSeries,
    };

    const legend = legendRef.current;
    const updateLegend = (param) => {
      if (!legend) return;
      let ohlcv = null;

      if (param && param.time) {
        const candle = param.seriesData.get(candlestickSeries);
        const volume = param.seriesData.get(volumeSeries);
        if (candle) {
          ohlcv = {
            open: candle.open,
            high: candle.high,
            low: candle.low,
            close: candle.close,
            volume: volume ? volume.value : null,
          };
        }
      }

      if (!ohlcv && klineDataRef.current.length > 0) {
        const lastCandle = klineDataRef.current[klineDataRef.current.length - 1];
        ohlcv = {
          open: lastCandle.open,
          high: lastCandle.high,
          low: lastCandle.low,
          close: lastCandle.close,
          volume: lastCandle.volume,
        };
      }

      if (ohlcv) {
        const { open, high, low, close, volume } = ohlcv;
        const color = close >= open ? NEON_GREEN : NEON_RED;
        const changePct = open > 0 ? ((close - open) / open) * 100 : 0;
        legend.innerHTML = `
          <div style="display: flex; flex-wrap: wrap; gap: 10px; font-family: 'Space Grotesk', sans-serif; font-size: 11px; align-items: center; color: rgba(255, 255, 255, 0.5);">
            <span style="font-weight: 700; color: #fff; margin-right: 2px;">${coinNameRef.current}/USDT</span>
            <span>O: <span style="color: ${color}; font-weight: 600;">${fmtPrice(open)}</span></span>
            <span>H: <span style="color: ${color}; font-weight: 600;">${fmtPrice(high)}</span></span>
            <span>L: <span style="color: ${color}; font-weight: 600;">${fmtPrice(low)}</span></span>
            <span>C: <span style="color: ${color}; font-weight: 600;">${fmtPrice(close)}</span></span>
            <span style="color: ${color}; font-weight: 600;">${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}%</span>
            ${
              volume !== null && volume !== undefined
                ? `<span>Vol: <span style="color: #fff; font-weight: 600;">${
                    volume > 1000 ? (volume / 1000).toFixed(2) + 'K' : Number(volume).toFixed(2)
                  }</span></span>`
                : ''
            }
          </div>
        `;
      } else {
        legend.innerHTML = '';
      }
    };

    chart.subscribeCrosshairMove(updateLegend);

    const getResponsiveChartHeight = () => (window.innerWidth < 600 ? 280 : 380);
    chart.applyOptions({ height: getResponsiveChartHeight() });

    const handleResize = () => {
      if (chartContainerRef.current && chartRef.current) {
        chartRef.current.chart.applyOptions({
          width: chartContainerRef.current.clientWidth,
          height: getResponsiveChartHeight(),
        });
      }
    };

    window.addEventListener('resize', handleResize);

    let resizeObserver;
    if (window.ResizeObserver) {
      resizeObserver = new ResizeObserver(() => {
        handleResize();
      });
      resizeObserver.observe(chartContainerRef.current);
    }

    return () => {
      window.removeEventListener('resize', handleResize);
      if (resizeObserver) resizeObserver.disconnect();
      chart.remove();
      chartRef.current = null;
    };
  }, [chartMode]);

  // Populate all 500 real candles + real EMA 9 + real Volume
  useEffect(() => {
    if (!chartRef.current || klineData.length === 0 || chartMode !== 'tradingview') return;

    const { candlestickSeries, emaSeries, volumeSeries, chart } = chartRef.current;

    const highs = klineData.map((d) => d.high);
    const lows = klineData.map((d) => d.low);
    const dataRange = Math.max(...highs) - Math.min(...lows);
    const refPrice = klineData[klineData.length - 1]?.close || 0;
    const dynamicPrecision = getPricePrecision(refPrice, dataRange);
    const dynamicMinMove = Number(Math.pow(10, -dynamicPrecision).toFixed(dynamicPrecision));
    const dynamicPriceFormat = {
      type: 'custom',
      minMove: dynamicMinMove,
      formatter: (p) => {
        const val = Number(p);
        if (!Number.isFinite(val)) return '';
        return val >= 1000
          ? val.toLocaleString(undefined, {
              minimumFractionDigits: dynamicPrecision,
              maximumFractionDigits: dynamicPrecision,
            })
          : val.toFixed(dynamicPrecision);
      },
    };
    candlestickSeries.applyOptions({ priceFormat: dynamicPriceFormat });
    emaSeries.applyOptions({ priceFormat: dynamicPriceFormat });
    chart.priceScale('right').applyOptions({
      minimumWidth: dynamicPrecision >= 7 ? 98 : 74,
    });

    candlestickSeries.setData(
      klineData.map(({ time, open, high, low, close }) => ({ time, open, high, low, close }))
    );
    emaSeries.setData(emaData);
    volumeSeries.setData(volumeData);

    if (isFirstLoadRef.current) {
      chart.timeScale().fitContent();
      isFirstLoadRef.current = false;
    }

    if (legendRef.current) {
      const lastCandle = klineData[klineData.length - 1];
      const color = lastCandle.close >= lastCandle.open ? NEON_GREEN : NEON_RED;
      const changePct =
        lastCandle.open > 0 ? ((lastCandle.close - lastCandle.open) / lastCandle.open) * 100 : 0;
      legendRef.current.innerHTML = `
        <div style="display: flex; flex-wrap: wrap; gap: 10px; font-family: 'Space Grotesk', sans-serif; font-size: 11px; align-items: center; color: rgba(255, 255, 255, 0.5);">
          <span style="font-weight: 700; color: #fff; margin-right: 2px;">${coinName}/USDT</span>
          <span>O: <span style="color: ${color}; font-weight: 600;">${fmtPrice(lastCandle.open)}</span></span>
          <span>H: <span style="color: ${color}; font-weight: 600;">${fmtPrice(lastCandle.high)}</span></span>
          <span>L: <span style="color: ${color}; font-weight: 600;">${fmtPrice(lastCandle.low)}</span></span>
          <span>C: <span style="color: ${color}; font-weight: 600;">${fmtPrice(lastCandle.close)}</span></span>
          <span style="color: ${color}; font-weight: 600;">${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}%</span>
          <span>Vol: <span style="color: #fff; font-weight: 600;">${
            lastCandle.volume > 1000
              ? (lastCandle.volume / 1000).toFixed(2) + 'K'
              : Number(lastCandle.volume || 0).toFixed(2)
          }</span></span>
        </div>
      `;
    }
  }, [klineData, emaData, volumeData, coinName, chartMode]);

  // Real-time stream ticker update onto current open candle
  useEffect(() => {
    if (
      !chartRef.current ||
      klineData.length === 0 ||
      !coin ||
      !coin.price ||
      chartMode !== 'tradingview'
    ) {
      return;
    }

    const { candlestickSeries } = chartRef.current;
    const lastCandle = klineData[klineData.length - 1];

    const updatedClose = coin.price;
    const updatedHigh = Math.max(lastCandle.high, updatedClose);
    const updatedLow = Math.min(lastCandle.low, updatedClose);

    try {
      candlestickSeries.update({
        time: lastCandle.time,
        open: lastCandle.open,
        high: updatedHigh,
        low: updatedLow,
        close: updatedClose,
      });

      if (legendRef.current) {
        const color = updatedClose >= lastCandle.open ? NEON_GREEN : NEON_RED;
        const changePct =
          lastCandle.open > 0 ? ((updatedClose - lastCandle.open) / lastCandle.open) * 100 : 0;
        legendRef.current.innerHTML = `
          <div style="display: flex; flex-wrap: wrap; gap: 10px; font-family: 'Space Grotesk', sans-serif; font-size: 11px; align-items: center; color: rgba(255, 255, 255, 0.5);">
            <span style="font-weight: 700; color: #fff; margin-right: 2px;">${coinName}/USDT</span>
            <span>O: <span style="color: ${color}; font-weight: 600;">${fmtPrice(lastCandle.open)}</span></span>
            <span>H: <span style="color: ${color}; font-weight: 600;">${fmtPrice(updatedHigh)}</span></span>
            <span>L: <span style="color: ${color}; font-weight: 600;">${fmtPrice(updatedLow)}</span></span>
            <span>C: <span style="color: ${color}; font-weight: 600;">${fmtPrice(updatedClose)}</span></span>
            <span style="color: ${color}; font-weight: 600;">${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}%</span>
            <span>Vol: <span style="color: #fff; font-weight: 600;">${
              lastCandle.volume > 1000
                ? (lastCandle.volume / 1000).toFixed(2) + 'K'
                : Number(lastCandle.volume || 0).toFixed(2)
            }</span></span>
          </div>
        `;
      }
    } catch (err) {
      // ignore transient chart update warning
    }
  }, [coin, klineData, chartMode, coinName]);

  // Calculator position price lines
  useEffect(() => {
    if (!chartRef.current || chartMode !== 'tradingview') return;

    const { candlestickSeries } = chartRef.current;

    if (entryLineRef.current) {
      try {
        candlestickSeries.removePriceLine(entryLineRef.current);
      } catch (e) {}
      entryLineRef.current = null;
    }
    if (exitLineRef.current) {
      try {
        candlestickSeries.removePriceLine(exitLineRef.current);
      } catch (e) {}
      exitLineRef.current = null;
    }

    if (calcEntryPrice && !Number.isNaN(Number(calcEntryPrice)) && parseFloat(calcEntryPrice) > 0) {
      const price = parseFloat(calcEntryPrice);
      entryLineRef.current = candlestickSeries.createPriceLine({
        price,
        color: '#00e5ff',
        lineWidth: 2,
        lineStyle: 2,
        axisLabelVisible: true,
        title: `ENTRY: ${fmtPrice(price)}`,
      });
    }

    if (calcExitPrice && !Number.isNaN(Number(calcExitPrice)) && parseFloat(calcExitPrice) > 0) {
      const price = parseFloat(calcExitPrice);
      const isProfit =
        calcPositionType === 'long'
          ? price > parseFloat(calcEntryPrice || 0)
          : price < parseFloat(calcEntryPrice || 99999999);

      exitLineRef.current = candlestickSeries.createPriceLine({
        price,
        color: isProfit ? '#39ff14' : '#ff5555',
        lineWidth: 2,
        lineStyle: 2,
        axisLabelVisible: true,
        title: `EXIT: ${fmtPrice(price)}`,
      });
    }
  }, [calcEntryPrice, calcExitPrice, calcPositionType, chartMode, klineData]);

  /* ── Real Signal Gauge from analysis.summary ── */
  const summary = analysis?.summary || null;
  const buy = summary ? summary.buy : 0;
  const sell = summary ? summary.sell : 0;
  const neutral = summary ? summary.neutral : 0;
  const totalChecks = summary ? Math.max(1, summary.total) : 1;

  let label = summary ? summary.signal.toUpperCase() : loadingCandles ? 'LOADING…' : 'UNAVAILABLE';
  let sColor = AMBER;
  if (label === 'STRONG BUY') sColor = NEON_GREEN;
  else if (label === 'BUY') sColor = '#10b981';
  else if (label === 'STRONG SELL') sColor = NEON_RED;
  else if (label === 'SELL') sColor = '#ef5350';

  const needleRot = summary ? ((buy - sell) / totalChecks) * 90 : 0;

  /* ── Real MA Signals from analysis ── */
  const livePrice = coin?.price || analysis?.price || 0;
  const maList = [
    { p: 'EMA 21', v: analysis?.ema21 ?? null },
    { p: 'SMA 50', v: analysis?.sma50 ?? null },
    { p: 'SMA 100', v: analysis?.sma100 ?? null },
    { p: 'EMA 200', v: analysis?.ema200 ?? null },
  ].map((m) => ({
    ...m,
    act: m.v === null ? 'N/A' : livePrice > m.v ? 'BUY' : 'SELL',
  }));

  /* ── Real RSI (14) ── */
  const rsi = analysis?.rsi14 ?? null;

  /* ── Real Confluence & Indicator Pressure ── */
  const confluence = analysis?.confluence || { state: 'Unavailable', bullCount: 0, bearCount: 0 };
  const directionalTotal = buy + sell;
  const buyP = directionalTotal > 0 ? (buy / directionalTotal) * 100 : 50;
  const sellP = 100 - buyP;

  /* ── Real Classic Pivots & 100-Candle Fibonacci Retracement ── */
  const pivots = analysis?.pivots || null;
  const atrStopRef =
    analysis?.atr14 !== null && analysis?.atr14 !== undefined && livePrice > 0
      ? Math.max(0, livePrice - 2 * analysis.atr14)
      : null;

  const fibLevels = (analysis?.fibs?.levels || []).map((f, idx) => ({
    level: f.label,
    price: f.price,
    desc: f.desc,
    color: FIB_COLORS[idx] || NEON_CYAN,
  }));

  /* ── Compact SVG Real OHLCV Renderer (last 32 real candles + real EMA 9) ── */
  const svgSliceCount = 32;
  const cW = 13;
  const sp = 5;
  const svgCandles = klineData.slice(-svgSliceCount);
  const svgEmaSlice = emaData.slice(-svgSliceCount);
  const CH = 190;
  const CW = Math.max(1, svgCandles.length) * (cW + sp) - sp;
  const cPrices = svgCandles.length > 0 ? svgCandles.flatMap((c) => [c.high, c.low]) : [0, 1];
  const cMin = Math.min(...cPrices);
  const cMax = Math.max(...cPrices);
  const cRange = cMax - cMin || 1;
  const maxVol = svgCandles.length > 0 ? Math.max(...svgCandles.map((c) => c.volume || 0), 1) : 1;
  const gX = (i) => i * (cW + sp);
  const gY = (p) => CH - ((p - cMin) / cRange) * (CH - 55) - 30;

  const emaByTime = new Map(svgEmaSlice.map((pt) => [pt.time, pt.value]));
  const maLine = svgCandles
    .map((c, i) => {
      const val = emaByTime.get(c.time);
      return val !== undefined ? `${gX(i) + cW / 2},${gY(val)}` : null;
    })
    .filter(Boolean)
    .join(' ');
  const yLabels = [0.15, 0.45, 0.75].map((f) => ({ y: CH * f, p: cMax - f * cRange }));

  const renderCompactRealSvg = () => {
    if (svgCandles.length === 0) {
      return (
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '190px' }}>
          <Typography sx={{ color: 'rgba(255,255,255,0.4)', fontSize: '0.8rem', fontFamily: "'Space Grotesk',sans-serif" }}>
            {loadingCandles ? 'Loading…' : 'Candle data unavailable'}
          </Typography>
        </Box>
      );
    }

    return (
      <Box
        sx={{
          width: '100%',
          overflowX: 'auto',
          '&::-webkit-scrollbar': { height: '3px' },
          '&::-webkit-scrollbar-thumb': { bgcolor: 'rgba(57,255,20,0.2)' },
        }}
      >
        <svg
          viewBox={`-72 0 ${CW + 96} ${CH}`}
          preserveAspectRatio="xMidYMid meet"
          style={{ display: 'block', width: '100%', height: `${CH}px` }}
        >
          {yLabels.map((yl, i) => (
            <g key={i}>
              <line
                x1={-72}
                y1={yl.y}
                x2={CW + 8}
                y2={yl.y}
                stroke="rgba(255,255,255,0.04)"
                strokeDasharray="4 4"
              />
              <text
                x={-5}
                y={yl.y + 3}
                textAnchor="end"
                fill="rgba(255,255,255,0.45)"
                fontSize="7"
                fontFamily="'JetBrains Mono','Space Grotesk',monospace"
              >
                {fmtPrice(yl.p)}
              </text>
            </g>
          ))}
          {svgCandles.map((c, i) => {
            const x = gX(i);
            const yO = gY(c.open);
            const yC = gY(c.close);
            const yH = gY(c.high);
            const yL = gY(c.low);
            const bH = Math.max(Math.abs(yC - yO), 2);
            const bY = Math.min(yO, yC);
            const green = c.close >= c.open;
            const col = green ? NEON_GREEN : NEON_RED;
            const vH = ((c.volume || 0) / maxVol) * 26;
            return (
              <g key={c.time || i}>
                <rect
                  x={x + 1}
                  y={CH - vH}
                  width={cW - 2}
                  height={vH}
                  fill={green ? 'rgba(57,255,20,0.09)' : 'rgba(255,85,85,0.09)'}
                  stroke={green ? 'rgba(57,255,20,0.18)' : 'rgba(255,85,85,0.18)'}
                  strokeWidth="0.8"
                  rx="1"
                />
                <line x1={x + cW / 2} y1={yH} x2={x + cW / 2} y2={yL} stroke={col} strokeWidth="1.2" />
                <rect
                  x={x}
                  y={bY}
                  width={cW}
                  height={bH}
                  fill={green ? 'rgba(57, 255, 20, 0.18)' : 'rgba(255, 85, 85, 0.18)'}
                  stroke={col}
                  strokeWidth="1.2"
                  rx="1.2"
                />
              </g>
            );
          })}
          {maLine && (
            <polyline
              fill="none"
              stroke={NEON_CYAN}
              strokeWidth="1.6"
              points={maLine}
              style={{ filter: 'drop-shadow(0 0 3px rgba(0,229,255,0.4))' }}
            />
          )}

          {calcEntryPrice &&
            !Number.isNaN(Number(calcEntryPrice)) &&
            parseFloat(calcEntryPrice) >= cMin &&
            parseFloat(calcEntryPrice) <= cMax && (
              <g>
                <line
                  x1={-30}
                  y1={gY(parseFloat(calcEntryPrice))}
                  x2={CW + 8}
                  y2={gY(parseFloat(calcEntryPrice))}
                  stroke={NEON_CYAN}
                  strokeWidth="1.5"
                  strokeDasharray="3 3"
                />
                <text
                  x={CW + 10}
                  y={gY(parseFloat(calcEntryPrice)) + 2.5}
                  fill={NEON_CYAN}
                  fontSize="6.5"
                  fontFamily="'Space Grotesk',sans-serif"
                  fontWeight="700"
                >
                  ENT
                </text>
              </g>
            )}
          {calcExitPrice &&
            !Number.isNaN(Number(calcExitPrice)) &&
            parseFloat(calcExitPrice) >= cMin &&
            parseFloat(calcExitPrice) <= cMax && (
              <g>
                <line
                  x1={-30}
                  y1={gY(parseFloat(calcExitPrice))}
                  x2={CW + 8}
                  y2={gY(parseFloat(calcExitPrice))}
                  stroke={
                    parseFloat(calcExitPrice) >= parseFloat(calcEntryPrice || 0)
                      ? NEON_GREEN
                      : NEON_RED
                  }
                  strokeWidth="1.5"
                  strokeDasharray="3 3"
                />
                <text
                  x={CW + 10}
                  y={gY(parseFloat(calcExitPrice)) + 2.5}
                  fill={
                    parseFloat(calcExitPrice) >= parseFloat(calcEntryPrice || 0)
                      ? NEON_GREEN
                      : NEON_RED
                  }
                  fontSize="6.5"
                  fontFamily="'Space Grotesk',sans-serif"
                  fontWeight="700"
                >
                  EXT
                </text>
              </g>
            )}
        </svg>
      </Box>
    );
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, width: '100%' }}>
      {/* ══ ROW 1: Chart (fluid) + Gauge (fixed 295px on lg+) ══ */}
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 1fr) 295px' },
          gap: 2,
          width: '100%',
        }}
      >
        {/* ─ TradingView Chart fills remaining width ─ */}
        <Box
          sx={{
            ...glassCard,
            p: { xs: 1.5, sm: 2 },
            display: 'flex',
            flexDirection: 'column',
            minWidth: 0,
            minHeight: chartMode === 'tradingview' ? { xs: '360px', sm: '470px' } : '300px',
          }}
        >
          <Box
            sx={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 1,
              mb: 1.5,
            }}
          >
            <Typography
              sx={{
                fontSize: '0.68rem',
                color: 'rgba(255,255,255,0.4)',
                fontFamily: "'Space Grotesk',sans-serif",
                fontWeight: 700,
                textTransform: 'uppercase',
                letterSpacing: '0.7px',
              }}
            >
              {chartMode === 'tradingview'
                ? `Real-time Price Action (${klineData.length} Bars)`
                : `Compact Real OHLCV (${svgCandles.length} Bars)`}{' '}
              · {timeframe} · {coinName}
            </Typography>
            <Box sx={{ display: 'flex', gap: 1.5 }}>
              {[
                { c: NEON_GREEN, l: 'Bullish' },
                { c: NEON_RED, l: 'Bearish' },
                { c: NEON_CYAN, l: 'EMA(9)' },
              ].map((x, i) => (
                <Box key={i} sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <Box
                    sx={{
                      width: i === 2 ? 12 : 7,
                      height: i === 2 ? 2 : 7,
                      bgcolor: x.c,
                      borderRadius: i === 2 ? 0 : '50%',
                    }}
                  />
                  <Typography
                    sx={{
                      fontSize: '0.63rem',
                      color: 'rgba(255,255,255,0.35)',
                      fontFamily: "'Space Grotesk',sans-serif",
                    }}
                  >
                    {x.l}
                  </Typography>
                </Box>
              ))}
            </Box>
          </Box>

          {chartMode === 'tradingview' && <Box ref={legendRef} sx={{ mb: 1, minHeight: '18px' }} />}

          <Box
            sx={{
              flex: 1,
              position: 'relative',
              width: '100%',
              minHeight: chartMode === 'tradingview' ? { xs: '280px', sm: '380px' } : '190px',
            }}
          >
            {chartMode === 'tradingview' && (
              <>
                {loadingCandles && klineData.length === 0 ? (
                  <Box
                    sx={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      height: { xs: '280px', sm: '380px' },
                    }}
                  >
                    <CircularProgress size={24} sx={{ color: NEON_GREEN }} />
                  </Box>
                ) : null}

                <Box
                  ref={chartContainerRef}
                  sx={{
                    width: '100%',
                    height: { xs: '280px', sm: '380px' },
                    display:
                      klineData.length > 0 && Boolean(window.LightweightCharts)
                        ? 'block'
                        : 'none',
                  }}
                />

                {!loadingCandles && (!window.LightweightCharts || klineData.length === 0)
                  ? renderCompactRealSvg()
                  : null}
              </>
            )}

            {chartMode === 'simulated' && renderCompactRealSvg()}
          </Box>
        </Box>

        {/* ─ Real Signal Gauge ─ */}
        <Box sx={{ ...glassCard, p: 2.5, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <Typography
            sx={{
              fontSize: '0.65rem',
              color: 'rgba(255,255,255,0.4)',
              fontFamily: "'Space Grotesk',sans-serif",
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.7px',
              mb: 1.5,
              alignSelf: 'flex-start',
            }}
          >
            Technical Signal Gauge
          </Typography>
          <Box sx={{ width: '100%', maxWidth: '200px', mb: 0.5 }}>
            <svg viewBox="0 0 200 120" style={{ width: '100%', overflow: 'visible' }}>
              <defs>
                <linearGradient id="gaugeGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor={NEON_RED} />
                  <stop offset="50%" stopColor={AMBER} />
                  <stop offset="100%" stopColor={NEON_GREEN} />
                </linearGradient>
              </defs>
              <path
                d="M 20 110 A 80 80 0 0 1 180 110"
                fill="none"
                stroke="rgba(255,255,255,0.05)"
                strokeWidth="14"
                strokeLinecap="round"
              />
              <path
                d="M 20 110 A 80 80 0 0 1 180 110"
                fill="none"
                stroke="url(#gaugeGrad)"
                strokeWidth="14"
                strokeLinecap="round"
              />
              <line
                x1="100"
                y1="110"
                x2="100"
                y2="38"
                stroke="#f8fafc"
                strokeWidth="2.5"
                strokeLinecap="round"
                transform={`rotate(${needleRot} 100 110)`}
                style={{ transition: 'transform 0.7s cubic-bezier(.4,0,.2,1)' }}
              />
              <circle cx="100" cy="110" r="6" fill="#f8fafc" />
              <circle cx="100" cy="110" r="11" fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="1.5" />
              <text x="18" y="128" textAnchor="middle" fill={NEON_RED} fontSize="8" fontFamily="'Space Grotesk',sans-serif" fontWeight="700">
                SELL
              </text>
              <text x="100" y="18" textAnchor="middle" fill={AMBER} fontSize="8" fontFamily="'Space Grotesk',sans-serif" fontWeight="700">
                NEUTRAL
              </text>
              <text x="182" y="128" textAnchor="middle" fill={NEON_GREEN} fontSize="8" fontFamily="'Space Grotesk',sans-serif" fontWeight="700">
                BUY
              </text>
            </svg>
          </Box>
          <Box
            sx={{
              px: 2.5,
              py: 0.5,
              borderRadius: '20px',
              bgcolor: `${sColor}18`,
              border: `1px solid ${sColor}55`,
              color: sColor,
              fontWeight: 800,
              fontSize: '0.85rem',
              fontFamily: "'Space Grotesk',sans-serif",
              letterSpacing: '1.2px',
              mb: 2,
              boxShadow: `0 0 14px ${sColor}22`,
            }}
          >
            {label}
          </Box>
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 0.75, width: '100%', mb: 2 }}>
            {[
              { l: 'BUY', v: summary ? buy : '—', c: NEON_GREEN },
              { l: 'NEUTRAL', v: summary ? neutral : '—', c: AMBER },
              { l: 'SELL', v: summary ? sell : '—', c: NEON_RED },
            ].map((x, i) => (
              <Box
                key={i}
                sx={{
                  p: 0.875,
                  bgcolor: 'rgba(255,255,255,0.02)',
                  border: '1px solid rgba(255,255,255,0.04)',
                  borderRadius: '7px',
                  textAlign: 'center',
                }}
              >
                <Typography sx={{ fontSize: '0.55rem', color: 'rgba(255,255,255,0.35)', fontWeight: 600, display: 'block', mb: 0.25 }}>
                  {x.l}
                </Typography>
                <Typography sx={{ fontWeight: 800, color: x.c, fontSize: '1rem' }}>{x.v}</Typography>
              </Box>
            ))}
          </Box>

          {/* Real MA Signals */}
          <Typography
            sx={{
              fontSize: '0.6rem',
              color: 'rgba(255,255,255,0.3)',
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.5px',
              mb: 1,
              alignSelf: 'flex-start',
            }}
          >
            MA Signals ({timeframe})
          </Typography>
          {maList.map((m, i) => (
            <Box
              key={i}
              sx={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                width: '100%',
                mb: 0.6,
                px: 0.5,
              }}
            >
              <Typography sx={{ fontSize: '0.7rem', color: 'rgba(255,255,255,0.4)', fontWeight: 600 }}>
                {m.p}
              </Typography>
              {m.v !== null ? (
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
                  <Typography
                    sx={{
                      fontWeight: 700,
                      color: '#f8fafc',
                      fontFamily: "'Space Grotesk',monospace,sans-serif",
                      fontSize: '0.72rem',
                    }}
                  >
                    {fmtPrice(m.v)}
                  </Typography>
                  <Box
                    sx={{
                      px: 0.7,
                      py: 0.15,
                      borderRadius: '4px',
                      bgcolor: m.act === 'BUY' ? 'rgba(57,255,20,0.12)' : 'rgba(255,85,85,0.12)',
                      border: `1px solid ${
                        m.act === 'BUY' ? 'rgba(57,255,20,0.3)' : 'rgba(255,85,85,0.3)'
                      }`,
                    }}
                  >
                    <Typography
                      sx={{
                        fontSize: '0.58rem',
                        color: m.act === 'BUY' ? NEON_GREEN : NEON_RED,
                        fontWeight: 800,
                      }}
                    >
                      {m.act}
                    </Typography>
                  </Box>
                </Box>
              ) : (
                <Typography sx={{ fontSize: '0.68rem', color: 'rgba(255,255,255,0.35)' }}>
                  Insufficient data
                </Typography>
              )}
            </Box>
          ))}

          <Divider sx={{ bgcolor: 'rgba(255,255,255,0.05)', width: '100%', mt: 1, mb: 1.5 }} />

          {/* Real RSI (14) Zone */}
          <Typography
            sx={{
              fontSize: '0.6rem',
              color: 'rgba(255,255,255,0.3)',
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.5px',
              mb: 0.75,
              alignSelf: 'flex-start',
            }}
          >
            RSI (14) Zone
          </Typography>
          {rsi !== null ? (
            <>
              <Box sx={{ width: '100%', mb: 0.5 }}>
                <Box
                  sx={{
                    height: '9px',
                    borderRadius: '5px',
                    background:
                      'linear-gradient(90deg, #39FF14 0%, #f59e0b 35%, #f59e0b 65%, #FF5555 100%)',
                    position: 'relative',
                  }}
                >
                  <Box
                    sx={{
                      position: 'absolute',
                      top: '-3px',
                      width: '15px',
                      height: '15px',
                      bgcolor: '#f8fafc',
                      border: `2px solid ${
                        rsi > 70 ? NEON_RED : rsi < 30 ? NEON_GREEN : AMBER
                      }`,
                      borderRadius: '50%',
                      left: `calc(${Math.min(Math.max(rsi, 0), 100)}% - 7px)`,
                      boxShadow: '0 0 6px rgba(57,255,20,0.4)',
                      transition: 'left 0.5s ease',
                    }}
                  />
                </Box>
              </Box>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', width: '100%' }}>
                <Typography sx={{ fontSize: '0.58rem', color: NEON_GREEN, fontWeight: 700 }}>
                  Oversold (30)
                </Typography>
                <Typography
                  sx={{
                    fontWeight: 800,
                    color: rsi > 70 ? NEON_RED : rsi < 30 ? NEON_GREEN : AMBER,
                    fontSize: '0.88rem',
                    fontFamily: "'Space Grotesk',monospace,sans-serif",
                  }}
                >
                  {rsi.toFixed(1)}
                </Typography>
                <Typography sx={{ fontSize: '0.58rem', color: NEON_RED, fontWeight: 700 }}>
                  OB (70)
                </Typography>
              </Box>
            </>
          ) : (
            <Typography sx={{ fontSize: '0.72rem', color: 'rgba(255,255,255,0.4)' }}>
              Insufficient data
            </Typography>
          )}
        </Box>
      </Box>

      {/* ══ ROW 2: Confluence + Volatility | Key Levels & Pivots | 100-Bar Fibonacci ══ */}
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 265px), 1fr))',
          gap: 2,
          width: '100%',
        }}
      >
        {/* ─ Confluence + Real Volatility ─ */}
        <Box sx={{ ...glassCard, p: 2.5 }}>
          <Typography
            sx={{
              fontSize: '0.65rem',
              color: 'rgba(255,255,255,0.4)',
              fontFamily: "'Space Grotesk',sans-serif",
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.7px',
              mb: 1.75,
            }}
          >
            Indicator Confluence
          </Typography>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.6 }}>
            <Typography sx={{ fontSize: '0.68rem', color: NEON_GREEN, fontWeight: 700 }}>
              BULLISH SIGNALS
            </Typography>
            <Typography sx={{ fontSize: '0.68rem', color: NEON_RED, fontWeight: 700 }}>
              BEARISH SIGNALS
            </Typography>
          </Box>
          <Box
            sx={{
              height: '12px',
              bgcolor: 'rgba(255,85,85,0.12)',
              borderRadius: '99px',
              overflow: 'hidden',
              mb: 0.6,
            }}
          >
            <Box
              sx={{
                width: `${buyP}%`,
                height: '100%',
                background: 'linear-gradient(90deg,#10b981,#39FF14)',
                boxShadow: `0 0 10px ${NEON_GREEN}55`,
                borderRadius: '99px',
                transition: 'width 0.5s ease',
              }}
            />
          </Box>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 1.5 }}>
            <Typography
              sx={{
                fontWeight: 700,
                color: NEON_GREEN,
                fontFamily: "'Space Grotesk',monospace,sans-serif",
                fontSize: '0.82rem',
              }}
            >
              {buyP.toFixed(0)}%
            </Typography>
            <Typography
              sx={{
                fontWeight: 700,
                color: NEON_RED,
                fontFamily: "'Space Grotesk',monospace,sans-serif",
                fontSize: '0.82rem',
              }}
            >
              {sellP.toFixed(0)}%
            </Typography>
          </Box>
          <Box
            sx={{
              p: 1.25,
              borderRadius: '8px',
              bgcolor:
                confluence.state === 'Bullish'
                  ? 'rgba(57,255,20,0.07)'
                  : confluence.state === 'Bearish'
                  ? 'rgba(255,85,85,0.07)'
                  : 'rgba(245,158,11,0.07)',
              border: `1px solid ${
                confluence.state === 'Bullish'
                  ? 'rgba(57,255,20,0.18)'
                  : confluence.state === 'Bearish'
                  ? 'rgba(255,85,85,0.18)'
                  : 'rgba(245,158,11,0.18)'
              }`,
              textAlign: 'center',
              mb: 2,
            }}
          >
            <Typography sx={{ fontFamily: "'Space Grotesk',sans-serif", fontSize: '0.82rem' }}>
              Confluence ({confluence.bullCount}/{confluence.totalChecks || 5}):{' '}
              <span
                style={{
                  color:
                    confluence.state === 'Bullish'
                      ? NEON_GREEN
                      : confluence.state === 'Bearish'
                      ? NEON_RED
                      : AMBER,
                  fontWeight: 800,
                }}
              >
                {confluence.state.toUpperCase()}
              </span>
            </Typography>
          </Box>
          <Divider sx={{ bgcolor: 'rgba(255,255,255,0.05)', mb: 1.75 }} />
          <Typography
            sx={{
              fontSize: '0.62rem',
              color: 'rgba(255,255,255,0.3)',
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.5px',
              mb: 1,
            }}
          >
            Volatility &amp; Volume
          </Typography>
          {[
            {
              l: `ATR (14) (${timeframe})`,
              v:
                analysis?.atr14 !== null && analysis?.atr14 !== undefined
                  ? `${fmtPrice(analysis.atr14)} (${analysis.atrPct.toFixed(2)}%)`
                  : 'Insufficient data',
              c: AMBER,
            },
            {
              l: 'Historical Vol (20)',
              v:
                analysis?.historicalVolatility !== null &&
                analysis?.historicalVolatility !== undefined
                  ? `${analysis.historicalVolatility.toFixed(2)}%`
                  : 'Insufficient data',
              c:
                analysis?.historicalVolatility !== null && analysis?.historicalVolatility > 4
                  ? NEON_RED
                  : NEON_GREEN,
            },
            {
              l: '24h Quote Volume',
              v: coin?.quoteVolume ? `$${(coin.quoteVolume / 1e6).toFixed(2)}M` : 'Unavailable',
              c: '#f8fafc',
            },
            {
              l: '24h Trades',
              v:
                coin?.count !== null && coin?.count !== undefined
                  ? Math.floor(coin.count).toLocaleString()
                  : 'Unavailable',
              c: '#f8fafc',
            },
          ].map((x, i) => (
            <Box key={i} sx={{ ...statRow, mb: 0.5 }}>
              <Typography sx={{ fontSize: '0.7rem', color: 'rgba(255,255,255,0.4)', fontWeight: 600 }}>
                {x.l}
              </Typography>
              <Typography
                sx={{
                  fontWeight: 700,
                  color: x.c,
                  fontFamily: "'Space Grotesk',monospace,sans-serif",
                  fontSize: '0.75rem',
                }}
              >
                {x.v}
              </Typography>
            </Box>
          ))}
        </Box>

        {/* ─ Key Price Levels + Real Classic Pivot Points ─ */}
        <Box sx={{ ...glassCard, p: 2.5 }}>
          <Typography
            sx={{
              fontSize: '0.65rem',
              color: 'rgba(255,255,255,0.4)',
              fontFamily: "'Space Grotesk',sans-serif",
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.7px',
              mb: 1.75,
            }}
          >
            Key Price Levels (Closed Bar)
          </Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1, mb: 2 }}>
            {[
              { l: 'Resistance (R1)', v: pivots?.r1 ?? null, c: NEON_RED },
              { l: 'Pivot Point (PP)', v: pivots?.pivot ?? null, c: NEON_CYAN },
              { l: 'Support (S1)', v: pivots?.s1 ?? null, c: NEON_GREEN },
              { l: '2×ATR Stop Ref', v: atrStopRef, c: '#ef5350' },
            ].map((x, i) => (
              <Box
                key={i}
                sx={{
                  p: 1.25,
                  bgcolor: 'rgba(255,255,255,0.02)',
                  border: `1px solid ${x.c}22`,
                  borderRadius: '8px',
                  textAlign: 'center',
                  transition: 'all 0.2s',
                  '&:hover': {
                    borderColor: `${x.c}55`,
                    bgcolor: `${x.c}07`,
                    transform: 'translateY(-2px)',
                  },
                }}
              >
                <Typography
                  sx={{
                    fontSize: '0.58rem',
                    color: 'rgba(255,255,255,0.35)',
                    fontWeight: 600,
                    display: 'block',
                    mb: 0.3,
                    textTransform: 'uppercase',
                    letterSpacing: '0.4px',
                  }}
                >
                  {x.l}
                </Typography>
                <Typography
                  sx={{
                    fontWeight: 700,
                    color: x.c,
                    fontFamily: "'Space Grotesk',monospace,sans-serif",
                    fontSize: '0.8rem',
                  }}
                >
                  {x.v !== null ? fmtPrice(x.v) : 'Insufficient data'}
                </Typography>
              </Box>
            ))}
          </Box>
          <Divider sx={{ bgcolor: 'rgba(255,255,255,0.05)', mb: 1.75 }} />
          <Typography
            sx={{
              fontSize: '0.62rem',
              color: 'rgba(255,255,255,0.3)',
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.5px',
              mb: 1,
            }}
          >
            Pivot Points (Classic)
          </Typography>
          {[
            { l: 'R2 — Resistance 2', v: pivots?.r2 ?? null, c: '#ff4444' },
            { l: 'R1 — Resistance 1', v: pivots?.r1 ?? null, c: NEON_RED },
            { l: 'PP — Pivot', v: pivots?.pivot ?? null, c: NEON_CYAN },
            { l: 'S1 — Support 1', v: pivots?.s1 ?? null, c: NEON_GREEN },
            { l: 'S2 — Support 2', v: pivots?.s2 ?? null, c: '#00c853' },
          ].map((x, i) => (
            <Box key={i} sx={{ ...statRow, mb: 0.5, borderLeft: `3px solid ${x.c}` }}>
              <Typography sx={{ fontSize: '0.7rem', color: 'rgba(255,255,255,0.4)', fontWeight: 600 }}>
                {x.l}
              </Typography>
              <Typography
                sx={{
                  fontWeight: 700,
                  color: x.c,
                  fontFamily: "'Space Grotesk',monospace,sans-serif",
                  fontSize: '0.76rem',
                }}
              >
                {x.v !== null ? fmtPrice(x.v) : 'Insufficient data'}
              </Typography>
            </Box>
          ))}
        </Box>

        {/* ─ Real 100-Candle Fibonacci Retracement ─ */}
        <Box sx={{ ...glassCard, p: 2.5 }}>
          <Typography
            sx={{
              fontSize: '0.65rem',
              color: 'rgba(255,255,255,0.4)',
              fontFamily: "'Space Grotesk',sans-serif",
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.7px',
              mb: 1.75,
            }}
          >
            Fibonacci Retracement (100-Candle Swing)
          </Typography>
          {fibLevels.length > 0 ? (
            fibLevels.map((f, i) => (
              <Box
                key={i}
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  px: 1.25,
                  py: 0.9,
                  borderRadius: '7px',
                  borderLeft: `3px solid ${f.color}`,
                  bgcolor: 'rgba(255,255,255,0.015)',
                  mb: 0.65,
                  transition: 'all 0.2s ease',
                  '&:hover': { bgcolor: 'rgba(255,255,255,0.03)', transform: 'translateX(3px)' },
                }}
              >
                <Box>
                  <Typography
                    sx={{
                      fontWeight: 700,
                      color: '#f8fafc',
                      fontSize: '0.76rem',
                      fontFamily: "'Space Grotesk',sans-serif",
                    }}
                  >
                    {f.level}
                  </Typography>
                  <Typography sx={{ color: 'rgba(255,255,255,0.28)', fontSize: '0.62rem', fontStyle: 'italic' }}>
                    {f.desc}
                  </Typography>
                </Box>
                <Typography
                  sx={{
                    fontWeight: 700,
                    color: f.color,
                    fontFamily: "'Space Grotesk',monospace,sans-serif",
                    fontSize: '0.8rem',
                  }}
                >
                  {fmtPrice(f.price)}
                </Typography>
              </Box>
            ))
          ) : (
            <Typography sx={{ fontSize: '0.75rem', color: 'rgba(255,255,255,0.4)', mb: 2 }}>
              Insufficient data
            </Typography>
          )}
          <Divider sx={{ bgcolor: 'rgba(255,255,255,0.05)', my: 1.5 }} />

          {/* Real Range, ATR% & Candle Attribution */}
          <Typography
            sx={{
              fontSize: '0.62rem',
              color: 'rgba(255,255,255,0.3)',
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.5px',
              mb: 1,
            }}
          >
            Range &amp; Feed Attribution
          </Typography>
          {[
            {
              l: '24h High / Low Range',
              v:
                coin && coin.highPrice >= coin.lowPrice
                  ? fmtPrice(coin.highPrice - coin.lowPrice)
                  : 'Unavailable',
              c: NEON_CYAN,
            },
            {
              l: `ATR% (${timeframe})`,
              v:
                analysis?.atrPct !== null && analysis?.atrPct !== undefined
                  ? `${analysis.atrPct.toFixed(3)}%`
                  : 'Insufficient data',
              c: AMBER,
            },
            {
              l: 'Candles / Source',
              v: `${klineData.length} bars • ${activeProvider || coin?.source || 'LIVE'}`,
              c: NEON_GREEN,
            },
          ].map((x, i) => (
            <Box key={i} sx={{ ...statRow, mb: 0.5 }}>
              <Typography sx={{ fontSize: '0.7rem', color: 'rgba(255,255,255,0.4)', fontWeight: 600 }}>
                {x.l}
              </Typography>
              <Typography
                sx={{
                  fontWeight: 700,
                  color: x.c,
                  fontFamily: "'Space Grotesk',monospace,sans-serif",
                  fontSize: '0.75rem',
                }}
              >
                {x.v}
              </Typography>
            </Box>
          ))}
        </Box>
      </Box>
    </Box>
  );
};

export default TechnicalTab;
