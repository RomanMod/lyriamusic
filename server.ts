/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import crypto from 'node:crypto';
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
const SSE_PATHS = ['/api/live-music/sse', `${BASE_PATH}/api/live-music/sse`];
const CMD_PATHS = ['/api/live-music/cmd', `${BASE_PATH}/api/live-music/cmd`];
const CLOSE_PATHS = ['/api/live-music/close', `${BASE_PATH}/api/live-music/close`];

const MAX_CONCURRENT_SESSIONS = 100;
const CONNECT_TIMEOUT_MS = 15_000;
const PING_INTERVAL_MS = 15_000;
const SSE_KEEPALIVE_MS = 12_000;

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
    if (v === undefined || v === null) return;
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

  if (raw.scale !== undefined && raw.scale !== null && raw.scale !== '') {
    if (typeof raw.scale !== 'string' || !VALID_SCALES.has(raw.scale)) {
      throw new Error('Invalid scale value');
    }
    config.scale = raw.scale as Scale;
  }

  if (raw.musicGenerationMode !== undefined && raw.musicGenerationMode !== null && raw.musicGenerationMode !== '') {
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

function serializeServerMessage(serverMessage: LiveMusicServerMessage): Record<string, unknown> {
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
  return payload;
}

async function applySessionCommand(
  upstreamSession: LiveMusicSession,
  msg: Record<string, unknown>,
): Promise<void> {
  switch (msg.type) {
    case 'setWeightedPrompts': {
      const weightedPrompts = validateWeightedPrompts(msg.weightedPrompts);
      await upstreamSession.setWeightedPrompts({ weightedPrompts });
      break;
    }
    case 'setMusicGenerationConfig': {
      const musicGenerationConfig = validateMusicGenerationConfig(msg.musicGenerationConfig);
      await upstreamSession.setMusicGenerationConfig({ musicGenerationConfig });
      break;
    }
    case 'play': {
      upstreamSession.play();
      break;
    }
    case 'pause': {
      upstreamSession.pause();
      break;
    }
    case 'stop': {
      upstreamSession.stop();
      break;
    }
    case 'resetContext': {
      upstreamSession.resetContext();
      break;
    }
    default: {
      throw new Error('Unsupported command type');
    }
  }
}

interface UpstreamCallbacks {
  isClosed: () => boolean;
  onMessage: (payload: Record<string, unknown>) => void;
  onError: (message: string) => void;
  onClose: (code: number, reason: string, wasClean: boolean) => void;
}

async function connectUpstreamWithRetry(callbacks: UpstreamCallbacks): Promise<LiveMusicSession> {
  const ai = getMusicAiClient();
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= 2; attempt++) {
    if (callbacks.isClosed()) {
      throw new Error('Client closed before upstream connection');
    }

    let isConnected = false;
    let connectTimer: ReturnType<typeof setTimeout> | undefined;
    let rejectHandshake: ((reason: Error) => void) | null = null;
    const handshakeFailure = new Promise<never>((_resolve, reject) => {
      rejectHandshake = reject;
    });

    try {
      connectTimer = setTimeout(() => {
        rejectHandshake?.(new Error('Connection to Gemini Live Music timed out'));
      }, CONNECT_TIMEOUT_MS);

      const connectPromise = ai.live.music.connect({
        model: LIVE_MUSIC_MODEL,
        callbacks: {
          onmessage: (serverMessage: LiveMusicServerMessage) => {
            if (callbacks.isClosed()) return;
            callbacks.onMessage(serializeServerMessage(serverMessage));
          },
          onerror: (e: unknown) => {
            const rawErr = isPlainObject(e)
              ? (e.message ?? (isPlainObject(e.error) ? e.error.message : undefined))
              : undefined;
            const message = sanitizeErrorMessage(rawErr, 'WebSocket error event');
            if (!isConnected) {
              rejectHandshake?.(new Error(message));
              return;
            }
            callbacks.onError(message);
          },
          onclose: (e: unknown) => {
            const code = isPlainObject(e) && typeof e.code === 'number' ? e.code : 1006;
            const rawReason = isPlainObject(e) && typeof e.reason === 'string' ? e.reason : '';
            const reason = sanitizeErrorMessage(rawReason, '');
            const wasClean = isPlainObject(e) && typeof e.wasClean === 'boolean' ? e.wasClean : false;

            if (!isConnected) {
              const closeErr = reason
                ? `Соединение закрыто: ${reason} (код ${code})`
                : `Соединение закрыто (код ${code})`;
              rejectHandshake?.(new Error(closeErr));
              return;
            }

            callbacks.onClose(code, reason, wasClean);
          },
        },
      });

      const session = await Promise.race([connectPromise, handshakeFailure]);
      if (connectTimer) {
        clearTimeout(connectTimer);
        connectTimer = undefined;
      }

      if (callbacks.isClosed()) {
        try {
          session.close();
        } catch {
          // Ignore close error
        }
        throw new Error('Client closed before upstream connection completed');
      }

      isConnected = true;
      return session;
    } catch (err: unknown) {
      if (connectTimer) {
        clearTimeout(connectTimer);
        connectTimer = undefined;
      }
      const message = sanitizeErrorMessage(
        err instanceof Error ? err.message : String(err),
        'Failed to connect to Gemini Live Music',
      );
      lastError = new Error(message);

      // Do not retry if API key is missing or client already disconnected
      if (
        callbacks.isClosed() ||
        attempt >= 2 ||
        message.includes('API key is not configured')
      ) {
        break;
      }

      console.warn(`[live-music] upstream handshake attempt ${attempt} failed (${message}), retrying...`);
      await new Promise((r) => setTimeout(r, 350));
    }
  }

  throw lastError || new Error('Failed to connect to Gemini Live Music');
}

interface SseSessionEntry {
  id: string;
  upstreamSession: LiveMusicSession | null;
  cleanup: () => void;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', true);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb', type: ['application/json', 'text/plain'] }));

  // Allow cross-origin static deployments (e.g. GitHub Pages / Telegram Mini App)
  // to call the backend API & SSE endpoints cleanly.
  app.use(['/api', `${BASE_PATH}/api`], (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
    res.setHeader('Access-Control-Max-Age', '86400');
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });

  const sseSessions = new Map<string, SseSessionEntry>();

  // WebSocket bridge for Gemini Live Music sessions
  // perMessageDeflate: false prevents RSV1/compression 1006 drops on mobile Safari/WebView & proxies
  const wss = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    maxPayload: 64 * 1024, // Control JSON messages only
  });

  // Lightweight health endpoint for connectivity checks
  const healthHandler = (_req: express.Request, res: express.Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      ok: true,
      version: '0.7.1-diag.1',
      hasSse: true,
      serverTime: new Date().toISOString(),
    });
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

  // HTTPS SSE streaming fallback for mobile networks/proxies/WebViews where WS 101 Upgrade fails (code 1006)
  app.get(SSE_PATHS, async (req, res) => {
    if (wss.clients.size + sseSessions.size >= MAX_CONCURRENT_SESSIONS) {
      res.status(503).json({ ok: false, error: 'Too many active music sessions' });
      return;
    }

    req.socket.setTimeout(0);
    res.setTimeout(0);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const sessionId = crypto.randomUUID();
    let isClosed = false;
    let keepaliveTimer: ReturnType<typeof setInterval> | undefined;

    const sendEvent = (payload: Record<string, unknown>) => {
      if (isClosed || res.writableEnded || res.destroyed) return;
      try {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      } catch {
        // Ignore write failures on closing response
      }
    };

    const entry: SseSessionEntry = {
      id: sessionId,
      upstreamSession: null,
      cleanup: () => {
        if (isClosed) return;
        isClosed = true;
        if (keepaliveTimer) {
          clearInterval(keepaliveTimer);
          keepaliveTimer = undefined;
        }
        sseSessions.delete(sessionId);
        if (entry.upstreamSession) {
          try {
            entry.upstreamSession.close();
          } catch {
            // Ignore upstream close errors
          }
          entry.upstreamSession = null;
        }
        if (!res.writableEnded && !res.destroyed) {
          try {
            res.end();
          } catch {
            // Ignore end errors
          }
        }
      },
    };

    sseSessions.set(sessionId, entry);

    // Send an immediate SSE comment + session ID so mobile browsers/proxies finalize response headers right away
    try {
      res.write(': stream-open\n\n');
    } catch {
      entry.cleanup();
      return;
    }
    sendEvent({ type: 'session', sessionId });

    keepaliveTimer = setInterval(() => {
      if (isClosed || res.writableEnded || res.destroyed) return;
      try {
        res.write(': keepalive\n\n');
      } catch {
        entry.cleanup();
      }
    }, SSE_KEEPALIVE_MS);
    keepaliveTimer.unref?.();

    req.on('close', entry.cleanup);
    req.on('aborted', entry.cleanup);
    res.on('close', entry.cleanup);

    try {
      const session = await connectUpstreamWithRetry({
        isClosed: () => isClosed,
        onMessage: (payload) => sendEvent({ type: 'message', payload }),
        onError: (message) => sendEvent({ type: 'error', message }),
        onClose: (code, reason, wasClean) => {
          sendEvent({ type: 'close', code, reason, wasClean });
          entry.cleanup();
        },
      });

      if (isClosed) {
        try {
          session.close();
        } catch {
          // Ignore close error
        }
        return;
      }

      entry.upstreamSession = session;
      sendEvent({ type: 'connected', sessionId });
    } catch (err: unknown) {
      const message = sanitizeErrorMessage(
        err instanceof Error ? err.message : String(err),
        'Failed to connect to Gemini Live Music',
      );
      console.warn(`[live-music/sse] failed to establish upstream session: ${message}`);
      sendEvent({ type: 'error', message });
      entry.cleanup();
    }
  });

  app.post(CMD_PATHS, async (req, res) => {
    const body = isPlainObject(req.body) ? req.body : {};
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId : '';
    const entry = sseSessions.get(sessionId);

    if (!entry) {
      res.status(404).json({ ok: false, error: 'Music session not found or closed' });
      return;
    }

    if (body.type === 'ping') {
      res.status(200).json({ ok: true, type: 'pong', ts: Date.now() });
      return;
    }

    if (!entry.upstreamSession) {
      res.status(409).json({ ok: false, error: 'Music session is not connected yet' });
      return;
    }

    if (typeof body.type !== 'string') {
      res.status(400).json({ ok: false, error: 'Invalid command structure' });
      return;
    }

    try {
      await applySessionCommand(entry.upstreamSession, body);
      res.status(200).json({ ok: true });
    } catch (err: unknown) {
      const errMessage = sanitizeErrorMessage(
        err instanceof Error ? err.message : String(err),
        'Failed to apply session command',
      );
      res.status(400).json({ ok: false, error: errMessage });
    }
  });

  app.post(CLOSE_PATHS, (req, res) => {
    const body = isPlainObject(req.body) ? req.body : {};
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId : '';
    const entry = sseSessions.get(sessionId);
    if (entry) {
      entry.cleanup();
    }
    res.status(200).json({ ok: true });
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
  // Prevent Node's default 300s requestTimeout from cutting active SSE/WS streams
  httpServer.requestTimeout = 0;
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 70_000;

  httpServer.on('upgrade', (req, socket, head) => {
    let pathname = '/';
    try {
      const parsed = new URL(req.url || '/', 'http://localhost').pathname;
      pathname = parsed.replace(/\/+$/, '') || '/';
    } catch {
      socket.destroy();
      return;
    }

    if (!WS_PATHS.has(pathname)) {
      socket.destroy();
      return;
    }

    if (wss.clients.size + sseSessions.size >= MAX_CONCURRENT_SESSIONS) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const netSocket = socket as import('node:net').Socket;
    netSocket.setTimeout?.(0);
    netSocket.setKeepAlive?.(true, 15_000);

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  // Periodic keep-alive ping to clean up stale connections and keep mobile NAT alive
  const pingInterval = setInterval(() => {
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        try {
          client.ping();
        } catch {
          // Ignore ping error on closing sockets
        }
      }
    }
  }, PING_INTERVAL_MS);
  pingInterval.unref();

  wss.on('connection', async (clientWs: WebSocket) => {
    let isClosed = false;
    let upstreamSession: LiveMusicSession | null = null;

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

      // Application-level heartbeat works regardless of upstream state
      if (msg.type === 'ping') {
        sendJson({ type: 'pong', ts: Date.now() });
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
        await applySessionCommand(upstreamSession, msg);
        sendAck(true);
      } catch (err: unknown) {
        const errMessage = sanitizeErrorMessage(
          err instanceof Error ? err.message : String(err),
          'Failed to apply session command',
        );
        sendAck(false, errMessage);
      }
    });

    try {
      const session = await connectUpstreamWithRetry({
        isClosed: () => isClosed,
        onMessage: (payload) => sendJson({ type: 'message', payload }),
        onError: (message) => sendJson({ type: 'error', message }),
        onClose: (code, reason, wasClean) => {
          sendJson({ type: 'close', code, reason, wasClean });
          if (clientWs.readyState === WebSocket.OPEN) {
            clientWs.close(safeCloseCode(code, 1000), reason.slice(0, 120));
          }
          cleanup();
        },
      });

      if (isClosed) {
        try {
          session.close();
        } catch {
          // Ignore close failure
        }
        return;
      }

      upstreamSession = session;
      sendJson({ type: 'connected' });
    } catch (err: unknown) {
      const message = sanitizeErrorMessage(
        err instanceof Error ? err.message : String(err),
        'Failed to connect to Gemini Live Music',
      );
      console.warn(`[live-music/ws] failed to establish upstream session: ${message}`);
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
