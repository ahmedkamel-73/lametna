// فحص العامية: يفشل الـbuild لو أي نص يراه المستخدم فيه كلمة عامية أو اسم مخالف.
// التشغيل: node scripts/check-msa.mjs
import { extractAll } from './ui-strings.mjs';

const LETTER = '\\u0621-\\u064A\\u064B-\\u0652\\u0670\\u0671';
const PREFIX = '[\\u0648\\u0641\\u0628\\u0644\\u0643]?';

// كلمات عامية أو صيغ مرفوضة (مفردة)
const WORDS = [
  'لسه', 'مش', 'كده', 'عشان', 'اللي', 'منين', 'فين', 'إزاي', 'خلي', 'شوف', 'خد',
  'روق', 'عايز', 'عايزة', 'عاوز', 'عاوزة', 'حابب', 'بقي', 'خلاص', 'تمام', 'معلش', 'كمان', 'برضو',
  'زي', 'بعدين', 'دلوقتي', 'السيرفر', 'يرجّع', 'رجّع', 'بوست', 'بوستات', 'بروفايل',
  'بتاع', 'بتاعة', 'مفيش', 'هتظهر', 'حنعمل', 'قفلنا', 'هعمل', 'حتعمل',
  'يلا', 'خش', 'اعمل', 'اعملي', 'خد', 'هات', 'كده', 'علشان', 'برضه', 'أهو', 'اهو',
  'بقى', 'حتة', 'شوية', 'أوي', 'اوي', 'كويس', 'كويسة', 'وحش', 'عايزين', 'محتاجين',
];

// صيغ مركّبة (الجملة كاملة هي المرفوضة)
const PHRASES = ['من جديد', 'وصلت للحد', 'وصلت الحد', 'على السيرفر'];

// استثناءات مسموحة بعد المراجعة (نص كامل، مطابقة تامة)
const ALLOW = new Set([
  'نون بوست',   // اسم موقع إخباري
  'عربي بوست',  // اسم موقع إخباري
]);

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const wordRe = (w) => new RegExp(`(?<![${LETTER}])${PREFIX}${esc(w)}(?![${LETTER}])`, 'g');
const phraseRe = (p) => new RegExp(esc(p), 'g');

const rules = [
  ...WORDS.map((w) => ({ name: w, re: wordRe(w) })),
  ...PHRASES.map((p) => ({ name: p, re: phraseRe(p) })),
];

const rows = extractAll();
const hits = [];
for (const row of rows) {
  if (ALLOW.has(row.text)) continue;
  for (const rule of rules) {
    rule.re.lastIndex = 0;
    if (rule.re.test(row.text)) {
      hits.push({ ...row, word: rule.name });
      break;
    }
  }
}

if (hits.length) {
  console.error(`فشل فحص اللغة: ${hits.length} نص فيه كلمة عامية.\n`);
  for (const h of hits) console.error(`${h.file}:${h.line}\t[${h.word}]\t${h.text}`);
  process.exit(1);
}
console.log(`فحص اللغة: تمام — ${rows.length} نص، لا كلمات عامية.`);
