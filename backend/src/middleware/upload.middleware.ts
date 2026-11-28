import type { RequestHandler } from 'express';
import multer from 'multer';

const MULTIPART_ALLOWANCE = 65_536;

export function receiveLedger(maxFileBytes: number, fieldCount = 0): RequestHandler {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxFileBytes + 1, files: 1, fields: fieldCount, parts: fieldCount + 2, fieldSize: 256 },
  }).single('file');

  return (req, res, next) => {
    if (!req.is('multipart/form-data')) {
      res.status(415).json({ error: { code: 'INVALID_UPLOAD_TYPE', message: 'Use multipart/form-data with a file field.' } });
      return;
    }
    if (Number(req.get('content-length')) > maxFileBytes + MULTIPART_ALLOWANCE) {
      res.status(413).json({ error: { code: 'UPLOAD_TOO_LARGE', message: 'Workbook upload exceeds the configured limit.' } });
      return;
    }

    upload(req, res, (error: unknown) => {
      if ((error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE')
          || (req.file && req.file.size > maxFileBytes)) {
        res.status(413).json({ error: { code: 'UPLOAD_TOO_LARGE', message: 'Workbook upload exceeds the configured limit.' } });
        return;
      }
      if (error || !req.file?.size) {
        res.status(400).json({ error: { code: 'INVALID_UPLOAD', message: 'Send exactly one nonempty file in the file field.' } });
        return;
      }
      next();
    });
  };
}

