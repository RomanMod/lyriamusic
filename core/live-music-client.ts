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

const WS_HANDSHAKE_TIMEOUT_MS = 8_000;
const SSE_CONNECT_TIMEOUT_MS = 20_000;
const COMMAND_TIMEOUT_MS = 15_000;
const WS_APP_PING_INTERVAL_MS = 12_000;

// If WebSocket upgrade is blocked by mobile carrier/WebView/auth proxy in this browser session,
// remember it so reconnects don't waste time failing WS again before switching to HTTPS SSE.
let wsUpgradeBlockedInSession = false;

function getNormalizedBase(): string {
  const rawBase: string = (import.meta as any).env?.BASE_URL || '/';
  return rawBase.replace(/\/+$/, '');
}

function buildLiveMusicWsUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}${getNormalizedBase()}/api/live-music`;
}

function buildLiveMusicHttpUrl(suffix: 'sse' | 'cmd' | 'close'): string {
  return `${window.location.origin}${getNormalizedBase()}/api/live-music/${suffix}`;
}

function dispatchServerPayload(
  callbacks: LiveMusicCallbacks,
  payload: unknown,
): void {
  if (!payload || typeof payload !== 'object') return;
  Promise.resolve(callbacks.onmessage(payload as LiveMusicServerMessage)).catch(
    (err) => {
      callbacks.onerror?.({
        type: 'error',
        message: err instanceof Error ? err.message : String(err),
      });
    },
  );
}

function connectViaWebSocket(
  callbacks: LiveMusicCallbacks,
): Promise<ClientLiveMusicSession> {
  return new Promise<ClientLiveMusicSession>((resolve, reject) => {
    const wsUrl = buildLiveMusicWsUrl();
    let ws: WebSocket;
    try {
      ws = new WebSocket(wsUrl);
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
      return;
    }

    let isConnected = false;
    let isSettled = false;
    let closeEmitted = false;
    let lastServerError = '';
    let requestCounter = 0;
    let pingTimer: ReturnType<typeof setInterval> | undefined;
    const pendingAcks = new Map<string, PendingAck>();

    const stopPingTimer = () => {
      if (pingTimer) {
        clearInterval(pingTimer);
        pingTimer = undefined;
      }
    };

    const startPingTimer = () => {
      stopPingTimer();
      pingTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify({ type: 'ping', ts: Date.now() }));
          } catch {
            // Ignore send failure
          }
        }
      }, WS_APP_PING_INTERVAL_MS);
    };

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
      stopPingTimer();
      clearAllPending(event.reason || 'Music session closed');
      callbacks.onclose?.(event);
    };

    const connectTimer = setTimeout(() => {
      if (!isSettled) {
        isSettled = true;
        stopPingTimer();
        try {
          ws.close(1000, 'Connection timed out');
        } catch {
          // Ignore close errors
        }
        const err = new Error('Превышено время ожидания WebSocket-подключения') as Error & {
          wsFallbackEligible?: boolean;
        };
        err.wsFallbackEligible = true;
        reject(err);
      }
    }, WS_HANDSHAKE_TIMEOUT_MS);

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
        stopPingTimer();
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
            startPingTimer();
            resolve(session);
          }
          break;
        }
        case 'pong': {
          break;
        }
        case 'message': {
          dispatchServerPayload(callbacks, msg.payload);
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
            stopPingTimer();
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
            stopPingTimer();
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
        // Wait for close frame/event carrying the close code
        return;
      }
      callbacks.onerror?.({
        type: 'error',
        message: lastServerError || 'WebSocket error event',
      });
    };

    ws.onclose = (event: CloseEvent) => {
      clearConnectTimer();
      stopPingTimer();
      if (!isSettled) {
        isSettled = true;
        const shouldFallbackToSse = !lastServerError && (event.code === 1006 || event.code === 1005 || !event.wasClean);
        if (shouldFallbackToSse && event.code === 1006) {
          wsUpgradeBlockedInSession = true;
        }
        const msg =
          lastServerError ||
          event.reason ||
          `Не удалось подключиться к серверу (код ${event.code})`;
        const err = new Error(msg) as Error & { wsFallbackEligible?: boolean };
        err.wsFallbackEligible = shouldFallbackToSse;
        reject(err);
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

function connectViaSse(
  callbacks: LiveMusicCallbacks,
): Promise<ClientLiveMusicSession> {
  return new Promise<ClientLiveMusicSession>((resolve, reject) => {
    const sseUrl = buildLiveMusicHttpUrl('sse');
    const cmdUrl = buildLiveMusicHttpUrl('cmd');
    const closeUrl = buildLiveMusicHttpUrl('close');

    const abortController = new AbortController();
    let sessionId = '';
    let isConnected = false;
    let isClosed = false;
    let isSettled = false;
    let closeEmitted = false;
    let lastServerError = '';
    let eventSourceFallback: EventSource | null = null;

    const emitCloseOnce = (event: LiveMusicCloseEvent) => {
      if (closeEmitted) return;
      closeEmitted = true;
      isClosed = true;
      callbacks.onclose?.(event);
    };

    const connectTimer = setTimeout(() => {
      if (!isSettled) {
        isSettled = true;
        cleanupTransport(false);
        reject(new Error('Превышено время ожидания HTTPS-потока музыки'));
      }
    }, SSE_CONNECT_TIMEOUT_MS);

    const clearConnectTimer = () => {
      clearTimeout(connectTimer);
    };

    const cleanupTransport = (notifyServer: boolean) => {
      if (isClosed) return;
      isClosed = true;
      try {
        abortController.abort();
      } catch {
        // Ignore abort errors
      }
      if (eventSourceFallback) {
        try {
          eventSourceFallback.close();
        } catch {
          // Ignore close errors
        }
        eventSourceFallback = null;
      }
      if (notifyServer && sessionId) {
        try {
          fetch(closeUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            keepalive: true,
            body: JSON.stringify({ sessionId }),
          }).catch(() => {});
        } catch {
          // Ignore close send error
        }
      }
    };

    const sendPostCommand = async (payload: Record<string, unknown>): Promise<void> => {
      if (isClosed || !sessionId) {
        throw new Error('Соединение с сервером не активно');
      }
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), COMMAND_TIMEOUT_MS);
      try {
        const res = await fetch(cmdUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ ...payload, sessionId }),
          signal: controller.signal,
        });
        let data: any = null;
        try {
          data = await res.json();
        } catch {
          data = null;
        }
        if (!res.ok || !data?.ok) {
          throw new Error(data?.error || `Ошибка команды сервера (${res.status})`);
        }
      } finally {
        clearTimeout(timeoutId);
      }
    };

    const session: ClientLiveMusicSession = {
      get conn() {
        return { readyState: isClosed ? 3 : isConnected ? 1 : 0 };
      },
      setWeightedPrompts(params: { weightedPrompts: WeightedPrompt[] }) {
        return sendPostCommand({
          type: 'setWeightedPrompts',
          weightedPrompts: params.weightedPrompts,
        });
      },
      setMusicGenerationConfig(params: { musicGenerationConfig: LiveMusicGenerationConfig }) {
        return sendPostCommand({
          type: 'setMusicGenerationConfig',
          musicGenerationConfig: params.musicGenerationConfig,
        });
      },
      play() {
        sendPostCommand({ type: 'play' }).catch((err) => {
          callbacks.onerror?.({ type: 'error', message: err?.message || 'Play failed' });
        });
      },
      pause() {
        sendPostCommand({ type: 'pause' }).catch(() => {});
      },
      stop() {
        sendPostCommand({ type: 'stop' }).catch(() => {});
      },
      resetContext() {
        sendPostCommand({ type: 'resetContext' }).catch(() => {});
      },
      close() {
        clearConnectTimer();
        closeEmitted = true;
        cleanupTransport(true);
      },
    };

    const handleSseMessage = (rawJson: string) => {
      if (!rawJson) return;
      let msg: any;
      try {
        msg = JSON.parse(rawJson);
      } catch {
        return;
      }
      if (!msg || typeof msg.type !== 'string') return;

      switch (msg.type) {
        case 'session': {
          if (typeof msg.sessionId === 'string') {
            sessionId = msg.sessionId;
          }
          break;
        }
        case 'connected': {
          if (typeof msg.sessionId === 'string') {
            sessionId = msg.sessionId;
          }
          if (!isSettled) {
            isSettled = true;
            isConnected = true;
            clearConnectTimer();
            resolve(session);
          }
          break;
        }
        case 'message': {
          dispatchServerPayload(callbacks, msg.payload);
          break;
        }
        case 'error': {
          const errMessage =
            typeof msg.message === 'string' && msg.message ? msg.message : 'Live Music stream error';
          lastServerError = errMessage;
          if (!isSettled) {
            isSettled = true;
            clearConnectTimer();
            cleanupTransport(false);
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
            cleanupTransport(false);
            reject(new Error(reason || lastServerError || `Соединение закрыто (код ${code})`));
            return;
          }
          cleanupTransport(false);
          emitCloseOnce({ code, reason, wasClean });
          break;
        }
        default:
          break;
      }
    };

    // Prefer fetch() + ReadableStream (sends cookies & reads auth status codes cleanly on all mobile browsers)
    if (typeof fetch === 'function' && typeof ReadableStream !== 'undefined') {
      (async () => {
        try {
          const response = await fetch(sseUrl, {
            method: 'GET',
            headers: { Accept: 'text/event-stream' },
            credentials: 'same-origin',
            cache: 'no-store',
            signal: abortController.signal,
          });

          const contentType = (response.headers.get('content-type') || '').toLowerCase();
          if (response.status === 401 || response.status === 403) {
            throw new Error('Требуется вход или обновление страницы (проверьте доступ к приложению)');
          }
          if (!response.ok) {
            throw new Error(`Сервер вернул ошибку ${response.status}`);
          }
          if (!contentType.includes('text/event-stream')) {
            throw new Error('Не удалось открыть поток (возможно, истекла сессия — обновите страницу)');
          }
          if (!response.body) {
            throw new Error('Браузер не поддерживает чтение аудиопотока');
          }

          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';

          while (!isClosed) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });

            // Normalize CRLF if a proxy rewrites line endings
            if (buffer.includes('\r\n')) {
              buffer = buffer.replace(/\r\n/g, '\n');
            }

            let sepIdx = buffer.indexOf('\n\n');
            while (sepIdx !== -1) {
              const eventBlock = buffer.slice(0, sepIdx);
              buffer = buffer.slice(sepIdx + 2);

              const lines = eventBlock.split('\n');
              const dataLines: string[] = [];
              for (const line of lines) {
                if (line.startsWith('data:')) {
                  dataLines.push(line.slice(5).trimStart());
                }
              }
              if (dataLines.length > 0) {
                handleSseMessage(dataLines.join('\n'));
              }

              sepIdx = buffer.indexOf('\n\n');
            }
          }

          if (!isClosed) {
            clearConnectTimer();
            cleanupTransport(false);
            if (!isSettled) {
              isSettled = true;
              reject(new Error(lastServerError || 'Поток данных закрылся до запуска'));
            } else if (isConnected) {
              emitCloseOnce({ code: 1006, reason: 'SSE stream ended', wasClean: false });
            }
          }
        } catch (err: any) {
          if (isClosed && err?.name === 'AbortError') return;
          clearConnectTimer();
          cleanupTransport(false);
          const msg = lastServerError || (err instanceof Error ? err.message : String(err));
          if (!isSettled) {
            isSettled = true;
            reject(new Error(msg));
          } else if (isConnected) {
            emitCloseOnce({ code: 1006, reason: msg, wasClean: false });
          }
        }
      })();
      return;
    }

    // Fallback to native EventSource if ReadableStream is unavailable
    if (typeof EventSource !== 'undefined') {
      const es = new EventSource(sseUrl, { withCredentials: true });
      eventSourceFallback = es;
      es.onmessage = (evt: MessageEvent) => {
        if (typeof evt.data === 'string') {
          handleSseMessage(evt.data);
        }
      };
      es.onerror = () => {
        clearConnectTimer();
        cleanupTransport(false);
        if (!isSettled) {
          isSettled = true;
          reject(new Error(lastServerError || 'Не удалось открыть поток музыки'));
        } else if (isConnected) {
          emitCloseOnce({ code: 1006, reason: 'EventSource error', wasClean: false });
        }
      };
      return;
    }

    clearConnectTimer();
    reject(new Error('Браузер не поддерживает ни WebSocket, ни потоковую передачу'));
  });
}

export async function connectLiveMusicSession(
  callbacks: LiveMusicCallbacks,
): Promise<ClientLiveMusicSession> {
  if (wsUpgradeBlockedInSession) {
    return connectViaSse(callbacks);
  }

  try {
    return await connectViaWebSocket(callbacks);
  } catch (err: any) {
    if (err?.wsFallbackEligible) {
      return connectViaSse(callbacks);
    }
    throw err;
  }
}
