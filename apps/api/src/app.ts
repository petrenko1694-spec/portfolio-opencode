import express, { type Express } from 'express';
import { errorHandler } from './errors.ts';
import type { Repository } from './repositories/types.ts';
import { createAttemptsRouter } from './routes/attempts.ts';
import { createDrillRouter } from './routes/drill.ts';
import { createPatternsRouter } from './routes/patterns.ts';
import { createSearchRouter } from './routes/search.ts';
import { versionRouter } from './routes/version.ts';

export interface CreateAppOptions {
  repository: Repository;
  dictionaryWords: readonly string[];
}

// Builds the whole Express app. The injected repository and word list are the seams that the
// route tests replace with fakes.
export function createApp({ repository, dictionaryWords }: CreateAppOptions): Express {
  const app = express();

  // Request bodies are JSON of at most 10 KB; parse failures are mapped in errorHandler.
  app.use(express.json({ limit: '10kb' }));
  app.use('/api', versionRouter);
  app.use('/api', createSearchRouter(dictionaryWords));
  app.use('/api', createPatternsRouter(repository));
  app.use('/api', createDrillRouter(repository));
  app.use('/api', createAttemptsRouter(repository));

  // Every unknown /api route returns the documented JSON 404 instead of Express's HTML page.
  app.use('/api', (request, response) => {
    response.status(404).json({
      error: {
        code: 'not_found',
        message: `Route ${request.method} ${request.originalUrl} not found.`,
      },
    });
  });

  // Must be last: Express 5 forwards errors thrown in async handlers to it.
  app.use(errorHandler);

  return app;
}
