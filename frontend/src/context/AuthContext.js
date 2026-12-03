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
  purgeLegacyWebCache,
} from '../services/providers/providerConfig';
import { backendAdapter } from '../services/providers/backendProvider';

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
      cache: 'no-store',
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
  // Purge any old localStorage / IndexedDB web cache on mount — session token lives ONLY in tab sessionStorage
  useEffect(() => {
    purgeLegacyWebCache();
  }, []);

  const [sessionToken, setSessionToken] = useState(() => {
    try {
      if (typeof sessionStorage !== 'undefined') {
        return (sessionStorage.getItem(USER_SESSION_STORAGE_KEY) || '').trim();
      }
    } catch (_e) {}
    return '';
  });

  // User profile is NEVER cached in browser storage — always hydrated live from Backend SQLite DB
  const [user, setUser] = useState(null);
  const [isCheckingSession, setIsCheckingSession] = useState(Boolean(sessionToken));
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [authModalInitialTab, setAuthModalInitialTab] = useState('login');

  const applySessionState = useCallback((nextToken, nextUser) => {
    const cleanToken = nextToken ? String(nextToken).trim() : '';
    try {
      if (typeof sessionStorage !== 'undefined') {
        if (cleanToken) {
          sessionStorage.setItem(USER_SESSION_STORAGE_KEY, cleanToken);
        } else {
          sessionStorage.removeItem(USER_SESSION_STORAGE_KEY);
        }
      }
    } catch (_e) {}

    setSessionToken(cleanToken);
    setUser(nextUser || null);
    backendAdapter.authenticateSession(cleanToken);

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('eclipvion:auth-changed'));
    }
  }, []);

  // Validate active tab session token against Backend SQLite DB (/api/v1/auth/me)
  useEffect(() => {
    if (!sessionToken) {
      setUser(null);
      setIsCheckingSession(false);
      return undefined;
    }

    let cancelled = false;
    setIsCheckingSession(true);
    authFetch('/api/v1/auth/me', { sessionTokenOverride: sessionToken })
      .then((res) => {
        if (cancelled) return;
        if (res?.authenticated && res?.user) {
          setUser(res.user);
          backendAdapter.authenticateSession(sessionToken);
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new Event('eclipvion:auth-changed'));
          }
        } else {
          applySessionState('', null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          applySessionState('', null);
        }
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
      // Proceed with session cleanup
    }
    applySessionState('', null);
  }, [sessionToken, applySessionState]);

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
