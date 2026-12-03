import React, { useId } from 'react';
import { Box, Typography } from '@mui/material';

/**
 * Eclipvion "Candle Hex" Official Brand Logo
 * - Rounded Hexagon filled with linear-gradient(135deg, #38BDF8 0%, #2563EB 100%)
 * - Bold "#F8FAFC" Candlestick "E" (top bar medium, middle bar longest, bottom bar short)
 * - Subtle outer glow: drop-shadow(0 0 12px rgba(56, 189, 248, 0.45))
 * - Wordmark: "ECLIP" (#F8FAFC) + "VION" (sky-blue gradient #38BDF8 -> #2563EB)
 * - Tagline: "Real Market. Zero Risk." (#94A3B8)
 */
function EclipvionLogo({
  size = 30,
  compact = false,
  showBadge = false,
  badgeText = 'PRO',
  showTagline = true,
}) {
  const uid = useId().replace(/:/g, '');

  return (
    <Box
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: compact ? 0 : 1.1,
        minWidth: 0,
        userSelect: 'none',
      }}
    >
      {/* "Candle Hex" Rounded Hexagon + Candlestick E */}
      <Box
        className="candle-hex-emblem"
        sx={{
          width: size,
          height: size,
          flexShrink: 0,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          filter: 'drop-shadow(0 0 12px rgba(56, 189, 248, 0.45))',
          transition: 'transform 0.2s ease, filter 0.2s ease',
        }}
      >
        <svg
          width={size}
          height={size}
          viewBox="0 0 40 40"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            <linearGradient
              id={`candleHexGrad_${uid}`}
              x1="3.6"
              y1="2"
              x2="36.4"
              y2="38"
              gradientUnits="userSpaceOnUse"
            >
              <stop offset="0%" stopColor="#38BDF8" />
              <stop offset="100%" stopColor="#2563EB" />
            </linearGradient>
          </defs>

          {/* Rounded Hexagon Base */}
          <path
            d="M17.6 3.1Q20 1.7 22.4 3.1L34.0 9.8Q36.4 11.2 36.4 14.0V26.0Q36.4 28.8 34.0 30.2L22.4 36.9Q20 38.3 17.6 36.9L6.0 30.2Q3.6 28.8 3.6 26.0V14.0Q3.6 11.2 6.0 9.8Z"
            fill={`url(#candleHexGrad_${uid})`}
            stroke="rgba(248, 250, 252, 0.22)"
            strokeWidth="1"
          />

          {/* Bold Candlestick "E" in #F8FAFC */}
          {/* Vertical Spine */}
          <rect x="11.4" y="10.4" width="3.8" height="19.2" rx="1.3" fill="#F8FAFC" />

          {/* Top Bar — Medium Length + Candlestick Wick */}
          <rect x="13.4" y="10.4" width="12.4" height="3.8" rx="1.3" fill="#F8FAFC" />
          <line
            x1="25.8"
            y1="12.3"
            x2="28.8"
            y2="12.3"
            stroke="#F8FAFC"
            strokeWidth="1.7"
            strokeLinecap="round"
          />

          {/* Middle Bar — Longest Length + Candlestick Wick */}
          <rect x="13.4" y="18.1" width="15.6" height="3.8" rx="1.3" fill="#F8FAFC" />
          <line
            x1="29.0"
            y1="20.0"
            x2="32.0"
            y2="20.0"
            stroke="#F8FAFC"
            strokeWidth="1.7"
            strokeLinecap="round"
          />

          {/* Bottom Bar — Short Length + Candlestick Wick */}
          <rect x="13.4" y="25.8" width="9.2" height="3.8" rx="1.3" fill="#F8FAFC" />
          <line
            x1="22.6"
            y1="27.7"
            x2="25.4"
            y2="27.7"
            stroke="#F8FAFC"
            strokeWidth="1.7"
            strokeLinecap="round"
          />
        </svg>
      </Box>

      {!compact && (
        <Box sx={{ display: 'flex', flexDirection: 'column', minWidth: 0, lineHeight: 1 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0 }}>
            <Typography
              component="span"
              sx={{
                fontFamily: "'Space Grotesk', sans-serif",
                fontWeight: 800,
                fontSize: size >= 34 ? '1.18rem' : size >= 28 ? '1.02rem' : '0.88rem',
                letterSpacing: '0.09em',
                lineHeight: 1.05,
                color: '#F8FAFC',
                whiteSpace: 'nowrap',
              }}
            >
              ECLIP
              <Box
                component="span"
                sx={{
                  background: 'linear-gradient(135deg, #38BDF8 0%, #2563EB 100%)',
                  WebkitBackgroundClip: 'text',
                  WebkitTextFillColor: 'transparent',
                }}
              >
                VION
              </Box>
            </Typography>

            {showBadge && (
              <Box
                component="span"
                sx={{
                  px: 0.7,
                  py: 0.16,
                  borderRadius: '5px',
                  bgcolor: 'rgba(56, 189, 248, 0.14)',
                  border: '1px solid rgba(56, 189, 248, 0.38)',
                  color: 'var(--brand-sky)',
                  fontFamily: "'Space Grotesk', sans-serif",
                  fontWeight: 800,
                  fontSize: '0.56rem',
                  letterSpacing: '0.08em',
                  lineHeight: 1.1,
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
              >
                {badgeText}
              </Box>
            )}
          </Box>

          {showTagline && (
            <Typography
              variant="caption"
              sx={{
                fontSize: size >= 34 ? '0.66rem' : size >= 28 ? '0.58rem' : '0.54rem',
                fontWeight: 600,
                letterSpacing: '0.03em',
                color: '#94A3B8',
                mt: 0.25,
                lineHeight: 1.1,
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              Real Market. Zero Risk.
            </Typography>
          )}
        </Box>
      )}
    </Box>
  );
}

export default EclipvionLogo;
