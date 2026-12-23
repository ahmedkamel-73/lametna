/* صفحة القراءة: تفعيل الرد و تغيير الهيدر لو المستخدم مسجل دخول.
   الملف خارجي لأن سياسة CSP تمنع السكربتات المضمنة. */
(function () {
  var signedIn = false;

  function replyItem(name, text) {
    var li = document.createElement('li');
    li.className = 'reply';
    var head = document.createElement('div');
    head.className = 'reply-head';
    var n = document.createElement('span');
    n.className = 'reply-name';
    n.textContent = name || 'أنت';
    var when = document.createElement('span');
    when.className = 'reply-time';
    when.textContent = 'الآن';
    head.appendChild(n);
    head.appendChild(when);
    var body = document.createElement('div');
    body.className = 'reply-text';
    body.textContent = text;
    li.appendChild(head);
    li.appendChild(body);
    return li;
  }

  document.querySelectorAll('.reply-box').forEach(function (form) {
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var box = form.querySelector('textarea');
      var text = (box.value || '').trim();
      if (!text) return;
      if (!signedIn) {
        try { localStorage.setItem('lametna_pending_reply', box.value); } catch (e) {}
        location.href = '/?reply=1';
        return;
      }
      var button = form.querySelector('button');
      button.disabled = true;
      button.textContent = 'جارٍ الإرسال…';
      fetch('/api/posts/' + form.dataset.postId + '/replies', {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: text }),
      })
        .then(function (r) { return r.ok ? r.json() : Promise.reject(r); })
        .then(function (data) {
          var list = form.parentNode.querySelector('.reply-list');
          if (!list) {
            list = document.createElement('ul');
            list.className = 'reply-list';
            form.parentNode.insertBefore(list, form);
          }
          var name = data && data.reply && data.reply.author ? data.reply.author.name : '';
          list.appendChild(replyItem(name, text));
          box.value = '';
          var counter = form.parentNode.querySelector('.replies-count');
          if (counter) {
            var current = parseInt((counter.textContent.match(/\d+/) || ['0'])[0], 10) + 1;
            counter.textContent = current === 1 ? 'رد واحد' : current === 2 ? 'ردين' : current <= 10 ? current + ' ردود' : current + ' ردًا';
          }
        })
        .catch(function () {
          box.setAttribute('aria-invalid', 'true');
          button.textContent = 'تعذّر الإرسال، حاول مرة أخرى';
        })
        .then(function () {
          button.disabled = false;
          if (button.textContent === 'جارٍ الإرسال…') button.textContent = 'أرسل الرد';
        });
    });
  });

  // المستخدم المسجل: اسمه في الهيدر، و الدعوة للتسجيل تختفي
  fetch('/api/me', { credentials: 'include' })
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (data) {
      if (!data || !data.user) return;
      signedIn = true;
      var join = document.getElementById('reader-join');
      if (join) {
        var name = data.user.name || data.user.username || 'ملفي';
        join.href = '/#profile';
        join.textContent = '';
        var circle = document.createElement('span');
        circle.className = 'join-avatar';
        circle.textContent = name.trim().charAt(0);
        var photo = data.user.avatar_url || data.user.avatar || '';
        if (photo) {
          var img = document.createElement('img');
          img.alt = '';
          img.src = photo;
          img.addEventListener('load', function () {
            circle.textContent = '';
            circle.appendChild(img);
          });
        }
        var label = document.createElement('span');
        label.textContent = name;
        join.appendChild(circle);
        join.appendChild(label);
      }
      var cta = document.getElementById('reader-cta');
      if (cta) cta.style.display = 'none';
    })
    .catch(function () {});

  // زر «إلى الأعلى»: يظهر بعد ما ينزل شوية، و يختفي عند آخر الصفحة
  var topBtn = document.getElementById('reader-top');
  if (topBtn) {
    var syncTop = function () {
      var atBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 96;
      topBtn.hidden = window.scrollY < 480 || atBottom;
    };
    window.addEventListener('scroll', function () { window.requestAnimationFrame(syncTop); }, { passive: true });
    topBtn.addEventListener('click', function () {
      var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
    });
    syncTop();
  }

  // تغيير غلاف السلسلة لصاحبها
  var coverAdmin = document.getElementById('cover-admin');
  if (coverAdmin) {
    var authorId = coverAdmin.getAttribute('data-author') || '';
    var rootId = coverAdmin.getAttribute('data-root') || '';
    fetch('/api/me', { credentials: 'include' })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        var me = data && data.user;
        if (!me || !authorId || me.id !== authorId) return;
        coverAdmin.hidden = false;
        var button = document.getElementById('cover-change');
        var file = document.getElementById('cover-file');
        var note = document.getElementById('cover-note');
        button.addEventListener('click', function () { file.click(); });
        file.addEventListener('change', function () {
          var picked = file.files && file.files[0];
          if (!picked) return;
          if (['image/jpeg', 'image/png', 'image/webp'].indexOf(picked.type) === -1) {
            note.textContent = 'الغلاف لازم يكون صورة JPG أو PNG أو WebP.';
            file.value = '';
            return;
          }
          if (picked.size > 5 * 1024 * 1024) {
            note.textContent = 'حجم الغلاف أكبر من 5 ميجابايت.';
            file.value = '';
            return;
          }
          note.textContent = 'جارٍ رفع الغلاف…';
          var reader = new FileReader();
          reader.onload = function () {
            fetch('/api/posts/' + rootId + '/series-cover', {
              method: 'PUT',
              credentials: 'include',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ data: String(reader.result || '') }),
            })
              .then(function (res) { return res.json().then(function (body) { return { ok: res.ok, body: body }; }); })
              .then(function (result) {
                if (!result.ok) {
                  note.textContent = (result.body && result.body.message) || 'تعذّر رفع الغلاف.';
                  return;
                }
                note.textContent = 'تم تغيير الغلاف.';
                setTimeout(function () { location.reload(); }, 600);
              })
              .catch(function () { note.textContent = 'تعذّر رفع الغلاف.'; });
          };
          reader.onerror = function () { note.textContent = 'تعذّر قراءة الصورة.'; };
          reader.readAsDataURL(picked);
        });
      })
      .catch(function () {});
  }
})();
