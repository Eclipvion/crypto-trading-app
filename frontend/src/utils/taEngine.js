/**
 * Verified Technical Analysis Engine (taEngine.js)
 * Pure OHLCV mathematical indicator calculations — zero fake, random, or hash values.
 * Returns explicit `null` when candle count is insufficient for a given indicator period.
 */

export function calcSMA(values, period) {
  const out = new Array(values.length).fill(null);
  if (!Array.isArray(values) || values.length < period || period <= 0) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === null || v === undefined || Number.isNaN(v)) {
      sum = 0;
      continue;
    }
    sum += v;
    if (i >= period) {
      sum -= values[i - period];
    }
    if (i >= period - 1) {
      out[i] = sum / period;
    }
  }
  return out;
}

export function calcEMA(values, period) {
  const out = new Array(values.length).fill(null);
  if (!Array.isArray(values) || values.length < period || period <= 0) return out;

  // Find first contiguous window of `period` non-null numbers
  let startIdx = -1;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === null || v === undefined || Number.isNaN(v)) {
      sum = 0;
      count = 0;
    } else {
      sum += v;
      count++;
      if (count === period) {
        startIdx = i;
        break;
      }
    }
  }
  if (startIdx === -1) return out;

  const k = 2 / (period + 1);
  let prev = sum / period;
  out[startIdx] = prev;
  for (let i = startIdx + 1; i < values.length; i++) {
    const v = values[i];
    if (v === null || v === undefined || Number.isNaN(v)) continue;
    prev = v * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

/**
 * Wilder's RSI (14)
 */
export function calcRSI(closes, period = 14) {
  const out = new Array(closes.length).fill(null);
  if (!Array.isArray(closes) || closes.length < period + 1) return out;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += -diff;
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    if (avgLoss === 0) {
      out[i] = avgGain === 0 ? 50 : 100;
    } else {
      out[i] = 100 - 100 / (1 + avgGain / avgLoss);
    }
  }
  return out;
}

/**
 * Stochastic RSI (14, 14, 3, 3)
 */
export function calcStochRSI(closes, rsiPeriod = 14, stochPeriod = 14, kSmooth = 3, dSmooth = 3) {
  const rsi = calcRSI(closes, rsiPeriod);
  const rawStoch = new Array(closes.length).fill(null);

  for (let i = 0; i < rsi.length; i++) {
    if (i < rsiPeriod + stochPeriod - 1 || rsi[i] === null) continue;
    let minR = Infinity;
    let maxR = -Infinity;
    let valid = true;
    for (let j = i - stochPeriod + 1; j <= i; j++) {
      if (rsi[j] === null) {
        valid = false;
        break;
      }
      if (rsi[j] < minR) minR = rsi[j];
      if (rsi[j] > maxR) maxR = rsi[j];
    }
    if (!valid) continue;
    const span = maxR - minR;
    rawStoch[i] = span === 0 ? 50 : ((rsi[i] - minR) / span) * 100;
  }

  // Smooth %K and %D over non-null slice
  const firstValid = rawStoch.findIndex((v) => v !== null);
  const kArr = new Array(closes.length).fill(null);
  const dArr = new Array(closes.length).fill(null);
  if (firstValid === -1) return { k: kArr, d: dArr };

  const subRaw = rawStoch.slice(firstValid);
  const subK = calcSMA(subRaw, kSmooth);
  const firstK = subK.findIndex((v) => v !== null);
  for (let i = 0; i < subK.length; i++) {
    kArr[firstValid + i] = subK[i];
  }
  if (firstK !== -1) {
    const subD = calcSMA(subK.slice(firstK), dSmooth);
    for (let i = 0; i < subD.length; i++) {
      dArr[firstValid + firstK + i] = subD[i];
    }
  }
  return { k: kArr, d: dArr };
}

/**
 * MACD (12, 26, 9)
 */
export function calcMACD(closes, fastPeriod = 12, slowPeriod = 26, signalPeriod = 9) {
  const n = closes.length;
  const macdLine = new Array(n).fill(null);
  const signalLine = new Array(n).fill(null);
  const histogram = new Array(n).fill(null);
  if (n < slowPeriod + signalPeriod) return { macdLine, signalLine, histogram };

  const fastEma = calcEMA(closes, fastPeriod);
  const slowEma = calcEMA(closes, slowPeriod);
  for (let i = 0; i < n; i++) {
    if (fastEma[i] !== null && slowEma[i] !== null) {
      macdLine[i] = fastEma[i] - slowEma[i];
    }
  }

  const sig = calcEMA(macdLine, signalPeriod);
  for (let i = 0; i < n; i++) {
    signalLine[i] = sig[i];
    if (macdLine[i] !== null && sig[i] !== null) {
      histogram[i] = macdLine[i] - sig[i];
    }
  }
  return { macdLine, signalLine, histogram };
}

/**
 * Bollinger Bands (20, 2)
 */
export function calcBollingerBands(closes, period = 20, stdMult = 2) {
  const n = closes.length;
  const middle = calcSMA(closes, period);
  const upper = new Array(n).fill(null);
  const lower = new Array(n).fill(null);
  const bandwidthPct = new Array(n).fill(null);
  const percentB = new Array(n).fill(null);

  for (let i = period - 1; i < n; i++) {
    const mean = middle[i];
    if (mean === null) continue;
    let sqSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = closes[j] - mean;
      sqSum += d * d;
    }
    const sd = Math.sqrt(sqSum / period);
    upper[i] = mean + stdMult * sd;
    lower[i] = mean - stdMult * sd;
    bandwidthPct[i] = mean > 0 ? ((upper[i] - lower[i]) / mean) * 100 : 0;
    const bandSpan = upper[i] - lower[i];
    percentB[i] = bandSpan > 0 ? (closes[i] - lower[i]) / bandSpan : 0.5;
  }
  return { upper, middle, lower, bandwidthPct, percentB };
}

/**
 * Wilder's ATR (14)
 */
export function calcATR(candles, period = 14) {
  const n = candles.length;
  const out = new Array(n).fill(null);
  if (n < period + 1) return out;

  const tr = new Array(n).fill(0);
  tr[0] = candles[0].high - candles[0].low;
  for (let i = 1; i < n; i++) {
    const h = candles[i].high;
    const l = candles[i].low;
    const pc = candles[i - 1].close;
    tr[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }

  let sum = 0;
  for (let i = 1; i <= period; i++) sum += tr[i];
  let atr = sum / period;
  out[period] = atr;

  for (let i = period + 1; i < n; i++) {
    atr = (atr * (period - 1) + tr[i]) / period;
    out[i] = atr;
  }
  return out;
}

/**
 * Wilder's ADX (14) with +DI and -DI
 */
export function calcADX(candles, period = 14) {
  const n = candles.length;
  const adx = new Array(n).fill(null);
  const plusDI = new Array(n).fill(null);
  const minusDI = new Array(n).fill(null);
  if (n < period * 2 + 1) return { adx, plusDI, minusDI };

  const tr = new Array(n).fill(0);
  const pDM = new Array(n).fill(0);
  const mDM = new Array(n).fill(0);

  for (let i = 1; i < n; i++) {
    const upMove = candles[i].high - candles[i - 1].high;
    const downMove = candles[i - 1].low - candles[i].low;
    pDM[i] = upMove > downMove && upMove > 0 ? upMove : 0;
    mDM[i] = downMove > upMove && downMove > 0 ? downMove : 0;
    tr[i] = Math.max(
      candles[i].high - candles[i].low,
      Math.abs(candles[i].high - candles[i - 1].close),
      Math.abs(candles[i].low - candles[i - 1].close)
    );
  }

  let smTR = 0;
  let smPDM = 0;
  let smMDM = 0;
  for (let i = 1; i <= period; i++) {
    smTR += tr[i];
    smPDM += pDM[i];
    smMDM += mDM[i];
  }

  const dx = new Array(n).fill(null);
  for (let i = period; i < n; i++) {
    if (i > period) {
      smTR = smTR - smTR / period + tr[i];
      smPDM = smPDM - smPDM / period + pDM[i];
      smMDM = smMDM - smMDM / period + mDM[i];
    }
    const pdi = smTR > 0 ? (smPDM / smTR) * 100 : 0;
    const mdi = smTR > 0 ? (smMDM / smTR) * 100 : 0;
    plusDI[i] = pdi;
    minusDI[i] = mdi;
    const denom = pdi + mdi;
    dx[i] = denom > 0 ? (Math.abs(pdi - mdi) / denom) * 100 : 0;
  }

  let dxSum = 0;
  const startAdx = period * 2 - 1;
  for (let i = period; i <= startAdx; i++) dxSum += dx[i];
  let prevAdx = dxSum / period;
  adx[startAdx] = prevAdx;

  for (let i = startAdx + 1; i < n; i++) {
    prevAdx = (prevAdx * (period - 1) + dx[i]) / period;
    adx[i] = prevAdx;
  }
  return { adx, plusDI, minusDI };
}

export function calcStochastic(candles, kPeriod = 14, dPeriod = 3) {
  const n = candles.length;
  const k = new Array(n).fill(null);
  if (n < kPeriod) return { k, d: new Array(n).fill(null) };

  for (let i = kPeriod - 1; i < n; i++) {
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      if (candles[j].high > hh) hh = candles[j].high;
      if (candles[j].low < ll) ll = candles[j].low;
    }
    const span = hh - ll;
    k[i] = span > 0 ? ((candles[i].close - ll) / span) * 100 : 50;
  }
  const first = k.findIndex((v) => v !== null);
  const d = new Array(n).fill(null);
  if (first !== -1) {
    const subD = calcSMA(k.slice(first), dPeriod);
    for (let i = 0; i < subD.length; i++) d[first + i] = subD[i];
  }
  return { k, d };
}

export function calcCCI(candles, period = 20) {
  const n = candles.length;
  const out = new Array(n).fill(null);
  if (n < period) return out;
  const tp = candles.map((c) => (c.high + c.low + c.close) / 3);
  const smaTp = calcSMA(tp, period);
  for (let i = period - 1; i < n; i++) {
    const mean = smaTp[i];
    let mad = 0;
    for (let j = i - period + 1; j <= i; j++) {
      mad += Math.abs(tp[j] - mean);
    }
    mad /= period;
    out[i] = mad > 0 ? (tp[i] - mean) / (0.015 * mad) : 0;
  }
  return out;
}

export function calcWilliamsR(candles, period = 14) {
  const n = candles.length;
  const out = new Array(n).fill(null);
  if (n < period) return out;
  for (let i = period - 1; i < n; i++) {
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      if (candles[j].high > hh) hh = candles[j].high;
      if (candles[j].low < ll) ll = candles[j].low;
    }
    const span = hh - ll;
    out[i] = span > 0 ? -100 * ((hh - candles[i].close) / span) : -50;
  }
  return out;
}

export function calcMFI(candles, period = 14) {
  const n = candles.length;
  const out = new Array(n).fill(null);
  if (n < period + 1) return out;
  const tp = candles.map((c) => (c.high + c.low + c.close) / 3);
  const rmf = candles.map((c, i) => tp[i] * (c.volume || 0));

  for (let i = period; i < n; i++) {
    let pos = 0;
    let neg = 0;
    for (let j = i - period + 1; j <= i; j++) {
      if (tp[j] > tp[j - 1]) pos += rmf[j];
      else if (tp[j] < tp[j - 1]) neg += rmf[j];
    }
    if (neg === 0) out[i] = pos === 0 ? 50 : 100;
    else out[i] = 100 - 100 / (1 + pos / neg);
  }
  return out;
}

export function calcOBV(candles) {
  const n = candles.length;
  const out = new Array(n).fill(null);
  if (n === 0) return out;
  let obv = 0;
  out[0] = 0;
  for (let i = 1; i < n; i++) {
    const v = candles[i].volume || 0;
    if (candles[i].close > candles[i - 1].close) obv += v;
    else if (candles[i].close < candles[i - 1].close) obv -= v;
    out[i] = obv;
  }
  return out;
}

export function calcCMF(candles, period = 20) {
  const n = candles.length;
  const out = new Array(n).fill(null);
  if (n < period) return out;
  const mfv = candles.map((c) => {
    const span = c.high - c.low;
    const mfm = span > 0 ? (c.close - c.low - (c.high - c.close)) / span : 0;
    return mfm * (c.volume || 0);
  });
  for (let i = period - 1; i < n; i++) {
    let sumMfv = 0;
    let sumVol = 0;
    for (let j = i - period + 1; j <= i; j++) {
      sumMfv += mfv[j];
      sumVol += candles[j].volume || 0;
    }
    out[i] = sumVol > 0 ? sumMfv / sumVol : 0;
  }
  return out;
}

export function calcVWAP(candles, rollingPeriod = 50) {
  const n = candles.length;
  const out = new Array(n).fill(null);
  if (n === 0) return out;
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - rollingPeriod + 1);
    let pv = 0;
    let vol = 0;
    for (let j = start; j <= i; j++) {
      const tp = (candles[j].high + candles[j].low + candles[j].close) / 3;
      const v = candles[j].volume || 0;
      pv += tp * v;
      vol += v;
    }
    out[i] = vol > 0 ? pv / vol : candles[i].close;
  }
  return out;
}

/**
 * SuperTrend (10, 3) using Wilder's ATR
 */
export function calcSuperTrend(candles, period = 10, multiplier = 3) {
  const n = candles.length;
  const line = new Array(n).fill(null);
  const direction = new Array(n).fill(null); // 1 = bullish, -1 = bearish
  if (n < period + 1) return { line, direction };

  const atr = calcATR(candles, period);
  const finalUpper = new Array(n).fill(null);
  const finalLower = new Array(n).fill(null);

  for (let i = period; i < n; i++) {
    const hl2 = (candles[i].high + candles[i].low) / 2;
    const basicUpper = hl2 + multiplier * atr[i];
    const basicLower = hl2 - multiplier * atr[i];

    if (i === period) {
      finalUpper[i] = basicUpper;
      finalLower[i] = basicLower;
      direction[i] = candles[i].close >= hl2 ? 1 : -1;
      line[i] = direction[i] === 1 ? finalLower[i] : finalUpper[i];
      continue;
    }

    finalUpper[i] =
      basicUpper < finalUpper[i - 1] || candles[i - 1].close > finalUpper[i - 1]
        ? basicUpper
        : finalUpper[i - 1];
    finalLower[i] =
      basicLower > finalLower[i - 1] || candles[i - 1].close < finalLower[i - 1]
        ? basicLower
        : finalLower[i - 1];

    if (direction[i - 1] === -1 && candles[i].close > finalUpper[i]) {
      direction[i] = 1;
    } else if (direction[i - 1] === 1 && candles[i].close < finalLower[i]) {
      direction[i] = -1;
    } else {
      direction[i] = direction[i - 1];
    }
    line[i] = direction[i] === 1 ? finalLower[i] : finalUpper[i];
  }
  return { line, direction };
}

/**
 * Parabolic SAR (0.02, 0.2)
 */
export function calcParabolicSAR(candles, step = 0.02, maxStep = 0.2) {
  const n = candles.length;
  const out = new Array(n).fill(null);
  if (n < 3) return out;

  let bull = candles[1].close >= candles[0].close;
  let af = step;
  let ep = bull ? Math.max(candles[0].high, candles[1].high) : Math.min(candles[0].low, candles[1].low);
  let sar = bull ? candles[0].low : candles[0].high;
  out[1] = sar;

  for (let i = 2; i < n; i++) {
    sar = sar + af * (ep - sar);
    if (bull) {
      sar = Math.min(sar, candles[i - 1].low, candles[i - 2].low);
      if (candles[i].low < sar) {
        bull = false;
        sar = ep;
        ep = candles[i].low;
        af = step;
      } else if (candles[i].high > ep) {
        ep = candles[i].high;
        af = Math.min(af + step, maxStep);
      }
    } else {
      sar = Math.max(sar, candles[i - 1].high, candles[i - 2].high);
      if (candles[i].high > sar) {
        bull = true;
        sar = ep;
        ep = candles[i].high;
        af = step;
      } else if (candles[i].low < ep) {
        ep = candles[i].low;
        af = Math.min(af + step, maxStep);
      }
    }
    out[i] = sar;
  }
  return out;
}

/**
 * Ichimoku Cloud (9, 26, 52)
 */
export function calcIchimoku(candles, tenkanP = 9, kijunP = 26, senkouBP = 52) {
  const n = candles.length;
  const midpoint = (endIdx, len) => {
    if (endIdx < len - 1) return null;
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = endIdx - len + 1; j <= endIdx; j++) {
      if (candles[j].high > hh) hh = candles[j].high;
      if (candles[j].low < ll) ll = candles[j].low;
    }
    return (hh + ll) / 2;
  };

  const tenkan = new Array(n).fill(null);
  const kijun = new Array(n).fill(null);
  const senkouA = new Array(n).fill(null);
  const senkouB = new Array(n).fill(null);

  for (let i = 0; i < n; i++) {
    tenkan[i] = midpoint(i, tenkanP);
    kijun[i] = midpoint(i, kijunP);
    if (tenkan[i] !== null && kijun[i] !== null) {
      senkouA[i] = (tenkan[i] + kijun[i]) / 2;
    }
    senkouB[i] = midpoint(i, senkouBP);
  }
  return { tenkan, kijun, senkouA, senkouB };
}

export function calcHistoricalVolatility(closes, period = 20) {
  const n = closes.length;
  if (n < period + 1) return null;
  const rets = [];
  for (let i = n - period; i < n; i++) {
    if (closes[i - 1] > 0 && closes[i] > 0) {
      rets.push(Math.log(closes[i] / closes[i - 1]));
    }
  }
  if (rets.length < 2) return null;
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, r) => a + (r - mean) * (r - mean), 0) / (rets.length - 1);
  return Math.sqrt(variance) * 100;
}

export function calcChaikinVolatility(candles, emaPeriod = 10, rocPeriod = 10) {
  const n = candles.length;
  if (n < emaPeriod + rocPeriod) return null;
  const hl = candles.map((c) => c.high - c.low);
  const emaHl = calcEMA(hl, emaPeriod);
  const cur = emaHl[n - 1];
  const prev = emaHl[n - 1 - rocPeriod];
  if (cur === null || prev === null || prev === 0) return null;
  return ((cur - prev) / prev) * 100;
}

export function calcPivotPoints(candles) {
  if (!Array.isArray(candles) || candles.length < 2) return null;
  // Use the last closed candle (second-to-last in array when last is live)
  const ref = candles[candles.length - 2];
  const p = (ref.high + ref.low + ref.close) / 3;
  const range = ref.high - ref.low;
  return {
    pivot: p,
    r1: 2 * p - ref.low,
    s1: 2 * p - ref.high,
    r2: p + range,
    s2: p - range,
    r3: ref.high + 2 * (p - ref.low),
    s3: ref.low - 2 * (ref.high - p),
  };
}

export function calcFibonacciLevels(candles, lookback = 100) {
  if (!Array.isArray(candles) || candles.length < 5) return null;
  const slice = candles.slice(-Math.min(lookback, candles.length));
  let high = -Infinity;
  let low = Infinity;
  for (const c of slice) {
    if (c.high > high) high = c.high;
    if (c.low < low) low = c.low;
  }
  const diff = high - low;
  return {
    high,
    low,
    levels: [
      { ratio: 0, label: '0% (Swing High)', price: high, desc: 'Swing Resistance' },
      { ratio: 0.236, label: '23.6%', price: high - 0.236 * diff, desc: 'Shallow Retracement' },
      { ratio: 0.382, label: '38.2%', price: high - 0.382 * diff, desc: 'Momentum Zone' },
      { ratio: 0.5, label: '50.0%', price: high - 0.5 * diff, desc: 'Equilibrium' },
      { ratio: 0.618, label: '61.8%', price: high - 0.618 * diff, desc: 'Golden Pocket' },
      { ratio: 0.786, label: '78.6%', price: high - 0.786 * diff, desc: 'Deep Support' },
      { ratio: 1, label: '100% (Swing Low)', price: low, desc: 'Swing Support' },
    ],
  };
}

export function calcHeikinAshi(candles) {
  if (!Array.isArray(candles) || candles.length === 0) return [];
  const out = [];
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const haClose = (c.open + c.high + c.low + c.close) / 4;
    const haOpen = i === 0 ? (c.open + c.close) / 2 : (out[i - 1].open + out[i - 1].close) / 2;
    const haHigh = Math.max(c.high, haOpen, haClose);
    const haLow = Math.min(c.low, haOpen, haClose);
    out.push({ time: c.time, open: haOpen, high: haHigh, low: haLow, close: haClose, volume: c.volume });
  }
  return out;
}

/**
 * Real OHLCV Candlestick & Multi-Candle Chart Formation Detector
 */
export function detectChartPatterns(candles) {
  if (!Array.isArray(candles) || candles.length < 30) return [];
  const patterns = [];
  const n = candles.length;
  // Evaluate closed candles (exclude incomplete live candle at n-1 where appropriate)
  const lastIdx = n - 2;
  const cur = candles[lastIdx];
  const prev = candles[lastIdx - 1];
  const atrArr = calcATR(candles, 14);
  const atr = atrArr[lastIdx] || Math.abs(cur.high - cur.low) || cur.close * 0.01;

  const body = Math.abs(cur.close - cur.open);
  const range = cur.high - cur.low || 1e-12;
  const upperWick = cur.high - Math.max(cur.open, cur.close);
  const lowerWick = Math.min(cur.open, cur.close) - cur.low;
  const prevBody = Math.abs(prev.close - prev.open);

  // 1. Bullish / Bearish Engulfing
  if (
    prev.close < prev.open &&
    cur.close > cur.open &&
    cur.open <= prev.close &&
    cur.close >= prev.open &&
    body > prevBody * 1.05
  ) {
    patterns.push({
      name: 'Bullish Engulfing',
      type: 'Candlestick Reversal',
      bullish: true,
      target: cur.close + atr * 2.2,
      inv: Math.min(cur.low, prev.low) - atr * 0.4,
      desc: 'Confirmed 2-candle bullish engulfing on closed OHLCV bars — buyers overwhelmed prior bearish body.',
    });
  } else if (
    prev.close > prev.open &&
    cur.close < cur.open &&
    cur.open >= prev.close &&
    cur.close <= prev.open &&
    body > prevBody * 1.05
  ) {
    patterns.push({
      name: 'Bearish Engulfing',
      type: 'Candlestick Reversal',
      bullish: false,
      target: cur.close - atr * 2.2,
      inv: Math.max(cur.high, prev.high) + atr * 0.4,
      desc: 'Confirmed 2-candle bearish engulfing on closed OHLCV bars — sellers overwhelmed prior bullish body.',
    });
  }

  // 2. Hammer / Shooting Star
  if (lowerWick >= body * 2 && upperWick <= body * 0.6 && body / range >= 0.1) {
    patterns.push({
      name: 'Hammer',
      type: 'Support Rejection',
      bullish: true,
      target: cur.close + atr * 1.8,
      inv: cur.low - atr * 0.3,
      desc: 'Long lower shadow (>2x body) rejecting lower prices on closed candle.',
    });
  } else if (upperWick >= body * 2 && lowerWick <= body * 0.6 && body / range >= 0.1) {
    patterns.push({
      name: 'Shooting Star',
      type: 'Resistance Rejection',
      bullish: false,
      target: cur.close - atr * 1.8,
      inv: cur.high + atr * 0.3,
      desc: 'Long upper shadow (>2x body) rejecting higher prices on closed candle.',
    });
  }

  // 3. Structural Swing Analysis over last 40 closed candles (Double Bottom / Double Top / Bullish Flag)
  const windowSlice = candles.slice(Math.max(0, lastIdx - 39), lastIdx + 1);
  const wLen = windowSlice.length;
  if (wLen >= 24) {
    const firstHalf = windowSlice.slice(0, Math.floor(wLen / 2));
    const secondHalf = windowSlice.slice(Math.floor(wLen / 2));
    const min1 = Math.min(...firstHalf.map((c) => c.low));
    const min2 = Math.min(...secondHalf.map((c) => c.low));
    const maxMid = Math.max(...windowSlice.slice(Math.floor(wLen * 0.25), Math.floor(wLen * 0.75)).map((c) => c.high));

    if (
      Math.abs(min1 - min2) <= atr * 0.65 &&
      maxMid > Math.max(min1, min2) + atr * 1.5 &&
      cur.close > (min1 + maxMid) / 2
    ) {
      patterns.push({
        name: 'Double Bottom',
        type: 'Structural Reversal',
        bullish: true,
        target: maxMid + (maxMid - Math.min(min1, min2)) * 0.65,
        inv: Math.min(min1, min2) - atr * 0.5,
        desc: 'Two equal swing lows within 0.65 ATR followed by higher recovery above midpoint.',
      });
    }

    const max1 = Math.max(...firstHalf.map((c) => c.high));
    const max2 = Math.max(...secondHalf.map((c) => c.high));
    const minMid = Math.min(...windowSlice.slice(Math.floor(wLen * 0.25), Math.floor(wLen * 0.75)).map((c) => c.low));

    if (
      Math.abs(max1 - max2) <= atr * 0.65 &&
      minMid < Math.min(max1, max2) - atr * 1.5 &&
      cur.close < (max1 + minMid) / 2
    ) {
      patterns.push({
        name: 'Double Top',
        type: 'Structural Reversal',
        bullish: false,
        target: minMid - (Math.max(max1, max2) - minMid) * 0.65,
        inv: Math.max(max1, max2) + atr * 0.5,
        desc: 'Two equal swing highs within 0.65 ATR followed by breakdown below midpoint.',
      });
    }

    // Bullish Flag: strong prior impulse (+3 ATR in first 14 bars) + tight shallow pullback in last 10 bars
    const poleGain = windowSlice[13].close - windowSlice[0].open;
    const flagSlice = windowSlice.slice(-10);
    const flagHigh = Math.max(...flagSlice.map((c) => c.high));
    const flagLow = Math.min(...flagSlice.map((c) => c.low));
    if (poleGain >= atr * 2.8 && flagHigh - flagLow <= poleGain * 0.55 && cur.close >= flagLow + (flagHigh - flagLow) * 0.5) {
      patterns.push({
        name: 'Bullish Flag',
        type: 'Trend Continuation',
        bullish: true,
        target: cur.close + poleGain * 0.8,
        inv: flagLow - atr * 0.35,
        desc: 'Impulse pole (>2.8 ATR) followed by controlled consolidation channel.',
      });
    }
  }

  // 4. Volume Breakout (closed candle volume > 2x 20-period SMA volume)
  const vols = candles.slice(0, lastIdx + 1).map((c) => c.volume || 0);
  const volSma = calcSMA(vols, 20);
  const avgVol = volSma[lastIdx];
  if (avgVol && cur.volume > avgVol * 2.0 && body > atr * 0.6) {
    const bullBreak = cur.close >= cur.open;
    patterns.push({
      name: bullBreak ? 'Bullish Volume Breakout' : 'Bearish Volume Breakdown',
      type: 'Volumetric Impulse',
      bullish: bullBreak,
      target: bullBreak ? cur.close + atr * 2.5 : cur.close - atr * 2.5,
      inv: bullBreak ? cur.low - atr * 0.4 : cur.high + atr * 0.4,
      desc: `Closed candle volume (${(cur.volume / avgVol).toFixed(1)}x 20-SMA) accompanying wide directional range.`,
    });
  }

  return patterns;
}

/**
 * Transparent Multi-Timeframe Confluence Evaluator
 * Rule: EMA21 vs EMA50 + Close vs EMA21 + RSI14 regime (>53 bull / <47 bear) + MACD Hist sign + SuperTrend direction
 */
export function computeConfluence(snapshot) {
  if (!snapshot || snapshot.price === null || snapshot.price === undefined) {
    return {
      state: 'Unavailable',
      bullCount: 0,
      bearCount: 0,
      neutralCount: 0,
      totalChecks: 5,
      rule: 'EMA21/50 + Price/EMA21 + RSI14 + MACD Hist + SuperTrend',
    };
  }

  let bull = 0;
  let bear = 0;
  let neu = 0;

  if (snapshot.ema21 !== null && snapshot.ema50 !== null) {
    if (snapshot.ema21 > snapshot.ema50) bull++;
    else if (snapshot.ema21 < snapshot.ema50) bear++;
    else neu++;
  } else neu++;

  if (snapshot.ema21 !== null) {
    if (snapshot.price > snapshot.ema21) bull++;
    else if (snapshot.price < snapshot.ema21) bear++;
    else neu++;
  } else neu++;

  if (snapshot.rsi14 !== null) {
    if (snapshot.rsi14 > 53) bull++;
    else if (snapshot.rsi14 < 47) bear++;
    else neu++;
  } else neu++;

  if (snapshot.macd && snapshot.macd.histogram !== null) {
    if (snapshot.macd.histogram > 0) bull++;
    else if (snapshot.macd.histogram < 0) bear++;
    else neu++;
  } else neu++;

  if (snapshot.supertrend && snapshot.supertrend.direction !== null) {
    if (snapshot.supertrend.direction === 1) bull++;
    else bear++;
  } else neu++;

  let state = 'Neutral';
  if (bull - bear >= 2) state = 'Bullish';
  else if (bear - bull >= 2) state = 'Bearish';

  return {
    state,
    bullCount: bull,
    bearCount: bear,
    neutralCount: neu,
    totalChecks: 5,
    rule: 'EMA21>EMA50, Price>EMA21, RSI14(53/47), MACD Hist, SuperTrend(10,3)',
  };
}

/**
 * Full Analysis on OHLCV candle array
 */
export function analyzeCandles(candles, includeSeries = false) {
  if (!Array.isArray(candles) || candles.length === 0) {
    return null;
  }

  const n = candles.length;
  const last = candles[n - 1];
  const closes = candles.map((c) => c.close);
  const volumes = candles.map((c) => c.volume || 0);

  const ema9Arr = calcEMA(closes, 9);
  const ema21Arr = calcEMA(closes, 21);
  const ema50Arr = calcEMA(closes, 50);
  const ema200Arr = calcEMA(closes, 200);

  const sma9Arr = calcSMA(closes, 9);
  const sma20Arr = calcSMA(closes, 20);
  const sma21Arr = calcSMA(closes, 21);
  const sma50Arr = calcSMA(closes, 50);
  const sma100Arr = calcSMA(closes, 100);
  const sma200Arr = calcSMA(closes, 200);

  const rsi14Arr = calcRSI(closes, 14);
  const stochRsi = calcStochRSI(closes, 14, 14, 3, 3);
  const macdObj = calcMACD(closes, 12, 26, 9);
  const stochObj = calcStochastic(candles, 14, 3);
  const cci20Arr = calcCCI(candles, 20);
  const williamsArr = calcWilliamsR(candles, 14);
  const bbObj = calcBollingerBands(closes, 20, 2);
  const atr14Arr = calcATR(candles, 14);
  const adxObj = calcADX(candles, 14);
  const mfi14Arr = calcMFI(candles, 14);
  const obvArr = calcOBV(candles);
  const cmf20Arr = calcCMF(candles, 20);
  const vwapArr = calcVWAP(candles, 50);
  const stObj = calcSuperTrend(candles, 10, 3);
  const sarArr = calcParabolicSAR(candles, 0.02, 0.2);
  const ichiObj = calcIchimoku(candles, 9, 26, 52);
  const volSma20Arr = calcSMA(volumes, 20);

  const idx = n - 1;
  const closedIdx = n >= 2 ? n - 2 : 0;

  const pivots = calcPivotPoints(candles);
  const fibs = calcFibonacciLevels(candles, 100);
  const patterns = detectChartPatterns(candles);
  const histVol = calcHistoricalVolatility(closes, 20);
  const chaikinVol = calcChaikinVolatility(candles, 10, 10);

  // Linear regression slope over last 30 closes (real statistical drift per bar)
  let regSlopePct = null;
  if (n >= 30) {
    const m = 30;
    const slice = closes.slice(-m);
    let sx = 0;
    let sy = 0;
    let sxy = 0;
    let sxx = 0;
    for (let i = 0; i < m; i++) {
      sx += i;
      sy += slice[i];
      sxy += i * slice[i];
      sxx += i * i;
    }
    const slope = (m * sxy - sx * sy) / (m * sxx - sx * sx);
    regSlopePct = last.close > 0 ? (slope / last.close) * 100 : 0;
  }

  // Volume breakout check on latest closed candle
  const closedVol = candles[closedIdx]?.volume || 0;
  const closedVolAvg = volSma20Arr[closedIdx];
  const volumeBreakout = Boolean(closedVolAvg && closedVolAvg > 0 && closedVol > closedVolAvg * 2.0);

  const bbWidth = bbObj.bandwidthPct[idx];
  const bbState =
    bbWidth === null ? null : bbWidth < 2.5 ? 'Squeeze' : bbWidth > 6.5 ? 'Expansion' : 'Normal';

  // Summary vote across all real available indicators
  const maSignals = [
    ema9Arr[idx],
    sma9Arr[idx],
    ema21Arr[idx],
    sma21Arr[idx],
    ema50Arr[idx],
    sma50Arr[idx],
    ema200Arr[idx],
    sma200Arr[idx],
  ];

  let maBuy = 0;
  let maSell = 0;
  let maNeutral = 0;
  maSignals.forEach((v) => {
    if (v === null || v === undefined) return;
    if (last.close > v) maBuy++;
    else if (last.close < v) maSell++;
    else maNeutral++;
  });

  let oscBuy = 0;
  let oscSell = 0;
  let oscNeutral = 0;
  const rsiVal = rsi14Arr[idx];
  if (rsiVal !== null) {
    if (rsiVal < 30) oscBuy++;
    else if (rsiVal > 70) oscSell++;
    else oscNeutral++;
  }
  const skVal = stochRsi.k[idx];
  if (skVal !== null) {
    if (skVal < 20) oscBuy++;
    else if (skVal > 80) oscSell++;
    else oscNeutral++;
  }
  const macdHist = macdObj.histogram[idx];
  if (macdHist !== null) {
    if (macdHist > 0) oscBuy++;
    else if (macdHist < 0) oscSell++;
    else oscNeutral++;
  }
  const stochK = stochObj.k[idx];
  if (stochK !== null) {
    if (stochK < 20) oscBuy++;
    else if (stochK > 80) oscSell++;
    else oscNeutral++;
  }
  const cciVal = cci20Arr[idx];
  if (cciVal !== null) {
    if (cciVal < -100) oscBuy++;
    else if (cciVal > 100) oscSell++;
    else oscNeutral++;
  }
  const cmfVal = cmf20Arr[idx];
  if (cmfVal !== null) {
    if (cmfVal > 0.05) oscBuy++;
    else if (cmfVal < -0.05) oscSell++;
    else oscNeutral++;
  }
  const mfiVal = mfi14Arr[idx];
  if (mfiVal !== null) {
    if (mfiVal < 20) oscBuy++;
    else if (mfiVal > 80) oscSell++;
    else oscNeutral++;
  }
  const wrVal = williamsArr[idx];
  if (wrVal !== null) {
    if (wrVal < -80) oscBuy++;
    else if (wrVal > -20) oscSell++;
    else oscNeutral++;
  }

  const totalBuy = maBuy + oscBuy;
  const totalSell = maSell + oscSell;
  const totalNeutral = maNeutral + oscNeutral;
  const totalActive = totalBuy + totalSell + totalNeutral;
  const netScore = totalActive > 0 ? (totalBuy - totalSell) / totalActive : 0;

  let overallSignal = 'Neutral';
  if (netScore > 0.35) overallSignal = 'Strong Buy';
  else if (netScore > 0.12) overallSignal = 'Buy';
  else if (netScore < -0.35) overallSignal = 'Strong Sell';
  else if (netScore < -0.12) overallSignal = 'Sell';

  const snapshot = {
    candleCount: n,
    isLiveIncomplete: true,
    lastTime: last.time,
    price: last.close,
    open: last.open,
    high: last.high,
    low: last.low,
    volume: last.volume,
    ema9: ema9Arr[idx],
    ema21: ema21Arr[idx],
    ema50: ema50Arr[idx],
    ema200: ema200Arr[idx],
    sma9: sma9Arr[idx],
    sma20: sma20Arr[idx],
    sma21: sma21Arr[idx],
    sma50: sma50Arr[idx],
    sma100: sma100Arr[idx],
    sma200: sma200Arr[idx],
    rsi14: rsiVal,
    stochRsi: { k: stochRsi.k[idx], d: stochRsi.d[idx] },
    macd: {
      macd: macdObj.macdLine[idx],
      signal: macdObj.signalLine[idx],
      histogram: macdHist,
    },
    stoch: { k: stochK, d: stochObj.d[idx] },
    cci20: cciVal,
    williamsR: wrVal,
    bollinger: {
      upper: bbObj.upper[idx],
      middle: bbObj.middle[idx],
      lower: bbObj.lower[idx],
      bandwidthPct: bbWidth,
      percentB: bbObj.percentB[idx],
      state: bbState,
    },
    atr14: atr14Arr[idx],
    atrPct: atr14Arr[idx] !== null && last.close > 0 ? (atr14Arr[idx] / last.close) * 100 : null,
    adx14: {
      adx: adxObj.adx[idx],
      plusDI: adxObj.plusDI[idx],
      minusDI: adxObj.minusDI[idx],
    },
    mfi14: mfiVal,
    obv: obvArr[idx],
    cmf20: cmfVal,
    vwap: vwapArr[idx],
    supertrend: {
      value: stObj.line[idx],
      direction: stObj.direction[idx],
    },
    parabolicSar: sarArr[idx],
    ichimoku: {
      tenkan: ichiObj.tenkan[idx],
      kijun: ichiObj.kijun[idx],
      senkouA: ichiObj.senkouA[idx],
      senkouB: ichiObj.senkouB[idx],
    },
    historicalVolatility: histVol,
    chaikinVolatility: chaikinVol,
    regSlopePct,
    volumeBreakout,
    pivots,
    fibs,
    patterns,
    summary: {
      maBuy,
      maSell,
      maNeutral,
      oscBuy,
      oscSell,
      oscNeutral,
      buy: totalBuy,
      sell: totalSell,
      neutral: totalNeutral,
      total: totalActive,
      signal: overallSignal,
    },
  };

  snapshot.confluence = computeConfluence(snapshot);

  if (!includeSeries) return snapshot;

  const mapSeries = (arr) =>
    arr
      .map((val, i) => (val !== null && val !== undefined ? { time: candles[i].time, value: val } : null))
      .filter(Boolean);

  return {
    ...snapshot,
    series: {
      ema9: mapSeries(ema9Arr),
      ema21: mapSeries(ema21Arr),
      ema50: mapSeries(ema50Arr),
      ema200: mapSeries(ema200Arr),
      vwap: mapSeries(vwapArr),
      bbUpper: mapSeries(bbObj.upper),
      bbMiddle: mapSeries(bbObj.middle),
      bbLower: mapSeries(bbObj.lower),
      supertrend: stObj.line
        .map((val, i) =>
          val !== null
            ? {
                time: candles[i].time,
                value: val,
                direction: stObj.direction[i],
              }
            : null
        )
        .filter(Boolean),
      rsi14: mapSeries(rsi14Arr),
      macdLine: mapSeries(macdObj.macdLine),
      macdSignal: mapSeries(macdObj.signalLine),
      macdHist: macdObj.histogram
        .map((val, i) =>
          val !== null
            ? {
                time: candles[i].time,
                value: val,
                color: val >= 0 ? 'rgba(57, 255, 20, 0.55)' : 'rgba(255, 85, 85, 0.55)',
              }
            : null
        )
        .filter(Boolean),
      heikinAshi: calcHeikinAshi(candles),
      sparklineCloses: closes.slice(-24),
    },
  };
}
