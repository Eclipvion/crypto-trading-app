/**
 * Price, 24h %, RSI & Volume Breakout Alert Manager Context (AlertsContext.js)
 *
 * Dual-Mode Architecture:
 *   - Persists alerts locally in `localStorage` ('eclipvion_alerts_v1')
 *   - Syncs CRUD with `/api/v1/alerts` and subscribes to WS `'alerts:events'` when Tier-0 Backend is active
 *   - Supports 1-click VAPID Web Push subscription (`/sw.js` + `/api/v1/alerts/push-subscribe`)
 *   - Standalone (`DIRECT`): evaluates price/24h% alerts on `tickersMap` ticks and 1h RSI/Breakout
 *     alerts via Top-100 screener cache / throttled `fetchAnalysis`
 *   - Plays optional synthesized Web Audio API chime (zero external audio files) and fires
 *     Browser `Notification` when granted (never spams permission prompt on initial load)
 */
import React, {
  createContext,
  useContext,
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback,
} from 'react';
import { useMarketStream } from './MarketStreamContext';
import { PROVIDER_CONFIG, buildBackendAuthHeaders } from '../services/providers/providerConfig';
import { backendAdapter } from '../services/providers/backendProvider';
import { getCachedScreenerIndicator } from '../services/screenerClient';

const ALERTS_STORAGE_KEY = 'eclipvion_alerts_v1';
const SOUND_STORAGE_KEY = 'eclipvion_alerts_sound_v1';
const PUSH_STORAGE_KEY = 'eclipvion_alerts_push_v1';

export const ALERT_CONDITION_META = {
  price_above: {
    label: 'Price Above ($)',
    shortLabel: 'Price ≥',
    isTechnical: false,
    defaultThreshold: null,
  },
  price_below: {
    label: 'Price Below ($)',
    shortLabel: 'Price ≤',
    isTechnical: false,
    defaultThreshold: null,
  },
  pct_rise: {
    label: '24h % Rise (≥ +X%)',
    shortLabel: '24h % ≥ +',
    isTechnical: false,
    defaultThreshold: 5,
  },
  pct_drop: {
    label: '24h % Drop (≤ -X%)',
    shortLabel: '24h % ≤ -',
    isTechnical: false,
    defaultThreshold: 5,
  },
  rsi_below: {
    label: '1h RSI(14) Oversold (≤ X)',
    shortLabel: '1h RSI ≤',
    isTechnical: true,
    defaultThreshold: 30,
  },
  rsi_above: {
    label: '1h RSI(14) Overbought (≥ X)',
    shortLabel: '1h RSI ≥',
    isTechnical: true,
    defaultThreshold: 70,
  },
  volume_breakout: {
    label: '1h Closed Vol ≥ 2x SMA20',
    shortLabel: '1h Vol Breakout',
    isTechnical: true,
    defaultThreshold: 2,
  },
};

const AlertsContext = createContext(null);

function makeAlertId() {
  return `alt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function fmtAlertPrice(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num === 0) return '0.00';
  const abs = Math.abs(num);
  if (abs >= 1000) {
    return num.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  if (abs >= 1) return num.toFixed(4).replace(/0+$/, '').replace(/\.$/, '.00');
  if (abs >= 0.01) return num.toFixed(6).replace(/0+$/, '');
  const leadingZeros = Math.max(0, Math.floor(-Math.log10(abs)));
  const prec = Math.min(leadingZeros + 4, 12);
  return num.toFixed(prec).replace(/0+$/, '');
}

export function formatAlertConditionSummary(alert) {
  if (!alert) return '';
  const type = alert.conditionType;
  const th = Number(alert.threshold);
  switch (type) {
    case 'price_above':
      return `Price ≥ $${fmtAlertPrice(th)}`;
    case 'price_below':
      return `Price ≤ $${fmtAlertPrice(th)}`;
    case 'pct_rise':
      return `24h Change ≥ +${Math.abs(th).toFixed(2)}%`;
    case 'pct_drop':
      return `24h Change ≤ -${Math.abs(th).toFixed(2)}%`;
    case 'rsi_below':
      return `${alert.timeframe || '1h'} RSI(14) ≤ ${th}`;
    case 'rsi_above':
      return `${alert.timeframe || '1h'} RSI(14) ≥ ${th}`;
    case 'volume_breakout':
      return `${alert.timeframe || '1h'} Closed Vol ≥ ${th > 0 ? th : 2}x SMA20`;
    default:
      return `${type} (${th})`;
  }
}

function normalizeAlertObj(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const symbol = String(raw.symbol || '').toUpperCase();
  const conditionType = String(raw.conditionType || raw.condition_type || 'price_above');
  if (!symbol || !ALERT_CONDITION_META[conditionType]) return null;

  const rawThresh = Number(raw.threshold);
  const threshold = Number.isFinite(rawThresh)
    ? rawThresh
    : ALERT_CONDITION_META[conditionType].defaultThreshold || 0;

  return {
    id: String(raw.id || makeAlertId()),
    symbol,
    conditionType,
    threshold,
    timeframe: String(raw.timeframe || '1h'),
    note: raw.note ? String(raw.note) : '',
    active: raw.active !== undefined ? Boolean(raw.active) : true,
    triggeredCount: Number(raw.triggeredCount ?? raw.triggered_count ?? 0) || 0,
    lastTriggeredAt: raw.lastTriggeredAt ?? raw.last_triggered_at ?? null,
    lastTriggerMessage: raw.lastTriggerMessage ?? raw.last_trigger_message ?? null,
    createdAt: raw.createdAt ?? raw.created_at ?? Date.now(),
    localOnly: Boolean(raw.localOnly),
  };
}

function loadSavedAlerts() {
  try {
    const raw = localStorage.getItem(ALERTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeAlertObj).filter(Boolean);
  } catch (e) {
    return [];
  }
}

function saveAlertsToStorage(list) {
  try {
    localStorage.setItem(ALERTS_STORAGE_KEY, JSON.stringify(list));
  } catch (e) {
    // ignore storage quota errors
  }
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

/**
 * Synthesized Web Audio API Two-Note Crystal Chime (Zero External MP3 Files)
 */
export function playSynthesizedAlertChime() {
  try {
    const AudioCtx =
      typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq, startOffset, duration) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.13, now + startOffset + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    playTone(880, 0, 0.18); // A5
    playTone(1318.51, 0.14, 0.28); // E6

    setTimeout(() => {
      try {
        ctx.close();
      } catch (e) {
        // ignore
      }
    }, 650);
  } catch (err) {
    // Browser autoplay blocked before user interaction — fail silently
  }
}

async function alertsBackendFetch(path, { method = 'GET', body } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7500);
  try {
    const res = await fetch(`${PROVIDER_CONFIG.backend.httpBase}${path}`, {
      method,
      signal: controller.signal,
      headers: buildBackendAuthHeaders({
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      }),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(json?.error?.message || json?.message || `HTTP ${res.status}`);
    }
    return json?.data && typeof json.data === 'object' && !json.alerts ? json.data : json;
  } finally {
    clearTimeout(timer);
  }
}

export function AlertsProvider({ children }) {
  const { tickersMap, activeProvider, fetchAnalysis } = useMarketStream();

  const [alerts, setAlerts] = useState(() => loadSavedAlerts());
  const [backendSynced, setBackendSynced] = useState(false);
  const [vapidPublicKey, setVapidPublicKey] = useState('');
  const [pushServerEnabled, setPushServerEnabled] = useState(false);
  const [runtimeNote, setRuntimeNote] = useState('');
  const [webPushSubscribed, setWebPushSubscribed] = useState(() => {
    try {
      return localStorage.getItem(PUSH_STORAGE_KEY) === 'true';
    } catch (e) {
      return false;
    }
  });
  const [soundEnabled, setSoundEnabled] = useState(() => {
    try {
      const v = localStorage.getItem(SOUND_STORAGE_KEY);
      return v === null ? true : v === 'true';
    } catch (e) {
      return true;
    }
  });
  const [notificationPermission, setNotificationPermission] = useState(() =>
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'
  );

  // Modal & Toast UI State
  const [isAlertsModalOpen, setIsAlertsModalOpen] = useState(false);
  const [modalInitialSymbol, setModalInitialSymbol] = useState(null);
  const [alertToastQueue, setAlertToastQueue] = useState([]);

  const alertsRef = useRef(alerts);
  const soundEnabledRef = useRef(soundEnabled);
  const tickersMapRef = useRef(tickersMap);
  const lastPriceEvalAtRef = useRef(0);
  const techEvalBusyRef = useRef(false);

  useEffect(() => {
    alertsRef.current = alerts;
    saveAlertsToStorage(alerts);
  }, [alerts]);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
    try {
      localStorage.setItem(SOUND_STORAGE_KEY, String(soundEnabled));
    } catch (e) {
      // ignore
    }
  }, [soundEnabled]);

  useEffect(() => {
    tickersMapRef.current = tickersMap;
  }, [tickersMap]);

  const isBackendProvider = useMemo(
    () => Boolean(activeProvider && String(activeProvider).toUpperCase().startsWith('BACKEND')),
    [activeProvider]
  );

  const pushAlertToast = useCallback((toast) => {
    if (!toast || !toast.message) return;
    setAlertToastQueue((prev) => [
      ...prev.slice(-5),
      {
        id: toast.id || makeAlertId(),
        symbol: toast.symbol || '',
        message: toast.message,
        severity: toast.severity || 'warning',
        timestamp: Date.now(),
      },
    ]);
  }, []);

  const dismissAlertToast = useCallback(() => {
    setAlertToastQueue((prev) => prev.slice(1));
  }, []);

  const fireTriggerEffects = useCallback(
    ({ symbol, message, tag }) => {
      pushAlertToast({
        symbol,
        message,
        severity: 'info',
      });

      if (soundEnabledRef.current) {
        playSynthesizedAlertChime();
      }

      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try {
          // eslint-disable-next-line no-new
          new Notification(`Eclipvion Alert • ${symbol}`, {
            body: message,
            icon: '/favicon.ico',
            tag: tag || `eclipvion_${symbol}_${Date.now()}`,
          });
        } catch (e) {
          // ignore notification error on mobile browsers requiring SW showNotification
        }
      }
    },
    [pushAlertToast]
  );

  const requestBrowserNotificationPermission = useCallback(async () => {
    if (typeof Notification === 'undefined') {
      setNotificationPermission('unsupported');
      return 'unsupported';
    }
    if (Notification.permission === 'granted') {
      setNotificationPermission('granted');
      return 'granted';
    }
    try {
      const perm = await Notification.requestPermission();
      setNotificationPermission(perm);
      return perm;
    } catch (e) {
      return Notification.permission;
    }
  }, []);

  // Hydrate & Sync with Backend `/api/v1/alerts` + Subscribe to `'alerts:events'`
  useEffect(() => {
    if (!isBackendProvider) {
      setBackendSynced(false);
      return undefined;
    }

    let cancelled = false;

    async function hydrateBackendAlerts() {
      try {
        const res = await alertsBackendFetch('/api/v1/alerts');
        if (cancelled) return;

        let serverAlerts = Array.isArray(res?.alerts)
          ? res.alerts.map(normalizeAlertObj).filter(Boolean)
          : [];

        // Push any localOnly alerts created while offline up to backend
        const localUnsynced = alertsRef.current.filter((a) => a.localOnly);
        if (localUnsynced.length > 0) {
          for (let i = 0; i < localUnsynced.length; i += 1) {
            const loc = localUnsynced[i];
            try {
              const created = await alertsBackendFetch('/api/v1/alerts', {
                method: 'POST',
                body: {
                  symbol: loc.symbol,
                  conditionType: loc.conditionType,
                  threshold: loc.threshold,
                  timeframe: loc.timeframe || '1h',
                  note: loc.note || '',
                  active: loc.active,
                },
              });
              if (created?.alert) {
                serverAlerts = [normalizeAlertObj(created.alert), ...serverAlerts].filter(Boolean);
              }
            } catch (e) {
              // keep local fallback if individual upload fails
            }
          }
        }

        if (cancelled) return;
        setAlerts(serverAlerts);
        setVapidPublicKey(res?.vapidPublicKey || '');
        setPushServerEnabled(Boolean(res?.pushEnabled || res?.vapidPublicKey));
        setRuntimeNote(res?.runtimeNote || '');
        setBackendSynced(true);
      } catch (err) {
        if (!cancelled) {
          setBackendSynced(false);
        }
      }
    }

    hydrateBackendAlerts();

    const handleAuthChanged = () => {
      hydrateBackendAlerts();
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('eclipvion:auth-changed', handleAuthChanged);
    }

    const unsubWs = backendAdapter.subscribeChannel('alerts:events', (msg) => {
      if (cancelled) return;
      const evtType = msg?.type || msg?.event || '';
      if (evtType !== 'alert:triggered' && !msg?.data?.alert) return;

      const payload = msg?.data || msg || {};
      const triggeredAlert = payload.alert ? normalizeAlertObj(payload.alert) : null;
      const symbol = triggeredAlert?.symbol || payload.symbol || 'MARKET';
      const message =
        payload.message ||
        `${symbol} triggered ${
          triggeredAlert ? formatAlertConditionSummary(triggeredAlert) : 'alert condition'
        }`;

      if (triggeredAlert) {
        setAlerts((prev) => {
          const exists = prev.some((a) => a.id === triggeredAlert.id);
          if (!exists) return [triggeredAlert, ...prev];
          return prev.map((a) =>
            a.id === triggeredAlert.id
              ? {
                  ...a,
                  ...triggeredAlert,
                  lastTriggerMessage: message,
                }
              : a
          );
        });
      }

      fireTriggerEffects({
        symbol,
        message,
        tag: `ws_alert_${triggeredAlert?.id || Date.now()}`,
      });
    });

    return () => {
      cancelled = true;
      if (typeof window !== 'undefined') {
        window.removeEventListener('eclipvion:auth-changed', handleAuthChanged);
      }
      unsubWs();
    };
  }, [isBackendProvider, fireTriggerEffects]);

  // Check existing PushSubscription if Service Worker already registered
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker
      .getRegistration('/sw.js')
      .then((reg) => (reg ? reg.pushManager.getSubscription() : null))
      .then((sub) => {
        if (sub) {
          setWebPushSubscribed(true);
        }
      })
      .catch(() => {});
  }, []);

  // Standalone In-Tab Evaluator: Price & 24h % Alerts on `tickersMap` updates
  useEffect(() => {
    if (backendSynced) return;
    if (!tickersMap || Object.keys(tickersMap).length === 0) return;

    const now = Date.now();
    if (now - lastPriceEvalAtRef.current < 850) return;
    lastPriceEvalAtRef.current = now;

    const currentAlerts = alertsRef.current;
    if (!currentAlerts.some((a) => a.active && !ALERT_CONDITION_META[a.conditionType]?.isTechnical)) {
      return;
    }

    const firedEffects = [];
    let mutated = false;

    const nextAlerts = currentAlerts.map((alert) => {
      if (!alert.active || ALERT_CONDITION_META[alert.conditionType]?.isTechnical) {
        return alert;
      }

      const live = tickersMap[alert.symbol];
      if (!live || !Number.isFinite(live.price) || live.price <= 0) return alert;

      const th = Number(alert.threshold);
      let triggered = false;
      let triggerDesc = '';

      if (alert.conditionType === 'price_above' && live.price >= th) {
        triggered = true;
        triggerDesc = `${alert.symbol} crossed above $${fmtAlertPrice(th)} (Live: $${fmtAlertPrice(
          live.price
        )})`;
      } else if (alert.conditionType === 'price_below' && live.price <= th) {
        triggered = true;
        triggerDesc = `${alert.symbol} dropped to $${fmtAlertPrice(
          live.price
        )} (Target ≤ $${fmtAlertPrice(th)})`;
      } else if (
        alert.conditionType === 'pct_rise' &&
        Number(live.priceChangePercent) >= Math.abs(th)
      ) {
        triggered = true;
        triggerDesc = `${alert.symbol} 24h gain reached +${Number(
          live.priceChangePercent
        ).toFixed(2)}% (Target ≥ +${Math.abs(th)}%)`;
      } else if (
        alert.conditionType === 'pct_drop' &&
        Number(live.priceChangePercent) <= -Math.abs(th)
      ) {
        triggered = true;
        triggerDesc = `${alert.symbol} 24h drop reached ${Number(
          live.priceChangePercent
        ).toFixed(2)}% (Target ≤ -${Math.abs(th)}%)`;
      }

      if (!triggered) return alert;

      mutated = true;
      const fullMsg = alert.note ? `${triggerDesc} — "${alert.note}"` : triggerDesc;
      firedEffects.push({
        symbol: alert.symbol,
        message: fullMsg,
        tag: `local_alert_${alert.id}_${now}`,
      });

      return {
        ...alert,
        active: false,
        triggeredCount: (alert.triggeredCount || 0) + 1,
        lastTriggeredAt: now,
        lastTriggerMessage: fullMsg,
      };
    });

    if (mutated) {
      setAlerts(nextAlerts);
      firedEffects.forEach((fx) => fireTriggerEffects(fx));
    }
  }, [tickersMap, backendSynced, fireTriggerEffects]);

  // Standalone In-Tab Evaluator: 1h RSI(14) & Volume Breakout Alerts (Polite 20s Loop)
  useEffect(() => {
    if (backendSynced) return undefined;

    const evalTechnicalAlerts = async () => {
      if (techEvalBusyRef.current) return;
      const activeTech = alertsRef.current.filter(
        (a) => a.active && ALERT_CONDITION_META[a.conditionType]?.isTechnical
      );
      if (activeTech.length === 0) return;

      techEvalBusyRef.current = true;
      try {
        let networkCalls = 0;
        const triggeredMap = new Map();

        for (let i = 0; i < activeTech.length; i += 1) {
          const alert = activeTech[i];
          const tf = alert.timeframe || '1h';
          let rsiVal = null;
          let isVolBreakout = false;
          let volRatio = null;

          if (tf === '1h') {
            const cached = getCachedScreenerIndicator(alert.symbol);
            if (
              cached &&
              cached.indicatorStatus === 'READY' &&
              Date.now() - cached.updatedAt < 50000
            ) {
              rsiVal = cached.rsi14;
              isVolBreakout = cached.volumeBreakout;
              volRatio = cached.volumeRatio;
            }
          }

          if (rsiVal === null && networkCalls < 2) {
            networkCalls += 1;
            try {
              const ta = await fetchAnalysis(alert.symbol, tf, false);
              if (ta) {
                rsiVal = Number.isFinite(ta.rsi14) ? ta.rsi14 : null;
                const rawVb = ta.volumeBreakout;
                isVolBreakout =
                  typeof rawVb === 'object' && rawVb !== null
                    ? Boolean(rawVb.isBreakout)
                    : Boolean(rawVb);
                if (
                  typeof rawVb === 'object' &&
                  rawVb !== null &&
                  Number.isFinite(Number(rawVb.ratio))
                ) {
                  volRatio = Number(rawVb.ratio);
                }
              }
            } catch (e) {
              // ignore transient kline fetch error
            }
          }

          const th = Number(alert.threshold);
          if (alert.conditionType === 'rsi_below' && rsiVal !== null && rsiVal <= th) {
            const desc = `${alert.symbol} ${tf} RSI(14) hit ${rsiVal.toFixed(1)} (≤ ${th})`;
            triggeredMap.set(alert.id, alert.note ? `${desc} — "${alert.note}"` : desc);
          } else if (alert.conditionType === 'rsi_above' && rsiVal !== null && rsiVal >= th) {
            const desc = `${alert.symbol} ${tf} RSI(14) hit ${rsiVal.toFixed(1)} (≥ ${th})`;
            triggeredMap.set(alert.id, alert.note ? `${desc} — "${alert.note}"` : desc);
          } else if (
            alert.conditionType === 'volume_breakout' &&
            (isVolBreakout || (volRatio !== null && volRatio >= (th > 0 ? th : 2)))
          ) {
            const ratioTxt = volRatio ? ` (${volRatio.toFixed(2)}x SMA20)` : ' (≥ 2x SMA20)';
            const desc = `${alert.symbol} ${tf} Closed Volume Breakout detected${ratioTxt}`;
            triggeredMap.set(alert.id, alert.note ? `${desc} — "${alert.note}"` : desc);
          }
        }

        if (triggeredMap.size > 0) {
          const now = Date.now();
          setAlerts((prev) =>
            prev.map((a) => {
              if (!triggeredMap.has(a.id)) return a;
              return {
                ...a,
                active: false,
                triggeredCount: (a.triggeredCount || 0) + 1,
                lastTriggeredAt: now,
                lastTriggerMessage: triggeredMap.get(a.id),
              };
            })
          );

          triggeredMap.forEach((msg, id) => {
            const found = activeTech.find((x) => x.id === id);
            fireTriggerEffects({
              symbol: found?.symbol || 'MARKET',
              message: msg,
              tag: `tech_alert_${id}_${now}`,
            });
          });
        }
      } finally {
        techEvalBusyRef.current = false;
      }
    };

    const initialTimer = setTimeout(evalTechnicalAlerts, 3500);
    const interval = setInterval(evalTechnicalAlerts, 20000);
    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, [backendSynced, fetchAnalysis, fireTriggerEffects]);

  // ─── CRUD Actions ────────────────────────────────────────────────────────────

  const createAlert = useCallback(
    async ({ symbol, conditionType, threshold, timeframe = '1h', note = '' }) => {
      const cleanSym = String(symbol || '').toUpperCase();
      if (!cleanSym || !ALERT_CONDITION_META[conditionType]) {
        throw new Error('Select a valid coin and alert condition');
      }

      const numThreshold =
        conditionType === 'volume_breakout'
          ? Number(threshold) > 0
            ? Number(threshold)
            : 2
          : Number(threshold);

      if (!Number.isFinite(numThreshold) || (conditionType.startsWith('price_') && numThreshold <= 0)) {
        throw new Error('Enter a valid numeric threshold');
      }

      // Politely request browser Notification permission on user's first alert creation gesture
      if (
        typeof Notification !== 'undefined' &&
        Notification.permission === 'default' &&
        alertsRef.current.length === 0
      ) {
        requestBrowserNotificationPermission().catch(() => {});
      }

      if (backendSynced) {
        try {
          const res = await alertsBackendFetch('/api/v1/alerts', {
            method: 'POST',
            body: {
              symbol: cleanSym,
              conditionType,
              threshold: numThreshold,
              timeframe,
              note: String(note || '').trim(),
              active: true,
            },
          });
          const created = normalizeAlertObj(res?.alert || res);
          if (created) {
            setAlerts((prev) => [created, ...prev.filter((a) => a.id !== created.id)]);
            return created;
          }
        } catch (err) {
          // Fall through to local persistence if backend call fails
        }
      }

      const localAlert = normalizeAlertObj({
        id: makeAlertId(),
        symbol: cleanSym,
        conditionType,
        threshold: numThreshold,
        timeframe,
        note: String(note || '').trim(),
        active: true,
        triggeredCount: 0,
        createdAt: Date.now(),
        localOnly: true,
      });

      setAlerts((prev) => [localAlert, ...prev]);
      return localAlert;
    },
    [backendSynced, requestBrowserNotificationPermission]
  );

  const updateAlert = useCallback(
    async (alertId, patch) => {
      if (!alertId) return null;

      if (backendSynced) {
        try {
          const res = await alertsBackendFetch(`/api/v1/alerts/${encodeURIComponent(alertId)}`, {
            method: 'PATCH',
            body: patch,
          });
          const updated = normalizeAlertObj(res?.alert || res);
          if (updated) {
            setAlerts((prev) => prev.map((a) => (a.id === alertId ? { ...a, ...updated } : a)));
            return updated;
          }
        } catch (err) {
          // Apply locally below
        }
      }

      let updatedLocal = null;
      setAlerts((prev) =>
        prev.map((a) => {
          if (a.id !== alertId) return a;
          updatedLocal = { ...a, ...patch };
          return updatedLocal;
        })
      );
      return updatedLocal;
    },
    [backendSynced]
  );

  const deleteAlert = useCallback(
    async (alertId) => {
      if (!alertId) return;
      if (backendSynced) {
        try {
          await alertsBackendFetch(`/api/v1/alerts/${encodeURIComponent(alertId)}`, {
            method: 'DELETE',
          });
        } catch (err) {
          // Proceed with local removal
        }
      }
      setAlerts((prev) => prev.filter((a) => a.id !== alertId));
    },
    [backendSynced]
  );

  const enableClosedTabWebPush = useCallback(async () => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) {
      throw new Error('Web Push is not supported in this browser.');
    }
    if (!isBackendProvider) {
      throw new Error('Start the local Tier-0 Backend server to enable closed-tab VAPID Web Push.');
    }

    const perm = await requestBrowserNotificationPermission();
    if (perm !== 'granted') {
      throw new Error('Browser notification permission was denied.');
    }

    let pubKey = vapidPublicKey;
    if (!pubKey) {
      const keyRes = await alertsBackendFetch('/api/v1/alerts/vapid-public-key');
      pubKey = keyRes?.vapidPublicKey || '';
      if (pubKey) setVapidPublicKey(pubKey);
      if (keyRes?.runtimeNote) setRuntimeNote(keyRes.runtimeNote);
    }

    if (!pubKey) {
      throw new Error('VAPID public key unavailable from backend server.');
    }

    const registration = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;

    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(pubKey),
      });
    }

    await alertsBackendFetch('/api/v1/alerts/push-subscribe', {
      method: 'POST',
      body: {
        subscription: subscription.toJSON ? subscription.toJSON() : subscription,
      },
    });

    setWebPushSubscribed(true);
    try {
      localStorage.setItem(PUSH_STORAGE_KEY, 'true');
    } catch (e) {
      // ignore
    }

    pushAlertToast({
      symbol: 'WEB PUSH',
      severity: 'success',
      message: 'Closed-tab VAPID Web Push notifications enabled with local backend!',
    });

    return true;
  }, [isBackendProvider, vapidPublicKey, requestBrowserNotificationPermission, pushAlertToast]);

  const openAlertsModal = useCallback((symbol = null) => {
    if (symbol && typeof symbol === 'string') {
      setModalInitialSymbol(symbol.toUpperCase());
    } else {
      setModalInitialSymbol(null);
    }
    setIsAlertsModalOpen(true);
  }, []);

  const closeAlertsModal = useCallback(() => {
    setIsAlertsModalOpen(false);
  }, []);

  const activeAlertsCount = useMemo(
    () => alerts.filter((a) => a.active).length,
    [alerts]
  );

  const activeAlertToast = alertToastQueue.length > 0 ? alertToastQueue[0] : null;

  const value = useMemo(
    () => ({
      alerts,
      activeAlertsCount,
      isBackendOnline: backendSynced && isBackendProvider,
      pushServerEnabled,
      vapidPublicKey,
      runtimeNote,
      webPushSubscribed,
      soundEnabled,
      setSoundEnabled,
      notificationPermission,
      requestBrowserNotificationPermission,
      enableClosedTabWebPush,
      createAlert,
      updateAlert,
      deleteAlert,
      isAlertsModalOpen,
      modalInitialSymbol,
      openAlertsModal,
      closeAlertsModal,
      activeAlertToast,
      dismissAlertToast,
      testChime: playSynthesizedAlertChime,
    }),
    [
      alerts,
      activeAlertsCount,
      backendSynced,
      isBackendProvider,
      pushServerEnabled,
      vapidPublicKey,
      runtimeNote,
      webPushSubscribed,
      soundEnabled,
      notificationPermission,
      requestBrowserNotificationPermission,
      enableClosedTabWebPush,
      createAlert,
      updateAlert,
      deleteAlert,
      isAlertsModalOpen,
      modalInitialSymbol,
      openAlertsModal,
      closeAlertsModal,
      activeAlertToast,
      dismissAlertToast,
    ]
  );

  return <AlertsContext.Provider value={value}>{children}</AlertsContext.Provider>;
}

export function useAlerts() {
  const ctx = useContext(AlertsContext);
  if (!ctx) {
    throw new Error('useAlerts must be used within an AlertsProvider');
  }
  return ctx;
}
