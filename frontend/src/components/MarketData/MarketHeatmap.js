/**
 * Pure Responsive Squarified Volume Treemap Heatmap (MarketHeatmap.js)
 * - Tile area strictly proportional to real 24h USDT `quoteVolume` (never faked Market Cap)
 * - Color scale toggleable between Real `1h %` (from 1h klines/screener; pending tiles shown in neutral slate) and `24h %`
 * - Sector filter chips via `coinCategories.json`
 * - Hover readout / floating tooltip + click-to-select coin + Data Source & Last Updated footer
 */
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { SCREENER_SECTORS } from '../../services/screenerClient';

const MAX_TREEMAP_TILES = 48;

function fmtCompactVol(n) {
  const num = Number(n);
  if (!Number.isFinite(num) || num <= 0) return '—';
  if (num >= 1e9) return `$${(num / 1e9).toFixed(2)}B`;
  if (num >= 1e6) return `$${(num / 1e6).toFixed(1)}M`;
  if (num >= 1e3) return `$${(num / 1e3).toFixed(0)}K`;
  return `$${num.toFixed(0)}`;
}

function fmtSmartTilePrice(n) {
  const num = Number(n);
  if (!Number.isFinite(num) || num <= 0) return '0.00';
  if (num >= 1000) {
    return num.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  if (num >= 10) return num.toFixed(2);
  if (num >= 1) return num.toFixed(4);
  if (num >= 0.01) return num.toFixed(5);
  const leadingZeros = Math.max(0, Math.floor(-Math.log10(num)));
  const prec = Math.min(leadingZeros + 4, 12);
  return num.toFixed(prec).replace(/0+$/, '');
}

/**
 * Bruls–Huizing–van Wijk Squarified Treemap Layout
 */
function worstRatio(row, sideLen) {
  if (!row.length || sideLen <= 0) return Infinity;
  let sum = 0;
  let minA = Infinity;
  let maxA = -Infinity;
  for (let i = 0; i < row.length; i += 1) {
    const a = row[i].scaledArea;
    sum += a;
    if (a < minA) minA = a;
    if (a > maxA) maxA = a;
  }
  if (sum <= 0 || minA <= 0) return Infinity;
  const s2 = sum * sum;
  const w2 = sideLen * sideLen;
  return Math.max((w2 * maxA) / s2, s2 / (w2 * minA));
}

function computeSquarifiedTreemap(items, width, height) {
  if (!Array.isArray(items) || items.length === 0 || width <= 0 || height <= 0) {
    return [];
  }

  const valid = items
    .map((coin) => ({
      coin,
      weight: Math.max(0, Number(coin.quoteVolume ?? coin.volume ?? 0)),
    }))
    .filter((d) => d.weight > 0)
    .sort((a, b) => b.weight - a.weight);

  if (valid.length === 0) return [];

  const totalWeight = valid.reduce((acc, d) => acc + d.weight, 0);
  const totalArea = width * height;
  if (totalWeight <= 0 || totalArea <= 0) return [];

  const nodes = valid.map((d) => ({
    coin: d.coin,
    scaledArea: (d.weight / totalWeight) * totalArea,
  }));

  const rectangles = [];
  let rect = { x: 0, y: 0, w: width, h: height };

  const layoutRow = (row) => {
    const rowArea = row.reduce((acc, n) => acc + n.scaledArea, 0);
    if (rowArea <= 0 || rect.w <= 0 || rect.h <= 0) return;

    const horizontalSplit = rect.w >= rect.h;
    if (horizontalSplit) {
      // Stack vertically along left edge of `rect`
      const stripWidth = Math.min(rect.w, rowArea / rect.h);
      let curY = rect.y;
      for (let i = 0; i < row.length; i += 1) {
        const itemH = i === row.length - 1 ? rect.y + rect.h - curY : row[i].scaledArea / stripWidth;
        rectangles.push({
          x: rect.x,
          y: curY,
          w: Math.max(0, stripWidth),
          h: Math.max(0, itemH),
          coin: row[i].coin,
        });
        curY += itemH;
      }
      rect = {
        x: rect.x + stripWidth,
        y: rect.y,
        w: Math.max(0, rect.w - stripWidth),
        h: rect.h,
      };
    } else {
      // Stack horizontally along top edge of `rect`
      const stripHeight = Math.min(rect.h, rowArea / rect.w);
      let curX = rect.x;
      for (let i = 0; i < row.length; i += 1) {
        const itemW = i === row.length - 1 ? rect.x + rect.w - curX : row[i].scaledArea / stripHeight;
        rectangles.push({
          x: curX,
          y: rect.y,
          w: Math.max(0, itemW),
          h: Math.max(0, stripHeight),
          coin: row[i].coin,
        });
        curX += itemW;
      }
      rect = {
        x: rect.x,
        y: rect.y + stripHeight,
        w: rect.w,
        h: Math.max(0, rect.h - stripHeight),
      };
    }
  };

  let currentRow = [];
  for (let i = 0; i < nodes.length; i += 1) {
    const candidate = nodes[i];
    if (currentRow.length === 0) {
      currentRow.push(candidate);
      continue;
    }
    const shortSide = Math.max(1, Math.min(rect.w, rect.h));
    const curWorst = worstRatio(currentRow, shortSide);
    const nextWorst = worstRatio([...currentRow, candidate], shortSide);
    if (nextWorst <= curWorst) {
      currentRow.push(candidate);
    } else {
      layoutRow(currentRow);
      currentRow = [candidate];
    }
  }

  if (currentRow.length > 0) {
    layoutRow(currentRow);
  }

  return rectangles;
}

function getTileColorStyle(pctValue, is1hMode, indicatorStatus) {
  if (is1hMode && (pctValue === null || pctValue === undefined || !Number.isFinite(pctValue))) {
    return {
      bg: 'rgba(26, 34, 52, 0.92)',
      border: 'rgba(148, 163, 184, 0.25)',
      textColor: '#cbd5e1',
      pendingText: indicatorStatus === 'OUTSIDE_TOP_100' ? 'Outside Top-100' : '1h Loading…',
    };
  }

  const val = Number(pctValue) || 0;
  const maxClamp = is1hMode ? 3.5 : 9.0;
  const intensity = Math.min(1, Math.abs(val) / maxClamp);

  if (Math.abs(val) < 0.08) {
    return {
      bg: '#1c2333',
      border: 'rgba(255, 255, 255, 0.12)',
      textColor: '#e2e8f0',
      pendingText: null,
    };
  }

  if (val > 0) {
    const r = Math.round(14 - intensity * 10);
    const g = Math.round(62 + intensity * 124);
    const b = Math.round(46 + intensity * 38);
    return {
      bg: `rgb(${r}, ${g}, ${b})`,
      border: `rgba(0, 230, 118, ${(0.22 + intensity * 0.45).toFixed(2)})`,
      textColor: '#f8fafc',
      pendingText: null,
    };
  }

  const r = Math.round(74 + intensity * 136);
  const g = Math.round(24 - intensity * 10);
  const b = Math.round(32 - intensity * 12);
  return {
    bg: `rgb(${r}, ${g}, ${b})`,
    border: `rgba(255, 61, 0, ${(0.22 + intensity * 0.45).toFixed(2)})`,
    textColor: '#f8fafc',
    pendingText: null,
  };
}

function MarketHeatmap({
  items = [],
  activeSymbol,
  onSelectCoin,
  selectedSector = 'All',
  onSelectSector,
  sourceLabel = 'LIVE',
  updatedAt = null,
  readyCount = 0,
  topScopeCount = 100,
}) {
  const [colorMode, setColorMode] = useState('24h'); // '24h' | '1h'
  const [hoveredCoin, setHoveredCoin] = useState(null);
  const [pointerPos, setPointerPos] = useState({ x: 0, y: 0 });
  const containerRef = useRef(null);
  const [dims, setDims] = useState({ width: 820, height: 460 });

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 40 && rect.height > 40) {
        setDims({
          width: Math.floor(rect.width),
          height: Math.floor(rect.height),
        });
      }
    };

    updateSize();
    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(() => updateSize());
      observer.observe(el);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', updateSize);
    return () => window.removeEventListener('resize', updateSize);
  }, []);

  const heatmapCoins = useMemo(() => {
    const filtered =
      selectedSector && selectedSector !== 'All'
        ? items.filter((c) => c.category === selectedSector)
        : items;

    return [...filtered]
      .filter((c) => (Number(c.quoteVolume) || 0) > 0)
      .sort((a, b) => (Number(b.quoteVolume) || 0) - (Number(a.quoteVolume) || 0))
      .slice(0, MAX_TREEMAP_TILES);
  }, [items, selectedSector]);

  const tiles = useMemo(
    () => computeSquarifiedTreemap(heatmapCoins, dims.width, dims.height),
    [heatmapCoins, dims.width, dims.height]
  );

  const formattedUpdated = updatedAt
    ? new Date(updatedAt).toLocaleTimeString()
    : 'Live';

  const handleMouseMove = (e) => {
    if (!containerRef.current) return;
    const bounds = containerRef.current.getBoundingClientRect();
    setPointerPos({
      x: e.clientX - bounds.left,
      y: e.clientY - bounds.top,
    });
  };

  return (
    <div className="md-heatmap-shell">
      {/* Top Controls: Color Mode Toggle + Sector Quick Strip */}
      <div className="md-heatmap-toolbar">
        <div className="md-heatmap-mode-group">
          <span className="md-heatmap-lbl">Color By:</span>
          <button
            type="button"
            className={`md-hm-toggle ${colorMode === '24h' ? 'active' : ''}`}
            onClick={() => setColorMode('24h')}
          >
            24h %
          </button>
          <button
            type="button"
            className={`md-hm-toggle ${colorMode === '1h' ? 'active' : ''}`}
            onClick={() => setColorMode('1h')}
            title="Real 1h % change derived from 1h exchange candles (Top-100 volume pairs)"
          >
            Real 1h % {colorMode === '1h' && readyCount < topScopeCount ? `(${readyCount}/${topScopeCount})` : ''}
          </button>
        </div>

        {onSelectSector && (
          <div className="md-heatmap-sectors">
            {SCREENER_SECTORS.map((sec) => (
              <button
                key={sec}
                type="button"
                className={`md-hm-sec-chip ${selectedSector === sec ? 'active' : ''}`}
                onClick={() => onSelectSector(sec)}
              >
                {sec}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Responsive Squarified SVG Treemap Canvas */}
      <div
        ref={containerRef}
        className="md-heatmap-canvas"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoveredCoin(null)}
      >
        {tiles.length === 0 ? (
          <div className="md-heatmap-empty">
            No matching pairs with active 24h USDT volume in this filter.
          </div>
        ) : (
          <svg
            width={dims.width}
            height={dims.height}
            viewBox={`0 0 ${dims.width} ${dims.height}`}
            style={{ display: 'block', width: '100%', height: '100%' }}
          >
            {tiles.map((t) => {
              const { coin } = t;
              const pad = 1.5;
              const w = Math.max(0, t.w - pad * 2);
              const h = Math.max(0, t.h - pad * 2);
              if (w < 2 || h < 2) return null;

              const isSelected = activeSymbol === coin.symbol;
              const isHovered = hoveredCoin?.symbol === coin.symbol;
              const metricVal = colorMode === '1h' ? coin.change1hPct : coin.priceChangePercent;
              const style = getTileColorStyle(metricVal, colorMode === '1h', coin.indicatorStatus);

              const pctLabel =
                style.pendingText ||
                `${Number(metricVal) >= 0 ? '+' : ''}${Number(metricVal || 0).toFixed(2)}%`;

              const showLarge = w >= 94 && h >= 68;
              const showMedium = !showLarge && w >= 54 && h >= 38;
              const showSmall = !showLarge && !showMedium && w >= 32 && h >= 20;

              return (
                <g
                  key={coin.symbol}
                  transform={`translate(${(t.x + pad).toFixed(1)}, ${(t.y + pad).toFixed(1)})`}
                  onClick={() => onSelectCoin && onSelectCoin(coin)}
                  onMouseEnter={() => setHoveredCoin(coin)}
                  style={{ cursor: 'pointer' }}
                >
                  <rect
                    width={w}
                    height={h}
                    rx={4}
                    ry={4}
                    fill={style.bg}
                    stroke={
                      isSelected
                        ? '#00e5ff'
                        : isHovered
                        ? '#ffffff'
                        : style.border
                    }
                    strokeWidth={isSelected ? 2.2 : isHovered ? 1.5 : 1}
                  />

                  {showLarge && (
                    <>
                      <text
                        x={w / 2}
                        y={h / 2 - 14}
                        textAnchor="middle"
                        fill="#ffffff"
                        fontSize={Math.min(16, Math.max(11, Math.floor(w / 7.5)))}
                        fontWeight="800"
                        fontFamily="'Space Grotesk', sans-serif"
                      >
                        {coin.baseAsset}
                      </text>
                      <text
                        x={w / 2}
                        y={h / 2 + 2}
                        textAnchor="middle"
                        fill="rgba(248, 250, 252, 0.92)"
                        fontSize="10.5"
                        fontWeight="600"
                        fontFamily="'JetBrains Mono', monospace"
                      >
                        ${fmtSmartTilePrice(coin.price)}
                      </text>
                      <text
                        x={w / 2}
                        y={h / 2 + 17}
                        textAnchor="middle"
                        fill={style.textColor}
                        fontSize={style.pendingText ? '9.5' : '11'}
                        fontWeight="800"
                        fontFamily="'JetBrains Mono', monospace"
                      >
                        {pctLabel}
                      </text>
                      {h >= 86 && (
                        <text
                          x={w / 2}
                          y={h / 2 + 31}
                          textAnchor="middle"
                          fill="rgba(226, 232, 240, 0.72)"
                          fontSize="9.5"
                          fontFamily="'Space Grotesk', sans-serif"
                        >
                          Vol {fmtCompactVol(coin.quoteVolume)}
                        </text>
                      )}
                    </>
                  )}

                  {showMedium && (
                    <>
                      <text
                        x={w / 2}
                        y={h / 2 - 3}
                        textAnchor="middle"
                        fill="#ffffff"
                        fontSize="11"
                        fontWeight="800"
                        fontFamily="'Space Grotesk', sans-serif"
                      >
                        {coin.baseAsset}
                      </text>
                      <text
                        x={w / 2}
                        y={h / 2 + 11}
                        textAnchor="middle"
                        fill={style.textColor}
                        fontSize={style.pendingText ? '8.5' : '9.5'}
                        fontWeight="700"
                        fontFamily="'JetBrains Mono', monospace"
                      >
                        {style.pendingText ? '1h…' : pctLabel}
                      </text>
                    </>
                  )}

                  {showSmall && (
                    <text
                      x={w / 2}
                      y={h / 2 + 3.5}
                      textAnchor="middle"
                      fill="#ffffff"
                      fontSize="9"
                      fontWeight="700"
                      fontFamily="'Space Grotesk', sans-serif"
                    >
                      {coin.baseAsset.slice(0, 5)}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        )}

        {/* Floating Rich Hover Tooltip */}
        {hoveredCoin && (
          <div
            className="md-heatmap-tooltip"
            style={{
              left: `${Math.min(Math.max(10, pointerPos.x + 14), Math.max(10, dims.width - 215))}px`,
              top: `${Math.min(Math.max(10, pointerPos.y + 14), Math.max(10, dims.height - 135))}px`,
            }}
          >
            <div className="md-hm-tt-head">
              <strong>{hoveredCoin.baseAsset}/USDT</strong>
              <span className="md-hm-tt-sec">
                #{hoveredCoin.rank || '—'} • {hoveredCoin.category || 'Spot'}
              </span>
            </div>
            <div className="md-hm-tt-row">
              <span>Live Price</span>
              <strong>${fmtSmartTilePrice(hoveredCoin.price)}</strong>
            </div>
            <div className="md-hm-tt-row">
              <span>24h Change</span>
              <strong
                style={{
                  color:
                    hoveredCoin.priceChangePercent >= 0 ? 'var(--neon-green)' : 'var(--accent-negative)',
                }}
              >
                {hoveredCoin.priceChangePercent >= 0 ? '+' : ''}
                {Number(hoveredCoin.priceChangePercent || 0).toFixed(2)}%
              </strong>
            </div>
            <div className="md-hm-tt-row">
              <span>Real 1h %</span>
              <strong
                style={{
                  color:
                    hoveredCoin.change1hPct === null
                      ? '#94a3b8'
                      : hoveredCoin.change1hPct >= 0
                      ? 'var(--neon-green)'
                      : 'var(--accent-negative)',
                }}
              >
                {hoveredCoin.change1hPct !== null && hoveredCoin.change1hPct !== undefined
                  ? `${hoveredCoin.change1hPct >= 0 ? '+' : ''}${hoveredCoin.change1hPct.toFixed(2)}%`
                  : hoveredCoin.indicatorStatus === 'OUTSIDE_TOP_100'
                  ? 'Outside Top-100'
                  : '1h Loading…'}
              </strong>
            </div>
            <div className="md-hm-tt-row">
              <span>24h USDT Vol</span>
              <strong>{fmtCompactVol(hoveredCoin.quoteVolume)}</strong>
            </div>
            {hoveredCoin.rsi14 !== null && hoveredCoin.rsi14 !== undefined && (
              <div className="md-hm-tt-row">
                <span>1h RSI(14)</span>
                <strong>{Number(hoveredCoin.rsi14).toFixed(1)}</strong>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Footer Attribution: Area Rule, Color Scale Legend, Data Source & Timestamp */}
      <div className="md-heatmap-footer">
        <div className="md-hm-legend">
          <span>Area = Real 24h USDT Vol ({tiles.length} pairs)</span>
          <span className="md-hm-swatch neg">-</span>
          <span className="md-hm-swatch flat">0%</span>
          <span className="md-hm-swatch pos">+</span>
          {colorMode === '1h' && <span className="md-hm-swatch pending">1h Loading</span>}
        </div>
        <div className="md-hm-source">
          <span>Source: {sourceLabel}</span>
          <span>•</span>
          <span>Updated: {formattedUpdated}</span>
        </div>
      </div>
    </div>
  );
}

export default MarketHeatmap;
