const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

const env = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  PORT: Number(process.env.PORT) || 5000,
  CORS_ORIGIN: process.env.CORS_ORIGIN || '*',
  HTTP_TIMEOUT_MS: Number(process.env.HTTP_TIMEOUT_MS) || 8000,
  WS_CONNECT_TIMEOUT_MS: Number(process.env.WS_CONNECT_TIMEOUT_MS) || 10000,
  WS_ROTATE_MS: Number(process.env.WS_ROTATE_MS) || (23 * 60 + 50) * 60 * 1000, // 23h 50m
  TICKER_BATCH_INTERVAL_MS: Number(process.env.TICKER_BATCH_INTERVAL_MS) || 300,
  REST_POLL_INTERVAL_MS: Number(process.env.REST_POLL_INTERVAL_MS) || 5000,
  PRIMARY_PROBE_INTERVAL_MS: Number(process.env.PRIMARY_PROBE_INTERVAL_MS) || 60000,
  STALE_THRESHOLD_MS: Number(process.env.STALE_THRESHOLD_MS) || 30000,
  CANDLE_CACHE_MAX_KEYS: Number(process.env.CANDLE_CACHE_MAX_KEYS) || 300,
  CANDLE_CACHE_MAX_BARS: Math.max(500, Number(process.env.CANDLE_CACHE_MAX_BARS) || 600),
  EXCHANGE_INFO_TTL_MS: Number(process.env.EXCHANGE_INFO_TTL_MS) || 60 * 60 * 1000,
  DISABLE_UPSTREAM_AUTOSTART: process.env.DISABLE_UPSTREAM_AUTOSTART === 'true',
};

module.exports = env;
