/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { css, html, LitElement } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { classMap } from 'lit-html/directives/class-map.js';
import {
  BINAURAL_PRESETS,
  BUILTIN_BREATH_PRESETS,
  DEFAULT_BREATH_CONFIG,
  type AudioGuideFollowMode,
  type BreathConfig,
  type BreathCueMode,
  type BreathPhase,
  type BreathPreset,
  type BreathStateSnapshot,
} from '../core/breath-engine';
import {
  computeAlignedBreathBpm,
  type AnalyzedAudioRhythm,
} from '../core/breath-audio-analyzer';
import {
  createInitialBreathMicSnapshot,
  type BreathMicSnapshot,
} from '../core/breath-mic-detector';

export interface AudioGuideUiState {
  fileName: string | null;
  isDecoding: boolean;
  error: string | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  playbackRate: number;
  loop: boolean;
  syncWithMusic: boolean;
  followMode: AudioGuideFollowMode;
  analysis: AnalyzedAudioRhythm | null;
  isRecording: boolean;
  recordingSeconds: number;
  recordingLevel: number;
  canDownloadRecording: boolean;
}

type ModalTab = 'rhythm' | 'mic' | 'audio' | 'sound';

const PHASE_ACCENT: Record<BreathPhase, { main: string; glow: string; hint: string }> = {
  inhale: { main: '#2dd4bf', glow: 'rgba(45, 212, 191, 0.28)', hint: 'Медленно наполняйте лёгкие' },
  holdIn: { main: '#f59e0b', glow: 'rgba(245, 158, 11, 0.24)', hint: 'Спокойно удерживайте воздух' },
  exhale: { main: '#818cf8', glow: 'rgba(129, 140, 248, 0.28)', hint: 'Плавно отпускайте напряжение' },
  holdOut: { main: '#94a3b8', glow: 'rgba(148, 163, 184, 0.2)', hint: 'Тихая пауза перед вдохом' },
};

@customElement('breath-modal')
export class BreathModal extends LitElement {
  static override styles = css`
    :host {
      --bg-surface: #111319;
      --bg-elevated: #181b24;
      --bg-subtle: rgba(255, 255, 255, 0.04);
      --border-hairline: rgba(255, 255, 255, 0.09);
      --text-primary: #f1f5f9;
      --text-secondary: #94a3b8;
      --text-muted: #64748b;
      --accent-teal: #2dd4bf;
      --accent-indigo: #818cf8;
      --accent-amber: #f59e0b;
      --danger: #f87171;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
    }

    * {
      box-sizing: border-box;
    }

    .modal-overlay {
      position: fixed;
      inset: 0;
      background-color: rgba(4, 6, 12, 0.8);
      backdrop-filter: blur(10px);
      display: flex;
      align-items: center;
      justify-content: center;
      z-index: 1150;
      opacity: 0;
      visibility: hidden;
      transition: opacity 0.2s cubic-bezier(0.16, 1, 0.3, 1), visibility 0s linear 0.2s;
      padding: 12px;
    }

    .modal-overlay.active {
      opacity: 1;
      visibility: visible;
      transition: opacity 0.2s cubic-bezier(0.16, 1, 0.3, 1), visibility 0s linear 0s;
    }

    .modal-shell {
      background: var(--bg-surface);
      color: var(--text-primary);
      border: 1px solid var(--border-hairline);
      border-radius: 20px;
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.72);
      width: 100%;
      max-width: 600px;
      max-height: 92vh;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      transform: translateY(8px) scale(0.985);
      transition: transform 0.22s cubic-bezier(0.16, 1, 0.3, 1);
    }

    .modal-overlay.active .modal-shell {
      transform: translateY(0) scale(1);
    }

    /* Header */
    .modal-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 16px 20px 12px;
      border-bottom: 1px solid var(--border-hairline);
      flex-shrink: 0;
    }

    .modal-title {
      margin: 0;
      font-size: 18px;
      font-weight: 650;
      letter-spacing: -0.01em;
      color: var(--text-primary);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .header-actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-shrink: 0;
    }

    .icon-action-btn {
      min-height: 40px;
      padding: 0 12px;
      border-radius: 10px;
      border: 1px solid var(--border-hairline);
      background: var(--bg-subtle);
      color: var(--text-secondary);
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      white-space: nowrap;
      transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
    }

    .icon-action-btn:hover {
      background: rgba(255, 255, 255, 0.09);
      color: var(--text-primary);
    }

    .icon-action-btn:focus-visible,
    .close-btn:focus-visible,
    .seg-btn:focus-visible,
    .preset-btn:focus-visible,
    .step-btn:focus-visible,
    .primary-btn:focus-visible,
    .secondary-btn:focus-visible {
      outline: 2px solid var(--accent-teal);
      outline-offset: 2px;
    }

    .close-btn {
      width: 40px;
      height: 40px;
      border-radius: 10px;
      border: 1px solid transparent;
      background: var(--bg-subtle);
      color: var(--text-secondary);
      font-size: 17px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: background-color 0.15s ease, color 0.15s ease;
    }

    .close-btn:hover {
      background: rgba(255, 255, 255, 0.12);
      color: var(--text-primary);
    }

    /* Segmented Tabs */
    .tabs-bar {
      padding: 12px 20px 0;
      flex-shrink: 0;
    }

    .segmented {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 4px;
      padding: 4px;
      background: var(--bg-elevated);
      border-radius: 12px;
      border: 1px solid var(--border-hairline);
    }

    .segmented.cols-4 {
      grid-template-columns: repeat(4, 1fr);
    }

    .segmented.top-tabs {
      grid-template-columns: repeat(4, 1fr);
    }

    .seg-btn {
      min-height: 40px;
      padding: 8px 10px;
      border: none;
      border-radius: 8px;
      background: transparent;
      color: var(--text-secondary);
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      transition: background-color 0.15s ease, color 0.15s ease;
    }

    .seg-btn:hover {
      color: var(--text-primary);
    }

    .seg-btn.active {
      background: rgba(45, 212, 191, 0.14);
      color: #f8fafc;
      font-weight: 600;
    }

    /* Scrollable Body */
    .modal-body {
      padding: 18px 20px 20px;
      overflow-y: auto;
      flex: 1;
      -webkit-overflow-scrolling: touch;
      display: flex;
      flex-direction: column;
      gap: 20px;
    }

    /* Hero Breathing Orb */
    .orb-stage {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 8px 0 4px;
      gap: 10px;
    }

    .orb-wrap {
      position: relative;
      width: 196px;
      height: 196px;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      user-select: none;
      -webkit-tap-highlight-color: transparent;
    }

    .orb-halo {
      position: absolute;
      inset: 14px;
      border-radius: 50%;
      will-change: transform, opacity;
      transition: background-color 0.45s ease;
      pointer-events: none;
    }

    .orb-svg {
      position: relative;
      width: 196px;
      height: 196px;
      transform: rotate(-90deg);
    }

    .orb-track {
      fill: none;
      stroke: rgba(255, 255, 255, 0.08);
      stroke-width: 5;
    }

    .orb-progress {
      fill: none;
      stroke-width: 5;
      stroke-linecap: round;
      transition: stroke 0.35s ease;
    }

    .orb-center {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      pointer-events: none;
      padding: 16px;
    }

    .orb-phase {
      font-size: 16px;
      font-weight: 600;
      letter-spacing: 0.01em;
      color: var(--text-primary);
      line-height: 1.2;
    }

    .orb-timer {
      font-size: 40px;
      font-weight: 700;
      line-height: 1.05;
      font-variant-numeric: tabular-nums;
      letter-spacing: -0.02em;
      margin: 4px 0 2px;
    }

    .orb-sub {
      font-size: 12px;
      color: var(--text-secondary);
      font-variant-numeric: tabular-nums;
    }

    .orb-meta {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: center;
      gap: 8px;
      font-size: 12.5px;
      color: var(--text-secondary);
      font-variant-numeric: tabular-nums;
    }

    .meta-sep {
      color: var(--text-muted);
    }

    /* Section Headers (natural title case, no uppercase shouting or code prefixes) */
    .section {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .section-divider {
      height: 1px;
      background: var(--border-hairline);
      margin: 2px 0;
    }

    .section-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
    }

    .section-title {
      font-size: 14px;
      font-weight: 600;
      color: var(--text-primary);
      margin: 0;
    }

    .section-note {
      font-size: 12px;
      color: var(--text-secondary);
      font-variant-numeric: tabular-nums;
    }

    /* Presets Grid */
    .presets-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 8px;
    }

    .preset-item {
      position: relative;
      display: flex;
    }

    .preset-btn {
      width: 100%;
      min-height: 52px;
      padding: 8px 10px;
      border-radius: 12px;
      border: 1px solid var(--border-hairline);
      background: var(--bg-elevated);
      color: var(--text-primary);
      cursor: pointer;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 2px;
      transition: border-color 0.15s ease, background-color 0.15s ease, transform 0.12s ease;
    }

    .preset-btn:hover {
      background: rgba(255, 255, 255, 0.07);
      border-color: rgba(255, 255, 255, 0.2);
    }

    .preset-btn:active {
      transform: scale(0.98);
    }

    .preset-btn.active {
      background: rgba(45, 212, 191, 0.12);
      border-color: rgba(45, 212, 191, 0.65);
    }

    .preset-pattern {
      font-size: 14px;
      font-weight: 650;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }

    .preset-label {
      font-size: 11px;
      color: var(--text-secondary);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      max-width: 100%;
    }

    .preset-btn.active .preset-label {
      color: #99f6e4;
    }

    .preset-del {
      position: absolute;
      top: 4px;
      right: 4px;
      width: 22px;
      height: 22px;
      border: none;
      border-radius: 6px;
      background: rgba(0, 0, 0, 0.45);
      color: var(--text-secondary);
      font-size: 12px;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .preset-del:hover {
      color: var(--danger);
      background: rgba(239, 68, 68, 0.2);
    }

    /* Phase Sliders (clean rows with hairline dividers, no nested cards-in-cards) */
    .phase-list {
      display: flex;
      flex-direction: column;
    }

    .phase-row {
      display: flex;
      flex-direction: column;
      gap: 8px;
      padding: 12px 0;
      border-bottom: 1px solid var(--border-hairline);
    }

    .phase-row:last-child {
      border-bottom: none;
    }

    .phase-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }

    .phase-name {
      font-size: 14px;
      font-weight: 500;
      color: var(--text-primary);
    }

    .phase-value {
      font-size: 15px;
      font-weight: 650;
      font-variant-numeric: tabular-nums;
      min-width: 58px;
      text-align: right;
    }

    .phase-controls {
      display: flex;
      align-items: center;
      gap: 10px;
    }

    .step-btn {
      width: 44px;
      height: 40px;
      border-radius: 10px;
      border: 1px solid var(--border-hairline);
      background: var(--bg-elevated);
      color: var(--text-primary);
      font-size: 18px;
      font-weight: 600;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      transition: background-color 0.15s ease, border-color 0.15s ease;
    }

    .step-btn:hover {
      background: rgba(255, 255, 255, 0.1);
      border-color: rgba(255, 255, 255, 0.22);
    }

    .step-btn:active {
      transform: scale(0.96);
    }

    input[type='range'] {
      flex: 1;
      height: 6px;
      cursor: pointer;
      accent-color: var(--accent-teal);
      min-width: 0;
    }

    input[type='range'].exhale-range {
      accent-color: var(--accent-indigo);
    }

    input[type='range'].hold-range {
      accent-color: var(--accent-amber);
    }

    .num-input {
      width: 64px;
      height: 40px;
      border-radius: 10px;
      border: 1px solid var(--border-hairline);
      background: var(--bg-elevated);
      color: var(--text-primary);
      font-size: 14px;
      font-weight: 600;
      text-align: center;
      font-variant-numeric: tabular-nums;
      flex-shrink: 0;
    }

    .num-input:focus {
      outline: none;
      border-color: var(--accent-teal);
    }

    /* Save Custom Preset Row */
    .save-row {
      display: flex;
      gap: 8px;
      align-items: center;
    }

    .text-input {
      flex: 1;
      height: 44px;
      border-radius: 10px;
      border: 1px solid var(--border-hairline);
      background: var(--bg-elevated);
      color: var(--text-primary);
      padding: 0 14px;
      font-size: 14px;
      min-width: 0;
    }

    .text-input::placeholder {
      color: var(--text-muted);
    }

    .text-input:focus {
      outline: none;
      border-color: var(--accent-teal);
    }

    /* Audio Upload Drop Zone */
    .drop-zone {
      border: 1.5px dashed rgba(255, 255, 255, 0.2);
      border-radius: 14px;
      padding: 28px 20px;
      text-align: center;
      background: var(--bg-elevated);
      cursor: pointer;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
      transition: border-color 0.15s ease, background-color 0.15s ease;
    }

    .drop-zone:hover,
    .drop-zone.dragover {
      border-color: var(--accent-teal);
      background: rgba(45, 212, 191, 0.06);
    }

    .drop-title {
      font-size: 15px;
      font-weight: 600;
      color: var(--text-primary);
    }

    .drop-sub {
      font-size: 12.5px;
      color: var(--text-secondary);
      max-width: 380px;
      line-height: 1.45;
    }

    .file-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }

    .file-name {
      font-size: 14px;
      font-weight: 600;
      color: var(--text-primary);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      min-width: 0;
    }

    .file-meta {
      font-size: 12px;
      color: var(--text-secondary);
      font-variant-numeric: tabular-nums;
      margin-top: 2px;
    }

    .waveform-box {
      position: relative;
      height: 108px;
      border-radius: 12px;
      background: #0b0d13;
      border: 1px solid var(--border-hairline);
      overflow: hidden;
      cursor: pointer;
      touch-action: none;
    }

    canvas.waveform-canvas {
      width: 100%;
      height: 100%;
      display: block;
    }

    .waveform-time {
      display: flex;
      justify-content: space-between;
      font-size: 12px;
      color: var(--text-secondary);
      font-variant-numeric: tabular-nums;
      margin-top: 6px;
    }

    .audio-transport {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
    }

    .analysis-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 12px 0;
      border-top: 1px solid var(--border-hairline);
      border-bottom: 1px solid var(--border-hairline);
    }

    .analysis-stats {
      display: flex;
      flex-direction: column;
      gap: 3px;
    }

    .analysis-main {
      font-size: 14px;
      font-weight: 600;
      color: var(--text-primary);
      font-variant-numeric: tabular-nums;
    }

    .analysis-hint {
      font-size: 12px;
      color: var(--text-secondary);
      font-variant-numeric: tabular-nums;
    }

    .analysis-actions {
      display: flex;
      gap: 8px;
      flex-wrap: wrap;
    }

    .error-banner {
      padding: 12px 14px;
      border-radius: 10px;
      border: 1px solid rgba(248, 113, 113, 0.4);
      background: rgba(248, 113, 113, 0.08);
      color: #fecaca;
      font-size: 13px;
      line-height: 1.4;
    }

    /* Toggle Rows */
    .toggle-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 14px;
      min-height: 52px;
      padding: 8px 0;
      cursor: pointer;
      user-select: none;
      border-bottom: 1px solid var(--border-hairline);
    }

    .toggle-row:last-child {
      border-bottom: none;
    }

    .toggle-copy {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
    }

    .toggle-label {
      font-size: 14px;
      font-weight: 500;
      color: var(--text-primary);
    }

    .toggle-desc {
      font-size: 12px;
      color: var(--text-secondary);
      line-height: 1.35;
    }

    .switch {
      position: relative;
      display: inline-block;
      width: 46px;
      height: 26px;
      flex-shrink: 0;
    }

    .switch input {
      opacity: 0;
      width: 0;
      height: 0;
    }

    .switch-track {
      position: absolute;
      inset: 0;
      background: rgba(255, 255, 255, 0.14);
      border-radius: 999px;
      transition: background-color 0.18s ease;
    }

    .switch-track::before {
      content: '';
      position: absolute;
      width: 20px;
      height: 20px;
      left: 3px;
      top: 3px;
      border-radius: 50%;
      background: #f8fafc;
      transition: transform 0.18s cubic-bezier(0.16, 1, 0.3, 1);
    }

    .switch input:checked + .switch-track {
      background: var(--accent-teal);
    }

    .switch input:checked + .switch-track::before {
      transform: translateX(20px);
      background: #042f2e;
    }

    /* Buttons */
    .primary-btn {
      min-height: 48px;
      padding: 12px 20px;
      border-radius: 12px;
      border: none;
      background: var(--accent-teal);
      color: #042f2e;
      font-size: 15px;
      font-weight: 700;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      white-space: nowrap;
      transition: transform 0.14s ease, filter 0.15s ease, background-color 0.15s ease;
    }

    .primary-btn:hover {
      filter: brightness(1.06);
    }

    .primary-btn:active {
      transform: scale(0.985);
    }

    .primary-btn.stop {
      background: rgba(248, 113, 113, 0.16);
      color: #fecaca;
      border: 1px solid rgba(248, 113, 113, 0.45);
    }

    .secondary-btn {
      min-height: 44px;
      padding: 10px 14px;
      border-radius: 10px;
      border: 1px solid var(--border-hairline);
      background: var(--bg-elevated);
      color: var(--text-primary);
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      white-space: nowrap;
      transition: background-color 0.15s ease, border-color 0.15s ease;
    }

    .secondary-btn:hover {
      background: rgba(255, 255, 255, 0.09);
      border-color: rgba(255, 255, 255, 0.22);
    }

    .secondary-btn.accent {
      border-color: rgba(45, 212, 191, 0.45);
      color: #99f6e4;
      background: rgba(45, 212, 191, 0.08);
    }

    .secondary-btn.danger {
      color: #fca5a5;
    }

    .secondary-btn.danger:hover {
      border-color: rgba(248, 113, 113, 0.5);
      background: rgba(248, 113, 113, 0.14);
    }

    .flex-1 {
      flex: 1;
    }

    /* Sticky Footer (Thumb Zone) */
    .modal-footer {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 14px 20px;
      border-top: 1px solid var(--border-hairline);
      background: var(--bg-surface);
      flex-shrink: 0;
    }

    /* Distraction-Free Dark OLED Focus Overlay */
    .focus-overlay {
      position: fixed;
      inset: 0;
      z-index: 1300;
      background: #020305;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 28px;
      padding: 24px;
      cursor: pointer;
      user-select: none;
    }

    .focus-orb-wrap {
      position: relative;
      width: min(72vw, 310px);
      height: min(72vw, 310px);
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .focus-phase {
      font-size: 28px;
      font-weight: 600;
      color: #e2e8f0;
    }

    .focus-timer {
      font-size: 64px;
      font-weight: 700;
      font-variant-numeric: tabular-nums;
      line-height: 1;
      margin: 6px 0;
    }

    .focus-hint {
      font-size: 14px;
      color: #64748b;
      text-align: center;
    }

    .focus-meta {
      font-size: 13px;
      color: #475569;
      font-variant-numeric: tabular-nums;
    }

    .hidden-input {
      display: none;
    }

    /* Progressive Ramp UI */
    .ramp-bar-wrap {
      width: 100%;
      max-width: 340px;
      display: flex;
      flex-direction: column;
      gap: 5px;
      margin-top: 2px;
    }

    .ramp-track {
      width: 100%;
      height: 4px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.08);
      overflow: hidden;
    }

    .ramp-fill {
      height: 100%;
      width: 100%;
      background: linear-gradient(90deg, var(--accent-teal), var(--accent-indigo));
      transform-origin: left center;
      transition: transform 0.25s ease;
    }

    .ramp-caption {
      font-size: 11.5px;
      color: var(--text-secondary);
      text-align: center;
      font-variant-numeric: tabular-nums;
    }

    .target-grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 10px;
    }

    .target-cell {
      display: flex;
      flex-direction: column;
      gap: 6px;
      padding: 10px 12px;
      border-radius: 12px;
      background: var(--bg-elevated);
      border: 1px solid var(--border-hairline);
    }

    .target-cell-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 12.5px;
      color: var(--text-secondary);
    }

    .target-cell-val {
      font-weight: 650;
      color: var(--text-primary);
      font-variant-numeric: tabular-nums;
    }

    .target-stepper {
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .target-stepper .step-btn {
      width: 36px;
      height: 36px;
      font-size: 16px;
    }

    .target-stepper .num-input {
      flex: 1;
      width: 0;
      height: 36px;
      min-width: 44px;
    }

    .quick-row {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }

    .quick-btn {
      min-height: 36px;
      padding: 6px 11px;
      border-radius: 8px;
      border: 1px solid var(--border-hairline);
      background: var(--bg-elevated);
      color: var(--text-secondary);
      font-size: 12.5px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      cursor: pointer;
      white-space: nowrap;
      transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
    }

    .quick-btn:hover {
      background: rgba(255, 255, 255, 0.08);
      color: var(--text-primary);
    }

    .quick-btn.active {
      border-color: rgba(45, 212, 191, 0.6);
      background: rgba(45, 212, 191, 0.12);
      color: #ccfbf1;
    }

    /* Dictaphone Recorder Panel */
    .record-panel {
      border: 1px solid rgba(248, 113, 113, 0.45);
      border-radius: 14px;
      padding: 22px 18px;
      background: rgba(248, 113, 113, 0.06);
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 14px;
      text-align: center;
    }

    .record-timer {
      font-size: 38px;
      font-weight: 700;
      color: #fecaca;
      font-variant-numeric: tabular-nums;
      line-height: 1;
      letter-spacing: -0.02em;
    }

    .record-meter-track {
      width: 100%;
      max-width: 340px;
      height: 8px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.09);
      overflow: hidden;
    }

    .record-meter-fill {
      width: 100%;
      height: 100%;
      background: linear-gradient(90deg, #2dd4bf 0%, #f59e0b 70%, #f87171 100%);
      transform-origin: left center;
      will-change: transform;
    }

    .drop-actions {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 8px;
      margin-top: 8px;
    }

    .binaural-grid {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
    }

    /* Microphone Breath Tracking Tab */
    .mode-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
    }

    .mode-card {
      background: var(--bg-elevated);
      border: 1px solid var(--border-hairline);
      border-radius: 14px;
      padding: 14px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      gap: 12px;
    }

    .mode-card.active {
      border-color: rgba(45, 212, 191, 0.55);
      background: rgba(45, 212, 191, 0.06);
    }

    .mode-title {
      font-size: 14.5px;
      font-weight: 650;
      color: var(--text-primary);
      margin: 0 0 4px 0;
    }

    .mode-desc {
      font-size: 12px;
      color: var(--text-secondary);
      line-height: 1.45;
      margin: 0;
    }

    .mic-live-card {
      border: 1px solid rgba(56, 189, 248, 0.42);
      border-radius: 14px;
      padding: 16px;
      background: rgba(56, 189, 248, 0.06);
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .mic-live-top {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
    }

    .mic-phase-title {
      font-size: 22px;
      font-weight: 700;
      color: #f8fafc;
      line-height: 1.15;
    }

    .mic-phase-meta {
      font-size: 13px;
      color: var(--text-secondary);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }

    .meter-pair {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }

    .meter-label-row {
      display: flex;
      justify-content: space-between;
      font-size: 11.5px;
      color: var(--text-secondary);
      font-variant-numeric: tabular-nums;
    }

    .select-input {
      width: 100%;
      min-height: 44px;
      border-radius: 10px;
      border: 1px solid var(--border-hairline);
      background: var(--bg-elevated);
      color: var(--text-primary);
      padding: 0 12px;
      font-size: 13.5px;
      cursor: pointer;
    }

    .select-input:focus {
      outline: none;
      border-color: var(--accent-teal);
    }

    .note-box {
      padding: 10px 12px;
      border-radius: 10px;
      border: 1px solid var(--border-hairline);
      background: rgba(255, 255, 255, 0.03);
      font-size: 12px;
      color: var(--text-secondary);
      line-height: 1.45;
    }

    .live-params-card {
      border: 1px solid rgba(45, 212, 191, 0.28);
      border-radius: 14px;
      padding: 14px;
      background: rgba(45, 212, 191, 0.05);
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .live-params-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
    }

    .live-params-grid {
      display: grid;
      grid-template-columns: repeat(2, 1fr);
      gap: 10px;
    }

    .live-param-item {
      display: flex;
      flex-direction: column;
      gap: 4px;
      background: rgba(17, 19, 25, 0.7);
      border: 1px solid var(--border-hairline);
      border-radius: 10px;
      padding: 9px 11px;
    }

    .live-param-top {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 6px;
    }

    .live-param-label {
      font-size: 12px;
      color: var(--text-secondary);
    }

    .live-param-val {
      font-size: 14px;
      font-weight: 700;
      color: #f8fafc;
      font-variant-numeric: tabular-nums;
    }

    .live-param-sub {
      font-size: 11px;
      color: var(--text-muted);
      font-variant-numeric: tabular-nums;
    }

    .live-param-bar {
      width: 100%;
      height: 5px;
      border-radius: 3px;
      background: rgba(255, 255, 255, 0.08);
      overflow: hidden;
    }

    .live-param-fill {
      height: 100%;
      width: 100%;
      transform-origin: left center;
      background: linear-gradient(90deg, var(--accent-indigo), var(--accent-teal));
      transition: transform 0.08s linear;
    }

    @media (max-width: 520px) {
      .binaural-grid {
        grid-template-columns: repeat(2, 1fr);
      }
      .target-grid,
      .mode-grid {
        grid-template-columns: 1fr;
      }
    }

    @media (max-width: 520px) {
      .modal-overlay {
        padding: 0;
        align-items: flex-end;
      }
      .modal-shell {
        max-height: 92vh;
        border-radius: 22px 22px 0 0;
        border-bottom: none;
      }
      .presets-grid {
        grid-template-columns: repeat(2, 1fr);
      }
      .modal-footer {
        flex-wrap: wrap;
        padding-bottom: max(14px, env(safe-area-inset-bottom));
      }
      .segmented.cols-4 {
        grid-template-columns: repeat(2, 1fr);
      }
      .seg-btn {
        padding: 8px 6px;
        font-size: 12.5px;
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .modal-overlay,
      .modal-shell,
      .orb-halo,
      .switch-track::before {
        transition: none;
      }
    }
  `;

  @property({ type: Boolean, reflect: true }) active = false;
  @property({ type: Object }) config: BreathConfig = { ...DEFAULT_BREATH_CONFIG };
  @property({ type: Object }) snapshot: BreathStateSnapshot = {
    running: false,
    phase: 'inhale',
    phaseLabel: 'Вдох',
    phaseElapsed: 0,
    phaseDuration: 5,
    phaseRemaining: 5,
    phaseProgress: 0,
    level: 0.25,
    cycleCount: 0,
    sessionSeconds: 0,
    rampProgress: 0,
    effectiveInhale: 5,
    effectiveHoldIn: 0,
    effectiveExhale: 5,
    effectiveHoldOut: 0,
    appliedGainPercent: 100,
    appliedFilterHz: 20000,
  };
  @property({ type: Array }) customPresets: BreathPreset[] = [];
  @property({ type: Number }) currentAppBpm = 120;
  @property({ type: Object }) audioGuide: AudioGuideUiState = {
    fileName: null,
    isDecoding: false,
    error: null,
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    volume: 0.75,
    playbackRate: 1.0,
    loop: true,
    syncWithMusic: true,
    followMode: 'wave',
    analysis: null,
    isRecording: false,
    recordingSeconds: 0,
    recordingLevel: 0,
    canDownloadRecording: false,
  };
  @property({ type: Object }) micBreath: BreathMicSnapshot = createInitialBreathMicSnapshot();

  @state() private activeTab: ModalTab = 'rhythm';
  @state() private isDragOver = false;
  @state() private showSaveRow = false;
  @state() private newPresetName = '';
  @state() private focusMode = false;

  @query('#audio-file-input') private fileInput!: HTMLInputElement;
  @query('#waveform-canvas') private waveformCanvas?: HTMLCanvasElement;

  private boundKeydown = this.handleKeydown.bind(this);
  private isScrubbing = false;

  override connectedCallback() {
    super.connectedCallback();
    window.addEventListener('keydown', this.boundKeydown);
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    window.removeEventListener('keydown', this.boundKeydown);
  }

  override updated() {
    if (this.active && this.activeTab === 'audio' && this.audioGuide.analysis) {
      this.drawWaveform();
    }
  }

  private handleKeydown(e: KeyboardEvent) {
    if (!this.active) return;
    if (e.key === 'Escape') {
      if (this.focusMode) {
        this.focusMode = false;
      } else {
        this.emitClose();
      }
    }
  }

  private handleOverlayClick(e: MouseEvent) {
    if (e.target === e.currentTarget) {
      this.emitClose();
    }
  }

  private emitClose() {
    this.focusMode = false;
    this.dispatchEvent(new CustomEvent('closed', { bubbles: true, composed: true }));
  }

  private emitMinimize() {
    this.focusMode = false;
    this.dispatchEvent(new CustomEvent('breath-minimize', { bubbles: true, composed: true }));
  }

  private emitConfig(partial: Partial<BreathConfig>) {
    const next: BreathConfig = { ...this.config, ...partial };
    this.dispatchEvent(
      new CustomEvent('breath-config-changed', {
        detail: next,
        bubbles: true,
        composed: true,
      }),
    );
  }

  private emitToggleRun() {
    this.dispatchEvent(new CustomEvent('breath-toggle', { bubbles: true, composed: true }));
  }

  private emitSyncBpm(bpm: number) {
    this.dispatchEvent(
      new CustomEvent('breath-sync-bpm', {
        detail: { bpm },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private emitAudioSetting(partial: Partial<AudioGuideUiState>) {
    this.dispatchEvent(
      new CustomEvent('audio-guide-setting', {
        detail: partial,
        bubbles: true,
        composed: true,
      }),
    );
  }

  private formatSec(sec: number): string {
    return Number.isInteger(sec) ? `${sec} с` : `${sec.toFixed(1)} с`;
  }

  private formatClock(totalSeconds: number): string {
    const s = Math.max(0, Math.floor(totalSeconds));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${rem < 10 ? '0' : ''}${rem}`;
  }

  private formatCountdown(rem: number): string {
    if (rem >= 10) return String(Math.ceil(rem));
    return rem.toFixed(1);
  }

  private formatFreq(hz: number): string {
    if (hz >= 1000) return `${(hz / 1000).toFixed(1)} кГц`;
    return `${Math.round(hz)} Гц`;
  }

  private isPresetActive(p: BreathPreset): boolean {
    return (
      Math.abs(this.config.inhale - p.inhale) < 0.01 &&
      Math.abs(this.config.holdIn - p.holdIn) < 0.01 &&
      Math.abs(this.config.exhale - p.exhale) < 0.01 &&
      Math.abs(this.config.holdOut - p.holdOut) < 0.01
    );
  }

  private applyPreset(p: BreathPreset) {
    this.emitConfig({
      inhale: p.inhale,
      holdIn: p.holdIn,
      exhale: p.exhale,
      holdOut: p.holdOut,
    });
  }

  private stepPhase(key: 'inhale' | 'holdIn' | 'exhale' | 'holdOut', delta: number) {
    const min = key === 'inhale' || key === 'exhale' ? 1 : 0;
    const max = key === 'inhale' || key === 'exhale' ? 60 : 30;
    const next = Math.round(Math.max(min, Math.min(max, this.config[key] + delta)) * 2) / 2;
    this.emitConfig({ [key]: next });
  }

  private handlePhaseNumberInput(key: 'inhale' | 'holdIn' | 'exhale' | 'holdOut', e: Event) {
    const raw = Number((e.target as HTMLInputElement).value);
    if (!Number.isFinite(raw)) return;
    const min = key === 'inhale' || key === 'exhale' ? 1 : 0;
    const max = key === 'inhale' || key === 'exhale' ? 60 : 30;
    const clamped = Math.round(Math.max(min, Math.min(max, raw)) * 2) / 2;
    this.emitConfig({ [key]: clamped });
  }

  private stepRampTarget(
    key: 'rampTargetInhale' | 'rampTargetHoldIn' | 'rampTargetExhale' | 'rampTargetHoldOut',
    delta: number,
  ) {
    const min = key === 'rampTargetInhale' || key === 'rampTargetExhale' ? 1 : 0;
    const max = key === 'rampTargetInhale' || key === 'rampTargetExhale' ? 60 : 30;
    const next = Math.round(Math.max(min, Math.min(max, this.config[key] + delta)) * 2) / 2;
    this.emitConfig({ [key]: next });
  }

  private handleRampNumberInput(
    key: 'rampTargetInhale' | 'rampTargetHoldIn' | 'rampTargetExhale' | 'rampTargetHoldOut',
    e: Event,
  ) {
    const raw = Number((e.target as HTMLInputElement).value);
    if (!Number.isFinite(raw)) return;
    const min = key === 'rampTargetInhale' || key === 'rampTargetExhale' ? 1 : 0;
    const max = key === 'rampTargetInhale' || key === 'rampTargetExhale' ? 60 : 30;
    const clamped = Math.round(Math.max(min, Math.min(max, raw)) * 2) / 2;
    this.emitConfig({ [key]: clamped });
  }

  private formatPattern(inhale: number, holdIn: number, exhale: number, holdOut: number): string {
    if (holdIn > 0 || holdOut > 0) {
      return holdOut > 0
        ? `${inhale}·${holdIn}·${exhale}·${holdOut}`
        : `${inhale}·${holdIn}·${exhale}`;
    }
    return `${inhale}·${exhale}`;
  }

  private handleSaveCustomPreset() {
    const c = this.config;
    const pattern =
      c.holdIn > 0 || c.holdOut > 0
        ? `${c.inhale} · ${c.holdIn} · ${c.exhale}${c.holdOut > 0 ? ` · ${c.holdOut}` : ''}`
        : `${c.inhale} · ${c.exhale}`;
    const subtitle = this.newPresetName.trim() || 'Свой ритм';
    this.dispatchEvent(
      new CustomEvent('breath-save-preset', {
        detail: {
          name: pattern,
          subtitle,
          inhale: c.inhale,
          holdIn: c.holdIn,
          exhale: c.exhale,
          holdOut: c.holdOut,
        },
        bubbles: true,
        composed: true,
      }),
    );
    this.newPresetName = '';
    this.showSaveRow = false;
  }

  private handleDeletePreset(id: string, e: Event) {
    e.stopPropagation();
    this.dispatchEvent(
      new CustomEvent('breath-delete-preset', {
        detail: { id },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private triggerFilePicker() {
    this.fileInput?.click();
  }

  private handleFileSelected(e: Event) {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file) {
      this.dispatchFile(file);
    }
    input.value = '';
  }

  private handleDragOver(e: DragEvent) {
    e.preventDefault();
    this.isDragOver = true;
  }

  private handleDragLeave() {
    this.isDragOver = false;
  }

  private handleDrop(e: DragEvent) {
    e.preventDefault();
    this.isDragOver = false;
    const file = e.dataTransfer?.files?.[0];
    if (file) {
      this.dispatchFile(file);
    }
  }

  private dispatchFile(file: File) {
    this.dispatchEvent(
      new CustomEvent('audio-guide-upload', {
        detail: { file },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private handleWaveformPointerDown(e: PointerEvent) {
    if (!this.audioGuide.duration) return;
    this.isScrubbing = true;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    this.scrubFromEvent(e);
  }

  private handleWaveformPointerMove(e: PointerEvent) {
    if (!this.isScrubbing) return;
    this.scrubFromEvent(e);
  }

  private handleWaveformPointerUp(e: PointerEvent) {
    if (!this.isScrubbing) return;
    this.isScrubbing = false;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  }

  private scrubFromEvent(e: PointerEvent) {
    const el = e.currentTarget as HTMLElement;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const targetTime = ratio * this.audioGuide.duration;
    this.dispatchEvent(
      new CustomEvent('audio-guide-seek', {
        detail: { time: targetTime },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private drawWaveform() {
    const canvas = this.waveformCanvas;
    const analysis = this.audioGuide.analysis;
    if (!canvas || !analysis) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = canvas.clientWidth || 520;
    const height = canvas.clientHeight || 108;
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const midY = height / 2;
    const peaks = analysis.waveformPeaks;
    const count = peaks.length;
    const playRatio =
      this.audioGuide.duration > 0
        ? Math.max(0, Math.min(1, this.audioGuide.currentTime / this.audioGuide.duration))
        : 0;
    const playX = playRatio * width;

    // Subtle centerline
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(width, midY);
    ctx.stroke();

    // Waveform peak bars
    const barSlot = width / count;
    const barW = Math.max(1.2, barSlot - 1);
    for (let i = 0; i < count; i++) {
      const x = i * barSlot;
      const amp = Math.max(0.03, peaks[i]);
      const h = amp * (height * 0.78);
      ctx.fillStyle = x <= playX ? 'rgba(45, 212, 191, 0.85)' : 'rgba(148, 163, 184, 0.38)';
      ctx.fillRect(x, midY - h / 2, barW, h);
    }

    // Slow smoothed breathing envelope curve overlay
    const env = analysis.slowEnvelope;
    if (env.length > 2) {
      ctx.strokeStyle = 'rgba(129, 140, 248, 0.85)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      const step = Math.max(1, Math.floor(env.length / 180));
      let started = false;
      for (let i = 0; i < env.length; i += step) {
        const x = (i / (env.length - 1)) * width;
        const y = height - 10 - env[i] * (height - 22);
        if (!started) {
          ctx.moveTo(x, y);
          started = true;
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.stroke();
    }

    // Playhead marker
    ctx.strokeStyle = '#f8fafc';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(playX, 0);
    ctx.lineTo(playX, height);
    ctx.stroke();
  }

  private renderFocusOverlay() {
    if (!this.focusMode) return '';
    const s = this.snapshot;
    const palette = PHASE_ACCENT[s.phase];
    const scale = 0.58 + s.level * 0.42;
    const radius = 132;
    const circumference = 2 * Math.PI * radius;
    const dashOffset = circumference * (1 - (s.running ? s.phaseProgress : 0));

    return html`
      <div
        class="focus-overlay"
        @click=${() => (this.focusMode = false)}
        role="button"
        aria-label="Выйти из режима фокуса">
        <div class="focus-orb-wrap">
          <div
            class="orb-halo"
            style="background: radial-gradient(circle, ${palette.glow} 0%, transparent 72%); transform: scale(${scale.toFixed(3)}); opacity: ${(0.35 + s.level * 0.65).toFixed(2)};"></div>
          <svg viewBox="0 0 300 300" style="width:100%;height:100%;transform:rotate(-90deg);">
            <circle cx="150" cy="150" r="${radius}" fill="none" stroke="rgba(255,255,255,0.06)" stroke-width="4" />
            <circle
              cx="150"
              cy="150"
              r="${radius}"
              fill="none"
              stroke="${palette.main}"
              stroke-width="4"
              stroke-linecap="round"
              stroke-dasharray="${circumference}"
              stroke-dashoffset="${dashOffset}" />
          </svg>
          <div class="orb-center">
            <div class="focus-phase">${s.phaseLabel}</div>
            <div class="focus-timer" style="color:${palette.main}">
              ${s.running ? this.formatCountdown(s.phaseRemaining) : this.formatSec(this.config.inhale)}
            </div>
          </div>
        </div>
        <div class="focus-hint">${s.running ? palette.hint : 'Дыхание на паузе'}</div>
        <div class="focus-meta">
          Цикл ${s.cycleCount + 1} · ${this.formatClock(s.sessionSeconds)} · Нажмите в любом месте, чтобы вернуться
        </div>
      </div>
    `;
  }

  private renderRhythmTab(alignedBpm: number, cycleTotal: number) {
    const s = this.snapshot;
    const palette = PHASE_ACCENT[s.phase];
    const scale = 0.62 + s.level * 0.38;
    const radius = 84;
    const circumference = 2 * Math.PI * radius;
    const dashOffset = circumference * (1 - (s.running ? s.phaseProgress : 0));
    const allPresets = [...BUILTIN_BREATH_PRESETS, ...this.customPresets];

    return html`
      <div class="orb-stage">
        <div
          class="orb-wrap"
          @click=${this.emitToggleRun}
          title="${s.running ? 'Нажмите, чтобы остановить' : 'Нажмите, чтобы начать дыхание'}">
          <div
            class="orb-halo"
            style="background: radial-gradient(circle, ${palette.glow} 0%, transparent 72%); transform: scale(${scale.toFixed(3)}); opacity: ${(0.38 + s.level * 0.62).toFixed(2)};"></div>
          <svg class="orb-svg" viewBox="0 0 196 196">
            <circle class="orb-track" cx="98" cy="98" r="${radius}"></circle>
            <circle
              class="orb-progress"
              cx="98"
              cy="98"
              r="${radius}"
              stroke="${palette.main}"
              stroke-dasharray="${circumference}"
              stroke-dashoffset="${dashOffset}"></circle>
          </svg>
          <div class="orb-center">
            <div class="orb-phase">${s.running ? s.phaseLabel : 'Готово'}</div>
            <div class="orb-timer" style="color: ${s.running ? palette.main : '#f1f5f9'}">
              ${s.running ? this.formatCountdown(s.phaseRemaining) : `${this.config.inhale}·${this.config.exhale}`}
            </div>
            <div class="orb-sub">
              ${s.running ? `из ${this.formatSec(s.phaseDuration)}` : 'нажмите для старта'}
            </div>
          </div>
        </div>
        <div class="orb-meta">
          <span>Цикл ${this.formatSec(cycleTotal)}</span>
          <span class="meta-sep" aria-hidden="true">·</span>
          <span>${(60 / cycleTotal).toFixed(1)} вдох/мин</span>
          <span class="meta-sep" aria-hidden="true">·</span>
          <span>Темп ${alignedBpm} BPM</span>
          ${s.running
            ? html`
                <span class="meta-sep" aria-hidden="true">·</span>
                <span>Круг ${s.cycleCount + 1} (${this.formatClock(s.sessionSeconds)})</span>
              `
            : ''}
        </div>
        ${s.running
          ? html`
              <div class="orb-meta" style="font-size:12px;color:#2dd4bf;">
                <span>Громкость: ${s.appliedGainPercent}%</span>
                <span class="meta-sep" aria-hidden="true">·</span>
                <span>Фильтр: ${this.formatFreq(s.appliedFilterHz)}</span>
                <span class="meta-sep" aria-hidden="true">·</span>
                <span>Темп: ${this.currentAppBpm} BPM</span>
              </div>
            `
          : ''}
        ${this.config.rampEnabled && s.running
          ? html`
              <div class="ramp-bar-wrap">
                <div class="ramp-track">
                  <div
                    class="ramp-fill"
                    style="transform: scaleX(${Math.max(0.02, s.rampProgress).toFixed(3)})"></div>
                </div>
                <div class="ramp-caption">
                  ${s.rampProgress >= 1
                    ? `Целевой ритм достигнут (${this.formatPattern(s.effectiveInhale, s.effectiveHoldIn, s.effectiveExhale, s.effectiveHoldOut)} с)`
                    : `Переход ${Math.round(s.rampProgress * 100)}% · сейчас ${this.formatPattern(s.effectiveInhale, s.effectiveHoldIn, s.effectiveExhale, s.effectiveHoldOut)} → ${this.formatPattern(this.config.rampTargetInhale, this.config.rampTargetHoldIn, this.config.rampTargetExhale, this.config.rampTargetHoldOut)} с`}
                </div>
              </div>
            `
          : ''}
      </div>

      <div class="section">
        <div class="section-head">
          <h4 class="section-title">Готовые ритмы</h4>
          <button
            class="icon-action-btn"
            style="min-height:32px;padding:0 10px;font-size:12px;"
            @click=${() => (this.showSaveRow = !this.showSaveRow)}>
            ${this.showSaveRow ? 'Скрыть' : '+ Сохранить свой'}
          </button>
        </div>

        ${this.showSaveRow
          ? html`
              <div class="save-row">
                <input
                  class="text-input"
                  type="text"
                  maxlength="28"
                  placeholder="Название (например, Вечернее)"
                  .value=${this.newPresetName}
                  @input=${(e: Event) => (this.newPresetName = (e.target as HTMLInputElement).value)}
                  @keydown=${(e: KeyboardEvent) => {
                    if (e.key === 'Enter') this.handleSaveCustomPreset();
                  }} />
                <button class="secondary-btn accent" @click=${this.handleSaveCustomPreset}>
                  Сохранить
                </button>
              </div>
            `
          : ''}

        <div class="presets-grid">
          ${allPresets.map(
            (p) => html`
              <div class="preset-item">
                <button
                  class="preset-btn ${this.isPresetActive(p) ? 'active' : ''}"
                  @click=${() => this.applyPreset(p)}>
                  <span class="preset-pattern">${p.name}</span>
                  <span class="preset-label">${p.subtitle}</span>
                </button>
                ${p.custom
                  ? html`
                      <button
                        class="preset-del"
                        title="Удалить пресет"
                        @click=${(e: Event) => this.handleDeletePreset(p.id, e)}>
                        ×
                      </button>
                    `
                  : ''}
              </div>
            `,
          )}
        </div>
      </div>

      <div class="section">
        <div class="section-head">
          <h4 class="section-title">${this.config.rampEnabled ? 'Начальный ритм (секунды)' : 'Настройка фаз (секунды)'}</h4>
          <span class="section-note">Шаг 0.5–1 с</span>
        </div>
        <div class="phase-list">
          ${this.renderPhaseRow('inhale', 'Вдох', 1, 60, '#2dd4bf', '')}
          ${this.renderPhaseRow('holdIn', 'Задержка после вдоха', 0, 30, '#f59e0b', 'hold-range')}
          ${this.renderPhaseRow('exhale', 'Выдох', 1, 60, '#818cf8', 'exhale-range')}
          ${this.renderPhaseRow('holdOut', 'Пауза после выдоха', 0, 30, '#94a3b8', 'hold-range')}
        </div>
      </div>

      <div class="section-divider"></div>

      <div class="section">
        <label class="toggle-row" style="border-bottom:none;padding:4px 0;">
          <span class="toggle-copy">
            <span class="toggle-label">Плавное замедление ритма</span>
            <span class="toggle-desc">
              Постепенный переход от ${this.formatPattern(this.config.inhale, this.config.holdIn, this.config.exhale, this.config.holdOut)} к ${this.formatPattern(this.config.rampTargetInhale, this.config.rampTargetHoldIn, this.config.rampTargetExhale, this.config.rampTargetHoldOut)} за ${this.config.rampDurationMin} мин
            </span>
          </span>
          <span class="switch">
            <input
              type="checkbox"
              .checked=${this.config.rampEnabled}
              @change=${(e: Event) =>
                this.emitConfig({ rampEnabled: (e.target as HTMLInputElement).checked })} />
            <span class="switch-track"></span>
          </span>
        </label>

        ${this.config.rampEnabled
          ? html`
              <div class="phase-row" style="border-bottom:none;padding-top:4px;">
                <div class="phase-top">
                  <span class="phase-name">Время перехода</span>
                  <span class="phase-value" style="color:#2dd4bf">${this.config.rampDurationMin} мин</span>
                </div>
                <div class="phase-controls">
                  <button
                    class="step-btn"
                    @click=${() =>
                      this.emitConfig({
                        rampDurationMin: Math.max(1, this.config.rampDurationMin - 1),
                      })}>
                    −
                  </button>
                  <input
                    type="range"
                    min="1"
                    max="60"
                    step="1"
                    .value=${String(this.config.rampDurationMin)}
                    @input=${(e: Event) =>
                      this.emitConfig({
                        rampDurationMin: Number((e.target as HTMLInputElement).value),
                      })} />
                  <button
                    class="step-btn"
                    @click=${() =>
                      this.emitConfig({
                        rampDurationMin: Math.min(60, this.config.rampDurationMin + 1),
                      })}>
                    +
                  </button>
                </div>
              </div>

              <div class="section-head">
                <span class="section-note">Целевой ритм (в конце перехода)</span>
              </div>
              <div class="quick-row">
                ${(
                  [
                    { label: '→ 7·22', i: 7, hi: 0, e: 22, ho: 0 },
                    { label: '→ 4·7·8', i: 4, hi: 7, e: 8, ho: 0 },
                    { label: '→ 6·2·8·2', i: 6, hi: 2, e: 8, ho: 2 },
                    { label: '→ 8·16', i: 8, hi: 0, e: 16, ho: 0 },
                    { label: '→ 10·10', i: 10, hi: 0, e: 10, ho: 0 },
                  ]
                ).map((t) => {
                  const isAct =
                    this.config.rampTargetInhale === t.i &&
                    this.config.rampTargetHoldIn === t.hi &&
                    this.config.rampTargetExhale === t.e &&
                    this.config.rampTargetHoldOut === t.ho;
                  return html`
                    <button
                      class="quick-btn ${isAct ? 'active' : ''}"
                      @click=${() =>
                        this.emitConfig({
                          rampTargetInhale: t.i,
                          rampTargetHoldIn: t.hi,
                          rampTargetExhale: t.e,
                          rampTargetHoldOut: t.ho,
                        })}>
                      ${t.label}
                    </button>
                  `;
                })}
              </div>

              <div class="target-grid">
                ${this.renderRampTargetCell('rampTargetInhale', 'Вдох', 1, 60, '#2dd4bf')}
                ${this.renderRampTargetCell('rampTargetHoldIn', 'Задержка', 0, 30, '#f59e0b')}
                ${this.renderRampTargetCell('rampTargetExhale', 'Выдох', 1, 60, '#818cf8')}
                ${this.renderRampTargetCell('rampTargetHoldOut', 'Пауза', 0, 30, '#94a3b8')}
              </div>
            `
          : ''}
      </div>
    `;
  }

  private renderRampTargetCell(
    key: 'rampTargetInhale' | 'rampTargetHoldIn' | 'rampTargetExhale' | 'rampTargetHoldOut',
    label: string,
    min: number,
    max: number,
    color: string,
  ) {
    const val = this.config[key];
    return html`
      <div class="target-cell">
        <div class="target-cell-head">
          <span>${label}</span>
          <span class="target-cell-val" style="color:${val === 0 ? '#64748b' : color}">
            ${val === 0 ? 'Выкл' : this.formatSec(val)}
          </span>
        </div>
        <div class="target-stepper">
          <button class="step-btn" @click=${() => this.stepRampTarget(key, -1)}>−</button>
          <input
            type="number"
            class="num-input"
            min="${min}"
            max="${max}"
            step="0.5"
            .value=${String(val)}
            @change=${(e: Event) => this.handleRampNumberInput(key, e)} />
          <button class="step-btn" @click=${() => this.stepRampTarget(key, 1)}>+</button>
        </div>
      </div>
    `;
  }

  private renderPhaseRow(
    key: 'inhale' | 'holdIn' | 'exhale' | 'holdOut',
    label: string,
    min: number,
    max: number,
    color: string,
    rangeClass: string,
  ) {
    const val = this.config[key];
    return html`
      <div class="phase-row">
        <div class="phase-top">
          <span class="phase-name">${label}</span>
          <span class="phase-value" style="color:${val === 0 ? '#64748b' : color}">
            ${val === 0 ? 'Выкл' : this.formatSec(val)}
          </span>
        </div>
        <div class="phase-controls">
          <button
            class="step-btn"
            aria-label="Уменьшить ${label}"
            @click=${() => this.stepPhase(key, -1)}>
            −
          </button>
          <input
            type="range"
            class="${rangeClass}"
            min="${min}"
            max="${max}"
            step="0.5"
            .value=${String(val)}
            @input=${(e: Event) => this.handlePhaseNumberInput(key, e)} />
          <input
            type="number"
            class="num-input"
            min="${min}"
            max="${max}"
            step="0.5"
            aria-label="${label} в секундах"
            .value=${String(val)}
            @change=${(e: Event) => this.handlePhaseNumberInput(key, e)} />
          <button
            class="step-btn"
            aria-label="Увеличить ${label}"
            @click=${() => this.stepPhase(key, 1)}>
            +
          </button>
        </div>
      </div>
    `;
  }

  private renderAudioTab() {
    const ag = this.audioGuide;
    const analysis = ag.analysis;
    const effectiveBpm =
      analysis?.detectedBpm !== null && analysis?.detectedBpm !== undefined
        ? Math.max(60, Math.min(200, Math.round(analysis.detectedBpm * ag.playbackRate)))
        : null;
    const effectiveInhale =
      analysis?.detectedInhaleSec !== null && analysis?.detectedInhaleSec !== undefined
        ? Math.max(1, Math.round((analysis.detectedInhaleSec / ag.playbackRate) * 2) / 2)
        : null;
    const effectiveExhale =
      analysis?.detectedExhaleSec !== null && analysis?.detectedExhaleSec !== undefined
        ? Math.max(1, Math.round((analysis.detectedExhaleSec / ag.playbackRate) * 2) / 2)
        : null;

    return html`
      <input
        id="audio-file-input"
        class="hidden-input"
        type="file"
        accept="audio/*,.mp3,.wav,.m4a,.ogg,.aac,.webm,.flac,.opus"
        @change=${this.handleFileSelected} />

      ${ag.error ? html`<div class="error-banner">${ag.error}</div>` : ''}

      ${ag.isRecording
        ? html`
            <div class="record-panel">
              <div class="drop-title">Идёт запись с диктофона</div>
              <div class="record-timer">${this.formatClock(ag.recordingSeconds)}</div>
              <div class="record-meter-track" aria-label="Уровень микрофона">
                <div
                  class="record-meter-fill"
                  style="transform: scaleX(${Math.max(0.03, Math.min(1, ag.recordingLevel)).toFixed(3)})"></div>
              </div>
              <div class="drop-sub">
                Надиктуйте ритм («вдох… выдох…»), запишите дыхание или отстучите темп. После остановки ритм определится автоматически.
              </div>
              <div class="audio-transport" style="width:100%;">
                <button
                  class="primary-btn flex-1"
                  @click=${() =>
                    this.dispatchEvent(
                      new CustomEvent('audio-guide-record-stop', { bubbles: true, composed: true }),
                    )}>
                  Остановить и загрузить
                </button>
                <button
                  class="secondary-btn danger"
                  @click=${() =>
                    this.dispatchEvent(
                      new CustomEvent('audio-guide-record-cancel', { bubbles: true, composed: true }),
                    )}>
                  Отмена
                </button>
              </div>
            </div>
          `
        : ''}

      ${!ag.fileName && !ag.isDecoding && !ag.isRecording
        ? html`
            <div
              class="drop-zone ${this.isDragOver ? 'dragover' : ''}"
              @dragover=${this.handleDragOver}
              @dragleave=${this.handleDragLeave}
              @drop=${this.handleDrop}>
              <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#2dd4bf" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
                <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                <line x1="12" y1="19" x2="12" y2="23" />
                <line x1="8" y1="23" x2="16" y2="23" />
              </svg>
              <div class="drop-title">Запишите диктофоном или загрузите аудио</div>
              <div class="drop-sub">
                MP3, WAV, M4A, OGG, AAC, WebM, FLAC. Всё обрабатывается локально в браузере: приложение определит темп и волну дыхания и подстроит музыку.
              </div>
              <div class="drop-actions">
                <button
                  type="button"
                  class="primary-btn"
                  style="min-height:44px;padding:10px 18px;font-size:14px;"
                  @click=${() =>
                    this.dispatchEvent(
                      new CustomEvent('audio-guide-record-start', { bubbles: true, composed: true }),
                    )}>
                  Записать с микрофона
                </button>
                <button
                  type="button"
                  class="secondary-btn accent"
                  @click=${this.triggerFilePicker}>
                  Выбрать файл
                </button>
              </div>
            </div>
          `
        : ''}

      ${ag.isDecoding && !ag.isRecording
        ? html`
            <div class="drop-zone" style="cursor:default;">
              <div class="drop-title">Анализируем аудиофайл…</div>
              <div class="drop-sub">Декодируем звук, строим волну и определяем ритм (BPM и циклы дыхания).</div>
            </div>
          `
        : ''}

      ${ag.fileName && !ag.isDecoding && !ag.isRecording
        ? html`
            <div class="section">
              <div class="file-header" style="flex-wrap:wrap;">
                <div style="min-width:0;flex:1;">
                  <div class="file-name" title="${ag.fileName}">${ag.fileName}</div>
                  <div class="file-meta">
                    ${this.formatClock(ag.duration)}
                    ${analysis ? ` · ${analysis.channels === 1 ? 'Моно' : 'Стерео'}` : ''}
                    ${effectiveBpm ? ` · ~${effectiveBpm} BPM` : ''}
                  </div>
                </div>
                <div style="display:flex;gap:6px;flex-wrap:wrap;flex-shrink:0;">
                  <button
                    class="secondary-btn accent"
                    style="min-height:38px;padding:0 11px;"
                    @click=${() =>
                      this.dispatchEvent(
                        new CustomEvent('audio-guide-record-start', { bubbles: true, composed: true }),
                      )}>
                    Диктофон
                  </button>
                  <button
                    class="secondary-btn"
                    style="min-height:38px;padding:0 11px;"
                    @click=${this.triggerFilePicker}>
                    Файл
                  </button>
                  ${ag.canDownloadRecording
                    ? html`
                        <button
                          class="secondary-btn"
                          style="min-height:38px;padding:0 11px;"
                          title="Скачать записанный файл"
                          @click=${() =>
                            this.dispatchEvent(
                              new CustomEvent('audio-guide-record-download', { bubbles: true, composed: true }),
                            )}>
                          Скачать
                        </button>
                      `
                    : ''}
                  <button
                    class="secondary-btn danger"
                    style="min-height:38px;padding:0 11px;"
                    @click=${() =>
                      this.dispatchEvent(
                        new CustomEvent('audio-guide-remove', { bubbles: true, composed: true }),
                      )}>
                    Удалить
                  </button>
                </div>
              </div>

              <div>
                <div
                  class="waveform-box"
                  @pointerdown=${this.handleWaveformPointerDown}
                  @pointermove=${this.handleWaveformPointerMove}
                  @pointerup=${this.handleWaveformPointerUp}
                  @pointercancel=${this.handleWaveformPointerUp}
                  title="Нажмите или потяните для перемотки">
                  <canvas id="waveform-canvas" class="waveform-canvas"></canvas>
                </div>
                <div class="waveform-time">
                  <span>${this.formatClock(ag.currentTime)}</span>
                  <span>Фиолетовая линия — огибающая громкости</span>
                  <span>${this.formatClock(ag.duration)}</span>
                </div>
              </div>

              <div class="audio-transport">
                <button
                  class="primary-btn flex-1 ${ag.isPlaying ? 'stop' : ''}"
                  @click=${() =>
                    this.dispatchEvent(
                      new CustomEvent('audio-guide-toggle', { bubbles: true, composed: true }),
                    )}>
                  ${ag.isPlaying ? 'Пауза записи' : 'Воспроизвести запись'}
                </button>
                <button
                  class="secondary-btn"
                  @click=${() =>
                    this.dispatchEvent(
                      new CustomEvent('audio-guide-seek', {
                        detail: { time: 0 },
                        bubbles: true,
                        composed: true,
                      }),
                    )}>
                  Сначала
                </button>
              </div>
            </div>

            ${analysis
              ? html`
                  <div class="analysis-row">
                    <div class="analysis-stats">
                      <div class="analysis-main">
                        ${effectiveBpm ? `Определён темп: ${effectiveBpm} BPM` : 'Темп не выражен'}
                      </div>
                      <div class="analysis-hint">
                        ${effectiveInhale && effectiveExhale
                          ? `Найден цикл: ~${this.formatSec(effectiveInhale)} вдох · ~${this.formatSec(effectiveExhale)} выдох`
                          : 'Плавный цикл дыхания не выделен — можно задать вручную или включить следование по огибающей'}
                      </div>
                    </div>
                    <div class="analysis-actions">
                      ${effectiveBpm
                        ? html`
                            <button
                              class="secondary-btn accent"
                              @click=${() => this.emitSyncBpm(effectiveBpm)}>
                              BPM в музыку
                            </button>
                          `
                        : ''}
                      ${effectiveInhale && effectiveExhale
                        ? html`
                            <button
                              class="secondary-btn"
                              @click=${() => {
                                this.emitConfig({
                                  inhale: effectiveInhale,
                                  holdIn: 0,
                                  exhale: effectiveExhale,
                                  holdOut: 0,
                                });
                                this.activeTab = 'rhythm';
                              }}>
                              В таймер дыхания
                            </button>
                          `
                        : ''}
                    </div>
                  </div>
                `
              : ''}

            <div class="section">
              <div class="section-head">
                <h4 class="section-title">Влияние записи на музыку</h4>
              </div>
              <div class="segmented">
                ${(
                  [
                    { id: 'off', label: 'Только фон' },
                    { id: 'wave', label: 'Волна по записи' },
                    { id: 'duck', label: 'Под голос' },
                  ] as Array<{ id: AudioGuideFollowMode; label: string }>
                ).map(
                  (m) => html`
                    <button
                      class="seg-btn ${ag.followMode === m.id ? 'active' : ''}"
                      @click=${() => this.emitAudioSetting({ followMode: m.id })}>
                      ${m.label}
                    </button>
                  `,
                )}
              </div>
              <div class="toggle-desc">
                ${ag.followMode === 'wave'
                  ? 'Громкость и фильтр музыки плавно следуют за волной громкости вашей записи.'
                  : ag.followMode === 'duck'
                    ? 'Музыка мягко приглушается в моменты речи на диктофоне, чтобы голос оставался разборчивым.'
                    : 'Запись играет поверх музыки без автоматического изменения её громкости.'}
              </div>
            </div>

            <div class="phase-list">
              <div class="phase-row">
                <div class="phase-top">
                  <span class="phase-name">Громкость записи</span>
                  <span class="phase-value">${Math.round(ag.volume * 100)}%</span>
                </div>
                <div class="phase-controls">
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.01"
                    .value=${String(ag.volume)}
                    @input=${(e: Event) =>
                      this.emitAudioSetting({
                        volume: Number((e.target as HTMLInputElement).value),
                      })} />
                </div>
              </div>

              <div class="phase-row">
                <div class="phase-top">
                  <span class="phase-name">Скорость записи</span>
                  <span class="phase-value">${ag.playbackRate.toFixed(2)}×</span>
                </div>
                <div class="phase-controls">
                  <input
                    type="range"
                    min="0.5"
                    max="2"
                    step="0.05"
                    .value=${String(ag.playbackRate)}
                    @input=${(e: Event) =>
                      this.emitAudioSetting({
                        playbackRate: Number((e.target as HTMLInputElement).value),
                      })} />
                  <button
                    class="secondary-btn"
                    style="min-height:36px;padding:0 10px;"
                    @click=${() => this.emitAudioSetting({ playbackRate: 1 })}>
                    1.0×
                  </button>
                </div>
              </div>
            </div>

            <div>
              <label class="toggle-row">
                <span class="toggle-copy">
                  <span class="toggle-label">Зациклить запись</span>
                  <span class="toggle-desc">Бесшовно повторять короткий ритм или отрывок диктофона</span>
                </span>
                <span class="switch">
                  <input
                    type="checkbox"
                    .checked=${ag.loop}
                    @change=${(e: Event) =>
                      this.emitAudioSetting({ loop: (e.target as HTMLInputElement).checked })} />
                  <span class="switch-track"></span>
                </span>
              </label>

              <label class="toggle-row">
                <span class="toggle-copy">
                  <span class="toggle-label">Запускать вместе с музыкой</span>
                  <span class="toggle-desc">Старт и пауза записи синхронизируются с главной кнопкой Play</span>
                </span>
                <span class="switch">
                  <input
                    type="checkbox"
                    .checked=${ag.syncWithMusic}
                    @change=${(e: Event) =>
                      this.emitAudioSetting({
                        syncWithMusic: (e.target as HTMLInputElement).checked,
                      })} />
                  <span class="switch-track"></span>
                </span>
              </label>
            </div>
          `
        : ''}
    `;
  }

  private renderSoundTab(alignedBpm: number) {
    const c = this.config;
    const s = this.snapshot;
    const isModActive =
      s.running ||
      (this.micBreath.active && this.micBreath.mode === 'live') ||
      (this.audioGuide.isPlaying && this.audioGuide.followMode !== 'off');
    const minVolPct = Math.round(Math.max(0.12, 1 - c.volumeDepth * 1.12) * 100);
    const minFilterHz =
      c.filterDepth <= 0.01
        ? 20000
        : Math.round(16000 * Math.pow(0.016, Math.pow(c.filterDepth, 0.72)));
    const gainRatio = Math.max(0.05, Math.min(1, s.appliedGainPercent / 100));
    const filterRatio = Math.max(
      0.04,
      Math.min(1, Math.log(Math.max(200, s.appliedFilterHz) / 200) / Math.log(20000 / 200)),
    );

    const cueModes: Array<{ id: BreathCueMode; label: string }> = [
      { id: 'none', label: 'Без звука' },
      { id: 'bowl', label: 'Чаша' },
      { id: 'ocean', label: 'Океан' },
      { id: 'both', label: 'Чаша + океан' },
    ];

    return html`
      <div class="live-params-card">
        <div class="live-params-head">
          <div>
            <h4 class="section-title" style="color:#ccfbf1;">Что меняется в музыке сейчас</h4>
            <div class="toggle-desc">
              ${s.running
                ? 'Активен таймер дыхания — параметры плавно дышат в такт фазам'
                : this.micBreath.active && this.micBreath.mode === 'live'
                  ? 'Активен микрофон Live — звук следует за вашим дыханием'
                  : this.audioGuide.isPlaying && this.audioGuide.followMode !== 'off'
                    ? 'Активен режим слежения за аудио-файлом'
                    : 'Сейчас на паузе — нажмите «Запустить», чтобы услышать волну'}
            </div>
          </div>
          <button
            class="secondary-btn ${s.running ? 'stop' : 'accent'}"
            style="min-height:36px;padding:0 12px;font-size:12.5px;"
            @click=${this.emitToggleRun}>
            ${s.running ? 'Пауза' : 'Проверить волну'}
          </button>
        </div>

        <div class="live-params-grid">
          <div class="live-param-item">
            <div class="live-param-top">
              <span class="live-param-label">Громкость волны</span>
              <span class="live-param-val">${s.appliedGainPercent}%</span>
            </div>
            <div class="live-param-bar">
              <div class="live-param-fill" style="transform: scaleX(${gainRatio.toFixed(3)})"></div>
            </div>
            <span class="live-param-sub">Диапазон: ${minVolPct}% → 100%</span>
          </div>

          <div class="live-param-item">
            <div class="live-param-top">
              <span class="live-param-label">Срез ВЧ (фильтр)</span>
              <span class="live-param-val">${this.formatFreq(s.appliedFilterHz)}</span>
            </div>
            <div class="live-param-bar">
              <div class="live-param-fill" style="transform: scaleX(${filterRatio.toFixed(3)})"></div>
            </div>
            <span class="live-param-sub">
              ${c.filterDepth <= 0.01 ? 'Фильтр отключён' : `Диапазон: ${this.formatFreq(minFilterHz)} → 19.5 кГц`}
            </span>
          </div>
        </div>

        <div class="toggle-desc" style="color:#cbd5e1;">
          ${isModActive ? 'Активно: ' : 'При старте применится: '}
          темп <strong>${c.autoSyncBpm ? `${alignedBpm} BPM` : `${this.currentAppBpm} BPM (ручной)`}</strong>
          · подсказки: <strong>${cueModes.find((m) => m.id === c.cueMode)?.label}</strong>
          ${c.lyriaPhaseModulation ? ' · яркость Lyria' : ''}
          ${c.binauralEnabled ? ` · бинауральный фон (${c.binauralBeatHz.toFixed(1)} Гц)` : ''}
        </div>
      </div>

      <div class="section">
        <div class="section-head">
          <h4 class="section-title">Как музыка «дышит» в ритме</h4>
        </div>

        <div class="phase-list">
          <div class="phase-row">
            <div class="phase-top">
              <span class="phase-name">Волна громкости</span>
              <span class="phase-value">${Math.round(c.volumeDepth * 100)}%</span>
            </div>
            <div class="phase-controls">
              <input
                type="range"
                min="0"
                max="0.75"
                step="0.01"
                .value=${String(c.volumeDepth)}
                @input=${(e: Event) =>
                  this.emitConfig({ volumeDepth: Number((e.target as HTMLInputElement).value) })} />
            </div>
            <span class="toggle-desc">
              Меняет общую громкость музыки от ${minVolPct}% на выдохе до 100% на вдохе.
            </span>
          </div>

          <div class="phase-row">
            <div class="phase-top">
              <span class="phase-name">Раскрытие тембра (фильтр)</span>
              <span class="phase-value">${Math.round(c.filterDepth * 100)}%</span>
            </div>
            <div class="phase-controls">
              <input
                type="range"
                class="exhale-range"
                min="0"
                max="1"
                step="0.01"
                .value=${String(c.filterDepth)}
                @input=${(e: Event) =>
                  this.emitConfig({ filterDepth: Number((e.target as HTMLInputElement).value) })} />
            </div>
            <span class="toggle-desc">
              Плавно сдвигает Low-Pass фильтр от ${this.formatFreq(minFilterHz)} (тёплый выдох) до 19.5 кГц (открытый вдох).
            </span>
          </div>
        </div>

        <div>
          <label class="toggle-row">
            <span class="toggle-copy">
              <span class="toggle-label">Автоподстройка BPM музыки</span>
              <span class="toggle-desc">
                При запуске подбирает кратный темп (сейчас расчётный: ${alignedBpm} BPM, в плеере: ${this.currentAppBpm} BPM)
              </span>
            </span>
            <span class="switch">
              <input
                type="checkbox"
                .checked=${c.autoSyncBpm}
                @change=${(e: Event) =>
                  this.emitConfig({ autoSyncBpm: (e.target as HTMLInputElement).checked })} />
              <span class="switch-track"></span>
            </span>
          </label>

          <label class="toggle-row">
            <span class="toggle-copy">
              <span class="toggle-label">Менять яркость генерации Lyria</span>
              <span class="toggle-desc">
                Для длинных фаз (от 4 с) дополнительно отправляет в модель лёгкий сдвиг яркости и плотности
              </span>
            </span>
            <span class="switch">
              <input
                type="checkbox"
                .checked=${c.lyriaPhaseModulation}
                @change=${(e: Event) =>
                  this.emitConfig({
                    lyriaPhaseModulation: (e.target as HTMLInputElement).checked,
                  })} />
              <span class="switch-track"></span>
            </span>
          </label>
        </div>
      </div>

      <div class="section-divider"></div>

      <div class="section">
        <div class="section-head">
          <h4 class="section-title">Подсказки для закрытых глаз</h4>
        </div>
        <div class="segmented cols-4">
          ${cueModes.map(
            (m) => html`
              <button
                class="seg-btn ${c.cueMode === m.id ? 'active' : ''}"
                @click=${() => this.emitConfig({ cueMode: m.id })}>
                ${m.label}
              </button>
            `,
          )}
        </div>

        <div class="phase-row">
          <div class="phase-top">
            <span class="phase-name">Громкость подсказок</span>
            <span class="phase-value">${Math.round(c.cueVolume * 100)}%</span>
          </div>
          <div class="phase-controls">
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              .value=${String(c.cueVolume)}
              @input=${(e: Event) =>
                this.emitConfig({ cueVolume: Number((e.target as HTMLInputElement).value) })} />
          </div>
        </div>

        <div>
          <label class="toggle-row">
            <span class="toggle-copy">
              <span class="toggle-label">Тихий счёт секунд</span>
              <span class="toggle-desc">Мягкий приглушённый щелчок раз в секунду — помогает держать длинный выдох (например, 22 с)</span>
            </span>
            <span class="switch">
              <input
                type="checkbox"
                .checked=${c.secondTickEnabled}
                @change=${(e: Event) =>
                  this.emitConfig({
                    secondTickEnabled: (e.target as HTMLInputElement).checked,
                  })} />
              <span class="switch-track"></span>
            </span>
          </label>

          <label class="toggle-row">
            <span class="toggle-copy">
              <span class="toggle-label">Вибрация при смене фазы</span>
              <span class="toggle-desc">Короткий тактильный сигнал на смартфоне (если поддерживается браузером)</span>
            </span>
            <span class="switch">
              <input
                type="checkbox"
                .checked=${c.hapticEnabled}
                @change=${(e: Event) =>
                  this.emitConfig({ hapticEnabled: (e.target as HTMLInputElement).checked })} />
              <span class="switch-track"></span>
            </span>
          </label>
        </div>
      </div>

      <div class="section-divider"></div>

      <div class="section">
        <label class="toggle-row" style="border-bottom:none;padding:4px 0;">
          <span class="toggle-copy">
            <span class="toggle-label">Бинауральный фон</span>
            <span class="toggle-desc">
              Мягкий стерео-тон с разницей частот для левого и правого уха (лучше в наушниках)
            </span>
          </span>
          <span class="switch">
            <input
              type="checkbox"
              .checked=${c.binauralEnabled}
              @change=${(e: Event) =>
                this.emitConfig({ binauralEnabled: (e.target as HTMLInputElement).checked })} />
            <span class="switch-track"></span>
          </span>
        </label>

        ${c.binauralEnabled
          ? html`
              <div class="binaural-grid">
                ${BINAURAL_PRESETS.map(
                  (bp) => html`
                    <button
                      class="preset-btn ${Math.abs(c.binauralBeatHz - bp.hz) < 0.2 ? 'active' : ''}"
                      @click=${() => this.emitConfig({ binauralBeatHz: bp.hz })}>
                      <span class="preset-pattern">${bp.label} · ${bp.hz} Гц</span>
                      <span class="preset-label">${bp.desc}</span>
                    </button>
                  `,
                )}
              </div>

              <div class="phase-list">
                <div class="phase-row">
                  <div class="phase-top">
                    <span class="phase-name">Частота биений (разница)</span>
                    <span class="phase-value" style="color:#2dd4bf">${c.binauralBeatHz.toFixed(1)} Гц</span>
                  </div>
                  <div class="phase-controls">
                    <input
                      type="range"
                      min="1"
                      max="20"
                      step="0.5"
                      .value=${String(c.binauralBeatHz)}
                      @input=${(e: Event) =>
                        this.emitConfig({
                          binauralBeatHz: Number((e.target as HTMLInputElement).value),
                        })} />
                  </div>
                  <span class="toggle-desc">
                    Л ${(c.binauralBaseHz - c.binauralBeatHz / 2).toFixed(1)} Гц · П ${(c.binauralBaseHz + c.binauralBeatHz / 2).toFixed(1)} Гц
                  </span>
                </div>

                <div class="phase-row">
                  <div class="phase-top">
                    <span class="phase-name">Несущий тон (высота)</span>
                    <span class="phase-value">${c.binauralBaseHz} Гц</span>
                  </div>
                  <div class="phase-controls">
                    <input
                      type="range"
                      class="exhale-range"
                      min="100"
                      max="360"
                      step="1"
                      .value=${String(c.binauralBaseHz)}
                      @input=${(e: Event) =>
                        this.emitConfig({
                          binauralBaseHz: Number((e.target as HTMLInputElement).value),
                        })} />
                  </div>
                </div>

                <div class="phase-row">
                  <div class="phase-top">
                    <span class="phase-name">Громкость фона</span>
                    <span class="phase-value">${Math.round((c.binauralVolume / 0.45) * 100)}%</span>
                  </div>
                  <div class="phase-controls">
                    <input
                      type="range"
                      min="0"
                      max="0.45"
                      step="0.005"
                      .value=${String(c.binauralVolume)}
                      @input=${(e: Event) =>
                        this.emitConfig({
                          binauralVolume: Number((e.target as HTMLInputElement).value),
                        })} />
                  </div>
                </div>
              </div>

              <label class="toggle-row" style="border-bottom:none;">
                <span class="toggle-copy">
                  <span class="toggle-label">Играть постоянно</span>
                  <span class="toggle-desc">Оставлять бинауральный фон включённым, даже если таймер дыхания на паузе</span>
                </span>
                <span class="switch">
                  <input
                    type="checkbox"
                    .checked=${c.binauralAlwaysOn}
                    @change=${(e: Event) =>
                      this.emitConfig({
                        binauralAlwaysOn: (e.target as HTMLInputElement).checked,
                      })} />
                  <span class="switch-track"></span>
                </span>
              </label>
            `
          : ''}
      </div>
    `;
  }

  private renderMicTab() {
    const m = this.micBreath;
    const hasMeasured =
      m.measuredInhaleSec !== null && m.measuredExhaleSec !== null;

    return html`
      ${m.error ? html`<div class="error-banner">${m.error}</div>` : ''}

      ${m.active
        ? html`
            <div class="mic-live-card">
              <div class="mic-live-top">
                <div>
                  <div class="mic-phase-title">
                    ${m.phaseLabel}
                  </div>
                  <div class="toggle-desc" style="margin-top:3px;">
                    ${m.mode === 'measure'
                      ? m.calibrating
                        ? `Калибруем тишину (${Math.ceil(m.calibrationRemainingSec)} с)…`
                        : 'Спокойно дышите — измеряем ваш естественный ритм'
                      : m.calibrating
                        ? `Калибруем фон комнаты (${Math.ceil(m.calibrationRemainingSec)} с)…`
                        : 'Музыка подстраивается под ваше дыхание в реальном времени'}
                  </div>
                </div>
                <div class="mic-phase-meta">
                  ${m.mode === 'measure'
                    ? `${Math.ceil(m.measureRemainingSec)} с · циклов: ${m.detectedCycles}`
                    : `циклов: ${m.detectedCycles}`}
                </div>
              </div>

              <div class="meter-pair">
                <div class="meter-label-row">
                  <span>Сигнал дыхания</span>
                  <span>${Math.round(m.signalLevel * 100)}%</span>
                </div>
                <div class="record-meter-track" style="max-width:none;">
                  <div
                    class="record-meter-fill"
                    style="transform: scaleX(${Math.max(0.02, m.signalLevel).toFixed(3)})"></div>
                </div>

                <div class="meter-label-row" style="margin-top:4px;">
                  <span>Волна музыки</span>
                  <span>
                    ${m.mode === 'live'
                      ? `${Math.round(m.breathWaveLevel * 100)}% · ${this.snapshot.appliedGainPercent}% · ${this.formatFreq(this.snapshot.appliedFilterHz)}`
                      : `${Math.round(m.breathWaveLevel * 100)}%`}
                  </span>
                </div>
                <div class="ramp-track" style="height:6px;">
                  <div
                    class="ramp-fill"
                    style="transform: scaleX(${Math.max(0.03, m.breathWaveLevel).toFixed(3)})"></div>
                </div>
              </div>

              ${hasMeasured
                ? html`
                    <div class="toggle-desc" style="color:#cbd5e1;font-variant-numeric:tabular-nums;">
                      Средний ритм: <strong>${this.formatSec(m.measuredInhaleSec!)} вдох</strong> ·
                      <strong>${this.formatSec(m.measuredExhaleSec!)} выдох</strong>
                      ${m.measuredPauseSec && m.measuredPauseSec >= 1.5
                        ? ` · пауза ~${this.formatSec(m.measuredPauseSec)}`
                        : ''}
                    </div>
                  `
                : html`
                    <div class="toggle-desc">
                      Сделайте пару вдохов и выдохов — или нажмите кнопку ниже, чтобы сразу задать фазу.
                    </div>
                  `}

              <div class="audio-transport">
                <button
                  class="secondary-btn accent flex-1"
                  @click=${() =>
                    this.dispatchEvent(
                      new CustomEvent('breath-mic-mark', {
                        detail: { phase: 'inhale' },
                        bubbles: true,
                        composed: true,
                      }),
                    )}>
                  Сейчас вдох
                </button>
                <button
                  class="secondary-btn flex-1"
                  @click=${() =>
                    this.dispatchEvent(
                      new CustomEvent('breath-mic-mark', {
                        detail: { phase: 'exhale' },
                        bubbles: true,
                        composed: true,
                      }),
                    )}>
                  Сейчас выдох
                </button>
                <button
                  class="secondary-btn"
                  title="Заново измерить фоновый шум за 2 секунды"
                  @click=${() =>
                    this.dispatchEvent(
                      new CustomEvent('breath-mic-recalibrate', { bubbles: true, composed: true }),
                    )}>
                  Калибровать шум
                </button>
              </div>

              <div class="audio-transport">
                ${m.mode === 'measure'
                  ? html`
                      <button
                        class="primary-btn flex-1"
                        @click=${() =>
                          this.dispatchEvent(
                            new CustomEvent('breath-mic-finish-measure', {
                              bubbles: true,
                              composed: true,
                            }),
                          )}>
                        Применить ритм и выключить микрофон
                      </button>
                    `
                  : html`
                      <button
                        class="primary-btn stop flex-1"
                        @click=${() =>
                          this.dispatchEvent(
                            new CustomEvent('breath-mic-stop', { bubbles: true, composed: true }),
                          )}>
                        Остановить микрофон
                      </button>
                    `}
              </div>
            </div>
          `
        : html`
            <div class="mode-grid">
              <div class="mode-card">
                <div>
                  <h4 class="mode-title">1. Автозамер (30–60 с)</h4>
                  <p class="mode-desc">
                    Измеряет ваш реальный ритм, переносит его в таймер и <strong>выключает микрофон</strong> — музыка и бинауральный фон остаются в чистом стерео.
                  </p>
                </div>
                <div style="display:flex;flex-direction:column;gap:8px;">
                  <div class="quick-row">
                    ${[30, 45, 60].map(
                      (sec) => html`
                        <button
                          class="quick-btn ${m.measureDurationSec === sec ? 'active' : ''}"
                          @click=${() =>
                            this.dispatchEvent(
                              new CustomEvent('breath-mic-settings', {
                                detail: { measureDurationSec: sec },
                                bubbles: true,
                                composed: true,
                              }),
                            )}>
                          ${sec} с
                        </button>
                      `,
                    )}
                  </div>
                  <button
                    class="primary-btn"
                    @click=${() =>
                      this.dispatchEvent(
                        new CustomEvent('breath-mic-start', {
                          detail: { mode: 'measure' },
                          bubbles: true,
                          composed: true,
                        }),
                      )}>
                    Замерить (${m.measureDurationSec} с)
                  </button>
                </div>
              </div>

              <div class="mode-card">
                <div>
                  <h4 class="mode-title">2. Непрерывный контроль</h4>
                  <p class="mode-desc">
                    Микрофон слушает постоянно: музыка плавно дышит под каждый ваш вдох и выдох в реальном времени. Лучше для проводных наушников и тихой комнаты.
                  </p>
                </div>
                <button
                  class="secondary-btn accent"
                  style="min-height:48px;font-size:14px;"
                  @click=${() =>
                    this.dispatchEvent(
                      new CustomEvent('breath-mic-start', {
                        detail: { mode: 'live' },
                        bubbles: true,
                        composed: true,
                      }),
                    )}>
                  Включить постоянный контроль
                </button>
              </div>
            </div>

            ${hasMeasured
              ? html`
                  <div class="analysis-row">
                    <div class="analysis-stats">
                      <div class="analysis-main">
                        Последний замер: ${this.formatSec(m.measuredInhaleSec!)} вдох · ${this.formatSec(m.measuredExhaleSec!)} выдох
                      </div>
                      <div class="analysis-hint">
                        Обработано циклов: ${m.detectedCycles}
                      </div>
                    </div>
                    <button
                      class="secondary-btn accent"
                      @click=${() => {
                        this.emitConfig({
                          inhale: m.measuredInhaleSec!,
                          holdIn: 0,
                          exhale: m.measuredExhaleSec!,
                          holdOut:
                            m.measuredPauseSec && m.measuredPauseSec >= 1.5
                              ? m.measuredPauseSec
                              : 0,
                        });
                        this.activeTab = 'rhythm';
                      }}>
                      Перенести в таймер
                    </button>
                  </div>
                `
              : ''}
          `}

      <div class="section">
        <div class="section-head">
          <h4 class="section-title">Настройки микрофона</h4>
        </div>

        ${m.devices.length > 0
          ? html`
              <div style="display:flex;flex-direction:column;gap:6px;">
                <label class="toggle-label" for="breath-mic-device">Источник микрофона</label>
                <select
                  id="breath-mic-device"
                  class="select-input"
                  .value=${m.selectedDeviceId}
                  @change=${(e: Event) =>
                    this.dispatchEvent(
                      new CustomEvent('breath-mic-settings', {
                        detail: { selectedDeviceId: (e.target as HTMLSelectElement).value },
                        bubbles: true,
                        composed: true,
                      }),
                    )}>
                  <option value="">По умолчанию</option>
                  ${m.devices.map(
                    (d) => html`
                      <option value="${d.deviceId}" ?selected=${m.selectedDeviceId === d.deviceId}>
                        ${d.label}
                      </option>
                    `,
                  )}
                </select>
                <span class="toggle-desc">
                  Если используете Bluetooth-наушники, выберите встроенный микрофон телефона или ПК, чтобы музыка оставалась в стерео.
                </span>
              </div>
            `
          : ''}

        <div class="phase-list">
          <div class="phase-row" style="border-bottom:none;">
            <div class="phase-top">
              <span class="phase-name">Чувствительность к дыханию</span>
              <span class="phase-value" style="color:#2dd4bf">${m.sensitivity.toFixed(1)}×</span>
            </div>
            <div class="phase-controls">
              <input
                type="range"
                min="0.4"
                max="2.2"
                step="0.1"
                .value=${String(m.sensitivity)}
                @input=${(e: Event) =>
                  this.dispatchEvent(
                    new CustomEvent('breath-mic-settings', {
                      detail: { sensitivity: Number((e.target as HTMLInputElement).value) },
                      bubbles: true,
                      composed: true,
                    }),
                  )} />
            </div>
            <span class="toggle-desc">
              Увеличьте для тихого носового дыхания; уменьшите, если реагирует на фон комнаты.
            </span>
          </div>
        </div>

        <label class="toggle-row" style="border-bottom:none;">
          <span class="toggle-copy">
            <span class="toggle-label">Слушаю через динамики (эхоподавление)</span>
            <span class="toggle-desc">
              Отключайте в наушниках, чтобы браузер не заглушал тихое дыхание; включайте, если музыка играет из динамика
            </span>
          </span>
          <span class="switch">
            <input
              type="checkbox"
              .checked=${m.speakerEchoMode}
              @change=${(e: Event) =>
                this.dispatchEvent(
                  new CustomEvent('breath-mic-settings', {
                    detail: { speakerEchoMode: (e.target as HTMLInputElement).checked },
                    bubbles: true,
                    composed: true,
                  }),
                )} />
            <span class="switch-track"></span>
          </span>
        </label>
      </div>

      <div class="note-box">
        Весь анализ дыхания происходит локально на устройстве — звук с микрофона никуда не отправляется.
      </div>
    `;
  }

  override render() {
    const classes = classMap({ 'modal-overlay': true, active: this.active });
    const activeInhale = this.snapshot.running ? this.snapshot.effectiveInhale : this.config.inhale;
    const activeHoldIn = this.snapshot.running ? this.snapshot.effectiveHoldIn : this.config.holdIn;
    const activeExhale = this.snapshot.running ? this.snapshot.effectiveExhale : this.config.exhale;
    const activeHoldOut = this.snapshot.running ? this.snapshot.effectiveHoldOut : this.config.holdOut;
    const cycleTotal = activeInhale + activeHoldIn + activeExhale + activeHoldOut;
    const alignedBpm = computeAlignedBreathBpm(
      activeInhale,
      activeHoldIn,
      activeExhale,
      activeHoldOut,
    );

    return html`
      <div
        class=${classes}
        @click=${this.handleOverlayClick}
        role="dialog"
        aria-modal="true"
        aria-labelledby="breath-modal-title"
        ?hidden=${!this.active}>
        <div class="modal-shell">
          <div class="modal-header">
            <h3 id="breath-modal-title" class="modal-title">Ритм дыхания и медитация</h3>
            <div class="header-actions">
              <button
                class="icon-action-btn"
                title="Свернуть окно в компактную панель, чтобы управлять музыкой"
                @click=${this.emitMinimize}>
                Свернуть
              </button>
              <button
                class="icon-action-btn"
                title="Тёмный экран фокуса для медитации"
                @click=${() => {
                  if (!this.snapshot.running) this.emitToggleRun();
                  this.focusMode = true;
                }}>
                Фокус
              </button>
              <button class="close-btn" @click=${this.emitClose} aria-label="Закрыть">✕</button>
            </div>
          </div>

          <div class="tabs-bar">
            <div class="segmented top-tabs" role="tablist">
              <button
                role="tab"
                aria-selected=${this.activeTab === 'rhythm'}
                class="seg-btn ${this.activeTab === 'rhythm' ? 'active' : ''}"
                @click=${() => (this.activeTab = 'rhythm')}>
                Ритм
              </button>
              <button
                role="tab"
                aria-selected=${this.activeTab === 'mic'}
                class="seg-btn ${this.activeTab === 'mic' ? 'active' : ''}"
                @click=${() => (this.activeTab = 'mic')}>
                Микрофон
              </button>
              <button
                role="tab"
                aria-selected=${this.activeTab === 'audio'}
                class="seg-btn ${this.activeTab === 'audio' ? 'active' : ''}"
                @click=${() => (this.activeTab = 'audio')}>
                Свой файл
              </button>
              <button
                role="tab"
                aria-selected=${this.activeTab === 'sound'}
                class="seg-btn ${this.activeTab === 'sound' ? 'active' : ''}"
                @click=${() => (this.activeTab = 'sound')}>
                Звук
              </button>
            </div>
          </div>

          <div class="modal-body">
            ${this.activeTab === 'rhythm'
              ? this.renderRhythmTab(alignedBpm, cycleTotal)
              : this.activeTab === 'mic'
                ? this.renderMicTab()
                : this.activeTab === 'audio'
                  ? this.renderAudioTab()
                  : this.renderSoundTab(alignedBpm)}
          </div>

          <div class="modal-footer">
            <button
              class="primary-btn flex-1 ${this.snapshot.running ? 'stop' : ''}"
              @click=${this.emitToggleRun}>
              ${this.snapshot.running ? 'Остановить дыхание' : 'Запустить дыхание'}
            </button>
            <button
              class="secondary-btn"
              title="Установить темп музыки ${alignedBpm} BPM"
              @click=${() => this.emitSyncBpm(alignedBpm)}>
              Темп ${alignedBpm} BPM
            </button>
          </div>
        </div>
      </div>

      ${this.renderFocusOverlay()}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'breath-modal': BreathModal;
  }
}
