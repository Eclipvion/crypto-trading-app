const PROVIDERS = {
  binance: {
    id: 'binance',
    name: 'Binance Spot',
    restBaseUrl: process.env.BINANCE_REST_URL || 'https://api.binance.com',
    wsBaseUrl: process.env.BINANCE_WS_URL || 'wss://stream.binance.com:9443/stream',
  },
  'binance-vision': {
    id: 'binance-vision',
    name: 'Binance Vision',
    restBaseUrl: process.env.BINANCE_VISION_REST_URL || 'https://data-api.binance.vision',
    wsBaseUrl: process.env.BINANCE_VISION_WS_URL || 'wss://data-stream.binance.vision/stream',
  },
  bybit: {
    id: 'bybit',
    name: 'Bybit V5',
    restBaseUrl: process.env.BYBIT_REST_URL || 'https://api.bybit.com',
    wsBaseUrl: process.env.BYBIT_WS_URL || 'wss://stream.bybit.com/v5/public/spot',
  },
  okx: {
    id: 'okx',
    name: 'OKX V5',
    restBaseUrl: process.env.OKX_REST_URL || 'https://www.okx.com',
    wsBaseUrl: process.env.OKX_WS_URL || 'wss://ws.okx.com:8443/ws/v5/public',
  },
  'binance-fapi': {
    id: 'binance-fapi',
    name: 'Binance Futures',
    restBaseUrl: process.env.BINANCE_FAPI_REST_URL || 'https://fapi.binance.com',
    wsBaseUrl: process.env.BINANCE_FAPI_WS_URL || 'wss://fstream.binance.com/stream',
  },
};

const PROVIDER_PRIORITY = ['binance', 'binance-vision', 'bybit', 'okx'];

function getProviderConfig(providerId) {
  return PROVIDERS[providerId] || null;
}

module.exports = {
  PROVIDERS,
  PROVIDER_PRIORITY,
  getProviderConfig,
};
