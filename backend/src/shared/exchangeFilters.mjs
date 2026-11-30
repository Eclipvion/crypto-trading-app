/**
 * Decimal-Safe Exchange Filter & Paper Trading Math Utilities
 * Enforces tickSize, stepSize, minQty, and minNotional without floating-point drift.
 */

function countDecimals(stepStr) {
  if (!stepStr) return 8;
  const s = String(stepStr).trim();
  if (s.includes('e-')) {
    return parseInt(s.split('e-')[1], 10) || 8;
  }
  const clean = s.replace(/0+$/, '');
  const dot = clean.indexOf('.');
  return dot === -1 ? 0 : clean.length - dot - 1;
}

export function roundToStep(value, stepSize, mode = 'floor') {
  const num = Number(value);
  const step = Number(stepSize);
  if (!Number.isFinite(num) || num <= 0) return 0;
  if (!Number.isFinite(step) || step <= 0) return num;

  const dec = countDecimals(stepSize);
  const scale = Math.pow(10, Math.min(dec + 2, 12));
  const scaledVal = Math.round(num * scale);
  const scaledStep = Math.round(step * scale);
  if (scaledStep <= 0) return Number(num.toFixed(dec));

  let units;
  if (mode === 'round') units = Math.round(scaledVal / scaledStep);
  else if (mode === 'ceil') units = Math.ceil(scaledVal / scaledStep);
  else units = Math.floor(scaledVal / scaledStep);

  const result = (units * scaledStep) / scale;
  return Number(result.toFixed(dec));
}

export function roundPrice(price, tickSize = '0.01') {
  return roundToStep(price, tickSize, 'round');
}

export function roundQuantity(quantity, stepSize = '0.00001') {
  return roundToStep(quantity, stepSize, 'floor');
}

export function validateOrderFilters(price, quantity, filters = {}) {
  const tickSize = filters.tickSize || '0.00000001';
  const stepSize = filters.stepSize || '0.000001';
  const minQty = Number(filters.minQty || 0);
  const minNotional = Number(filters.minNotional || 5);

  const cleanPrice = roundPrice(price, tickSize);
  const cleanQty = roundQuantity(quantity, stepSize);
  const notional = Number((cleanPrice * cleanQty).toFixed(8));

  if (cleanPrice <= 0) {
    return { valid: false, reason: 'Invalid order price', cleanPrice, cleanQty, notional };
  }
  if (cleanQty <= 0 || cleanQty < minQty) {
    return {
      valid: false,
      reason: `Quantity (${cleanQty}) is below minimum (${minQty || stepSize})`,
      cleanPrice,
      cleanQty,
      notional,
    };
  }
  if (notional < minNotional) {
    return {
      valid: false,
      reason: `Order notional ($${notional.toFixed(2)}) is below minimum ($${minNotional.toFixed(2)} USDT)`,
      cleanPrice,
      cleanQty,
      notional,
    };
  }

  return { valid: true, reason: null, cleanPrice, cleanQty, notional };
}

export function calculatePaperPositionMetrics({
  side = 'long',
  marketType = 'futures',
  entryPrice,
  markPrice,
  quantity,
  leverage = 1,
  maintMarginRate = 0.004,
}) {
  const entry = Number(entryPrice) || 0;
  const mark = Number(markPrice) || entry;
  const qty = Number(quantity) || 0;
  const lev = marketType === 'futures' ? Math.max(1, Number(leverage) || 1) : 1;

  const notional = entry * qty;
  const margin = notional / lev;
  const diff = side === 'long' ? mark - entry : entry - mark;
  const unrealizedPnl = diff * qty;
  const roePct = margin > 0 ? (unrealizedPnl / margin) * 100 : 0;

  let liquidationPrice = null;
  if (marketType === 'futures' && lev > 1 && entry > 0) {
    liquidationPrice =
      side === 'long'
        ? entry * (1 - 1 / lev + maintMarginRate)
        : entry * (1 + 1 / lev - maintMarginRate);
  }

  return {
    notional: Number(notional.toFixed(6)),
    margin: Number(margin.toFixed(6)),
    unrealizedPnl: Number(unrealizedPnl.toFixed(6)),
    roePct: Number(roePct.toFixed(4)),
    liquidationPrice,
  };
}
