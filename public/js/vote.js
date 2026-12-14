(function () {
  'use strict';
  var WORDS = ['', 'Not for me', 'It was OK', 'Good', 'Really good', 'Loved it!'];
  var form = document.querySelector('form.vote');
  if (!form) return;
  var ctx = document.getElementById('ctx');
  var btn = form.querySelector('.btn-vote');
  var groups = Array.prototype.slice.call(form.querySelectorAll('fieldset.q'));

  // 1) Backup device id in localStorage, in case the cookie gets cleared or blocked.
  try {
    var key = 'twe_did';
    var stored = localStorage.getItem(key);
    if (!stored && ctx) { stored = ctx.getAttribute('data-did'); localStorage.setItem(key, stored); }
    if (stored) form.elements.alt_did.value = stored;
  } catch (e) { /* storage disabled; cookie still works */ }

  // 2) Light device profile (hashed). Only used to flag possible repeats in the report.
  var parts = [
    navigator.userAgent, navigator.language, (navigator.languages || []).join(','),
    screen.width + 'x' + screen.height + 'x' + (window.devicePixelRatio || 1), screen.colorDepth,
    navigator.hardwareConcurrency || '', navigator.maxTouchPoints || '',
    (Intl.DateTimeFormat().resolvedOptions().timeZone || ''), navigator.platform || '',
  ].join('|');
  function setFp(v) { form.elements.fp.value = v; }
  if (window.crypto && crypto.subtle && window.TextEncoder) {
    crypto.subtle.digest('SHA-256', new TextEncoder().encode(parts)).then(function (buf) {
      setFp(Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''));
    }).catch(function () {});
  } else {
    var h = 5381;
    for (var i = 0; i < parts.length; i++) h = ((h << 5) + h + parts.charCodeAt(i)) | 0;
    setFp('d' + (h >>> 0).toString(16));
  }

  // 3) Star feedback + button state.
  function answered(g) { return !!g.querySelector('input:checked'); }
  function update() {
    var done = groups.filter(answered).length;
    var ready = done === groups.length;
    btn.setAttribute('aria-disabled', ready ? 'false' : 'true');
    if (ready) btn.textContent = btn.getAttribute('data-ready-text');
    else if (groups.length > 1 && done > 0) btn.textContent = (groups.length - done) + ' more to go';
    else btn.textContent = 'Tap the stars to rate';
  }
  groups.forEach(function (g) {
    var word = g.querySelector('.q__word');
    function showWord() {
      var c = g.querySelector('input:checked');
      word.textContent = c ? WORDS[+c.value] : ' ';
    }
    g.addEventListener('change', function () {
      showWord();
      update();
      if (navigator.vibrate) { try { navigator.vibrate(8); } catch (e) {} }
    });
    showWord();
  });
  update();

  form.addEventListener('submit', function (e) {
    var missing = groups.filter(function (g) { return !answered(g); });
    if (missing.length) {
      e.preventDefault();
      missing[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
      var first = missing[0].querySelector('input');
      if (first) first.focus({ preventScroll: true });
      return;
    }
    btn.classList.add('is-sending');
    btn.textContent = 'Sending…';
  });

  // Back-button from the thank-you page can show a stale form; reload to get the real state.
  window.addEventListener('pageshow', function (e) { if (e.persisted) location.reload(); });
})();
