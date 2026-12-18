import { Router } from 'express';
import { AppError } from '../errors.ts';
import type { Repository } from '../repositories/types.ts';
import { validateNewPattern, validatePatternId } from '../validation.ts';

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

  router.delete('/patterns/:id', async (request, response) => {
    const id = validatePatternId(request.params.id);
    if (!id.ok) {
      throw new AppError(400, id.code, id.message);
    }

    const deleted = await repository.deletePattern(id.value);
    if (!deleted) {
      throw new AppError(404, 'pattern_not_found', 'That word was not found.');
    }

    response.status(204).end();
  });

  return router;
}
