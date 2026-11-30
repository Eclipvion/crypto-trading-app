import React, { useState, useEffect, useMemo } from 'react';
import {
  Box,
  Typography,
  Card,
  CardContent,
  Divider,
  Button,
} from '@mui/material';

import {
  NEON_GREEN,
  NEON_RED,
  NEON_CYAN,
  AMBER,
  glassCard,
  fmtPrice,
} from './constants';

const BARS_PER_DAY = {
  '1m': 1440,
  '5m': 288,
  '15m': 96,
  '1h': 24,
  '4h': 6,
  '1d': 1,
};

function clampPct(val, min = -65, max = 95) {
  return Math.min(Math.max(val, min), max);
}

const PredictionsTab = ({ coin, coinName, timeframe, candles = [], analysis }) => {
  const [modalOpen, setModalOpen] = useState(false);
  const [scenario, setScenario] = useState('bullish');
  const [leverage, setLeverage] = useState(10);
  const [customEntry, setCustomEntry] = useState('');
  const [tradeType, setTradeType] = useState('LONG');
  const [hoveredIndex, setHoveredIndex] = useState(null);

  const livePrice = coin?.price || analysis?.price || 0;

  useEffect(() => {
    if (livePrice > 0) {
      setCustomEntry(livePrice.toFixed(livePrice < 1 ? 6 : 2));
      const slope = analysis?.regSlopePct ?? 0;
      const bullDefault = slope >= 0;
      setTradeType(bullDefault ? 'LONG' : 'SHORT');
      setScenario(bullDefault ? 'bullish' : 'bearish');
    }
  }, [coin?.symbol, timeframe]); // eslint-disable-line react-hooks/exhaustive-deps

  // Real Statistical ATR Volatility Envelope & Regression Drift Model
  const model = useMemo(() => {
    if (!analysis || analysis.atrPct === null || analysis.atrPct === undefined || livePrice <= 0) {
      return null;
    }

    const atrPct = analysis.atrPct;
    const regSlopePct = analysis.regSlopePct ?? 0;
    const rsiVal = analysis.rsi14;
    const adxVal = analysis.adx14?.adx ?? null;
    const cmfVal = analysis.cmf20 ?? null;

    const bpd = BARS_PER_DAY[timeframe] || 24;
    // Square-root-of-time diffusion envelope from realized Wilder ATR%
    // Capped effective bar step for ultra-short 1m/5m bars to prevent unrealistic multi-week extrapolation
    const effBpd = Math.min(bpd, 48);
    const envDay = Math.min(atrPct * Math.sqrt(effBpd), 18);
    const envWeek = Math.min(envDay * Math.sqrt(7), 38);
    const envMonth = Math.min(envDay * Math.sqrt(30), 65);

    // Damped linear regression drift + CMF volumetric tilt
    const cmfTilt = cmfVal !== null ? cmfVal * 1.2 : 0;
    const baseDayDrift = clampPct(regSlopePct * Math.min(effBpd, 12) * 0.45 + cmfTilt * 0.25, -12, 12);
    const baseWeekDrift = clampPct(baseDayDrift * 2.1, -24, 24);
    const baseMonthDrift = clampPct(baseDayDrift * 3.6, -42, 42);

    const buildScenario = (mode) => {
      let dPct;
      let wPct;
      let mPct;

      if (mode === 'bullish') {
        dPct = clampPct(envDay + Math.max(0, baseDayDrift));
        wPct = clampPct(envWeek + Math.max(0, baseWeekDrift));
        mPct = clampPct(envMonth + Math.max(0, baseMonthDrift));
      } else if (mode === 'bearish') {
        dPct = clampPct(-envDay + Math.min(0, baseDayDrift));
        wPct = clampPct(-envWeek + Math.min(0, baseWeekDrift));
        mPct = clampPct(-envMonth + Math.min(0, baseMonthDrift));
      } else {
        dPct = baseDayDrift;
        wPct = baseWeekDrift;
        mPct = baseMonthDrift;
      }

      return {
        pct: mPct,
        day: { pct: dPct, price: Math.max(livePrice * 0.05, livePrice * (1 + dPct / 100)) },
        week: { pct: wPct, price: Math.max(livePrice * 0.05, livePrice * (1 + wPct / 100)) },
        month: { pct: mPct, price: Math.max(livePrice * 0.05, livePrice * (1 + mPct / 100)) },
      };
    };

    // Real historical closes from loaded candles
    const n = candles.length;
    const step = Math.max(1, Math.min(Math.round(bpd), Math.floor((n - 1) / 3) || 1));
    const past3 = n > step * 3 ? candles[n - 1 - step * 3].close : candles[0]?.close || livePrice;
    const past2 = n > step * 2 ? candles[n - 1 - step * 2].close : candles[0]?.close || livePrice;
    const past1 = n > step ? candles[n - 1 - step].close : candles[0]?.close || livePrice;

    // Regime stability score (derived from ADX trend clarity & ATR dispersion — strictly statistical)
    const adxContribution = adxVal !== null ? Math.min(adxVal, 50) * 0.4 : 10;
    const dispersionPenalty = Math.min(atrPct * 4.5, 35);
    const stabilityScore = Math.min(Math.max(72 + adxContribution - dispersionPenalty, 35), 92);

    return {
      bullish: buildScenario('bullish'),
      neutral: buildScenario('neutral'),
      bearish: buildScenario('bearish'),
      past3,
      past2,
      past1,
      atr14: analysis.atr14,
      atrPct,
      regSlopePct,
      rsiVal,
      adxVal,
      cmfVal,
      stabilityScore,
    };
  }, [analysis, candles, livePrice, timeframe]);

  if (!model) {
    return (
      <Card sx={{ ...glassCard, p: 3, textAlign: 'center' }}>
        <Typography sx={{ color: 'rgba(255,255,255,0.5)', fontFamily: "'Space Grotesk',sans-serif", fontSize: '0.85rem' }}>
          {!analysis
            ? 'Loading OHLCV statistical volatility model…'
            : 'Insufficient candle history to compute ATR(14) volatility envelopes.'}
        </Typography>
      </Card>
    );
  }

  const bullishTargets = model.bullish;
  const bearishTargets = model.bearish;
  const neutralTargets = model.neutral;

  const activeTargets =
    scenario === 'bullish'
      ? bullishTargets
      : scenario === 'bearish'
      ? bearishTargets
      : neutralTargets;
  const day = activeTargets.day;
  const week = activeTargets.week;
  const month = activeTargets.month;

  const entry = parseFloat(customEntry) > 0 ? parseFloat(customEntry) : livePrice;
  const atrStopDistance = model.atr14 ? model.atr14 * 2 : entry * 0.025;
  const slPrice =
    tradeType === 'LONG'
      ? Math.max(entry * 0.05, entry - atrStopDistance)
      : entry + atrStopDistance;

  const risk = Math.abs(entry - slPrice);
  const reward = Math.abs(month.price - entry);
  const riskRewardRatio = risk > 0 ? (reward / risk).toFixed(2) : '0.00';

  const roiMultiplier = tradeType === 'LONG' ? 1 : -1;
  const roiDay = ((day.price - entry) / entry) * 100 * leverage * roiMultiplier;
  const roiWeek = ((week.price - entry) / entry) * 100 * leverage * roiMultiplier;
  const roiMonth = ((month.price - entry) / entry) * 100 * leverage * roiMultiplier;

  const liqPrice =
    leverage > 1
      ? tradeType === 'LONG'
        ? entry * (1 - 1 / leverage + 0.004)
        : entry * (1 + 1 / leverage - 0.004)
      : null;
  const liqWarning =
    liqPrice !== null && (tradeType === 'LONG' ? liqPrice >= slPrice : liqPrice <= slPrice);

  const activeColor =
    scenario === 'bullish' ? NEON_GREEN : scenario === 'bearish' ? NEON_RED : NEON_CYAN;

  const getPriceForStep = (idx, scen) => {
    if (idx === 0) return model.past3;
    if (idx === 1) return model.past2;
    if (idx === 2) return model.past1;
    if (idx === 3) return livePrice;

    const targets =
      scen === 'bullish' ? bullishTargets : scen === 'bearish' ? bearishTargets : neutralTargets;
    if (idx === 4) return targets.day.price;
    if (idx === 5) return targets.week.price;
    if (idx === 6) return targets.month.price;
    return livePrice;
  };

  const hoveredPct =
    hoveredIndex !== null
      ? ((getPriceForStep(hoveredIndex, scenario) - livePrice) / livePrice) * 100
      : 0;

  const projChart = () => {
    const W = 720;
    const H = 185;
    const prices = [
      model.past3,
      model.past2,
      model.past1,
      livePrice,
      bullishTargets.day.price,
      bullishTargets.week.price,
      bullishTargets.month.price,
      bearishTargets.day.price,
      bearishTargets.week.price,
      bearishTargets.month.price,
      neutralTargets.day.price,
      neutralTargets.week.price,
      neutralTargets.month.price,
    ];
    const mn = Math.min(...prices) * 0.985;
    const mx = Math.max(...prices) * 1.015;
    const rng = mx - mn || 1;

    const gX = (i) => 44 + i * 105.3;
    const gY = (p) => H - 35 - ((p - mn) / rng) * (H - 60);

    const histPts = `${gX(0)},${gY(model.past3)} ${gX(1)},${gY(model.past2)} ${gX(2)},${gY(
      model.past1
    )} ${gX(3)},${gY(livePrice)}`;
    const getScenPts = (targ) =>
      `${gX(3)},${gY(livePrice)} ${gX(4)},${gY(targ.day.price)} ${gX(5)},${gY(
        targ.week.price
      )} ${gX(6)},${gY(targ.month.price)}`;

    const bullPts = getScenPts(bullishTargets);
    const bearPts = getScenPts(bearishTargets);
    const neuPts = getScenPts(neutralTargets);

    const stepLabels = ['T-3', 'T-2', 'T-1', 'Now', '+24h Band', '+7d Band', '+30d Band'];

    return (
      <Box sx={{ ...glassCard, p: { xs: 1.75, sm: 2.5 }, position: 'relative' }}>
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
              fontSize: '0.7rem',
              color: 'rgba(255,255,255,0.45)',
              fontFamily: "'Space Grotesk',sans-serif",
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.7px',
            }}
          >
            Realized Closes + ATR(14) Volatility Diffusion Envelopes
          </Typography>
          {hoveredIndex !== null && (
            <Typography
              sx={{
                fontSize: '0.72rem',
                fontFamily: "'JetBrains Mono', monospace",
                color: activeColor,
                fontWeight: 700,
              }}
            >
              {stepLabels[hoveredIndex]}: {fmtPrice(getPriceForStep(hoveredIndex, scenario))} (
              {hoveredPct >= 0 ? '+' : ''}
              {hoveredPct.toFixed(2)}%)
            </Typography>
          )}
        </Box>

        <Box sx={{ width: '100%', overflowX: 'auto', WebkitOverflowScrolling: 'touch', pb: 0.5 }}>
          <svg
            viewBox={`0 0 ${W} ${H}`}
            style={{
              display: 'block',
              width: '100%',
              minWidth: '500px',
              height: `${H}px`,
              overflow: 'visible',
            }}
          >
            <defs>
              <linearGradient id="activeGrad" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor={activeColor} stopOpacity="0.16" />
                <stop offset="100%" stopColor={activeColor} stopOpacity="0.0" />
              </linearGradient>
            </defs>

            {[0.25, 0.5, 0.75].map((f, idx) => (
              <line
                key={idx}
                x1="20"
                y1={(H - 35) * f}
                x2={W - 20}
                y2={(H - 35) * f}
                stroke="rgba(255,255,255,0.04)"
                strokeDasharray="3 3"
              />
            ))}

            <line
              x1={gX(3)}
              y1="10"
              x2={gX(3)}
              y2={H - 30}
              stroke="rgba(255,255,255,0.18)"
              strokeWidth="1"
              strokeDasharray="4 4"
            />
            <text
              x={gX(3)}
              y="12"
              textAnchor="middle"
              fill="rgba(255,255,255,0.45)"
              fontSize="7"
              fontFamily="'Space Grotesk',sans-serif"
              fontWeight="800"
            >
              NOW
            </text>

            <polygon
              points={`${gX(3)},${gY(livePrice)} ${gX(4)},${gY(day.price)} ${gX(5)},${gY(
                week.price
              )} ${gX(6)},${gY(month.price)} ${gX(6)},${H - 35} ${gX(3)},${H - 35}`}
              fill="url(#activeGrad)"
            />

            {hoveredIndex !== null && (
              <line
                x1={gX(hoveredIndex)}
                y1={10}
                x2={gX(hoveredIndex)}
                y2={H - 30}
                stroke={activeColor}
                strokeWidth="1.5"
                strokeDasharray="4 4"
              />
            )}

            <polyline fill="none" stroke="rgba(255,255,255,0.65)" strokeWidth="2.5" points={histPts} />

            <polyline
              fill="none"
              stroke={NEON_GREEN}
              strokeWidth={scenario === 'bullish' ? '2.5' : '1.2'}
              strokeDasharray={scenario === 'bullish' ? 'none' : '3 3'}
              points={bullPts}
              style={{ opacity: scenario === 'bullish' ? 1 : 0.4 }}
            />
            <polyline
              fill="none"
              stroke={NEON_RED}
              strokeWidth={scenario === 'bearish' ? '2.5' : '1.2'}
              strokeDasharray={scenario === 'bearish' ? 'none' : '3 3'}
              points={bearPts}
              style={{ opacity: scenario === 'bearish' ? 1 : 0.4 }}
            />
            <polyline
              fill="none"
              stroke={NEON_CYAN}
              strokeWidth={scenario === 'neutral' ? '2.5' : '1.2'}
              strokeDasharray={scenario === 'neutral' ? 'none' : '3 3'}
              points={neuPts}
              style={{ opacity: scenario === 'neutral' ? 1 : 0.4 }}
            />

            {[model.past3, model.past2, model.past1].map((p, i) => (
              <circle
                key={i}
                cx={gX(i)}
                cy={gY(p)}
                r={hoveredIndex === i ? 6.5 : 4}
                fill={hoveredIndex === i ? activeColor : 'rgba(255,255,255,0.85)'}
              />
            ))}

            {[livePrice, day.price, week.price, month.price].map((p, idx) => {
              const stepIdx = idx + 3;
              return (
                <circle
                  key={stepIdx}
                  cx={gX(stepIdx)}
                  cy={gY(p)}
                  r={hoveredIndex === stepIdx ? 7.5 : 5}
                  fill={activeColor}
                />
              );
            })}

            <text
              x={gX(0)}
              y={gY(model.past3) - 8}
              textAnchor="middle"
              fill="rgba(255,255,255,0.4)"
              fontSize="7.5"
              fontFamily="monospace"
            >
              {fmtPrice(model.past3)}
            </text>
            <text
              x={gX(6)}
              y={gY(month.price) - 8}
              textAnchor="middle"
              fill={activeColor}
              fontSize="7.5"
              fontFamily="monospace"
              fontWeight="700"
            >
              {fmtPrice(month.price)}
            </text>

            {stepLabels.map((l, i) => (
              <text
                key={i}
                x={gX(i)}
                y={H - 8}
                textAnchor="middle"
                fill={i === 3 ? '#fff' : hoveredIndex === i ? activeColor : 'rgba(255,255,255,0.45)'}
                fontSize="8.5"
                fontFamily="'Space Grotesk', sans-serif"
                fontWeight={i === 3 || hoveredIndex === i ? '800' : '500'}
                style={{ pointerEvents: 'none' }}
              >
                {l}
              </text>
            ))}

            {Array.from({ length: 7 }).map((_, i) => (
              <rect
                key={i}
                x={gX(i) - 35}
                y={10}
                width={70}
                height={H - 40}
                fill="transparent"
                style={{ cursor: 'pointer', pointerEvents: 'all' }}
                onMouseEnter={() => setHoveredIndex(i)}
                onMouseLeave={() => setHoveredIndex(null)}
                onClick={() => setHoveredIndex((prev) => (prev === i ? null : i))}
              />
            ))}
          </svg>
        </Box>
      </Box>
    );
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      {/* Explicit Statistical Volatility Scenario Simulator Disclaimer Banner */}
      <Box
        sx={{
          px: 2,
          py: 1,
          borderRadius: '10px',
          bgcolor: 'rgba(245, 158, 11, 0.08)',
          border: '1px solid rgba(245, 158, 11, 0.28)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 1,
        }}
      >
        <Typography
          sx={{
            fontSize: '0.74rem',
            fontWeight: 800,
            color: AMBER,
            fontFamily: "'Space Grotesk', sans-serif",
            letterSpacing: '0.4px',
          }}
        >
          Statistical Volatility Scenario Simulator (Not Financial Advice)
        </Typography>
        <Typography
          sx={{
            fontSize: '0.68rem',
            color: 'rgba(255,255,255,0.55)',
            fontFamily: "'Space Grotesk', sans-serif",
          }}
        >
          Modeled from realized Wilder ATR(14) ({model.atrPct.toFixed(2)}%) + 30-bar OLS regression drift
        </Typography>
      </Box>

      {/* Scenario Picker Row */}
      <Box
        sx={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 1.5,
        }}
      >
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.6 }}>
          <Typography
            sx={{
              fontSize: '0.68rem',
              color: 'rgba(255,255,255,0.45)',
              fontFamily: "'Space Grotesk',sans-serif",
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.7px',
            }}
          >
            Select Volatility Envelope Scenario
          </Typography>
          <Box className="scenario-toggle-container">
            <button
              type="button"
              className={`scenario-btn ${scenario === 'bullish' ? 'active-bullish' : ''}`}
              onClick={() => setScenario('bullish')}
            >
              Upper (+ATR Envelope)
            </button>
            <button
              type="button"
              className={`scenario-btn ${scenario === 'neutral' ? 'active-neutral' : ''}`}
              onClick={() => setScenario('neutral')}
            >
              Base (Regression Drift)
            </button>
            <button
              type="button"
              className={`scenario-btn ${scenario === 'bearish' ? 'active-bearish' : ''}`}
              onClick={() => setScenario('bearish')}
            >
              Lower (-ATR Envelope)
            </button>
          </Box>
        </Box>

        <Box
          sx={{
            px: 2,
            py: 1,
            borderRadius: '10px',
            bgcolor: 'rgba(0,0,0,0.28)',
            border: '1px solid rgba(255,255,255,0.06)',
            textAlign: { xs: 'left', sm: 'right' },
          }}
        >
          <Typography
            sx={{
              fontSize: '0.62rem',
              color: 'rgba(255,255,255,0.4)',
              display: 'block',
              mb: 0.2,
              fontWeight: 700,
            }}
          >
            ENVELOPE REGIME
          </Typography>
          <Typography
            sx={{
              fontWeight: 900,
              color: activeColor,
              fontSize: '0.86rem',
              fontFamily: "'Space Grotesk',sans-serif",
            }}
          >
            {scenario === 'bullish'
              ? 'UPPER VOLATILITY BAND'
              : scenario === 'bearish'
              ? 'LOWER VOLATILITY BAND'
              : 'MEAN REGRESSION DRIFT'}
          </Typography>
        </Box>
      </Box>

      {/* Projection Chart */}
      {projChart()}

      {/* Main Target Stats + Trade Simulator */}
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 310px), 1fr))',
          gap: 2,
        }}
      >
        {/* Left Card: Envelope Matrix */}
        <Card sx={{ ...glassCard, p: 0 }}>
          <CardContent sx={{ p: { xs: 1.75, sm: 2.5 } }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1.75 }}>
              <Typography
                sx={{
                  fontWeight: 700,
                  fontFamily: "'Space Grotesk',sans-serif",
                  color: '#f8fafc',
                  textTransform: 'uppercase',
                  letterSpacing: '0.8px',
                  fontSize: '0.84rem',
                }}
              >
                ATR Envelope Matrix
              </Typography>
              <Typography
                sx={{
                  fontSize: '0.72rem',
                  color: NEON_CYAN,
                  fontWeight: 700,
                  fontFamily: "'JetBrains Mono', monospace",
                }}
              >
                Stability: {model.stabilityScore.toFixed(0)}%
              </Typography>
            </Box>
            <Divider sx={{ bgcolor: 'rgba(255,255,255,0.06)', mb: 2 }} />

            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
              {[
                { label: '+24h Volatility Band', data: day, color: day.pct >= 0 ? NEON_GREEN : NEON_RED },
                { label: '+7d Volatility Band', data: week, color: week.pct >= 0 ? NEON_GREEN : NEON_RED },
                { label: '+30d Volatility Band', data: month, color: month.pct >= 0 ? NEON_GREEN : NEON_RED },
              ].map((row, idx) => (
                <Box
                  key={idx}
                  sx={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 1,
                    p: 1.25,
                    borderRadius: '8px',
                    bgcolor: 'rgba(255,255,255,0.015)',
                    border: '1px solid rgba(255,255,255,0.03)',
                  }}
                >
                  <Box sx={{ minWidth: 0 }}>
                    <Typography sx={{ fontSize: '0.78rem', color: '#f8fafc', fontWeight: 700 }}>
                      {row.label}
                    </Typography>
                    <Typography sx={{ fontSize: '0.62rem', color: 'rgba(255,255,255,0.35)' }}>
                      √T ATR(14) diffusion vs live price
                    </Typography>
                  </Box>
                  <Box sx={{ textAlign: 'right', flexShrink: 0 }}>
                    <Typography
                      sx={{
                        fontSize: '0.84rem',
                        color: '#f8fafc',
                        fontWeight: 700,
                        fontFamily: "'JetBrains Mono', monospace",
                      }}
                    >
                      {fmtPrice(row.data.price)}
                    </Typography>
                    <Typography sx={{ fontSize: '0.74rem', color: row.color, fontWeight: 700 }}>
                      {row.data.pct >= 0 ? '+' : ''}
                      {row.data.pct.toFixed(2)}%
                    </Typography>
                  </Box>
                </Box>
              ))}
            </Box>

            <Box
              sx={{
                mt: 2,
                p: 1.25,
                bgcolor: 'rgba(0,0,0,0.22)',
                borderRadius: '8px',
                border: '1px solid rgba(255,255,255,0.04)',
              }}
            >
              <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.75 }}>
                <Typography sx={{ fontSize: '0.65rem', color: 'rgba(255,255,255,0.45)', fontWeight: 600 }}>
                  Regime Stability Index (ADX / ATR):
                </Typography>
                <Typography sx={{ fontSize: '0.72rem', fontWeight: 800, color: activeColor }}>
                  {model.stabilityScore.toFixed(0)}%
                </Typography>
              </Box>
              <Box sx={{ height: '6px', bgcolor: 'rgba(255,255,255,0.05)', borderRadius: '3px', overflow: 'hidden' }}>
                <Box
                  sx={{
                    width: `${model.stabilityScore}%`,
                    height: '100%',
                    bgcolor: activeColor,
                    borderRadius: '3px',
                    transition: 'width 0.5s ease',
                  }}
                />
              </Box>
            </Box>
          </CardContent>
        </Card>

        {/* Right Card: Leveraged Scenario Simulator */}
        <Card sx={{ ...glassCard, p: 0 }}>
          <CardContent sx={{ p: { xs: 1.75, sm: 2.5 } }}>
            <Box
              sx={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 1,
                mb: 1.75,
              }}
            >
              <Typography
                sx={{
                  fontWeight: 700,
                  fontFamily: "'Space Grotesk',sans-serif",
                  color: '#f8fafc',
                  textTransform: 'uppercase',
                  letterSpacing: '0.8px',
                  fontSize: '0.84rem',
                }}
              >
                Leveraged Scenario Simulator
              </Typography>
              <Box sx={{ display: 'flex', gap: 0.5, bgcolor: 'rgba(0,0,0,0.35)', p: 0.4, borderRadius: '6px' }}>
                <button
                  type="button"
                  onClick={() => setTradeType('LONG')}
                  style={{
                    background: tradeType === 'LONG' ? 'rgba(57, 255, 20, 0.14)' : 'transparent',
                    border: 'none',
                    color: tradeType === 'LONG' ? NEON_GREEN : 'rgba(255,255,255,0.4)',
                    padding: '4px 10px',
                    fontSize: '0.68rem',
                    fontWeight: 700,
                    borderRadius: '4px',
                    cursor: 'pointer',
                  }}
                >
                  LONG
                </button>
                <button
                  type="button"
                  onClick={() => setTradeType('SHORT')}
                  style={{
                    background: tradeType === 'SHORT' ? 'rgba(255, 85, 85, 0.14)' : 'transparent',
                    border: 'none',
                    color: tradeType === 'SHORT' ? NEON_RED : 'rgba(255,255,255,0.4)',
                    padding: '4px 10px',
                    fontSize: '0.68rem',
                    fontWeight: 700,
                    borderRadius: '4px',
                    cursor: 'pointer',
                  }}
                >
                  SHORT
                </button>
              </Box>
            </Box>
            <Divider sx={{ bgcolor: 'rgba(255,255,255,0.06)', mb: 2 }} />

            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
                <Box>
                  <Typography sx={{ fontSize: '0.62rem', color: 'rgba(255,255,255,0.45)', mb: 0.5, fontWeight: 700 }}>
                    SIMULATED ENTRY PRICE
                  </Typography>
                  <input
                    type="number"
                    value={customEntry}
                    onChange={(e) => setCustomEntry(e.target.value)}
                    style={{
                      width: '100%',
                      background: 'rgba(0,0,0,0.35)',
                      border: '1px solid rgba(255,255,255,0.1)',
                      borderRadius: '6px',
                      color: '#fff',
                      padding: '8px 10px',
                      fontSize: '0.8rem',
                      fontFamily: "'JetBrains Mono', monospace",
                      outline: 'none',
                    }}
                  />
                </Box>

                <Box>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
                    <Typography sx={{ fontSize: '0.62rem', color: 'rgba(255,255,255,0.45)', fontWeight: 700 }}>
                      LEVERAGE
                    </Typography>
                    <Typography sx={{ fontSize: '0.74rem', color: NEON_CYAN, fontWeight: 800, fontFamily: 'monospace' }}>
                      {leverage}x
                    </Typography>
                  </Box>
                  <input
                    type="range"
                    min="1"
                    max="50"
                    value={leverage}
                    onChange={(e) => setLeverage(parseInt(e.target.value, 10))}
                    style={{
                      width: '100%',
                      accentColor: NEON_CYAN,
                      cursor: 'pointer',
                      marginTop: '10px',
                    }}
                  />
                </Box>
              </Box>

              <Box
                sx={{
                  p: 1.5,
                  borderRadius: '8px',
                  bgcolor: 'rgba(0,0,0,0.22)',
                  border: '1px solid rgba(255,255,255,0.04)',
                }}
              >
                <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 1 }}>
                  {[
                    {
                      l: 'Est. Liq. Price',
                      v: liqPrice !== null ? fmtPrice(liqPrice) : 'None (1x)',
                      c: liqWarning ? NEON_RED : '#cbd5e1',
                    },
                    {
                      l: 'Risk : Reward',
                      v: `1 : ${riskRewardRatio}`,
                      c: parseFloat(riskRewardRatio) >= 2 ? NEON_GREEN : AMBER,
                    },
                    { l: '2×ATR Stop', v: fmtPrice(slPrice), c: NEON_RED },
                  ].map((m, idx) => (
                    <Box key={idx} sx={{ textAlign: 'center', minWidth: 0 }}>
                      <Typography sx={{ fontSize: '0.58rem', color: 'rgba(255,255,255,0.4)', mb: 0.25 }}>
                        {m.l}
                      </Typography>
                      <Typography
                        sx={{
                          fontWeight: 700,
                          color: m.c,
                          fontSize: '0.75rem',
                          fontFamily: 'monospace',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {m.v}
                      </Typography>
                    </Box>
                  ))}
                </Box>
                {liqWarning && (
                  <Box
                    sx={{
                      mt: 1.25,
                      p: 0.85,
                      borderRadius: '6px',
                      bgcolor: 'rgba(255,85,85,0.12)',
                      border: `1px solid ${NEON_RED}`,
                      textAlign: 'center',
                    }}
                  >
                    <Typography sx={{ fontSize: '0.62rem', color: NEON_RED, fontWeight: 800 }}>
                      LIQUIDATION REACHED BEFORE 2×ATR STOP — REDUCE LEVERAGE
                    </Typography>
                  </Box>
                )}
              </Box>

              <Box>
                <Typography
                  sx={{
                    fontSize: '0.62rem',
                    color: 'rgba(255,255,255,0.45)',
                    mb: 0.8,
                    fontWeight: 700,
                    textTransform: 'uppercase',
                  }}
                >
                  Simulated Scenario ROE
                </Typography>
                <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 1 }}>
                  {[
                    { l: '24h ROE', v: roiDay },
                    { l: '7d ROE', v: roiWeek },
                    { l: '30d ROE', v: roiMonth },
                  ].map((roi, idx) => (
                    <Box
                      key={idx}
                      sx={{
                        p: 1,
                        borderRadius: '6px',
                        bgcolor: 'rgba(255,255,255,0.02)',
                        border: '1px solid rgba(255,255,255,0.04)',
                        textAlign: 'center',
                      }}
                    >
                      <Typography sx={{ fontSize: '0.58rem', color: 'rgba(255,255,255,0.4)', mb: 0.25 }}>
                        {roi.l}
                      </Typography>
                      <Typography
                        sx={{
                          fontWeight: 800,
                          color: roi.v >= 0 ? NEON_GREEN : NEON_RED,
                          fontSize: '0.78rem',
                          fontFamily: 'monospace',
                        }}
                      >
                        {roi.v >= 0 ? '+' : ''}
                        {roi.v.toFixed(1)}%
                      </Typography>
                    </Box>
                  ))}
                </Box>
              </Box>
            </Box>
          </CardContent>
        </Card>
      </Box>

      {/* Real Statistical Driver Metrics */}
      <Card sx={{ ...glassCard, p: 0 }}>
        <CardContent sx={{ p: { xs: 1.75, sm: 2.5 } }}>
          <Typography
            sx={{
              fontWeight: 700,
              fontFamily: "'Space Grotesk',sans-serif",
              color: '#f8fafc',
              textTransform: 'uppercase',
              letterSpacing: '0.8px',
              fontSize: '0.84rem',
              mb: 1.75,
            }}
          >
            Statistical Model Inputs (Verified OHLCV)
          </Typography>
          <Divider sx={{ bgcolor: 'rgba(255,255,255,0.06)', mb: 2 }} />
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))',
              gap: 1.75,
            }}
          >
            {[
              {
                l: 'Wilder ATR (14)',
                v: `${fmtPrice(model.atr14)} (${model.atrPct.toFixed(2)}%)`,
                stat: model.atrPct > 3.5 ? 'Wide Dispersion' : 'Controlled Range',
                c: model.atrPct > 3.5 ? NEON_RED : NEON_CYAN,
                desc: 'Determines the ±1σ square-root-of-time volatility envelope width.',
              },
              {
                l: '30-Bar Regression Slope',
                v: `${model.regSlopePct >= 0 ? '+' : ''}${model.regSlopePct.toFixed(3)}% / bar`,
                stat: model.regSlopePct >= 0 ? 'Positive Drift' : 'Negative Drift',
                c: model.regSlopePct >= 0 ? NEON_GREEN : NEON_RED,
                desc: 'Ordinary least-squares linear slope over the latest 30 candle closes.',
              },
              {
                l: 'ADX (14) & RSI (14)',
                v: `ADX ${model.adxVal !== null ? model.adxVal.toFixed(1) : '—'} • RSI ${
                  model.rsiVal !== null ? model.rsiVal.toFixed(1) : '—'
                }`,
                stat:
                  model.adxVal !== null && model.adxVal > 25
                    ? 'Trending Regime'
                    : 'Mean-Reverting',
                c: model.adxVal !== null && model.adxVal > 25 ? NEON_CYAN : AMBER,
                desc: 'Realized trend strength and momentum oscillation from loaded candles.',
              },
              {
                l: 'Chaikin Money Flow (20)',
                v:
                  model.cmfVal !== null
                    ? `${model.cmfVal >= 0 ? '+' : ''}${model.cmfVal.toFixed(3)}`
                    : 'Insufficient data',
                stat:
                  model.cmfVal === null
                    ? 'Unavailable'
                    : model.cmfVal > 0.05
                    ? 'Net Accumulation'
                    : model.cmfVal < -0.05
                    ? 'Net Distribution'
                    : 'Neutral Volume',
                c:
                  model.cmfVal !== null && model.cmfVal > 0.05
                    ? NEON_GREEN
                    : model.cmfVal !== null && model.cmfVal < -0.05
                    ? NEON_RED
                    : AMBER,
                desc: '20-period volume-weighted close location value.',
              },
            ].map((driver, idx) => (
              <Box
                key={idx}
                sx={{
                  p: 1.5,
                  borderRadius: '8px',
                  bgcolor: 'rgba(255,255,255,0.015)',
                  border: '1px solid rgba(255,255,255,0.04)',
                }}
              >
                <Typography
                  sx={{
                    fontSize: '0.62rem',
                    color: 'rgba(255,255,255,0.45)',
                    fontWeight: 700,
                    mb: 0.5,
                    textTransform: 'uppercase',
                  }}
                >
                  {driver.l}
                </Typography>
                <Box sx={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', gap: 0.75, mb: 0.5 }}>
                  <Typography sx={{ fontWeight: 800, fontSize: '0.88rem', fontFamily: 'monospace' }}>
                    {driver.v}
                  </Typography>
                  <Typography sx={{ fontSize: '0.62rem', color: driver.c, fontWeight: 700 }}>
                    ({driver.stat})
                  </Typography>
                </Box>
                <Typography sx={{ fontSize: '0.64rem', color: 'rgba(255,255,255,0.35)', lineHeight: 1.45 }}>
                  {driver.desc}
                </Typography>
              </Box>
            ))}
          </Box>
        </CardContent>
      </Card>

      {/* Open Scenario Ticket Summary Button */}
      <Box sx={{ textAlign: 'center', mt: 0.5, pb: 1 }}>
        <Button
          onClick={() => setModalOpen(true)}
          variant="contained"
          sx={{
            bgcolor: NEON_GREEN,
            color: '#000',
            borderRadius: '20px',
            px: { xs: 3, sm: 5 },
            py: 1,
            fontWeight: 800,
            fontFamily: "'Space Grotesk',sans-serif",
            textTransform: 'none',
            fontSize: '0.86rem',
            boxShadow: '0 0 15px rgba(57,255,20,0.2)',
            '&:hover': { bgcolor: '#64ff44', boxShadow: '0 8px 24px rgba(57,255,20,0.35)' },
          }}
        >
          View Statistical Scenario Ticket
        </Button>
      </Box>

      {/* Scenario Ticket Modal */}
      {modalOpen && (
        <Box
          onClick={() => setModalOpen(false)}
          sx={{
            position: 'fixed',
            inset: 0,
            bgcolor: 'rgba(5,8,16,0.88)',
            backdropFilter: 'blur(14px)',
            zIndex: 10001,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            p: { xs: 1.5, sm: 2 },
          }}
        >
          <Box
            onClick={(e) => e.stopPropagation()}
            sx={{
              width: '100%',
              maxWidth: '540px',
              maxHeight: '90dvh',
              overflowY: 'auto',
              bgcolor: 'rgba(10,14,23,0.98)',
              border: `2px solid ${activeColor}`,
              boxShadow: `0 0 40px ${activeColor}33`,
              borderRadius: '16px',
            }}
          >
            <Box
              sx={{
                bgcolor: `${activeColor}12`,
                borderBottom: `1px solid ${activeColor}22`,
                px: { xs: 2, sm: 3 },
                py: 1.75,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 1,
                flexWrap: 'wrap',
              }}
            >
              <Typography
                sx={{
                  color: activeColor,
                  fontWeight: 800,
                  fontSize: '0.9rem',
                  fontFamily: "'Space Grotesk',sans-serif",
                }}
              >
                STATISTICAL VOLATILITY SCENARIO TICKET
              </Typography>
              <Typography sx={{ color: 'rgba(255,255,255,0.45)', fontSize: '0.75rem', fontWeight: 700 }}>
                {coinName}/USDT · {timeframe}
              </Typography>
            </Box>

            <Box sx={{ p: { xs: 2, sm: 3 }, display: 'flex', flexDirection: 'column', gap: 2 }}>
              <Box
                sx={{
                  px: 1.5,
                  py: 0.85,
                  borderRadius: '8px',
                  bgcolor: 'rgba(245,158,11,0.1)',
                  border: '1px solid rgba(245,158,11,0.3)',
                }}
              >
                <Typography sx={{ fontSize: '0.68rem', color: AMBER, fontWeight: 700 }}>
                  Statistical Volatility Scenario Simulator — Not Financial Advice. Envelopes reflect historical ATR dispersion, not guaranteed future prices.
                </Typography>
              </Box>

              <Box className="trade-ticket">
                <Typography
                  sx={{
                    fontSize: '0.65rem',
                    color: 'rgba(255,255,255,0.45)',
                    fontWeight: 700,
                    mb: 1.5,
                    letterSpacing: '0.5px',
                    textAlign: 'center',
                    textTransform: 'uppercase',
                  }}
                >
                  Simulated Risk / Envelope Parameters
                </Typography>
                <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 1.5 }}>
                  {[
                    { label: 'Entry Price', value: fmtPrice(entry), c: '#fff' },
                    { label: '2×ATR Stop Loss', value: fmtPrice(slPrice), c: NEON_RED },
                    { label: '30d Envelope Band', value: fmtPrice(month.price), c: activeColor },
                    { label: 'Leverage', value: `${leverage}x (${tradeType})`, c: NEON_CYAN },
                    {
                      label: 'Risk / Reward',
                      value: `1 : ${riskRewardRatio}`,
                      c: parseFloat(riskRewardRatio) >= 2 ? NEON_GREEN : AMBER,
                    },
                    {
                      label: 'Simulated 30d ROE',
                      value: `${roiMonth >= 0 ? '+' : ''}${roiMonth.toFixed(1)}%`,
                      c: roiMonth >= 0 ? NEON_GREEN : NEON_RED,
                    },
                  ].map((tk, i) => (
                    <Box key={i} sx={{ borderBottom: '1px solid rgba(255,255,255,0.06)', pb: 0.75 }}>
                      <Typography sx={{ fontSize: '0.58rem', color: 'rgba(255,255,255,0.4)', mb: 0.2 }}>
                        {tk.label}
                      </Typography>
                      <Typography sx={{ fontSize: '0.8rem', fontWeight: 800, color: tk.c, fontFamily: 'monospace' }}>
                        {tk.value}
                      </Typography>
                    </Box>
                  ))}
                </Box>
              </Box>

              <Divider sx={{ bgcolor: 'rgba(255,255,255,0.06)' }} />
              <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
                <Button
                  onClick={() => setModalOpen(false)}
                  variant="contained"
                  sx={{
                    bgcolor: activeColor,
                    color: '#000',
                    fontWeight: 700,
                    borderRadius: '8px',
                    px: 3,
                    fontFamily: "'Space Grotesk',sans-serif",
                    '&:hover': { bgcolor: '#fff' },
                  }}
                >
                  Close
                </Button>
              </Box>
            </Box>
          </Box>
        </Box>
      )}
    </Box>
  );
};

export default PredictionsTab;
