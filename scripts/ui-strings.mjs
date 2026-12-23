// استخراج كل نص يراه المستخدم من الملفات — بدون بحث بكلمات مفتاحية.
// الاستخدام:  node scripts/ui-strings.mjs [--out docs/ui-strings.txt]
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = new URL('..', import.meta.url).pathname;
const ARABIC = /[\u0600-\u06FF]/;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.git' || name === 'dist') continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

function lineOf(src, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (src[i] === '\n') line++;
  return line;
}

// HTML: نص بين الوسوم + الخصائص التي يراها المستخدم
function extractHtml(src) {
  const out = [];
  const clean = src.replace(/<!--[\s\S]*?-->/g, (m) => ' '.repeat(m.length));
  const textRe = />([^<]+)</g;
  let m;
  while ((m = textRe.exec(clean))) {
    const t = m[1].replace(/\s+/g, ' ').trim();
    if (t && ARABIC.test(t)) out.push({ line: lineOf(clean, m.index), text: t });
  }
  const attrRe = /\b(placeholder|title|aria-label|alt|content|value|label)\s*=\s*"([^"]*)"/g;
  while ((m = attrRe.exec(clean))) {
    const t = m[2].replace(/\s+/g, ' ').trim();
    if (t && ARABIC.test(t)) out.push({ line: lineOf(clean, m.index), text: t });
  }
  return out;
}

// JS: كل نص حرفي، مع تجاهل التعليقات تمامًا
function extractJs(src) {
  const out = [];
  let i = 0;
  let line = 1;
  while (i < src.length) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') line++; i++; }
      i += 2;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      const q = c;
      const startLine = line;
      let buf = '';
      i++;
      while (i < src.length) {
        const d = src[i];
        if (d === '\\') { buf += src[i + 1] ?? ''; if (src[i + 1] === '\n') line++; i += 2; continue; }
        if (d === q) { i++; break; }
        if (d === '\n') { line++; if (q !== '`') break; }
        buf += d;
        i++;
      }
      const t = buf.replace(/\s+/g, ' ').trim();
      if (t && ARABIC.test(t)) out.push({ line: startLine, text: t });
      continue;
    }
    i++;
  }
  return out;
}

export function extractAll(root = ROOT) {
  const files = walk(join(root, 'public'))
    .concat(walk(join(root, 'src')))
    .filter((p) => /\.(html|js|mjs|json)$/.test(p));
  const rows = [];
  for (const file of files) {
    const rel = relative(root, file);
    const src = readFileSync(file, 'utf8');
    const lines = src.split('\n');
    const items = rel.endsWith('.html')
      ? extractHtml(src)
      : rel.endsWith('.json')
        ? JSON.parse(src) && jsonStrings(JSON.parse(src)).map((t) => ({ line: 0, text: t }))
        : extractJs(src);
    for (const it of items) {
      // سطر عليه msa-ignore مش نص واجهة (قوائم كلمات للفلترة مثلًا)
      if (lines[it.line - 1]?.includes('msa-ignore')) continue;
      rows.push({ file: rel, line: it.line, text: it.text });
    }
  }
  return rows;
}

function jsonStrings(obj, out = []) {
  if (typeof obj === 'string') { if (ARABIC.test(obj)) out.push(obj); }
  else if (Array.isArray(obj)) obj.forEach((v) => jsonStrings(v, out));
  else if (obj && typeof obj === 'object') Object.values(obj).forEach((v) => jsonStrings(v, out));
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const rows = extractAll();
  const outIdx = process.argv.indexOf('--out');
  const text = rows.map((r) => `${r.file}:${r.line}\t${r.text}`).join('\n') + '\n';
  if (outIdx > -1) {
    writeFileSync(process.argv[outIdx + 1], text);
    console.log(`كتبت ${rows.length} نص في ${process.argv[outIdx + 1]}`);
  } else {
    process.stdout.write(text);
  }
}
