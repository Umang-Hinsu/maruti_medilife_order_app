import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ProductImageError } from '../modules/product-images/image-error.js';

export const notFound: RequestHandler = (_req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
};

export const handleError: ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }
  if (error instanceof ProductImageError) {
    res.status(error.status).json({ error: { code: error.code, message: error.message } });
    return;
  }

  const status = typeof error === 'object' && error !== null && 'status' in error
    ? error.status
    : undefined;

  switch (status) {
    case 400:
      res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'Invalid request body' } });
      return;
    case 413:
      res.status(413).json({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' } });
      return;
    case 415:
      res.status(415).json({ error: { code: 'UNSUPPORTED_MEDIA_TYPE', message: 'Unsupported body encoding or charset' } });
      return;
    default:
      console.error('Unhandled API error');
      res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Internal server error' } });
  }
};
