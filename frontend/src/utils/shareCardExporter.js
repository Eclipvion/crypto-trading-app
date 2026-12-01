/**
 * High-DPI HTML5 Canvas Shareable Trade Card Exporter (shareCardExporter.js)
 *
 * Strictly enforces PROJECT_PLAN.md §11 Honest Simulated Watermarking:
 *   1. mode === 'PROJECTED' (Calculator Summary Card):
 *      - Header Badge: "PROJECTED SETUP • NOT EXECUTED"
 *      - Watermark:    "SIMULATED • EDUCATIONAL ONLY"
 *   2. mode === 'SIMULATED_RESULT' (Paper Portfolio Open Positions & Closed Journal Trades):
 *      - Header Badge: "PAPER TRADING SIMULATOR RESULT"
 *      - Watermark:    "SIMULATED • PAPER TRADE"
 */

function fmtCardPrice(val) {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return '—';
  const abs = Math.abs(num);
  if (abs >= 1000) {
    return `$${num.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  }
  if (abs >= 1) return `$${num.toFixed(4).replace(/0+$/, '').replace(/\.$/, '.00')}`;
  if (abs >= 0.01) return `$${num.toFixed(6).replace(/0+$/, '')}`;
  const leadingZeros = Math.max(0, Math.floor(-Math.log10(abs)));
  const prec = Math.min(leadingZeros + 4, 12);
  return `$${num.toFixed(prec).replace(/0+$/, '')}`;
}

function fmtCardUsd(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return '$0.00';
  const sign = num > 0 ? '+' : num < 0 ? '-' : '';
  return `${sign}$${Math.abs(num).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export function renderTradeCardCanvas(payload = {}) {
  const mode = payload.mode === 'SIMULATED_RESULT' ? 'SIMULATED_RESULT' : 'PROJECTED';
  const isProjected = mode === 'PROJECTED';

  const symbol = String(payload.symbol || 'BTCUSDT').toUpperCase();
  const pairLabel = symbol.endsWith('USDT') ? `${symbol.slice(0, -4)}/USDT` : symbol;
  const side = String(payload.side || 'long').toUpperCase();
  const isLong = side === 'LONG' || side === 'BUY';
  const marketType = String(payload.marketType || 'futures').toUpperCase();
  const leverage = marketType === 'SPOT' ? 1 : Math.max(1, Number(payload.leverage) || 1);

  const pnl = Number(payload.pnl ?? 0);
  const roi = Number(payload.roi ?? 0);
  const isProfit = pnl >= 0;

  // 2x Retina 16:9 Canvas (640x360 logical -> 1280x720 physical pixels)
  const scale = 2;
  const W = 640;
  const H = 375;

  const canvas = document.createElement('canvas');
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  // 1. Deep Neon-Glass Background
  const bgGrad = ctx.createLinearGradient(0, 0, W, H);
  bgGrad.addColorStop(0, '#070a12');
  bgGrad.addColorStop(0.55, '#0d1322');
  bgGrad.addColorStop(1, '#090d18');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // Subtle Ambient Accent Glow
  const accentColor = isProfit ? '#00e676' : '#ff3d00';
  const radialGlow = ctx.createRadialGradient(
    W * 0.82,
    H * 0.25,
    10,
    W * 0.82,
    H * 0.25,
    240
  );
  radialGlow.addColorStop(0, isProfit ? 'rgba(0, 230, 118, 0.16)' : 'rgba(255, 61, 0, 0.16)');
  radialGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = radialGlow;
  ctx.fillRect(0, 0, W, H);

  const cyanGlow = ctx.createRadialGradient(80, 40, 10, 80, 40, 200);
  cyanGlow.addColorStop(0, 'rgba(0, 229, 255, 0.12)');
  cyanGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = cyanGlow;
  ctx.fillRect(0, 0, W, H);

  // Outer Frame Border
  drawRoundedRect(ctx, 8, 8, W - 16, H - 16, 16);
  ctx.strokeStyle = 'rgba(0, 229, 255, 0.26)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // 2. Diagonal Anti-Spoofing Watermark Across Background
  const watermarkText = isProjected
    ? 'SIMULATED • EDUCATIONAL ONLY'
    : 'SIMULATED • PAPER TRADE';
  ctx.save();
  ctx.translate(W / 2, H / 2 + 8);
  ctx.rotate((-16 * Math.PI) / 180);
  ctx.font = '800 30px "Space Grotesk", "Inter", sans-serif';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.042)';
  ctx.textAlign = 'center';
  ctx.fillText(watermarkText, 0, -24);
  ctx.fillText(watermarkText, 0, 28);
  ctx.restore();

  // 3. Top Header Row: Brand + Required Mode Disclosure Badge
  ctx.font = '800 18px "Space Grotesk", "Inter", sans-serif';
  ctx.fillStyle = '#00e5ff';
  ctx.textAlign = 'left';
  ctx.fillText('ECLIPVION', 28, 40);
  ctx.font = '700 12px "Space Grotesk", "Inter", sans-serif';
  ctx.fillStyle = '#94a3b8';
  ctx.fillText('TRADE', 132, 40);

  const headerBadge = isProjected
    ? 'PROJECTED SETUP • NOT EXECUTED'
    : 'PAPER TRADING SIMULATOR RESULT';
  ctx.font = '800 10.5px "Space Grotesk", "Inter", sans-serif';
  const badgeW = ctx.measureText(headerBadge).width + 24;
  const badgeX = W - 28 - badgeW;
  drawRoundedRect(ctx, badgeX, 22, badgeW, 25, 12);
  ctx.fillStyle = isProjected ? 'rgba(255, 171, 0, 0.14)' : 'rgba(0, 229, 255, 0.14)';
  ctx.fill();
  ctx.strokeStyle = isProjected ? 'rgba(255, 171, 0, 0.5)' : 'rgba(0, 229, 255, 0.5)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = isProjected ? '#ffab00' : '#00e5ff';
  ctx.textAlign = 'center';
  ctx.fillText(headerBadge, badgeX + badgeW / 2, 38);

  // 4. Pair, Side & Leverage Row
  ctx.textAlign = 'left';
  ctx.font = '800 24px "Space Grotesk", "Inter", sans-serif';
  ctx.fillStyle = '#f8fafc';
  ctx.fillText(pairLabel, 28, 82);

  const pairW = ctx.measureText(pairLabel).width;
  const sideBadgeText = `${isLong ? 'LONG' : 'SHORT'} • ${
    marketType === 'SPOT' ? 'SPOT 1x' : `${marketType} ${leverage}x`
  }`;
  ctx.font = '800 11px "Space Grotesk", "Inter", sans-serif';
  const sideW = ctx.measureText(sideBadgeText).width + 20;
  const sideX = 28 + pairW + 12;
  drawRoundedRect(ctx, sideX, 64, sideW, 23, 6);
  ctx.fillStyle = isLong ? 'rgba(0, 230, 118, 0.15)' : 'rgba(255, 61, 0, 0.16)';
  ctx.fill();
  ctx.strokeStyle = isLong ? 'rgba(0, 230, 118, 0.45)' : 'rgba(255, 61, 0, 0.45)';
  ctx.stroke();
  ctx.fillStyle = isLong ? '#00e676' : '#ff3d00';
  ctx.textAlign = 'center';
  ctx.fillText(sideBadgeText, sideX + sideW / 2, 79);

  // 5. Hero PnL & ROI / ROE Banner
  drawRoundedRect(ctx, 28, 100, W - 56, 84, 12);
  ctx.fillStyle = isProfit ? 'rgba(0, 230, 118, 0.08)' : 'rgba(255, 61, 0, 0.08)';
  ctx.fill();
  ctx.strokeStyle = isProfit ? 'rgba(0, 230, 118, 0.3)' : 'rgba(255, 61, 0, 0.3)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.font = '700 11px "Space Grotesk", "Inter", sans-serif';
  ctx.fillStyle = '#94a3b8';
  ctx.fillText(
    isProjected ? 'PROJECTED NET PNL (HYPOTHETICAL)' : 'SIMULATED PAPER PNL (USDT)',
    44,
    122
  );

  ctx.font = '800 34px "JetBrains Mono", "Space Grotesk", monospace';
  ctx.fillStyle = accentColor;
  ctx.fillText(fmtCardUsd(pnl), 44, 162);

  ctx.textAlign = 'right';
  ctx.font = '700 11px "Space Grotesk", "Inter", sans-serif';
  ctx.fillStyle = '#94a3b8';
  ctx.fillText(isProjected ? 'PROJECTED ROI %' : 'SIMULATED ROE %', W - 44, 122);

  const roiSign = roi >= 0 ? '+' : '';
  ctx.font = '800 28px "JetBrains Mono", "Space Grotesk", monospace';
  ctx.fillStyle = accentColor;
  ctx.fillText(`${roiSign}${roi.toFixed(2)}%`, W - 44, 160);

  // 6. Six-Cell Metrics Grid
  const metrics = isProjected
    ? [
        { label: 'ENTRY PRICE', value: fmtCardPrice(payload.entryPrice) },
        { label: 'TARGET EXIT', value: fmtCardPrice(payload.exitPrice) },
        {
          label: 'STOP LOSS',
          value: payload.stopLossPrice ? fmtCardPrice(payload.stopLossPrice) : 'Not Set',
        },
        {
          label: 'RISK : REWARD',
          value: payload.riskRewardRatio ? `1 : ${payload.riskRewardRatio}` : '—',
        },
        {
          label: 'MARGIN ALLOCATED',
          value: payload.margin ? fmtCardUsd(payload.margin).replace(/^\+/, '') : '—',
        },
        {
          label: marketType === 'FUTURES' ? 'EST. LIQUIDATION' : 'EXCHANGE MODEL',
          value:
            marketType === 'FUTURES' && Number(payload.liquidationPrice) > 0
              ? fmtCardPrice(payload.liquidationPrice)
              : String(payload.exchangeName || 'BINANCE').toUpperCase(),
        },
      ]
    : [
        { label: 'ENTRY PRICE', value: fmtCardPrice(payload.entryPrice) },
        {
          label: payload.isClosed ? 'EXIT PRICE' : 'LIVE MARK PRICE',
          value: fmtCardPrice(payload.exitOrMarkPrice),
        },
        {
          label: 'POSITION QTY',
          value: payload.quantity ? `${Number(payload.quantity).toFixed(4).replace(/0+$/, '').replace(/\.$/, '')}` : '—',
        },
        {
          label: 'VIRTUAL MARGIN',
          value: payload.margin ? fmtCardUsd(payload.margin).replace(/^\+/, '') : '—',
        },
        {
          label: 'EXECUTION STATUS',
          value: payload.statusLabel || (payload.isClosed ? 'CLOSED PAPER' : 'OPEN PAPER'),
        },
        {
          label: 'SIMULATED FEES',
          value:
            payload.fees !== undefined && payload.fees !== null
              ? `$${Number(payload.fees).toFixed(3)}`
              : 'Included',
        },
      ];

  const cols = 3;
  const cellGap = 10;
  const gridW = W - 56;
  const cellW = (gridW - cellGap * (cols - 1)) / cols;
  const cellH = 52;
  const startY = 198;

  metrics.forEach((m, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const cx = 28 + col * (cellW + cellGap);
    const cy = startY + row * (cellH + 8);

    drawRoundedRect(ctx, cx, cy, cellW, cellH, 8);
    ctx.fillStyle = 'rgba(15, 21, 34, 0.88)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.font = '700 9.5px "Space Grotesk", "Inter", sans-serif';
    ctx.fillStyle = '#64748b';
    ctx.fillText(m.label, cx + 12, cy + 19);

    ctx.font = '700 13.5px "JetBrains Mono", "Space Grotesk", monospace';
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(String(m.value), cx + 12, cy + 39);
  });

  // 7. Footer Watermark & Timestamp Strip
  const ts = payload.timestamp ? new Date(payload.timestamp) : new Date();
  const timeStr = ts.toLocaleString([], {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  ctx.textAlign = 'left';
  ctx.font = '700 10.5px "Space Grotesk", "Inter", sans-serif';
  ctx.fillStyle = '#ffab00';
  ctx.fillText(watermarkText, 28, H - 24);

  ctx.textAlign = 'right';
  ctx.font = '600 10px "JetBrains Mono", "Space Grotesk", monospace';
  ctx.fillStyle = '#94a3b8';
  ctx.fillText(`${timeStr} • Not Financial Advice`, W - 28, H - 24);

  return canvas;
}

function canvasToBlob(canvas) {
  return new Promise((resolve) => {
    if (canvas.toBlob) {
      canvas.toBlob((blob) => resolve(blob), 'image/png');
    } else {
      const dataUrl = canvas.toDataURL('image/png');
      const bin = atob(dataUrl.split(',')[1]);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) arr[i] = bin.charCodeAt(i);
      resolve(new Blob([arr], { type: 'image/png' }));
    }
  });
}

export async function exportTradeCardPng(payload = {}) {
  const canvas = renderTradeCardCanvas(payload);
  const blob = await canvasToBlob(canvas);
  if (!blob) throw new Error('Unable to render PNG card');

  const sym = String(payload.symbol || 'PAIR')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  const prefix =
    payload.mode === 'SIMULATED_RESULT' ? 'eclipvion-paper-trade' : 'eclipvion-projected-setup';
  const dateSlug = new Date().toISOString().slice(0, 10);
  const filename = `${prefix}-${sym}-${dateSlug}.png`;

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}

export function buildTradeShareLinks(payload = {}) {
  const isProjected = payload.mode !== 'SIMULATED_RESULT';
  const symbol = String(payload.symbol || 'BTCUSDT').toUpperCase();
  const side = String(payload.side || 'long').toUpperCase();
  const lev = String(payload.marketType || 'futures').toUpperCase() === 'SPOT' ? '1x' : `${payload.leverage || 1}x`;
  const pnl = fmtCardUsd(payload.pnl ?? 0);
  const roiNum = Number(payload.roi ?? 0);
  const roiStr = `${roiNum >= 0 ? '+' : ''}${roiNum.toFixed(2)}%`;

  const tag = isProjected
    ? '[PROJECTED SETUP • NOT EXECUTED]'
    : '[SIMULATED • PAPER TRADE]';

  const text = `${tag} ${symbol} ${side} (${lev}) | PnL: ${pnl} (${roiStr}) | Entry: ${fmtCardPrice(
    payload.entryPrice
  )} — Simulated on Eclipvion Trade (Educational Only, Not Financial Advice)`;

  return {
    text,
    xUrl: `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}`,
    telegramUrl: `https://t.me/share/url?url=${encodeURIComponent(
      typeof window !== 'undefined' ? window.location.origin : 'https://localhost'
    )}&text=${encodeURIComponent(text)}`,
  };
}

export async function copyTradeCardToClipboard(payload = {}) {
  const canvas = renderTradeCardCanvas(payload);
  const blob = await canvasToBlob(canvas);

  if (
    blob &&
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof window !== 'undefined' &&
    typeof window.ClipboardItem !== 'undefined'
  ) {
    try {
      await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': blob })]);
      return { copiedImage: true };
    } catch (err) {
      // Fall back to text clipboard below
    }
  }

  const { text } = buildTradeShareLinks(payload);
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
  }
  return { copiedImage: false, copiedText: true };
}
