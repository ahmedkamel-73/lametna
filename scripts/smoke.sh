#!/bin/sh
# فحص سريع بعد كل نشر: الصفحات الحرجة لازم ترجع 200
BASE="${1:-https://lametna.us.ci}"
fail=0
for p in "/" "/p/mvgk7821" "/s/mvgk7821" "/nadwa" "/about.html" "/api/health"; do
  code=$(curl -s -o /dev/null -w "%{http_code}" -A "Mozilla/5.0" "$BASE$p")
  echo "$code  $BASE$p"
  [ "$code" = "200" ] || fail=1
done
code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/api/series/card?c=mvgk7821")
echo "$code  $BASE/api/series/card"
[ "$code" = "200" ] || fail=1
# حارس التخطيط: قواعد منع الفيض الأفقي في شاشة المنشور المفرد لازم تكون في الـ CSS المنشور
css=$(curl -s "$BASE/styles.css")
for rule in ".view > * { min-width: 0; }" "#thread-body { min-width: 0; width: 100%; }" ".post-actions { flex-wrap: wrap; }"; do
  case "$css" in
    *"$rule"*) echo "ok    css: $rule" ;;
    *) echo "MISS  css: $rule"; fail=1 ;;
  esac
done
if [ "$fail" = "0" ]; then echo "الفحص السريع: تمام"; else echo "الفحص السريع: فشل"; exit 1; fi
