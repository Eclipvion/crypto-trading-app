import React from 'react';
import {
  Box,
  Typography,
  Card,
  CardContent,
  Divider,
  Button,
} from '@mui/material';

import BarChartIcon from '@mui/icons-material/BarChart';
import RefreshIcon from '@mui/icons-material/Refresh';

import { NEON_GREEN, NEON_RED, NEON_CYAN, glassCard, fmtPrice } from './constants';

const PatternIcon = ({ name, bullish }) => {
  const stroke = bullish ? NEON_GREEN : NEON_RED;

  if (name === 'Bullish Flag') {
    return (
      <svg width="56" height="38">
        <line x1="12" y1="33" x2="12" y2="8" stroke={NEON_GREEN} strokeWidth="2.5" />
        <polygon
          points="12,8 32,11 29,20 12,16"
          fill="rgba(57,255,20,0.15)"
          stroke={NEON_GREEN}
          strokeWidth="1.5"
        />
        <path d="M 29,16 L 42,9" stroke={NEON_GREEN} strokeWidth="2" strokeDasharray="2 2" />
        <path d="M 37,7 L 43,8 L 41,14" fill="none" stroke={NEON_GREEN} strokeWidth="2" />
      </svg>
    );
  }
  if (name === 'Double Bottom') {
    return (
      <svg width="56" height="38">
        <path
          d="M 6,10 L 16,26 L 26,16 L 36,26 L 46,6"
          fill="none"
          stroke={NEON_GREEN}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path d="M 42,10 L 46,6 L 50,10" fill="none" stroke={NEON_GREEN} strokeWidth="2" />
      </svg>
    );
  }
  if (name === 'Double Top') {
    return (
      <svg width="56" height="38">
        <path
          d="M 6,28 L 16,10 L 26,22 L 36,10 L 46,30"
          fill="none"
          stroke={NEON_RED}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path d="M 42,26 L 46,30 L 50,26" fill="none" stroke={NEON_RED} strokeWidth="2" />
      </svg>
    );
  }
  if (name.includes('Engulfing')) {
    return (
      <svg width="56" height="38">
        <rect
          x="16"
          y="14"
          width="8"
          height="12"
          fill="none"
          stroke="rgba(255,255,255,0.45)"
          strokeWidth="1.5"
        />
        <line x1="20" y1="10" x2="20" y2="30" stroke="rgba(255,255,255,0.45)" strokeWidth="1.2" />
        <rect
          x="30"
          y="8"
          width="11"
          height="22"
          fill={bullish ? 'rgba(57,255,20,0.2)' : 'rgba(255,85,85,0.2)'}
          stroke={stroke}
          strokeWidth="1.8"
        />
        <line x1="35.5" y1="4" x2="35.5" y2="34" stroke={stroke} strokeWidth="1.5" />
      </svg>
    );
  }
  if (name === 'Hammer' || name === 'Shooting Star') {
    const isHammer = name === 'Hammer';
    return (
      <svg width="56" height="38">
        <line x1="28" y1="5" x2="28" y2="33" stroke={stroke} strokeWidth="1.8" />
        <rect
          x="22"
          y={isHammer ? '7' : '23'}
          width="12"
          height="8"
          fill={bullish ? 'rgba(57,255,20,0.22)' : 'rgba(255,85,85,0.22)'}
          stroke={stroke}
          strokeWidth="1.8"
        />
      </svg>
    );
  }
  return (
    <svg width="56" height="38">
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={bullish ? '8,28 20,22 30,25 46,9' : '8,10 20,16 30,13 46,29'}
      />
    </svg>
  );
};

const PatternsTab = ({ coinName, timeframe, analysis, onRefreshCandles }) => {
  const patterns = analysis?.patterns || [];
  const candleCount = analysis?.candleCount || 0;

  return (
    <Box>
      <Card sx={{ ...glassCard, mb: 2.5, p: 0 }}>
        <CardContent sx={{ p: { xs: 1.75, sm: 2.5 } }}>
          <Box
            sx={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 1,
              mb: 2,
            }}
          >
            <Box>
              <Typography
                sx={{
                  fontWeight: 700,
                  fontFamily: "'Space Grotesk',sans-serif",
                  color: '#f8fafc',
                  textTransform: 'uppercase',
                  letterSpacing: '0.8px',
                  fontSize: '0.88rem',
                }}
              >
                Closed-Candle OHLCV Pattern Detection
              </Typography>
              <Typography
                sx={{
                  fontSize: '0.7rem',
                  color: 'rgba(255,255,255,0.4)',
                  fontFamily: "'Space Grotesk',sans-serif",
                  mt: 0.25,
                }}
              >
                Evaluated across {candleCount} real {timeframe} candles with Wilder&apos;s ATR(14) targets
              </Typography>
            </Box>

            <Box
              sx={{
                display: 'flex',
                alignItems: 'center',
                gap: 1,
                bgcolor: 'rgba(0,0,0,0.25)',
                px: 1.75,
                py: 0.5,
                borderRadius: '14px',
                border: '1px solid rgba(255,255,255,0.06)',
              }}
            >
              <Typography sx={{ fontSize: '0.72rem', color: 'rgba(255,255,255,0.4)', fontWeight: 600 }}>
                Detected:
              </Typography>
              <Typography
                sx={{
                  fontWeight: 700,
                  color: patterns.length > 0 ? NEON_GREEN : NEON_CYAN,
                  fontFamily: "'Space Grotesk',sans-serif",
                  fontSize: '0.8rem',
                }}
              >
                {analysis
                  ? `${patterns.length} formation${patterns.length !== 1 ? 's' : ''}`
                  : 'Loading…'}
              </Typography>
            </Box>
          </Box>

          <Divider sx={{ bgcolor: 'rgba(255,255,255,0.06)', mb: 2.5 }} />

          {!analysis ? (
            <Box
              sx={{
                py: 5,
                px: 2,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 1.5,
                bgcolor: 'rgba(0,0,0,0.2)',
                borderRadius: '10px',
                textAlign: 'center',
              }}
            >
              <Typography
                sx={{
                  color: 'rgba(255,255,255,0.45)',
                  fontFamily: "'Space Grotesk',sans-serif",
                  fontSize: '0.82rem',
                }}
              >
                Loading OHLCV candle formations…
              </Typography>
            </Box>
          ) : candleCount < 30 ? (
            <Box
              sx={{
                py: 5,
                px: 2,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 1.5,
                bgcolor: 'rgba(0,0,0,0.2)',
                borderRadius: '10px',
                textAlign: 'center',
              }}
            >
              <BarChartIcon sx={{ fontSize: 40, color: 'rgba(255,255,255,0.2)' }} />
              <Typography
                sx={{
                  color: 'rgba(255,255,255,0.45)',
                  fontFamily: "'Space Grotesk',sans-serif",
                  fontSize: '0.82rem',
                }}
              >
                Insufficient data (requires at least 30 closed candles; {candleCount} available)
              </Typography>
            </Box>
          ) : patterns.length === 0 ? (
            <Box
              sx={{
                py: 5,
                px: 2,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: 1.5,
                bgcolor: 'rgba(0,0,0,0.2)',
                borderRadius: '10px',
                textAlign: 'center',
              }}
            >
              <BarChartIcon sx={{ fontSize: 42, color: 'rgba(0,229,255,0.28)' }} />
              <Typography
                sx={{
                  color: '#f8fafc',
                  fontWeight: 700,
                  fontFamily: "'Space Grotesk',sans-serif",
                  fontSize: '0.86rem',
                }}
              >
                No Confirmed Formations on Latest Closed Candle
              </Typography>
              <Typography
                sx={{
                  color: 'rgba(255,255,255,0.4)',
                  fontFamily: "'Space Grotesk',sans-serif",
                  fontSize: '0.78rem',
                  maxWidth: '480px',
                }}
              >
                {coinName}/USDT ({timeframe}) currently shows no strict Engulfing, Hammer/Shooting Star,
                Double Top/Bottom, Bullish Flag, or 2× Volume Breakout on closed bars.
              </Typography>
            </Box>
          ) : (
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 270px), 1fr))',
                gap: 2,
              }}
            >
              {patterns.map((p, i) => (
                <Card
                  key={`${p.name}-${i}`}
                  sx={{
                    ...glassCard,
                    border: `1px solid ${
                      p.bullish ? 'rgba(57,255,20,0.2)' : 'rgba(255,85,85,0.2)'
                    }`,
                    p: 0,
                  }}
                >
                  <CardContent sx={{ p: 2 }}>
                    <Box
                      sx={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'flex-start',
                        mb: 1.5,
                      }}
                    >
                      <Box>
                        <Typography
                          sx={{
                            fontWeight: 700,
                            fontFamily: "'Space Grotesk',sans-serif",
                            fontSize: '0.88rem',
                          }}
                        >
                          {p.name}
                        </Typography>
                        <Typography
                          sx={{
                            color: p.bullish ? NEON_GREEN : NEON_RED,
                            fontWeight: 700,
                            fontSize: '0.68rem',
                            textTransform: 'uppercase',
                            letterSpacing: '0.5px',
                          }}
                        >
                          {p.type || (p.bullish ? 'BULLISH FORMATION' : 'BEARISH FORMATION')}
                        </Typography>
                      </Box>
                      <PatternIcon name={p.name} bullish={p.bullish} />
                    </Box>

                    <Typography
                      sx={{
                        color: 'rgba(255,255,255,0.52)',
                        fontSize: '0.78rem',
                        mb: 2,
                        lineHeight: 1.45,
                      }}
                    >
                      {p.desc}
                    </Typography>

                    <Box
                      sx={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                        gap: 1,
                        mb: 1.5,
                      }}
                    >
                      {[
                        {
                          l: 'ATR TARGET',
                          v: fmtPrice(p.target),
                          c: p.bullish ? NEON_GREEN : NEON_RED,
                        },
                        { l: 'INVALIDATION', v: fmtPrice(p.inv), c: NEON_RED },
                      ].map((x, j) => (
                        <Box
                          key={j}
                          sx={{
                            p: 1,
                            bgcolor: 'rgba(255,255,255,0.02)',
                            border: '1px solid rgba(255,255,255,0.04)',
                            borderRadius: '6px',
                          }}
                        >
                          <Typography
                            sx={{
                              fontSize: '0.6rem',
                              color: 'rgba(255,255,255,0.4)',
                              display: 'block',
                              fontWeight: 600,
                              mb: 0.25,
                            }}
                          >
                            {x.l}
                          </Typography>
                          <Typography
                            sx={{
                              fontWeight: 700,
                              color: x.c,
                              fontFamily: "'JetBrains Mono', monospace",
                              fontSize: '0.78rem',
                            }}
                          >
                            {x.v}
                          </Typography>
                        </Box>
                      ))}
                    </Box>

                    <Box
                      sx={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        p: 1,
                        bgcolor: 'rgba(0,0,0,0.2)',
                        borderRadius: '6px',
                      }}
                    >
                      <Typography sx={{ fontSize: '0.66rem', color: 'rgba(255,255,255,0.4)' }}>
                        BASIS
                      </Typography>
                      <Typography
                        sx={{
                          fontWeight: 700,
                          color: NEON_CYAN,
                          fontSize: '0.7rem',
                          fontFamily: "'Space Grotesk',sans-serif",
                        }}
                      >
                        Closed OHLCV + ATR(14)
                      </Typography>
                    </Box>
                  </CardContent>
                </Card>
              ))}
            </Box>
          )}

          {onRefreshCandles && (
            <Box sx={{ mt: 3, textAlign: 'center' }}>
              <Button
                onClick={onRefreshCandles}
                variant="outlined"
                startIcon={<RefreshIcon sx={{ fontSize: 16 }} />}
                sx={{
                  borderColor: NEON_GREEN,
                  color: NEON_GREEN,
                  borderRadius: '20px',
                  px: 3.5,
                  py: 0.8,
                  fontWeight: 700,
                  fontFamily: "'Space Grotesk',sans-serif",
                  textTransform: 'none',
                  '&:hover': {
                    borderColor: '#64ff44',
                    bgcolor: 'rgba(57,255,20,0.07)',
                    boxShadow: '0 6px 16px rgba(57,255,20,0.2)',
                  },
                }}
              >
                Refresh Closed Candles
              </Button>
            </Box>
          )}
        </CardContent>
      </Card>
    </Box>
  );
};

export default PatternsTab;
