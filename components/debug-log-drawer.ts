/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { css, html, LitElement } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import {
  APP_VERSION,
  BUILD_DATE,
  clearDebugLogs,
  type DebugLogEntry,
  formatDebugLogsText,
  getDebugLogs,
  getDebugTransport,
  pushDebugLog,
  subscribeDebugLogs,
} from '../core/debug-log';
import { resolveApiOrigin } from '../utils';

@customElement('debug-log-drawer')
export class DebugLogDrawer extends LitElement {
  static override styles = css`
    :host {
      position: fixed;
      top: 10px;
      right: 10px;
      z-index: 950;
      font-family: 'Google Sans', -apple-system, BlinkMacSystemFont, sans-serif;
      pointer-events: none;
    }

    .toggle-btn {
      pointer-events: auto;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      background: rgba(16, 18, 28, 0.88);
      border: 1px solid rgba(255, 255, 255, 0.22);
      color: #e2e8f0;
      border-radius: 10px;
      padding: 6px 10px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      backdrop-filter: blur(8px);
      box-shadow: 0 4px 14px rgba(0, 0, 0, 0.45);
      transition: border-color 0.2s, background 0.2s;
    }

    .toggle-btn:hover {
      border-color: #2af6de;
      background: rgba(24, 28, 44, 0.96);
    }

    .toggle-btn.has-errors {
      border-color: rgba(255, 92, 122, 0.8);
      box-shadow: 0 0 12px rgba(255, 92, 122, 0.35);
    }

    .count-badge {
      padding: 1px 6px;
      border-radius: 6px;
      font-size: 11px;
      font-weight: 700;
      background: rgba(255, 255, 255, 0.12);
      color: #cbd5e1;
    }

    .count-badge.err {
      background: rgba(255, 77, 109, 0.28);
      color: #ff99ac;
    }

    .drawer-backdrop {
      pointer-events: auto;
      position: fixed;
      inset: 0;
      background: rgba(4, 6, 12, 0.65);
      backdrop-filter: blur(4px);
      display: flex;
      align-items: flex-end;
      justify-content: center;
      padding: 10px;
      box-sizing: border-box;
    }

    @media (min-width: 700px) {
      .drawer-backdrop {
        align-items: flex-start;
        justify-content: flex-end;
        padding: 14px;
      }
    }

    .drawer-panel {
      width: 100%;
      max-width: 720px;
      max-height: 82vh;
      background: #11131d;
      border: 1px solid rgba(255, 255, 255, 0.16);
      border-radius: 14px;
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.8);
      display: flex;
      flex-direction: column;
      overflow: hidden;
      color: #e2e8f0;
    }

    .drawer-header {
      padding: 12px 14px 10px;
      background: rgba(255, 255, 255, 0.03);
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .header-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    .title-group {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    .drawer-title {
      font-size: 15px;
      font-weight: 700;
      color: #fff;
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .meta-row {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      font-size: 11px;
      color: #94a3b8;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }

    .meta-tag {
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid rgba(255, 255, 255, 0.1);
      border-radius: 5px;
      padding: 2px 6px;
      color: #cbd5e1;
    }

    .meta-tag strong {
      color: #2af6de;
      font-weight: 600;
    }

    .toolbar {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
    }

    .action-btn {
      background: rgba(255, 255, 255, 0.08);
      border: 1px solid rgba(255, 255, 255, 0.14);
      color: #f1f5f9;
      border-radius: 7px;
      padding: 6px 10px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.15s;
    }

    .action-btn:hover {
      background: rgba(255, 255, 255, 0.15);
      border-color: rgba(255, 255, 255, 0.3);
    }

    .action-btn.primary {
      background: rgba(82, 0, 255, 0.45);
      border-color: rgba(139, 92, 246, 0.6);
    }

    .action-btn.success {
      background: rgba(16, 185, 129, 0.25);
      border-color: rgba(52, 211, 153, 0.6);
      color: #6ee7b7;
    }

    .action-btn.danger {
      background: rgba(239, 68, 68, 0.16);
      border-color: rgba(248, 113, 113, 0.4);
      color: #fca5a5;
    }

    .collapse-btn {
      margin-left: auto;
    }

    .filter-row {
      display: flex;
      gap: 6px;
      padding: 8px 14px;
      background: rgba(0, 0, 0, 0.22);
      border-bottom: 1px solid rgba(255, 255, 255, 0.06);
      align-items: center;
      font-size: 12px;
    }

    .filter-tab {
      background: transparent;
      border: 1px solid rgba(255, 255, 255, 0.12);
      color: #94a3b8;
      border-radius: 6px;
      padding: 3px 9px;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
    }

    .filter-tab.active {
      background: rgba(42, 246, 222, 0.16);
      border-color: rgba(42, 246, 222, 0.5);
      color: #2af6de;
    }

    .logs-list {
      flex: 1;
      overflow-y: auto;
      padding: 8px 10px;
      display: flex;
      flex-direction: column;
      gap: 5px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 11.5px;
      line-height: 1.4;
      background: #0a0c12;
      min-height: 220px;
    }

    .log-item {
      padding: 6px 8px;
      border-radius: 6px;
      background: rgba(255, 255, 255, 0.03);
      border-left: 3px solid #475569;
      word-break: break-word;
    }

    .log-item.level-error {
      background: rgba(239, 68, 68, 0.1);
      border-left-color: #ef4444;
    }

    .log-item.level-warn {
      background: rgba(245, 158, 11, 0.09);
      border-left-color: #f59e0b;
    }

    .log-item.level-success {
      background: rgba(16, 185, 129, 0.08);
      border-left-color: #10b981;
    }

    .log-item.level-info {
      border-left-color: #38bdf8;
    }

    .log-line-head {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      align-items: baseline;
    }

    .log-time {
      color: #64748b;
      font-size: 10.5px;
    }

    .log-level {
      font-size: 10px;
      font-weight: 700;
      text-transform: uppercase;
      padding: 0 4px;
      border-radius: 3px;
    }

    .log-level.error { color: #fca5a5; background: rgba(239, 68, 68, 0.25); }
    .log-level.warn { color: #fcd34d; background: rgba(245, 158, 11, 0.2); }
    .log-level.success { color: #6ee7b7; background: rgba(16, 185, 129, 0.2); }
    .log-level.info { color: #7dd3fc; background: rgba(56, 189, 248, 0.18); }

    .log-source {
      color: #a78bfa;
      font-weight: 600;
    }

    .log-msg {
      color: #f1f5f9;
    }

    .log-details {
      margin-top: 3px;
      color: #94a3b8;
      font-size: 10.5px;
      white-space: pre-wrap;
    }

    .empty-state {
      color: #64748b;
      text-align: center;
      padding: 24px 12px;
    }
  `;

  @state() private expanded = false;
  @state() private entries: readonly DebugLogEntry[] = getDebugLogs();
  @state() private transport = getDebugTransport();
  @state() private filter: 'all' | 'errors' | 'network' = 'all';
  @state() private copied = false;
  @state() private probing = false;

  private unsubscribe?: () => void;

  override connectedCallback() {
    super.connectedCallback();
    this.entries = getDebugLogs();
    this.transport = getDebugTransport();
    this.unsubscribe = subscribeDebugLogs(() => {
      this.entries = getDebugLogs();
      this.transport = getDebugTransport();
    });
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    this.unsubscribe?.();
  }

  private async handleCopy() {
    const text = formatDebugLogsText();
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        throw new Error('Clipboard API unavailable');
      }
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      try {
        document.execCommand('copy');
      } finally {
        document.body.removeChild(textarea);
      }
    }
    this.copied = true;
    setTimeout(() => {
      this.copied = false;
    }, 2000);
  }

  private handleClear() {
    clearDebugLogs();
  }

  private async handleRunProbe() {
    if (this.probing) return;
    this.probing = true;
    const apiOrigin = resolveApiOrigin();
    const isCrossOrigin = apiOrigin !== window.location.origin;
    pushDebugLog('info', 'diag', 'Запуск проверки маршрутов с устройства...', {
      href: window.location.href,
      origin: window.location.origin,
      apiOrigin,
      isCrossOrigin,
      pathname: window.location.pathname,
      baseURI: document.baseURI,
    });

    const rawBase: string = (import.meta as any).env?.BASE_URL || '/';
    const normBase = rawBase.replace(/\/+$/, '');
    const urlsToTest = Array.from(
      new Set([
        `${apiOrigin}${normBase}/api/health`,
        `${apiOrigin}/api/health`,
        `${apiOrigin}${normBase}/api/live-music/cmd`,
        `${apiOrigin}/api/live-music/cmd`,
      ]),
    );

    for (const url of urlsToTest) {
      const isPostCmd = url.endsWith('/cmd');
      try {
        const res = await fetch(url, {
          method: isPostCmd ? 'POST' : 'GET',
          headers: isPostCmd ? { 'Content-Type': 'application/json' } : undefined,
          credentials: isCrossOrigin ? 'omit' : 'same-origin',
          cache: 'no-store',
          body: isPostCmd ? JSON.stringify({ sessionId: 'diag-probe', type: 'ping' }) : undefined,
        });
        const ct = res.headers.get('content-type') || '';
        const text = await res.text();
        pushDebugLog(
          res.status === 404 ? 'error' : res.ok || isPostCmd ? 'info' : 'warn',
          'probe',
          `${isPostCmd ? 'POST' : 'GET'} ${url} -> ${res.status}`,
          {
            redirected: res.redirected,
            finalUrl: res.url,
            contentType: ct,
            bodySnippet: text.slice(0, 180),
          },
        );
      } catch (err: any) {
        pushDebugLog('error', 'probe', `Ошибка запроса ${url}`, err?.message || String(err));
      }
    }

    this.probing = false;
  }

  private getFilteredEntries(): readonly DebugLogEntry[] {
    if (this.filter === 'errors') {
      return this.entries.filter((e) => e.level === 'error' || e.level === 'warn');
    }
    if (this.filter === 'network') {
      return this.entries.filter((e) =>
        ['ws', 'sse', 'net', 'probe', 'diag', 'app'].includes(e.source),
      );
    }
    return this.entries;
  }

  override render() {
    const errorCount = this.entries.filter((e) => e.level === 'error').length;
    const nowDateStr = new Date().toLocaleDateString('ru-RU');

    if (!this.expanded) {
      return html`
        <button
          class="toggle-btn ${errorCount > 0 ? 'has-errors' : ''}"
          @click=${() => (this.expanded = true)}
          title="Открыть журнал диагностики и версии"
        >
          <span>Логи</span>
          <span class="count-badge ${errorCount > 0 ? 'err' : ''}">
            ${errorCount > 0 ? `${errorCount} ош.` : this.entries.length}
          </span>
        </button>
      `;
    }

    const visibleEntries = this.getFilteredEntries();

    return html`
      <div class="drawer-backdrop" @click=${(e: Event) => { if (e.target === e.currentTarget) this.expanded = false; }}>
        <div class="drawer-panel" role="dialog" aria-label="Диагностические логи">
          <div class="drawer-header">
            <div class="header-top">
              <div class="title-group">
                <div class="drawer-title">Диагностика и логи</div>
              </div>
              <button class="action-btn collapse-btn" @click=${() => (this.expanded = false)}>
                Свернуть ✕
              </button>
            </div>
            <div class="meta-row">
              <span class="meta-tag">Версия: <strong>${APP_VERSION}</strong></span>
              <span class="meta-tag">Сборка: <strong>${BUILD_DATE}</strong></span>
              <span class="meta-tag">Дата: <strong>${nowDateStr}</strong></span>
              <span class="meta-tag">Канал: <strong>${this.transport}</strong></span>
              <span class="meta-tag">API: <strong>${resolveApiOrigin()}</strong></span>
            </div>
            <div class="toolbar">
              <button
                class="action-btn primary"
                @click=${this.handleRunProbe}
                ?disabled=${this.probing}
              >
                ${this.probing ? 'Проверка...' : 'Тест связи'}
              </button>
              <button
                class="action-btn ${this.copied ? 'success' : ''}"
                @click=${this.handleCopy}
              >
                ${this.copied ? 'Скопировано ✓' : 'Копировать логи'}
              </button>
              <button class="action-btn danger" @click=${this.handleClear}>
                Очистить
              </button>
            </div>
          </div>

          <div class="filter-row">
            <button
              class="filter-tab ${this.filter === 'all' ? 'active' : ''}"
              @click=${() => (this.filter = 'all')}
            >
              Все (${this.entries.length})
            </button>
            <button
              class="filter-tab ${this.filter === 'errors' ? 'active' : ''}"
              @click=${() => (this.filter = 'errors')}
            >
              Ошибки/Предупр. (${this.entries.filter((e) => e.level === 'error' || e.level === 'warn').length})
            </button>
            <button
              class="filter-tab ${this.filter === 'network' ? 'active' : ''}"
              @click=${() => (this.filter = 'network')}
            >
              Сеть (${this.entries.filter((e) => ['ws', 'sse', 'net', 'probe', 'diag', 'app'].includes(e.source)).length})
            </button>
          </div>

          <div class="logs-list">
            ${visibleEntries.length === 0
              ? html`<div class="empty-state">Записей пока нет</div>`
              : [...visibleEntries].reverse().map(
                  (entry) => html`
                    <div class="log-item level-${entry.level}">
                      <div class="log-line-head">
                        <span class="log-time">${entry.timeStr}</span>
                        <span class="log-level ${entry.level}">${entry.level}</span>
                        <span class="log-source">[${entry.source}]</span>
                        <span class="log-msg">${entry.message}</span>
                      </div>
                      ${entry.details
                        ? html`<div class="log-details">${entry.details}</div>`
                        : ''}
                    </div>
                  `,
                )}
          </div>
        </div>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'debug-log-drawer': DebugLogDrawer;
  }
}
