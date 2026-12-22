// يطبّق المظهر المحفوظ قبل رسم الصفحة، فلا يظهر وميض فاتح لمن اختار الداكن
(function () {
  try {
    var mode = localStorage.getItem('lametna_theme') || 'system';
    var dark = mode === 'dark' || (mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  } catch (error) {
    document.documentElement.setAttribute('data-theme', 'light');
  }
})();
