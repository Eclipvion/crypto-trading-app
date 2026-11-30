/* eslint-env worker */
/* eslint-disable no-restricted-globals */
/**
 * Dedicated Technical Analysis Web Worker
 * Runs pure mathematical OHLCV indicator computation off the main UI thread.
 */
import { analyzeCandles } from '../utils/taEngine';

self.onmessage = (event) => {
  const { id, candles, includeSeries } = event.data || {};
  try {
    const result = analyzeCandles(candles, Boolean(includeSeries));
    if (result && Array.isArray(candles) && candles.length > 0) {
      const last = candles[candles.length - 1];
      result.isLiveIncomplete = last.isClosed === false ? true : Boolean(result.isLiveIncomplete);
    }
    self.postMessage({ id, ok: true, result });
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err && err.message ? err.message : 'TA worker error',
    });
  }
};
