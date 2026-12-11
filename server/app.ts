import crypto from 'node:crypto';
import express, { type Express } from 'express';
import { WORKSPACES } from '../shared/workspaces.ts';
import type { SystemHealthResponse } from '../shared/types.ts';
import { createAuthAndOrgRouter } from './api/v1/auth-and-orgs.ts';
import { createDocumentsAndPipelineRouter } from './api/v1/documents-and-pipeline.ts';
import { createReviewSchemasAndOpsRouter } from './api/v1/review-schemas-and-ops.ts';
import type { DatabaseContext } from './db/client.ts';
import { createErrorHandler, NotFoundError } from './lib/errors.ts';
import { createRateLimiter } from './lib/rate-limit.ts';
import type { Logger } from './lib/logger.ts';
import { HybridOcrService } from './ocr/sidecar-adapter.ts';
import type { OcrProvider } from './ocr/types.ts';
import type { JobQueueProvider } from './providers/queue.ts';
import type { StorageProvider } from './providers/storage.ts';
import { WebhookDispatcher } from './webhooks/dispatcher.ts';

export interface AppDependencies {
  db: DatabaseContext;
  storage: StorageProvider;
  queue: JobQueueProvider;
  logger: Logger;
  ocr?: OcrProvider;
  corsOrigins?: string[];
}

export function createApp(deps: AppDependencies): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  const allowedOrigins = (
    deps.corsOrigins ??
    (process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',').map((s) => s.trim()) : [])
  ).filter(Boolean);

  app.use((req, res, next) => {
    const requestId =
      (req.headers['x-request-id'] as string | undefined) || `req_${crypto.randomUUID()}`;
    req.headers['x-request-id'] = requestId;
    res.setHeader('X-Request-Id', requestId);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    if (process.env.NODE_ENV === 'production') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    res.setHeader('Referrer-Policy', 'no-referrer');

    const origin = req.headers.origin;
    if (origin && allowedOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Idempotency-Key');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    next();
  });

  app.use(express.json({ limit: '2mb' }));

  app.get('/api/v1/health', async (_req, res, next) => {
    try {
      let dbConnected = false;
      let rlsSupported = false;
      let migrationApplied = false;

      try {
        await deps.db.queryRaw('SELECT 1 AS ok');
        dbConnected = true;

        const rlsRows = await deps.db.queryRaw<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
          `SELECT relrowsecurity, relforcerowsecurity
           FROM pg_class
           WHERE relname = 'documents'
           LIMIT 1`,
        );
        if (rlsRows.length > 0) {
          migrationApplied = true;
          rlsSupported = Boolean(rlsRows[0].relrowsecurity && rlsRows[0].relforcerowsecurity);
        }
      } catch (dbErr) {
        deps.logger.error('Database health probe failed', {
          error: dbErr instanceof Error ? dbErr.message : 'unknown',
        });
      }

      const [storageReady, queueReady] = await Promise.all([
        deps.storage.healthCheck().catch(() => false),
        deps.queue.healthCheck().catch(() => false),
      ]);

      const healthy = dbConnected && rlsSupported && migrationApplied && storageReady && queueReady;
      const body: SystemHealthResponse = {
        status: healthy ? 'healthy' : 'degraded',
        service: 'DocuCore — Enterprise Document Intelligence Platform',
        phase: 'Phases 1-9 Core Platform',
        timestamp: new Date().toISOString(),
        database: {
          engine: deps.db.engine,
          connected: dbConnected,
          rlsSupported,
          migrationApplied,
        },
        storage: {
          provider: deps.storage.providerName,
          ready: storageReady,
        },
        queue: {
          provider: 'pg-boss-interface',
          ready: queueReady,
        },
      };

      res.status(healthy ? 200 : 503).json(body);
    } catch (err) {
      next(err);
    }
  });

  app.get('/api/v1/workspaces', (_req, res) => {
    res.json({
      phase: 'Phases 1-9 Core Platform',
      totalWorkspaces: WORKSPACES.length,
      workspaces: WORKSPACES,
    });
  });

  const ocr = deps.ocr ?? new HybridOcrService();
  const webhooks = new WebhookDispatcher(deps.db, deps.logger);

  const authLimiter = createRateLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 60, keyPrefix: 'auth' });
  const uploadLimiter = createRateLimiter({ windowMs: 60 * 1000, maxRequests: 120, keyPrefix: 'upload' });

  app.use('/api/v1/auth/login', authLimiter);
  app.use('/api/v1/auth/register', authLimiter);
  app.use('/api/v1/documents', uploadLimiter);

  app.use('/api/v1', createAuthAndOrgRouter(deps.db));
  app.use(
    '/api/v1',
    createDocumentsAndPipelineRouter({
      db: deps.db,
      storage: deps.storage,
      ocr,
      logger: deps.logger,
      webhooks,
    }),
  );
  app.use('/api/v1', createReviewSchemasAndOpsRouter({ db: deps.db, webhooks }));

  app.use('/api', (_req, _res, next) => {
    next(new NotFoundError('API endpoint not found'));
  });

  app.use(createErrorHandler(deps.logger));
  return app;
}
