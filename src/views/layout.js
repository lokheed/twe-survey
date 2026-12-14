'use strict';
const { html } = require('../html');

const ASSET_VERSION = Date.now().toString(36); // cache-bust static assets per deploy/restart

function asset(p) {
  return `${p}?v=${ASSET_VERSION}`;
}

/** Mobile attendee page shell. */
function attendeePage({ title, body, scripts = [] }) {
  return html`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#262829">
<meta name="robots" content="noindex">
<title>${title}</title>
<link rel="preload" href="/fonts/montserrat-latin-var.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${asset('/css/base.css')}">
<link rel="stylesheet" href="${asset('/css/vote.css')}">
<link rel="icon" href="/img/favicon.svg" type="image/svg+xml">
</head>
<body class="attendee">
<header class="brandbar">
  <img src="/img/twe-logo-white.png" alt="Theater West End" width="375" height="84">
  <div class="brandbar__sub">Wine Walk</div>
</header>
<main class="attendee__main">
${body}
</main>
<footer class="attendee__foot">
  Proceeds support <a href="https://theaterwestend.com/" rel="noopener">Theater West End</a>, Sanford&nbsp;FL.
  <br>Please sip responsibly.
</footer>
${scripts.map((s) => html`<script src="${asset(s)}" defer></script>`)}
</body>
</html>`;
}

/** Admin page shell. */
function adminPage({ title, body, active = '', scripts = [], bodyClass = '', bare = false }) {
  const nav = (href, label, key) => html`<a href="${href}" class="${active === key ? 'is-active' : ''}">${label}</a>`;
  return html`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title} · TWE Wine Walk Admin</title>
<link rel="preload" href="/fonts/montserrat-latin-var.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${asset('/css/base.css')}">
<link rel="stylesheet" href="${asset('/css/admin.css')}">
<link rel="icon" href="/img/favicon.svg" type="image/svg+xml">
</head>
<body class="admin ${bodyClass}">
${bare ? '' : html`<header class="adminbar">
  <a class="adminbar__brand" href="/admin">
    <img src="/img/twe-logo-white.png" alt="Theater West End" width="200" height="45">
    <span>Wine Walk Poll</span>
  </a>
  <nav class="adminbar__nav">
    ${nav('/admin', 'Events', 'events')}
    ${nav('/admin/businesses', 'Businesses', 'businesses')}
    <form method="post" action="/admin/logout"><button type="submit" class="linklike">Sign out</button></form>
  </nav>
</header>`}
<main class="admin__main">
${body}
</main>
${scripts.map((s) => html`<script src="${asset(s)}" defer></script>`)}
</body>
</html>`;
}

module.exports = { attendeePage, adminPage, asset };
