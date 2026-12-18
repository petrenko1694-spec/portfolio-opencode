import { Router } from 'express';
import { AppError } from '../errors.ts';
import type { Repository } from '../repositories/types.ts';
import { validateNewPattern } from '../validation.ts';

export function createPatternsRouter(repository: Repository): Router {
  const router = Router();

  router.get('/patterns', async (_request, response) => {
    const patterns = await repository.listPatterns();
    response.json({ patterns });
  });

  router.post('/patterns', async (request, response) => {
    const input = validateNewPattern(request.body);
    if (!input.ok) {
      throw new AppError(400, input.code, input.message);
    }

    const pattern = await repository.createPattern(input.value);
    // The repository returns null when the normalized word is already saved.
    if (!pattern) {
      throw new AppError(409, 'duplicate_word', 'That word is already in your deck.');
    }

    response.status(201).json({ pattern });
  });

  return router;
}
