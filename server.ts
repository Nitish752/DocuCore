import 'dotenv/config';
import path from 'node:path';
import express from 'express';
import { createApp } from './server/app.ts';
import { createDatabaseContext, runPhase1Migrations } from './server/db/client.ts';
import { createLogger } from './server/lib/logger.ts';
import { LocalMemoryJobQueueStub } from './server/providers/queue.ts';
import { LocalStorageProvider } from './server/providers/storage.ts';

async function bootstrap(): Promise<void> {
  const logger = createLogger();
  const port = Number(process.env.PORT || 3000);
  const host = '0.0.0.0';

  const db = await createDatabaseContext();
  await runPhase1Migrations(db);

  const storageRoot = process.env.STORAGE_ROOT || path.resolve(process.cwd(), '.edip-storage');
  const storage = new LocalStorageProvider(storageRoot);
  await storage.healthCheck();

  const queue = new LocalMemoryJobQueueStub();

  const app = createApp({ db, storage, queue, logger });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(port, host, () => {
    logger.info('EDIP server listening', {
      port,
      host,
      dbEngine: db.engine,
      storageProvider: storage.providerName,
      queueProvider: queue.providerName,
    });
  });

  const shutdown = async () => {
    logger.info('Shutting down EDIP server');
    server.close(async () => {
      await db.close();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  console.error(JSON.stringify({ level: 'error', message: 'Fatal startup failure', error: String(err) }));
  process.exit(1);
});
