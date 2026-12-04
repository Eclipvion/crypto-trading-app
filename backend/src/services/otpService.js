const crypto = require('node:crypto');
const net = require('node:net');
const tls = require('node:tls');
const path = require('node:path');
const fs = require('node:fs');
const dotenv = require('dotenv');

const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const BACKEND_ENV_PATH = path.resolve(__dirname, '../../.env');

function makeOtpRowId() {
  return `otp_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function timingSafeHexEqual(hexA, hexB) {
  if (!hexA || !hexB || hexA.length !== hexB.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(hexA, 'hex'), Buffer.from(hexB, 'hex'));
  } catch (_err) {
    return false;
  }
}

function generateSixDigitOtp() {
  return String(crypto.randomInt(100000, 1000000));
}

function generateRecoveryKey() {
  const groups = [];
  for (let g = 0; g < 3; g += 1) {
    let part = '';
    for (let i = 0; i < 4; i += 1) {
      part += RECOVERY_ALPHABET[crypto.randomInt(0, RECOVERY_ALPHABET.length)];
    }
    groups.push(part);
  }
  return `ECLV-${groups.join('-')}`;
}

function normalizeRecoveryKey(rawKey) {
  return String(rawKey || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function hashRecoveryKey(rawKey) {
  return sha256Hex(`recovery:${normalizeRecoveryKey(rawKey)}`);
}

function verifyRecoveryKeyHash(rawKey, expectedHash) {
  const candidate = hashRecoveryKey(rawKey);
  return timingSafeHexEqual(candidate, expectedHash);
}

function buildOtpHtmlEmail({ username, code, purpose }) {
  const actionLabel =
    purpose === 'password_reset' ? 'Password Recovery Request' : 'Account Verification';
  return [
    '<!DOCTYPE html>',
    '<html><body style="margin:0;padding:24px;background:#0B0E17;font-family:Segoe UI,Roboto,Arial,sans-serif;color:#F8FAFC;">',
    '<div style="max-width:480px;margin:0 auto;background:#111726;border:1px solid rgba(56,189,248,0.35);border-radius:14px;padding:28px;">',
    '<div style="margin-bottom:16px;">',
    '<span style="font-size:20px;font-weight:800;letter-spacing:1.5px;color:#F8FAFC;">ECLIP</span>',
    '<span style="font-size:20px;font-weight:800;letter-spacing:1.5px;color:#38BDF8;">VION</span>',
    '<div style="font-size:11px;color:#94A3B8;margin-top:2px;">Real Market. Zero Risk.</div>',
    '</div>',
    `<p style="font-size:14px;color:#CBD5E1;margin:0 0 12px;">Hello <strong style="color:#F8FAFC;">${String(username || 'Trader')}</strong>,</p>`,
    `<p style="font-size:14px;color:#CBD5E1;margin:0 0 18px;">Use the 6-digit verification code below to complete your <strong>${actionLabel}</strong>:</p>`,
    '<div style="background:linear-gradient(135deg,rgba(56,189,248,0.14),rgba(37,99,235,0.18));border:1px solid rgba(56,189,248,0.45);border-radius:10px;padding:18px;text-align:center;margin-bottom:18px;">',
    `<span style="font-family:Consolas,monospace;font-size:30px;font-weight:800;letter-spacing:8px;color:#F8FAFC;">${code}</span>`,
    '</div>',
    '<p style="font-size:12px;color:#94A3B8;margin:0;">This code expires in 10 minutes. If you did not request this code, you can safely ignore this email.</p>',
    '</div>',
    '</body></html>',
  ].join('');
}

function buildSmtpMimePayload({ from, to, subject, html }) {
  const msgId = `<${crypto.randomUUID()}@eclipvion.app>`;
  const dateHeader = new Date().toUTCString();
  const safeHtml = String(html || '').replace(/\r?\n\./g, '\r\n..');
  return [
    `Date: ${dateHeader}`,
    `Message-ID: ${msgId}`,
    `From: "Eclipvion" <${from}>`,
    `To: <${to}>`,
    `Subject: ${subject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset=utf-8',
    '',
    safeHtml,
    '.',
  ].join('\r\n');
}

function sendSmtpEmail({ host, port = 465, user, pass, from, to, subject, html }) {
  const numericPort = Number(port) || 465;
  const cleanHost = String(host || '').trim();
  const cleanUser = String(user || '').trim();
  const rawPass = String(pass || '').trim();
  const cleanPass = cleanHost.toLowerCase().includes('gmail')
    ? rawPass.replace(/\s+/g, '')
    : rawPass;
  const cleanFrom = String(from || cleanUser).trim();

  return new Promise((resolve, reject) => {
    let activeSocket = null;
    let step = 0;
    let buffer = '';
    let finished = false;
    let upgradingTls = false;

    const finish = (err, val) => {
      if (finished) return;
      finished = true;
      try {
        if (activeSocket) activeSocket.destroy();
      } catch (_e) {}
      if (err) reject(err);
      else resolve(val);
    };

    const writeLine = (line) => {
      if (activeSocket && !finished) {
        activeSocket.write(`${line}\r\n`);
      }
    };

    const handleLine = (line) => {
      if (!line || (line.length >= 4 && line[3] === '-')) return;
      const status = Number(line.slice(0, 3));
      if (status >= 400) {
        finish(new Error(`SMTP ${line}`));
        return;
      }

      if (step === 0 && status === 220) {
        step = numericPort === 465 ? 2 : 1;
        writeLine('EHLO eclipvion.app');
      } else if (step === 1 && status === 250) {
        step = 15;
        writeLine('STARTTLS');
      } else if (step === 15 && status === 220 && !upgradingTls) {
        upgradingTls = true;
        buffer = '';
        const plainSocket = activeSocket;
        plainSocket.removeAllListeners('data');
        const tlsSocket = tls.connect({ socket: plainSocket, servername: cleanHost });
        activeSocket = tlsSocket;
        tlsSocket.setTimeout(10000, () => finish(new Error('SMTP TLS upgrade timed out')));
        tlsSocket.on('error', (err) => finish(err));
        tlsSocket.on('data', onData);
        tlsSocket.once('secureConnect', () => {
          step = 2;
          writeLine('EHLO eclipvion.app');
        });
      } else if (step === 2 && status === 250) {
        step = 3;
        writeLine('AUTH LOGIN');
      } else if (step === 3 && status === 334) {
        step = 4;
        writeLine(Buffer.from(cleanUser, 'utf8').toString('base64'));
      } else if (step === 4 && status === 334) {
        step = 5;
        writeLine(Buffer.from(cleanPass, 'utf8').toString('base64'));
      } else if (step === 5 && status === 235) {
        step = 6;
        writeLine(`MAIL FROM:<${cleanFrom}>`);
      } else if (step === 6 && status === 250) {
        step = 7;
        writeLine(`RCPT TO:<${to}>`);
      } else if (step === 7 && status === 250) {
        step = 8;
        writeLine('DATA');
      } else if (step === 8 && status === 354) {
        step = 9;
        writeLine(buildSmtpMimePayload({ from: cleanFrom, to, subject, html }));
      } else if (step === 9 && status === 250) {
        step = 10;
        writeLine('QUIT');
        finish(null, true);
      }
    };

    function onData(chunk) {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) {
        if (finished || upgradingTls) break;
        handleLine(line);
      }
    }

    if (numericPort === 465) {
      activeSocket = tls.connect({ host: cleanHost, port: 465, servername: cleanHost });
    } else {
      activeSocket = net.connect({ host: cleanHost, port: numericPort });
    }

    activeSocket.setTimeout(10000, () => finish(new Error('SMTP connection timed out')));
    activeSocket.on('error', (err) => finish(err));
    activeSocket.on('data', onData);
  });
}

function resolveLiveSmtpConfig(options = {}) {
  if (
    process.env.NODE_ENV !== 'test' &&
    !options.smtpHost &&
    fs.existsSync(BACKEND_ENV_PATH)
  ) {
    try {
      dotenv.config({ path: BACKEND_ENV_PATH, override: true });
    } catch (_e) {}
  }

  const host = String(options.smtpHost ?? process.env.SMTP_HOST ?? '').trim();
  const port = Number(options.smtpPort ?? process.env.SMTP_PORT) || 465;
  const user = String(options.smtpUser ?? process.env.SMTP_USER ?? '').trim();
  const pass = String(options.smtpPass ?? process.env.SMTP_PASS ?? '').trim();
  const from = String(options.smtpFrom ?? process.env.SMTP_FROM ?? user).trim();

  return {
    host,
    port,
    user,
    pass,
    from,
    hasSmtp: Boolean(host && user && pass),
  };
}

function createOtpService(options = {}) {
  const { sqliteDb } = options;
  if (!sqliteDb || !sqliteDb.db) {
    throw new Error('createOtpService requires sqliteDb');
  }

  const db = sqliteDb.db;
  const ttlMs = options.ttlMs !== undefined ? Math.max(1000, Number(options.ttlMs)) : 10 * 60 * 1000;
  const maxAttempts = Math.max(1, Number(options.maxAttempts) || 5);
  const resendCooldownMs =
    options.resendCooldownMs !== undefined ? Math.max(0, Number(options.resendCooldownMs)) : 30 * 1000;
  const silentConsole =
    options.silentConsole !== undefined
      ? Boolean(options.silentConsole)
      : process.env.NODE_ENV === 'test';

  const getLatestActiveStmt = db.prepare(`
    SELECT * FROM verification_codes
    WHERE user_id = ? AND purpose = ? AND consumed_at IS NULL
    ORDER BY created_at DESC
    LIMIT 1
  `);
  const invalidateOpenCodesStmt = db.prepare(`
    UPDATE verification_codes
    SET consumed_at = ?
    WHERE user_id = ? AND purpose = ? AND consumed_at IS NULL
  `);
  const insertCodeStmt = db.prepare(`
    INSERT INTO verification_codes (
      id, user_id, purpose, code_hash, expires_at, attempts, max_attempts, consumed_at, created_at
    ) VALUES (?, ?, ?, ?, ?, 0, ?, NULL, ?)
  `);
  const incrementAttemptsStmt = db.prepare(`
    UPDATE verification_codes
    SET attempts = attempts + 1
    WHERE id = ?
  `);
  const consumeCodeStmt = db.prepare(`
    UPDATE verification_codes
    SET consumed_at = ?
    WHERE id = ?
  `);

  async function issueCode({ userId, email, username, purpose = 'signup_verify', bypassCooldown = false }) {
    const now = Date.now();
    const existing = getLatestActiveStmt.get(userId, purpose);
    if (!bypassCooldown && existing && resendCooldownMs > 0) {
      const elapsed = now - existing.created_at;
      if (elapsed < resendCooldownMs) {
        const retryAfterSec = Math.ceil((resendCooldownMs - elapsed) / 1000);
        const err = new Error(
          `Please wait ${retryAfterSec}s before requesting another verification code`
        );
        err.status = 429;
        err.retryAfterSec = retryAfterSec;
        throw err;
      }
    }

    const code = generateSixDigitOtp();
    const codeHash = sha256Hex(`otp:${userId}:${purpose}:${code}`);
    const expiresAt = now + ttlMs;
    const id = makeOtpRowId();

    const issueTx = sqliteDb.transaction(() => {
      invalidateOpenCodesStmt.run(now, userId, purpose);
      insertCodeStmt.run(id, userId, purpose, codeHash, expiresAt, maxAttempts, now);
    });
    issueTx();

    const smtpConfig = resolveLiveSmtpConfig(options);

    if (!silentConsole) {
      console.log(
        `\n[Eclipvion OTP] @${username || userId} (${email || 'no-email'}) | Code: ${code} | SMTP Configured: ${smtpConfig.hasSmtp ? 'YES' : 'NO (set SMTP_USER & SMTP_PASS in backend/.env for real email)'}\n`
      );
    }

    if (smtpConfig.hasSmtp && email) {
      try {
        await sendSmtpEmail({
          host: smtpConfig.host,
          port: smtpConfig.port,
          user: smtpConfig.user,
          pass: smtpConfig.pass,
          from: smtpConfig.from || smtpConfig.user,
          to: email,
          subject: `${code} is your Eclipvion verification code`,
          html: buildOtpHtmlEmail({ username, code, purpose }),
        });
        if (!silentConsole) {
          console.log(`[Eclipvion SMTP] Verification email delivered to ${email}`);
        }
        return {
          otpId: id,
          expiresAt,
          dispatchMode: 'smtp_email',
          smtpConfigured: true,
          verificationPreviewCode: null,
        };
      } catch (smtpErr) {
        if (!silentConsole) {
          console.error(`[Eclipvion SMTP Error] Failed sending to ${email}: ${smtpErr.message}`);
        }
        return {
          otpId: id,
          expiresAt,
          dispatchMode: 'in_app_instant',
          smtpConfigured: true,
          smtpError: smtpErr.message,
          verificationPreviewCode: code,
        };
      }
    }

    return {
      otpId: id,
      expiresAt,
      dispatchMode: 'in_app_instant',
      smtpConfigured: false,
      verificationPreviewCode: code,
    };
  }

  function verifyCode({ userId, purpose = 'signup_verify', code }) {
    const cleanCode = String(code || '').trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      const err = new Error('Verification code must be a 6-digit number');
      err.status = 400;
      throw err;
    }

    const now = Date.now();
    const row = getLatestActiveStmt.get(userId, purpose);
    if (!row) {
      const err = new Error('No active verification code found. Please request a new code.');
      err.status = 400;
      throw err;
    }

    if (now > row.expires_at) {
      consumeCodeStmt.run(now, row.id);
      const err = new Error('Verification code has expired. Please request a new code.');
      err.status = 400;
      throw err;
    }

    if (row.attempts >= row.max_attempts) {
      consumeCodeStmt.run(now, row.id);
      const err = new Error('Too many incorrect attempts. Please request a new verification code.');
      err.status = 429;
      throw err;
    }

    const expectedHash = sha256Hex(`otp:${userId}:${purpose}:${cleanCode}`);
    if (!timingSafeHexEqual(expectedHash, row.code_hash)) {
      incrementAttemptsStmt.run(row.id);
      const remaining = Math.max(0, row.max_attempts - (row.attempts + 1));
      if (remaining === 0) {
        consumeCodeStmt.run(now, row.id);
      }
      const err = new Error(
        remaining > 0
          ? `Invalid 6-digit verification code (${remaining} attempts remaining)`
          : 'Invalid verification code — maximum attempts reached. Request a new code.'
      );
      err.status = 400;
      throw err;
    }

    consumeCodeStmt.run(now, row.id);
    return { verified: true, consumedAt: now };
  }

  return {
    issueCode,
    verifyCode,
  };
}

module.exports = {
  createOtpService,
  generateSixDigitOtp,
  generateRecoveryKey,
  normalizeRecoveryKey,
  hashRecoveryKey,
  verifyRecoveryKeyHash,
  sha256Hex,
  timingSafeHexEqual,
};
