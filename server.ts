/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import dotenv from 'dotenv';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import {
  MusicGenerationMode,
  Scale,
  type LiveMusicGenerationConfig,
  type LiveMusicServerMessage,
  type LiveMusicSession,
  type WeightedPrompt,
} from '@google/genai';
import { getMusicAiClient, LIVE_MUSIC_MODEL, sanitizeErrorMessage } from './server/gemini.ts';

// Load local environment variables without overriding injected runtime env vars
dotenv.config({ path: '.env.local' });
dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distDir = path.resolve(__dirname, 'dist');
const publicDir = path.resolve(__dirname, 'public');

const PORT = Number(process.env.PORT) || 3000;
const BASE_PATH = '/lyriamusic';
const WS_PATHS = new Set(['/api/live-music', `${BASE_PATH}/api/live-music`]);
const MAX_CONCURRENT_SESSIONS = 100;
const CONNECT_TIMEOUT_MS = 15_000;
const PING_INTERVAL_MS = 30_000;

const VALID_SCALES = new Set<string>(Object.values(Scale));
const VALID_MODES = new Set<string>(Object.values(MusicGenerationMode));

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateWeightedPrompts(raw: unknown): WeightedPrompt[] {
  if (!Array.isArray(raw)) {
    throw new Error('weightedPrompts must be an array');
  }
  if (raw.length === 0 || raw.length > 64) {
    throw new Error('weightedPrompts must contain between 1 and 64 entries');
  }

  const result: WeightedPrompt[] = [];
  for (const item of raw) {
    if (!isPlainObject(item)) {
      throw new Error('Each weighted prompt must be an object');
    }
    const text = typeof item.text === 'string' ? item.text.trim() : '';
    const weight = typeof item.weight === 'number' ? item.weight : Number.NaN;
    if (!text || text.length > 500) {
      throw new Error('Prompt text must be a non-empty string up to 500 characters');
    }
    if (!Number.isFinite(weight) || weight < -10 || weight > 10) {
      throw new Error('Prompt weight must be a finite number');
    }
    result.push({ text, weight });
  }
  return result;
}

function validateMusicGenerationConfig(raw: unknown): LiveMusicGenerationConfig {
  if (!isPlainObject(raw)) {
    throw new Error('musicGenerationConfig must be an object');
  }

  const config: LiveMusicGenerationConfig = {};

  const assignNumber = (
    key: 'temperature' | 'topK' | 'seed' | 'guidance' | 'bpm' | 'density' | 'brightness',
    min: number,
    max: number,
  ) => {
    const v = raw[key];
    if (v === undefined) return;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
      throw new Error(`Invalid ${key}: must be a number between ${min} and ${max}`);
    }
    config[key] = v;
  };

  assignNumber('temperature', 0, 3);
  assignNumber('topK', 1, 1000);
  assignNumber('seed', 0, 2_147_483_647);
  assignNumber('guidance', 0, 6);
  assignNumber('bpm', 60, 200);
  assignNumber('density', 0, 1);
  assignNumber('brightness', 0, 1);

  if (raw.scale !== undefined) {
    if (typeof raw.scale !== 'string' || !VALID_SCALES.has(raw.scale)) {
      throw new Error('Invalid scale value');
    }
    config.scale = raw.scale as Scale;
  }

  if (raw.musicGenerationMode !== undefined) {
    if (typeof raw.musicGenerationMode !== 'string' || !VALID_MODES.has(raw.musicGenerationMode)) {
      throw new Error('Invalid musicGenerationMode value');
    }
    config.musicGenerationMode = raw.musicGenerationMode as MusicGenerationMode;
  }

  if (raw.muteBass !== undefined) {
    if (typeof raw.muteBass !== 'boolean') throw new Error('Invalid muteBass');
    config.muteBass = raw.muteBass;
  }
  if (raw.muteDrums !== undefined) {
    if (typeof raw.muteDrums !== 'boolean') throw new Error('Invalid muteDrums');
    config.muteDrums = raw.muteDrums;
  }
  if (raw.onlyBassAndDrums !== undefined) {
    if (typeof raw.onlyBassAndDrums !== 'boolean') throw new Error('Invalid onlyBassAndDrums');
    config.onlyBassAndDrums = raw.onlyBassAndDrums;
  }

  return config;
}

function safeCloseCode(code: unknown, fallback = 1000): number {
  if (
    typeof code === 'number' &&
    Number.isInteger(code) &&
    (code === 1000 || (code >= 3000 && code <= 4999))
  ) {
    return code;
  }
  return fallback;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  // Lightweight health endpoint for connectivity checks
  const healthHandler = (_req: express.Request, res: express.Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ ok: true });
  };
  app.get('/api/health', healthHandler);
  app.get(`${BASE_PATH}/api/health`, healthHandler);
  app.head('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendStatus(200);
  });
  app.head(`${BASE_PATH}/api/health`, (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.sendStatus(200);
  });

  const isDev =
    process.env.NODE_ENV === 'development' ||
    (process.env.NODE_ENV !== 'production' && !fs.existsSync(path.join(distDir, 'index.html')));

  if (isDev) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
      },
      appType: 'spa',
    });

    app.get('/', (_req, res) => {
      res.redirect(302, `${BASE_PATH}/`);
    });
    app.get('/music-cover.svg', (_req, res) => {
      res.sendFile(path.join(publicDir, 'music-cover.svg'));
    });

    app.use(vite.middlewares);
  } else {
    app.get('/', (_req, res) => {
      res.redirect(302, `${BASE_PATH}/`);
    });
    app.use((req, res, next) => {
      if (req.path === BASE_PATH) {
        const queryIdx = req.url.indexOf('?');
        const qs = queryIdx >= 0 ? req.url.slice(queryIdx) : '';
        res.redirect(302, `${BASE_PATH}/${qs}`);
        return;
      }
      next();
    });
    app.get('/music-cover.svg', (_req, res) => {
      const coverPath = path.join(distDir, 'music-cover.svg');
      if (fs.existsSync(coverPath)) {
        res.sendFile(coverPath);
      } else {
        res.sendStatus(404);
      }
    });

    app.use(BASE_PATH, express.static(distDir));
    app.use(BASE_PATH, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);

  // WebSocket bridge for Gemini Live Music sessions
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 64 * 1024, // Control JSON messages only
  });

  httpServer.on('upgrade', (req, socket, head) => {
    let pathname = '/';
    try {
      pathname = new URL(req.url || '/', 'http://localhost').pathname;
    } catch {
      socket.destroy();
      return;
    }

    if (!WS_PATHS.has(pathname)) {
      socket.destroy();
      return;
    }

    if (wss.clients.size >= MAX_CONCURRENT_SESSIONS) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  // Periodic keep-alive ping to clean up stale connections
  const pingInterval = setInterval(() => {
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.ping();
      }
    }
  }, PING_INTERVAL_MS);
  pingInterval.unref();

  wss.on('connection', async (clientWs: WebSocket) => {
    let isClosed = false;
    let isUpstreamConnected = false;
    let upstreamSession: LiveMusicSession | null = null;
    let connectTimer: ReturnType<typeof setTimeout> | undefined;

    const sendJson = (payload: Record<string, unknown>) => {
      if (!isClosed && clientWs.readyState === WebSocket.OPEN) {
        try {
          clientWs.send(JSON.stringify(payload));
        } catch {
          // Ignore send failures on closing sockets
        }
      }
    };

    const cleanup = () => {
      if (isClosed) return;
      isClosed = true;
      if (connectTimer) {
        clearTimeout(connectTimer);
        connectTimer = undefined;
      }
      if (upstreamSession) {
        try {
          upstreamSession.close();
        } catch {
          // Ignore upstream close errors
        }
        upstreamSession = null;
      }
    };

    clientWs.on('close', cleanup);
    clientWs.on('error', cleanup);

    clientWs.on('message', async (rawData) => {
      if (isClosed) return;

      let msg: unknown;
      try {
        const text =
          typeof rawData === 'string'
            ? rawData
            : Buffer.isBuffer(rawData)
              ? rawData.toString('utf-8')
              : Array.isArray(rawData)
                ? Buffer.concat(rawData).toString('utf-8')
                : Buffer.from(rawData).toString('utf-8');
        msg = JSON.parse(text);
      } catch {
        sendJson({ type: 'error', message: 'Invalid JSON payload' });
        return;
      }

      if (!isPlainObject(msg) || typeof msg.type !== 'string') {
        sendJson({ type: 'error', message: 'Invalid command structure' });
        return;
      }

      const requestId = typeof msg.requestId === 'string' ? msg.requestId.slice(0, 64) : undefined;
      const sendAck = (ok: boolean, error?: string) => {
        if (requestId) {
          sendJson(ok ? { type: 'ack', requestId, ok: true } : { type: 'ack', requestId, ok: false, error });
        } else if (!ok && error) {
          sendJson({ type: 'error', message: error });
        }
      };

      if (!upstreamSession) {
        sendAck(false, 'Music session is not connected yet');
        return;
      }

      try {
        switch (msg.type) {
          case 'setWeightedPrompts': {
            const weightedPrompts = validateWeightedPrompts(msg.weightedPrompts);
            await upstreamSession.setWeightedPrompts({ weightedPrompts });
            sendAck(true);
            break;
          }
          case 'setMusicGenerationConfig': {
            const musicGenerationConfig = validateMusicGenerationConfig(msg.musicGenerationConfig);
            await upstreamSession.setMusicGenerationConfig({ musicGenerationConfig });
            sendAck(true);
            break;
          }
          case 'play': {
            upstreamSession.play();
            sendAck(true);
            break;
          }
          case 'pause': {
            upstreamSession.pause();
            sendAck(true);
            break;
          }
          case 'stop': {
            upstreamSession.stop();
            sendAck(true);
            break;
          }
          case 'resetContext': {
            upstreamSession.resetContext();
            sendAck(true);
            break;
          }
          default: {
            sendAck(false, 'Unsupported command type');
          }
        }
      } catch (err: unknown) {
        const errMessage = sanitizeErrorMessage(
          err instanceof Error ? err.message : String(err),
          'Failed to apply session command',
        );
        sendAck(false, errMessage);
      }
    });

    // Establish upstream Gemini Live Music session on the server
    let rejectHandshake: ((reason: Error) => void) | null = null;
    const handshakeFailure = new Promise<never>((_resolve, reject) => {
      rejectHandshake = reject;
    });

    try {
      const ai = getMusicAiClient();

      connectTimer = setTimeout(() => {
        rejectHandshake?.(new Error('Connection to Gemini Live Music timed out'));
      }, CONNECT_TIMEOUT_MS);

      const connectPromise = ai.live.music.connect({
        model: LIVE_MUSIC_MODEL,
        callbacks: {
          onmessage: (serverMessage: LiveMusicServerMessage) => {
            if (isClosed) return;
            const payload: Record<string, unknown> = {};
            if (serverMessage.setupComplete !== undefined) {
              payload.setupComplete = serverMessage.setupComplete;
            }
            if (serverMessage.filteredPrompt !== undefined) {
              payload.filteredPrompt = serverMessage.filteredPrompt;
            }
            if (serverMessage.serverContent !== undefined) {
              payload.serverContent = serverMessage.serverContent;
            }
            sendJson({ type: 'message', payload });
          },
          onerror: (e: unknown) => {
            const rawErr = isPlainObject(e)
              ? (e.message ?? (isPlainObject(e.error) ? e.error.message : undefined))
              : undefined;
            const message = sanitizeErrorMessage(rawErr, 'WebSocket error event');
            if (!isUpstreamConnected) {
              rejectHandshake?.(new Error(message));
              return;
            }
            sendJson({ type: 'error', message });
          },
          onclose: (e: unknown) => {
            const code = isPlainObject(e) && typeof e.code === 'number' ? e.code : 1006;
            const rawReason = isPlainObject(e) && typeof e.reason === 'string' ? e.reason : '';
            const reason = sanitizeErrorMessage(rawReason, '');
            const wasClean = isPlainObject(e) && typeof e.wasClean === 'boolean' ? e.wasClean : false;

            if (!isUpstreamConnected) {
              const closeErr = reason
                ? `Соединение закрыто: ${reason} (код ${code})`
                : `Соединение закрыто (код ${code})`;
              rejectHandshake?.(new Error(closeErr));
              return;
            }

            sendJson({ type: 'close', code, reason, wasClean });
            if (clientWs.readyState === WebSocket.OPEN) {
              clientWs.close(safeCloseCode(code, 1000), reason.slice(0, 120));
            }
            cleanup();
          },
        },
      });

      const session = await Promise.race([connectPromise, handshakeFailure]);

      if (connectTimer) {
        clearTimeout(connectTimer);
        connectTimer = undefined;
      }

      if (isClosed) {
        try {
          session.close();
        } catch {
          // Ignore close failure
        }
        return;
      }

      upstreamSession = session;
      isUpstreamConnected = true;
      sendJson({ type: 'connected' });
    } catch (err: unknown) {
      if (connectTimer) {
        clearTimeout(connectTimer);
        connectTimer = undefined;
      }
      const message = sanitizeErrorMessage(
        err instanceof Error ? err.message : String(err),
        'Failed to connect to Gemini Live Music',
      );
      sendJson({ type: 'error', message });
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.close(1011, message.slice(0, 120));
      }
      cleanup();
    }
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`PromptDJ server listening on http://0.0.0.0:${PORT}${BASE_PATH}/ (${isDev ? 'dev' : 'prod'})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
