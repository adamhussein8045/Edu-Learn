import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { initDatabase } from './db';
import { createApiRouter } from './routes';
import { globalErrorMiddleware } from './errorHandler';

let initialized = false;

export function createExpressApp(): express.Express {
  if (!initialized) {
    initDatabase();
    initialized = true;
  }

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));

  // Local preview upload serving (confined safely inside ./uploads)
  const uploadDir = path.resolve(process.cwd(), process.env.STORAGE_UPLOAD_DIR || './uploads');
  if (!process.env.VERCEL) {
    fs.mkdirSync(uploadDir, { recursive: true });
    app.get('/uploads/:filename', (req, res) => {
      const safeName = path.basename(req.params.filename);
      const resolved = path.resolve(uploadDir, safeName);
      if (!resolved.startsWith(uploadDir + path.sep) || !fs.existsSync(resolved)) {
        res.status(404).end();
        return;
      }
      res.sendFile(resolved);
    });
  }

  app.use('/api', createApiRouter());
  app.use(globalErrorMiddleware);
  return app;
}
