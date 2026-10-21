/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {css, html, LitElement} from 'lit';
import {customElement, property, state} from 'lit/decorators.js';
import {classMap} from 'lit-html/directives/class-map.js';

@customElement('sleep-timer-modal')
export class SleepTimerModal extends LitElement {
  static override styles = css`
    .modal-overlay {
      position: fixed;
      top: 0;
      left: 0;
      width: 100%;
      height: 100%;
      background-color: rgba(0, 0, 0, 0.78);
      backdrop-filter: blur(8px);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 1200;
      opacity: 0;
      visibility: hidden;
      transition: opacity 0.25s ease, visibility 0s linear 0.25s;
    }
    .modal-overlay.active {
      opacity: 1;
      visibility: visible;
      transition: opacity 0.25s ease, visibility 0s linear 0s;
    }
    .modal-content {
      background: linear-gradient(150deg, #1e1b2e, #131220);
      color: #f1f5f9;
      padding: 2.8vmin 3.2vmin;
      border-radius: 18px;
      border: 1px solid rgba(168, 85, 247, 0.25);
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.8), 0 0 30px rgba(168, 85, 247, 0.2);
      width: 92vw;
      max-width: 480px;
      position: relative;
      transform: scale(0.95);
      transition: transform 0.25s ease;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      box-sizing: border-box;
    }
    .modal-overlay.active .modal-content {
      transform: scale(1);
    }
    
    .header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 1.5vmin;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      padding-bottom: 1.5vmin;
    }
    .title-wrap {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .moon-icon {
      font-size: 26px;
      filter: drop-shadow(0 0 8px rgba(168, 85, 247, 0.6));
    }
    .title {
      font-size: 20px;
      font-weight: 700;
      letter-spacing: -0.3px;
      background: linear-gradient(135deg, #fff 40%, #c084fc 100%);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      margin: 0;
    }
    .close-btn {
      background: rgba(255, 255, 255, 0.08);
      color: #94a3b8;
      border: none;
      border-radius: 50%;
      width: 32px;
      height: 32px;
      font-size: 18px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: all 0.2s;
    }
    .close-btn:hover {
      background: rgba(255, 255, 255, 0.16);
      color: #fff;
    }

    .desc {
      font-size: 13px;
      color: #94a3b8;
      line-height: 1.45;
      margin: 0 0 2vmin 0;
    }

    /* Active timer indicator card if already running */
    .active-timer-banner {
      background: linear-gradient(135deg, rgba(168, 85, 247, 0.2), rgba(56, 189, 248, 0.1));
      border: 1px solid rgba(168, 85, 247, 0.4);
      border-radius: 12px;
      padding: 1.5vmin 2vmin;
      margin-bottom: 2.2vmin;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    .banner-text {
      font-size: 13px;
      color: #cbd5e1;
    }
    .banner-time {
      font-size: 20px;
      font-weight: 800;
      color: #c084fc;
      font-variant-numeric: tabular-nums;
      text-shadow: 0 0 10px rgba(192, 132, 252, 0.5);
    }
    .banner-actions {
      display: flex;
      gap: 6px;
    }
    .mini-btn {
      background: rgba(255, 255, 255, 0.1);
      border: 1px solid rgba(255, 255, 255, 0.15);
      color: #e2e8f0;
      border-radius: 6px;
      padding: 4px 8px;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.15s;
    }
    .mini-btn:hover {
      background: rgba(168, 85, 247, 0.4);
      border-color: #a855f7;
    }
    .mini-btn.danger {
      color: #f87171;
    }
    .mini-btn.danger:hover {
      background: rgba(239, 68, 68, 0.3);
      border-color: #ef4444;
    }

    /* Preset buttons grid */
    .section-label {
      font-size: 12px;
      text-transform: uppercase;
      letter-spacing: 0.8px;
      color: #a855f7;
      font-weight: 700;
      margin-bottom: 1vmin;
      display: block;
    }
    .presets-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 1.2vmin;
      margin-bottom: 2.5vmin;
    }
    .preset-btn {
      background: rgba(255, 255, 255, 0.05);
      border: 1px solid rgba(255, 255, 255, 0.1);
      color: #e2e8f0;
      border-radius: 10px;
      padding: 1.2vmin 0.8vmin;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.2s ease;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 3px;
    }
    .preset-btn:hover {
      background: rgba(255, 255, 255, 0.12);
      border-color: rgba(168, 85, 247, 0.4);
      color: #fff;
    }
    .preset-btn.active {
      background: linear-gradient(135deg, rgba(168, 85, 247, 0.3), rgba(147, 51, 234, 0.4));
      border-color: #c084fc;
      color: #fff;
      box-shadow: 0 0 12px rgba(168, 85, 247, 0.3);
    }
    .preset-sub {
      font-size: 10px;
      color: #94a3b8;
      font-weight: 400;
    }
    .preset-btn.active .preset-sub {
      color: #e9d5ff;
    }

    /* Custom minutes slider */
    .slider-container {
      background: rgba(0, 0, 0, 0.25);
      border: 1px solid rgba(255, 255, 255, 0.06);
      border-radius: 12px;
      padding: 1.6vmin 2vmin;
      margin-bottom: 2.2vmin;
    }
    .slider-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 8px;
    }
    .slider-title {
      font-size: 13px;
      color: #cbd5e1;
    }
    .slider-val {
      font-size: 17px;
      font-weight: 700;
      color: #38bdf8;
    }
    .stepper-row {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .stepper-btn {
      background: rgba(255, 255, 255, 0.1);
      border: 1px solid rgba(255, 255, 255, 0.15);
      color: #fff;
      border-radius: 8px;
      width: 32px;
      height: 32px;
      font-size: 16px;
      font-weight: 700;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: all 0.15s;
      flex-shrink: 0;
    }
    .stepper-btn:hover {
      background: rgba(168, 85, 247, 0.4);
      border-color: #a855f7;
    }
    input[type='range'] {
      flex: 1;
      height: 6px;
      accent-color: #a855f7;
      cursor: pointer;
    }

    /* Fade-out option */
    .option-row {
      display: flex;
      align-items: center;
      gap: 10px;
      margin-bottom: 3vmin;
      cursor: pointer;
      user-select: none;
    }
    .option-row input[type='checkbox'] {
      width: 17px;
      height: 17px;
      accent-color: #a855f7;
      cursor: pointer;
    }
    .option-label {
      font-size: 12.5px;
      color: #cbd5e1;
      line-height: 1.35;
    }

    /* Action buttons */
    .actions-grid {
      display: flex;
      flex-direction: column;
      gap: 1vmin;
    }
    .btn-primary {
      background: linear-gradient(135deg, #9333ea, #7c3aed);
      color: white;
      border: none;
      border-radius: 12px;
      padding: 1.4vmin;
      font-size: 15px;
      font-weight: 700;
      cursor: pointer;
      box-shadow: 0 4px 15px rgba(147, 51, 234, 0.4);
      transition: all 0.2s ease;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
    }
    .btn-primary:hover {
      background: linear-gradient(135deg, #a855f7, #9333ea);
      box-shadow: 0 6px 20px rgba(168, 85, 247, 0.5);
      transform: translateY(-1px);
    }

    .secondary-row {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 1vmin;
      margin-top: 0.5vmin;
    }
    .btn-secondary {
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid rgba(255, 255, 255, 0.12);
      color: #cbd5e1;
      border-radius: 10px;
      padding: 1vmin;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.2s;
      text-align: center;
    }
    .btn-secondary:hover {
      background: rgba(255, 255, 255, 0.12);
      color: #fff;
    }
    .btn-secondary.danger:hover {
      background: rgba(239, 68, 68, 0.2);
      border-color: rgba(239, 68, 68, 0.5);
      color: #fca5a5;
    }
    .btn-ghost {
      background: none;
      border: none;
      color: #64748b;
      font-size: 11px;
      padding: 6px;
      cursor: pointer;
      margin-top: 4px;
      transition: color 0.2s;
      text-align: center;
    }
    .btn-ghost:hover {
      color: #94a3b8;
      text-decoration: underline;
    }
  `;

  @property({type: Boolean, reflect: true}) active = false;
  @property({type: Number}) remainingSeconds: number | null = null;
  @property({type: Number}) initialMinutes = 30;

  @state() private selectedMinutes = 30;
  @state() private fadeOut = true;

  private boundHandleKeydown = this.handleKeydown.bind(this);

  override connectedCallback() {
    super.connectedCallback();
    window.addEventListener('keydown', this.boundHandleKeydown);
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    window.removeEventListener('keydown', this.boundHandleKeydown);
  }

  override updated(changedProperties: Map<string, any>) {
    if (changedProperties.has('active') && this.active) {
      if (this.remainingSeconds !== null && this.remainingSeconds > 0) {
        this.selectedMinutes = Math.max(5, Math.ceil(this.remainingSeconds / 60));
      } else {
        this.selectedMinutes = this.initialMinutes || 30;
      }
    }
  }

  private handleKeydown(event: KeyboardEvent) {
    if (this.active && event.key === 'Escape') {
      this._dispatchClose();
    }
  }

  private handleOverlayClick(e: MouseEvent) {
    if (e.target === this.shadowRoot?.querySelector('.modal-overlay')) {
      this._dispatchClose();
    }
  }

  private formatTime(seconds: number): string {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  }

  private handlePresetClick(mins: number) {
    this.selectedMinutes = mins;
  }

  private handleSliderChange(e: Event) {
    this.selectedMinutes = Number((e.target as HTMLInputElement).value);
  }

  private stepMinutes(delta: number) {
    this.selectedMinutes = Math.max(1, Math.min(240, this.selectedMinutes + delta));
  }

  private _dispatchStartTimer() {
    this.dispatchEvent(
      new CustomEvent('timer-started', {
        detail: {
          minutes: this.selectedMinutes,
          fadeOut: this.fadeOut,
        },
        bubbles: true,
        composed: true,
      }),
    );
    this.active = false;
  }

  private _dispatchCancelTimer() {
    this.dispatchEvent(new CustomEvent('timer-cancelled', {bubbles: true, composed: true}));
    this.active = false;
  }

  private _dispatchExtend(additionalMinutes: number) {
    this.dispatchEvent(
      new CustomEvent('timer-extended', {
        detail: {additionalMinutes},
        bubbles: true,
        composed: true,
      }),
    );
  }

  private _dispatchDisableNoTimer() {
    this.dispatchEvent(new CustomEvent('disable-no-timer', {bubbles: true, composed: true}));
    this.active = false;
  }

  private _dispatchStopNow() {
    this.dispatchEvent(new CustomEvent('stop-now', {bubbles: true, composed: true}));
    this.active = false;
  }

  private _dispatchClose() {
    this.dispatchEvent(new CustomEvent('closed', {bubbles: true, composed: true}));
    this.active = false;
  }

  override render() {
    const classes = classMap({'modal-overlay': true, active: this.active});
    const presets = [
      {mins: 15, label: '15 мин', sub: 'быстро уснуть'},
      {mins: 30, label: '30 мин', sub: 'стандарт'},
      {mins: 45, label: '45 мин', sub: 'спокойно'},
      {mins: 60, label: '1 час', sub: 'полный релакс'},
      {mins: 90, label: '1.5 часа', sub: 'глубокий сон'},
      {mins: 120, label: '2 часа', sub: 'на всю ночь'},
    ];

    return html`
      <div
        class=${classes}
        @click=${this.handleOverlayClick}
        role="dialog"
        aria-modal="true"
        aria-labelledby="sleep-timer-title"
        ?hidden=${!this.active}>
        <div class="modal-content">
          <div class="header">
            <div class="title-wrap">
              <span class="moon-icon">🌙</span>
              <h3 id="sleep-timer-title" class="title">Таймер сна перед сном</h3>
            </div>
            <button class="close-btn" @click=${this._dispatchClose} title="Закрыть (Esc)">✕</button>
          </div>

          <p class="desc">
            Музыка поиграет выбранное время и плавно остановится, чтобы устройство не играло всю ночь и экономило батарею.
          </p>

          ${this.remainingSeconds !== null && this.remainingSeconds > 0
            ? html`
                <div class="active-timer-banner">
                  <div>
                    <div class="banner-text">Таймер сейчас активен:</div>
                    <div class="banner-time">${this.formatTime(this.remainingSeconds)}</div>
                  </div>
                  <div class="banner-actions">
                    <button class="mini-btn" @click=${() => this._dispatchExtend(5)}>+5 мин</button>
                    <button class="mini-btn" @click=${() => this._dispatchExtend(15)}>+15 мин</button>
                    <button class="mini-btn danger" @click=${this._dispatchCancelTimer}>Отменить</button>
                  </div>
                </div>
              `
            : ''}

          <span class="section-label">Быстрый выбор времени</span>
          <div class="presets-grid">
            ${presets.map(
              (p) => html`
                <button
                  class="preset-btn ${this.selectedMinutes === p.mins ? 'active' : ''}"
                  @click=${() => this.handlePresetClick(p.mins)}>
                  <span>${p.label}</span>
                  <span class="preset-sub">${p.sub}</span>
                </button>
              `,
            )}
          </div>

          <div class="slider-container">
            <div class="slider-header">
              <span class="slider-title">Точная настройка времени:</span>
              <span class="slider-val">${this.selectedMinutes} мин</span>
            </div>
            <div class="stepper-row">
              <button class="stepper-btn" @click=${() => this.stepMinutes(-5)} title="-5 минут">−</button>
              <input
                type="range"
                min="1"
                max="180"
                step="1"
                .value=${String(this.selectedMinutes)}
                @input=${this.handleSliderChange} />
              <button class="stepper-btn" @click=${() => this.stepMinutes(5)} title="+5 минут">+</button>
            </div>
          </div>

          <label class="option-row">
            <input
              type="checkbox"
              .checked=${this.fadeOut}
              @change=${(e: Event) => (this.fadeOut = (e.target as HTMLInputElement).checked)} />
            <span class="option-label">
              💤 <strong>Плавное затухание (Fade-out):</strong> громкость плавно сойдет на нет в последние 45 сек, чтобы не разбудить резким выключением.
            </span>
          </label>

          <div class="actions-grid">
            <button class="btn-primary" @click=${this._dispatchStartTimer}>
              <span>🌙 Запустить таймер на ${this.selectedMinutes} мин</span>
            </button>

            <div class="secondary-row">
              <button class="btn-secondary" @click=${this._dispatchDisableNoTimer} title="Отключить непрерывный режим без запуска таймера">
                Без таймера
              </button>
              <button class="btn-secondary danger" @click=${this._dispatchStopNow} title="Остановить музыку прямо сейчас">
                ⏹️ Остановить сейчас
              </button>
            </div>

            <button class="btn-ghost" @click=${this._dispatchClose}>
              Отмена (оставить непрерывное воспроизведение)
            </button>
          </div>
        </div>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'sleep-timer-modal': SleepTimerModal;
  }
}
