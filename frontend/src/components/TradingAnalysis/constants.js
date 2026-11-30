export const NEON_GREEN = '#39FF14';
export const NEON_RED = '#FF5555';
export const NEON_CYAN = '#00e5ff';
export const AMBER = '#f59e0b';

export const glassCard = {
  bgcolor: 'rgba(10, 14, 23, 0.7)',
  backdropFilter: 'blur(12px)',
  border: '1px solid rgba(57, 255, 20, 0.12)',
  borderRadius: '14px',
  boxShadow: '0 4px 24px rgba(0,0,0,0.6)',
  transition: 'all 0.25s ease',
  '&:hover': {
    borderColor: 'rgba(57, 255, 20, 0.35)',
    boxShadow: `0 0 20px rgba(57, 255, 20, 0.12), 0 4px 24px rgba(0,0,0,0.6)`,
  },
};

export const statRow = {
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  px: 1.5,
  py: 1,
  borderRadius: '8px',
  border: '1px solid rgba(255,255,255,0.04)',
  bgcolor: 'rgba(255,255,255,0.02)',
  transition: 'all 0.2s ease',
  '&:hover': { bgcolor: 'rgba(255,255,255,0.04)', transform: 'translateX(3px)' },
};

/**
 * Computes exact decimal precision needed to display any crypto price
 * (including micro-cap tokens like 0.0000005 or 0.000000045) without rounding to 0.
 */
export const getPricePrecision = (price, range = 0) => {
  const abs = Math.abs(Number(price) || 0);
  let pricePrec = 2;

  if (abs === 0) {
    pricePrec = 2;
  } else if (abs >= 1000) {
    pricePrec = 2;
  } else if (abs >= 10) {
    pricePrec = 3;
  } else if (abs >= 1) {
    pricePrec = 4;
  } else if (abs >= 0.1) {
    pricePrec = 5;
  } else if (abs >= 0.01) {
    pricePrec = 6;
  } else {
    const leadingZeros = Math.max(0, Math.floor(-Math.log10(abs)));
    pricePrec = Math.min(leadingZeros + 4, 12);
  }

  let rangePrec = 0;
  const absRange = Math.abs(Number(range) || 0);
  if (absRange > 0) {
    rangePrec = Math.min(Math.max(2, Math.ceil(-Math.log10(absRange / 6))), 12);
  }

  return Math.max(pricePrec, rangePrec);
};

export const formatRawPrice = (p) => {
  const num = Number(p);
  if (p === null || p === undefined || isNaN(num)) return '0.00';
  if (num === 0) return '0.00';

  const abs = Math.abs(num);
  if (abs >= 1000) {
    return num.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  if (abs >= 10) {
    return num.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 3 });
  }
  if (abs >= 1) {
    return num.toFixed(4);
  }

  const prec = getPricePrecision(abs);
  // Trim redundant trailing zeros while keeping at least (leadingZeros + 2) digits
  const leadingZeros = abs > 0 ? Math.max(0, Math.floor(-Math.log10(abs))) : 0;
  const minDec = Math.min(Math.max(4, leadingZeros + 2), prec);
  const fixed = num.toFixed(prec);
  const trimmed = fixed.replace(/0+$/, '');
  const dotIdx = trimmed.indexOf('.');
  const curDec = dotIdx >= 0 ? trimmed.length - dotIdx - 1 : 0;
  return curDec < minDec ? num.toFixed(minDec) : trimmed;
};

export const fmtPrice = (p) => `$${formatRawPrice(p)}`;
