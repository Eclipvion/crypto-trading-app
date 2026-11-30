const { parentPort } = require('node:worker_threads');
const { analyzeCandles } = require('../shared/taEngine.mjs');

if (parentPort) {
  parentPort.on('message', (msg) => {
    const { id, candles, includeSeries } = msg || {};
    try {
      const result = analyzeCandles(candles, Boolean(includeSeries));
      parentPort.postMessage({ id, ok: true, result });
    } catch (err) {
      parentPort.postMessage({
        id,
        ok: false,
        error: err && err.message ? err.message : String(err),
      });
    }
  });
}
