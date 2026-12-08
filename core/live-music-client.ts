/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  LiveMusicGenerationConfig,
  LiveMusicServerMessage,
  WeightedPrompt,
} from './types';

export interface LiveMusicErrorEvent {
  type: string;
  message: string;
}

export interface LiveMusicCloseEvent {
  code: number;
  reason: string;
  wasClean: boolean;
}

export interface LiveMusicCallbacks {
  onmessage: (message: LiveMusicServerMessage) => void | Promise<void>;
  onerror?: (event: LiveMusicErrorEvent) => void;
  onclose?: (event: LiveMusicCloseEvent) => void;
}

export interface ClientLiveMusicSession {
  readonly conn: { readonly readyState: number };
  setWeightedPrompts(params: { weightedPrompts: WeightedPrompt[] }): Promise<void>;
  setMusicGenerationConfig(params: { musicGenerationConfig: LiveMusicGenerationConfig }): Promise<void>;
  play(): void;
  pause(): void;
  stop(): void;
  resetContext(): void;
  close(): void;
}

interface PendingAck {
  resolve: () => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const CONNECT_TIMEOUT_MS = 20_000;
const COMMAND_TIMEOUT_MS = 15_000;

function buildLiveMusicWsUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const rawBase: string = (import.meta as any).env?.BASE_URL || '/';
  const normalizedBase = rawBase.replace(/\/+$/, '');
  const path = `${normalizedBase}/api/live-music`;
  return `${protocol}//${window.location.host}${path}`;
}

export function connectLiveMusicSession(
  callbacks: LiveMusicCallbacks,
): Promise<ClientLiveMusicSession> {
  return new Promise<ClientLiveMusicSession>((resolve, reject) => {
    const wsUrl = buildLiveMusicWsUrl();
    const ws = new WebSocket(wsUrl);

    let isConnected = false;
    let isSettled = false;
    let closeEmitted = false;
    let lastServerError = '';
    let requestCounter = 0;
    const pendingAcks = new Map<string, PendingAck>();

    const clearAllPending = (reason: string) => {
      for (const [id, entry] of pendingAcks.entries()) {
        clearTimeout(entry.timer);
        entry.reject(new Error(reason));
        pendingAcks.delete(id);
      }
    };

    const emitCloseOnce = (event: LiveMusicCloseEvent) => {
      if (closeEmitted) return;
      closeEmitted = true;
      clearAllPending(event.reason || 'Music session closed');
      callbacks.onclose?.(event);
    };

    const connectTimer = setTimeout(() => {
      if (!isSettled) {
        isSettled = true;
        try {
          ws.close(1000, 'Connection timed out');
        } catch {
          // Ignore close errors
        }
        reject(new Error('Превышено время ожидания подключения к серверу'));
      }
    }, CONNECT_TIMEOUT_MS);

    const clearConnectTimer = () => {
      clearTimeout(connectTimer);
    };

    const sendCommandWithAck = (payload: Record<string, unknown>): Promise<void> => {
      if (ws.readyState !== WebSocket.OPEN) {
        return Promise.reject(new Error('Соединение с сервером не активно'));
      }
      const requestId = `req_${++requestCounter}_${Date.now()}`;
      return new Promise<void>((res, rej) => {
        const timer = setTimeout(() => {
          pendingAcks.delete(requestId);
          rej(new Error('Превышено время ожидания ответа сервера'));
        }, COMMAND_TIMEOUT_MS);

        pendingAcks.set(requestId, { resolve: res, reject: rej, timer });
        try {
          ws.send(JSON.stringify({ ...payload, requestId }));
        } catch (err) {
          clearTimeout(timer);
          pendingAcks.delete(requestId);
          rej(err instanceof Error ? err : new Error(String(err)));
        }
      });
    };

    const sendFireAndForget = (type: 'play' | 'pause' | 'stop' | 'resetContext') => {
      if (ws.readyState !== WebSocket.OPEN) return;
      try {
        ws.send(JSON.stringify({ type }));
      } catch {
        // Ignore send errors on closing sockets
      }
    };

    const session: ClientLiveMusicSession = {
      get conn() {
        return { readyState: ws.readyState };
      },
      setWeightedPrompts(params: { weightedPrompts: WeightedPrompt[] }) {
        return sendCommandWithAck({
          type: 'setWeightedPrompts',
          weightedPrompts: params.weightedPrompts,
        });
      },
      setMusicGenerationConfig(params: { musicGenerationConfig: LiveMusicGenerationConfig }) {
        return sendCommandWithAck({
          type: 'setMusicGenerationConfig',
          musicGenerationConfig: params.musicGenerationConfig,
        });
      },
      play() {
        sendFireAndForget('play');
      },
      pause() {
        sendFireAndForget('pause');
      },
      stop() {
        sendFireAndForget('stop');
      },
      resetContext() {
        sendFireAndForget('resetContext');
      },
      close() {
        clearAllPending('Session closed by client');
        closeEmitted = true;
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          try {
            ws.close(1000, 'Client closed session');
          } catch {
            // Ignore close errors
          }
        }
      },
    };

    ws.onmessage = (event: MessageEvent) => {
      if (typeof event.data !== 'string') return;

      let msg: any;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      if (!msg || typeof msg.type !== 'string') return;

      switch (msg.type) {
        case 'connected': {
          if (!isSettled) {
            isSettled = true;
            isConnected = true;
            clearConnectTimer();
            resolve(session);
          }
          break;
        }
        case 'message': {
          if (msg.payload && typeof msg.payload === 'object') {
            Promise.resolve(callbacks.onmessage(msg.payload as LiveMusicServerMessage)).catch(
              (err) => {
                callbacks.onerror?.({
                  type: 'error',
                  message: err instanceof Error ? err.message : String(err),
                });
              },
            );
          }
          break;
        }
        case 'ack': {
          const requestId = typeof msg.requestId === 'string' ? msg.requestId : '';
          const pending = pendingAcks.get(requestId);
          if (pending) {
            clearTimeout(pending.timer);
            pendingAcks.delete(requestId);
            if (msg.ok) {
              pending.resolve();
            } else {
              pending.reject(
                new Error(typeof msg.error === 'string' && msg.error ? msg.error : 'Server command failed'),
              );
            }
          }
          break;
        }
        case 'error': {
          const errMessage =
            typeof msg.message === 'string' && msg.message ? msg.message : 'WebSocket error event';
          lastServerError = errMessage;
          if (!isSettled) {
            isSettled = true;
            clearConnectTimer();
            try {
              ws.close(1000, 'Handshake failed');
            } catch {
              // Ignore close errors
            }
            reject(new Error(errMessage));
            return;
          }
          callbacks.onerror?.({ type: 'error', message: errMessage });
          break;
        }
        case 'close': {
          const code = typeof msg.code === 'number' ? msg.code : 1006;
          const reason = typeof msg.reason === 'string' ? msg.reason : '';
          const wasClean = typeof msg.wasClean === 'boolean' ? msg.wasClean : false;
          if (!isSettled) {
            isSettled = true;
            clearConnectTimer();
            reject(new Error(reason || lastServerError || `Соединение закрыто (код ${code})`));
            return;
          }
          emitCloseOnce({ code, reason, wasClean });
          break;
        }
        default:
          break;
      }
    };

    ws.onerror = () => {
      if (!isSettled) {
        // Wait briefly for close or error frame carrying the specific server message
        return;
      }
      callbacks.onerror?.({
        type: 'error',
        message: lastServerError || 'WebSocket error event',
      });
    };

    ws.onclose = (event: CloseEvent) => {
      clearConnectTimer();
      if (!isSettled) {
        isSettled = true;
        const msg =
          lastServerError ||
          event.reason ||
          `Не удалось подключиться к серверу (код ${event.code})`;
        reject(new Error(msg));
        return;
      }
      if (isConnected) {
        emitCloseOnce({
          code: event.code,
          reason: event.reason || '',
          wasClean: event.wasClean,
        });
      }
    };
  });
}
