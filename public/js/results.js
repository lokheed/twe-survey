(function () {
  'use strict';
  var box = document.getElementById('results');
  if (!box) return;
  var src = box.getAttribute('data-src');
  var every = (parseInt(box.getAttribute('data-refresh'), 10) || 15) * 1000;

  function refresh() {
    if (document.hidden) return;
    fetch(src, { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) {
        if (r.status === 401) { location.reload(); throw new Error('signed out'); }
        if (!r.ok) throw new Error(r.status);
        return r.text();
      })
      .then(function (html) { box.innerHTML = html; })
      .catch(function () { /* keep showing last good data; retry next tick */ });
  }
  setInterval(refresh, every);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) refresh(); });
})();
