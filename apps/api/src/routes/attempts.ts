import { Router } from 'express';
import { AppError } from '../errors.ts';
import type { Repository } from '../repositories/types.ts';
import { validateNewAttempt } from '../validation.ts';

export function createAttemptsRouter(repository: Repository): Router {
  const router = Router();

  router.post('/attempts', async (request, response) => {
    const input = validateNewAttempt(request.body);
    if (!input.ok) {
      throw new AppError(400, input.code, input.message);
    }

    const result = await repository.createAttempt(input.value);
    // The repository returns null when a new attempt's pattern does not exist.
    if (!result) {
      throw new AppError(404, 'pattern_not_found', 'That word was not found.');
    }

    response.status(result.created ? 201 : 200).json({ attempt: result.attempt });
  });

  return router;
}
