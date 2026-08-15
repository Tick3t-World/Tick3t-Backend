import { buildApp } from './app';
import { config } from './config';
import { startWorkers } from './lib/queue';
import prisma from './lib/prisma';

async function start() {
  const app = await buildApp();

  // Graceful shutdown
  const shutdown = async (signal: string) => {
    app.log.info(`Received ${signal}, shutting down...`);
    await app.close();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));

  // Start BullMQ workers (fire and forget — they run in background)
  try {
    startWorkers();
  } catch (err) {
    app.log.warn('Queue workers not started (Redis may be unavailable): ' + (err as Error).message);
  }

  // Verify DB connection
  try {
    await prisma.$queryRaw`SELECT 1`;
    app.log.info('Database connected');
  } catch (err) {
    app.log.error('Database connection failed: ' + (err as Error).message);
    if (config.env === 'production') process.exit(1);
  }

  // Start listening
  await app.listen({ port: config.port, host: config.host });
  app.log.info(`Server listening on ${config.host}:${config.port}`);
  app.log.info(`API docs: http://localhost:${config.port}/docs`);
}

start().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
