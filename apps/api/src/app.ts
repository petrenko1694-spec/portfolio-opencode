import express, { type Express } from 'express';
import { AppError, errorHandler } from './errors.ts';
import type { Repository } from './repositories/types.ts';
import { createAttemptsRouter } from './routes/attempts.ts';
import { createDrillRouter } from './routes/drill.ts';
import { createPatternsRouter } from './routes/patterns.ts';
import { createSearchRouter } from './routes/search.ts';
import { createStatsRouter } from './routes/stats.ts';
import { versionRouter } from './routes/version.ts';

export interface CreateAppOptions {
  repository: Repository;
  dictionaryWords: readonly string[];
}

// Builds the whole Express app. The injected repository and word list are the seams that the
// route tests replace with fakes.
export function createApp({ repository, dictionaryWords }: CreateAppOptions): Express {
  const app = express();
  const emptyJsonBodyRequests = new WeakSet<object>();
  const bodyRequiredPaths = /^\/api\/(?:attempts|patterns)\/?$/;

  // Request bodies are JSON of at most 10 KB; parse failures are mapped in errorHandler.
  // body-parser turns an empty JSON body into `{}`; remember it so routes that require an
  // object body reject it as `invalid_request` instead of validating missing fields.
  app.use(
    express.json({
      limit: '10kb',
      verify: (request, _response, buffer) => {
        if (buffer.length === 0) emptyJsonBodyRequests.add(request);
      },
    }),
  );
  app.use((request, _response, next) => {
    if (
      request.method === 'POST' &&
      bodyRequiredPaths.test(request.path) &&
      emptyJsonBodyRequests.has(request)
    ) {
      next(new AppError(400, 'invalid_request', 'Request body must be a JSON object.'));
      return;
    }
    next();
  });
  // Express automatically answers OPTIONS for matched routes and HEAD for GET routes. The
  // API contract treats every unsupported method as an unknown route, so reject those two
  // before a router can produce a 200/text response instead of the JSON 404 envelope.
  app.use('/api', (request, _response, next) => {
    if (request.method === 'OPTIONS' || request.method === 'HEAD') {
      next(
        new AppError(
          404,
          'not_found',
          `Route ${request.method} ${request.originalUrl} not found.`,
        ),
      );
      return;
    }
    next();
  });
  app.use('/api', versionRouter);
  app.use('/api', createSearchRouter(dictionaryWords));
  app.use('/api', createPatternsRouter(repository));
  app.use('/api', createDrillRouter(repository));
  app.use('/api', createAttemptsRouter(repository));
  app.use('/api', createStatsRouter(repository));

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
