const path = require('path');
const fs = require('fs');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const config = require('./config');
const { pool } = require('./db');
const { errorHandler, notFoundHandler } = require('./lib/errors');
const { requireJsonForWrites } = require('./middleware/auth');
const { razorpayWebhook } = require('./routes/providerWebhook');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const FRONTEND_DIST = path.join(__dirname, '..', '..', 'frontend', 'dist');

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', config.trustProxy);

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", 'https://checkout.razorpay.com', 'https://*.razorpay.com'],
        frameSrc: ['https://*.razorpay.com'],
        connectSrc: ["'self'", 'https://*.razorpay.com'],
        imgSrc: ["'self'", 'data:', 'https:'],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
      },
    },
  }));

  // Must come before express.json(): the signature covers the raw bytes.
  app.post('/webhooks/razorpay', express.raw({ type: '*/*', limit: '1mb' }), razorpayWebhook);

  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  app.get('/health', async (req, res) => {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', mode: config.mode });
  });

  app.use('/v1', require('./routes/v1'));
  app.use('/api/checkout', require('./routes/checkout'));
  app.use('/api/auth', requireJsonForWrites, require('./routes/auth').router);
  app.use('/api/admin', requireJsonForWrites, require('./routes/admin'));
  app.use('/api', requireJsonForWrites, require('./routes/dashboard'));

  // Hosted checkout page.
  app.get('/pay/:orderId', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'pay.html')));
  app.use('/static', express.static(PUBLIC_DIR, { index: false }));

  // In production the built dashboard is served from here too.
  if (fs.existsSync(FRONTEND_DIST)) {
    app.use(express.static(FRONTEND_DIST, { index: false }));
    app.get(/^\/(?!api\/|v1\/|webhooks\/|static\/|pay\/).*/, (req, res) => res.sendFile(path.join(FRONTEND_DIST, 'index.html')));
  }

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

module.exports = { createApp };
