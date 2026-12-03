/**
 * High-Frequency External Market Ticker Store (marketTickerStore.js)
 *
 * Decouples 300ms WebSocket ticker bursts from global React Context re-renders
 * using React 19 `useSyncExternalStore` with fine-grained per-symbol and
 * throttled macro/carousel selectors. Zero external dependencies ($0 custom).
 */
import { useSyncExternalStore, useCallback, useRef } from 'react';

let currentTickersMap = {};
let currentTickersList = [];
let currentUpdatedAt = null;
let cachedMacro = {
  computedAt: 0,
  totalQuoteVol: 0,
  advancers: 0,
  decliners: 0,
  advPct: null,
  decPct: null,
  btcSharePct: null,
  hasData: false,
};

const globalListeners = new Set();
const symbolListeners = new Map(); // symbol -> Set<fn>
let macroListeners = new Set();
let lastMacroNotifyAt = 0;

function notifySet(set) {
  if (!set || set.size === 0) return;
  set.forEach((fn) => {
    try {
      fn();
    } catch (_e) {
      // ignore subscriber error
    }
  });
}

function recomputeMacro(map, list, now) {
  if (!list || list.length === 0) {
    cachedMacro = {
      computedAt: now,
      totalQuoteVol: 0,
      advancers: 0,
      decliners: 0,
      advPct: null,
      decPct: null,
      btcSharePct: null,
      hasData: false,
    };
    return;
  }

  let totalQuoteVol = 0;
  let advancers = 0;
  let decliners = 0;

  for (let i = 0; i < list.length; i += 1) {
    const t = list[i];
    if (Number.isFinite(t.quoteVolume) && t.quoteVolume > 0) {
      totalQuoteVol += t.quoteVolume;
    }
    if (t.priceChangePercent > 0) advancers += 1;
    else if (t.priceChangePercent < 0) decliners += 1;
  }

  const totalDirectional = advancers + decliners;
  const advPct = totalDirectional > 0 ? Math.round((advancers / totalDirectional) * 100) : null;
  const decPct = advPct !== null ? 100 - advPct : null;
  const btcQuoteVol = map.BTCUSDT?.quoteVolume;
  const btcSharePct =
    Number.isFinite(btcQuoteVol) && totalQuoteVol > 0
      ? Number(((btcQuoteVol / totalQuoteVol) * 100).toFixed(1))
      : null;

  cachedMacro = {
    computedAt: now,
    totalQuoteVol,
    advancers,
    decliners,
    advPct,
    decPct,
    btcSharePct,
    hasData: true,
  };
}

export const marketTickerStore = {
  hydrate(initialMap = {}) {
    currentTickersMap = initialMap || {};
    currentTickersList = Object.values(currentTickersMap);
    recomputeMacro(currentTickersMap, currentTickersList, Date.now());
  },

  applyBatch(updates, replaceAll = false) {
    if (!Array.isArray(updates) || updates.length === 0) return currentTickersMap;

    const next = replaceAll ? {} : { ...currentTickersMap };
    const changedSymbols = [];

    for (let i = 0; i < updates.length; i += 1) {
      const inc = updates[i];
      if (!inc || !inc.symbol) continue;
      const prevItem = currentTickersMap[inc.symbol];
      const merged = {
        ...prevItem,
        ...inc,
        count:
          inc.count !== null && inc.count !== undefined
            ? inc.count
            : prevItem?.count ?? null,
      };
      next[inc.symbol] = merged;
      if (
        !prevItem ||
        prevItem.price !== merged.price ||
        prevItem.priceChangePercent !== merged.priceChangePercent ||
        prevItem.quoteVolume !== merged.quoteVolume
      ) {
        changedSymbols.push(inc.symbol);
      }
    }

    currentTickersMap = next;
    currentTickersList = Object.values(next);
    const now = Date.now();
    currentUpdatedAt = now;

    // Notify only components watching the specific symbols that actually changed
    for (let i = 0; i < changedSymbols.length; i += 1) {
      const listeners = symbolListeners.get(changedSymbols[i]);
      if (listeners) notifySet(listeners);
    }

    // Throttle macro summary recomputation & header notifications to 1500ms
    if (!cachedMacro.hasData || now - lastMacroNotifyAt >= 1500) {
      lastMacroNotifyAt = now;
      recomputeMacro(currentTickersMap, currentTickersList, now);
      notifySet(macroListeners);
    }

    notifySet(globalListeners);
    return currentTickersMap;
  },

  getMap() {
    return currentTickersMap;
  },

  getList() {
    return currentTickersList;
  },

  getUpdatedAt() {
    return currentUpdatedAt;
  },

  getCoin(symbol) {
    if (!symbol) return null;
    return currentTickersMap[String(symbol).toUpperCase()] || null;
  },

  getMacro() {
    return cachedMacro;
  },

  subscribeAll(listener) {
    globalListeners.add(listener);
    return () => globalListeners.delete(listener);
  },

  subscribeSymbol(symbol, listener) {
    const norm = String(symbol || '').toUpperCase();
    if (!norm) return () => {};
    let set = symbolListeners.get(norm);
    if (!set) {
      set = new Set();
      symbolListeners.set(norm, set);
    }
    set.add(listener);
    return () => {
      const cur = symbolListeners.get(norm);
      if (!cur) return;
      cur.delete(listener);
      if (cur.size === 0) symbolListeners.delete(norm);
    };
  },

  subscribeMacro(listener) {
    macroListeners.add(listener);
    return () => macroListeners.delete(listener);
  },
};

/**
 * Subscribe to a single coin's live ticker without re-rendering when other coins tick.
 */
export function useCoinTicker(symbol) {
  const norm = String(symbol || '').toUpperCase();
  const subscribe = useCallback(
    (onStoreChange) => marketTickerStore.subscribeSymbol(norm, onStoreChange),
    [norm]
  );
  const getSnapshot = useCallback(() => marketTickerStore.getCoin(norm), [norm]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * Subscribe to throttled (1.5s) exchange macro metrics for the top AppBar.
 */
export function useThrottledMacro() {
  return useSyncExternalStore(
    marketTickerStore.subscribeMacro,
    marketTickerStore.getMacro,
    marketTickerStore.getMacro
  );
}

/**
 * Subscribe to a small fixed set of symbols (e.g. top carousel bases) throttled to 900ms.
 */
export function useCarouselTickers(bases) {
  const cacheRef = useRef({ ts: 0, key: '', items: [] });

  const getSnapshot = useCallback(() => {
    const now = Date.now();
    const map = marketTickerStore.getMap();
    const sig = bases
      .map((b) => {
        const t = map[`${b}USDT`];
        return t ? `${b}:${t.price}:${t.priceChangePercent}` : `${b}:null`;
      })
      .join('|');

    if (cacheRef.current.key === sig) {
      return cacheRef.current.items;
    }
    if (cacheRef.current.items.length > 0 && now - cacheRef.current.ts < 900) {
      return cacheRef.current.items;
    }

    const items = bases.map((base) => {
      const symbol = `${base}USDT`;
      const live = map[symbol];
      return {
        symbol,
        name: base,
        price: live ? live.price : null,
        change: live ? live.priceChangePercent : null,
      };
    });
    cacheRef.current = { ts: now, key: sig, items };
    return items;
  }, [bases]);

  return useSyncExternalStore(marketTickerStore.subscribeAll, getSnapshot, getSnapshot);
}
