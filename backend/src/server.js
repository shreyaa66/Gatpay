const config = require('./config');
const { createApp } = require('./app');
const { deliverDue } = require('./services/events');
const { reconcile } = require('./services/payments');

try {
  config.assertConfig();
} catch (err) {
  console.error(`${err.message}\n\nEdit backend/.env (see .env.example and README.md), then start again.`);
  process.exit(1);
}

const app = createApp();

app.listen(config.port, () => {
  console.log(`GatPay API listening on http://localhost:${config.port} (${config.mode.toUpperCase()} mode)`);
});

// Background workers.
function every(ms, name, fn) {
  let running = false;
  setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await fn();
    } catch (err) {
      console.error(`[${name}]`, err.message);
    } finally {
      running = false;
    }
  }, ms).unref();
}

if (config.workersEnabled) {
  every(5_000, 'webhooks', () => deliverDue());
  every(5 * 60_000, 'reconcile', () => reconcile());
}
