// صفحة ندوة الخميس: العدّاد التنازلي و نسخ الرابط (ملف خارجي لأن CSP بيمنع السكربت المضمّن)
(function () {
  var el = document.getElementById('countdown');
  if (el) {
    var at = Number(el.getAttribute('data-at')) || 0;
    var tick = function () {
      var diff = at - Date.now();
      if (diff <= 0) {
        el.textContent = 'تبدأ الآن…';
        return;
      }
      var m = Math.floor(diff / 60000);
      var h = Math.floor(m / 60);
      var d = Math.floor(h / 24);
      var parts = [];
      if (d) parts.push(d + ' يوم');
      if (h % 24) parts.push((h % 24) + ' ساعة');
      parts.push((m % 60) + ' دقيقة');
      el.textContent = 'يتبقى: ' + parts.join(' و ');
      setTimeout(tick, 1000);
    };
    tick();
  }
  var btn = document.getElementById('copy-link');
  if (btn) {
    btn.addEventListener('click', async function () {
      var url = location.origin + '/nadwa';
      try {
        await navigator.clipboard.writeText(url);
        btn.textContent = 'تم نسخ الرابط';
      } catch (e) {
        btn.textContent = 'انسخ الرابط من شريط العنوان';
      }
      setTimeout(function () {
        btn.textContent = 'نسخ الرابط';
      }, 2500);
    });
  }
})();
