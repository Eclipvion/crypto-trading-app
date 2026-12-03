const crypto = require('node:crypto');
const express = require('express');
const { CLOSED_TRADE_ACTIONS } = require('../services/paperTrade.engine');
const { readPreferencesMap, buildScopedPrefKey } = require('./sync.routes');

function makeCloneId(prefix) {
  return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function fmtUsd(val) {
  const num = Number(val) || 0;
  const sign = num < 0 ? '-' : '';
  return `${sign}$${Math.abs(num).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtSignedUsd(val) {
  const num = Number(val) || 0;
  const sign = num > 0 ? '+' : num < 0 ? '-' : '';
  return `${sign}$${Math.abs(num).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function computeMaxDrawdownPct(equityCurve = []) {
  let peak = 0;
  let maxDd = 0;
  for (const pt of equityCurve) {
    const eq = Number(pt?.totalEquity ?? pt?.total_equity) || 0;
    if (eq > peak) peak = eq;
    if (peak > 0) {
      const dd = ((peak - eq) / peak) * 100;
      if (dd > maxDd) maxDd = dd;
    }
  }
  return Number(maxDd.toFixed(2));
}

function buildSvgEquityChart(equityCurve = []) {
  if (!Array.isArray(equityCurve) || equityCurve.length < 2) {
    return '<div style="padding:18px;color:#64748b;font-size:12px;text-align:center;border:1px dashed #cbd5e1;border-radius:8px;">Place and close virtual trades to populate equity curve history.</div>';
  }
  const width = 720;
  const height = 140;
  const pad = 14;
  const values = equityCurve.map((p) => Number(p.totalEquity ?? p.total_equity) || 0);
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const span = maxVal - minVal || 1;

  const pts = values.map((val, idx) => {
    const x = pad + (idx / Math.max(1, values.length - 1)) * (width - pad * 2);
    const y = height - pad - ((val - minVal) / span) * (height - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const isUp = values[values.length - 1] >= values[0];
  const stroke = isUp ? '#059669' : '#dc2626';
  const fill = isUp ? 'rgba(5,150,105,0.10)' : 'rgba(220,38,38,0.10)';
  const areaPts = `${pad},${height - pad} ${pts.join(' ')} ${width - pad},${height - pad}`;

  return `
    <svg viewBox="0 0 ${width} ${height}" width="100%" height="140" style="display:block;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
      <polygon points="${areaPts}" fill="${fill}" />
      <polyline fill="none" stroke="${stroke}" stroke-width="2.2" points="${pts.join(' ')}" />
    </svg>
  `;
}

function renderStatementHtml(report) {
  const acct = report.account;
  const s = report.summary;
  const st = report.stats;
  const generatedIso = new Date(report.generatedAt).toISOString().replace('T', ' ').slice(0, 19);

  const openPosRows =
    report.openPositions.length === 0
      ? '<tr><td colspan="8" style="text-align:center;color:#64748b;padding:14px;">No open positions</td></tr>'
      : report.openPositions
          .map(
            (p) => `
          <tr>
            <td><strong>${escapeHtml(p.symbol)}</strong></td>
            <td>${escapeHtml(String(p.marketType).toUpperCase())} ${p.leverage}x</td>
            <td style="color:${p.side === 'long' ? '#059669' : '#dc2626'};font-weight:700;">${escapeHtml(
              String(p.side).toUpperCase()
            )}</td>
            <td>${Number(p.quantity)}</td>
            <td>${fmtUsd(p.entryPrice)}</td>
            <td>${fmtUsd(p.markPrice)}</td>
            <td>${p.tpPrice ? fmtUsd(p.tpPrice) : '—'} / ${p.slPrice ? fmtUsd(p.slPrice) : '—'}</td>
            <td style="color:${p.unrealizedPnl >= 0 ? '#059669' : '#dc2626'};font-weight:700;">${fmtSignedUsd(
              p.unrealizedPnl
            )} (${Number(p.roePct || 0).toFixed(2)}%)</td>
          </tr>`
          )
          .join('');

  const tradeRows =
    report.trades.length === 0
      ? '<tr><td colspan="8" style="text-align:center;color:#64748b;padding:14px;">No trade executions in selected period</td></tr>'
      : report.trades
          .slice(0, 250)
          .map(
            (t) => `
          <tr>
            <td>${escapeHtml(new Date(t.executedAt).toISOString().replace('T', ' ').slice(0, 19))}</td>
            <td><strong>${escapeHtml(t.symbol)}</strong></td>
            <td>${escapeHtml(String(t.marketType).toUpperCase())}</td>
            <td>${escapeHtml(String(t.side).toUpperCase())}</td>
            <td>${escapeHtml(t.action)}</td>
            <td>${fmtUsd(t.execPrice)}</td>
            <td>${fmtUsd(t.feeUsdt)}</td>
            <td style="color:${t.pnlUsdt > 0 ? '#059669' : t.pnlUsdt < 0 ? '#dc2626' : '#334155'};font-weight:600;">${fmtSignedUsd(
              t.pnlUsdt
            )}</td>
          </tr>`
          )
          .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Eclipvion Virtual Account Statement — ${escapeHtml(acct.username)}</title>
  <style>
    * { box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif; color: #0f172a; background: #ffffff; margin: 0; padding: 28px; font-size: 12px; }
    .watermark { background: #fef3c7; color: #92400e; border: 1px solid #f59e0b; padding: 8px 12px; border-radius: 6px; font-weight: 700; text-align: center; letter-spacing: 0.04em; margin-bottom: 18px; }
    .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 14px; margin-bottom: 18px; }
    .brand { font-size: 20px; font-weight: 800; letter-spacing: -0.02em; }
    .sub { color: #475569; margin-top: 4px; }
    .kpi-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; margin-bottom: 18px; }
    .kpi { border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px 12px; background: #f8fafc; }
    .kpi-label { font-size: 10px; text-transform: uppercase; color: #64748b; font-weight: 700; letter-spacing: 0.04em; }
    .kpi-val { font-size: 16px; font-weight: 800; margin-top: 4px; }
    h3 { font-size: 13px; text-transform: uppercase; letter-spacing: 0.04em; border-bottom: 1px solid #e2e8f0; padding-bottom: 6px; margin: 18px 0 10px; }
    table { width: 100%; border-collapse: collapse; font-size: 11px; }
    th, td { border-bottom: 1px solid #e2e8f0; padding: 7px 6px; text-align: left; }
    th { background: #f1f5f9; font-weight: 700; color: #334155; text-transform: uppercase; font-size: 10px; }
    .footer { margin-top: 24px; padding-top: 10px; border-top: 1px solid #cbd5e1; color: #64748b; font-size: 10px; text-align: center; }
    @media print { .no-print { display: none !important; } body { padding: 12px; } }
  </style>
</head>
<body>
  <div class="no-print" style="margin-bottom:14px;text-align:right;">
    <button onclick="window.print()" style="padding:8px 16px;background:#0f172a;color:#fff;border:none;border-radius:6px;font-weight:700;cursor:pointer;">Print / Save as PDF</button>
  </div>
  <div class="watermark">SIMULATED VIRTUAL PAPER TRADING STATEMENT — EDUCATIONAL ONLY (ZERO REAL FUNDS)</div>
  <div class="header">
    <div>
      <div class="brand">ECLIPVION TRADE — VIRTUAL ACCOUNT STATEMENT</div>
      <div class="sub">Account Holder: <strong>${escapeHtml(acct.displayName)} (@${escapeHtml(
        acct.username
      )})</strong> ${acct.email ? `&bull; ${escapeHtml(acct.email)}` : ''}</div>
      <div class="sub">Status: <strong>${
        acct.isAuthenticated ? 'VERIFIED LOCAL SQLITE ACCOUNT' : 'GUEST SANDBOX SESSION'
      }</strong> &bull; Range: <strong>${escapeHtml(report.range.toUpperCase())}</strong></div>
    </div>
    <div style="text-align:right;">
      <div><strong>Generated (UTC):</strong> ${escapeHtml(generatedIso)}</div>
      <div class="sub">Account ID: ${escapeHtml(acct.userId)}</div>
    </div>
  </div>

  <div class="kpi-grid">
    <div class="kpi">
      <div class="kpi-label">Total Virtual Equity</div>
      <div class="kpi-val">${fmtUsd(s.totalEquity)}</div>
      <div class="sub">${s.totalReturnPct >= 0 ? '+' : ''}${Number(s.totalReturnPct).toFixed(2)}% vs ${fmtUsd(
        s.wallet.initialBalanceUsdt
      )}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Available / Locked Margin</div>
      <div class="kpi-val">${fmtUsd(s.availableBalance)}</div>
      <div class="sub">Locked: ${fmtUsd(s.usedMargin)}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Net Realized / Live uPnL</div>
      <div class="kpi-val" style="color:${s.realizedPnl >= 0 ? '#059669' : '#dc2626'};">${fmtSignedUsd(
        s.realizedPnl
      )}</div>
      <div class="sub">Open uPnL: ${fmtSignedUsd(s.unrealizedPnl)}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Win Rate &amp; Profit Factor</div>
      <div class="kpi-val">${Number(st.winRatePct).toFixed(1)}% (${st.winCount}W / ${st.lossCount}L)</div>
      <div class="sub">PF: ${st.profitFactor ?? '∞'} &bull; Max DD: ${st.maxDrawdownPct}% &bull; Fees: ${fmtUsd(
        st.totalFeesPaidUsdt
      )}</div>
    </div>
  </div>

  <h3>Equity Curve Progression</h3>
  ${buildSvgEquityChart(report.equityCurve)}

  <h3>Open Positions (${report.openPositions.length})</h3>
  <table>
    <thead>
      <tr><th>Pair</th><th>Market</th><th>Side</th><th>Qty</th><th>Entry</th><th>Mark</th><th>TP / SL</th><th>Unrealized PnL</th></tr>
    </thead>
    <tbody>${openPosRows}</tbody>
  </table>

  <h3>Executed Trade Ledger (${report.trades.length})</h3>
  <table>
    <thead>
      <tr><th>Time (UTC)</th><th>Pair</th><th>Market</th><th>Side</th><th>Action</th><th>Exec Price</th><th>Fee</th><th>Realized PnL</th></tr>
    </thead>
    <tbody>${tradeRows}</tbody>
  </table>

  <div class="footer">
    Eclipvion Trade Local SQLite Virtual Paper Engine &bull; Real Public Market Prices &bull; Simulated Virtual Execution Only (Not Financial Advice)
  </div>
</body>
</html>`;
}

function renderStatementCsv(report) {
  const lines = [
    '# ECLIPVION VIRTUAL TRADING ACCOUNT STATEMENT (SIMULATED PAPER TRADING)',
    `account_user_id,${escapeCsvCell(report.account.userId)}`,
    `account_username,${escapeCsvCell(report.account.username)}`,
    `account_email,${escapeCsvCell(report.account.email || '')}`,
    `range,${escapeCsvCell(report.range)}`,
    `generated_at_iso,${escapeCsvCell(new Date(report.generatedAt).toISOString())}`,
    `initial_balance_usdt,${report.summary.wallet.initialBalanceUsdt}`,
    `total_equity_usdt,${report.summary.totalEquity}`,
    `available_balance_usdt,${report.summary.availableBalance}`,
    `used_margin_usdt,${report.summary.usedMargin}`,
    `unrealized_pnl_usdt,${report.summary.unrealizedPnl}`,
    `realized_pnl_usdt,${report.summary.realizedPnl}`,
    `total_return_pct,${report.summary.totalReturnPct}`,
    `closed_trades,${report.stats.totalTrades}`,
    `win_rate_pct,${report.stats.winRatePct}`,
    `profit_factor,${report.stats.profitFactor ?? ''}`,
    `total_fees_paid_usdt,${report.stats.totalFeesPaidUsdt}`,
    `max_drawdown_pct,${report.stats.maxDrawdownPct}`,
    '',
    'trade_id,executed_at_iso,symbol,market_type,side,action,exec_price,quantity,fee_usdt,pnl_usdt,roe_pct,notes',
  ];

  for (const t of report.trades) {
    lines.push(
      [
        t.id,
        t.executedAt ? new Date(t.executedAt).toISOString() : '',
        t.symbol,
        t.marketType,
        t.side,
        t.action,
        t.execPrice,
        t.quantity,
        t.feeUsdt,
        t.pnlUsdt,
        t.roePct,
        t.notes || '',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  return lines.join('\n');
}

function createAccountRouter({ sqliteDb, paperTradeEngine, authService }) {
  const router = express.Router();
  const db = sqliteDb.db;

  // POST /api/v1/account/claim-guest-data
  router.post(
    '/claim-guest-data',
    authService.requireAuthenticatedUser,
    (req, res, next) => {
      try {
        const targetUserId = req.userId;
        const clearGuest = Boolean(req.body?.clearGuest);

        const claimTx = sqliteDb.transaction(() => {
          const now = Date.now();
          sqliteDb.ensureUserWallet(targetUserId, req.user.startingBalanceUsdt || 10000);

          const orderIdMap = new Map();
          const posIdMap = new Map();
          const claimed = {
            orders: 0,
            positions: 0,
            trades: 0,
            alerts: 0,
            preferences: 0,
          };

          const guestOrders = db
            .prepare("SELECT * FROM orders WHERE user_id = 'default' ORDER BY created_at ASC")
            .all();
          const insertOrder = db.prepare(`
            INSERT INTO orders (
              id, user_id, symbol, market_type, side, order_type, price, quantity,
              locked_margin_usdt, leverage, tp_price, sl_price, status,
              fee_usdt, reject_reason, created_at, filled_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);
          for (const ord of guestOrders) {
            const newId = makeCloneId('ord');
            orderIdMap.set(ord.id, newId);
            insertOrder.run(
              newId,
              targetUserId,
              ord.symbol,
              ord.market_type,
              ord.side,
              ord.order_type,
              ord.price,
              ord.quantity,
              ord.locked_margin_usdt,
              ord.leverage,
              ord.tp_price,
              ord.sl_price,
              ord.status,
              ord.fee_usdt,
              ord.reject_reason,
              ord.created_at,
              ord.filled_at
            );
            claimed.orders += 1;
          }

          const guestPositions = db
            .prepare("SELECT * FROM positions WHERE user_id = 'default' ORDER BY opened_at ASC")
            .all();
          const insertPos = db.prepare(`
            INSERT INTO positions (
              id, user_id, symbol, market_type, side, entry_price, quantity, margin_usdt,
              leverage, liq_price, tp_price, sl_price, realized_pnl,
              funding_paid_usdt, last_funding_time, status, opened_at, closed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);
          for (const pos of guestPositions) {
            const newId = makeCloneId('pos');
            posIdMap.set(pos.id, newId);
            insertPos.run(
              newId,
              targetUserId,
              pos.symbol,
              pos.market_type,
              pos.side,
              pos.entry_price,
              pos.quantity,
              pos.margin_usdt,
              pos.leverage,
              pos.liq_price,
              pos.tp_price,
              pos.sl_price,
              pos.realized_pnl,
              pos.funding_paid_usdt,
              pos.last_funding_time,
              pos.status,
              pos.opened_at,
              pos.closed_at
            );
            claimed.positions += 1;
          }

          const guestTrades = db
            .prepare("SELECT * FROM trades_journal WHERE user_id = 'default' ORDER BY executed_at ASC")
            .all();
          const insertTrade = db.prepare(`
            INSERT INTO trades_journal (
              id, user_id, position_id, order_id, symbol, market_type, side, action,
              exec_price, quantity, fee_usdt, pnl_usdt, roe_pct, notes, executed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);
          for (const trd of guestTrades) {
            insertTrade.run(
              makeCloneId('trd'),
              targetUserId,
              trd.position_id ? posIdMap.get(trd.position_id) || null : null,
              trd.order_id ? orderIdMap.get(trd.order_id) || null : null,
              trd.symbol,
              trd.market_type,
              trd.side,
              trd.action,
              trd.exec_price,
              trd.quantity,
              trd.fee_usdt,
              trd.pnl_usdt,
              trd.roe_pct,
              trd.notes,
              trd.executed_at
            );
            claimed.trades += 1;
          }

          const guestAlerts = db
            .prepare("SELECT * FROM alerts WHERE user_id = 'default' ORDER BY created_at ASC")
            .all();
          const insertAlert = db.prepare(`
            INSERT INTO alerts (
              id, user_id, symbol, condition_type, threshold, timeframe, note,
              active, triggered_count, last_triggered_at, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);
          for (const al of guestAlerts) {
            insertAlert.run(
              makeCloneId('alt'),
              targetUserId,
              al.symbol,
              al.condition_type,
              al.threshold,
              al.timeframe,
              al.note,
              al.active,
              al.triggered_count,
              al.last_triggered_at,
              al.created_at
            );
            claimed.alerts += 1;
          }

          const { preferences: guestPrefs } = readPreferencesMap(db, 'default');
          const upsertPref = db.prepare(`
            INSERT INTO user_preferences (key, value_json, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at
          `);
          for (const [k, v] of Object.entries(guestPrefs)) {
            upsertPref.run(buildScopedPrefKey(targetUserId, k), JSON.stringify(v), now);
            claimed.preferences += 1;
          }

          // Adjust user wallet realized_pnl & locked margin if open guest positions/orders were imported
          if (req.body?.adoptGuestBalance === true) {
            const guestWallet = db.prepare("SELECT * FROM wallets WHERE id = 'default'").get();
            if (guestWallet) {
              db.prepare(`
                UPDATE wallets
                SET balance_usdt = ?, initial_balance_usdt = ?, realized_pnl = ?, updated_at = ?
                WHERE id = ?
              `).run(
                guestWallet.balance_usdt,
                guestWallet.initial_balance_usdt,
                guestWallet.realized_pnl,
                now,
                targetUserId
              );
            }
          }

          if (clearGuest) {
            paperTradeEngine.resetWallet({ userId: 'default' });
          }

          paperTradeEngine.recordEquitySnapshot(now, targetUserId);
          return claimed;
        });

        const claimed = claimTx();
        const summary = paperTradeEngine.getSummary(targetUserId);
        return res.json({
          ok: true,
          claimed,
          summary,
        });
      } catch (err) {
        return next(err);
      }
    }
  );

  // GET /api/v1/account/report?range=7d|30d|all&format=json|csv|html
  router.get('/report', (req, res, next) => {
    try {
      const userId = req.userId || 'default';
      const rawRange = String(req.query.range || 'all')
        .toLowerCase()
        .trim();
      const range = rawRange === '7d' || rawRange === '30d' ? rawRange : 'all';
      const format = String(req.query.format || 'json')
        .toLowerCase()
        .trim();

      const now = Date.now();
      const cutoffTs =
        range === '7d'
          ? now - 7 * 24 * 60 * 60 * 1000
          : range === '30d'
            ? now - 30 * 24 * 60 * 60 * 1000
            : 0;

      const summary = paperTradeEngine.getSummary(userId);
      const journal = paperTradeEngine.getJournal(userId);

      const filteredTrades =
        cutoffTs > 0
          ? journal.trades.filter((t) => Number(t.executedAt || 0) >= cutoffTs)
          : journal.trades;
      const filteredCurve =
        cutoffTs > 0
          ? journal.equityCurve.filter((pt) => Number(pt.timestamp || 0) >= cutoffTs)
          : journal.equityCurve;

      const closedTrades = filteredTrades.filter((t) => CLOSED_TRADE_ACTIONS.has(t.action));
      let totalFeesPaid = 0;
      for (const t of filteredTrades) {
        totalFeesPaid += Number(t.feeUsdt) || 0;
      }

      let bestTrade = null;
      let worstTrade = null;
      let winCount = 0;
      let lossCount = 0;
      let grossWins = 0;
      let grossLosses = 0;
      let periodRealizedPnl = 0;

      for (const t of closedTrades) {
        const pnl = Number(t.pnlUsdt) || 0;
        periodRealizedPnl += pnl;
        if (pnl > 0) {
          winCount += 1;
          grossWins += pnl;
        } else if (pnl < 0) {
          lossCount += 1;
          grossLosses += Math.abs(pnl);
        }
        if (!bestTrade || pnl > Number(bestTrade.pnlUsdt)) bestTrade = t;
        if (!worstTrade || pnl < Number(worstTrade.pnlUsdt)) worstTrade = t;
      }

      const totalClosed = closedTrades.length;
      const winRatePct = totalClosed > 0 ? Number(((winCount / totalClosed) * 100).toFixed(2)) : 0;
      const profitFactor =
        grossLosses > 0 ? Number((grossWins / grossLosses).toFixed(4)) : grossWins > 0 ? null : 0;
      const maxDrawdownPct = computeMaxDrawdownPct(
        filteredCurve.length > 0 ? filteredCurve : journal.equityCurve
      );

      const account = req.user
        ? {
            isAuthenticated: true,
            userId: req.user.id,
            username: req.user.username,
            displayName: req.user.displayName,
            email: req.user.email,
            isVerified: req.user.isVerified,
            createdAt: req.user.createdAt,
          }
        : {
            isAuthenticated: false,
            userId: 'default',
            username: 'guest',
            displayName: 'Guest Paper Trader',
            email: null,
            isVerified: false,
            createdAt: null,
          };

      const report = {
        ok: true,
        generatedAt: now,
        range,
        account,
        summary,
        stats: {
          totalTrades: totalClosed,
          totalExecutions: filteredTrades.length,
          winCount,
          lossCount,
          winRatePct,
          profitFactor,
          avgWinUsdt: winCount > 0 ? Number((grossWins / winCount).toFixed(4)) : 0,
          avgLossUsdt: lossCount > 0 ? Number((-grossLosses / lossCount).toFixed(4)) : 0,
          netRealizedPnlUsdt: Number(periodRealizedPnl.toFixed(6)),
          totalFeesPaidUsdt: Number(totalFeesPaid.toFixed(6)),
          maxDrawdownPct,
          bestTrade: bestTrade
            ? { symbol: bestTrade.symbol, pnlUsdt: bestTrade.pnlUsdt, roePct: bestTrade.roePct }
            : null,
          worstTrade: worstTrade
            ? { symbol: worstTrade.symbol, pnlUsdt: worstTrade.pnlUsdt, roePct: worstTrade.roePct }
            : null,
        },
        openPositions: summary.openPositions,
        openOrders: summary.openOrders,
        equityCurve: filteredCurve,
        trades: filteredTrades,
      };

      const safeUsername = String(account.username || 'guest').replace(/[^a-zA-Z0-9_-]/g, '');
      const dateTag = new Date(now).toISOString().slice(0, 10);

      if (format === 'csv') {
        const csv = renderStatementCsv(report);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="eclipvion-statement-${safeUsername}-${range}-${dateTag}.csv"`
        );
        return res.status(200).send(csv);
      }

      if (format === 'html') {
        const html = renderStatementHtml(report);
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.status(200).send(html);
      }

      return res.json(report);
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = {
  createAccountRouter,
};
