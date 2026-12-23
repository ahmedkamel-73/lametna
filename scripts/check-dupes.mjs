// يمنع الدوال/الثوابت المتكررة في نطاق الملف: تكرار الاسم يكسر الموديول كله
// و الصفحة تبقى فاضية، مع إن node --check بيمرّ عادي.
import { readFileSync } from 'node:fs';
import { globSync } from 'node:fs';

const files = globSync('public/*.js').concat(globSync('src/*.js'), globSync('scripts/*.mjs'));
const NAME_RE = /^(?:export\s+)?(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/;
let bad = 0;

for (const file of files) {
  const lines = readFileSync(file, 'utf8').split('\n');
  const seen = new Map();
  let depth = 0;
  let inBlockComment = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (depth === 0) {
      const trimmed = line.trim();
      if (!inBlockComment && !trimmed.startsWith('//')) {
        const m = NAME_RE.exec(trimmed);
        if (m) {
          const name = m[1];
          if (seen.has(name)) {
            console.error(`${file}:${i + 1}: الاسم «${name}» معرّف مرتين (أول مرة في السطر ${seen.get(name)})`);
            bad += 1;
          } else {
            seen.set(name, i + 1);
          }
        }
      }
    }
    // حساب العمق مع تجاهل التعليقات و النصوص
    const clean = line
      .replace(/\/\*.*?\*\//g, '')
      .replace(/\/\/.*$/, '')
      .replace(/'(?:[^'\\]|\\.)*'/g, "''")
      .replace(/"(?:[^"\\]|\\.)*"/g, '""')
      .replace(/`(?:[^`\\]|\\.)*`/g, '``');
    for (const ch of clean) {
      if (ch === '{') depth += 1;
      else if (ch === '}') depth = Math.max(0, depth - 1);
    }
    if (line.includes('/*')) inBlockComment = true;
    if (line.includes('*/')) inBlockComment = false;
  }
}

if (bad) {
  console.error(`فحص التكرار: ${bad} اسم متكرر.`);
  process.exit(1);
}
console.log('فحص التكرار: تمام');
