import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import dotenv from 'dotenv';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { db, initDatabase } from './server/db';
import { createApiRouter } from './server/api';
import { broadcastToConversation, setupRealtimeServer } from './server/realtime';
import { setupLiveTranslateServer } from './server/geminiLive';
import { resolveSafeUploadPath } from './server/security';

dotenv.config();

async function startServer(): Promise<void> {
  initDatabase();

  const app = express();
  app.set('trust proxy', true);

  app.use('/api', createApiRouter());

  const server = http.createServer(app);
  setupRealtimeServer(server);
  setupLiveTranslateServer(server);

  // Server-side Disappearing Message Expiration Worker (runs every 2 seconds)
  // Strictly exempts any message recorded in message_saved_states (Keep Forever)
  setInterval(() => {
    try {
      const nowIso = new Date().toISOString();
      const expiredMessages = db
        .prepare(
          `SELECT m.id, m.conversation_id
           FROM messages m
           WHERE m.expires_at IS NOT NULL
             AND m.expires_at <= ?
             AND NOT EXISTS (SELECT 1 FROM message_saved_states s WHERE s.message_id = m.id)`
        )
        .all(nowIso) as Array<{ id: string; conversation_id: string }>;

      if (expiredMessages.length === 0) return;

      for (const msg of expiredMessages) {
        const atts = db
          .prepare(
            `SELECT a.media_asset_id, ma.storage_path
             FROM message_attachments a
             LEFT JOIN media_assets ma ON ma.id = a.media_asset_id
             WHERE a.message_id = ?`
          )
          .all(msg.id) as Array<{ media_asset_id: string | null; storage_path: string | null }>;

        for (const att of atts) {
          if (att.storage_path) {
            const safe = resolveSafeUploadPath(att.storage_path);
            if (safe && fs.existsSync(safe)) {
              fs.unlinkSync(safe);
            }
          }
          if (att.media_asset_id) {
            db.prepare('DELETE FROM media_assets WHERE id = ?').run(att.media_asset_id);
          }
        }

        db.prepare('DELETE FROM messages WHERE id = ?').run(msg.id);
        broadcastToConversation(msg.conversation_id, 'message:expired', {
          id: msg.id,
          conversationId: msg.conversation_id,
        });
        broadcastToConversation(msg.conversation_id, 'conversation:updated', {
          conversationId: msg.conversation_id,
        });
      }
    } catch (err) {
      console.error('Expiration worker error:', err);
    }
  }, 2000);

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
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

  const port = Number(process.env.PORT || 3000);
  server.listen(port, '0.0.0.0', () => {
    console.log(`SPIME server running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start SPIME server:', err);
  process.exit(1);
});
