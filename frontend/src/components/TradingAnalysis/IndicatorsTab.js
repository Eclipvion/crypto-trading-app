import React, { useState, useEffect } from 'react';
import {
  Box,
  Typography,
  Card,
  CardContent,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Collapse,
  Button,
  TextField,
} from '@mui/material';

import {
  NEON_GREEN,
  NEON_RED,
  NEON_CYAN,
  AMBER,
  glassCard,
  statRow,
  fmtPrice,
} from './constants';

function formatObvValue(obv) {
  if (obv === null || obv === undefined || Number.isNaN(Number(obv))) return 'Insufficient data';
  const num = Number(obv);
  const abs = Math.abs(num);
  const sign = num >= 0 ? '+' : '-';
  if (abs >= 1e9) return `${sign}${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(2)}K`;
  return `${sign}${abs.toFixed(2)}`;
}

const INDICATOR_DETAILS = {
  'RSI (14)': {
    desc: "Wilder's Relative Strength Index (14) measures the speed and magnitude of recent price changes between 0 and 100.",
    strategy:
      'Values under 30 indicate oversold momentum (potential buy zone). Values over 70 indicate overbought momentum (potential profit-taking or sell zone).',
    context: (val) => {
      const v = parseFloat(val);
      if (Number.isNaN(v)) return 'Insufficient historical candles for 14-period Wilder RSI.';
      if (v < 30) return `RSI(14) is ${v.toFixed(2)} — oversold momentum regime (< 30).`;
      if (v > 70) return `RSI(14) is ${v.toFixed(2)} — overbought momentum regime (> 70).`;
      return `RSI(14) is ${v.toFixed(2)} — balanced momentum between 30 and 70.`;
    },
  },
  'MACD (12,26)': {
    desc: 'Moving Average Convergence Divergence (12, 26, 9) measures momentum via EMA(12) minus EMA(26) against its 9-period EMA signal line.',
    strategy:
      'Positive histogram (MACD > Signal) indicates bullish momentum; negative histogram (MACD < Signal) indicates bearish momentum.',
    context: (val) => {
      if (val === 'Insufficient data') return 'Requires at least 35 candles to compute MACD(12,26,9).';
      return val.includes('Hist: +')
        ? 'MACD line sits above Signal line (positive histogram), confirming upward momentum.'
        : 'MACD line sits below Signal line (negative histogram), confirming downward momentum.';
    },
  },
  'Stoch %K': {
    desc: 'Stochastic Oscillator (14, 3) compares the current closing price to the 14-period high-low range.',
    strategy: 'Under 20 is oversold; over 80 is overbought.',
    context: (val) => {
      const v = parseFloat(val);
      if (Number.isNaN(v)) return 'Insufficient candle history.';
      if (v < 20) return `Stoch %K at ${v.toFixed(1)}% — trading near the lower boundary of the 14-bar range.`;
      if (v > 80) return `Stoch %K at ${v.toFixed(1)}% — trading near the upper boundary of the 14-bar range.`;
      return `Stoch %K at ${v.toFixed(1)}% — mid-range price action.`;
    },
  },
  'CCI (20)': {
    desc: 'Commodity Channel Index (20) measures typical price deviation from its 20-period simple moving average.',
    strategy: 'Above +100 signals strong upside / overbought extension; below -100 signals oversold extension.',
    context: (val) => {
      const v = parseFloat(val);
      if (Number.isNaN(v)) return 'Insufficient candle history.';
      if (v > 100) return `CCI(20) at +${v.toFixed(0)} — extended above +100 threshold.`;
      if (v < -100) return `CCI(20) at ${v.toFixed(0)} — extended below -100 threshold.`;
      return `CCI(20) at ${v.toFixed(0)} — trading within normal ±100 channel.`;
    },
  },
  'ADX (14)': {
    desc: "Wilder's Average Directional Index (14) quantifies trend strength alongside +DI and -DI directional movement.",
    strategy: 'ADX > 25 confirms an active directional trend; ADX <= 25 signals range-bound consolidation.',
    context: (val) => {
      const v = parseFloat(val);
      if (Number.isNaN(v)) return 'Requires at least 29 candles for Wilder ADX(14).';
      if (v > 25) return `ADX(14) is ${v.toFixed(1)} (> 25) — strong active trend environment.`;
      return `ADX(14) is ${v.toFixed(1)} (<= 25) — low directional trend strength / consolidation.`;
    },
  },
  'MFI (14)': {
    desc: 'Money Flow Index (14) is volume-weighted RSI measuring capital inflow vs outflow over 14 bars.',
    strategy: 'MFI < 20 suggests oversold volume exhaustion; MFI > 80 suggests overbought volume climax.',
    context: (val) => {
      const v = parseFloat(val);
      if (Number.isNaN(v)) return 'Insufficient candle history.';
      if (v < 20) return `MFI(14) is ${v.toFixed(2)} — oversold volume regime.`;
      if (v > 80) return `MFI(14) is ${v.toFixed(2)} — overbought volume regime.`;
      return `MFI(14) is ${v.toFixed(2)} — balanced money flow.`;
    },
  },
  'Williams %R': {
    desc: 'Williams Percent Range (14) measures close location relative to the 14-bar high-low range on a -100 to 0 scale.',
    strategy: 'Below -80 is oversold; above -20 is overbought.',
    context: (val) => {
      const v = parseFloat(val);
      if (Number.isNaN(v)) return 'Insufficient candle history.';
      if (v < -80) return `Williams %R is ${v.toFixed(2)} — oversold territory (< -80).`;
      if (v > -20) return `Williams %R is ${v.toFixed(2)} — overbought territory (> -20).`;
      return `Williams %R is ${v.toFixed(2)} — neutral territory.`;
    },
  },
  'EMA (9)': {
    desc: 'Exponential Moving Average (9) weights recent closes heavily to track immediate momentum.',
    strategy: 'Bullish above EMA(9); bearish below.',
    context: (raw, price) =>
      raw === null ? 'Insufficient data.' : price > raw ? 'Price is trading above EMA(9).' : 'Price is trading below EMA(9).',
  },
  'SMA (9)': {
    desc: 'Simple Moving Average (9) calculates the unweighted mean of the last 9 closes.',
    strategy: 'Short-term trend filter.',
    context: (raw, price) =>
      raw === null ? 'Insufficient data.' : price > raw ? 'Price is above SMA(9).' : 'Price is below SMA(9).',
  },
  'EMA (21)': {
    desc: 'Exponential Moving Average (21) serves as a primary dynamic pullback baseline.',
    strategy: 'Dynamic support in uptrends and resistance in downtrends.',
    context: (raw, price) =>
      raw === null ? 'Insufficient data.' : price > raw ? 'Price holds above EMA(21).' : 'Price trades below EMA(21).',
  },
  'SMA (21)': {
    desc: 'Simple Moving Average (21) tracks intermediate trend structure.',
    strategy: 'Baseline mean reversion and trend confirmation.',
    context: (raw, price) =>
      raw === null ? 'Insufficient data.' : price > raw ? 'Price sits above SMA(21).' : 'Price sits below SMA(21).',
  },
  'EMA (50)': {
    desc: 'Exponential Moving Average (50) defines medium-term structural trend direction.',
    strategy: 'Institutional swing support/resistance boundary.',
    context: (raw, price) =>
      raw === null ? 'Insufficient data.' : price > raw ? 'Price holds above EMA(50).' : 'Price trades below EMA(50).',
  },
  'SMA (50)': {
    desc: 'Simple Moving Average (50) is widely tracked for structural swing health.',
    strategy: ' Sustained closes above SMA(50) favor long setups.',
    context: (raw, price) =>
      raw === null ? 'Insufficient data.' : price > raw ? 'Price is above SMA(50).' : 'Price is below SMA(50).',
  },
  'EMA (200)': {
    desc: 'Exponential Moving Average (200) defines long-horizon macro trend bias.',
    strategy: 'Requires >= 200 candles. Above EMA(200) indicates macro bullish regime.',
    context: (raw, price) =>
      raw === null
        ? 'Insufficient data (fewer than 200 candles available for this asset/timeframe).'
        : price > raw
        ? 'Price is above EMA(200) — macro bullish structure.'
        : 'Price is below EMA(200) — macro bearish structure.',
  },
  'SMA (200)': {
    desc: 'Simple Moving Average (200) is the classic long-term macro benchmark.',
    strategy: 'Requires >= 200 candles. Tracks long-cycle regime.',
    context: (raw, price) =>
      raw === null
        ? 'Insufficient data (fewer than 200 candles available for this asset/timeframe).'
        : price > raw
        ? 'Price sits above SMA(200).'
        : 'Price sits below SMA(200).',
  },
  SuperTrend: {
    desc: 'SuperTrend (10, 3) uses Wilder ATR(10) × 3 bands to track structural trend direction and trailing stops.',
    strategy: 'Bullish when SuperTrend flips below price (direction +1); Bearish when above price (direction -1).',
    context: (val) =>
      val === 'Insufficient data'
        ? 'Insufficient candle history.'
        : `SuperTrend(10,3) trailing level is ${val}.`,
  },
  VWAP: {
    desc: 'Rolling 50-bar Volume Weighted Average Price weights typical price (H+L+C)/3 by traded volume.',
    strategy: 'Trading above VWAP signals buyer control; below VWAP signals seller control.',
    context: (val) => (val === 'Insufficient data' ? 'Insufficient data.' : `Rolling VWAP sits at ${val}.`),
  },
  'Parabolic SAR': {
    desc: 'Parabolic Stop and Reverse (0.02, 0.20) trails price acceleration to spot trend exhaustion.',
    strategy: 'SAR below price = bullish uptrend; SAR above price = bearish downtrend.',
    context: (val) => (val === 'Insufficient data' ? 'Insufficient data.' : `Parabolic SAR level is ${val}.`),
  },
  'Ichimoku Tenkan-sen': {
    desc: 'Conversion Line — 9-period (Highest High + Lowest Low) / 2 midpoint.',
    strategy: 'Tracks short-term equilibrium.',
    context: (val) => `9-bar structural midpoint: ${val}.`,
  },
  'Ichimoku Kijun-sen': {
    desc: 'Base Line — 26-period (Highest High + Lowest Low) / 2 midpoint.',
    strategy: 'Acts as medium-term magnet and trailing stop reference.',
    context: (val) => `26-bar structural midpoint: ${val}.`,
  },
  'Ichimoku Cloud Signal': {
    desc: 'Compares Tenkan-sen (9), Kijun-sen (26), and Senkou Span A/B (52) cloud structure.',
    strategy: 'Bullish when Tenkan > Kijun and price holds above cloud.',
    context: (val) =>
      val === 'Insufficient data'
        ? 'Requires at least 26–52 candles.'
        : val.includes('>')
        ? 'Tenkan-sen holds above Kijun-sen (bullish crossover).'
        : 'Tenkan-sen sits below Kijun-sen (bearish crossover).',
  },
  'On-Balance Volume': {
    desc: 'Cumulative volume indicator adding volume on up-closes and subtracting volume on down-closes.',
    strategy: 'Rising OBV confirms volume participation behind upward price moves.',
    context: (val) => `Cumulative OBV across loaded candles: ${val}.`,
  },
  'Pivot Points': {
    desc: 'Classic Floor Pivot Points computed strictly from the latest closed OHLC candle.',
    strategy: 'Price above Pivot (P) favors testing R1/R2; below P favors testing S1/S2.',
    context: (val) => (val === 'Insufficient data' ? 'Insufficient data.' : `Closed-bar levels — ${val}`),
  },
  'Bollinger (20,2)': {
    desc: '20-period SMA ± 2 standard deviations measuring volatility compression (Squeeze) and expansion.',
    strategy: 'Bandwidth < 2.5% indicates a tight volatility squeeze; > 6.5% indicates wide expansion.',
    context: (val) => `Current Bollinger regime: ${val}.`,
  },
  'ATR (14)': {
    desc: "Wilder's 14-period Average True Range measuring absolute and percentage bar volatility.",
    strategy: 'Used for position sizing and stop-loss placement (e.g., 2 × ATR).',
    context: (val) => `Current Wilder ATR(14): ${val}.`,
  },
  'Historical Vol.': {
    desc: '20-candle standard deviation of logarithmic close-to-close returns.',
    strategy: 'Quantifies realized per-bar return dispersion.',
    context: (val) => `20-bar realized log-return volatility: ${val}.`,
  },
  'Chaikin Volatility': {
    desc: '10-period rate of change of the 10-period EMA of High-Low bar range.',
    strategy: 'Positive values indicate expanding High-Low ranges; negative values indicate range contraction.',
    context: (val) => `Chaikin High-Low range expansion rate: ${val}.`,
  },
  'Stochastic RSI': {
    desc: 'Stochastic RSI (14, 14, 3, 3) measures RSI(14) relative to its own 14-bar high-low window.',
    strategy: '%K < 20 is oversold; %K > 80 is overbought.',
    context: (val) => `Current Stochastic RSI reading: ${val}.`,
  },
  'Chaikin Money Flow': {
    desc: '20-period volume-weighted close location value measuring accumulation (> +0.05) vs distribution (< -0.05).',
    strategy: 'Sustained positive CMF signals net buying pressure.',
    context: (val) => `20-bar CMF reading: ${val}.`,
  },
};

const IndicatorsTab = ({ coin, timeframe, analysis }) => {
  const [signalFilter, setSignalFilter] = useState('ALL');
  const [searchText, setSearchText] = useState('');
  const [openDrawer, setOpenDrawer] = useState(null);
  const [volThreshold, setVolThreshold] = useState(4.0);
  const [flashUpdate, setFlashUpdate] = useState(false);

  useEffect(() => {
    if (analysis?.lastTime) {
      setFlashUpdate(true);
      const timer = setTimeout(() => setFlashUpdate(false), 650);
      return () => clearTimeout(timer);
    }
  }, [analysis?.lastTime, coin?.symbol]);

  const toggleDrawer = (name) => {
    setOpenDrawer((prev) => (prev === name ? null : name));
  };

  const getSignalCategory = (action) => {
    if (!action || action === 'Unavailable') return 'NEUTRAL';
    const act = action.toLowerCase();
    if (
      act.includes('buy') ||
      act.includes('bullish') ||
      act.includes('oversold') ||
      act.includes('strong trend (+di)') ||
      act.includes('tenkan > kijun')
    ) {
      return 'BULLISH';
    }
    if (
      act.includes('sell') ||
      act.includes('bearish') ||
      act.includes('overbought') ||
      act.includes('strong trend (-di)') ||
      act.includes('tenkan < kijun')
    ) {
      return 'BEARISH';
    }
    return 'NEUTRAL';
  };

  const actionColor = (a) => {
    if (!a || a === 'Unavailable') return 'rgba(255,255,255,0.35)';
    const cat = getSignalCategory(a);
    if (cat === 'BULLISH') return NEON_GREEN;
    if (cat === 'BEARISH') return NEON_RED;
    return AMBER;
  };

  const livePrice = coin?.price || analysis?.price || 0;

  // ── 1. Real Moving Averages ──
  const rawMas = [
    { p: 'EMA (9)', raw: analysis?.ema9 ?? null, t: 'EMA' },
    { p: 'SMA (9)', raw: analysis?.sma9 ?? null, t: 'SMA' },
    { p: 'EMA (21)', raw: analysis?.ema21 ?? null, t: 'EMA' },
    { p: 'SMA (21)', raw: analysis?.sma21 ?? null, t: 'SMA' },
    { p: 'EMA (50)', raw: analysis?.ema50 ?? null, t: 'EMA' },
    { p: 'SMA (50)', raw: analysis?.sma50 ?? null, t: 'SMA' },
    { p: 'EMA (200)', raw: analysis?.ema200 ?? null, t: 'EMA' },
    { p: 'SMA (200)', raw: analysis?.sma200 ?? null, t: 'SMA' },
  ];

  const mas = rawMas.map((m) => ({
    ...m,
    display: m.raw !== null ? fmtPrice(m.raw) : 'Insufficient data',
    act: m.raw === null ? 'Unavailable' : livePrice > m.raw ? 'Buy' : 'Sell',
  }));

  // ── 2. Real Oscillators ──
  const rsi = analysis?.rsi14 ?? null;
  const stochRsiK = analysis?.stochRsi?.k ?? null;
  const stochRsiD = analysis?.stochRsi?.d ?? null;
  const macdLine = analysis?.macd?.macd ?? null;
  const macdHist = analysis?.macd?.histogram ?? null;
  const stochK = analysis?.stoch?.k ?? null;
  const cci = analysis?.cci20 ?? null;
  const cmf = analysis?.cmf20 ?? null;
  const adxVal = analysis?.adx14?.adx ?? null;
  const plusDI = analysis?.adx14?.plusDI ?? null;
  const minusDI = analysis?.adx14?.minusDI ?? null;
  const mfi = analysis?.mfi14 ?? null;
  const williamsR = analysis?.williamsR ?? null;

  const oscillators = [
    {
      l: 'RSI (14)',
      num: rsi,
      v: rsi !== null ? rsi.toFixed(2) : 'Insufficient data',
      a:
        rsi === null
          ? 'Unavailable'
          : rsi < 30
          ? 'Oversold (Buy)'
          : rsi > 70
          ? 'Overbought (Sell)'
          : 'Neutral',
    },
    {
      l: 'Stochastic RSI',
      num: stochRsiK,
      v:
        stochRsiK !== null
          ? `%K: ${stochRsiK.toFixed(1)} / %D: ${stochRsiD !== null ? stochRsiD.toFixed(1) : '—'}`
          : 'Insufficient data',
      a:
        stochRsiK === null
          ? 'Unavailable'
          : stochRsiK < 20
          ? 'Oversold (Buy)'
          : stochRsiK > 80
          ? 'Overbought (Sell)'
          : 'Neutral',
    },
    {
      l: 'MACD (12,26)',
      num: macdHist,
      v:
        macdLine !== null && macdHist !== null
          ? `${fmtPrice(macdLine)} (Hist: ${macdHist >= 0 ? '+' : ''}${fmtPrice(macdHist)})`
          : 'Insufficient data',
      a:
        macdHist === null
          ? 'Unavailable'
          : macdHist > 0
          ? 'Bullish'
          : macdHist < 0
          ? 'Bearish'
          : 'Neutral',
    },
    {
      l: 'Stoch %K',
      num: stochK,
      v: stochK !== null ? `${stochK.toFixed(1)}%` : 'Insufficient data',
      a:
        stochK === null
          ? 'Unavailable'
          : stochK < 20
          ? 'Oversold (Buy)'
          : stochK > 80
          ? 'Overbought (Sell)'
          : 'Neutral',
    },
    {
      l: 'CCI (20)',
      num: cci,
      v: cci !== null ? `${cci > 0 ? '+' : ''}${cci.toFixed(0)}` : 'Insufficient data',
      a:
        cci === null
          ? 'Unavailable'
          : cci < -100
          ? 'Oversold (Buy)'
          : cci > 100
          ? 'Overbought (Sell)'
          : 'Neutral',
    },
    {
      l: 'Chaikin Money Flow',
      num: cmf,
      v: cmf !== null ? `${cmf >= 0 ? '+' : ''}${cmf.toFixed(3)}` : 'Insufficient data',
      a:
        cmf === null
          ? 'Unavailable'
          : cmf > 0.05
          ? 'Bullish'
          : cmf < -0.05
          ? 'Bearish'
          : 'Neutral',
    },
    {
      l: 'ADX (14)',
      num: adxVal,
      v:
        adxVal !== null
          ? `${adxVal.toFixed(1)} (+DI ${plusDI?.toFixed(0) ?? '—'} / -DI ${minusDI?.toFixed(0) ?? '—'})`
          : 'Insufficient data',
      a:
        adxVal === null
          ? 'Unavailable'
          : adxVal > 25
          ? plusDI >= minusDI
            ? 'Strong Trend (+DI)'
            : 'Strong Trend (-DI)'
          : 'Weak Trend',
    },
    {
      l: 'MFI (14)',
      num: mfi,
      v: mfi !== null ? mfi.toFixed(2) : 'Insufficient data',
      a:
        mfi === null
          ? 'Unavailable'
          : mfi < 20
          ? 'Oversold (Buy)'
          : mfi > 80
          ? 'Overbought (Sell)'
          : 'Neutral',
    },
    {
      l: 'Williams %R',
      num: williamsR,
      v: williamsR !== null ? williamsR.toFixed(2) : 'Insufficient data',
      a:
        williamsR === null
          ? 'Unavailable'
          : williamsR < -80
          ? 'Oversold (Buy)'
          : williamsR > -20
          ? 'Overbought (Sell)'
          : 'Neutral',
    },
  ];

  // ── 3. Real Trend & Ichimoku Indicators ──
  const stVal = analysis?.supertrend?.value ?? null;
  const stDir = analysis?.supertrend?.direction ?? null;
  const vwap = analysis?.vwap ?? null;
  const sar = analysis?.parabolicSar ?? null;
  const tenkan = analysis?.ichimoku?.tenkan ?? null;
  const kijun = analysis?.ichimoku?.kijun ?? null;
  const senkouA = analysis?.ichimoku?.senkouA ?? null;
  const senkouB = analysis?.ichimoku?.senkouB ?? null;
  const obv = analysis?.obv ?? null;
  const pivots = analysis?.pivots ?? null;

  const trendIndicators = [
    {
      l: 'SuperTrend',
      v: stVal !== null ? fmtPrice(stVal) : 'Insufficient data',
      a: stDir === null ? 'Unavailable' : stDir === 1 ? 'Bullish' : 'Bearish',
    },
    {
      l: 'VWAP',
      v: vwap !== null ? fmtPrice(vwap) : 'Insufficient data',
      a: vwap === null ? 'Unavailable' : livePrice >= vwap ? 'Bullish' : 'Bearish',
    },
    {
      l: 'Parabolic SAR',
      v: sar !== null ? fmtPrice(sar) : 'Insufficient data',
      a: sar === null ? 'Unavailable' : livePrice >= sar ? 'Bullish' : 'Bearish',
    },
    {
      l: 'Ichimoku Tenkan-sen',
      v: tenkan !== null ? fmtPrice(tenkan) : 'Insufficient data',
      a: tenkan === null ? 'Unavailable' : 'Neutral',
    },
    {
      l: 'Ichimoku Kijun-sen',
      v: kijun !== null ? fmtPrice(kijun) : 'Insufficient data',
      a: kijun === null ? 'Unavailable' : 'Neutral',
    },
    {
      l: 'Ichimoku Cloud Signal',
      v:
        tenkan !== null && kijun !== null
          ? `${tenkan >= kijun ? 'Tenkan > Kijun' : 'Tenkan < Kijun'}${
              senkouA !== null && senkouB !== null
                ? ` • Cloud ${fmtPrice(Math.min(senkouA, senkouB))}–${fmtPrice(Math.max(senkouA, senkouB))}`
                : ''
            }`
          : 'Insufficient data',
      a:
        tenkan === null || kijun === null
          ? 'Unavailable'
          : tenkan > kijun
          ? 'Bullish'
          : tenkan < kijun
          ? 'Bearish'
          : 'Neutral',
    },
    {
      l: 'On-Balance Volume',
      v: formatObvValue(obv),
      a: obv === null ? 'Unavailable' : obv >= 0 ? 'Bullish' : 'Bearish',
    },
    {
      l: 'Pivot Points',
      v: pivots
        ? `P: ${fmtPrice(pivots.pivot)} / S1: ${fmtPrice(pivots.s1)} / R1: ${fmtPrice(pivots.r1)}`
        : 'Insufficient data',
      a: pivots === null ? 'Unavailable' : livePrice >= pivots.pivot ? 'Bullish' : 'Bearish',
    },
  ];

  // ── 4. Real Volatility Indicators ──
  const bbState = analysis?.bollinger?.state ?? null;
  const bbWidth = analysis?.bollinger?.bandwidthPct ?? null;
  const atr14 = analysis?.atr14 ?? null;
  const atrPct = analysis?.atrPct ?? null;
  const histVol = analysis?.historicalVolatility ?? null;
  const chaikinVol = analysis?.chaikinVolatility ?? null;

  const volatility = [
    {
      l: 'Bollinger (20,2)',
      v:
        bbState !== null && bbWidth !== null
          ? `${bbState} (${bbWidth.toFixed(2)}%)`
          : 'Insufficient data',
      c: bbState === 'Squeeze' ? AMBER : bbState === 'Expansion' ? NEON_GREEN : '#f8fafc',
    },
    {
      l: 'ATR (14)',
      v:
        atr14 !== null && atrPct !== null
          ? `${fmtPrice(atr14)} (${atrPct.toFixed(2)}%)`
          : 'Insufficient data',
      c: '#f8fafc',
    },
    {
      l: 'Historical Vol.',
      v: histVol !== null ? `${histVol.toFixed(2)}%` : 'Insufficient data',
      c: histVol !== null && histVol > volThreshold ? NEON_RED : NEON_GREEN,
    },
    {
      l: 'Chaikin Volatility',
      v:
        chaikinVol !== null
          ? `${chaikinVol >= 0 ? '+' : ''}${chaikinVol.toFixed(2)}%`
          : 'Insufficient data',
      c: chaikinVol !== null && Math.abs(chaikinVol) > 15 ? NEON_RED : NEON_CYAN,
    },
  ];

  // Moving Average Summary
  const validMas = mas.filter((m) => m.raw !== null);
  const maBuy = validMas.filter((m) => m.act === 'Buy').length;
  const maSell = validMas.filter((m) => m.act === 'Sell').length;
  const maRecommendation =
    validMas.length === 0
      ? 'UNAVAILABLE'
      : maBuy === maSell
      ? 'NEUTRAL'
      : maBuy > maSell
      ? maBuy >= Math.ceil(validMas.length * 0.75)
        ? 'STRONG BUY'
        : 'BUY'
      : maSell >= Math.ceil(validMas.length * 0.75)
      ? 'STRONG SELL'
      : 'SELL';
  const maColor =
    maRecommendation === 'NEUTRAL' || maRecommendation === 'UNAVAILABLE'
      ? AMBER
      : maRecommendation.includes('BUY')
      ? NEON_GREEN
      : NEON_RED;

  // Oscillator Summary
  let oscBuy = 0;
  let oscSell = 0;
  let oscNeu = 0;
  oscillators.forEach((o) => {
    if (o.num === null) return;
    const cat = getSignalCategory(o.a);
    if (cat === 'BULLISH') oscBuy++;
    else if (cat === 'BEARISH') oscSell++;
    else oscNeu++;
  });
  const oscActiveCount = Math.max(1, oscBuy + oscSell + oscNeu);
  const oscRecommendation = oscBuy > oscSell ? 'BUY' : oscSell > oscBuy ? 'SELL' : 'NEUTRAL';
  const oscColor =
    oscRecommendation === 'BUY' ? NEON_GREEN : oscRecommendation === 'SELL' ? NEON_RED : AMBER;

  // Overall Summary from verified taEngine summary
  const totalBuy = analysis?.summary?.buy ?? maBuy + oscBuy;
  const totalSell = analysis?.summary?.sell ?? maSell + oscSell;
  const overallRec = analysis?.summary?.signal
    ? analysis.summary.signal.toUpperCase()
    : 'UNAVAILABLE';
  const overallColor = overallRec.includes('BUY')
    ? NEON_GREEN
    : overallRec.includes('SELL')
    ? NEON_RED
    : AMBER;

  const allDirectional = [
    ...mas.map((m) => ({ name: m.p, act: m.act })),
    ...oscillators.map((o) => ({ name: o.l, act: o.a })),
    ...trendIndicators.map((t) => ({ name: t.l, act: t.a })),
  ];
  const countBullish = allDirectional.filter(
    (item) => getSignalCategory(item.act) === 'BULLISH'
  ).length;
  const countBearish = allDirectional.filter(
    (item) => getSignalCategory(item.act) === 'BEARISH'
  ).length;
  const countNeutral = allDirectional.filter(
    (item) => getSignalCategory(item.act) === 'NEUTRAL'
  ).length;

  const getBiasExplanation = (rec) => {
    switch (rec) {
      case 'STRONG BUY':
        return 'Majority of verified OHLCV moving averages and oscillators align upward.';
      case 'BUY':
        return 'Constructive net indicator score across moving average and oscillator checks.';
      case 'SELL':
        return 'Price sits below key moving averages with negative oscillator momentum.';
      case 'STRONG SELL':
        return 'Broad bearish alignment across short- and long-window OHLCV indicators.';
      default:
        return 'Balanced or consolidating readings across short- and long-period indicators.';
    }
  };

  const filterIndicator = (name, action) => {
    if (searchText && !name.toLowerCase().includes(searchText.toLowerCase())) return false;
    if (signalFilter !== 'ALL') {
      const cat = getSignalCategory(action);
      if (cat !== signalFilter) return false;
    }
    return true;
  };

  const filteredMas = mas.filter((m) => filterIndicator(m.p, m.act));
  const filteredOscillators = oscillators.filter((o) => filterIndicator(o.l, o.a));
  const filteredTrend = trendIndicators.filter((t) => filterIndicator(t.l, t.a));
  const filteredVolatility = volatility.filter(
    (v) => !searchText || v.l.toLowerCase().includes(searchText.toLowerCase())
  );

  const maRatio = validMas.length > 0 ? maBuy / validMas.length : 0.5;
  const maAngle = maRatio * 180 - 90;

  const pctBuy = (oscBuy / oscActiveCount) * 100;
  const pctNeu = (oscNeu / oscActiveCount) * 100;
  const pctSell = (oscSell / oscActiveCount) * 100;

  const renderOscillatorSlider = (osc) => {
    if (osc.num === null || osc.num === undefined || Number.isNaN(osc.num)) return null;
    const valNum = osc.num;
    const label = osc.l;

    if (label === 'Stochastic RSI' || label === 'Stoch %K' || label === 'MFI (14)') {
      const clamped = Math.min(Math.max(valNum, 0), 100);
      const col = clamped > 80 ? NEON_RED : clamped < 20 ? NEON_GREEN : AMBER;
      return (
        <Box sx={{ width: '100%', mt: 0.75, mb: 0.25, px: 1 }}>
          <Box sx={{ height: '4px', borderRadius: '2px', background: 'rgba(255,255,255,0.06)', position: 'relative', width: '100%' }}>
            <Box sx={{ position: 'absolute', left: 0, width: '20%', height: '100%', bgcolor: 'rgba(57,255,20,0.15)', borderRadius: '2px 0 0 2px' }} />
            <Box sx={{ position: 'absolute', right: 0, width: '20%', height: '100%', bgcolor: 'rgba(255,85,85,0.15)', borderRadius: '0 2px 2px 0' }} />
            <Box
              sx={{
                position: 'absolute',
                top: '-3px',
                width: '10px',
                height: '10px',
                bgcolor: '#f8fafc',
                border: `1px solid ${col}`,
                borderRadius: '50%',
                left: `calc(${clamped}% - 5px)`,
                boxShadow: `0 0 6px ${col}`,
                transition: 'left 0.5s ease-out',
              }}
            />
          </Box>
        </Box>
      );
    }

    if (label === 'RSI (14)') {
      const clamped = Math.min(Math.max(valNum, 0), 100);
      const col = clamped > 70 ? NEON_RED : clamped < 30 ? NEON_GREEN : AMBER;
      return (
        <Box sx={{ width: '100%', mt: 0.75, mb: 0.25, px: 1 }}>
          <Box sx={{ height: '4px', borderRadius: '2px', background: 'rgba(255,255,255,0.06)', position: 'relative', width: '100%' }}>
            <Box sx={{ position: 'absolute', left: 0, width: '30%', height: '100%', bgcolor: 'rgba(57,255,20,0.15)', borderRadius: '2px 0 0 2px' }} />
            <Box sx={{ position: 'absolute', right: 0, width: '30%', height: '100%', bgcolor: 'rgba(255,85,85,0.15)', borderRadius: '0 2px 2px 0' }} />
            <Box
              sx={{
                position: 'absolute',
                top: '-3px',
                width: '10px',
                height: '10px',
                bgcolor: '#f8fafc',
                border: `2px solid ${col}`,
                borderRadius: '50%',
                left: `calc(${clamped}% - 5px)`,
                boxShadow: `0 0 6px ${col}`,
                transition: 'left 0.5s ease-out',
              }}
            />
          </Box>
        </Box>
      );
    }

    if (label === 'Chaikin Money Flow') {
      const cmfPct = Math.min(Math.max(((valNum + 0.4) / 0.8) * 100, 0), 100);
      const col = valNum > 0.05 ? NEON_GREEN : valNum < -0.05 ? NEON_RED : AMBER;
      return (
        <Box sx={{ width: '100%', mt: 0.75, mb: 0.25, px: 1 }}>
          <Box sx={{ height: '4px', borderRadius: '2px', background: 'rgba(255,255,255,0.06)', position: 'relative', width: '100%' }}>
            <Box sx={{ position: 'absolute', left: 0, width: '40%', height: '100%', bgcolor: 'rgba(255,85,85,0.15)', borderRadius: '2px 0 0 2px' }} />
            <Box sx={{ position: 'absolute', right: 0, width: '40%', height: '100%', bgcolor: 'rgba(57,255,20,0.15)', borderRadius: '0 2px 2px 0' }} />
            <Box
              sx={{
                position: 'absolute',
                top: '-3px',
                width: '10px',
                height: '10px',
                bgcolor: '#f8fafc',
                border: `1px solid ${col}`,
                borderRadius: '50%',
                left: `calc(${cmfPct}% - 5px)`,
                boxShadow: `0 0 6px ${col}`,
                transition: 'left 0.5s ease-out',
              }}
            />
          </Box>
        </Box>
      );
    }

    if (label === 'Williams %R') {
      const adjusted = Math.min(Math.max(100 + valNum, 0), 100);
      const col = valNum > -20 ? NEON_RED : valNum < -80 ? NEON_GREEN : AMBER;
      return (
        <Box sx={{ width: '100%', mt: 0.75, mb: 0.25, px: 1 }}>
          <Box sx={{ height: '4px', borderRadius: '2px', background: 'rgba(255,255,255,0.06)', position: 'relative', width: '100%' }}>
            <Box sx={{ position: 'absolute', left: 0, width: '20%', height: '100%', bgcolor: 'rgba(57,255,20,0.15)', borderRadius: '2px 0 0 2px' }} />
            <Box sx={{ position: 'absolute', right: 0, width: '20%', height: '100%', bgcolor: 'rgba(255,85,85,0.15)', borderRadius: '0 2px 2px 0' }} />
            <Box
              sx={{
                position: 'absolute',
                top: '-3px',
                width: '10px',
                height: '10px',
                bgcolor: '#f8fafc',
                border: `1px solid ${col}`,
                borderRadius: '50%',
                left: `calc(${adjusted}% - 5px)`,
                boxShadow: `0 0 6px ${col}`,
                transition: 'left 0.5s ease-out',
              }}
            />
          </Box>
        </Box>
      );
    }

    if (label === 'CCI (20)') {
      const cciPct = Math.min(Math.max(((valNum + 200) / 400) * 100, 0), 100);
      const col = valNum > 100 ? NEON_RED : valNum < -100 ? NEON_GREEN : AMBER;
      return (
        <Box sx={{ width: '100%', mt: 0.75, mb: 0.25, px: 1 }}>
          <Box sx={{ height: '4px', borderRadius: '2px', background: 'rgba(255,255,255,0.06)', position: 'relative', width: '100%' }}>
            <Box sx={{ position: 'absolute', left: 0, width: '25%', height: '100%', bgcolor: 'rgba(57,255,20,0.15)', borderRadius: '2px 0 0 2px' }} />
            <Box sx={{ position: 'absolute', right: 0, width: '25%', height: '100%', bgcolor: 'rgba(255,85,85,0.15)', borderRadius: '0 2px 2px 0' }} />
            <Box
              sx={{
                position: 'absolute',
                top: '-3px',
                width: '10px',
                height: '10px',
                bgcolor: '#f8fafc',
                border: `1px solid ${col}`,
                borderRadius: '50%',
                left: `calc(${cciPct}% - 5px)`,
                boxShadow: `0 0 6px ${col}`,
                transition: 'left 0.5s ease-out',
              }}
            />
          </Box>
        </Box>
      );
    }

    if (label === 'ADX (14)') {
      const blocksCount = Math.min(Math.max(Math.round(valNum / 10), 1), 10);
      const isStrong = valNum > 25;
      return (
        <Box sx={{ width: '100%', mt: 0.75, mb: 0.25, px: 1, display: 'flex', gap: '3px', height: '4px' }}>
          {[...Array(10)].map((_, idx) => (
            <Box
              key={idx}
              sx={{
                flex: 1,
                height: '100%',
                borderRadius: '1px',
                bgcolor:
                  idx < blocksCount
                    ? isStrong
                      ? NEON_CYAN
                      : 'rgba(255,255,255,0.35)'
                    : 'rgba(255,255,255,0.06)',
                boxShadow: idx < blocksCount && isStrong ? `0 0 4px ${NEON_CYAN}` : 'none',
                transition: 'all 0.4s ease',
              }}
            />
          ))}
        </Box>
      );
    }

    if (label === 'MACD (12,26)') {
      const isBull = valNum >= 0;
      return (
        <Box sx={{ width: '100%', mt: 0.75, mb: 0.25, px: 1, display: 'flex', alignItems: 'center', height: '6px', position: 'relative' }}>
          <Box sx={{ position: 'absolute', left: 8, right: 8, height: '1px', bgcolor: 'rgba(255,255,255,0.06)' }} />
          <Box sx={{ position: 'absolute', left: '50%', width: '1px', height: '6px', bgcolor: 'rgba(255,255,255,0.2)', transform: 'translateX(-50%)' }} />
          <Box
            sx={{
              position: 'absolute',
              left: isBull ? '50%' : 'auto',
              right: isBull ? 'auto' : '50%',
              width: '28px',
              height: '4px',
              bgcolor: isBull ? 'rgba(57, 255, 20, 0.3)' : 'rgba(255, 85, 85, 0.3)',
              border: `1px solid ${isBull ? NEON_GREEN : NEON_RED}`,
              borderRadius: '1px',
              transition: 'all 0.5s ease-out',
            }}
          />
        </Box>
      );
    }

    return null;
  };

  const currentAtrPct = atrPct ?? 0;

  return (
    <Box
      className={flashUpdate ? 'cell-flash-active' : ''}
      sx={{ display: 'flex', flexDirection: 'column', gap: 3, width: '100%' }}
    >
      {/* ── INTERACTIVE SIGNAL SEARCH, FILTER & LIVE CANDLE BADGE BAR ── */}
      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          gap: 1.5,
          alignItems: 'center',
          justifyContent: 'space-between',
          p: 2,
          borderRadius: '12px',
          bgcolor: 'rgba(10, 14, 23, 0.4)',
          border: '1px solid rgba(255, 255, 255, 0.04)',
        }}
      >
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
          {[
            { id: 'ALL', label: 'ALL INDICATORS', count: allDirectional.length, color: NEON_CYAN },
            { id: 'BULLISH', label: 'BULLISH', count: countBullish, color: NEON_GREEN },
            { id: 'BEARISH', label: 'BEARISH', count: countBearish, color: NEON_RED },
            { id: 'NEUTRAL', label: 'NEUTRAL', count: countNeutral, color: AMBER },
          ].map((pill) => (
            <Button
              key={pill.id}
              onClick={() => setSignalFilter(pill.id)}
              variant="text"
              sx={{
                py: 0.5,
                px: 1.5,
                borderRadius: '8px',
                fontFamily: "'Space Grotesk', sans-serif",
                fontSize: '0.73rem',
                fontWeight: 700,
                color: signalFilter === pill.id ? '#000' : 'rgba(255,255,255,0.6)',
                bgcolor: signalFilter === pill.id ? pill.color : 'rgba(255,255,255,0.02)',
                border: `1px solid ${
                  signalFilter === pill.id ? pill.color : 'rgba(255,255,255,0.05)'
                }`,
                boxShadow: signalFilter === pill.id ? `0 0 10px ${pill.color}33` : 'none',
                transition: 'all 0.25s cubic-bezier(0.4,0,0.2,1)',
                '&:hover': {
                  bgcolor: signalFilter === pill.id ? pill.color : 'rgba(255,255,255,0.06)',
                  color: signalFilter === pill.id ? '#000' : '#f8fafc',
                },
              }}
            >
              {pill.label} ({pill.count})
            </Button>
          ))}

          {analysis?.isLiveIncomplete && (
            <Box
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 0.6,
                px: 1.2,
                py: 0.45,
                borderRadius: '99px',
                bgcolor: 'rgba(245, 158, 11, 0.08)',
                border: '1px solid rgba(245, 158, 11, 0.28)',
              }}
            >
              <Box sx={{ width: 6, height: 6, borderRadius: '50%', bgcolor: AMBER }} />
              <Typography
                sx={{
                  fontSize: '0.68rem',
                  fontWeight: 700,
                  color: AMBER,
                  fontFamily: "'Space Grotesk', sans-serif",
                }}
              >
                Live candle (incomplete) • {analysis.candleCount} bars
              </Typography>
            </Box>
          )}
        </Box>

        <TextField
          placeholder="Filter by name (e.g. RSI, EMA)..."
          variant="outlined"
          size="small"
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
          sx={{
            width: { xs: '100%', sm: '240px' },
            minWidth: 0,
            '& .MuiOutlinedInput-root': {
              height: '32px',
              bgcolor: 'rgba(0,0,0,0.2)',
              borderRadius: '7px',
              color: '#f8fafc',
              fontSize: '0.76rem',
              fontFamily: "'Space Grotesk', sans-serif",
              '& fieldset': { border: '1px solid rgba(255,255,255,0.08)' },
              '&:hover fieldset': { border: '1px solid rgba(255,255,255,0.15)' },
              '&.Mui-focused fieldset': {
                border: `1px solid ${NEON_CYAN}`,
                boxShadow: '0 0 8px rgba(0,229,255,0.15)',
              },
            },
            '& .MuiInputBase-input': { padding: '4px 8px !important', color: '#f8fafc' },
          }}
        />
      </Box>

      {/* ── TOP SUMMARY DASHBOARD ── */}
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 265px), 1fr))',
          gap: 2,
          width: '100%',
        }}
      >
        {/* Moving Averages Summary */}
        <Card className="shimmer-card" sx={glassCard}>
          <CardContent sx={{ p: 2.5, display: 'flex', flexDirection: 'column', height: '100%', justifyContent: 'space-between' }}>
            <Typography sx={{ fontSize: '0.65rem', color: 'rgba(255,255,255,0.4)', fontFamily: "'Space Grotesk',sans-serif", fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.7px', mb: 1 }}>
              Moving Averages Summary
            </Typography>
            <Box sx={{ display: 'flex', justifyContent: 'center', my: 1.5, height: '70px', position: 'relative' }}>
              <svg viewBox="0 0 100 60" style={{ width: '120px', overflow: 'visible' }}>
                <defs>
                  <linearGradient id="maGaugeGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor={NEON_RED} />
                    <stop offset="50%" stopColor={AMBER} />
                    <stop offset="100%" stopColor={NEON_GREEN} />
                  </linearGradient>
                </defs>
                <path d="M 10 50 A 40 40 0 0 1 90 50" fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth="9" strokeLinecap="round" />
                <path d="M 10 50 A 40 40 0 0 1 90 50" fill="none" stroke="url(#maGaugeGrad)" strokeWidth="9" strokeLinecap="round" />
                <line
                  x1="50"
                  y1="50"
                  x2="50"
                  y2="16"
                  stroke="#f8fafc"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  transform={`rotate(${maAngle} 50 50)`}
                  style={{ transition: 'transform 0.8s cubic-bezier(.4,0,.2,1)' }}
                />
                <circle cx="50" cy="50" r="4.5" fill="#f8fafc" />
              </svg>
            </Box>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', mt: 1 }}>
              <Typography sx={{ fontSize: '1.2rem', fontWeight: 800, color: maColor, fontFamily: "'Space Grotesk',sans-serif", letterSpacing: '0.5px' }}>
                {maRecommendation}
              </Typography>
              <Typography sx={{ fontSize: '0.72rem', fontWeight: 700, color: '#f8fafc', opacity: 0.8 }}>
                {maBuy} BUY / {maSell} SELL
              </Typography>
            </Box>
          </CardContent>
        </Card>

        {/* Oscillators Summary */}
        <Card className="shimmer-card" sx={glassCard}>
          <CardContent sx={{ p: 2.5, display: 'flex', flexDirection: 'column', height: '100%', justifyContent: 'space-between' }}>
            <Typography sx={{ fontSize: '0.65rem', color: 'rgba(255,255,255,0.4)', fontFamily: "'Space Grotesk',sans-serif", fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.7px', mb: 1 }}>
              Oscillators Summary
            </Typography>
            <Box sx={{ display: 'flex', gap: 1, my: 1.5 }}>
              <Box sx={{ flex: 1, p: 0.75, borderRadius: '6px', bgcolor: 'rgba(57,255,20,0.04)', border: '1px solid rgba(57,255,20,0.15)', textAlign: 'center' }}>
                <Typography sx={{ fontSize: '0.55rem', color: NEON_GREEN, fontWeight: 700 }}>BUY</Typography>
                <Typography sx={{ fontSize: '0.85rem', fontWeight: 800, color: NEON_GREEN }}>{oscBuy}</Typography>
              </Box>
              <Box sx={{ flex: 1, p: 0.75, borderRadius: '6px', bgcolor: 'rgba(245,158,11,0.04)', border: '1px solid rgba(245,158,11,0.15)', textAlign: 'center' }}>
                <Typography sx={{ fontSize: '0.55rem', color: AMBER, fontWeight: 700 }}>NEUT</Typography>
                <Typography sx={{ fontSize: '0.85rem', fontWeight: 800, color: AMBER }}>{oscNeu}</Typography>
              </Box>
              <Box sx={{ flex: 1, p: 0.75, borderRadius: '6px', bgcolor: 'rgba(255,85,85,0.04)', border: '1px solid rgba(255,85,85,0.15)', textAlign: 'center' }}>
                <Typography sx={{ fontSize: '0.55rem', color: NEON_RED, fontWeight: 700 }}>SELL</Typography>
                <Typography sx={{ fontSize: '0.85rem', fontWeight: 800, color: NEON_RED }}>{oscSell}</Typography>
              </Box>
            </Box>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <Typography sx={{ fontSize: '1.2rem', fontWeight: 800, color: oscColor, fontFamily: "'Space Grotesk',sans-serif", letterSpacing: '0.5px' }}>
                {oscRecommendation}
              </Typography>
              <Box sx={{ height: '6px', width: '80px', bgcolor: 'rgba(255,255,255,0.05)', borderRadius: '3px', overflow: 'hidden', display: 'flex' }}>
                {oscBuy > 0 && <Box sx={{ width: `${pctBuy}%`, height: '100%', bgcolor: NEON_GREEN }} />}
                {oscNeu > 0 && <Box sx={{ width: `${pctNeu}%`, height: '100%', bgcolor: AMBER }} />}
                {oscSell > 0 && <Box sx={{ width: `${pctSell}%`, height: '100%', bgcolor: NEON_RED }} />}
              </Box>
            </Box>
          </CardContent>
        </Card>

        {/* Overall Market Bias */}
        <Card className="shimmer-card" sx={{ ...glassCard, border: `1px solid ${overallColor}44`, boxShadow: `0 0 16px ${overallColor}11`, height: '100%' }}>
          <CardContent sx={{ p: 2.5, display: 'flex', flexDirection: 'column', height: '100%', justifyContent: 'space-between', gap: 1.5 }}>
            <Typography sx={{ fontSize: '0.65rem', color: 'rgba(255,255,255,0.4)', fontFamily: "'Space Grotesk',sans-serif", fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.7px' }}>
              Overall Market Bias
            </Typography>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
              <Box sx={{ position: 'relative', width: '64px', height: '64px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                <Box className="orbit-rotate-cw" sx={{ position: 'absolute', inset: 0, border: `1.5px dashed ${overallColor}55`, borderRadius: '50%' }} />
                <Box className="orbit-rotate-ccw" sx={{ position: 'absolute', inset: 5, border: `1px dashed ${NEON_CYAN}44`, borderRadius: '50%' }} />
                <Box
                  sx={{
                    position: 'absolute',
                    inset: 10,
                    borderRadius: '50%',
                    bgcolor: 'rgba(5, 8, 16, 0.95)',
                    border: `2px solid ${overallColor}`,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    boxShadow: `0 0 12px ${overallColor}44`,
                    zIndex: 2,
                  }}
                >
                  <Typography sx={{ fontSize: '0.8rem', fontWeight: 900, color: overallColor, fontFamily: "'Space Grotesk',sans-serif", lineHeight: 1.1 }}>
                    {totalBuy + totalSell > 0
                      ? `${((totalBuy / (totalBuy + totalSell)) * 100).toFixed(0)}%`
                      : '—'}
                  </Typography>
                  <Typography sx={{ fontSize: '0.45rem', color: 'rgba(255,255,255,0.4)', fontWeight: 800, textTransform: 'uppercase', mt: -0.2 }}>
                    Bull
                  </Typography>
                </Box>
              </Box>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
                <Box
                  sx={{
                    display: 'inline-flex',
                    px: 1.25,
                    py: 0.25,
                    borderRadius: '6px',
                    bgcolor: `${overallColor}15`,
                    border: `1px solid ${overallColor}55`,
                  }}
                >
                  <Typography sx={{ fontSize: '1rem', fontWeight: 900, color: overallColor, fontFamily: "'Space Grotesk',sans-serif", letterSpacing: '1px' }}>
                    {overallRec}
                  </Typography>
                </Box>
                <Typography sx={{ fontSize: '0.68rem', color: 'rgba(255,255,255,0.4)', mt: 0.5 }}>
                  Net Score:{' '}
                  <span style={{ color: overallColor, fontWeight: 700 }}>
                    {totalBuy - totalSell > 0 ? `+${totalBuy - totalSell}` : totalBuy - totalSell}
                  </span>{' '}
                  ({totalBuy} BUY vs {totalSell} SELL)
                </Typography>
              </Box>
            </Box>
            <Typography sx={{ fontSize: '0.72rem', color: '#f8fafc', opacity: 0.75, lineHeight: 1.4, minHeight: '36px' }}>
              {getBiasExplanation(overallRec)}
            </Typography>
            <Box sx={{ height: '4px', bgcolor: 'rgba(255,255,255,0.05)', borderRadius: '2px', overflow: 'hidden', mt: 'auto' }}>
              <Box
                sx={{
                  width: `${totalBuy + totalSell > 0 ? (totalBuy / (totalBuy + totalSell)) * 100 : 50}%`,
                  height: '100%',
                  bgcolor: overallColor,
                  borderRadius: '2px',
                  transition: 'width 0.6s ease',
                }}
              />
            </Box>
          </CardContent>
        </Card>
      </Box>

      {/* ── DETAILS GRID ── */}
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 285px), 1fr))',
          gap: 2,
          width: '100%',
        }}
      >
        {/* COLUMN 1: Moving Averages */}
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
          <Card className="shimmer-card" sx={glassCard}>
            <CardContent sx={{ p: 2.5 }}>
              <Typography sx={{ fontSize: '0.7rem', color: 'rgba(255,255,255,0.4)', fontFamily: "'Space Grotesk',sans-serif", fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.7px', mb: 2 }}>
                Moving Averages — SMA vs EMA ({timeframe})
              </Typography>
              <TableContainer sx={{ maxHeight: 440, '&::-webkit-scrollbar': { width: '4px' }, '&::-webkit-scrollbar-thumb': { bgcolor: 'rgba(57,255,20,0.2)', borderRadius: '4px' } }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      {['Period', 'Value', 'Type', 'Action'].map((h) => (
                        <TableCell
                          key={h}
                          sx={{
                            bgcolor: 'rgba(5,8,16,0.95)',
                            color: 'rgba(255,255,255,0.4)',
                            fontWeight: 700,
                            fontSize: '0.68rem',
                            borderBottom: '1px solid rgba(255,255,255,0.06)',
                            textTransform: 'uppercase',
                            letterSpacing: '0.5px',
                            py: 1,
                          }}
                        >
                          {h}
                        </TableCell>
                      ))}
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {filteredMas.map((m, i) => {
                      const isDrawerOpen = openDrawer === m.p;
                      const details = INDICATOR_DETAILS[m.p];
                      const detailContextStr = details ? details.context(m.raw, livePrice) : '';

                      return (
                        <React.Fragment key={i}>
                          <TableRow
                            onClick={() => toggleDrawer(m.p)}
                            sx={{
                              cursor: 'pointer',
                              bgcolor: isDrawerOpen ? 'rgba(255,255,255,0.02)' : 'transparent',
                              transition: 'all 0.2s ease',
                              '&:hover': { bgcolor: 'rgba(255,255,255,0.035)' },
                            }}
                          >
                            <TableCell sx={{ borderBottom: '1px solid rgba(255,255,255,0.04)', color: '#f8fafc', fontWeight: 700, fontSize: '0.78rem', fontFamily: "'Space Grotesk',sans-serif", py: 0.75 }}>
                              {m.p}
                            </TableCell>
                            <TableCell sx={{ borderBottom: '1px solid rgba(255,255,255,0.04)', color: m.raw !== null ? '#f8fafc' : 'rgba(255,255,255,0.4)', fontFamily: "'Space Grotesk',monospace,sans-serif", fontSize: '0.76rem', py: 0.75 }}>
                              {m.display}
                            </TableCell>
                            <TableCell sx={{ borderBottom: '1px solid rgba(255,255,255,0.04)', color: 'rgba(255,255,255,0.4)', fontSize: '0.73rem', py: 0.75 }}>
                              {m.t}
                            </TableCell>
                            <TableCell sx={{ borderBottom: '1px solid rgba(255,255,255,0.04)', py: 0.75 }}>
                              <Box
                                sx={{
                                  display: 'inline-flex',
                                  px: 1,
                                  py: 0.2,
                                  borderRadius: '4px',
                                  bgcolor: 'rgba(255,255,255,0.03)',
                                  border: `1px solid ${actionColor(m.act)}`,
                                }}
                              >
                                <Typography sx={{ fontWeight: 700, fontSize: '0.68rem', color: actionColor(m.act), textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                                  {m.act}
                                </Typography>
                              </Box>
                            </TableCell>
                          </TableRow>
                          <TableRow>
                            <TableCell style={{ paddingBottom: 0, paddingTop: 0, borderBottom: 'none' }} colSpan={4}>
                              <Collapse in={isDrawerOpen} timeout="auto" unmountOnExit>
                                <Box
                                  className={`indicator-drawer open ${
                                    getSignalCategory(m.act) === 'BULLISH' ? '' : 'open-bearish'
                                  }`}
                                  sx={{ mb: 1, p: 1.5 }}
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <Typography sx={{ fontSize: '0.65rem', color: 'rgba(255,255,255,0.4)', mb: 0.5, fontWeight: 700 }}>
                                    MA PROFILE
                                  </Typography>
                                  <Typography sx={{ fontSize: '0.73rem', color: '#f8fafc', mb: 1, lineHeight: 1.4 }}>
                                    {details?.desc}
                                  </Typography>
                                  <Typography sx={{ fontSize: '0.65rem', color: 'rgba(255,255,255,0.4)', mb: 0.5, fontWeight: 700 }}>
                                    TRADING STRATEGY
                                  </Typography>
                                  <Typography sx={{ fontSize: '0.73rem', color: '#f8fafc', mb: 1, lineHeight: 1.4 }}>
                                    {details?.strategy}
                                  </Typography>
                                  <Typography sx={{ fontSize: '0.73rem', color: actionColor(m.act), fontWeight: 600, lineHeight: 1.4 }}>
                                    {detailContextStr}
                                  </Typography>
                                </Box>
                              </Collapse>
                            </TableCell>
                          </TableRow>
                        </React.Fragment>
                      );
                    })}
                    {filteredMas.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={4} sx={{ py: 3, textAlign: 'center', color: 'rgba(255,255,255,0.3)', fontSize: '0.75rem', fontFamily: "'Space Grotesk',sans-serif" }}>
                          No matching indicators found
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </TableContainer>
            </CardContent>
          </Card>
        </Box>

        {/* COLUMN 2: Oscillators */}
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
          <Card className="shimmer-card" sx={glassCard}>
            <CardContent sx={{ p: 2.5 }}>
              <Typography sx={{ fontSize: '0.7rem', color: 'rgba(255,255,255,0.4)', fontFamily: "'Space Grotesk',sans-serif", fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.7px', mb: 2 }}>
                Oscillators &amp; Momentum Metrics
              </Typography>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
                {filteredOscillators.map((o, i) => {
                  const isDrawerOpen = openDrawer === o.l;
                  const details = INDICATOR_DETAILS[o.l];
                  const detailContextStr = details ? details.context(o.v) : '';

                  return (
                    <Box key={i} sx={{ display: 'flex', flexDirection: 'column' }}>
                      <Box
                        className="indicator-interactive-row"
                        onClick={() => toggleDrawer(o.l)}
                        sx={{
                          ...statRow,
                          flexDirection: 'column',
                          alignItems: 'stretch',
                          p: 1.25,
                          border: isDrawerOpen ? '1px solid rgba(255,255,255,0.12)' : '1px solid rgba(255,255,255,0.03)',
                          bgcolor: isDrawerOpen ? 'rgba(255,255,255,0.02)' : 'rgba(255,255,255,0.015)',
                        }}
                      >
                        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%', mb: 0.5, gap: 1 }}>
                          <Box sx={{ minWidth: 0 }}>
                            <Typography sx={{ fontWeight: 700, color: '#f8fafc', fontSize: '0.78rem', fontFamily: "'Space Grotesk',sans-serif" }}>
                              {o.l}
                            </Typography>
                            <Typography sx={{ color: 'rgba(255,255,255,0.45)', fontSize: '0.68rem', fontFamily: "'Space Grotesk',monospace,sans-serif" }}>
                              Value: {o.v}
                            </Typography>
                          </Box>
                          <Box sx={{ px: 1.1, py: 0.25, borderRadius: '5px', bgcolor: 'rgba(255,255,255,0.03)', border: `1px solid ${actionColor(o.a)}`, flexShrink: 0 }}>
                            <Typography sx={{ fontSize: '0.66rem', color: actionColor(o.a), fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                              {o.a}
                            </Typography>
                          </Box>
                        </Box>
                        {renderOscillatorSlider(o)}
                      </Box>
                      <Collapse in={isDrawerOpen} timeout="auto" unmountOnExit>
                        <Box
                          className={`indicator-drawer open ${
                            getSignalCategory(o.a) === 'BULLISH'
                              ? ''
                              : getSignalCategory(o.a) === 'BEARISH'
                              ? 'open-bearish'
                              : 'open-neutral'
                          }`}
                          sx={{ p: 1.5 }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Typography sx={{ fontSize: '0.65rem', color: 'rgba(255,255,255,0.4)', mb: 0.5, fontWeight: 700 }}>
                            OSCILLATOR PROFILE
                          </Typography>
                          <Typography sx={{ fontSize: '0.73rem', color: '#f8fafc', mb: 1, lineHeight: 1.4 }}>
                            {details?.desc}
                          </Typography>
                          <Typography sx={{ fontSize: '0.65rem', color: 'rgba(255,255,255,0.4)', mb: 0.5, fontWeight: 700 }}>
                            TRADING STRATEGY
                          </Typography>
                          <Typography sx={{ fontSize: '0.73rem', color: '#f8fafc', mb: 1, lineHeight: 1.4 }}>
                            {details?.strategy}
                          </Typography>
                          <Typography sx={{ fontSize: '0.73rem', color: actionColor(o.a), fontWeight: 600, lineHeight: 1.4 }}>
                            {detailContextStr}
                          </Typography>
                        </Box>
                      </Collapse>
                    </Box>
                  );
                })}
                {filteredOscillators.length === 0 && (
                  <Typography sx={{ py: 3, textAlign: 'center', color: 'rgba(255,255,255,0.3)', fontSize: '0.75rem', fontFamily: "'Space Grotesk',sans-serif" }}>
                    No matching indicators found
                  </Typography>
                )}
              </Box>
            </CardContent>
          </Card>
        </Box>

        {/* COLUMN 3: Trend & Volatility */}
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
          <Card className="shimmer-card" sx={glassCard}>
            <CardContent sx={{ p: 2.5 }}>
              <Typography sx={{ fontSize: '0.7rem', color: 'rgba(255,255,255,0.4)', fontFamily: "'Space Grotesk',sans-serif", fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.7px', mb: 2 }}>
                Trend &amp; Ichimoku Cloud Indicators
              </Typography>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
                {filteredTrend.map((t, i) => {
                  const isDrawerOpen = openDrawer === t.l;
                  const details = INDICATOR_DETAILS[t.l];
                  const detailContextStr = details
                    ? typeof details.context === 'function'
                      ? details.context(t.v, livePrice)
                      : details.context
                    : '';

                  return (
                    <Box key={i} sx={{ display: 'flex', flexDirection: 'column' }}>
                      <Box
                        className="indicator-interactive-row"
                        onClick={() => toggleDrawer(t.l)}
                        sx={{
                          ...statRow,
                          gap: 1,
                          border: isDrawerOpen ? '1px solid rgba(255,255,255,0.12)' : '1px solid rgba(255,255,255,0.03)',
                          bgcolor: isDrawerOpen ? 'rgba(255,255,255,0.02)' : 'rgba(255,255,255,0.015)',
                        }}
                      >
                        <Box sx={{ minWidth: 0 }}>
                          <Typography sx={{ fontWeight: 700, color: '#f8fafc', fontSize: '0.78rem', fontFamily: "'Space Grotesk',sans-serif" }}>
                            {t.l}
                          </Typography>
                          <Typography sx={{ color: 'rgba(255,255,255,0.45)', fontSize: '0.68rem', fontFamily: "'Space Grotesk',monospace,sans-serif" }}>
                            Value: {t.v}
                          </Typography>
                        </Box>
                        <Box sx={{ px: 1.1, py: 0.25, borderRadius: '5px', bgcolor: 'rgba(255,255,255,0.03)', border: `1px solid ${actionColor(t.a)}`, flexShrink: 0 }}>
                          <Typography sx={{ fontSize: '0.66rem', color: actionColor(t.a), fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.4px' }}>
                            {t.a}
                          </Typography>
                        </Box>
                      </Box>
                      <Collapse in={isDrawerOpen} timeout="auto" unmountOnExit>
                        <Box
                          className={`indicator-drawer open ${
                            getSignalCategory(t.a) === 'BULLISH'
                              ? ''
                              : getSignalCategory(t.a) === 'BEARISH'
                              ? 'open-bearish'
                              : 'open-neutral'
                          }`}
                          sx={{ p: 1.5 }}
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Typography sx={{ fontSize: '0.65rem', color: 'rgba(255,255,255,0.4)', mb: 0.5, fontWeight: 700 }}>
                            TREND ANALYSIS
                          </Typography>
                          <Typography sx={{ fontSize: '0.73rem', color: '#f8fafc', mb: 1, lineHeight: 1.4 }}>
                            {details?.desc}
                          </Typography>
                          <Typography sx={{ fontSize: '0.65rem', color: 'rgba(255,255,255,0.4)', mb: 0.5, fontWeight: 700 }}>
                            TRADING STRATEGY
                          </Typography>
                          <Typography sx={{ fontSize: '0.73rem', color: '#f8fafc', mb: 1, lineHeight: 1.4 }}>
                            {details?.strategy}
                          </Typography>
                          <Typography sx={{ fontSize: '0.73rem', color: actionColor(t.a), fontWeight: 600, lineHeight: 1.4 }}>
                            {detailContextStr}
                          </Typography>
                        </Box>
                      </Collapse>
                    </Box>
                  );
                })}
                {filteredTrend.length === 0 && (
                  <Typography sx={{ py: 3, textAlign: 'center', color: 'rgba(255,255,255,0.3)', fontSize: '0.75rem', fontFamily: "'Space Grotesk',sans-serif" }}>
                    No matching indicators found
                  </Typography>
                )}
              </Box>
            </CardContent>
          </Card>

          <Card
            className={`shimmer-card ${currentAtrPct > volThreshold ? 'vol-warning-active' : ''}`}
            sx={glassCard}
          >
            <CardContent sx={{ p: 2.5 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2 }}>
                <Typography sx={{ fontSize: '0.7rem', color: 'rgba(255,255,255,0.4)', fontFamily: "'Space Grotesk',sans-serif", fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.7px' }}>
                  Volatility Indicators
                </Typography>
                {currentAtrPct > volThreshold && (
                  <Box sx={{ px: 1, py: 0.25, borderRadius: '4px', bgcolor: 'rgba(255,85,85,0.2)', border: '1px solid #FF5555' }}>
                    <Typography sx={{ fontSize: '0.55rem', color: NEON_RED, fontWeight: 800, letterSpacing: '0.5px' }}>
                      ALERT: HIGH ATR%
                    </Typography>
                  </Box>
                )}
              </Box>
              <Box sx={{ mb: 2, p: 1.25, borderRadius: '8px', bgcolor: 'rgba(0,0,0,0.25)', border: '1px solid rgba(255,255,255,0.04)' }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
                  <Typography sx={{ fontSize: '0.62rem', color: 'rgba(255,255,255,0.4)', fontWeight: 600 }}>
                    ATR% VOLATILITY ALERT LIMIT
                  </Typography>
                  <Typography sx={{ fontSize: '0.72rem', color: NEON_CYAN, fontWeight: 700, fontFamily: "'Space Grotesk',monospace,sans-serif" }}>
                    {volThreshold.toFixed(1)}%
                  </Typography>
                </Box>
                <input
                  type="range"
                  min="1.0"
                  max="10.0"
                  step="0.5"
                  value={volThreshold}
                  onChange={(e) => setVolThreshold(parseFloat(e.target.value))}
                  style={{
                    width: '100%',
                    accentColor: NEON_CYAN,
                    cursor: 'pointer',
                    background: 'rgba(255,255,255,0.08)',
                    height: '4px',
                    borderRadius: '2px',
                    outline: 'none',
                  }}
                />
              </Box>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
                {filteredVolatility.map((v, i) => {
                  const isDrawerOpen = openDrawer === v.l;
                  const details = INDICATOR_DETAILS[v.l];
                  const detailContextStr = details ? details.context(v.v) : '';

                  return (
                    <Box key={i} sx={{ display: 'flex', flexDirection: 'column' }}>
                      <Box
                        className="indicator-interactive-row"
                        onClick={() => toggleDrawer(v.l)}
                        sx={{
                          ...statRow,
                          border: isDrawerOpen ? '1px solid rgba(255,255,255,0.1)' : '1px solid rgba(255,255,255,0.03)',
                          bgcolor: isDrawerOpen ? 'rgba(255,255,255,0.02)' : 'rgba(255,255,255,0.015)',
                        }}
                      >
                        <Typography sx={{ fontSize: '0.75rem', color: 'rgba(255,255,255,0.4)', fontWeight: 600 }}>
                          {v.l}
                        </Typography>
                        <Typography sx={{ fontWeight: 700, color: v.c, fontFamily: "'Space Grotesk',monospace,sans-serif", fontSize: '0.78rem' }}>
                          {v.v}
                        </Typography>
                      </Box>
                      <Collapse in={isDrawerOpen} timeout="auto" unmountOnExit>
                        <Box className="indicator-drawer open open-neutral" sx={{ p: 1.5 }} onClick={(e) => e.stopPropagation()}>
                          <Typography sx={{ fontSize: '0.65rem', color: 'rgba(255,255,255,0.4)', mb: 0.5, fontWeight: 700 }}>
                            VOLATILITY PROFILE
                          </Typography>
                          <Typography sx={{ fontSize: '0.73rem', color: '#f8fafc', mb: 1, lineHeight: 1.4 }}>
                            {details?.desc}
                          </Typography>
                          <Typography sx={{ fontSize: '0.65rem', color: 'rgba(255,255,255,0.4)', mb: 0.5, fontWeight: 700 }}>
                            TRADING STRATEGY
                          </Typography>
                          <Typography sx={{ fontSize: '0.73rem', color: '#f8fafc', mb: 1, lineHeight: 1.4 }}>
                            {details?.strategy}
                          </Typography>
                          <Typography sx={{ fontSize: '0.73rem', color: v.c, fontWeight: 600, lineHeight: 1.4 }}>
                            {detailContextStr}
                          </Typography>
                        </Box>
                      </Collapse>
                    </Box>
                  );
                })}
                {filteredVolatility.length === 0 && (
                  <Typography sx={{ py: 3, textAlign: 'center', color: 'rgba(255,255,255,0.3)', fontSize: '0.75rem', fontFamily: "'Space Grotesk',sans-serif" }}>
                    No matching volatility metrics found
                  </Typography>
                )}
              </Box>
            </CardContent>
          </Card>
        </Box>
      </Box>
    </Box>
  );
};

export default IndicatorsTab;
