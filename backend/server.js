const env = require('./src/config/env');
const { createApp, createServer } = require('./src/app');

if (require.main === module) {
  const gateway = createServer({ startUpstream: true });

  if (env.HOST === '0.0.0.0' && !env.API_TOKEN) {
    console.warn(
      '[Eclipvion Market Gateway] WARNING: Binding to 0.0.0.0 without API_TOKEN configured. Set API_TOKEN when exposing outside localhost.'
    );
  }

  gateway
    .listen(env.PORT, env.HOST)
    .then(({ port }) => {
      console.log(
        `[Eclipvion Market Gateway] HTTP & WS (/ws) listening on ${env.HOST}:${port}`
      );
    })
    .catch((err) => {
      console.error('[Eclipvion Market Gateway] Failed to start server:', err);
      process.exit(1);
    });

  const handleSignal = async (signal) => {
    console.log(`[Eclipvion Market Gateway] Received ${signal}, shutting down cleanly...`);
    try {
      await gateway.close();
      process.exit(0);
    } catch (err) {
      console.error('[Eclipvion Market Gateway] Error during shutdown:', err);
      process.exit(1);
    }
  };

  process.once('SIGINT', () => handleSignal('SIGINT'));
  process.once('SIGTERM', () => handleSignal('SIGTERM'));
}

module.exports = {
  createApp,
  createServer,
};
