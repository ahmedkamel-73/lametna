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

function buildSvg({ title, series, author }) {
  const titleLines = wrapText(title, 26, 3);
  const titleSize = titleLines.length >= 3 ? 62 : titleLines.length === 2 ? 72 : 84;
  const lineHeight = Math.round(titleSize * 1.42);
  const startY = 250 - ((titleLines.length - 1) * lineHeight) / 2;
  const titleSvg = titleLines
    .map((line, i) => `<text x="${W / 2}" y="${startY + i * lineHeight}" text-anchor="middle" font-family="Noto Sans Arabic" font-weight="700" font-size="${titleSize}" fill="#241c12">${escapeXml(line)}</text>`)
    .join('\n    ');
  const seriesText = series ? escapeXml(series) : '';
  const authorText = author ? escapeXml(author) : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
    <rect width="${W}" height="${H}" fill="#fef7ec"/>
    <rect width="${W}" height="16" fill="#f59e0b"/>
    <text x="${W - 70}" y="104" text-anchor="end" font-family="Noto Sans Arabic" font-weight="700" font-size="40" fill="#b45309">لمتنا</text>
    ${titleSvg}
    <line x1="${W / 2 - 90}" y1="470" x2="${W / 2 + 90}" y2="470" stroke="#f0e2cd" stroke-width="4"/>
    <text x="${W / 2}" y="536" text-anchor="middle" font-family="Noto Sans Arabic" font-weight="700" font-size="40" fill="#b45309">${seriesText}</text>
    <text x="${W / 2}" y="590" text-anchor="middle" font-family="Noto Sans Arabic" font-weight="400" font-size="32" fill="#7a6a56">${authorText}</text>
  </svg>`;
}

async function loadFont(env) {
  const obj = await env.MEDIA.get('fonts/NotoSansArabic-Regular.ttf');
  if (!obj) return null;
  return new Uint8Array(await obj.arrayBuffer());
}

/** بيرسم كارت السلسلة و يخزنه في R2 عشان ما يترسمش كل مرة */
export async function seriesCardPng(env, key, data) {
  const cacheKey = `cards/${key}.png`;
  const cached = await env.MEDIA.get(cacheKey);
  if (cached) return cached.body;

  const font = await loadFont(env);
  if (!font) return null;
  await ensureWasm();
  const svg = buildSvg(data);
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: W },
    font: { fontBuffers: [font], loadSystemFonts: false, defaultFontFamily: 'Noto Sans Arabic' },
  });
  const png = resvg.render().asPng();
  await env.MEDIA.put(cacheKey, png, { httpMetadata: { contentType: 'image/png' } });
  return png;
}
