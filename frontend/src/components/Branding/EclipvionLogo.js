import React, { useId } from 'react';
import { Box, Typography } from '@mui/material';

/**
 * Eclipvion Pro Crypto Exchange Logo (Bybit / OKX Inspired Obsidian + Exchange Gold #F7A600)
 * Pure inline SVG — zero external image dependencies, crisp at every DPI.
 */
function EclipvionLogo({
  size = 30,
  compact = false,
  showBadge = false,
  badgeText = 'PRO',
  subtitle = '',
}) {
  const uid = useId().replace(/:/g, '');

  return (
    <Box
      sx={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: compact ? 0 : 1.05,
        minWidth: 0,
        userSelect: 'none',
      }}
    >
      {/* Geometric Obsidian + Exchange Gold Crest */}
      <Box
        sx={{
          width: size,
          height: size,
          flexShrink: 0,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          filter: 'drop-shadow(0 0 10px rgba(247, 166, 0, 0.28))',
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
            <linearGradient id={`goldGrad_${uid}`} x1="4" y1="4" x2="36" y2="36" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#FFD147" />
              <stop offset="50%" stopColor="#F7A600" />
              <stop offset="100%" stopColor="#D97706" />
            </linearGradient>
            <linearGradient id={`bgGrad_${uid}`} x1="0" y1="0" x2="40" y2="40" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#171C28" />
              <stop offset="100%" stopColor="#0A0D14" />
            </linearGradient>
          </defs>

          {/* Outer Octagonal-Rounded Exchange Shield */}
          <rect
            x="1.5"
            y="1.5"
            width="37"
            height="37"
            rx="10"
            fill={`url(#bgGrad_${uid})`}
            stroke={`url(#goldGrad_${uid})`}
            strokeWidth="2"
          />

          {/* Solar Eclipse Golden Ring Arc */}
          <path
            d="M25.5 9.2C18.4 7.6 11.4 12.1 9.8 19.2C8.2 26.3 12.7 33.3 19.8 34.9C23.5 35.7 27.2 34.7 30 32.4C24.8 33.4 19.6 30.1 18.4 24.8C17.2 19.5 20.4 14.2 25.5 13V9.2Z"
            fill={`url(#goldGrad_${uid})`}
            opacity="0.95"
          />

          {/* Rising Bullish Exchange Candlesticks */}
          <rect x="15.5" y="19" width="3" height="8" rx="1" fill="#FFFFFF" />
          <line x1="17" y1="16.5" x2="17" y2="28.8" stroke="#FFFFFF" strokeWidth="1.4" strokeLinecap="round" />

          <rect x="21" y="14.5" width="3.2" height="10.5" rx="1" fill={`url(#goldGrad_${uid})`} />
          <line x1="22.6" y1="12" x2="22.6" y2="27" stroke="#FFD147" strokeWidth="1.4" strokeLinecap="round" />

          {/* Breakout Upward Vector */}
          <path
            d="M26.8 22L31.5 12.5M31.5 12.5H27.2M31.5 12.5V16.8"
            stroke="#0ECB81"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </Box>

      {!compact && (
        <Box sx={{ display: 'flex', flexDirection: 'column', minWidth: 0, lineHeight: 1 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.7 }}>
            <Typography
              component="span"
              sx={{
                fontFamily: "'Space Grotesk', sans-serif",
                fontWeight: 900,
                fontSize: size >= 34 ? '1.24rem' : size >= 28 ? '1.08rem' : '0.94rem',
                letterSpacing: '1.1px',
                lineHeight: 1.05,
                color: '#FFFFFF',
                whiteSpace: 'nowrap',
              }}
            >
              ECLIP
              <Box component="span" sx={{ color: '#F7A600' }}>
                VION
              </Box>
            </Typography>

            {showBadge && (
              <Box
                component="span"
                sx={{
                  px: 0.7,
                  py: 0.15,
                  borderRadius: '5px',
                  bgcolor: 'rgba(247, 166, 0, 0.16)',
                  border: '1px solid rgba(247, 166, 0, 0.45)',
                  color: '#F7A600',
                  fontFamily: "'Space Grotesk', sans-serif",
                  fontWeight: 800,
                  fontSize: '0.58rem',
                  letterSpacing: '0.8px',
                  lineHeight: 1.1,
                  whiteSpace: 'nowrap',
                }}
              >
                {badgeText}
              </Box>
            )}
          </Box>

          {subtitle && (
            <Typography
              variant="caption"
              sx={{
                fontSize: '0.6rem',
                fontWeight: 700,
                letterSpacing: '0.7px',
                color: '#94a3b8',
                textTransform: 'uppercase',
                mt: 0.2,
                whiteSpace: 'nowrap',
              }}
            >
              {subtitle}
            </Typography>
          )}
        </Box>
      )}
    </Box>
  );
}

export default EclipvionLogo;
