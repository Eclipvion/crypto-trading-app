const crypto = require('node:crypto');
const {
  createOtpService,
  generateRecoveryKey,
  hashRecoveryKey,
  verifyRecoveryKeyHash,
  sha256Hex,
  timingSafeHexEqual,
} = require('./otpService');
const { DEFAULT_WALLET } = require('../db/sqlite');

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const USERNAME_RE = /^[a-zA-Z0-9_.-]{3,24}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

class AuthError extends Error {
  constructor(message, status = 400, code = 'AUTH_ERROR', details = null) {
    super(message);
    this.name = 'AuthError';
    this.status = status;
    this.code = code;
    if (details && typeof details === 'object') {
      Object.assign(this, details);
    }
  }
}

function makeUserId() {
  return `usr_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

function makeSessionId() {
  return `ses_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return { salt, hash: derived };
}

function verifyPassword(password, salt, expectedHash) {
  if (!password || !salt || !expectedHash) return false;
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return timingSafeHexEqual(derived, expectedHash);
}

function sanitizeUserRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    displayName: row.display_name,
    isVerified: Boolean(row.is_verified),
    startingBalanceUsdt: row.starting_balance_usdt,
    createdAt: row.created_at,
    verifiedAt: row.verified_at || null,
    lastLoginAt: row.last_login_at || null,
  };
}

function extractSessionTokenFromReq(req) {
  if (!req || !req.headers) return null;
  const headerToken = req.headers['x-session-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const candidate = authHeader.slice(7).trim();
    if (candidate.startsWith('eclv_sess_')) {
      return candidate;
    }
  }
  return null;
}

function createAuthService(options = {}) {
  const { sqliteDb } = options;
  if (!sqliteDb || !sqliteDb.db) {
    throw new Error('createAuthService requires sqliteDb');
  }

  const db = sqliteDb.db;
  const otpService =
    options.otpService ||
    createOtpService({
      sqliteDb,
      ttlMs: options.otpTtlMs,
      maxAttempts: options.otpMaxAttempts,
      resendCooldownMs: options.otpResendCooldownMs,
      silentConsole: options.silentOtpConsole,
    });
  const sessionTtlMs =
    options.sessionTtlMs !== undefined ? Math.max(60000, Number(options.sessionTtlMs)) : SESSION_TTL_MS;

  const getUserByIdStmt = db.prepare('SELECT * FROM users WHERE id = ?');
  const getUserByEmailStmt = db.prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE');
  const getUserByUsernameStmt = db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE');
  const insertUserStmt = db.prepare(`
    INSERT INTO users (
      id, username, email, display_name, password_hash, password_salt,
      recovery_key_hash, is_verified, starting_balance_usdt, created_at, verified_at, last_login_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, NULL, NULL)
  `);
  const updatePendingUserStmt = db.prepare(`
    UPDATE users
    SET username = ?,
        email = ?,
        display_name = ?,
        password_hash = ?,
        password_salt = ?,
        recovery_key_hash = ?,
        starting_balance_usdt = ?,
        created_at = ?
    WHERE id = ? AND is_verified = 0
  `);
  const markUserVerifiedStmt = db.prepare(`
    UPDATE users
    SET is_verified = 1, verified_at = COALESCE(verified_at, ?), last_login_at = ?
    WHERE id = ?
  `);
  const updateLastLoginStmt = db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?');
  const updatePasswordStmt = db.prepare(`
    UPDATE users
    SET password_hash = ?, password_salt = ?, is_verified = 1, verified_at = COALESCE(verified_at, ?)
    WHERE id = ?
  `);

  const insertSessionStmt = db.prepare(`
    INSERT INTO user_sessions (
      id, user_id, token_hash, user_agent, ip_address, expires_at, created_at, last_seen_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const getSessionByHashStmt = db.prepare(`
    SELECT s.*, u.username, u.email, u.display_name, u.is_verified, u.starting_balance_usdt,
           u.created_at AS user_created_at, u.verified_at, u.last_login_at
    FROM user_sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?
  `);
  const touchSessionStmt = db.prepare('UPDATE user_sessions SET last_seen_at = ? WHERE id = ?');
  const deleteSessionByHashStmt = db.prepare('DELETE FROM user_sessions WHERE token_hash = ?');
  const deleteAllUserSessionsStmt = db.prepare('DELETE FROM user_sessions WHERE user_id = ?');

  function findUserByIdentifier(identifier) {
    const clean = String(identifier || '').trim();
    if (!clean) return null;
    if (clean.startsWith('usr_')) {
      const byId = getUserByIdStmt.get(clean);
      if (byId) return byId;
    }
    if (clean.includes('@')) {
      return getUserByEmailStmt.get(clean) || null;
    }
    return getUserByUsernameStmt.get(clean) || getUserByEmailStmt.get(clean) || null;
  }

  function createSessionForUser(userId, { userAgent = null, ipAddress = null } = {}) {
    const rawToken = `eclv_sess_${crypto.randomBytes(32).toString('base64url')}`;
    const tokenHash = sha256Hex(`session:${rawToken}`);
    const now = Date.now();
    const expiresAt = now + sessionTtlMs;
    insertSessionStmt.run(
      makeSessionId(),
      userId,
      tokenHash,
      userAgent ? String(userAgent).slice(0, 255) : null,
      ipAddress ? String(ipAddress).slice(0, 64) : null,
      expiresAt,
      now,
      now
    );
    return { sessionToken: rawToken, expiresAt };
  }

  async function register(input = {}) {
    const username = String(input.username || '')
      .trim()
      .toLowerCase();
    const email = String(input.email || '')
      .trim()
      .toLowerCase();
    const password = String(input.password || '');
    const displayName = String(input.displayName || input.display_name || username).trim();
    const rawStartBal =
      input.startingBalanceUsdt ??
      input.starting_balance_usdt ??
      input.initialBalanceUsdt ??
      DEFAULT_WALLET.initialBalanceUsdt;
    const startingBalanceUsdt = Number(rawStartBal);

    if (!USERNAME_RE.test(username) || username === 'default') {
      throw new AuthError(
        'Username must be 3–24 characters (letters, numbers, _, ., -) and cannot be "default"',
        400,
        'INVALID_USERNAME'
      );
    }
    if (!EMAIL_RE.test(email)) {
      throw new AuthError('Valid email address is required', 400, 'INVALID_EMAIL');
    }
    if (password.length < 6) {
      throw new AuthError('Password must be at least 6 characters long', 400, 'WEAK_PASSWORD');
    }
    if (
      !Number.isFinite(startingBalanceUsdt) ||
      startingBalanceUsdt < 100 ||
      startingBalanceUsdt > 10000000
    ) {
      throw new AuthError(
        'Starting virtual balance must be between $100 and $10,000,000 USDT',
        400,
        'INVALID_STARTING_BALANCE'
      );
    }

    const existingByEmail = getUserByEmailStmt.get(email);
    const existingByUsername = getUserByUsernameStmt.get(username);

    if (existingByEmail && existingByEmail.is_verified) {
      throw new AuthError('An account with this email already exists', 409, 'EMAIL_TAKEN');
    }
    if (existingByUsername && existingByUsername.is_verified) {
      throw new AuthError('This username is already taken', 409, 'USERNAME_TAKEN');
    }
    if (
      existingByEmail &&
      existingByUsername &&
      existingByEmail.id !== existingByUsername.id
    ) {
      throw new AuthError(
        'Username or email conflicts with another pending registration',
        409,
        'CONFLICT'
      );
    }

    const { salt, hash } = hashPassword(password);
    const recoveryKey = generateRecoveryKey();
    const recoveryKeyHash = hashRecoveryKey(recoveryKey);
    const now = Date.now();

    const pendingRow = existingByEmail || existingByUsername || null;
    const userId = pendingRow ? pendingRow.id : makeUserId();

    const saveTx = sqliteDb.transaction(() => {
      if (pendingRow) {
        updatePendingUserStmt.run(
          username,
          email,
          displayName || username,
          hash,
          salt,
          recoveryKeyHash,
          startingBalanceUsdt,
          now,
          userId
        );
        db.prepare(
          'UPDATE wallets SET balance_usdt = ?, initial_balance_usdt = ?, realized_pnl = 0, updated_at = ? WHERE id = ?'
        ).run(startingBalanceUsdt, startingBalanceUsdt, now, userId);
      } else {
        insertUserStmt.run(
          userId,
          username,
          email,
          displayName || username,
          hash,
          salt,
          recoveryKeyHash,
          startingBalanceUsdt,
          now
        );
        sqliteDb.ensureUserWallet(userId, startingBalanceUsdt);
        db.prepare(`
          INSERT INTO equity_snapshots (
            user_id, timestamp, total_equity, available_balance, used_margin, unrealized_pnl, realized_pnl
          ) VALUES (?, ?, ?, ?, 0, 0, 0)
        `).run(userId, now, startingBalanceUsdt, startingBalanceUsdt);
      }
      return getUserByIdStmt.get(userId);
    });

    const userRow = saveTx();
    const otpDispatch = await otpService.issueCode({
      userId,
      email,
      username,
      purpose: 'signup_verify',
      bypassCooldown: true,
    });

    return {
      user: sanitizeUserRow(userRow),
      recoveryKey,
      verificationRequired: true,
      expiresAt: otpDispatch.expiresAt,
      dispatchMode: otpDispatch.dispatchMode,
      smtpConfigured: otpDispatch.smtpConfigured,
      smtpError: otpDispatch.smtpError || null,
      verificationPreviewCode: otpDispatch.verificationPreviewCode,
    };
  }

  function verifySignupCode(input = {}) {
    const identifier = input.userId || input.email || input.username || input.identifier;
    const row = findUserByIdentifier(identifier);
    if (!row) {
      throw new AuthError('Account not found', 404, 'USER_NOT_FOUND');
    }

    otpService.verifyCode({
      userId: row.id,
      purpose: 'signup_verify',
      code: input.code,
    });

    const now = Date.now();
    markUserVerifiedStmt.run(now, now, row.id);
    sqliteDb.ensureUserWallet(row.id, row.starting_balance_usdt);

    const session = createSessionForUser(row.id, {
      userAgent: input.userAgent,
      ipAddress: input.ipAddress,
    });
    const updatedUser = sanitizeUserRow(getUserByIdStmt.get(row.id));

    return {
      verified: true,
      user: updatedUser,
      sessionToken: session.sessionToken,
      expiresAt: session.expiresAt,
    };
  }

  async function resendVerificationCode(input = {}) {
    const identifier = input.userId || input.email || input.username || input.identifier;
    const purpose = input.purpose === 'password_reset' ? 'password_reset' : 'signup_verify';
    const row = findUserByIdentifier(identifier);
    if (!row) {
      throw new AuthError('Account not found', 404, 'USER_NOT_FOUND');
    }

    const otpDispatch = await otpService.issueCode({
      userId: row.id,
      email: row.email,
      username: row.username,
      purpose,
    });

    return {
      sent: true,
      email: row.email,
      username: row.username,
      purpose,
      expiresAt: otpDispatch.expiresAt,
      dispatchMode: otpDispatch.dispatchMode,
      smtpConfigured: otpDispatch.smtpConfigured,
      smtpError: otpDispatch.smtpError || null,
      verificationPreviewCode: otpDispatch.verificationPreviewCode,
    };
  }

  async function login(input = {}) {
    const identifier = input.identifier || input.email || input.username;
    const password = String(input.password || '');
    if (!identifier || !password) {
      throw new AuthError('Email/username and password are required', 400, 'MISSING_CREDENTIALS');
    }

    const row = findUserByIdentifier(identifier);
    if (!row || !verifyPassword(password, row.password_salt, row.password_hash)) {
      throw new AuthError('Invalid email/username or password', 401, 'INVALID_CREDENTIALS');
    }

    if (!row.is_verified) {
      const otpDispatch = await otpService.issueCode({
        userId: row.id,
        email: row.email,
        username: row.username,
        purpose: 'signup_verify',
        bypassCooldown: true,
      });
      throw new AuthError(
        'Please enter the 6-digit verification code to activate your account',
        403,
        'ACCOUNT_UNVERIFIED',
        {
          verificationRequired: true,
          email: row.email,
          username: row.username,
          expiresAt: otpDispatch.expiresAt,
          dispatchMode: otpDispatch.dispatchMode,
          smtpConfigured: otpDispatch.smtpConfigured,
          smtpError: otpDispatch.smtpError || null,
          verificationPreviewCode: otpDispatch.verificationPreviewCode,
        }
      );
    }

    const now = Date.now();
    updateLastLoginStmt.run(now, row.id);
    sqliteDb.ensureUserWallet(row.id, row.starting_balance_usdt);

    const session = createSessionForUser(row.id, {
      userAgent: input.userAgent,
      ipAddress: input.ipAddress,
    });

    return {
      user: sanitizeUserRow(getUserByIdStmt.get(row.id)),
      sessionToken: session.sessionToken,
      expiresAt: session.expiresAt,
    };
  }

  async function requestPasswordReset(input = {}) {
    const identifier = input.identifier || input.email || input.username;
    const row = findUserByIdentifier(identifier);
    if (!row) {
      throw new AuthError('No account found for that email or username', 404, 'USER_NOT_FOUND');
    }

    const otpDispatch = await otpService.issueCode({
      userId: row.id,
      email: row.email,
      username: row.username,
      purpose: 'password_reset',
      bypassCooldown: Boolean(input.bypassCooldown),
    });

    return {
      sent: true,
      email: row.email,
      username: row.username,
      expiresAt: otpDispatch.expiresAt,
      dispatchMode: otpDispatch.dispatchMode,
      smtpConfigured: otpDispatch.smtpConfigured,
      smtpError: otpDispatch.smtpError || null,
      verificationPreviewCode: otpDispatch.verificationPreviewCode,
    };
  }

  function resetPassword(input = {}) {
    const identifier = input.identifier || input.email || input.username;
    const newPassword = String(input.newPassword || input.password || '');
    const code = input.code ? String(input.code).trim() : '';
    const recoveryKey = input.recoveryKey ? String(input.recoveryKey).trim() : '';

    if (!identifier) {
      throw new AuthError('Email or username is required', 400);
    }
    if (newPassword.length < 6) {
      throw new AuthError('New password must be at least 6 characters long', 400, 'WEAK_PASSWORD');
    }
    if (!code && !recoveryKey) {
      throw new AuthError(
        'Provide either your 6-digit reset OTP code or your Master Recovery Key',
        400,
        'MISSING_VERIFICATION'
      );
    }

    const row = findUserByIdentifier(identifier);
    if (!row) {
      throw new AuthError('Account not found', 404, 'USER_NOT_FOUND');
    }

    if (recoveryKey) {
      if (!verifyRecoveryKeyHash(recoveryKey, row.recovery_key_hash)) {
        throw new AuthError('Invalid Master Recovery Key', 400, 'INVALID_RECOVERY_KEY');
      }
    } else {
      otpService.verifyCode({
        userId: row.id,
        purpose: 'password_reset',
        code,
      });
    }

    const { salt, hash } = hashPassword(newPassword);
    const now = Date.now();

    const resetTx = sqliteDb.transaction(() => {
      updatePasswordStmt.run(hash, salt, now, row.id);
      deleteAllUserSessionsStmt.run(row.id);
      updateLastLoginStmt.run(now, row.id);
      sqliteDb.ensureUserWallet(row.id, row.starting_balance_usdt);
      return createSessionForUser(row.id, {
        userAgent: input.userAgent,
        ipAddress: input.ipAddress,
      });
    });

    const session = resetTx();
    return {
      reset: true,
      user: sanitizeUserRow(getUserByIdStmt.get(row.id)),
      sessionToken: session.sessionToken,
      expiresAt: session.expiresAt,
    };
  }

  function resolveSessionToken(rawToken) {
    if (!rawToken || typeof rawToken !== 'string') return null;
    const clean = rawToken.trim();
    if (!clean) return null;

    const tokenHash = sha256Hex(`session:${clean}`);
    const row = getSessionByHashStmt.get(tokenHash);
    if (!row) return null;

    const now = Date.now();
    if (now > row.expires_at) {
      deleteSessionByHashStmt.run(tokenHash);
      return null;
    }

    if (now - (row.last_seen_at || 0) > 60000) {
      touchSessionStmt.run(now, row.id);
    }

    return {
      sessionId: row.id,
      expiresAt: row.expires_at,
      user: {
        id: row.user_id,
        username: row.username,
        email: row.email,
        displayName: row.display_name,
        isVerified: Boolean(row.is_verified),
        startingBalanceUsdt: row.starting_balance_usdt,
        createdAt: row.user_created_at,
        verifiedAt: row.verified_at || null,
        lastLoginAt: row.last_login_at || null,
      },
    };
  }

  function logout(rawToken) {
    if (!rawToken || typeof rawToken !== 'string') return false;
    const tokenHash = sha256Hex(`session:${rawToken.trim()}`);
    const res = deleteSessionByHashStmt.run(tokenHash);
    return Number(res.changes) > 0;
  }

  function getUserById(userId) {
    if (!userId || userId === 'default') return null;
    return sanitizeUserRow(getUserByIdStmt.get(userId));
  }

  function attachAuthSession(req, _res, next) {
    const token = extractSessionTokenFromReq(req);
    if (token) {
      const resolved = resolveSessionToken(token);
      if (resolved && resolved.user) {
        req.authSession = resolved;
        req.user = resolved.user;
        req.userId = resolved.user.id;
        return next();
      }
    }
    req.authSession = null;
    req.user = null;
    req.userId = 'default';
    return next();
  }

  function requireAuthenticatedUser(req, res, next) {
    if (req.user && req.userId && req.userId !== 'default') {
      return next();
    }
    return res.status(401).json({
      ok: false,
      code: 'AUTH_REQUIRED',
      error: 'Please sign in to your Virtual Account to perform this action',
    });
  }

  return {
    register,
    verifySignupCode,
    resendVerificationCode,
    login,
    requestPasswordReset,
    resetPassword,
    resolveSessionToken,
    logout,
    getUserById,
    attachAuthSession,
    requireAuthenticatedUser,
    extractSessionTokenFromReq,
  };
}

module.exports = {
  createAuthService,
  AuthError,
  extractSessionTokenFromReq,
};
