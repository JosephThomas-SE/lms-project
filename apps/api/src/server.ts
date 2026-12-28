import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createPool } from './db/pool.js';

async function start() {
  const config = loadConfig();
  const pool = createPool(config.DATABASE_URL);
  const app = await buildApp(config, pool);

  const shutdown = async () => {
    await app.close();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  await app.listen({ host: config.API_HOST, port: config.API_PORT });
}

start().catch((err) => {
  console.error('Failed to start API server:', err);
  process.exit(1);
});
