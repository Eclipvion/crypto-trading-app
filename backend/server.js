const env = require('./src/config/env');
const { createApp, createServer } = require('./src/app');

if (require.main === module) {
  const gateway = createServer({ startUpstream: true });

  gateway
    .listen(env.PORT)
    .then(({ port }) => {
      console.log(
        `[Eclipvion Market Gateway] HTTP & WS (/ws) listening on port ${port}`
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
