import { Router } from 'express';
import type { Repository } from '../repositories/types.ts';

export function createStatsRouter(repository: Repository): Router {
  const router = Router();

  router.get('/stats', async (_request, response) => {
    response.json(await repository.getStats());
  });

  return router;
}
