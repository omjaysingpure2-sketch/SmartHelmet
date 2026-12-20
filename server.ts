import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { DETECTION_MODEL, isModelConfigured } from './server/aiDetector.ts';
import { createApiApp } from './server/app.ts';

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  const app = createApiApp();
  const httpServer = http.createServer(app);

  // Mount Vite middleware in development, static dist/ in production
  const isProd = process.env.NODE_ENV === 'production';
  const disableHmr = process.env.DISABLE_HMR === 'true';
  if (!isProd) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ...(disableHmr
          ? { hmr: false, ws: false }
          : { ws: { server: httpServer } }),
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`HelmGuard AI server running on http://0.0.0.0:${PORT}`);
    console.log(`AI Detection Model (${DETECTION_MODEL}): ${isModelConfigured() ? 'Configured' : 'GEMINI_API_KEY Missing'}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start HelmGuard AI server:', err);
  process.exit(1);
});
