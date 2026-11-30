import { createApp } from './app';
import { config } from './config';
import { closeDb } from './db/client';
import { seedDatabase } from './db/seed';
import { logInfo } from './lib/logger';

async function main() {
  if (process.env.AUTO_MIGRATE_SEED !== 'false') {
    await seedDatabase();
  }

  const app = createApp();
  const server = app.listen(config.port, () => {
    logInfo('server_started', { port: config.port, env: config.nodeEnv });
    console.log(`MediCore Backend listening on http://localhost:${config.port}`);
  });

  const shutdown = async (signal: string) => {
    logInfo('shutdown_initiated', { signal });
    server.close(async () => {
      await closeDb();
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
