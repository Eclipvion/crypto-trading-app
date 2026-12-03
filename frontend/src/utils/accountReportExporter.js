import {
  PROVIDER_CONFIG,
  buildBackendAuthHeaders,
} from '../services/providers/providerConfig';

function triggerBlobDownload(content, mimeType, filename) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 200);
}

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeCsv(val) {
  if (val === null || val === undefined) return '';
  const s = String(val);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function filterByRange(items, tsGetter, range) {
  if (!Array.isArray(items)) return [];
  if (range !== '7d' && range !== '30d') return items;
  const days = range === '7d' ? 7 : 30;
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  return items.filter((it) => Number(tsGetter(it) || 0) >= cutoff);
}

function buildFallbackClientReport({
  range = 'all',
  user,
  wallet,
  openPositions = [],
  openOrders = [],
  trades = [],
  equityCurve = [],
  stats = {},
}) {
  const now = Date.now();
  const filteredTrades = filterByRange(trades, (t) => t.closedAt || t.executedAt, range);
  const filteredCurve = filterByRange(equityCurve, (p) => p.timestamp, range);
  const totalFees = filteredTrades.reduce((acc, t) => acc + (Number(t.feeUsdt) || 0), 0);

  return {
    ok: true,
    generatedAt: now,
    range,
    account: user
      ? {
          isAuthenticated: true,
          userId: user.id,
          username: user.username,
          displayName: user.displayName || user.username,
          email: user.email,
        }
      : {
          isAuthenticated: false,
          userId: 'local_guest',
          username: 'guest',
          displayName: 'Guest Paper Trader',
          email: null,
        },
    summary: {
      totalEquity: Number(wallet?.totalEquityUsdt || 10000),
      availableBalance: Number(wallet?.availableBalanceUsdt || 10000),
      usedMargin: Number(wallet?.usedMarginUsdt || 0),
      unrealizedPnl: Number(wallet?.unrealizedPnlUsdt || 0),
      realizedPnl: Number(wallet?.realizedPnlUsdt || 0),
      totalReturnPct:
        Number(wallet?.initialBalanceUsdt) > 0
          ? (((Number(wallet?.totalEquityUsdt || 0) - Number(wallet?.initialBalanceUsdt)) /
              Number(wallet?.initialBalanceUsdt)) *
              100)
          : 0,
      wallet: {
        initialBalanceUsdt: Number(wallet?.initialBalanceUsdt || 10000),
      },
    },
    stats: {
      totalTrades: filteredTrades.length,
      winCount: Number(stats?.winCount || 0),
      lossCount: Number(stats?.lossCount || 0),
      winRatePct: Number(stats?.winRatePct || 0),
      profitFactor: stats?.profitFactor ?? 0,
      totalFeesPaidUsdt: Number(totalFees.toFixed(4)),
    },
    openPositions,
    openOrders,
    equityCurve: filteredCurve,
    trades: filteredTrades,
  };
}

function buildFallbackHtml(rep) {
  const acct = rep.account;
  const s = rep.summary;
  const st = rep.stats;
  const rows = rep.trades
    .slice(0, 200)
    .map(
      (t) => `<tr>
        <td>${escapeHtml(new Date(t.closedAt || t.executedAt || Date.now()).toISOString().slice(0, 19).replace('T', ' '))}</td>
        <td><strong>${escapeHtml(t.symbol)}</strong></td>
        <td>${escapeHtml(String(t.marketType || '').toUpperCase())}</td>
        <td>${escapeHtml(String(t.side || '').toUpperCase())}</td>
        <td>$${Number(t.exitPrice || t.execPrice || 0).toLocaleString()}</td>
        <td>$${Number(t.feeUsdt || 0).toFixed(4)}</td>
        <td style="font-weight:700;color:${Number(t.realizedPnlUsdt ?? t.pnlUsdt ?? 0) >= 0 ? '#059669' : '#dc2626'}">
          ${Number(t.realizedPnlUsdt ?? t.pnlUsdt ?? 0) >= 0 ? '+' : ''}$${Number(t.realizedPnlUsdt ?? t.pnlUsdt ?? 0).toFixed(2)}
        </td>
      </tr>`
    )
    .join('');

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"/><title>Eclipvion Account Statement</title>
<style>
  body{font-family:Segoe UI,Arial,sans-serif;padding:26px;color:#0f172a;font-size:12px;}
  .wm{background:#fef3c7;border:1px solid #f59e0b;color:#92400e;padding:8px;border-radius:6px;text-align:center;font-weight:700;margin-bottom:16px;}
  .grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:14px 0;}
  .card{border:1px solid #cbd5e1;border-radius:8px;padding:10px;background:#f8fafc;}
  table{width:100%;border-collapse:collapse;margin-top:10px;}
  th,td{border-bottom:1px solid #e2e8f0;padding:6px;text-align:left;}
  th{background:#f1f5f9;font-size:10px;text-transform:uppercase;}
  @media print{.no-print{display:none!important;}}
</style></head>
<body>
  <div class="no-print" style="text-align:right;margin-bottom:10px;">
    <button onclick="window.print()" style="padding:8px 14px;background:#0f172a;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:700;">Print / Save as PDF</button>
  </div>
  <div class="wm">SIMULATED VIRTUAL PAPER TRADING STATEMENT — EDUCATIONAL ONLY</div>
  <h2 style="margin:0;">ECLIPVION TRADE — VIRTUAL ACCOUNT STATEMENT</h2>
  <div style="color:#475569;margin-top:4px;">Account: <strong>${escapeHtml(acct.displayName)} (@${escapeHtml(acct.username)})</strong> &bull; Range: <strong>${escapeHtml(rep.range.toUpperCase())}</strong></div>
  <div class="grid">
    <div class="card"><div>Total Equity</div><strong style="font-size:16px;">$${s.totalEquity.toFixed(2)}</strong></div>
    <div class="card"><div>Available Cash</div><strong style="font-size:16px;">$${s.availableBalance.toFixed(2)}</strong></div>
    <div class="card"><div>Realized PnL</div><strong style="font-size:16px;">${s.realizedPnl >= 0 ? '+' : ''}$${s.realizedPnl.toFixed(2)}</strong></div>
    <div class="card"><div>Win Rate / Trades</div><strong style="font-size:16px;">${st.winRatePct.toFixed(1)}% (${st.totalTrades})</strong></div>
  </div>
  <h3>Trade Ledger (${rep.trades.length})</h3>
  <table><thead><tr><th>Time (UTC)</th><th>Pair</th><th>Market</th><th>Side</th><th>Price</th><th>Fee</th><th>PnL</th></tr></thead>
  <tbody>${rows || '<tr><td colspan="7" style="text-align:center;color:#64748b;padding:14px;">No trades in selected period</td></tr>'}</tbody></table>
</body></html>`;
}

export async function exportAccountReport({
  format = 'pdf', // 'pdf' | 'csv' | 'json'
  range = 'all', // '7d' | '30d' | 'all'
  storageMode = 'backend',
  fallbackContext = {},
}) {
  const safeUser = String(fallbackContext?.user?.username || 'guest').replace(/[^a-zA-Z0-9_-]/g, '');
  const dateTag = new Date().toISOString().slice(0, 10);

  if (storageMode === 'backend') {
    try {
      const apiFormat = format === 'pdf' ? 'html' : format;
      const res = await fetch(
        `${PROVIDER_CONFIG.backend.httpBase}/api/v1/account/report?range=${encodeURIComponent(
          range
        )}&format=${encodeURIComponent(apiFormat)}`,
        {
          headers: buildBackendAuthHeaders({
            Accept:
              apiFormat === 'csv'
                ? 'text/csv'
                : apiFormat === 'html'
                  ? 'text/html'
                  : 'application/json',
          }),
        }
      );

      if (res.ok) {
        if (format === 'pdf') {
          const html = await res.text();
          const win = window.open('', '_blank');
          if (win) {
            win.document.open();
            win.document.write(html);
            win.document.close();
            setTimeout(() => {
              try {
                win.focus();
                win.print();
              } catch (_e) {}
            }, 350);
          } else {
            triggerBlobDownload(
              html,
              'text/html;charset=utf-8',
              `eclipvion-statement-${safeUser}-${range}-${dateTag}.html`
            );
          }
          return true;
        }

        if (format === 'csv') {
          const csv = await res.text();
          triggerBlobDownload(
            `\uFEFF${csv}`,
            'text/csv;charset=utf-8',
            `eclipvion-statement-${safeUser}-${range}-${dateTag}.csv`
          );
          return true;
        }

        const json = await res.json();
        triggerBlobDownload(
          JSON.stringify(json, null, 2),
          'application/json;charset=utf-8',
          `eclipvion-statement-${safeUser}-${range}-${dateTag}.json`
        );
        return true;
      }
    } catch (_err) {
      // Fall through to client-side report builder if backend temporarily unreachable
    }
  }

  // Standalone / Offline Fallback Builder
  const rep = buildFallbackClientReport({ range, ...fallbackContext });

  if (format === 'pdf') {
    const html = buildFallbackHtml(rep);
    const win = window.open('', '_blank');
    if (win) {
      win.document.open();
      win.document.write(html);
      win.document.close();
      setTimeout(() => {
        try {
          win.focus();
          win.print();
        } catch (_e) {}
      }, 350);
    } else {
      triggerBlobDownload(
        html,
        'text/html;charset=utf-8',
        `eclipvion-statement-${safeUser}-${range}-${dateTag}.html`
      );
    }
    return true;
  }

  if (format === 'csv') {
    const lines = [
      '# ECLIPVION VIRTUAL ACCOUNT STATEMENT',
      `account,${escapeCsv(rep.account.username)}`,
      `range,${escapeCsv(range)}`,
      `total_equity_usdt,${rep.summary.totalEquity}`,
      `realized_pnl_usdt,${rep.summary.realizedPnl}`,
      '',
      'symbol,market_type,side,exit_price,quantity,fee_usdt,pnl_usdt,closed_at',
      ...rep.trades.map((t) =>
        [
          t.symbol,
          t.marketType,
          t.side,
          t.exitPrice ?? t.execPrice ?? '',
          t.quantity,
          t.feeUsdt,
          t.realizedPnlUsdt ?? t.pnlUsdt ?? 0,
          t.closedAt ? new Date(t.closedAt).toISOString() : '',
        ]
          .map(escapeCsv)
          .join(',')
      ),
    ];
    triggerBlobDownload(
      `\uFEFF${lines.join('\n')}`,
      'text/csv;charset=utf-8',
      `eclipvion-statement-${safeUser}-${range}-${dateTag}.csv`
    );
    return true;
  }

  triggerBlobDownload(
    JSON.stringify(rep, null, 2),
    'application/json;charset=utf-8',
    `eclipvion-statement-${safeUser}-${range}-${dateTag}.json`
  );
  return true;
}
