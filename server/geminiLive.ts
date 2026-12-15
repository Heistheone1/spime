import { WebSocketServer, WebSocket } from 'ws';
import type http from 'node:http';
import { GoogleGenAI, LiveServerMessage, Modality } from '@google/genai';
import { hashToken, parseCookies } from './security';
import { db } from './db';

// Lazily initialised so environment variables are loaded before the SDK reads
// GEMINI_API_KEY, and so a missing key does not crash the whole server on boot.
let liveAi: GoogleGenAI | null = null;
function getLiveClient(): GoogleGenAI | null {
  if (!process.env.GEMINI_API_KEY) return null;
  if (!liveAi) {
    liveAi = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      apiVersion: 'v1beta',
    });
  }
  return liveAi;
}

// Model that exposes bidiGenerateContent for this API key; override with
// GEMINI_LIVE_MODEL to point at a different live/translate model.
const LIVE_MODEL = process.env.GEMINI_LIVE_MODEL || 'gemini-4-live-translate';

interface AuthedSocket extends WebSocket {
  userId?: string;
}

export function setupLiveTranslateServer(server: http.Server): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url || '', `http://${req.headers.host}`);
    if (url.pathname === '/ws/translate') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    }
  });

  wss.on('connection', async (ws: AuthedSocket, req) => {
    const url = new URL(req.url || '', `http://${req.headers.host}`);
    const queryToken = url.searchParams.get('token');
    const cookies = parseCookies(req);
    const token = queryToken || cookies.spime_session;

    if (!token) {
      ws.close(4001, 'Unauthorized');
      return;
    }

    const hashed = hashToken(token);
    const nowIso = new Date().toISOString();
    const row = db
      .prepare(
        `SELECT s.user_id, p.email_verified FROM user_sessions s
         JOIN profiles p ON p.id = s.user_id
         WHERE s.token_hash = ? AND s.revoked_at IS NULL AND s.expires_at > ? AND p.is_suspended = 0`
      )
      .get(hashed, nowIso) as { user_id: string; email_verified: number } | undefined;

    if (!row) {
      ws.close(4001, 'Unauthorized');
      return;
    }

    // Verification policy: live translation requires a verified address.
    if (row.email_verified !== 1) {
      ws.close(4003, 'Email verification required');
      return;
    }

    const client = getLiveClient();
    if (!client) {
      ws.send(JSON.stringify({ type: 'error', message: 'Live translation is not configured on this server.' }));
      ws.close(1011, 'Gemini not configured');
      return;
    }

    ws.userId = row.user_id;
    let targetLang = url.searchParams.get('lang') || 'es';

    let liveSession: any = null;
    let isConnected = false;

    const connectGeminiLive = async (lang: string) => {
      try {
        if (liveSession) {
          try { await liveSession.close(); } catch { /* ignore */ }
        }
        liveSession = await client.live.connect({
          model: LIVE_MODEL,
          config: {
            responseModalities: [Modality.AUDIO],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            // Ask the model to translate into the selected target language.
            translationConfig: {
              targetLanguageCode: lang,
              echoTargetLanguage: false,
            },
          },
          callbacks: {
            onmessage: (message: LiveServerMessage) => {
              const content = message.serverContent;
              if (content?.inputTranscription?.text) {
                if (ws.readyState === WebSocket.OPEN) {
                  ws.send(JSON.stringify({ type: 'inputTranscript', text: content.inputTranscription.text }));
                }
              }
              if (content?.outputTranscription?.text) {
                if (ws.readyState === WebSocket.OPEN) {
                  ws.send(JSON.stringify({ type: 'outputTranscript', text: content.outputTranscription.text }));
                }
              }
              for (const part of content?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  if (ws.readyState === WebSocket.OPEN) {
                    ws.send(JSON.stringify({ type: 'audio', audio: part.inlineData.data }));
                  }
                }
              }
            },
            onclose: () => {
              isConnected = false;
            },
            onerror: (err: any) => {
              console.error('Gemini Live error:', err);
              if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'error', message: err?.message || 'Translation connection error' }));
              }
            },
          },
        });
        isConnected = true;
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'ready', lang }));
        }
      } catch (err: any) {
        console.error('Failed to connect Gemini Live:', err);
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'error', message: err?.message || 'Failed to initialize live translation' }));
        }
      }
    };

    void connectGeminiLive(targetLang);

    ws.on('message', async (raw) => {
      try {
        const data = JSON.parse(raw.toString());
        if (data.type === 'setLanguage' && data.lang) {
          targetLang = data.lang;
          await connectGeminiLive(targetLang);
          return;
        }
        if (data.audio && liveSession && isConnected) {
          await liveSession.sendRealtimeInput({
            audio: { data: data.audio, mimeType: 'audio/pcm;rate=16000' },
          });
        }
      } catch (err) {
        console.error('Live translate message error:', err);
      }
    });

    ws.on('close', () => {
      if (liveSession) {
        try { liveSession.close(); } catch { /* ignore */ }
      }
    });
  });

  return wss;
}
