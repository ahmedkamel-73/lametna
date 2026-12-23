// كارت المشاركة 1200×630: بنرسمه في الـWorker بـ resvg + خط عربي من R2
import { Resvg, initWasm } from '@resvg/resvg-wasm';
import resvgWasm from '@resvg/resvg-wasm/index_bg.wasm';

let wasmReady = null;
function ensureWasm() {
  if (!wasmReady) wasmReady = initWasm(resvgWasm);
  return wasmReady;
}

const SITE_NAME = 'لمتنا';

// سطر المؤلف: اسم الموقع مرة واحدة بس، حتى لو الكاتب هو حساب الموقع
function authorLine(author) {
  const name = String(author || '').trim();
  if (!name || name === SITE_NAME) return SITE_NAME;
  return `${name} · ${SITE_NAME}`;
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
  const lines = wrapText(clean, 14, 3);
  const size = lines.length >= 3 ? 64 : lines.length === 2 ? 80 : 100;
  const lineHeight = Math.round(size * 1.32);
  const centerY = 330;
  const startY = centerY - ((lines.length - 1) * lineHeight) / 2 + size * 0.34;
  const coverH = 560;
  const coverW = Math.round((coverH * 2) / 3);
  const textRight = 1140;
  const titleSvg = lines
    .map((line, i) => `<text x="${textRight}" y="${startY + i * lineHeight}" text-anchor="end" font-family="Cairo" font-weight="700" font-size="${size}" fill="#ffffff">${escapeXml(line)}</text>`)
    .join('\n    ');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
    <defs>
      <filter id="soft" x="-20%" y="-20%" width="140%" height="140%">
        <feDropShadow dx="0" dy="10" stdDeviation="18" flood-color="#000000" flood-opacity="0.55"/>
      </filter>
    </defs>
    <rect width="${W}" height="${H}" fill="#0b0b0c"/>
    <image href="${cover}" x="60" y="${(H - coverH) / 2}" width="${coverW}" height="${coverH}" preserveAspectRatio="xMidYMid meet" filter="url(#soft)"/>
    <text x="${textRight}" y="150" text-anchor="end" font-family="Cairo" font-weight="700" font-size="42" fill="#f59e0b">${escapeXml(series)}</text>
    ${titleSvg}
    <text x="${textRight}" y="520" text-anchor="end" font-family="Cairo" font-weight="400" font-size="28" fill="#9a9a9a">${escapeXml(authorLine(author))}</text>
  </svg>`;
}

// الكارت من غير غلاف: نفس شبكة كارت الغلاف بالظبط، بس بخلفية كريمي و ألوان غامقة
function buildSvg({ title, series, author }) {
  const clean = String(title || '').replace(/\s+([:،.؛!؟])/g, '$1');
  const lines = wrapText(clean, 14, 3);
  const size = lines.length >= 3 ? 64 : lines.length === 2 ? 80 : 100;
  const lineHeight = Math.round(size * 1.32);
  const centerY = 330;
  const startY = centerY - ((lines.length - 1) * lineHeight) / 2 + size * 0.34;
  const textRight = 1140;
  const titleSvg = lines
    .map((line, i) => `<text x="${textRight}" y="${startY + i * lineHeight}" text-anchor="end" font-family="Cairo" font-weight="700" font-size="${size}" fill="#241c12">${escapeXml(line)}</text>`)
    .join('\n    ');
  const seriesSvg = series
    ? `<text x="${textRight}" y="150" text-anchor="end" font-family="Cairo" font-weight="700" font-size="42" fill="#b45309">${escapeXml(series)}</text>`
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
    <rect width="${W}" height="${H}" fill="#fef7ec"/>
    <rect width="${W}" height="16" fill="#f59e0b"/>
    ${seriesSvg}
    ${titleSvg}
    <text x="${textRight}" y="520" text-anchor="end" font-family="Cairo" font-weight="400" font-size="28" fill="#7a6a56">${escapeXml(authorLine(author))}</text>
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
  const cacheKey = `cards/v7-${key}.png`;
  const cached = await env.MEDIA.get(cacheKey);
  if (cached) return new Uint8Array(await cached.arrayBuffer());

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
