const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DEFAULT_DB_PATH = path.resolve(__dirname, '../../data/eclipvion.db');

const DEFAULT_WALLET = Object.freeze({
  id: 'default',
  balanceUsdt: 10000,
  initialBalanceUsdt: 10000,
  realizedPnl: 0,
  spotFeeRate: 0.001,
  futuresMakerFeeRate: 0.0002,
  futuresTakerFeeRate: 0.0005,
});

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS wallets (
  id TEXT PRIMARY KEY,
  balance_usdt REAL NOT NULL,
  initial_balance_usdt REAL NOT NULL,
  realized_pnl REAL NOT NULL DEFAULT 0,
  spot_fee_rate REAL NOT NULL DEFAULT 0.001,
  futures_maker_fee_rate REAL NOT NULL DEFAULT 0.0002,
  futures_taker_fee_rate REAL NOT NULL DEFAULT 0.0005,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL,
  market_type TEXT NOT NULL,
  side TEXT NOT NULL,
  order_type TEXT NOT NULL,
  price REAL,
  quantity REAL NOT NULL,
  locked_margin_usdt REAL NOT NULL DEFAULT 0,
  leverage INTEGER NOT NULL DEFAULT 1,
  tp_price REAL,
  sl_price REAL,
  status TEXT NOT NULL,
  fee_usdt REAL NOT NULL DEFAULT 0,
  reject_reason TEXT,
  created_at INTEGER NOT NULL,
  filled_at INTEGER
);

CREATE TABLE IF NOT EXISTS positions (
  id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL,
  market_type TEXT NOT NULL,
  side TEXT NOT NULL,
  entry_price REAL NOT NULL,
  quantity REAL NOT NULL,
  margin_usdt REAL NOT NULL,
  leverage INTEGER NOT NULL DEFAULT 1,
  liq_price REAL,
  tp_price REAL,
  sl_price REAL,
  realized_pnl REAL NOT NULL DEFAULT 0,
  funding_paid_usdt REAL NOT NULL DEFAULT 0,
  last_funding_time INTEGER,
  status TEXT NOT NULL,
  opened_at INTEGER NOT NULL,
  closed_at INTEGER
);

CREATE TABLE IF NOT EXISTS trades_journal (
  id TEXT PRIMARY KEY,
  position_id TEXT,
  order_id TEXT,
  symbol TEXT NOT NULL,
  market_type TEXT NOT NULL,
  side TEXT NOT NULL,
  action TEXT NOT NULL,
  exec_price REAL NOT NULL,
  quantity REAL NOT NULL,
  fee_usdt REAL NOT NULL DEFAULT 0,
  pnl_usdt REAL NOT NULL DEFAULT 0,
  roe_pct REAL NOT NULL DEFAULT 0,
  notes TEXT,
  executed_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS equity_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  timestamp INTEGER NOT NULL,
  total_equity REAL NOT NULL,
  available_balance REAL NOT NULL,
  used_margin REAL NOT NULL,
  unrealized_pnl REAL NOT NULL,
  realized_pnl REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS alerts (
  id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL,
  condition_type TEXT NOT NULL,
  threshold REAL NOT NULL,
  timeframe TEXT,
  note TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  triggered_count INTEGER NOT NULL DEFAULT 0,
  last_triggered_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  endpoint TEXT UNIQUE NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_preferences (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_orders_status_symbol ON orders(status, symbol);
CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_positions_status_symbol ON positions(status, symbol);
CREATE INDEX IF NOT EXISTS idx_trades_journal_executed_at ON trades_journal(executed_at DESC);
CREATE INDEX IF NOT EXISTS idx_equity_snapshots_timestamp ON equity_snapshots(timestamp ASC);
CREATE INDEX IF NOT EXISTS idx_alerts_active_symbol ON alerts(active, symbol);
`;

function resolveDbPath(customPath) {
  const raw = customPath || process.env.SQLITE_DB_PATH || DEFAULT_DB_PATH;
  if (raw === ':memory:' || String(raw).startsWith('file:')) {
    return raw;
  }
  return path.resolve(raw);
}

function createSqliteDb(options = {}) {
  const dbPath = resolveDbPath(options.dbPath);

  if (dbPath !== ':memory:' && !String(dbPath).startsWith('file:')) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  let closed = false;
  let txDepth = 0;

  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA busy_timeout = 5000;');

  db.exec(SCHEMA_SQL);

  const now = Date.now();
  const seedWalletStmt = db.prepare(`
    INSERT OR IGNORE INTO wallets (
      id,
      balance_usdt,
      initial_balance_usdt,
      realized_pnl,
      spot_fee_rate,
      futures_maker_fee_rate,
      futures_taker_fee_rate,
      updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  seedWalletStmt.run(
    DEFAULT_WALLET.id,
    DEFAULT_WALLET.balanceUsdt,
    DEFAULT_WALLET.initialBalanceUsdt,
    DEFAULT_WALLET.realizedPnl,
    DEFAULT_WALLET.spotFeeRate,
    DEFAULT_WALLET.futuresMakerFeeRate,
    DEFAULT_WALLET.futuresTakerFeeRate,
    now
  );

  function transaction(fn) {
    return (...args) => {
      const savepoint = `sp_${txDepth}`;
      if (txDepth === 0) {
        db.exec('BEGIN IMMEDIATE');
      } else {
        db.exec(`SAVEPOINT ${savepoint}`);
      }
      txDepth += 1;

      try {
        const result = fn(...args);
        txDepth -= 1;
        if (txDepth === 0) {
          db.exec('COMMIT');
        } else {
          db.exec(`RELEASE SAVEPOINT ${savepoint}`);
        }
        return result;
      } catch (err) {
        txDepth -= 1;
        try {
          if (txDepth === 0) {
            db.exec('ROLLBACK');
          } else {
            db.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
            db.exec(`RELEASE SAVEPOINT ${savepoint}`);
          }
        } catch (_rollbackErr) {
          // Ignore rollback cleanup errors if connection already aborted
        }
        throw err;
      }
    };
  }

  function close() {
    if (closed) return;
    closed = true;
    db.close();
  }

  return {
    db,
    dbPath,
    prepare: (sql) => db.prepare(sql),
    exec: (sql) => db.exec(sql),
    transaction,
    close,
    isOpen: () => !closed,
  };
}

module.exports = {
  createSqliteDb,
  DEFAULT_DB_PATH,
  DEFAULT_WALLET,
  SCHEMA_SQL,
};
