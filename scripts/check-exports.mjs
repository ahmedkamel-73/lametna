// فحص سريع: أي تعديل بيكسر تصدير موديول لازم يفشل قبل النشر
// (حصل مرة إن `export class RoomClient` اتقسم، و node --check ما اكتشفهاش)
import { readFileSync } from 'node:fs';

const checks = [
  ['public/room-client.js', /^export class RoomClient\b/m, 'RoomClient'],
  ['public/ios-notice.js', /export\s+(function|const)\s+maybeShowIosNotice/, 'maybeShowIosNotice'],
  ['src/room.js', /export class RoomDO\b/, 'RoomDO'],
  ['src/api.js', /export async function handleApi/, 'handleApi'],
];

let bad = 0;
for (const [file, re, name] of checks) {
  const src = readFileSync(file, 'utf8');
  if (!re.test(src)) {
    console.error(`فشل: ${file} ما بيصدّرش ${name}`);
    bad++;
  }
  if (/^export\s*$/m.test(src)) {
    console.error(`فشل: ${file} فيه \`export\` لوحده في سطر — التصدير اتقسم`);
    bad++;
  }
}
if (bad) process.exit(1);
console.log('فحص التصديرات: تمام');
