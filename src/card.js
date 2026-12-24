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

// عرض تقديري للحرف نسبةً لحجم الخط. عربي أعرض قليلًا من لاتيني، و بناخد الأسوأ.
const CHAR_W = 0.6;

/**
 * تخطيط العنوان على الكارت: الحجم يتقلّص لحد ما أطول كلمة تدخل في العرض المتاح،
 * و الكلمات الطويلة جدًا (زي الروابط) بتتقسم بدل ما تطلع بره الكارت.
 */
function layoutTitle(rawTitle, avail, maxLines = 3) {
  const clean = String(rawTitle || '').replace(/\s+([:،.؛!؟])/g, '$1').trim();
  const words = clean.split(/\s+/).filter(Boolean);
  const base = words.length >= 12 ? 64 : 100;
  const minSize = 36;
  let size = base;

  // أطول كلمة: لازم تدخل في سطر واحد
  const longest = words.reduce((max, word) => Math.max(max, word.length), 0);
  if (longest > 0) size = Math.min(size, Math.floor(avail / (CHAR_W * longest)));
  size = Math.max(minSize, Math.min(base, size));

  const maxChars = Math.max(8, Math.floor(avail / (CHAR_W * size)));
  // لو لسه فيه كلمة أطول من السطر عند أقل حجم: نقسمها بمقاطع
  const tokens = [];
  for (const word of words) {
    if (word.length <= maxChars) {
      tokens.push(word);
      continue;
    }
    for (let i = 0; i < word.length; i += maxChars) tokens.push(word.slice(i, i + maxChars));
  }

  const lines = [];
  let line = '';
  for (const token of tokens) {
    const next = line ? `${line} ${token}` : token;
    if (next.length > maxChars && line) {
      lines.push(line);
      line = token;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);

  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = `${kept[maxLines - 1].replace(/\s+$/, '')}…`;
    return { lines: kept, size };
  }
  return { lines, size };
}

function buildCoverSvg({ title, series, author, cover, chapterNo }) {
  const clean = String(title || '').replace(/\s+([:،.؛!؟])/g, '$1');
  const coverH = 560;
  const coverW = Math.round((coverH * 2) / 3);
  const textRight = 1140;
  const avail = textRight - (60 + coverW + 40);
  const { lines, size } = layoutTitle(clean, avail, 3);
  const lineHeight = Math.round(size * 1.32);
  const centerY = 330;
  const startY = centerY - ((lines.length - 1) * lineHeight) / 2 + size * 0.34;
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
    ${seriesRuns({ series, chapterNo, textRight, y: 150, fill: '#f59e0b' })}
    ${titleSvg}
    <text x="${textRight}" y="520" text-anchor="end" font-family="Cairo" font-weight="400" font-size="28" fill="#9a9a9a">${escapeXml(authorLine(author))}</text>
  </svg>`;
}

// عرض بادئة «الفصل N من» مقاس فعليًا على Cairo Bold 42px (خانة رقم = 221، خانتان = 245)
const SERIES_PREFIX_W = { 1: 221, 2: 245 };
const SERIES_SIZE = 42;

/**
 * سطر السلسلة: «الفصل 2 من «العاصفة»».
 * لازم يتقسم جزئين (بادئة + اسم بين قوسين) لأن محرك الرسم بيعكس الأقواس
 * و يحطها في أول السطر لو الاتنين في نص واحد — فبنسيب كل جزء يتظبط لوحده.
 */
function seriesRuns({ series, chapterNo, textRight, y, fill }) {
  const name = String(series || '').trim();
  if (!chapterNo) {
    return `<text x="${textRight}" y="${y}" text-anchor="end" font-family="Cairo" font-weight="700" font-size="${SERIES_SIZE}" fill="${fill}">${escapeXml(name)}</text>`;
  }
  const prefix = `الفصل ${chapterNo} من`;
  const digits = String(chapterNo).length >= 2 ? 2 : 1;
  const prefixW = SERIES_PREFIX_W[digits];
  const gap = 14;
  const quoted = `«${name}»`;
  // احتياط: لو الاسم طويل جدًا، نصغّر السطر كله لحد ما يدخل في العرض المتاح
  const nameW = Math.round(CHAR_W * SERIES_SIZE * quoted.length);
  const available = textRight - 60;
  const total = prefixW + gap + nameW;
  const scale = total > available ? Math.max(0.6, available / total) : 1;
  const size = Math.round(SERIES_SIZE * scale);
  const prefixW2 = Math.round(prefixW * scale);
  const gap2 = Math.round(gap * scale);
  return `<text x="${textRight}" y="${y}" text-anchor="end" font-family="Cairo" font-weight="700" font-size="${size}" fill="${fill}">${escapeXml(prefix)}</text>
    <text x="${textRight - prefixW2 - gap2}" y="${y}" text-anchor="end" font-family="Cairo" font-weight="700" font-size="${size}" fill="${fill}">${escapeXml(quoted)}</text>`;
}

// الكارت من غير غلاف: نفس شبكة كارت الغلاف بالظبط، بس بخلفية كريمي و ألوان غامقة
function buildSvg({ title, series, author, chapterNo }) {
  const clean = String(title || '').replace(/\s+([:،.؛!؟])/g, '$1');
  const textRight = 1140;
  const { lines, size } = layoutTitle(clean, textRight - 60, 3);
  const lineHeight = Math.round(size * 1.32);
  const centerY = 330;
  const startY = centerY - ((lines.length - 1) * lineHeight) / 2 + size * 0.34;
  const titleSvg = lines
    .map((line, i) => `<text x="${textRight}" y="${startY + i * lineHeight}" text-anchor="end" font-family="Cairo" font-weight="700" font-size="${size}" fill="#241c12">${escapeXml(line)}</text>`)
    .join('\n    ');
  const seriesSvg = series
    ? seriesRuns({ series, chapterNo, textRight, y: 150, fill: '#b45309' })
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
  // نسخة الكارت: نرفعها لما يتغيّر الرسم أو الخط، عشان ما تتقدّمش صورة قديمة من الكاش
const CARD_VERSION = 'v10';
  const cacheKey = `cards/${CARD_VERSION}-${key}.png`;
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
