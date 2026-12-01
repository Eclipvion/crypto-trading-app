import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Box,
  Typography,
  Divider,
  CircularProgress,
  Tooltip,
  IconButton,
} from '@mui/material';
import FullscreenIcon from '@mui/icons-material/Fullscreen';
import FullscreenExitIcon from '@mui/icons-material/FullscreenExit';
import CameraAltIcon from '@mui/icons-material/CameraAlt';
import CalculateIcon from '@mui/icons-material/Calculate';
import LayersClearIcon from '@mui/icons-material/LayersClear';
import GridViewIcon from '@mui/icons-material/GridView';
import ViewColumnIcon from '@mui/icons-material/ViewColumn';
import CropSquareIcon from '@mui/icons-material/CropSquare';

import MultiChartGrid from './MultiChartGrid';
import { usePaperTrading } from '../../context/PaperTradingContext';
import { calcHeikinAshi } from '../../utils/taEngine';
import {
  NEON_GREEN,
  NEON_RED,
  NEON_CYAN,
  AMBER,
  glassCard,
  statRow,
  fmtPrice,
  formatRawPrice,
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

const OVERLAY_PILLS = [
  { id: 'ema9', label: 'EMA 9', color: '#00e5ff' },
  { id: 'ema21', label: 'EMA 21', color: '#a855f7' },
  { id: 'ema50', label: 'EMA 50', color: '#f59e0b' },
  { id: 'ema200', label: 'EMA 200', color: '#ec4899' },
  { id: 'bollinger', label: 'BB (20,2)', color: '#38bdf8' },
  { id: 'vwap', label: 'VWAP', color: '#fde047' },
  { id: 'supertrend', label: 'SuperTrend (10,3)', color: NEON_GREEN },
  { id: 'fibonacci', label: 'Fibonacci', color: '#2dd4bf' },
  { id: 'pivots', label: 'Pivots', color: '#fb923c' },
];

const SERIES_MODES = [
  { id: 'candles', label: 'Candlesticks' },
  { id: 'heikin', label: 'Heikin-Ashi' },
  { id: 'line', label: 'Line' },
  { id: 'area', label: 'Area' },
];

/**
 * Pads sparse indicator points with Lightweight Charts WhitespaceData `{ time }`
 * so logical bar indices match the 500-bar main candlestick chart 1-to-1.
 */
function buildAlignedSeriesData(candles, sparseArr, includeColor = false) {
  if (!Array.isArray(candles) || candles.length === 0) return [];
  const byTime = new Map();
  if (Array.isArray(sparseArr)) {
    for (let i = 0; i < sparseArr.length; i++) {
      const pt = sparseArr[i];
      if (pt && pt.time !== undefined && Number.isFinite(pt.value)) {
        byTime.set(pt.time, pt);
      }
    }
  }
  return candles.map((c) => {
    const found = byTime.get(c.time);
    if (!found) return { time: c.time };
    if (includeColor && found.color) {
      return { time: c.time, value: found.value, color: found.color };
    }
    return { time: c.time, value: found.value };
  });
}

function formatPickedPrice(rawPrice) {
  const num = Number(rawPrice);
  if (!Number.isFinite(num) || num <= 0) return '';
  const prec = getPricePrecision(num);
  const fixed = num.toFixed(prec);
  if (num >= 1) return fixed;
  return fixed.replace(/0+$/, '').replace(/\.$/, '');
}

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
  setCalcEntryPrice,
  calcExitPrice,
  setCalcExitPrice,
  calcStopLossPrice,
  setCalcStopLossPrice,
  calcPositionType = 'long',
  setCalcPositionType,
  calcLiquidationPrice = null,
  calcLeverage = 10,
  onPromoteMultiCell,
  onOpenCalculator,
}) => {
  // Chart workspace controls
  const [seriesType, setSeriesType] = useState('candles'); // 'candles' | 'heikin' | 'line' | 'area'
  const [layoutMode, setLayoutMode] = useState('1x1'); // '1x1' | '2x1' | '2x2'
  const [overlays, setOverlays] = useState({
    ema9: true,
    ema21: true,
    ema50: false,
    ema200: false,
    bollinger: false,
    vwap: false,
    supertrend: false,
    fibonacci: false,
    pivots: false,
  });
  const [showRsiPane, setShowRsiPane] = useState(true);
  const [showMacdPane, setShowMacdPane] = useState(false);
  const [pickMode, setPickMode] = useState(null); // null | 'entry' | 'tp' | 'sl'
  const [posPickTarget, setPosPickTarget] = useState(null); // null | { posId, field: 'tp'|'sl', tpPrice, slPrice }
  const [isFullscreen, setIsFullscreen] = useState(false);

  const { openPositions, updatePositionTpSl } = usePaperTrading();
  const activeChartSymbol = useMemo(
    () => String(coin?.symbol || `${coinName || 'BTC'}USDT`).toUpperCase(),
    [coin?.symbol, coinName]
  );
  const symbolPositions = useMemo(
    () => (openPositions || []).filter((p) => p.symbol === activeChartSymbol),
    [openPositions, activeChartSymbol]
  );

  // DOM & Lightweight Charts instance refs
  const workspaceCardRef = useRef(null);
  const chartContainerRef = useRef(null);
  const rsiContainerRef = useRef(null);
  const macdContainerRef = useRef(null);

  const chartRef = useRef(null);
  const rsiChartRef = useRef(null);
  const macdChartRef = useRef(null);

  const legendRef = useRef(null);
  const rsiLegendRef = useRef(null);
  const macdLegendRef = useRef(null);

  const klineDataRef = useRef(klineData);
  const analysisRef = useRef(analysis);
  const overlaysRef = useRef(overlays);
  const coinNameRef = useRef(coinName);
  const pickModeRef = useRef(pickMode);
  const posPickTargetRef = useRef(posPickTarget);
  const updatePositionTpSlRef = useRef(updatePositionTpSl);
  const isFirstLoadRef = useRef(true);

  const tradeLinesRef = useRef([]);
  const positionLinesRef = useRef([]);
  const fibPriceLinesRef = useRef([]);
  const pivotPriceLinesRef = useRef([]);

  // Re-entrancy guards for multi-pane range & crosshair synchronization
  const isSyncingRangeRef = useRef(false);
  const isSyncingCrosshairRef = useRef(false);

  // Setters ref so click handler never goes stale
  const pickCallbacksRef = useRef({
    setCalcEntryPrice,
    setCalcExitPrice,
    setCalcStopLossPrice,
  });

  useEffect(() => {
    pickCallbacksRef.current = {
      setCalcEntryPrice,
      setCalcExitPrice,
      setCalcStopLossPrice,
    };
  }, [setCalcEntryPrice, setCalcExitPrice, setCalcStopLossPrice]);

  useEffect(() => {
    posPickTargetRef.current = posPickTarget;
  }, [posPickTarget]);

  useEffect(() => {
    updatePositionTpSlRef.current = updatePositionTpSl;
  }, [updatePositionTpSl]);

  useEffect(() => {
    klineDataRef.current = klineData;
  }, [klineData]);

  useEffect(() => {
    analysisRef.current = analysis;
  }, [analysis]);

  useEffect(() => {
    overlaysRef.current = overlays;
  }, [overlays]);

  useEffect(() => {
    coinNameRef.current = coinName;
  }, [coinName]);

  useEffect(() => {
    pickModeRef.current = pickMode;
  }, [pickMode]);

  useEffect(() => {
    isFirstLoadRef.current = true;
  }, [coin?.symbol, timeframe, seriesType]);

  // Fullscreen & Escape key handling (supports both pickMode cancel & Fullscreen exit)
  useEffect(() => {
    const onFsChange = () => {
      if (!document.fullscreenElement) {
        setIsFullscreen((prev) => (prev ? false : prev));
      }
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (posPickTargetRef.current) {
          setPosPickTarget(null);
          return;
        }
        if (pickModeRef.current) {
          setPickMode(null);
          return;
        }
        if (isFullscreen && !document.fullscreenElement) {
          setIsFullscreen(false);
        }
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isFullscreen]);

  const toggleFullscreen = useCallback(async () => {
    const el = workspaceCardRef.current;
    if (!isFullscreen) {
      setIsFullscreen(true);
      if (el && typeof el.requestFullscreen === 'function') {
        try {
          await el.requestFullscreen();
        } catch (e) {
          // Fixed-inset CSS fallback remains active
        }
      }
    } else {
      setIsFullscreen(false);
      if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
        try {
          await document.exitFullscreen();
        } catch (e) {
          // ignore
        }
      }
    }
  }, [isFullscreen]);

  const toggleOverlay = (key) => {
    setOverlays((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleClearLines = () => {
    setPickMode(null);
    if (setCalcEntryPrice) setCalcEntryPrice('');
    if (setCalcExitPrice) setCalcExitPrice('');
    if (setCalcStopLossPrice) setCalcStopLossPrice('');
  };

  // Precomputed Heikin-Ashi & Volume series
  const heikinAshiData = useMemo(() => {
    if (analysis?.series?.heikinAshi && analysis.series.heikinAshi.length > 0) {
      return analysis.series.heikinAshi;
    }
    return calcHeikinAshi(klineData);
  }, [analysis, klineData]);

  const volumeData = useMemo(() => {
    return klineData.map((item) => ({
      time: item.time,
      value: item.volume,
      color: item.close >= item.open ? 'rgba(57, 255, 20, 0.18)' : 'rgba(255, 85, 85, 0.18)',
    }));
  }, [klineData]);

  const getMainChartHeight = useCallback(() => {
    if (isFullscreen) {
      const subH = (showRsiPane ? 118 : 0) + (showMacdPane ? 128 : 0);
      return Math.max(320, window.innerHeight - subH - 220);
    }
    return window.innerWidth < 600 ? 280 : 380;
  }, [isFullscreen, showRsiPane, showMacdPane]);

  // Helper to update main legend HTML at a specific timestamp (or latest bar)
  const renderMainLegendForTime = useCallback((targetTime) => {
    const legend = legendRef.current;
    if (!legend) return;
    const list = klineDataRef.current;
    if (!list || list.length === 0) {
      legend.innerHTML = '';
      return;
    }

    let bar = null;
    if (targetTime !== null && targetTime !== undefined) {
      bar = list.find((c) => c.time === targetTime) || null;
    }
    if (!bar) {
      bar = list[list.length - 1];
    }

    const { open, high, low, close, volume, time } = bar;
    const color = close >= open ? NEON_GREEN : NEON_RED;
    const changePct = open > 0 ? ((close - open) / open) * 100 : 0;

    const ov = overlaysRef.current;
    const ser = analysisRef.current?.series;
    const lookupVal = (arr) => {
      if (!Array.isArray(arr) || arr.length === 0) return null;
      const hit = arr.find((p) => p.time === time);
      return hit ? hit.value : null;
    };

    const extraChips = [];
    if (ov.ema9 && ser?.ema9) {
      const v = lookupVal(ser.ema9);
      if (v !== null) extraChips.push(`<span style="color:#00e5ff;">EMA9: <b>${fmtPrice(v)}</b></span>`);
    }
    if (ov.ema21 && ser?.ema21) {
      const v = lookupVal(ser.ema21);
      if (v !== null) extraChips.push(`<span style="color:#a855f7;">EMA21: <b>${fmtPrice(v)}</b></span>`);
    }
    if (ov.ema50 && ser?.ema50) {
      const v = lookupVal(ser.ema50);
      if (v !== null) extraChips.push(`<span style="color:#f59e0b;">EMA50: <b>${fmtPrice(v)}</b></span>`);
    }
    if (ov.ema200 && ser?.ema200) {
      const v = lookupVal(ser.ema200);
      if (v !== null) extraChips.push(`<span style="color:#ec4899;">EMA200: <b>${fmtPrice(v)}</b></span>`);
    }
    if (ov.vwap && ser?.vwap) {
      const v = lookupVal(ser.vwap);
      if (v !== null) extraChips.push(`<span style="color:#fde047;">VWAP: <b>${fmtPrice(v)}</b></span>`);
    }
    if (ov.bollinger && ser?.bbUpper && ser?.bbLower) {
      const u = lookupVal(ser.bbUpper);
      const l = lookupVal(ser.bbLower);
      if (u !== null && l !== null) {
        extraChips.push(`<span style="color:#38bdf8;">BB: <b>${fmtPrice(l)}–${fmtPrice(u)}</b></span>`);
      }
    }
    if (ov.supertrend && ser?.supertrend) {
      const stHit = ser.supertrend.find((p) => p.time === time);
      if (stHit) {
        const stCol = stHit.direction === 1 ? NEON_GREEN : NEON_RED;
        extraChips.push(
          `<span style="color:${stCol};">ST: <b>${fmtPrice(stHit.value)} (${
            stHit.direction === 1 ? 'BULL' : 'BEAR'
          })</b></span>`
        );
      }
    }

    legend.innerHTML = `
      <div style="display:flex;flex-wrap:wrap;gap:9px;font-family:'Space Grotesk',sans-serif;font-size:11px;align-items:center;color:rgba(255,255,255,0.52);">
        <span style="font-weight:700;color:#fff;margin-right:2px;">${coinNameRef.current}/USDT</span>
        <span>O: <b style="color:${color};">${fmtPrice(open)}</b></span>
        <span>H: <b style="color:${color};">${fmtPrice(high)}</b></span>
        <span>L: <b style="color:${color};">${fmtPrice(low)}</b></span>
        <span>C: <b style="color:${color};">${fmtPrice(close)}</b></span>
        <span style="color:${color};font-weight:700;">${changePct >= 0 ? '+' : ''}${changePct.toFixed(2)}%</span>
        ${
          volume !== null && volume !== undefined
            ? `<span>Vol: <b style="color:#fff;">${
                volume > 1000 ? (volume / 1000).toFixed(2) + 'K' : Number(volume).toFixed(2)
              }</b></span>`
            : ''
        }
        ${extraChips.join('')}
      </div>
    `;
  }, []);

  const renderSubLegendsForTime = useCallback((targetTime) => {
    const ser = analysisRef.current?.series;
    if (rsiLegendRef.current) {
      const rsiArr = ser?.rsi14 || [];
      const pt =
        (targetTime ? rsiArr.find((x) => x.time === targetTime) : null) ||
        rsiArr[rsiArr.length - 1] ||
        null;
      const val = pt ? pt.value : null;
      const col = val === null ? '#94a3b8' : val > 70 ? NEON_RED : val < 30 ? NEON_GREEN : '#c084fc';
      rsiLegendRef.current.innerHTML = `<span style="color:rgba(255,255,255,0.5);font-weight:700;">RSI (14):</span> <b style="color:${col};">${
        val !== null ? val.toFixed(2) : '—'
      }</b>`;
    }

    if (macdLegendRef.current) {
      const mArr = ser?.macdLine || [];
      const sArr = ser?.macdSignal || [];
      const hArr = ser?.macdHist || [];
      const mPt =
        (targetTime ? mArr.find((x) => x.time === targetTime) : null) ||
        mArr[mArr.length - 1] ||
        null;
      const sPt =
        (targetTime ? sArr.find((x) => x.time === targetTime) : null) ||
        sArr[sArr.length - 1] ||
        null;
      const hPt =
        (targetTime ? hArr.find((x) => x.time === targetTime) : null) ||
        hArr[hArr.length - 1] ||
        null;
      const hCol = hPt && hPt.value >= 0 ? NEON_GREEN : NEON_RED;
      macdLegendRef.current.innerHTML = `
        <span style="color:rgba(255,255,255,0.5);font-weight:700;">MACD (12,26,9)</span>
        <span style="color:#00e5ff;margin-left:8px;">MACD: <b>${mPt ? formatRawPrice(mPt.value) : '—'}</b></span>
        <span style="color:#f59e0b;margin-left:8px;">Sig: <b>${sPt ? formatRawPrice(sPt.value) : '—'}</b></span>
        <span style="color:${hCol};margin-left:8px;">Hist: <b>${hPt ? formatRawPrice(hPt.value) : '—'}</b></span>
      `;
    }
  }, []);

  // Synchronize visible logical range from `sourceChart` to other active charts
  const syncLogicalRangeFrom = useCallback((sourceChart, range) => {
    if (!range || isSyncingRangeRef.current) return;
    isSyncingRangeRef.current = true;
    try {
      const targets = [
        chartRef.current?.chart,
        rsiChartRef.current?.chart,
        macdChartRef.current?.chart,
      ].filter((c) => c && c !== sourceChart);
      targets.forEach((t) => {
        try {
          t.timeScale().setVisibleLogicalRange(range);
        } catch (e) {
          // ignore transient sync before data ready
        }
      });
    } finally {
      isSyncingRangeRef.current = false;
    }
  }, []);

  // Synchronize crosshair position across main, RSI, and MACD charts
  const syncCrosshairFrom = useCallback(
    (sourceKey, param) => {
      if (isSyncingCrosshairRef.current) return;
      isSyncingCrosshairRef.current = true;
      try {
        const time = param?.time ?? null;
        renderMainLegendForTime(time);
        renderSubLegendsForTime(time);

        const peers = [
          {
            key: 'main',
            chart: chartRef.current?.chart,
            series: chartRef.current?.mainSeries,
            getVal: (t) => {
              const bar = klineDataRef.current.find((c) => c.time === t);
              return bar ? bar.close : null;
            },
          },
          {
            key: 'rsi',
            chart: rsiChartRef.current?.chart,
            series: rsiChartRef.current?.rsiSeries,
            getVal: (t) => {
              const pt = analysisRef.current?.series?.rsi14?.find((x) => x.time === t);
              return pt ? pt.value : null;
            },
          },
          {
            key: 'macd',
            chart: macdChartRef.current?.chart,
            series: macdChartRef.current?.macdLineSeries,
            getVal: (t) => {
              const pt = analysisRef.current?.series?.macdLine?.find((x) => x.time === t);
              return pt ? pt.value : null;
            },
          },
        ];

        peers.forEach((peer) => {
          if (!peer.chart || !peer.series || peer.key === sourceKey) return;
          try {
            if (!time) {
              peer.chart.clearCrosshairPosition();
            } else {
              const v = peer.getVal(time);
              if (v !== null && Number.isFinite(v)) {
                peer.chart.setCrosshairPosition(v, time, peer.series);
              } else {
                peer.chart.clearCrosshairPosition();
              }
            }
          } catch (e) {
            // ignore unsupported or out-of-range crosshair position
          }
        });
      } finally {
        isSyncingCrosshairRef.current = false;
      }
    },
    [renderMainLegendForTime, renderSubLegendsForTime]
  );

  // ── 1. Mount Main Lightweight Chart (re-created when chartMode, layoutMode, or seriesType changes) ──
  useEffect(() => {
    if (chartMode !== 'tradingview' || layoutMode !== '1x1') return undefined;
    const container = chartContainerRef.current;
    if (!container || !window.LightweightCharts) return undefined;

    const { createChart, CrosshairMode } = window.LightweightCharts;
    const chart = createChart(container, {
      width: container.clientWidth || 500,
      height: getMainChartHeight(),
      layout: {
        background: { type: 'solid', color: 'transparent' },
        textColor: 'rgba(248, 250, 252, 0.78)',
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
        minimumWidth: 78,
      },
      timeScale: {
        borderColor: 'rgba(57, 255, 20, 0.15)',
        textColor: 'rgba(248, 250, 252, 0.7)',
        timeVisible: true,
        secondsVisible: false,
        axisLineVisible: true,
      },
    });

    let mainSeries;
    if (seriesType === 'line') {
      mainSeries = chart.addLineSeries({
        color: NEON_CYAN,
        lineWidth: 2.2,
        crosshairMarkerVisible: true,
      });
    } else if (seriesType === 'area') {
      mainSeries = chart.addAreaSeries({
        lineColor: NEON_CYAN,
        topColor: 'rgba(0, 229, 255, 0.28)',
        bottomColor: 'rgba(0, 229, 255, 0.01)',
        lineWidth: 2.2,
      });
    } else {
      // 'candles' or 'heikin'
      mainSeries = chart.addCandlestickSeries({
        upColor: NEON_GREEN,
        downColor: NEON_RED,
        borderUpColor: NEON_GREEN,
        borderDownColor: NEON_RED,
        wickUpColor: NEON_GREEN,
        wickDownColor: NEON_RED,
      });
    }

    // On-chart indicator line series
    const ema9Series = chart.addLineSeries({
      color: '#00e5ff',
      lineWidth: 1.8,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const ema21Series = chart.addLineSeries({
      color: '#a855f7',
      lineWidth: 1.8,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const ema50Series = chart.addLineSeries({
      color: '#f59e0b',
      lineWidth: 1.8,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const ema200Series = chart.addLineSeries({
      color: '#ec4899',
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const bbUpperSeries = chart.addLineSeries({
      color: 'rgba(56, 189, 248, 0.75)',
      lineWidth: 1.2,
      lineStyle: 2,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const bbMiddleSeries = chart.addLineSeries({
      color: 'rgba(251, 191, 36, 0.7)',
      lineWidth: 1.2,
      lineStyle: 1,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const bbLowerSeries = chart.addLineSeries({
      color: 'rgba(56, 189, 248, 0.75)',
      lineWidth: 1.2,
      lineStyle: 2,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const vwapSeries = chart.addLineSeries({
      color: '#fde047',
      lineWidth: 1.8,
      lineStyle: 0,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const supertrendSeries = chart.addLineSeries({
      color: NEON_GREEN,
      lineWidth: 2.2,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    const volumeSeries = chart.addHistogramSeries({
      color: 'rgba(57, 255, 20, 0.15)',
      priceFormat: { type: 'volume' },
      priceScaleId: '',
    });
    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.76, bottom: 0 },
    });

    chartRef.current = {
      chart,
      mainSeries,
      seriesType,
      ema9Series,
      ema21Series,
      ema50Series,
      ema200Series,
      bbUpperSeries,
      bbMiddleSeries,
      bbLowerSeries,
      vwapSeries,
      supertrendSeries,
      volumeSeries,
    };
    tradeLinesRef.current = [];
    positionLinesRef.current = [];
    fibPriceLinesRef.current = [];
    pivotPriceLinesRef.current = [];

    chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      syncLogicalRangeFrom(chart, range);
    });

    chart.subscribeCrosshairMove((param) => {
      syncCrosshairFrom('main', param);
    });

    // Interactive "Set on Chart" Click-to-Pick handler (Calculator lines + Live Paper Position TP/SL)
    chart.subscribeClick((param) => {
      if (!param?.point || !chartRef.current?.mainSeries) return;
      const posTarget = posPickTargetRef.current;
      const mode = pickModeRef.current;
      if (!mode && !posTarget) return;

      const rawPrice = chartRef.current.mainSeries.coordinateToPrice(param.point.y);
      if (rawPrice === null || rawPrice === undefined || !Number.isFinite(rawPrice) || rawPrice <= 0) {
        return;
      }
      const formatted = formatPickedPrice(rawPrice);
      if (!formatted) return;

      if (posTarget && updatePositionTpSlRef.current) {
        const pickedVal = Number(formatted);
        const nextTp = posTarget.field === 'tp' ? pickedVal : posTarget.tpPrice;
        const nextSl = posTarget.field === 'sl' ? pickedVal : posTarget.slPrice;
        updatePositionTpSlRef.current(posTarget.posId, {
          tpPrice: nextTp,
          slPrice: nextSl,
        }).catch(() => {});
        setPosPickTarget(null);
        return;
      }

      const {
        setCalcEntryPrice: setEntry,
        setCalcExitPrice: setExit,
        setCalcStopLossPrice: setSl,
      } = pickCallbacksRef.current;

      if (mode === 'entry' && setEntry) setEntry(formatted);
      else if (mode === 'tp' && setExit) setExit(formatted);
      else if (mode === 'sl' && setSl) setSl(formatted);

      setPickMode(null);
    });

    const handleResize = () => {
      if (chartContainerRef.current && chartRef.current) {
        chartRef.current.chart.applyOptions({
          width: chartContainerRef.current.clientWidth,
          height: getMainChartHeight(),
        });
      }
    };

    window.addEventListener('resize', handleResize);
    let ro = null;
    if (window.ResizeObserver) {
      ro = new ResizeObserver(handleResize);
      ro.observe(container);
    }

    return () => {
      window.removeEventListener('resize', handleResize);
      if (ro) ro.disconnect();
      chart.remove();
      chartRef.current = null;
      tradeLinesRef.current = [];
      fibPriceLinesRef.current = [];
      pivotPriceLinesRef.current = [];
    };
  }, [
    chartMode,
    layoutMode,
    seriesType,
    getMainChartHeight,
    syncLogicalRangeFrom,
    syncCrosshairFrom,
  ]);

  // Update main chart height smoothly when fullscreen or sub-panes toggle
  useEffect(() => {
    if (chartRef.current && chartContainerRef.current) {
      chartRef.current.chart.applyOptions({
        width: chartContainerRef.current.clientWidth,
        height: getMainChartHeight(),
      });
    }
  }, [getMainChartHeight]);

  // ── 2. Mount Time-Synced RSI (14) Sub-Pane ──
  useEffect(() => {
    if (chartMode !== 'tradingview' || layoutMode !== '1x1' || !showRsiPane) {
      return undefined;
    }
    const container = rsiContainerRef.current;
    if (!container || !window.LightweightCharts) return undefined;

    const { createChart, CrosshairMode } = window.LightweightCharts;
    const rsiChart = createChart(container, {
      width: container.clientWidth || 500,
      height: 110,
      layout: {
        background: { type: 'solid', color: 'transparent' },
        textColor: 'rgba(248, 250, 252, 0.7)',
        fontFamily: "'Space Grotesk', sans-serif",
        fontSize: 10,
      },
      grid: {
        vertLines: { color: 'rgba(57, 255, 20, 0.03)' },
        horzLines: { color: 'rgba(255, 255, 255, 0.04)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: 'rgba(0, 229, 255, 0.35)',
          width: 1,
          style: 3,
          labelBackgroundColor: 'rgba(10, 14, 23, 0.95)',
        },
        horzLine: {
          color: 'rgba(192, 132, 252, 0.35)',
          width: 1,
          style: 3,
          labelBackgroundColor: 'rgba(10, 14, 23, 0.95)',
        },
      },
      rightPriceScale: {
        borderColor: 'rgba(57, 255, 20, 0.15)',
        minimumWidth: 78,
        scaleMargins: { top: 0.1, bottom: 0.1 },
      },
      timeScale: {
        borderColor: 'rgba(57, 255, 20, 0.15)',
        timeVisible: true,
        secondsVisible: false,
        visible: !showMacdPane,
      },
    });

    const rsiSeries = rsiChart.addLineSeries({
      color: '#c084fc',
      lineWidth: 1.8,
      priceLineVisible: false,
      priceFormat: { type: 'price', precision: 1, minMove: 0.1 },
    });

    rsiSeries.createPriceLine({
      price: 70,
      color: 'rgba(255, 85, 85, 0.55)',
      lineWidth: 1,
      lineStyle: 2,
      axisLabelVisible: true,
      title: 'OB 70',
    });
    rsiSeries.createPriceLine({
      price: 50,
      color: 'rgba(255, 255, 255, 0.14)',
      lineWidth: 1,
      lineStyle: 2,
      axisLabelVisible: false,
      title: '',
    });
    rsiSeries.createPriceLine({
      price: 30,
      color: 'rgba(57, 255, 20, 0.55)',
      lineWidth: 1,
      lineStyle: 2,
      axisLabelVisible: true,
      title: 'OS 30',
    });

    rsiChartRef.current = { chart: rsiChart, rsiSeries };

    rsiChart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      syncLogicalRangeFrom(rsiChart, range);
    });

    rsiChart.subscribeCrosshairMove((param) => {
      syncCrosshairFrom('rsi', param);
    });

    const handleResize = () => {
      if (rsiContainerRef.current && rsiChartRef.current) {
        rsiChartRef.current.chart.applyOptions({
          width: rsiContainerRef.current.clientWidth,
          height: 110,
        });
      }
    };

    let ro = null;
    if (window.ResizeObserver) {
      ro = new ResizeObserver(handleResize);
      ro.observe(container);
    }
    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
      if (ro) ro.disconnect();
      rsiChart.remove();
      rsiChartRef.current = null;
    };
  }, [chartMode, layoutMode, showRsiPane, showMacdPane, syncLogicalRangeFrom, syncCrosshairFrom]);

  // ── 3. Mount Time-Synced MACD (12, 26, 9) Sub-Pane ──
  useEffect(() => {
    if (chartMode !== 'tradingview' || layoutMode !== '1x1' || !showMacdPane) {
      return undefined;
    }
    const container = macdContainerRef.current;
    if (!container || !window.LightweightCharts) return undefined;

    const { createChart, CrosshairMode } = window.LightweightCharts;
    const macdChart = createChart(container, {
      width: container.clientWidth || 500,
      height: 120,
      layout: {
        background: { type: 'solid', color: 'transparent' },
        textColor: 'rgba(248, 250, 252, 0.7)',
        fontFamily: "'Space Grotesk', sans-serif",
        fontSize: 10,
      },
      grid: {
        vertLines: { color: 'rgba(57, 255, 20, 0.03)' },
        horzLines: { color: 'rgba(255, 255, 255, 0.04)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: 'rgba(0, 229, 255, 0.35)',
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
        borderColor: 'rgba(57, 255, 20, 0.15)',
        minimumWidth: 78,
        scaleMargins: { top: 0.12, bottom: 0.12 },
      },
      timeScale: {
        borderColor: 'rgba(57, 255, 20, 0.15)',
        timeVisible: true,
        secondsVisible: false,
      },
    });

    const macdHistSeries = macdChart.addHistogramSeries({
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const macdLineSeries = macdChart.addLineSeries({
      color: '#00e5ff',
      lineWidth: 1.7,
      priceLineVisible: false,
      lastValueVisible: false,
    });
    const macdSignalSeries = macdChart.addLineSeries({
      color: '#f59e0b',
      lineWidth: 1.6,
      priceLineVisible: false,
      lastValueVisible: false,
    });

    macdChartRef.current = {
      chart: macdChart,
      macdHistSeries,
      macdLineSeries,
      macdSignalSeries,
    };

    macdChart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      syncLogicalRangeFrom(macdChart, range);
    });

    macdChart.subscribeCrosshairMove((param) => {
      syncCrosshairFrom('macd', param);
    });

    const handleResize = () => {
      if (macdContainerRef.current && macdChartRef.current) {
        macdChartRef.current.chart.applyOptions({
          width: macdContainerRef.current.clientWidth,
          height: 120,
        });
      }
    };

    let ro = null;
    if (window.ResizeObserver) {
      ro = new ResizeObserver(handleResize);
      ro.observe(container);
    }
    window.addEventListener('resize', handleResize);

    return () => {
      window.removeEventListener('resize', handleResize);
      if (ro) ro.disconnect();
      macdChart.remove();
      macdChartRef.current = null;
    };
  }, [chartMode, layoutMode, showMacdPane, syncLogicalRangeFrom, syncCrosshairFrom]);

  // ── 4. Populate Main Chart Series, Overlays, Sub-Panes & Price Precision ──
  useEffect(() => {
    if (!chartRef.current || klineData.length === 0 || chartMode !== 'tradingview' || layoutMode !== '1x1') {
      return;
    }

    const inst = chartRef.current;
    const highs = klineData.map((d) => d.high);
    const lows = klineData.map((d) => d.low);
    const dataRange = Math.max(...highs) - Math.min(...lows);
    const refPrice = klineData[klineData.length - 1]?.close || 0;
    const dynamicPrecision = getPricePrecision(refPrice, dataRange);
    const dynamicMinMove = Number(Math.pow(10, -dynamicPrecision).toFixed(dynamicPrecision));
    const minRightScaleWidth = dynamicPrecision >= 7 ? 98 : 78;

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

    inst.mainSeries.applyOptions({ priceFormat: dynamicPriceFormat });
    [
      inst.ema9Series,
      inst.ema21Series,
      inst.ema50Series,
      inst.ema200Series,
      inst.bbUpperSeries,
      inst.bbMiddleSeries,
      inst.bbLowerSeries,
      inst.vwapSeries,
      inst.supertrendSeries,
    ].forEach((s) => s.applyOptions({ priceFormat: dynamicPriceFormat }));

    inst.chart.priceScale('right').applyOptions({ minimumWidth: minRightScaleWidth });

    // Populate main series according to active seriesType
    if (inst.seriesType === 'line' || inst.seriesType === 'area') {
      inst.mainSeries.setData(klineData.map((c) => ({ time: c.time, value: c.close })));
    } else if (inst.seriesType === 'heikin') {
      inst.mainSeries.setData(
        heikinAshiData.map(({ time, open, high, low, close }) => ({
          time,
          open,
          high,
          low,
          close,
        }))
      );
    } else {
      inst.mainSeries.setData(
        klineData.map(({ time, open, high, low, close }) => ({ time, open, high, low, close }))
      );
    }

    inst.volumeSeries.setData(volumeData);

    // Populate toggleable on-chart indicator series
    const ser = analysis?.series;
    inst.ema9Series.setData(overlays.ema9 && ser?.ema9 ? ser.ema9 : []);
    inst.ema21Series.setData(overlays.ema21 && ser?.ema21 ? ser.ema21 : []);
    inst.ema50Series.setData(overlays.ema50 && ser?.ema50 ? ser.ema50 : []);
    inst.ema200Series.setData(overlays.ema200 && ser?.ema200 ? ser.ema200 : []);

    inst.bbUpperSeries.setData(overlays.bollinger && ser?.bbUpper ? ser.bbUpper : []);
    inst.bbMiddleSeries.setData(overlays.bollinger && ser?.bbMiddle ? ser.bbMiddle : []);
    inst.bbLowerSeries.setData(overlays.bollinger && ser?.bbLower ? ser.bbLower : []);

    inst.vwapSeries.setData(overlays.vwap && ser?.vwap ? ser.vwap : []);

    if (overlays.supertrend && ser?.supertrend) {
      inst.supertrendSeries.setData(
        ser.supertrend.map((pt) => ({
          time: pt.time,
          value: pt.value,
          color: pt.direction === 1 ? NEON_GREEN : NEON_RED,
        }))
      );
    } else {
      inst.supertrendSeries.setData([]);
    }

    // Populate RSI sub-pane aligned 1-to-1 via WhitespaceData
    if (rsiChartRef.current) {
      rsiChartRef.current.chart.priceScale('right').applyOptions({ minimumWidth: minRightScaleWidth });
      rsiChartRef.current.rsiSeries.setData(buildAlignedSeriesData(klineData, ser?.rsi14 || []));
    }

    // Populate MACD sub-pane aligned 1-to-1 via WhitespaceData
    if (macdChartRef.current) {
      macdChartRef.current.chart.priceScale('right').applyOptions({ minimumWidth: minRightScaleWidth });
      macdChartRef.current.macdHistSeries.applyOptions({ priceFormat: dynamicPriceFormat });
      macdChartRef.current.macdLineSeries.applyOptions({ priceFormat: dynamicPriceFormat });
      macdChartRef.current.macdSignalSeries.applyOptions({ priceFormat: dynamicPriceFormat });

      macdChartRef.current.macdHistSeries.setData(
        buildAlignedSeriesData(klineData, ser?.macdHist || [], true)
      );
      macdChartRef.current.macdLineSeries.setData(
        buildAlignedSeriesData(klineData, ser?.macdLine || [])
      );
      macdChartRef.current.macdSignalSeries.setData(
        buildAlignedSeriesData(klineData, ser?.macdSignal || [])
      );
    }

    if (isFirstLoadRef.current) {
      inst.chart.timeScale().fitContent();
      isFirstLoadRef.current = false;
    }

    // Ensure newly mounted sub-panes inherit current visible logical range immediately
    const mainLogicalRange = inst.chart.timeScale().getVisibleLogicalRange();
    if (mainLogicalRange) {
      syncLogicalRangeFrom(inst.chart, mainLogicalRange);
    }

    renderMainLegendForTime(null);
    renderSubLegendsForTime(null);
  }, [
    klineData,
    heikinAshiData,
    volumeData,
    analysis,
    overlays,
    showRsiPane,
    showMacdPane,
    chartMode,
    layoutMode,
    seriesType,
    syncLogicalRangeFrom,
    renderMainLegendForTime,
    renderSubLegendsForTime,
  ]);

  // ── 5. Horizontal Price Lines for Fibonacci & Classic Pivots Overlays ──
  useEffect(() => {
    const inst = chartRef.current;
    if (!inst || chartMode !== 'tradingview' || layoutMode !== '1x1') return;

    fibPriceLinesRef.current.forEach((line) => {
      try {
        inst.mainSeries.removePriceLine(line);
      } catch (e) {}
    });
    fibPriceLinesRef.current = [];

    pivotPriceLinesRef.current.forEach((line) => {
      try {
        inst.mainSeries.removePriceLine(line);
      } catch (e) {}
    });
    pivotPriceLinesRef.current = [];

    if (overlays.fibonacci && analysis?.fibs?.levels?.length > 0) {
      analysis.fibs.levels.forEach((lvl, idx) => {
        if (!Number.isFinite(lvl.price)) return;
        const line = inst.mainSeries.createPriceLine({
          price: lvl.price,
          color: FIB_COLORS[idx] || '#2dd4bf',
          lineWidth: 1,
          lineStyle: 2,
          axisLabelVisible: true,
          title: `Fib ${lvl.label.split(' ')[0]}`,
        });
        fibPriceLinesRef.current.push(line);
      });
    }

    if (overlays.pivots && analysis?.pivots) {
      const p = analysis.pivots;
      const defs = [
        { title: 'R2', price: p.r2, color: '#ff4444' },
        { title: 'R1', price: p.r1, color: NEON_RED },
        { title: 'PP', price: p.pivot, color: NEON_CYAN },
        { title: 'S1', price: p.s1, color: NEON_GREEN },
        { title: 'S2', price: p.s2, color: '#00c853' },
      ];
      defs.forEach((d) => {
        if (!Number.isFinite(d.price)) return;
        const line = inst.mainSeries.createPriceLine({
          price: d.price,
          color: d.color,
          lineWidth: 1,
          lineStyle: 1,
          axisLabelVisible: true,
          title: d.title,
        });
        pivotPriceLinesRef.current.push(line);
      });
    }
  }, [overlays.fibonacci, overlays.pivots, analysis, chartMode, layoutMode, seriesType, klineData]);

  // ── 6. Simultaneous ENTRY, TAKE PROFIT (EXIT), STOP LOSS & LIQUIDATION Price Lines ──
  useEffect(() => {
    const inst = chartRef.current;
    if (!inst || chartMode !== 'tradingview' || layoutMode !== '1x1') return;

    tradeLinesRef.current.forEach((line) => {
      try {
        inst.mainSeries.removePriceLine(line);
      } catch (e) {}
    });
    tradeLinesRef.current = [];

    const entryNum = parseFloat(calcEntryPrice);
    const tpNum = parseFloat(calcExitPrice);
    const slNum = parseFloat(calcStopLossPrice);
    const liqNum = Number(calcLiquidationPrice);

    if (Number.isFinite(entryNum) && entryNum > 0) {
      tradeLinesRef.current.push(
        inst.mainSeries.createPriceLine({
          price: entryNum,
          color: '#00e5ff',
          lineWidth: 2,
          lineStyle: 2,
          axisLabelVisible: true,
          title: `ENTRY (${calcPositionType.toUpperCase()}): ${fmtPrice(entryNum)}`,
        })
      );
    }

    if (Number.isFinite(tpNum) && tpNum > 0) {
      const isProfit =
        !Number.isFinite(entryNum) || entryNum <= 0
          ? true
          : calcPositionType === 'long'
          ? tpNum >= entryNum
          : tpNum <= entryNum;
      tradeLinesRef.current.push(
        inst.mainSeries.createPriceLine({
          price: tpNum,
          color: isProfit ? '#39ff14' : '#ff5555',
          lineWidth: 2,
          lineStyle: 2,
          axisLabelVisible: true,
          title: `TP: ${fmtPrice(tpNum)}`,
        })
      );
    }

    if (Number.isFinite(slNum) && slNum > 0) {
      tradeLinesRef.current.push(
        inst.mainSeries.createPriceLine({
          price: slNum,
          color: '#ff5555',
          lineWidth: 2,
          lineStyle: 2,
          axisLabelVisible: true,
          title: `SL: ${fmtPrice(slNum)}`,
        })
      );
    }

    if (Number.isFinite(liqNum) && liqNum > 0) {
      tradeLinesRef.current.push(
        inst.mainSeries.createPriceLine({
          price: liqNum,
          color: '#f59e0b',
          lineWidth: 1.8,
          lineStyle: 3,
          axisLabelVisible: true,
          title: `LIQ (${calcLeverage}x): ${fmtPrice(liqNum)}`,
        })
      );
    }
  }, [
    calcEntryPrice,
    calcExitPrice,
    calcStopLossPrice,
    calcPositionType,
    calcLiquidationPrice,
    calcLeverage,
    chartMode,
    layoutMode,
    seriesType,
    klineData,
  ]);

  // ── 6b. Real-Time Open Paper Position Price Lines (Entry + Live PnL, TP, SL, Liquidation) ──
  useEffect(() => {
    const inst = chartRef.current;
    if (!inst || chartMode !== 'tradingview' || layoutMode !== '1x1') return;

    positionLinesRef.current.forEach((line) => {
      try {
        inst.mainSeries.removePriceLine(line);
      } catch (e) {}
    });
    positionLinesRef.current = [];

    if (!Array.isArray(symbolPositions) || symbolPositions.length === 0) return;

    symbolPositions.forEach((pos) => {
      const entryP = Number(pos.entryPrice);
      const tpP = Number(pos.tpPrice);
      const slP = Number(pos.slPrice);
      const liqP = Number(pos.liquidationPrice);
      const pnlVal = Number(pos.unrealizedPnlUsdt || 0);
      const roeVal = Number(pos.roePct || 0);
      const pnlSign = pnlVal >= 0 ? '+' : '';
      const levBadge = pos.marketType === 'spot' ? 'SPOT' : `${pos.leverage}x`;

      if (Number.isFinite(entryP) && entryP > 0) {
        positionLinesRef.current.push(
          inst.mainSeries.createPriceLine({
            price: entryP,
            color: pos.side === 'long' ? '#00e676' : '#ff3d00',
            lineWidth: 2,
            lineStyle: 0,
            axisLabelVisible: true,
            title: `POS ${pos.side.toUpperCase()} ${levBadge} (${pnlSign}$${pnlVal.toFixed(2)} / ${pnlSign}${roeVal.toFixed(1)}%)`,
          })
        );
      }

      if (Number.isFinite(tpP) && tpP > 0) {
        positionLinesRef.current.push(
          inst.mainSeries.createPriceLine({
            price: tpP,
            color: '#39ff14',
            lineWidth: 2,
            lineStyle: 2,
            axisLabelVisible: true,
            title: `POS TP: ${fmtPrice(tpP)}`,
          })
        );
      }

      if (Number.isFinite(slP) && slP > 0) {
        positionLinesRef.current.push(
          inst.mainSeries.createPriceLine({
            price: slP,
            color: '#ff5252',
            lineWidth: 2,
            lineStyle: 2,
            axisLabelVisible: true,
            title: `POS SL: ${fmtPrice(slP)}`,
          })
        );
      }

      if (Number.isFinite(liqP) && liqP > 0) {
        positionLinesRef.current.push(
          inst.mainSeries.createPriceLine({
            price: liqP,
            color: '#ffab00',
            lineWidth: 1.6,
            lineStyle: 3,
            axisLabelVisible: true,
            title: `POS LIQ: ${fmtPrice(liqP)}`,
          })
        );
      }
    });
  }, [symbolPositions, chartMode, layoutMode, seriesType, klineData]);

  // ── 7. Real-time Stream Ticker Update onto Open Bar ──
  useEffect(() => {
    const inst = chartRef.current;
    if (
      !inst ||
      klineData.length === 0 ||
      !coin ||
      !coin.price ||
      chartMode !== 'tradingview' ||
      layoutMode !== '1x1'
    ) {
      return;
    }

    const lastCandle = klineData[klineData.length - 1];
    const updatedClose = coin.price;
    const updatedHigh = Math.max(lastCandle.high, updatedClose);
    const updatedLow = Math.min(lastCandle.low, updatedClose);

    try {
      if (inst.seriesType === 'line' || inst.seriesType === 'area') {
        inst.mainSeries.update({
          time: lastCandle.time,
          value: updatedClose,
        });
      } else if (inst.seriesType === 'heikin') {
        const prevHa =
          heikinAshiData.length >= 2 ? heikinAshiData[heikinAshiData.length - 2] : null;
        const haClose = (lastCandle.open + updatedHigh + updatedLow + updatedClose) / 4;
        const haOpen = prevHa
          ? (prevHa.open + prevHa.close) / 2
          : (lastCandle.open + updatedClose) / 2;
        const haHigh = Math.max(updatedHigh, haOpen, haClose);
        const haLow = Math.min(updatedLow, haOpen, haClose);
        inst.mainSeries.update({
          time: lastCandle.time,
          open: haOpen,
          high: haHigh,
          low: haLow,
          close: haClose,
        });
      } else {
        inst.mainSeries.update({
          time: lastCandle.time,
          open: lastCandle.open,
          high: updatedHigh,
          low: updatedLow,
          close: updatedClose,
        });
      }
      renderMainLegendForTime(null);
    } catch (err) {
      // ignore transient update
    }
  }, [coin, klineData, heikinAshiData, chartMode, layoutMode, renderMainLegendForTime]);

  // ── 8. Branded PNG Snapshot Export via Lightweight Charts v4.2.1 `takeScreenshot()` ──
  const handleExportSnapshot = useCallback(() => {
    const mainInst = chartRef.current;
    if (!mainInst || typeof mainInst.chart.takeScreenshot !== 'function') return;

    try {
      const shots = [mainInst.chart.takeScreenshot()];
      if (rsiChartRef.current?.chart?.takeScreenshot) {
        shots.push(rsiChartRef.current.chart.takeScreenshot());
      }
      if (macdChartRef.current?.chart?.takeScreenshot) {
        shots.push(macdChartRef.current.chart.takeScreenshot());
      }

      const headerH = 54;
      const totalWidth = Math.max(...shots.map((c) => c.width), 640);
      const chartsHeight = shots.reduce((sum, c) => sum + c.height, 0);

      const outCanvas = document.createElement('canvas');
      outCanvas.width = totalWidth;
      outCanvas.height = headerH + chartsHeight;
      const ctx = outCanvas.getContext('2d');
      if (!ctx) return;

      // Dark terminal background
      ctx.fillStyle = '#08090d';
      ctx.fillRect(0, 0, outCanvas.width, outCanvas.height);

      // Branded top banner
      ctx.fillStyle = '#0e1320';
      ctx.fillRect(0, 0, outCanvas.width, headerH);
      ctx.strokeStyle = 'rgba(57, 255, 20, 0.35)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, headerH - 0.5);
      ctx.lineTo(outCanvas.width, headerH - 0.5);
      ctx.stroke();

      const symText = `${coinName || 'BTC'}USDT`;
      const livePx = coin?.price || analysis?.price || 0;
      ctx.fillStyle = '#00e5ff';
      ctx.font = 'bold 16px "Space Grotesk", sans-serif';
      ctx.fillText(`ECLIPVION TRADE  •  ${symText} (${timeframe})`, 18, 24);

      ctx.fillStyle = '#f8fafc';
      ctx.font = '600 12px "JetBrains Mono", monospace';
      ctx.fillText(
        `Price: ${fmtPrice(livePx)}   |   Mode: ${seriesType.toUpperCase()}   |   ${new Date().toISOString().replace('T', ' ').slice(0, 19)} UTC`,
        18,
        43
      );

      let yOffset = headerH;
      shots.forEach((shotCanvas) => {
        ctx.drawImage(shotCanvas, 0, yOffset);
        yOffset += shotCanvas.height;
      });

      const link = document.createElement('a');
      link.download = `eclipvion-${symText}-${timeframe}.png`;
      link.href = outCanvas.toDataURL('image/png');
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (e) {
      // ignore screenshot export error
    }
  }, [coinName, timeframe, coin, analysis, seriesType]);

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

  const rsi = analysis?.rsi14 ?? null;
  const confluence = analysis?.confluence || { state: 'Unavailable', bullCount: 0, bearCount: 0 };
  const directionalTotal = buy + sell;
  const buyP = directionalTotal > 0 ? (buy / directionalTotal) * 100 : 50;
  const sellP = 100 - buyP;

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

  const stDir = analysis?.supertrend?.direction;
  const hasAnyTradeLines = Boolean(calcEntryPrice || calcExitPrice || calcStopLossPrice);

  /* ── Compact SVG Real OHLCV Fallback Renderer ── */
  const svgSliceCount = 32;
  const cW = 13;
  const sp = 5;
  const svgCandles = klineData.slice(-svgSliceCount);
  const svgEmaSlice = (analysis?.series?.ema9 || []).slice(-svgSliceCount);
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
          <Typography
            sx={{
              color: 'rgba(255,255,255,0.4)',
              fontSize: '0.8rem',
              fontFamily: "'Space Grotesk',sans-serif",
            }}
          >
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

          {[
            { val: parseFloat(calcEntryPrice), col: NEON_CYAN, tag: 'ENT' },
            { val: parseFloat(calcExitPrice), col: NEON_GREEN, tag: 'TP' },
            { val: parseFloat(calcStopLossPrice), col: NEON_RED, tag: 'SL' },
          ].map((ln) =>
            Number.isFinite(ln.val) && ln.val >= cMin && ln.val <= cMax ? (
              <g key={ln.tag}>
                <line
                  x1={-30}
                  y1={gY(ln.val)}
                  x2={CW + 8}
                  y2={gY(ln.val)}
                  stroke={ln.col}
                  strokeWidth="1.4"
                  strokeDasharray="3 3"
                />
                <text
                  x={CW + 10}
                  y={gY(ln.val) + 2.5}
                  fill={ln.col}
                  fontSize="6.5"
                  fontFamily="'Space Grotesk',sans-serif"
                  fontWeight="700"
                >
                  {ln.tag}
                </text>
              </g>
            ) : null
          )}
        </svg>
      </Box>
    );
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, width: '100%' }}>
      {/* ══ ROW 1: Professional Chart Workspace + Signal Gauge ══ */}
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns:
            layoutMode === '1x1' ? { xs: '1fr', lg: 'minmax(0, 1fr) 295px' } : '1fr',
          gap: 2,
          width: '100%',
        }}
      >
        {/* ─ Professional Charting Workspace ─ */}
        <Box
          ref={workspaceCardRef}
          sx={{
            ...glassCard,
            p: { xs: 1.25, sm: 1.75 },
            display: 'flex',
            flexDirection: 'column',
            minWidth: 0,
            ...(isFullscreen
              ? {
                  position: 'fixed',
                  inset: 0,
                  zIndex: 13000,
                  width: '100vw',
                  height: '100vh',
                  borderRadius: 0,
                  bgcolor: '#08090d',
                  overflowY: 'auto',
                  p: { xs: 1.5, sm: 2.5 },
                }
              : {}),
          }}
        >
          {/* ── Top Workspace Bar: Title, Series Switcher, Multi-Chart Grid, Snapshot & Fullscreen ── */}
          <Box
            sx={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 1,
              mb: 1,
            }}
          >
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
              <Typography
                sx={{
                  fontSize: '0.68rem',
                  color: 'rgba(255,255,255,0.55)',
                  fontFamily: "'Space Grotesk',sans-serif",
                  fontWeight: 700,
                  letterSpacing: '0.6px',
                }}
              >
                {layoutMode === '1x1'
                  ? `PRO CHART (${klineData.length} BARS) · ${timeframe} · ${coinName}/USDT`
                  : layoutMode === '2x1'
                  ? `DUAL-TIMEFRAME WORKSPACE · ${coinName}/USDT`
                  : 'QUAD 4-COIN LIVE WORKSPACE'}
              </Typography>

              {overlays.supertrend && stDir && layoutMode === '1x1' && (
                <Box
                  sx={{
                    px: 0.85,
                    py: 0.15,
                    borderRadius: '5px',
                    bgcolor: stDir === 1 ? 'rgba(57,255,20,0.12)' : 'rgba(255,85,85,0.12)',
                    border: `1px solid ${
                      stDir === 1 ? 'rgba(57,255,20,0.35)' : 'rgba(255,85,85,0.35)'
                    }`,
                    color: stDir === 1 ? NEON_GREEN : NEON_RED,
                    fontSize: '0.6rem',
                    fontWeight: 800,
                    fontFamily: "'Space Grotesk', sans-serif",
                  }}
                >
                  SUPERTREND: {stDir === 1 ? 'BULLISH ▲' : 'BEARISH ▼'}
                </Box>
              )}
            </Box>

            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
              {/* Series Mode Switcher (when in 1x1 TradingView mode) */}
              {chartMode === 'tradingview' && layoutMode === '1x1' && (
                <Box
                  sx={{
                    display: 'flex',
                    bgcolor: 'rgba(0,0,0,0.38)',
                    borderRadius: '7px',
                    p: 0.25,
                    border: '1px solid rgba(255,255,255,0.08)',
                  }}
                >
                  {SERIES_MODES.map((m) => {
                    const active = seriesType === m.id;
                    return (
                      <Box
                        key={m.id}
                        onClick={() => setSeriesType(m.id)}
                        sx={{
                          px: 0.9,
                          py: 0.3,
                          borderRadius: '5px',
                          cursor: 'pointer',
                          fontSize: '0.65rem',
                          fontWeight: 700,
                          fontFamily: "'Space Grotesk', sans-serif",
                          color: active ? '#06090e' : 'rgba(255,255,255,0.62)',
                          bgcolor: active ? NEON_CYAN : 'transparent',
                          transition: 'all 0.15s ease',
                          '&:hover': {
                            color: active ? '#06090e' : '#f8fafc',
                          },
                        }}
                      >
                        {m.label}
                      </Box>
                    );
                  })}
                </Box>
              )}

              {/* Desktop Multi-Chart Workspace Switcher (1x1 / 2x1 / 2x2 on md+) */}
              {chartMode === 'tradingview' && (
                <Box
                  sx={{
                    display: { xs: 'none', md: 'flex' },
                    bgcolor: 'rgba(0,0,0,0.38)',
                    borderRadius: '7px',
                    p: 0.25,
                    border: '1px solid rgba(255,255,255,0.08)',
                    gap: 0.25,
                  }}
                >
                  {[
                    { id: '1x1', label: '1x1', icon: <CropSquareIcon sx={{ fontSize: 13 }} /> },
                    { id: '2x1', label: '2x1 TF', icon: <ViewColumnIcon sx={{ fontSize: 13 }} /> },
                    { id: '2x2', label: '2x2 Grid', icon: <GridViewIcon sx={{ fontSize: 13 }} /> },
                  ].map((ly) => {
                    const active = layoutMode === ly.id;
                    return (
                      <Box
                        key={ly.id}
                        onClick={() => setLayoutMode(ly.id)}
                        sx={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 0.4,
                          px: 0.8,
                          py: 0.25,
                          borderRadius: '5px',
                          cursor: 'pointer',
                          fontSize: '0.64rem',
                          fontWeight: 700,
                          fontFamily: "'Space Grotesk', sans-serif",
                          color: active ? '#06090e' : 'rgba(255,255,255,0.62)',
                          bgcolor: active ? NEON_GREEN : 'transparent',
                        }}
                      >
                        {ly.icon}
                        <span>{ly.label}</span>
                      </Box>
                    );
                  })}
                </Box>
              )}

              {/* PNG Snapshot Export */}
              {chartMode === 'tradingview' && layoutMode === '1x1' && (
                <Tooltip title="Export PNG Chart Snapshot">
                  <IconButton
                    size="small"
                    onClick={handleExportSnapshot}
                    sx={{
                      p: 0.5,
                      color: NEON_CYAN,
                      border: '1px solid rgba(0,229,255,0.28)',
                      borderRadius: '7px',
                      bgcolor: 'rgba(0,229,255,0.06)',
                      '&:hover': { bgcolor: 'rgba(0,229,255,0.16)' },
                    }}
                  >
                    <CameraAltIcon sx={{ fontSize: 15 }} />
                  </IconButton>
                </Tooltip>
              )}

              {/* Fullscreen Toggle */}
              <Tooltip title={isFullscreen ? 'Exit Fullscreen (Esc)' : 'Fullscreen Chart Workspace'}>
                <IconButton
                  size="small"
                  onClick={toggleFullscreen}
                  sx={{
                    p: 0.5,
                    color: NEON_GREEN,
                    border: '1px solid rgba(57,255,20,0.28)',
                    borderRadius: '7px',
                    bgcolor: 'rgba(57,255,20,0.06)',
                    '&:hover': { bgcolor: 'rgba(57,255,20,0.16)' },
                  }}
                >
                  {isFullscreen ? (
                    <FullscreenExitIcon sx={{ fontSize: 16 }} />
                  ) : (
                    <FullscreenIcon sx={{ fontSize: 16 }} />
                  )}
                </IconButton>
              </Tooltip>
            </Box>
          </Box>

          {/* ── Row 2: Toggleable On-Chart Overlays + Sub-Pane Pills + Interactive "Set on Chart" Toolbar ── */}
          {chartMode === 'tradingview' && layoutMode === '1x1' && (
            <Box
              sx={{
                display: 'flex',
                flexDirection: 'column',
                gap: 0.8,
                mb: 1,
                pb: 1,
                borderBottom: '1px solid rgba(255,255,255,0.05)',
              }}
            >
              {/* Indicator Overlay & Sub-Pane Toggle Pills */}
              <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0.55 }}>
                <Typography
                  sx={{
                    fontSize: '0.6rem',
                    color: 'rgba(255,255,255,0.38)',
                    fontWeight: 700,
                    fontFamily: "'Space Grotesk', sans-serif",
                    mr: 0.3,
                  }}
                >
                  OVERLAYS:
                </Typography>
                {OVERLAY_PILLS.map((pill) => {
                  const active = overlays[pill.id];
                  return (
                    <Box
                      key={pill.id}
                      onClick={() => toggleOverlay(pill.id)}
                      sx={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 0.45,
                        px: 0.85,
                        py: 0.25,
                        borderRadius: '99px',
                        cursor: 'pointer',
                        fontSize: '0.64rem',
                        fontWeight: 700,
                        fontFamily: "'Space Grotesk', sans-serif",
                        color: active ? '#f8fafc' : 'rgba(255,255,255,0.45)',
                        bgcolor: active ? `${pill.color}22` : 'rgba(255,255,255,0.03)',
                        border: `1px solid ${active ? pill.color : 'rgba(255,255,255,0.08)'}`,
                        transition: 'all 0.15s ease',
                      }}
                    >
                      <Box
                        sx={{
                          width: 6,
                          height: 6,
                          borderRadius: '50%',
                          bgcolor: active ? pill.color : 'rgba(255,255,255,0.25)',
                        }}
                      />
                      <span>{pill.label}</span>
                    </Box>
                  );
                })}

                <Box sx={{ width: '1px', height: 14, bgcolor: 'rgba(255,255,255,0.1)', mx: 0.4 }} />

                <Typography
                  sx={{
                    fontSize: '0.6rem',
                    color: 'rgba(255,255,255,0.38)',
                    fontWeight: 700,
                    fontFamily: "'Space Grotesk', sans-serif",
                    mr: 0.2,
                  }}
                >
                  PANES:
                </Typography>
                {[
                  {
                    id: 'rsi',
                    label: 'RSI 14',
                    active: showRsiPane,
                    color: '#c084fc',
                    toggle: () => setShowRsiPane((p) => !p),
                  },
                  {
                    id: 'macd',
                    label: 'MACD (12,26,9)',
                    active: showMacdPane,
                    color: '#00e5ff',
                    toggle: () => setShowMacdPane((p) => !p),
                  },
                ].map((pane) => (
                  <Box
                    key={pane.id}
                    onClick={pane.toggle}
                    sx={{
                      px: 0.9,
                      py: 0.25,
                      borderRadius: '99px',
                      cursor: 'pointer',
                      fontSize: '0.64rem',
                      fontWeight: 700,
                      fontFamily: "'Space Grotesk', sans-serif",
                      color: pane.active ? '#f8fafc' : 'rgba(255,255,255,0.45)',
                      bgcolor: pane.active ? `${pane.color}24` : 'rgba(255,255,255,0.03)',
                      border: `1px solid ${pane.active ? pane.color : 'rgba(255,255,255,0.08)'}`,
                    }}
                  >
                    {pane.label}
                  </Box>
                ))}
              </Box>

              {/* Interactive "Set on Chart" Click-to-Pick Trade Lines Bar */}
              <Box
                sx={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 0.75,
                }}
              >
                <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0.55 }}>
                  <Typography
                    sx={{
                      fontSize: '0.6rem',
                      color: 'rgba(255,255,255,0.38)',
                      fontWeight: 700,
                      fontFamily: "'Space Grotesk', sans-serif",
                      mr: 0.25,
                    }}
                  >
                    TRADE LINES:
                  </Typography>

                  {setCalcPositionType && (
                    <Box
                      onClick={() =>
                        setCalcPositionType(calcPositionType === 'long' ? 'short' : 'long')
                      }
                      sx={{
                        px: 0.85,
                        py: 0.25,
                        borderRadius: '6px',
                        cursor: 'pointer',
                        fontSize: '0.63rem',
                        fontWeight: 800,
                        fontFamily: "'Space Grotesk', sans-serif",
                        color: calcPositionType === 'long' ? NEON_GREEN : NEON_RED,
                        bgcolor:
                          calcPositionType === 'long'
                            ? 'rgba(57,255,20,0.1)'
                            : 'rgba(255,85,85,0.1)',
                        border: `1px solid ${
                          calcPositionType === 'long'
                            ? 'rgba(57,255,20,0.35)'
                            : 'rgba(255,85,85,0.35)'
                        }`,
                      }}
                    >
                      {calcPositionType === 'long' ? 'LONG ▲' : 'SHORT ▼'}
                    </Box>
                  )}

                  {[
                    {
                      mode: 'entry',
                      label: calcEntryPrice ? `Set Entry (${fmtPrice(calcEntryPrice)})` : 'Set Entry',
                      color: '#00e5ff',
                    },
                    {
                      mode: 'tp',
                      label: calcExitPrice ? `Set TP (${fmtPrice(calcExitPrice)})` : 'Set TP',
                      color: '#39ff14',
                    },
                    {
                      mode: 'sl',
                      label: calcStopLossPrice
                        ? `Set SL (${fmtPrice(calcStopLossPrice)})`
                        : 'Set SL',
                      color: '#ff5555',
                    },
                  ].map((btn) => {
                    const active = pickMode === btn.mode;
                    return (
                      <Box
                        key={btn.mode}
                        onClick={() => setPickMode(active ? null : btn.mode)}
                        sx={{
                          px: 0.9,
                          py: 0.25,
                          borderRadius: '6px',
                          cursor: 'pointer',
                          fontSize: '0.64rem',
                          fontWeight: 700,
                          fontFamily: "'Space Grotesk', sans-serif",
                          color: active ? '#06090e' : btn.color,
                          bgcolor: active ? btn.color : `${btn.color}14`,
                          border: `1px solid ${btn.color}66`,
                          boxShadow: active ? `0 0 10px ${btn.color}66` : 'none',
                          transition: 'all 0.15s ease',
                        }}
                      >
                        {btn.label}
                      </Box>
                    );
                  })}

                  {hasAnyTradeLines && (
                    <Box
                      onClick={handleClearLines}
                      sx={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 0.35,
                        px: 0.8,
                        py: 0.25,
                        borderRadius: '6px',
                        cursor: 'pointer',
                        fontSize: '0.63rem',
                        fontWeight: 700,
                        fontFamily: "'Space Grotesk', sans-serif",
                        color: 'rgba(255,255,255,0.7)',
                        bgcolor: 'rgba(255,255,255,0.05)',
                        border: '1px solid rgba(255,255,255,0.14)',
                        '&:hover': { color: NEON_RED, borderColor: NEON_RED },
                      }}
                    >
                      <LayersClearIcon sx={{ fontSize: 12 }} />
                      <span>Clear Lines</span>
                    </Box>
                  )}

                  {onOpenCalculator && hasAnyTradeLines && (
                    <Box
                      onClick={onOpenCalculator}
                      sx={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 0.4,
                        px: 0.85,
                        py: 0.25,
                        borderRadius: '6px',
                        cursor: 'pointer',
                        fontSize: '0.63rem',
                        fontWeight: 700,
                        fontFamily: "'Space Grotesk', sans-serif",
                        color: AMBER,
                        bgcolor: 'rgba(245,158,11,0.1)',
                        border: '1px solid rgba(245,158,11,0.35)',
                      }}
                    >
                      <CalculateIcon sx={{ fontSize: 12 }} />
                      <span>Open in Calc</span>
                    </Box>
                  )}
                </Box>

                {(pickMode || posPickTarget) && (
                  <Typography
                    sx={{
                      fontSize: '0.65rem',
                      fontWeight: 700,
                      color: NEON_CYAN,
                      fontFamily: "'Space Grotesk', sans-serif",
                    }}
                  >
                    {posPickTarget
                      ? `Click on chart to save live Position ${
                          posPickTarget.field === 'tp' ? 'TAKE PROFIT' : 'STOP LOSS'
                        }`
                      : `Click on chart to place ${
                          pickMode === 'entry'
                            ? 'ENTRY'
                            : pickMode === 'tp'
                            ? 'TAKE PROFIT'
                            : 'STOP LOSS'
                        } (Esc to cancel)`}
                  </Typography>
                )}
              </Box>

              {/* Real-Time Active Paper Position Strip (Live Entry / Mark / TP / SL / uPnL) */}
              {symbolPositions.length > 0 && (
                <Box
                  sx={{
                    mt: 0.75,
                    p: 0.9,
                    borderRadius: '8px',
                    bgcolor: 'rgba(0, 229, 255, 0.06)',
                    border: '1px solid rgba(0, 229, 255, 0.25)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 0.6,
                  }}
                >
                  {symbolPositions.map((pos) => {
                    const isPos = (pos.unrealizedPnlUsdt || 0) >= 0;
                    const pickingTp =
                      posPickTarget?.posId === pos.id && posPickTarget?.field === 'tp';
                    const pickingSl =
                      posPickTarget?.posId === pos.id && posPickTarget?.field === 'sl';
                    return (
                      <Box
                        key={pos.id}
                        sx={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 1,
                        }}
                      >
                        <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1 }}>
                          <Typography
                            sx={{
                              fontSize: '0.68rem',
                              fontWeight: 800,
                              fontFamily: "'Space Grotesk', sans-serif",
                              color: pos.side === 'long' ? NEON_GREEN : NEON_RED,
                            }}
                          >
                            LIVE PAPER {pos.side.toUpperCase()}{' '}
                            {pos.marketType === 'spot' ? 'SPOT' : `${pos.leverage}x`}
                          </Typography>
                          <Typography
                            sx={{
                              fontSize: '0.68rem',
                              fontFamily: "'JetBrains Mono', monospace",
                              color: '#f8fafc',
                            }}
                          >
                            Entry: <b>${fmtPrice(pos.entryPrice)}</b> • Mark:{' '}
                            <b>${fmtPrice(pos.markPrice)}</b>
                          </Typography>
                          <Typography
                            sx={{
                              fontSize: '0.68rem',
                              fontWeight: 800,
                              fontFamily: "'JetBrains Mono', monospace",
                              color: isPos ? NEON_GREEN : NEON_RED,
                            }}
                          >
                            uPnL: {isPos ? '+' : ''}${Number(pos.unrealizedPnlUsdt || 0).toFixed(2)} (
                            {isPos ? '+' : ''}
                            {Number(pos.roePct || 0).toFixed(2)}%)
                          </Typography>
                          <Typography
                            sx={{
                              fontSize: '0.66rem',
                              fontFamily: "'JetBrains Mono', monospace",
                              color: pos.tpPrice ? NEON_GREEN : 'text.secondary',
                            }}
                          >
                            TP: <b>{pos.tpPrice ? `$${fmtPrice(pos.tpPrice)}` : 'Not set'}</b>
                          </Typography>
                          <Typography
                            sx={{
                              fontSize: '0.66rem',
                              fontFamily: "'JetBrains Mono', monospace",
                              color: pos.slPrice ? NEON_RED : 'text.secondary',
                            }}
                          >
                            SL: <b>{pos.slPrice ? `$${fmtPrice(pos.slPrice)}` : 'Not set'}</b>
                          </Typography>
                        </Box>

                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.6, flexWrap: 'wrap' }}>
                          <Box
                            onClick={() => {
                              setPickMode(null);
                              setPosPickTarget(
                                pickingTp
                                  ? null
                                  : {
                                      posId: pos.id,
                                      field: 'tp',
                                      tpPrice: pos.tpPrice,
                                      slPrice: pos.slPrice,
                                    }
                              );
                            }}
                            sx={{
                              px: 0.85,
                              py: 0.25,
                              borderRadius: '6px',
                              cursor: 'pointer',
                              fontSize: '0.62rem',
                              fontWeight: 800,
                              fontFamily: "'Space Grotesk', sans-serif",
                              color: pickingTp ? '#06090e' : NEON_GREEN,
                              bgcolor: pickingTp ? NEON_GREEN : 'rgba(57,255,20,0.12)',
                              border: `1px solid ${NEON_GREEN}77`,
                            }}
                          >
                            {pickingTp ? 'Click Chart for TP…' : 'Set Live TP on Chart'}
                          </Box>
                          <Box
                            onClick={() => {
                              setPickMode(null);
                              setPosPickTarget(
                                pickingSl
                                  ? null
                                  : {
                                      posId: pos.id,
                                      field: 'sl',
                                      tpPrice: pos.tpPrice,
                                      slPrice: pos.slPrice,
                                    }
                              );
                            }}
                            sx={{
                              px: 0.85,
                              py: 0.25,
                              borderRadius: '6px',
                              cursor: 'pointer',
                              fontSize: '0.62rem',
                              fontWeight: 800,
                              fontFamily: "'Space Grotesk', sans-serif",
                              color: pickingSl ? '#06090e' : NEON_RED,
                              bgcolor: pickingSl ? NEON_RED : 'rgba(255,85,85,0.12)',
                              border: `1px solid ${NEON_RED}77`,
                            }}
                          >
                            {pickingSl ? 'Click Chart for SL…' : 'Set Live SL on Chart'}
                          </Box>
                        </Box>
                      </Box>
                    );
                  })}
                </Box>
              )}
            </Box>
          )}

          {/* ── Multi-Chart Desktop Grid (2x1 or 2x2) ── */}
          {chartMode === 'tradingview' && layoutMode !== '1x1' ? (
            <MultiChartGrid
              layoutMode={layoutMode}
              activeSymbol={coin?.symbol || `${coinName}USDT`}
              primaryTimeframe={timeframe}
              onPromoteCell={(sym, tf) => {
                setLayoutMode('1x1');
                if (onPromoteMultiCell) onPromoteMultiCell(sym, tf);
              }}
            />
          ) : (
            <>
              {chartMode === 'tradingview' && (
                <Box ref={legendRef} sx={{ mb: 0.75, minHeight: '18px' }} />
              )}

              {/* Main Chart Canvas */}
              <Box
                sx={{
                  position: 'relative',
                  width: '100%',
                  cursor: pickMode ? 'crosshair' : 'default',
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
                        height: `${getMainChartHeight()}px`,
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

              {/* Time-Synced RSI (14) Sub-Pane */}
              {chartMode === 'tradingview' &&
                showRsiPane &&
                klineData.length > 0 &&
                Boolean(window.LightweightCharts) && (
                  <Box
                    sx={{
                      mt: 0.75,
                      pt: 0.5,
                      borderTop: '1px solid rgba(255,255,255,0.07)',
                      position: 'relative',
                      width: '100%',
                    }}
                  >
                    <Box
                      ref={rsiLegendRef}
                      sx={{
                        fontSize: '10.5px',
                        fontFamily: "'JetBrains Mono', 'Space Grotesk', monospace",
                        mb: 0.25,
                        px: 0.5,
                      }}
                    />
                    <Box ref={rsiContainerRef} sx={{ width: '100%', height: '110px' }} />
                  </Box>
                )}

              {/* Time-Synced MACD (12, 26, 9) Sub-Pane */}
              {chartMode === 'tradingview' &&
                showMacdPane &&
                klineData.length > 0 &&
                Boolean(window.LightweightCharts) && (
                  <Box
                    sx={{
                      mt: 0.75,
                      pt: 0.5,
                      borderTop: '1px solid rgba(255,255,255,0.07)',
                      position: 'relative',
                      width: '100%',
                    }}
                  >
                    <Box
                      ref={macdLegendRef}
                      sx={{
                        fontSize: '10.5px',
                        fontFamily: "'JetBrains Mono', 'Space Grotesk', monospace",
                        mb: 0.25,
                        px: 0.5,
                      }}
                    />
                    <Box ref={macdContainerRef} sx={{ width: '100%', height: '120px' }} />
                  </Box>
                )}
            </>
          )}
        </Box>

        {/* ─ Real Signal Gauge (shown alongside 1x1 chart) ─ */}
        {layoutMode === '1x1' && (
          <Box
            sx={{
              ...glassCard,
              p: 2.5,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
            }}
          >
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
                <circle
                  cx="100"
                  cy="110"
                  r="11"
                  fill="none"
                  stroke="rgba(255,255,255,0.12)"
                  strokeWidth="1.5"
                />
                <text
                  x="18"
                  y="128"
                  textAnchor="middle"
                  fill={NEON_RED}
                  fontSize="8"
                  fontFamily="'Space Grotesk',sans-serif"
                  fontWeight="700"
                >
                  SELL
                </text>
                <text
                  x="100"
                  y="18"
                  textAnchor="middle"
                  fill={AMBER}
                  fontSize="8"
                  fontFamily="'Space Grotesk',sans-serif"
                  fontWeight="700"
                >
                  NEUTRAL
                </text>
                <text
                  x="182"
                  y="128"
                  textAnchor="middle"
                  fill={NEON_GREEN}
                  fontSize="8"
                  fontFamily="'Space Grotesk',sans-serif"
                  fontWeight="700"
                >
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
                  <Typography
                    sx={{
                      fontSize: '0.55rem',
                      color: 'rgba(255,255,255,0.35)',
                      fontWeight: 600,
                      display: 'block',
                      mb: 0.25,
                    }}
                  >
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
                letterSpacing: '0.5px',
                mb: 1,
                alignSelf: 'flex-start',
              }}
            >
              MA SIGNALS ({timeframe})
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
        )}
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
