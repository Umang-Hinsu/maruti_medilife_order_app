import { Router, type RequestHandler } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { requireAuthentication } from '../auth/router.js';
import type { AuthService } from '../auth/service.js';
import { ProductImageError } from './image-error.js';
import type { createImageMutations } from './image-mutations.js';
import { maxImageBytes, validateCompressedWebp } from './image-validation.js';

const input = z.strictObject({ expectedImageVersion: z.string().regex(/^(0|[1-9][0-9]{0,18})$/),
  mutationRequestId: z.uuid().transform((value) => value.toLowerCase()) });
const upload = multer({ storage: multer.memoryStorage(),
  limits: { fileSize: maxImageBytes + 1, files: 1, fields: 2, parts: 4, fieldSize: 128 } }).single('image');
const parseMultipart: RequestHandler = (req, res, next) => {
  if (!req.is('multipart/form-data')) return next(new ProductImageError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Use multipart form data.'));
  upload(req, res, (error: unknown) => {
    if (!error) return next();
    next(error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE'
      ? new ProductImageError(413, 'IMAGE_TOO_LARGE', 'The compressed image exceeds 300 KB.')
      : new ProductImageError(400, 'INVALID_IMAGE_REQUEST', 'Provide one image and the expected mutation fields.'));
  });
};

export function createProductImageRouter(auth: AuthService, origin: string | undefined, store: ReturnType<typeof createImageMutations>) {
  const router = Router();
  const protect: RequestHandler[] = [requireAuthentication(auth), (req, res, next) => {
    if (!origin || req.get('origin') !== origin || req.get('x-csrf-protection') !== '1') {
      return next(new ProductImageError(403, 'CSRF_REJECTED', 'Request origin or CSRF header is invalid.'));
    }
    next();
  }];
  const mutate: RequestHandler = async (req, res) => {
    const productId = z.uuid().safeParse(req.params.id);
    const payload = input.safeParse(req.body);
    if (!productId.success || !payload.success || (req.method === 'POST' && !req.file)) {
      throw new ProductImageError(400, 'INVALID_IMAGE_REQUEST', 'Provide a product UUID, expected image version, request ID and an image for upload.');
    }
    const image = req.file && await validateCompressedWebp(req.file.buffer, req.file.mimetype);
    const data = await store.mutate(res.locals.user.id, productId.data.toLowerCase(),
      { id: payload.data.mutationRequestId, version: payload.data.expectedImageVersion, image });
    res.json({ data });
  };
  router.post('/products/:id/image', ...protect, parseMultipart, mutate);
  router.delete('/products/:id/image', ...protect, mutate);
  return router;
}
