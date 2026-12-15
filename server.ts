import 'dotenv/config';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { db, initDatabase } from './server/db';
import { setupRealtimeServer, broadcastToConversation } from './server/realtime';
import { setupLiveTranslateServer } from './server/geminiLive';
import { createApiRouter } from './server/api';
import { isProductionRuntime } from './server/env';
import { resolveTrustProxyHops } from './server/clientIp';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = isProductionRuntime();
const DIST_DIR = path.resolve(process.cwd(), 'dist');

async function startServer(): Promise<void> {
  initDatabase();

  const app = express();
  app.disable('x-powered-by');

  // Render terminates TLS at exactly one edge proxy hop. Trust that many hops
  // so Express computes the client IP from the right side of X-Forwarded-For;
  // never read the leftmost (client-supplied) value directly. Outside Render
  // the default is zero hops, so forwarded headers are ignored.
  const trustProxyHops = resolveTrustProxyHops();
  app.set('trust proxy', trustProxyHops);

  // Baseline security headers. TLS termination is expected at the reverse proxy
  // in production; cookies are marked Secure when NODE_ENV=production.
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
    next();
  });

  app.use('/api', express.json({ limit: '10mb' }));
  app.use('/api', createApiRouter());
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

  // Serve uploaded media files through the authorized API only.
  // Raw /uploads is intentionally not exposed: every media read goes through
  // /api/media/:assetId, which checks conversation membership and view-once state.

  // Serve src/assets in dev only (for seeded image paths like /src/assets/images/...)
  // In production the dist/ bundle is served instead; /src/assets would fall
  // through to index.html and return HTML for asset requests.
  if (!isProductionRuntime()) {
    app.use('/src/assets', express.static(path.resolve(process.cwd(), 'src', 'assets')));
  }

  // In production serve the built frontend
  if (IS_PROD && fs.existsSync(DIST_DIR)) {
    app.use(express.static(DIST_DIR));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  }

  const server = http.createServer(app);
  const wss = setupRealtimeServer(server);
  setupLiveTranslateServer(server);

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`Port ${PORT} is already in use. Stop the existing SPIME process or set PORT.`);
    } else {
      console.error('[server error]', err);
    }
    process.exit(1);
  });

  // Render (and any container host) requires listening on all interfaces.
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`SPIME server running on http://0.0.0.0:${PORT}`);
    console.log(
      `  Trusted proxy hops: ${trustProxyHops === false ? 'none (forwarded headers ignored)' : trustProxyHops}`
    );
    if (!IS_PROD) {
      console.log(`  API:      http://localhost:${PORT}/api`);
      console.log(`  Frontend: run "npx vite" separately (proxied to :${PORT})`);
    }
  });

  // Disappearing message expiration worker — runs every 5 seconds
  const expirationWorker = setInterval(() => {
    try {
      const now = new Date().toISOString();
      const expired = db
        .prepare(
          `SELECT m.id, m.conversation_id FROM messages m
           WHERE m.expires_at IS NOT NULL AND m.expires_at <= ? AND m.is_deleted = 0
             AND NOT EXISTS (SELECT 1 FROM message_saved_states ss WHERE ss.message_id = m.id)
           LIMIT 50`
        )
        .all(now) as Array<{ id: string; conversation_id: string }>;

      for (const msg of expired) {
        db.prepare("UPDATE messages SET is_deleted = 1, content = '', updated_at = ? WHERE id = ?").run(now, msg.id);
        broadcastToConversation(msg.conversation_id, 'message:expired', {
          id: msg.id,
          conversationId: msg.conversation_id,
        });
      }
    } catch (err) {
      console.error('[expiration worker]', err);
    }
  }, 5000);
  expirationWorker.unref();

  const shutdown = (signal: string) => {
    console.log(`\n${signal} received, shutting down SPIME...`);
    clearInterval(expirationWorker);
    try {
      wss.close();
      server.close(() => process.exit(0));
    } catch {
      process.exit(0);
    }
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason: unknown) => {
    console.error('[unhandledRejection]', reason);
  });
}

startServer().catch((err) => {
  console.error('Server startup error:', err);
  process.exit(1);
});
