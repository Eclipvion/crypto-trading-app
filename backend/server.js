const env = require('./src/config/env');
const { getLanAddresses } = require('./src/config/networkInfo');
const { createApp, createServer } = require('./src/app');

if (require.main === module) {
  const gateway = createServer({ startUpstream: true });

  gateway
    .listen(env.PORT, env.HOST)
    .then(({ port }) => {
      const lanList = getLanAddresses();
      console.log(`\n[Eclipvion Market Gateway] Ready on ${env.HOST}:${port}`);
      console.log(`  ➜ Local API & WS:    http://localhost:${port}  (ws://localhost:${port}/ws)`);
      if (lanList.length > 0) {
        for (const item of lanList) {
          console.log(
            `  ➜ Network (${item.name}): http://${item.address}:${port}  |  Frontend LAN: http://${item.address}:3000`
          );
        }
      }
      console.log('');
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
