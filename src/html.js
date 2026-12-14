'use strict';
// Tiny auto-escaping HTML template helper.
//   html`<p>${userText}</p>`   -> userText is escaped
//   html`<div>${raw(trusted)}</div>` -> inserted as-is
//   nested html`` results and arrays are inserted without double-escaping.

class Raw {
  constructor(s) { this.s = s; }
  toString() { return this.s; }
}

const raw = (s) => new Raw(String(s));

function escape(s) {
  return String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function render(v) {
  if (v == null || v === false) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(render).join('');
  return escape(v);
}

function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) out += render(values[i]) + strings[i + 1];
  return new Raw(out);
}

module.exports = { html, raw, escape, Raw };
