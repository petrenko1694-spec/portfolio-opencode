import { Router, type Request } from 'express';
import { AppError } from '../errors.ts';
import type { Repository } from '../repositories/types.ts';
import { isRecord } from '../validation.ts';

// The JSON parser leaves request.body undefined when a body has a non-JSON content type.
function hasUnparsedBody(request: Request): boolean {
  if (request.headers['transfer-encoding'] !== undefined) return true;
  const contentLength = request.headers['content-length'];
  return contentLength !== undefined && Number(contentLength) > 0;
}

export function createDrillRouter(repository: Repository): Router {
  const router = Router();

  router.post('/drill/top-up', async (request, response) => {
    // No body is required, but a supplied body that is not a JSON object is malformed input.
    if (
      (request.body === undefined && hasUnparsedBody(request)) ||
      (request.body !== undefined && !isRecord(request.body))
    ) {
      throw new AppError(400, 'invalid_request', 'Request body must be a JSON object.');
    }

    const added = await repository.topUpDeck();
    response.status(201).json({ added });
  });

  router.get('/drill/due', async (_request, response) => {
    const { patterns, dueCount } = await repository.getDueQueue();
    response.json({ patterns, dueCount });
  });

  return router;
}
