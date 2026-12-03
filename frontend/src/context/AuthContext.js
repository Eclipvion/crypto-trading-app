import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
} from 'react';
import {
  PROVIDER_CONFIG,
  USER_SESSION_STORAGE_KEY,
  buildBackendAuthHeaders,
} from '../services/providers/providerConfig';
import { backendAdapter } from '../services/providers/backendProvider';

const USER_CACHE_STORAGE_KEY = 'eclipvion_user_profile_v1';
const AuthContext = createContext(null);

async function authFetch(path, { method = 'GET', body, sessionTokenOverride } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const headers = buildBackendAuthHeaders({
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    });
    if (sessionTokenOverride !== undefined) {
      if (sessionTokenOverride) headers['x-session-token'] = sessionTokenOverride;
      else delete headers['x-session-token'];
    }

    const res = await fetch(`${PROVIDER_CONFIG.backend.httpBase}${path}`, {
      method,
      signal: controller.signal,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

    const json = await res.json().catch(() => null);
    if (!res.ok) {
      const err = new Error(
        json?.error || json?.message || `Authentication request failed (${res.status})`
      );
      err.status = res.status;
      if (json && typeof json === 'object') {
        Object.assign(err, json);
      }
      throw err;
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
}

export function AuthProvider({ children }) {
  const [sessionToken, setSessionToken] = useState(() => {
    try {
      return localStorage.getItem(USER_SESSION_STORAGE_KEY) || '';
    } catch (_e) {
      return '';
    }
  });

  const [user, setUser] = useState(() => {
    try {
      const raw = localStorage.getItem(USER_CACHE_STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_e) {
      return null;
    }
  });

  const [isCheckingSession, setIsCheckingSession] = useState(Boolean(sessionToken));
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authModalInitialTab, setAuthModalInitialTab] = useState('login');

  const applySessionState = useCallback((nextToken, nextUser) => {
    const cleanToken = nextToken ? String(nextToken).trim() : '';
    try {
      if (cleanToken) {
        localStorage.setItem(USER_SESSION_STORAGE_KEY, cleanToken);
      } else {
        localStorage.removeItem(USER_SESSION_STORAGE_KEY);
      }
      if (nextUser) {
        localStorage.setItem(USER_CACHE_STORAGE_KEY, JSON.stringify(nextUser));
      } else {
        localStorage.removeItem(USER_CACHE_STORAGE_KEY);
      }
    } catch (_e) {}

    setSessionToken(cleanToken);
    setUser(nextUser || null);
    backendAdapter.authenticateSession(cleanToken);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('eclipvion:auth-changed'));
    }
  }, []);

  // Verify persisted session token on mount
  useEffect(() => {
    if (!sessionToken) {
      setIsCheckingSession(false);
      return undefined;
    }

    let cancelled = false;
    authFetch('/api/v1/auth/me', { sessionTokenOverride: sessionToken })
      .then((res) => {
        if (cancelled) return;
        if (res?.authenticated && res?.user) {
          applySessionState(sessionToken, res.user);
        } else {
          applySessionState('', null);
        }
      })
      .catch(() => {
        // Keep cached profile if backend is temporarily unreachable
      })
      .finally(() => {
        if (!cancelled) setIsCheckingSession(false);
      });

    return () => {
      cancelled = true;
    };
  }, [sessionToken, applySessionState]);

  const openAuthModal = useCallback((tab = 'login') => {
    setAuthModalInitialTab(tab);
    setIsAuthModalOpen(true);
  }, []);

  const closeAuthModal = useCallback(() => {
    setIsAuthModalOpen(false);
  }, []);

  const register = useCallback(async (payload) => {
    return authFetch('/api/v1/auth/register', {
      method: 'POST',
      body: payload,
    });
  }, []);

  const verifyOtp = useCallback(
    async ({ email, username, userId, code }) => {
      const res = await authFetch('/api/v1/auth/verify-code', {
        method: 'POST',
        body: { email, username, userId, code },
      });
      if (res?.sessionToken && res?.user) {
        applySessionState(res.sessionToken, res.user);
      }
      return res;
    },
    [applySessionState]
  );

  const resendOtp = useCallback(async ({ email, username, purpose = 'signup_verify' }) => {
    return authFetch('/api/v1/auth/resend-code', {
      method: 'POST',
      body: { email, username, purpose },
    });
  }, []);

  const login = useCallback(
    async ({ identifier, password }) => {
      const res = await authFetch('/api/v1/auth/login', {
        method: 'POST',
        body: { identifier, password },
      });
      if (res?.sessionToken && res?.user) {
        applySessionState(res.sessionToken, res.user);
      }
      return res;
    },
    [applySessionState]
  );

  const forgotPassword = useCallback(async ({ identifier }) => {
    return authFetch('/api/v1/auth/forgot-password', {
      method: 'POST',
      body: { identifier },
    });
  }, []);

  const resetPassword = useCallback(
    async ({ identifier, code, recoveryKey, newPassword }) => {
      const res = await authFetch('/api/v1/auth/reset-password', {
        method: 'POST',
        body: { identifier, code, recoveryKey, newPassword },
      });
      if (res?.sessionToken && res?.user) {
        applySessionState(res.sessionToken, res.user);
      }
      return res;
    },
    [applySessionState]
  );

  const logout = useCallback(async () => {
    try {
      if (sessionToken) {
        await authFetch('/api/v1/auth/logout', {
          method: 'POST',
          body: { sessionToken },
        });
      }
    } catch (_e) {
      // Proceed with local sign-out even if offline
    }
    applySessionState('', null);
  }, [sessionToken, applySessionState]);

  const claimGuestData = useCallback(async ({ clearGuest = false, adoptGuestBalance = false } = {}) => {
    const res = await authFetch('/api/v1/account/claim-guest-data', {
      method: 'POST',
      body: { clearGuest, adoptGuestBalance },
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('eclipvion:auth-changed'));
    }
    return res;
  }, []);

  const value = useMemo(
    () => ({
      user,
      sessionToken,
      isAuthenticated: Boolean(user && sessionToken),
      isCheckingSession,
      isAuthModalOpen,
      authModalInitialTab,
      openAuthModal,
      closeAuthModal,
      register,
      verifyOtp,
      resendOtp,
      login,
      forgotPassword,
      resetPassword,
      logout,
      claimGuestData,
    }),
    [
      user,
      sessionToken,
      isCheckingSession,
      isAuthModalOpen,
      authModalInitialTab,
      openAuthModal,
      closeAuthModal,
      register,
      verifyOtp,
      resendOtp,
      login,
      forgotPassword,
      resetPassword,
      logout,
      claimGuestData,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
