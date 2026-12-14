'use strict';
const path = require('path');
const express = require('express');
const config = require('./src/config');
const { db } = require('./src/db');
const { securityHeaders } = require('./src/security');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', config.trustProxy);
app.use(securityHeaders);

app.use(express.static(path.join(config.ROOT, 'public'), {
  maxAge: config.isProd ? '7d' : 0,
  index: false,
}));

app.get('/healthz', (req, res) => res.type('text').send('ok'));
app.get('/', (req, res) => res.redirect('/admin'));

app.use('/', require('./src/routes/vote'));
app.use('/admin', require('./src/routes/admin'));

app.use((req, res) => res.status(404).type('text').send('Not found'));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).type('text').send('Something went wrong. Please try again.');
});

const server = app.listen(config.port, config.host, () => {
  console.log(`TWE Wine Walk Poll listening on http://${config.host}:${config.port}  (QR base URL: ${config.baseUrl})`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
