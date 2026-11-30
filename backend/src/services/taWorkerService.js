const path = require('node:path');
const { Worker } = require('node:worker_threads');

const WORKER_PATH = path.resolve(__dirname, '../workers/taCompute.worker.js');

class TaWorkerService {
  constructor(options = {}) {
    this.workerPath = options.workerPath || WORKER_PATH;
    this.taskTimeoutMs = Number(options.taskTimeoutMs) || 10000;
    this.worker = null;
    this.nextId = 0;
    this.pending = new Map();
  }

  _ensureWorker() {
    if (this.worker) return this.worker;

    const worker = new Worker(this.workerPath);
    worker.unref();

    worker.on('message', (msg) => {
      if (!msg || msg.id === undefined) return;
      const entry = this.pending.get(msg.id);
      if (!entry) return;

      clearTimeout(entry.timer);
      this.pending.delete(msg.id);
      if (this.pending.size === 0 && this.worker) {
        this.worker.unref();
      }

      if (msg.ok) {
        entry.resolve(msg.result);
      } else {
        entry.reject(new Error(msg.error || 'TA worker computation failed'));
      }
    });

    worker.on('error', (err) => {
      this._failAllPending(err);
      this.worker = null;
    });

    worker.on('exit', (code) => {
      if (this.worker === worker) {
        this.worker = null;
      }
      if (code !== 0 && this.pending.size > 0) {
        this._failAllPending(new Error(`TA worker exited unexpectedly with code ${code}`));
      }
    });

    this.worker = worker;
    return worker;
  }

  _failAllPending(err) {
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(err);
    }
    this.pending.clear();
  }

  compute(candles, includeSeries = false) {
    if (!Array.isArray(candles) || candles.length === 0) {
      return Promise.resolve(null);
    }

    const worker = this._ensureWorker();
    const id = ++this.nextId;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        if (this.pending.size === 0 && this.worker) {
          this.worker.unref();
        }
        reject(new Error(`TA worker computation timed out after ${this.taskTimeoutMs}ms`));
      }, this.taskTimeoutMs);
      timer.unref();

      this.pending.set(id, { resolve, reject, timer });
      worker.ref();
      worker.postMessage({ id, candles, includeSeries: Boolean(includeSeries) });
    });
  }

  async shutdown() {
    this._failAllPending(new Error('TA worker service shutting down'));
    if (this.worker) {
      const w = this.worker;
      this.worker = null;
      await w.terminate();
    }
  }
}

function createTaWorkerService(options = {}) {
  return new TaWorkerService(options);
}

const taWorkerService = new TaWorkerService();

module.exports = {
  TaWorkerService,
  createTaWorkerService,
  taWorkerService,
};
