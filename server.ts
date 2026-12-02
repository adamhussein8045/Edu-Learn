import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { createExpressApp } from './src/server/app';
import { attachWebSocketServer } from './src/server/ws';

async function startServer(): Promise<void> {
  const app = createExpressApp();
  const server = http.createServer(app);
  attachWebSocketServer(server);

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  server.listen(port, '0.0.0.0', () => {
    console.log(`EDU LEARN server running at http://localhost:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start EDU LEARN server:', err);
  process.exit(1);
});
