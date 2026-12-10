/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { css } from 'lit';
import { svg } from 'lit-html';
import { customElement, property } from 'lit/decorators.js';
import { IconButton } from './icon-button';

@customElement('breath-button')
export class BreathButton extends IconButton {
  @property({ type: Boolean, reflect: true }) active = false;
  @property({ type: Boolean, reflect: true }) audioGuideActive = false;
  @property({ type: Boolean, reflect: true }) micLiveActive = false;

  static override styles = [
    IconButton.styles,
    css`
      :host([active]) .breath-outer,
      :host([micLiveActive]) .breath-outer {
        animation: breathRingSlow 5s ease-in-out infinite;
        transform-origin: 70px 56px;
      }
      @keyframes breathRingSlow {
        0%, 100% {
          transform: scale(0.92);
          opacity: 0.45;
        }
        50% {
          transform: scale(1.08);
          opacity: 0.95;
        }
      }
      @media (prefers-reduced-motion: reduce) {
        :host([active]) .breath-outer,
        :host([micLiveActive]) .breath-outer {
          animation: none;
        }
      }
    `,
  ];

  override renderIcon() {
    const strokeColor = this.micLiveActive
      ? '#38bdf8'
      : this.active
        ? '#2dd4bf'
        : this.audioGuideActive
          ? '#818cf8'
          : '#FEFEFE';
    const innerFill = this.micLiveActive
      ? 'rgba(56, 189, 248, 0.25)'
      : this.active
        ? 'rgba(45, 212, 191, 0.25)'
        : this.audioGuideActive
          ? 'rgba(129, 140, 248, 0.25)'
          : 'none';

    return svg`
      <g>
        <!-- Outer expanding breath halo -->
        <circle
          class="breath-outer"
          cx="70"
          cy="56"
          r="25"
          stroke="${strokeColor}"
          stroke-width="2.4"
          stroke-opacity="0.5"
          fill="none"
        />
        <!-- Middle lotus/wave ring -->
        <circle
          cx="70"
          cy="56"
          r="16.5"
          stroke="${strokeColor}"
          stroke-width="3"
          fill="${innerFill}"
        />
        <!-- Smooth breath wave crest inside -->
        <path
          d="M57 57.5 C61 50, 65.5 50, 70 56 C74.5 62, 79 62, 83 54.5"
          stroke="${strokeColor}"
          stroke-width="2.8"
          stroke-linecap="round"
          fill="none"
        />
      </g>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'breath-button': BreathButton;
  }
}
