const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });

const env = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  HOST: process.env.HOST || '127.0.0.1',
  PORT: Number(process.env.PORT) || 5000,
  CORS_ORIGIN: process.env.CORS_ORIGIN || '*',
  API_TOKEN: process.env.API_TOKEN || '',
  REQUIRE_API_TOKEN: process.env.REQUIRE_API_TOKEN === 'true',
  RATE_LIMIT_MAX_PER_MIN: Number(process.env.RATE_LIMIT_MAX_PER_MIN) || 600,
  WS_MAX_CLIENTS: Number(process.env.WS_MAX_CLIENTS) || 100,
  VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY || '',
  VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY || '',
  VAPID_SUBJECT: process.env.VAPID_SUBJECT || 'mailto:alerts@eclipvion.local',
  VAPID_FILE_PATH: process.env.VAPID_FILE_PATH || '',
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
