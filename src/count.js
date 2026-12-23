// عدّ عربي صحيح: 0، 1، 2، 3-10، 11+
export function arCount(n, { one, two, few, many, zero }) {
  const num = Number(n) || 0;
  if (num === 0) return zero || `لا ${few}`;
  if (num === 1) return one;
  if (num === 2) return two;
  if (num >= 3 && num <= 10) return `${num} ${few}`;
  return `${num} ${many}`;
}
export const chaptersText = (n) => arCount(n, { one: 'فصل واحد', two: 'فصلين', few: 'فصول', many: 'فصلًا', zero: 'لا فصول' });
export const repliesText = (n) => arCount(n, { one: 'رد واحد', two: 'ردين', few: 'ردود', many: 'ردًا', zero: 'لا ردود' });
