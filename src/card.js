// كارت المشاركة 1200×630: بنرسمه في الـWorker بـ resvg + خط عربي من R2
import { Resvg, initWasm } from '@resvg/resvg-wasm';
import resvgWasm from '@resvg/resvg-wasm/index_bg.wasm';

let wasmReady = null;
function ensureWasm() {
  if (!wasmReady) wasmReady = initWasm(resvgWasm);
  return wasmReady;
}

const W = 1200;
const H = 630;

function escapeXml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** تقسيم النص على سطور بعدد حروف تقريبي لكل سطر */
function wrapText(text, maxChars, maxLines) {
  const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (next.length > maxChars && line) {
      lines.push(line);
      line = word;
      if (lines.length === maxLines) break;
    } else {
      line = next;
    }
  }
  if (lines.length < maxLines && line) lines.push(line);
  return lines.slice(0, maxLines);
}

function buildCoverSvg({ title, series, author, cover }) {
  const clean = String(title || '').replace(/\s+([:،.؛!؟])/g, '$1');
  const lines = wrapText(clean, 22, 2);
  const size = lines.length > 1 ? 76 : 92;
  const lineHeight = Math.round(size * 1.35);
  const startY = 315 - ((lines.length - 1) * lineHeight) / 2;
  const titleSvg = lines
    .map((line, i) => `<text x="${W / 2}" y="${startY + i * lineHeight}" text-anchor="middle" font-family="Cairo" font-weight="700" font-size="${size}" fill="#ffffff" filter="url(#shadow)">${escapeXml(line)}</text>`)
    .join('\n    ');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
    <defs>
      <linearGradient id="fade" x1="0" y1="1" x2="0" y2="0">
        <stop offset="0%" stop-color="#000000" stop-opacity="0.88"/>
        <stop offset="55%" stop-color="#000000" stop-opacity="0.35"/>
        <stop offset="100%" stop-color="#000000" stop-opacity="0.25"/>
      </linearGradient>
      <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
        <feDropShadow dx="0" dy="3" stdDeviation="6" flood-color="#000000" flood-opacity="0.65"/>
      </filter>
      <filter id="soft" x="-10%" y="-10%" width="120%" height="120%">
        <feGaussianBlur stdDeviation="9"/>
      </filter>
    </defs>
    <image href="${cover}" x="-30" y="-30" width="${W + 60}" height="${H + 60}" preserveAspectRatio="xMidYMid slice" filter="url(#soft)"/>
    <rect width="${W}" height="${H}" fill="#000000" opacity="0.5"/>
    <rect width="${W}" height="${H}" fill="url(#fade)"/>
    <text x="${W / 2}" y="112" text-anchor="middle" font-family="Cairo" font-weight="700" font-size="38" fill="#f59e0b">${escapeXml(series)}</text>
    ${titleSvg}
    <text x="${W / 2}" y="566" text-anchor="middle" font-family="Cairo" font-weight="400" font-size="34" fill="#e8e2d8">${escapeXml(author)} · لمتنا</text>
  </svg>`;
}

function buildSvg({ title, series, author }) {
  const clean = String(title || '').replace(/\s+([:،.؛!؟])/g, '$1');
  const titleLines = wrapText(clean, 24, 3);
  const titleSize = titleLines.length >= 3 ? 62 : titleLines.length === 2 ? 72 : 84;
  const lineHeight = Math.round(titleSize * 1.42);
  const startY = 250 - ((titleLines.length - 1) * lineHeight) / 2;
  const titleSvg = titleLines
    .map((line, i) => `<text x="${W / 2}" y="${startY + i * lineHeight}" text-anchor="middle" font-family="Cairo" font-weight="700" font-size="${titleSize}" fill="#241c12">${escapeXml(line)}</text>`)
    .join('\n    ');
  const seriesText = series ? escapeXml(series) : '';
  const authorText = author ? escapeXml(author) : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
    <rect width="${W}" height="${H}" fill="#fef7ec"/>
    <rect width="${W}" height="16" fill="#f59e0b"/>
    <text x="${W - 70}" y="104" text-anchor="end" font-family="Cairo" font-weight="700" font-size="40" fill="#b45309">لمتنا</text>
    ${titleSvg}
    <line x1="${W / 2 - 90}" y1="470" x2="${W / 2 + 90}" y2="470" stroke="#f0e2cd" stroke-width="4"/>
    <text x="${W / 2}" y="536" text-anchor="middle" font-family="Cairo" font-weight="700" font-size="40" fill="#b45309">${seriesText}</text>
    <text x="${W / 2}" y="590" text-anchor="middle" font-family="Cairo" font-weight="400" font-size="32" fill="#7a6a56">${authorText}</text>
  </svg>`;
}

async function loadFonts(env) {
  const [regular, bold] = await Promise.all([
    env.MEDIA.get('fonts/Cairo-Regular.ttf'),
    env.MEDIA.get('fonts/Cairo-Bold.ttf'),
  ]);
  if (!regular || !bold) return null;
  return [
    new Uint8Array(await regular.arrayBuffer()),
    new Uint8Array(await bold.arrayBuffer()),
  ];
}

/** بيرسم كارت السلسلة و يخزنه في R2 عشان ما يترسمش كل مرة */
export async function seriesCardPng(env, key, data) {
  const cacheKey = `cards/v3-${key}.png`;
  const cached = await env.MEDIA.get(cacheKey);
  if (cached) return cached.body;

  const fonts = await loadFonts(env);
  if (!fonts) return null;
  await ensureWasm();
  const svg = data.cover ? buildCoverSvg(data) : buildSvg(data);
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: W },
    font: { fontBuffers: fonts, loadSystemFonts: false, defaultFontFamily: 'Cairo' },
  });
  const png = resvg.render().asPng();
  await env.MEDIA.put(cacheKey, png, { httpMetadata: { contentType: 'image/png' } });
  return png;
}
