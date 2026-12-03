const crypto = require('node:crypto');
const tls = require('node:tls');

const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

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

function sendSmtpImplicitTls({ host, port = 465, user, pass, from, to, subject, text }) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host, port: Number(port) || 465, servername: host });
    let step = 0;
    let buffer = '';
    let finished = false;

    const finish = (err, val) => {
      if (finished) return;
      finished = true;
      try {
        socket.destroy();
      } catch (_e) {}
      if (err) reject(err);
      else resolve(val);
    };

    socket.setTimeout(8000, () => finish(new Error('SMTP connection timed out')));
    socket.on('error', (err) => finish(err));

    const writeLine = (line) => {
      socket.write(`${line}\r\n`);
    };

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (!line || (line.length >= 4 && line[3] === '-')) continue;
        const status = Number(line.slice(0, 3));
        if (status >= 400) {
          finish(new Error(`SMTP error: ${line}`));
          return;
        }

        if (step === 0 && status === 220) {
          step = 1;
          writeLine('EHLO eclipvion.local');
        } else if (step === 1 && status === 250) {
          step = 2;
          writeLine('AUTH LOGIN');
        } else if (step === 2 && status === 334) {
          step = 3;
          writeLine(Buffer.from(user, 'utf8').toString('base64'));
        } else if (step === 3 && status === 334) {
          step = 4;
          writeLine(Buffer.from(pass, 'utf8').toString('base64'));
        } else if (step === 4 && status === 235) {
          step = 5;
          writeLine(`MAIL FROM:<${from}>`);
        } else if (step === 5 && status === 250) {
          step = 6;
          writeLine(`RCPT TO:<${to}>`);
        } else if (step === 6 && status === 250) {
          step = 7;
          writeLine('DATA');
        } else if (step === 7 && status === 354) {
          step = 8;
          const message = [
            `From: Eclipvion Virtual Terminal <${from}>`,
            `To: <${to}>`,
            `Subject: ${subject}`,
            'MIME-Version: 1.0',
            'Content-Type: text/plain; charset=utf-8',
            '',
            text,
            '.',
          ].join('\r\n');
          writeLine(message);
        } else if (step === 8 && status === 250) {
          step = 9;
          writeLine('QUIT');
          finish(null, true);
        }
      }
    });
  });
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

  const smtpConfig = {
    host: options.smtpHost || process.env.SMTP_HOST || '',
    port: Number(options.smtpPort || process.env.SMTP_PORT) || 465,
    user: options.smtpUser || process.env.SMTP_USER || '',
    pass: options.smtpPass || process.env.SMTP_PASS || '',
    from: options.smtpFrom || process.env.SMTP_FROM || process.env.SMTP_USER || '',
  };
  const hasSmtp = Boolean(smtpConfig.host && smtpConfig.user && smtpConfig.pass);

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

    if (!silentConsole) {
      console.log(
        `\n[Eclipvion Security OTP] @${username || userId} (${email || 'local'}) | Purpose: ${purpose} | 6-Digit Code: ${code} (valid 10m)\n`
      );
    }

    if (hasSmtp && email) {
      try {
        await sendSmtpImplicitTls({
          host: smtpConfig.host,
          port: smtpConfig.port,
          user: smtpConfig.user,
          pass: smtpConfig.pass,
          from: smtpConfig.from || smtpConfig.user,
          to: email,
          subject: `Eclipvion Verification Code: ${code}`,
          text: `Hello ${username || 'Trader'},\n\nYour Eclipvion Virtual Account 6-digit security code (${purpose}) is: ${code}\n\nThis code expires in 10 minutes.\n`,
        });
        return {
          otpId: id,
          expiresAt,
          dispatchMode: 'smtp_email',
          verificationPreviewCode: null,
        };
      } catch (_smtpErr) {
        // Graceful fallback to local in-app security dispatch if offline or SMTP unreachable
      }
    }

    return {
      otpId: id,
      expiresAt,
      dispatchMode: 'in_app_instant',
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
