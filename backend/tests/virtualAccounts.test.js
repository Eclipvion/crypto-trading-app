const test = require('node:test');
const assert = require('node:assert/strict');
const WebSocket = require('ws');
const { createUpstreamManager } = require('../src/services/upstreamManager');
const { createServer } = require('../server');

test('Virtual Accounts: signup -> 6-digit OTP verify -> multi-user paper trading & 24/7 TP isolation -> password reset via OTP & Recovery Key -> claim guest -> JSON/CSV/HTML statement report', async () => {
  const upstream = createUpstreamManager();
  upstream.seedTickers(
    [
      { symbol: 'BTCUSDT', baseAsset: 'BTC', price: 65000, priceChangePercent: 1.5 },
      { symbol: 'ETHUSDT', baseAsset: 'ETH', price: 3200, priceChangePercent: 2.1 },
    ],
    'binance'
  );

  const srv = createServer({
    startUpstream: false,
    upstreamManager: upstream,
    dbPath: ':memory:',
    otpResendCooldownMs: 0,
    silentOtpConsole: true,
    rateLimitMaxPerMin: 5000,
  });

  const { url, wsUrl } = await srv.listen(0, '127.0.0.1');

  try {
    // 0. Guest places a trade first so we can verify both multi-user isolation AND claim-guest-data
    const guestOrderRes = await fetch(`${url}/api/v1/portfolio/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        symbol: 'ETHUSDT',
        marketType: 'spot',
        side: 'long',
        orderType: 'market',
        marginUsdt: 500,
      }),
    });
    assert.equal(guestOrderRes.status, 201);

    // 1. Register User A ($25,000 starting virtual balance)
    const regARes = await fetch(`${url}/api/v1/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'ali_trader',
        displayName: 'Ali Trader',
        email: 'ali@example.com',
        password: 'StrongPass123',
        startingBalanceUsdt: 25000,
      }),
    });
    assert.equal(regARes.status, 201);
    const regA = await regARes.json();
    assert.equal(regA.ok, true);
    assert.equal(regA.verificationRequired, true);
    assert.equal(regA.dispatchMode, 'in_app_instant');
    assert.match(regA.verificationPreviewCode, /^\d{6}$/);
    assert.match(regA.recoveryKey, /^ECLV-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);

    // 2. Login BEFORE verifying 6-digit OTP must return 403 ACCOUNT_UNVERIFIED with fresh OTP preview
    const prematureLogin = await fetch(`${url}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: 'ali_trader',
        password: 'StrongPass123',
      }),
    });
    assert.equal(prematureLogin.status, 403);
    const prematureBody = await prematureLogin.json();
    assert.equal(prematureBody.code, 'ACCOUNT_UNVERIFIED');
    assert.equal(prematureBody.verificationRequired, true);
    assert.match(prematureBody.verificationPreviewCode, /^\d{6}$/);

    // 3. Verify 6-digit OTP -> activates account & issues sessionToken
    const verifyARes = await fetch(`${url}/api/v1/auth/verify-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'ali@example.com',
        code: prematureBody.verificationPreviewCode,
      }),
    });
    assert.equal(verifyARes.status, 200);
    const verifiedA = await verifyARes.json();
    assert.equal(verifiedA.verified, true);
    assert.ok(verifiedA.sessionToken.startsWith('eclv_sess_'));
    assert.equal(verifiedA.summary.totalEquity, 25000);
    assert.equal(
      verifiedA.summary.openPositions.length,
      0,
      'New Virtual Account must start completely isolated from Guest positions'
    );

    const tokenA = verifiedA.sessionToken;

    // 4. Register & verify User B ($5,000 starting virtual balance)
    const regB = await (
      await fetch(`${url}/api/v1/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'sara_quant',
          email: 'sara@example.com',
          password: 'SaraPassword99',
          startingBalanceUsdt: 5000,
        }),
      })
    ).json();
    const verifiedB = await (
      await fetch(`${url}/api/v1/auth/verify-code`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: 'sara@example.com',
          code: regB.verificationPreviewCode,
        }),
      })
    ).json();
    const tokenB = verifiedB.sessionToken;

    // 5. Connect WebSocket for User A (`op: 'auth'`) and verify isolated `portfolio:events`
    const wsA = new WebSocket(`${wsUrl}?sessionToken=${encodeURIComponent(tokenA)}`);
    if (wsA.readyState !== WebSocket.OPEN) {
      await new Promise((resolve, reject) => {
        wsA.once('open', resolve);
        wsA.once('error', reject);
      });
    }
    const wsEventsA = [];
    wsA.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'portfolio:event') wsEventsA.push(msg);
    });
    wsA.send(JSON.stringify({ op: 'subscribe', channels: ['portfolio:events'] }));
    await new Promise((r) => setTimeout(r, 30));

    // 6. User A opens BTCUSDT 5x Long ($1,000 margin) with TP at $68,000
    const orderARes = await fetch(`${url}/api/v1/portfolio/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-session-token': tokenA,
      },
      body: JSON.stringify({
        symbol: 'BTCUSDT',
        marketType: 'futures',
        side: 'long',
        orderType: 'market',
        leverage: 5,
        marginUsdt: 1000,
        tpPrice: 68000,
        slPrice: 62000,
      }),
    });
    assert.equal(orderARes.status, 201);
    const orderABody = await orderARes.json();
    const posAId = orderABody.position.id;

    // User B tries to close User A's position -> MUST 404 (strict cross-user isolation)
    const crossAttack = await fetch(`${url}/api/v1/portfolio/positions/${posAId}/close`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-session-token': tokenB,
      },
      body: JSON.stringify({ fraction: 1 }),
    });
    assert.equal(crossAttack.status, 404);

    // 7. Live price tick hits $68,500 -> 24/7 engine auto-closes User A's TP while User B remains untouched!
    const updatedTicks = upstream.seedTickers(
      [{ symbol: 'BTCUSDT', baseAsset: 'BTC', price: 68500, priceChangePercent: 6.9 }],
      'binance'
    );
    upstream.emit('tickers', updatedTicks);
    await new Promise((r) => setTimeout(r, 40));

    const sumA = await (
      await fetch(`${url}/api/v1/portfolio/summary`, {
        headers: { 'x-session-token': tokenA },
      })
    ).json();
    const sumB = await (
      await fetch(`${url}/api/v1/portfolio/summary`, {
        headers: { 'x-session-token': tokenB },
      })
    ).json();

    assert.equal(sumA.openPositions.length, 0, 'User A position must auto-close on TP hit');
    assert.ok(sumA.realizedPnl > 250, `Expected positive TP PnL for User A, got ${sumA.realizedPnl}`);
    assert.equal(sumB.totalEquity, 5000, 'User B equity must remain untouched at $5,000');
    assert.ok(
      wsEventsA.some((ev) => ev.eventType === 'tp_hit'),
      'User A WebSocket must receive their live tp_hit event'
    );
    wsA.close();

    // 8. Claim Guest Data into User B & verify Account Statement Reports (JSON, CSV, HTML)
    const claimRes = await fetch(`${url}/api/v1/account/claim-guest-data`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-session-token': tokenB,
      },
      body: JSON.stringify({ clearGuest: false }),
    });
    assert.equal(claimRes.status, 200);
    const claimBody = await claimRes.json();
    assert.equal(claimBody.claimed.positions, 1);

    const reportJsonRes = await fetch(`${url}/api/v1/account/report?range=30d&format=json`, {
      headers: { 'x-session-token': tokenA },
    });
    assert.equal(reportJsonRes.status, 200);
    const reportJson = await reportJsonRes.json();
    assert.equal(reportJson.account.username, 'ali_trader');
    assert.equal(reportJson.stats.totalTrades, 1);
    assert.equal(reportJson.stats.winRatePct, 100);

    const reportCsvRes = await fetch(`${url}/api/v1/account/report?range=all&format=csv`, {
      headers: { 'x-session-token': tokenA },
    });
    assert.equal(reportCsvRes.status, 200);
    const reportCsv = await reportCsvRes.text();
    assert.ok(reportCsv.includes('account_username,ali_trader'));
    assert.ok(reportCsv.includes('tp_hit'));

    const reportHtmlRes = await fetch(`${url}/api/v1/account/report?range=all&format=html`, {
      headers: { 'x-session-token': tokenA },
    });
    assert.equal(reportHtmlRes.status, 200);
    const reportHtml = await reportHtmlRes.text();
    assert.ok(reportHtml.includes('SIMULATED VIRTUAL PAPER TRADING STATEMENT'));
    assert.ok(reportHtml.includes('@ali_trader'));

    // 9. Password Reset via 6-digit OTP AND via Master Recovery Key
    const forgotRes = await (
      await fetch(`${url}/api/v1/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'ali@example.com' }),
      })
    ).json();
    assert.match(forgotRes.verificationPreviewCode, /^\d{6}$/);

    const resetViaOtp = await fetch(`${url}/api/v1/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'ali@example.com',
        code: forgotRes.verificationPreviewCode,
        newPassword: 'UpdatedPass456',
      }),
    });
    assert.equal(resetViaOtp.status, 200);

    // Old session token must be invalidated after password reset
    const meOld = await (
      await fetch(`${url}/api/v1/auth/me`, {
        headers: { 'x-session-token': tokenA },
      })
    ).json();
    assert.equal(meOld.authenticated, false);

    // Reset again using Master Recovery Key (`ECLV-XXXX-...`)
    const resetViaRecovery = await fetch(`${url}/api/v1/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'ali_trader',
        recoveryKey: regA.recoveryKey,
        newPassword: 'FinalRecoveryPass789',
      }),
    });
    assert.equal(resetViaRecovery.status, 200);
    const finalLogin = await fetch(`${url}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: 'ali@example.com',
        password: 'FinalRecoveryPass789',
      }),
    });
    assert.equal(finalLogin.status, 200);
    const finalBody = await finalLogin.json();
    assert.equal(finalBody.user.username, 'ali_trader');
    assert.ok(finalBody.summary.totalEquity > 25250, 'User data persists across logins & resets');
  } finally {
    await srv.close();
  }
});
