import type { ErrorRequestHandler, Response } from 'express';
import { safeErrorMessage } from './db/pool.ts';

// The documented API error codes. Every error response uses exactly one of them.
export type ErrorCode =
  | 'invalid_request'
  | 'invalid_query'
  | 'invalid_word'
  | 'invalid_clue_note'
  | 'invalid_tag'
  | 'invalid_attempt'
  | 'pattern_not_found'
  | 'not_found'
  | 'duplicate_word'
  | 'payload_too_large'
  | 'internal_error';

export interface ErrorResponseBody {
  error: {
    code: ErrorCode;
    message: string;
  };
}

// A failure the route knows about: it carries the HTTP status and the documented code.
export class AppError extends Error {
  readonly status: number;
  readonly code: ErrorCode;

  constructor(status: number, code: ErrorCode, message: string) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
  }
}

function sendError(response: Response, status: number, code: ErrorCode, message: string) {
  const body: ErrorResponseBody = { error: { code, message } };
  response.status(status).json(body);
}

// body-parser adds a `type` such as "entity.parse.failed" or "entity.too.large" to its errors.
function bodyParserErrorType(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const type = (error as { type?: unknown }).type;
  return typeof type === 'string' ? type : undefined;
}

// The single error-handling middleware, mounted last. Express 5 forwards rejected promises from
// async handlers here, so route handlers can simply throw an AppError.
export const errorHandler: ErrorRequestHandler = (error, _request, response, next) => {
  // The response is already on its way; let Express close the connection.
  if (response.headersSent) {
    next(error);
    return;
  }

  if (error instanceof AppError) {
    sendError(response, error.status, error.code, error.message);
    return;
  }

  const type = bodyParserErrorType(error);
  if (type === 'entity.parse.failed') {
    sendError(response, 400, 'invalid_request', 'Request body must be valid JSON.');
    return;
  }
  if (type === 'entity.too.large') {
    sendError(response, 413, 'payload_too_large', 'Request body must be 10 KB or smaller.');
    return;
  }

  // Unexpected failure: log only a redacted message (never the raw error object, which may carry
  // secrets or connection details) and send a generic response.
  console.error(safeErrorMessage(error));
  sendError(response, 500, 'internal_error', 'Something went wrong.');
};
