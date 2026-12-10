/**
 * @fileoverview Control real time music with text prompts
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {css, CSSResultGroup, html, LitElement} from 'lit';
import {svg} from 'lit-html';
import {customElement, property, query, state} from 'lit/decorators.js';
import {classMap} from 'lit-html/directives/class-map.js';
import {styleMap} from 'lit-html/directives/style-map.js';

import { PROMPT_TEXT_PRESETS, COLORS } from './core/constants';
import {
  AppLiveMusicGenerationConfig,
  Prompt,
  PlaybackState,
  BiquadFilterType,
  Preset,
  Scale,
  EQ_BAND_FREQUENCIES,
  type LiveMusicServerMessage,
  type LiveMusicGenerationConfig,
} from './core/types';
import {
  connectLiveMusicSession,
  type ClientLiveMusicSession,
  type LiveMusicCloseEvent,
  type LiveMusicErrorEvent,
} from './core/live-music-client';
import { throttle, getUnusedRandomColor, checkInternetConnection } from './utils';
import { decode, decodeAudioData, pcmToWav, downloadBlob } from './utils';

// Import components
import './components/weight-slider';
import './components/prompt-controller';
import './components/settings-controller';
import './components/toast-message';
import './components/play-pause-button';
import './components/record-button';
import './components/record-fx-button'; // New for FX recording
import './components/mic-sync-button'; // New for microphone rhythm & pitch sync
import './components/breath-button'; // Breathing meditation rhythm button
import './components/reset-button';
import './components/add-prompt-button';
import './components/add-random-prompt-button'; // New
import './components/info-modal';
import './components/info-button';
import './components/settings-button'; // New
import './components/settings-modal'; // New
import './components/volume-button'; // Uniform volume button
import './components/mic-sync-modal'; // New for microphone sync modal
import './components/breath-modal'; // Breathing meditation rhythm & audio guide modal
import './components/preset-manager-modal'; // New
import './components/confirmation-modal'; // New
import './components/sleep-timer-modal'; // Sleep timer modal
// [DEBUG_LOG_BLOCK_START] Temporary mobile diagnostic logs (safe to remove after debugging)
import './components/debug-log-drawer';
import { installGlobalErrorLogHooks, pushDebugLog } from './core/debug-log';
// [DEBUG_LOG_BLOCK_END]

import {
  BreathEngine,
  loadCustomBreathPresets,
  loadStoredBreathConfig,
  saveCustomBreathPresets,
  saveStoredBreathConfig,
  type BreathConfig,
  type BreathPhase,
  type BreathPreset,
  type BreathStateSnapshot,
} from './core/breath-engine';
import {
  analyzeAudioRhythm,
  computeAlignedBreathBpm,
} from './core/breath-audio-analyzer';
import {
  BreathMicDetector,
  createInitialBreathMicSnapshot,
  type BreathMicSnapshot,
} from './core/breath-mic-detector';
import type { AudioGuideUiState } from './components/breath-modal';

// Component Type Imports for querySelectors and events (adjust paths if they export types differently)
import type { PlayPauseButton } from './components/play-pause-button';
import type { ToastMessage } from './components/toast-message';
import type { SettingsController } from './components/settings-controller';
import type { RecordButton } from './components/record-button';
import type { RecordFxButton } from './components/record-fx-button'; // New
import type { PromptController } from './components/prompt-controller';
import type { PresetManagerModal } from './components/preset-manager-modal'; // New
import type { ConfirmationModal } from './components/confirmation-modal'; // New
import type { SleepTimerModal } from './components/sleep-timer-modal';

const ENABLE_LOGGING = false;

declare global {
  interface Window {
    dataLayer: any[];
    gtag: (...args: any[]) => void;
  }
}

installGlobalErrorLogHooks();

export function djLog(level: 'info' | 'warn' | 'error' | 'success', msg: string, data?: any) {
  // [DEBUG_LOG_BLOCK] Skip repetitive per-chunk logs so network/connection diagnostics stay visible
  if (
    !msg.startsWith('Received audio chunk from Lyria!') &&
    !msg.startsWith('Audio buffer decoded:')
  ) {
    pushDebugLog(level, 'app', msg, data);
  }
  if (!ENABLE_LOGGING && level !== 'error') return;
  const prefix = `[PromptDJ]`;
  if (level === 'error') console.error(prefix, msg, data !== undefined ? data : '');
  else console.log(prefix, msg, data !== undefined ? data : '');
}

const model = 'lyria-realtime-exp';

// GA4 Integration
const GA_MEASUREMENT_ID: string =
  (typeof process !== 'undefined' && process.env?.GA_MEASUREMENT_ID) ||
  (typeof window !== 'undefined' && (window as any).process?.env?.GA_MEASUREMENT_ID) ||
  (import.meta as any).env?.VITE_GA_MEASUREMENT_ID ||
  '';

if (GA_MEASUREMENT_ID) {
  // Initialize dataLayer and gtag function if they don't exist.
  window.dataLayer = window.dataLayer || [];
  window.gtag = window.gtag || function(...args: any[]) { (window.dataLayer as any).push(args); };

  const scriptId = 'ga-gtag-script';
  if (!document.getElementById(scriptId)) {
    const script = document.createElement('script');
    script.id = scriptId;
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}`;
    document.head.appendChild(script);

    script.onload = () => {
      window.gtag('js', new Date()); // Call 'js' after script is loaded
      window.gtag('config', GA_MEASUREMENT_ID); // This sends the initial page_view
      if (ENABLE_LOGGING) console.log('GA4 configured dynamically with ID:', GA_MEASUREMENT_ID);
    };
  }
}


/** Component for the PromptDJ UI. */
@customElement('prompt-dj')
class PromptDj extends LitElement {
  static override styles: CSSResultGroup = css`
    :host {
      height: 100%;
      width: 100%;
      display: flex;
      flex-direction: column;
      justify-content: center;
      align-items: center;
      box-sizing: border-box;
      padding: 2vmin;
      position: relative;
      font-size: 20px;
    }
    #background {
      position: absolute;
      height: 100%;
      width: 100%;
      z-index: -1;
      background: #111;
    }
    .prompts-area-wrapper {
      position: relative;
      display: flex;
      align-items: flex-end;
      justify-content: center;
      flex: 4;
      width: 100%;
      margin-top: 1.5vmin;
      min-height: 0;
    }
    .prompts-nav-btn {
      position: absolute;
      top: 45%;
      transform: translateY(-50%);
      z-index: 30;
      width: clamp(34px, 4.5vmin, 44px);
      height: clamp(34px, 4.5vmin, 44px);
      border-radius: 50%;
      background: #181d2e;
      border: 1px solid rgba(255, 255, 255, 0.2);
      color: #fff;
      font-size: clamp(22px, 3vmin, 28px);
      font-weight: 300;
      line-height: 1;
      display: flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      opacity: 0;
      pointer-events: none;
      transition: opacity 0.2s ease, transform 0.2s ease, background 0.2s ease, border-color 0.2s ease;
      box-shadow: 0 4px 18px rgba(0, 0, 0, 0.6);
      user-select: none;
      will-change: transform, opacity;
    }
    .prompts-nav-btn.visible {
      opacity: 0.95;
      pointer-events: auto;
    }
    .prompts-nav-btn:hover {
      opacity: 1;
      background: rgba(82, 0, 255, 0.85);
      border-color: #2af6de;
      transform: translateY(-50%) scale(1.12);
      box-shadow: 0 0 20px rgba(42, 246, 222, 0.5), 0 6px 20px rgba(0, 0, 0, 0.7);
    }
    .prompts-nav-btn:active {
      transform: translateY(-50%) scale(0.94);
    }
    .prompts-nav-btn.prev {
      left: 1vmin;
    }
    .prompts-nav-btn.next {
      right: calc(clamp(38px, 9.5vmin, 56px) + 3vmin);
    }
    .prompts-edge-shadow-left,
    .prompts-edge-shadow-right {
      position: absolute;
      top: 0;
      bottom: 12px;
      width: 40px;
      pointer-events: none;
      z-index: 15;
      opacity: 0;
      transition: opacity 0.2s ease;
      border-radius: 8px;
      will-change: opacity;
    }
    .prompts-edge-shadow-left {
      left: 0;
      background: linear-gradient(to right, rgba(17, 17, 17, 0.95), transparent);
    }
    .prompts-edge-shadow-right {
      right: calc(clamp(38px, 9.5vmin, 56px) + 2vmin);
      background: linear-gradient(to left, rgba(17, 17, 17, 0.95), transparent);
    }
    .prompts-edge-shadow-left.visible,
    .prompts-edge-shadow-right.visible {
      opacity: 1;
    }
    #prompts-container {
      display: flex;
      flex-direction: row;
      align-items: flex-end;
      justify-content: safe center;
      flex-shrink: 1;
      height: 100%;
      gap: 1.5vmin;
      padding: 0.5vmin 1.5vmin 1vmin 1.5vmin;
      overflow-x: auto;
      overscroll-behavior-x: contain;
      touch-action: pan-x;
      -webkit-overflow-scrolling: touch;
      contain: layout style;
      scrollbar-width: thin;
      scrollbar-color: rgba(82, 0, 255, 0.6) rgba(15, 23, 42, 0.5);
    }
    #prompts-container.is-grabbing {
      cursor: grabbing !important;
      user-select: none;
    }
    #prompts-container::-webkit-scrollbar {
      height: 8px;
    }
    #prompts-container::-webkit-scrollbar-track {
      background: rgba(15, 23, 42, 0.6);
      border-radius: 6px;
      margin: 0 2vmin;
      border: 1px solid rgba(255, 255, 255, 0.06);
    }
    #prompts-container::-webkit-scrollbar-thumb {
      background: linear-gradient(90deg, #5200ff, #2af6de);
      border-radius: 6px;
      box-shadow: 0 0 8px rgba(42, 246, 222, 0.3);
      cursor: pointer;
    }
    #prompts-container::-webkit-scrollbar-thumb:hover {
      background: linear-gradient(90deg, #7028ff, #4effeb);
      box-shadow: 0 0 12px rgba(42, 246, 222, 0.6);
    }
    .add-prompt-button-container {
      display: flex;
      align-items: flex-end; /* Align button to bottom like prompts */
      height: 100%; /* Match prompts-container height */
      flex-shrink: 0; /* Prevent button from shrinking */
      gap: 1.5vmin; /* Gap between add buttons */
    }
    #middle-controls {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      flex: 1;
      margin: 2vmin 0 1vmin 0;
      gap: 1vmin;
      width: 100%;
      max-width: 90vw;
    }
    .playback-container {
      display: flex;
      justify-content: center;
      align-items: center;
      flex-shrink: 0; /* Prevent container from shrinking */
      gap: 0.8vmin; /* Add a small gap between playback buttons */
      flex-wrap: wrap; /* Allow wrapping for more controls */
    }
    play-pause-button,
    add-prompt-button,
    add-random-prompt-button,
    reset-button,
    record-button,
    record-fx-button,
    mic-sync-button,
    breath-button,
    volume-button,
    info-button,
    settings-button, /* New */
    presets-button {
      width: clamp(38px, 9.5vmin, 56px);
      flex-shrink: 0;
    }
    prompt-controller {
      height: 100%;
      max-height: 80vmin; /* Max height for a prompt controller */
      min-width: clamp(86px, 17vmin, 130px);
      max-width: clamp(100px, 21vmin, 160px);
      flex: 1 0 auto;
      contain: content;
      transform: translateZ(0);
    }
    .volume-control-container {
      display: flex;
      align-items: center;
      gap: 1vmin;
      width: 20vmin;
      margin-left: 2vmin;
    }
    .volume-control-container svg {
      width: 3.5vmin;
      height: 3.5vmin;
      fill: #ccc;
      flex-shrink: 0;
    }
    .volume-slider {
      --track-height: 6px;
      --track-bg: #0009;
      --track-border-radius: 3px;
      --thumb-size: 1.8vmin;
      --thumb-bg: #ccc;
      --thumb-border-radius: 50%;
      --thumb-box-shadow: 0 0 3px rgba(0, 0, 0, 0.7);
      /* --value-percent is set via inline style */

      -webkit-appearance: none;
      appearance: none;
      width: 100%;
      height: var(--track-height);
      background: transparent;
      cursor: pointer;
      margin: 0;
      border: none;
      padding: 0;
    }
    .volume-slider::-webkit-slider-runnable-track {
      width: 100%;
      height: var(--track-height);
      cursor: pointer;
      border: none;
      background: linear-gradient(
        to right,
        var(--thumb-bg) var(--value-percent),
        var(--track-bg) var(--value-percent)
      );
      border-radius: var(--track-border-radius);
    }
    .volume-slider::-moz-range-track {
      width: 100%;
      height: var(--track-height);
      cursor: pointer;
      background: var(--track-bg);
      border-radius: var(--track-border-radius);
      border: none;
    }
    .volume-slider::-moz-range-progress {
      background-color: var(--thumb-bg);
      height: var(--track-height);
      border-radius: var(--track-border-radius);
    }
    .volume-slider::-webkit-slider-thumb {
      -webkit-appearance: none;
      appearance: none;
      height: var(--thumb-size);
      width: var(--thumb-size);
      background: var(--thumb-bg);
      border-radius: var(--thumb-border-radius);
      box-shadow: var(--thumb-box-shadow);
      cursor: pointer;
      margin-top: calc((var(--thumb-size) - var(--track-height)) / -2);
      transition: background-color 0.2s;
    }
    .volume-slider::-moz-range-thumb {
      height: var(--thumb-size);
      width: var(--thumb-size);
      background: var(--thumb-bg);
      border-radius: var(--thumb-border-radius);
      box-shadow: var(--thumb-box-shadow);
      cursor: pointer;
      border: none;
      transition: background-color 0.2s;
    }
    .volume-slider:hover::-webkit-slider-thumb {
        background: #fff;
    }
    .volume-slider:hover::-moz-range-thumb {
        background: #fff;
    }

    .bpm-control-container {
      display: flex;
      align-items: center;
      gap: 0.8vmin;
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 20px;
      padding: 0.4vmin 1.2vmin;
      user-select: none;
      box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35);
      backdrop-filter: blur(8px);
    }
    .bpm-label {
      font-size: 13px;
      font-weight: 800;
      color: #aaa;
      letter-spacing: 0.5px;
      margin-right: 2px;
    }
    .bpm-btn {
      width: 26px;
      height: 26px;
      border-radius: 50%;
      border: 1px solid rgba(255, 255, 255, 0.18);
      background: rgba(255, 255, 255, 0.08);
      color: #eee;
      font-size: 16px;
      font-weight: bold;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
      transition: all 0.15s ease;
      padding: 0;
      line-height: 1;
    }
    .bpm-btn:hover {
      background: #5200ff;
      border-color: #2af6de;
      color: #fff;
      transform: scale(1.1);
    }
    .bpm-btn:active {
      transform: scale(0.92);
    }
    .bpm-slider {
      width: clamp(75px, 14vmin, 130px);
      height: 6px;
      accent-color: #2af6de;
      cursor: pointer;
      margin: 0 4px;
    }
    .bpm-display-badge {
      font-family: monospace;
      font-size: 13px;
      font-weight: 800;
      color: #2af6de;
      min-width: 32px;
      text-align: center;
    }
    .bpm-display-badge.auto {
      color: #ffdd28;
    }
    .bpm-auto-toggle {
      background: rgba(255, 255, 255, 0.08);
      border: 1px solid rgba(255, 255, 255, 0.15);
      color: #888;
      border-radius: 12px;
      padding: 2px 8px;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .bpm-auto-toggle:hover {
      color: #fff;
      border-color: #aaa;
    }
    .bpm-auto-toggle.active {
      background: rgba(255, 221, 40, 0.2);
      border-color: rgba(255, 221, 40, 0.5);
      color: #ffdd28;
    }

    .stabilizer-container {
      display: flex;
      align-items: center;
      gap: 1vmin;
      margin-left: 2vmin;
      color: #ccc;
      font-size: 18px;
      user-select: none;
    }
    .switch {
      position: relative;
      display: inline-block;
      width: 4.5vmin;
      height: 2.4vmin;
    }
    .switch input {
      opacity: 0;
      width: 0;
      height: 0;
    }
    .slider {
      position: absolute;
      cursor: pointer;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
      background-color: #555;
      -webkit-transition: .4s;
      transition: .4s;
      border-radius: 2.4vmin;
    }
    .slider:before {
      position: absolute;
      content: "";
      height: 1.8vmin;
      width: 1.8vmin;
      left: 0.3vmin;
      bottom: 0.3vmin;
      background-color: white;
      -webkit-transition: .4s;
      transition: .4s;
      border-radius: 50%;
    }
    input:checked + .slider {
      background-color: #5200ff;
    }
    input:focus + .slider {
      box-shadow: 0 0 1px #5200ff;
    }
    input:checked + .slider:before {
      -webkit-transform: translateX(2.1vmin);
      -ms-transform: translateX(2.1vmin);
      transform: translateX(2.1vmin);
    }
    .stabilizer-container.eco-active label {
      color: #2af6de;
      text-shadow: 0 0 6px rgba(42, 246, 222, 0.4);
      font-weight: 600;
    }
    .stabilizer-container.eco-active input:checked + .slider {
      background-color: #059669;
    }
    .stabilizer-container.screen-active label {
      color: #38bdf8;
      text-shadow: 0 0 6px rgba(56, 189, 248, 0.4);
      font-weight: 600;
    }
    .stabilizer-container.screen-active input:checked + .slider {
      background-color: #0284c7;
    }
    .stabilizer-container.continuous-active label {
      color: #c084fc;
      text-shadow: 0 0 6px rgba(192, 132, 252, 0.4);
      font-weight: 600;
    }
    .stabilizer-container.continuous-active input:checked + .slider {
      background-color: #9333ea;
    }
    .sleep-timer-badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      background: linear-gradient(135deg, rgba(168, 85, 247, 0.25), rgba(56, 189, 248, 0.15));
      border: 1px solid rgba(168, 85, 247, 0.5);
      border-radius: 14px;
      padding: 3px 10px;
      margin-left: 1.5vmin;
      color: #e9d5ff;
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
      user-select: none;
      animation: sleepGlow 2.5s infinite alternate ease-in-out;
      transition: all 0.2s ease;
      font-variant-numeric: tabular-nums;
    }
    .sleep-timer-badge:hover {
      background: linear-gradient(135deg, rgba(168, 85, 247, 0.45), rgba(56, 189, 248, 0.3));
      border-color: #c084fc;
      transform: scale(1.04);
      box-shadow: 0 0 14px rgba(168, 85, 247, 0.5);
    }
    .sleep-timer-badge .sleep-moon {
      font-size: 14px;
    }
    @keyframes sleepGlow {
      0% {
        box-shadow: 0 0 4px rgba(168, 85, 247, 0.2);
        border-color: rgba(168, 85, 247, 0.4);
      }
      100% {
        box-shadow: 0 0 12px rgba(168, 85, 247, 0.6);
        border-color: rgba(192, 132, 252, 0.8);
      }
    }
    .breath-live-btn {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      background: rgba(17, 19, 25, 0.78);
      border: 1px solid rgba(45, 212, 191, 0.45);
      border-radius: 10px;
      padding: 5px 11px;
      color: #ccfbf1;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      user-select: none;
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
      transition: background-color 0.15s ease, border-color 0.15s ease;
    }
    .breath-live-btn:hover {
      background: rgba(45, 212, 191, 0.18);
      border-color: #2dd4bf;
    }
    .breath-live-btn.phase-exhale {
      border-color: rgba(129, 140, 248, 0.55);
      color: #e0e7ff;
    }
    .breath-live-btn.phase-holdIn,
    .breath-live-btn.phase-holdOut {
      border-color: rgba(245, 158, 11, 0.5);
      color: #fef3c7;
    }
    .breath-live-btn.mic-live {
      border-color: rgba(56, 189, 248, 0.55);
      color: #bae6fd;
    }
    .breath-mini-dock {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      width: min(740px, calc(100% - 16px));
      padding: 8px 12px;
      margin: 0.4vmin 0;
      border-radius: 14px;
      background: rgba(17, 19, 25, 0.9);
      border: 1px solid rgba(45, 212, 191, 0.36);
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.48);
      backdrop-filter: blur(10px);
      color: #f1f5f9;
      flex-shrink: 0;
      flex-wrap: wrap;
      z-index: 25;
      font-variant-numeric: tabular-nums;
    }
    .breath-mini-dock.phase-exhale {
      border-color: rgba(129, 140, 248, 0.45);
    }
    .breath-mini-dock.phase-holdIn,
    .breath-mini-dock.phase-holdOut {
      border-color: rgba(245, 158, 11, 0.42);
    }
    .breath-mini-dock.mic-live {
      border-color: rgba(56, 189, 248, 0.48);
    }
    .breath-mini-left {
      display: flex;
      align-items: center;
      gap: 10px;
      min-width: 0;
      flex: 1 1 220px;
    }
    .breath-mini-orb {
      width: 26px;
      height: 26px;
      border-radius: 50%;
      flex-shrink: 0;
      background: radial-gradient(circle, rgba(45, 212, 191, 0.95), rgba(45, 212, 191, 0.25));
      border: 1.5px solid #2dd4bf;
      transition: transform 0.08s linear, background-color 0.2s ease, border-color 0.2s ease;
    }
    .breath-mini-dock.phase-exhale .breath-mini-orb {
      background: radial-gradient(circle, rgba(129, 140, 248, 0.95), rgba(129, 140, 248, 0.25));
      border-color: #818cf8;
    }
    .breath-mini-dock.phase-holdIn .breath-mini-orb,
    .breath-mini-dock.phase-holdOut .breath-mini-orb {
      background: radial-gradient(circle, rgba(245, 158, 11, 0.95), rgba(245, 158, 11, 0.25));
      border-color: #f59e0b;
    }
    .breath-mini-dock.mic-live .breath-mini-orb {
      background: radial-gradient(circle, rgba(56, 189, 248, 0.95), rgba(56, 189, 248, 0.25));
      border-color: #38bdf8;
    }
    .breath-mini-info {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
    }
    .breath-mini-title {
      font-size: 13.5px;
      font-weight: 700;
      color: #f8fafc;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .breath-mini-meta {
      font-size: 11.5px;
      color: #94a3b8;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .breath-mini-actions {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
    }
    .breath-mini-btn {
      min-height: 32px;
      padding: 0 11px;
      border-radius: 8px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.08);
      color: #e2e8f0;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      transition: background-color 0.15s ease, border-color 0.15s ease;
    }
    .breath-mini-btn:hover {
      background: rgba(255, 255, 255, 0.16);
      border-color: rgba(255, 255, 255, 0.28);
    }
    .breath-mini-btn.primary {
      background: rgba(45, 212, 191, 0.2);
      border-color: rgba(45, 212, 191, 0.5);
      color: #ccfbf1;
    }
    .breath-mini-btn.primary.stop {
      background: rgba(248, 113, 113, 0.18);
      border-color: rgba(248, 113, 113, 0.45);
      color: #fecaca;
    }
    .breath-mini-btn.close {
      padding: 0 8px;
      color: #94a3b8;
    }
  `;

  @property({
    type: Object,
    attribute: false,
  })
  private prompts: Map<string, Prompt>;
  private nextPromptId: number; // Monotonically increasing ID for new prompts
  private session: ClientLiveMusicSession | null = null;
  private readonly sampleRate = 48000;
  private audioContext = new (window.AudioContext || (window as any).webkitAudioContext)(
    {sampleRate: this.sampleRate},
  );
  private outputNode: GainNode = this.audioContext.createGain();
  private nextStartTime = 0;

  @state() private ecoMode: boolean = typeof localStorage !== 'undefined' ? localStorage.getItem('lyria_eco_mode') === 'true' : false;
  
  private getBufferTime(): number {
    if (this.ecoMode) {
      return this.stabilizerEnabled ? 6.5 : 4.5;
    }
    return this.stabilizerEnabled ? 5.0 : 2.0;
  }

  public setEcoMode(enabled: boolean, notify = false) {
    this.ecoMode = enabled;
    try {
      localStorage.setItem('lyria_eco_mode', enabled ? 'true' : 'false');
    } catch (_) {}
    document.body.classList.toggle('eco-mode', enabled);
    if (this.currentConfig) {
      this.currentConfig.ecoMode = enabled;
    }
    if (this.settingsController) {
      const cfg = this.settingsController.getAppConfig();
      if (cfg.ecoMode !== enabled) {
        this.settingsController.setAppConfig({ ...cfg, ecoMode: enabled });
      }
    }
    if (this.distortionNode) {
      const distortionEnabled = this.currentConfig?.distortionEnabled ?? false;
      this.distortionNode.oversample = (enabled || !distortionEnabled) ? 'none' : '4x';
    }
    if (notify && this.toastMessage) {
      this.toastMessage.show(
        enabled
          ? '⚡ Облегченный режим включен: увеличен защитный буфер, снижена нагрузка на CPU'
          : '⚡ Облегченный режим выключен: стандартный режим'
      );
    }
    this.requestUpdate();
  }

  @state() private playbackState: PlaybackState = 'stopped';
  @property({type: Object})
  private filteredPrompts = new Set<string>();
  private connectionError = true;

  @state() private isRecording = false;
  private recordedAudioChunks: Uint8Array[] = [];

  @state() private isRecordingFx = false; // New state for FX recording
  private recordedFxAudioChunks: Float32Array[] = []; // New array for FX audio chunks
  private fxRecordProcessorNode?: ScriptProcessorNode; // Node for capturing FX audio
  private fxRecordSilentDestinationNode?: GainNode; // Node to connect processor to, preventing memory leaks


  @state() private isInfoModalOpen = false;
  @state() private isSettingsModalOpen = false; // New
  @state() private isMicSyncModalOpen = false; // New for mic sync modal
  @state() private currentBpm = 120;
  @state() private currentScale: Scale = Scale.C_MAJOR_A_MINOR;
  @state() private isPresetManagerOpen = false; // New state for preset manager modal
  @state() private presets: Map<string, Preset> = new Map(); // New state for presets

  @state() private isConfirmDeleteModalOpen = false; // New state for confirm delete modal
  @state() private presetIdToDelete: string | null = null; // New state for preset ID to delete
  @state() private presetNameToDelete: string | null = null; // New state for preset name to delete


  // Audio Effects Nodes
  private stabilizerFadeNode!: GainNode; // For graceful buffering
  private effectsChainInput!: GainNode;
  private effectsChainOutput!: GainNode;
  private effectsChainBypassGain!: GainNode; // Smart bypass when all effects disabled
  private effectsChainWetGain!: GainNode;    // Routes audio into effects only when active
  @state() private stabilizerEnabled = true;
  private bufferCheckInterval?: number;
  private isStabilizerFadingOut = false;

  // Continuous Playback / Reconnection / Silence Detection
  @state() private continuousPlaybackEnabled = true;
  private reconnectionAttempt = 0;
  private reconnectionTimerId?: number;
  @state() private isReconnecting = false;
  @state() private isCheckingInternet = false; // New state for internet check
  private internetCheckIntervalId?: number; // New timer for internet check
  @state() private autoRestartCountdown: number | null = null;
  private autoRestartTimerId?: number;
  private autoRestartCountdownIntervalId?: number;
  
  // Realtime audio stream spectrum analyser for silence & underrun detection
  private musicAnalyserNode!: AnalyserNode;
  private musicTimeDomainData = new Float32Array(512);
  private musicFrequencyData = new Uint8Array(256);
  private lastAudioChunkReceivedTimestamp = 0;
  private consecutiveSilenceCount = 0;
  @state() private isSeamlessRecovering = false;

  // Sleep Timer (Таймер автоотключения перед сном)
  @state() private isSleepTimerModalOpen = false;
  @state() private sleepTimerRemainingSeconds: number | null = null;
  @state() private sleepTimerInitialMinutes = 30;
  @state() private sleepTimerFadeEnabled = true;
  private sleepTimerIntervalId?: number;
  private sleepTimerOriginalVolume = 1;
  private isSleepTimerFading = false;

  // Breathing Meditation Rhythm & Custom Audio Rhythm Guide
  @state() private isBreathModalOpen = false;
  @state() private isBreathMinimized = false;
  @state() private breathConfig: BreathConfig = loadStoredBreathConfig();
  @state() private customBreathPresets: BreathPreset[] = loadCustomBreathPresets();
  @state() private breathSnapshot: BreathStateSnapshot = {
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
  private breathFilterNode!: BiquadFilterNode;
  private breathGainNode!: GainNode;
  private breathEngine?: BreathEngine;
  private lastBreathUiRenderMs = 0;
  private lastBreathUiPhase: BreathPhase = 'inhale';

  @state() private micBreathState: BreathMicSnapshot = createInitialBreathMicSnapshot();
  private breathMicDetector?: BreathMicDetector;
  private lastMicUiRenderMs = 0;
  private lastMicPhase = '';

  @state() private audioGuideState: AudioGuideUiState = {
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
  private audioGuideBuffer: AudioBuffer | null = null;
  private audioGuideSource: AudioBufferSourceNode | null = null;
  private audioGuideGainNode!: GainNode;
  private audioGuideAnalyser!: AnalyserNode;
  private audioGuideTimeData = new Float32Array(512);
  private audioGuideOffsetSec = 0;
  private audioGuideStartedCtxTime = 0;
  private audioGuideIntervalId?: number;
  private audioGuideSmoothedEnv = 0;

  // In-app dictaphone recorder state
  private dictaphoneStream: MediaStream | null = null;
  private dictaphoneRecorder: MediaRecorder | null = null;
  private dictaphoneChunks: Blob[] = [];
  private dictaphoneMicSource: MediaStreamAudioSourceNode | null = null;
  private dictaphoneAnalyser: AnalyserNode | null = null;
  private dictaphoneMeterData = new Float32Array(256);
  private dictaphoneMeterIntervalId?: number;
  private dictaphoneStartedAtMs = 0;
  private dictaphoneCancelFlag = false;

  // Background Audio Anchor & Screen WakeLock (for lockscreen / screen-off playback)
  private silentAudioElement: HTMLAudioElement | null = null;
  private wakeLockSentinel: any = null;
  @state() private keepScreenOn: boolean = typeof localStorage !== 'undefined' ? localStorage.getItem('promptdj_keep_screen_on') !== 'false' : true;

  // Horizontal Channel Scrolling & Navigation Chevrons
  @state() private canScrollLeft = false;
  @state() private canScrollRight = false;
  private isContainerDragging = false;
  private containerDragStartX = 0;
  private containerDragScrollLeft = 0;

  // Master Volume
  @state() private masterVolume = 1;
  @state() private isMuted = false;
  private previousVolumeBeforeMute = 1;
  private masterVolumeNode!: GainNode;

  // Auto Volume
  @state() private autoVolumeEnabled = false;
  @state() private autoVolumeFrequencyHz = 1 / (8 * 60); // Default to 8 minutes
  @state() private autoVolumeMinLevelPercent = 60;
  private autoVolumeLFO!: OscillatorNode;
  private autoVolumeLFOGain!: GainNode;

  // Vinyl Player
  @state() private silenceFillerEnabled = true;
  @state() private vinylLoopEnabled = false;
  @state() private isVinylPlaying = false; // For manual play button state
  @state() private vinylVolume = 0.25;
  private vinylAudioBuffer: AudioBuffer | null = null;
  private vinylSourceNode: AudioBufferSourceNode | null = null;
  private vinylGainNode!: GainNode;
  private vinylFadeOutTimerId?: number;

  // Distortion
  private distortionNode!: WaveShaperNode;
  private distortionInputGain!: GainNode;
  private distortionOutputGain!: GainNode;

  // Chorus
  private chorusInputGain!: GainNode;
  private chorusDelayNode!: DelayNode;
  private chorusLFO!: OscillatorNode;
  private chorusLFOGain!: GainNode;
  private chorusFeedbackGain!: GainNode;
  private chorusWetGain!: GainNode;
  private chorusDryGain!: GainNode;
  private chorusOutputGain!: GainNode;

  // UI Echo
  private echoUiInputGain!: GainNode;
  private echoUiDelayNode!: DelayNode;
  private echoUiFeedbackGain!: GainNode;
  private echoUiWetGain!: GainNode;
  private echoUiDryGain!: GainNode;
  private echoUiOutputGain!: GainNode;

  // UI Reverb
  private reverbUiInputGain!: GainNode;
  private reverbUiDelayNode!: DelayNode; // Simple delay for "reverb" effect
  private reverbUiFeedbackGain!: GainNode;
  private reverbUiWetGain!: GainNode;
  private reverbUiDryGain!: GainNode;
  private reverbUiOutputGain!: GainNode;

  // Flanger
  private flangerInputGain!: GainNode;
  private flangerDelayNode!: DelayNode;
  private flangerLFO!: OscillatorNode;
  private flangerLFOGain!: GainNode;
  private flangerFeedbackGain!: GainNode;
  private flangerWetGain!: GainNode;
  private flangerDryGain!: GainNode;
  private flangerOutputGain!: GainNode;

  // Wideband Graphic Equalizer (37 bands, 1 Hz - 25 kHz)
  private multiBandEqInputGain!: GainNode;
  private multiBandEqDryGain!: GainNode;
  private multiBandEqWetGain!: GainNode;
  private multiBandEqNodes: BiquadFilterNode[] = [];
  private multiBandEqPreampGain!: GainNode;
  private multiBandEqOutputGain!: GainNode;

  // Single Parametric Filter / EQ
  private eqInputGain!: GainNode;
  private eqDryGain!: GainNode;
  private eqWetGain!: GainNode;
  private eqNode!: BiquadFilterNode;
  private eqOutputGain!: GainNode;

  // Compressor
  private compressorInputGain!: GainNode;
  private compressorDryGain!: GainNode;
  private compressorWetGain!: GainNode;
  private compressorNode!: DynamicsCompressorNode;
  private compressorOutputGain!: GainNode;

  // Phaser
  private phaserInputGain!: GainNode;
  private phaserStagesNodes: BiquadFilterNode[] = [];
  private phaserLFO!: OscillatorNode;
  private phaserLFOGain!: GainNode; // Depth for LFO
  private phaserFeedbackGain!: GainNode;
  private phaserWetGain!: GainNode;
  private phaserDryGain!: GainNode;
  private phaserOutputGain!: GainNode;
  private readonly MAX_PHASER_STAGES = 12;


  // Tremolo
  private tremoloInputGain!: GainNode;
  private tremoloLFO!: OscillatorNode;
  private tremoloDepthGain!: GainNode; // Gain controlled by LFO
  private tremoloSignalGain!: GainNode; // Main signal gain for tremolo effect
  private tremoloOutputGain!: GainNode;

  // Stereo Phase Shift (Right Channel)
  private stereoPhaseShiftInputGain!: GainNode; // Renamed for clarity
  private stereoPhaseSplitterNode!: ChannelSplitterNode;
  private stereoPhaseProcessingGainNode!: GainNode; // Gain node for right channel phase processing
  private stereoPhaseMergerNode!: ChannelMergerNode;
  private stereoPhaseShiftOutputGain!: GainNode; // Renamed for clarity


  private currentConfig: AppLiveMusicGenerationConfig = {};
  // Initialize as empty; will be populated from SettingsController in firstUpdated
  private defaultConfigValues: AppLiveMusicGenerationConfig = {};


  @query('play-pause-button') private playPauseButton!: PlayPauseButton;
  @query('toast-message') private toastMessage!: ToastMessage;
  @query('settings-controller') private settingsController!: SettingsController;
  @query('record-button') private recordButton!: RecordButton;
  @query('record-fx-button') private recordFxButton!: RecordFxButton; // New
  @query('preset-manager-modal') private presetManagerModal!: PresetManagerModal; // New
  @query('confirmation-modal') private confirmationModal!: ConfirmationModal; // New

  // For Telegram Mini App swipe prevention
  private boundTouchStartHandler?: (e: TouchEvent) => void;
  private boundTouchMoveHandler?: (e: TouchEvent) => void;


  constructor(prompts: Map<string, Prompt>, presets: Map<string, Preset>) {
    super();
    this.prompts = prompts;
    this.presets = presets; // Initialize presets
    this.nextPromptId = this.prompts.size > 0 ?
        Math.max(...Array.from(this.prompts.values()).map(p => parseInt(p.promptId.split('-')[1]))) + 1
        : 0;

    for (const prompt of this.prompts.values()) {
        if (prompt.locked === undefined) {
            prompt.locked = false;
        }
    }
    this._setupAudioEffects();
    this._setupFxRecorder(); // New: setup for FX recording
    this._setupBreathEngine();
    this.outputNode.connect(this.audioContext.destination);

    // AudioContext interruption and auto-resume protection for screen-off/lockscreen
    this.audioContext.addEventListener('statechange', () => {
      djLog('info', `AudioContext state changed to: ${this.audioContext.state}`);
      if ((this.audioContext.state === 'suspended' || (this.audioContext.state as any) === 'interrupted') && (this.playbackState === 'playing' || this.playbackState === 'loading')) {
        this.audioContext.resume().catch(e => djLog('warn', 'AudioContext auto-resume failed:', e));
      }
    });
  }

  override connectedCallback() {
    super.connectedCallback();
    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    window.addEventListener('pageshow', this.handlePageShow);
    window.addEventListener('pagehide', this.handlePageHide);

    // Telegram Mini App swipe-to-close prevention
    let touchstartY = 0;

    this.boundTouchStartHandler = (e: TouchEvent) => {
      if (e.touches.length === 1) {
        touchstartY = e.touches[0].clientY;
      }
    };

    this.boundTouchMoveHandler = (e: TouchEvent) => {
      if (e.touches.length !== 1) {
        return;
      }

      const touchY = e.touches[0].clientY;
      const touchDiff = touchY - touchstartY;

      // Only prevent downward swipes that could close the app
      if (touchDiff > 0) {
        const path = e.composedPath();
        let canScrollUp = false;

        // Check the event's path for any element that is scrolled down.
        // If we find one, it means the user is trying to scroll that element up,
        // so we should not interfere.
        for (const element of path) {
          if (element instanceof HTMLElement) {
            // Check if the element is scrollable and is currently scrolled down at all.
            // A `scrollTop > 0` check is the most reliable way to determine this.
            if (element.scrollHeight > element.clientHeight && element.scrollTop > 0) {
              // This element is scrollable and is not at the very top.
              // Let the browser handle the native scroll.
              canScrollUp = true;
              break;
            }
          }
        }

        if (!canScrollUp) {
          // If no element in the hierarchy can be scrolled up by this downward swipe,
          // it means we are at the top of all content.
          // Prevent the default action (which would be closing the Mini App).
          e.preventDefault();
        }
      }
    };

    // Use `passive: true` for touchstart as we are only reading values.
    document.body.addEventListener('touchstart', this.boundTouchStartHandler, { passive: true });
    // `passive: false` is crucial for `preventDefault()` to work in `touchmove`.
    document.body.addEventListener('touchmove', this.boundTouchMoveHandler, { passive: false });
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    window.removeEventListener('pageshow', this.handlePageShow);
    window.removeEventListener('pagehide', this.handlePageHide);
    this.stopReconnectionAttempts(); // Clean up timers on component removal
    this.stopAutoVolumeModulation(false); // Clean up auto-volume timers
    clearTimeout(this.vinylFadeOutTimerId);
    this._cleanupDictaphone();
    this._stopAudioGuidePlayback(true);
    this.breathMicDetector?.destroy();
    this.breathEngine?.destroy();
    this._stopBackgroundAudio();

    // Clean up swipe prevention listeners
    if (this.boundTouchStartHandler) {
      document.body.removeEventListener('touchstart', this.boundTouchStartHandler);
    }
    if (this.boundTouchMoveHandler) {
      document.body.removeEventListener('touchmove', this.boundTouchMoveHandler);
    }
  }

  private handleVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      djLog('info', 'App visible again. Checking audio state...');
      if (this.playbackState === 'playing' || this.playbackState === 'loading') {
        this.requestWakeLock();
        if (this.audioContext.state === 'suspended' || (this.audioContext.state as any) === 'interrupted') {
          djLog('warn', 'Resuming AudioContext on visibility restore...');
          this.audioContext.resume().catch(() => {});
        }
        if (this.silentAudioElement && this.silentAudioElement.paused) {
          this.silentAudioElement.play().catch(() => {});
        }
      }

      // When the app becomes visible again, check if we were in an error state.
      if (this.connectionError && this.continuousPlaybackEnabled && !this.isReconnecting) {
        if (ENABLE_LOGGING) console.log('App is visible again. Attempting to reconnect due to a previous error.');
        this.stopReconnectionAttempts();
        this.startInternetCheckLoop();
      }

      // If we are in the internet checking phase, re-trigger the check immediately
      if (this.isCheckingInternet) {
        if (ENABLE_LOGGING) console.log('App is visible again. Immediately re-running internet check.');
        if (this.internetCheckIntervalId) {
            clearInterval(this.internetCheckIntervalId);
            this.internetCheckIntervalId = undefined;
        }
        this.isCheckingInternet = false;
        this.startInternetCheckLoop();
      }
    } else {
      djLog('info', 'App hidden / screen off. Background audio anchor keeping stream alive.');
      this.wakeLockSentinel = null;
      if (this.playbackState === 'playing' || this.playbackState === 'loading') {
        if (this.audioContext.state === 'suspended' || (this.audioContext.state as any) === 'interrupted') {
          this.audioContext.resume().catch(() => {});
        }
        if (this.silentAudioElement && this.silentAudioElement.paused) {
          this.silentAudioElement.play().catch(() => {});
        }
        this.updateMediaSession();
      }
    }
  };

  private handlePageShow = () => {
    if (this.playbackState === 'playing' || this.playbackState === 'loading') {
      if (this.audioContext.state === 'suspended' || (this.audioContext.state as any) === 'interrupted') {
        this.audioContext.resume().catch(() => {});
      }
      this.requestWakeLock();
      if (this.silentAudioElement && this.silentAudioElement.paused) {
        this.silentAudioElement.play().catch(() => {});
      }
    }
  };

  private handlePageHide = () => {
    djLog('info', 'Pagehide event triggered.');
  };

  private _initSilentAudioAnchor() {
    if (this.silentAudioElement && document.getElementById('promptdj-bg-anchor')) return;
    try {
      let audio = document.getElementById('promptdj-bg-anchor') as HTMLAudioElement | null;
      if (!audio) {
        audio = document.createElement('audio');
        audio.id = 'promptdj-bg-anchor';
        audio.setAttribute('playsinline', '');
        audio.setAttribute('webkit-playsinline', '');
        audio.loop = true;
        audio.preload = 'auto';
        // Valid 0.5-second 8kHz 8-bit mono silent PCM WAV (uncompressed zeroes)
        audio.src = 'data:audio/wav;base64,UklGRsQPAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YaAPAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICA=';
        audio.volume = 0.001;
        audio.style.position = 'fixed';
        audio.style.top = '-9999px';
        audio.style.left = '-9999px';
        audio.style.opacity = '0';
        audio.style.pointerEvents = 'none';
        audio.setAttribute('aria-hidden', 'true');
        document.body.appendChild(audio);
      }
      this.silentAudioElement = audio;
    } catch (err) {
      djLog('warn', 'Failed to initialize silent audio anchor:', err);
    }
  }

  private _startBackgroundAudio() {
    this._initSilentAudioAnchor();
    if (this.silentAudioElement) {
      this.silentAudioElement.play().catch(e => {
        djLog('warn', 'Background audio anchor play failed:', e);
      });
    }
    this.updateMediaSession();
    this.requestWakeLock();
  }

  private _stopBackgroundAudio() {
    if (this.silentAudioElement) {
      try {
        this.silentAudioElement.pause();
      } catch (_) {}
    }
    this.updateMediaSession();
    this.releaseWakeLock();
  }

  private updateMediaSession() {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;

    try {
      const activePrompts = Array.from(this.prompts?.values() || [])
        .filter(p => !this.filteredPrompts.has(p.text) && p.weight > 0)
        .map(p => p.text)
        .slice(0, 3)
        .join(' + ');

      const title = activePrompts ? `DJ: ${activePrompts}` : 'PromptDJ Live Music';
      const isPlaying = this.playbackState === 'playing' || this.playbackState === 'loading';

      navigator.mediaSession.metadata = new MediaMetadata({
        title: title,
        artist: 'PromptDJ • Gemini Lyria AI',
        album: `${this.currentBpm} BPM • Live Stream`,
        artwork: [
          { src: `${(import.meta as any).env?.BASE_URL || '/'}music-cover.svg`, sizes: '512x512', type: 'image/svg+xml' },
        ],
      });

      navigator.mediaSession.playbackState = isPlaying ? 'playing' : (this.playbackState === 'paused' ? 'paused' : 'none');

      navigator.mediaSession.setActionHandler('play', () => {
        if (this.playbackState !== 'playing') {
          this.handlePlayPause();
        }
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        if (this.playbackState === 'playing') {
          this.handlePlayPause();
        }
      });
      navigator.mediaSession.setActionHandler('stop', () => {
        this.pauseAudio();
      });
      try {
        navigator.mediaSession.setActionHandler('nexttrack', () => {
          this.handleAddRandomPrompt();
        });
      } catch (_) {}
      try {
        navigator.mediaSession.setActionHandler('previoustrack', () => {
          this.handleReset();
        });
      } catch (_) {}
    } catch (e) {
      // Ignore unsupported media session actions
    }
  }

  private async requestWakeLock() {
    if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
    if (!this.keepScreenOn || (this.playbackState !== 'playing' && this.playbackState !== 'loading')) return;

    try {
      if (!this.wakeLockSentinel) {
        this.wakeLockSentinel = await (navigator as any).wakeLock.request('screen');
        this.wakeLockSentinel.addEventListener('release', () => {
          this.wakeLockSentinel = null;
        });
        djLog('info', 'Screen WakeLock acquired (screen will stay awake while playing)');
      }
    } catch (err) {
      // Wake lock can fail if battery saver is active or document is hidden
    }
  }

  private releaseWakeLock() {
    if (this.wakeLockSentinel) {
      try {
        this.wakeLockSentinel.release();
      } catch (_) {}
      this.wakeLockSentinel = null;
      djLog('info', 'Screen WakeLock released');
    }
  }

  public toggleKeepScreenOn() {
    this.keepScreenOn = !this.keepScreenOn;
    try {
      localStorage.setItem('promptdj_keep_screen_on', this.keepScreenOn ? 'true' : 'false');
    } catch (_) {}
    if (this.keepScreenOn) {
      if (this.playbackState === 'playing') this.requestWakeLock();
      this.toastMessage?.show('📱 Не гасить экран: ВКЛЮЧЕНО (экран не уснет во время музыки)');
    } else {
      this.releaseWakeLock();
      this.toastMessage?.show('📱 Не гасить экран: ВЫКЛЮЧЕНО (стандартный таймер экрана)');
    }
    this.requestUpdate();
  }

  override async firstUpdated() {
    this._setupVinylPlayer();
    if (this.ecoMode) {
      document.body.classList.add('eco-mode');
    }
    if (this.settingsController) {
       this.currentConfig = this.settingsController.getAppConfig();
       // SettingsController is the source of truth for all defaults (model + UI effects)
       this.defaultConfigValues = this.settingsController.getDefaultConfig();
       this._applyAudioSettings(this.currentConfig);
    }

    const container = this.renderRoot.querySelector('#prompts-container') as HTMLElement | null;
    if (container) {
      this.updateScrollButtonsState();
      try {
        const resizeObserver = new ResizeObserver(() => {
          this.updateScrollButtonsState();
        });
        resizeObserver.observe(container);
      } catch (_) {}
    }
  }

  override updated(changedProperties: Map<string, any>) {
    super.updated(changedProperties);
    if (changedProperties.has('prompts')) {
      setTimeout(() => this.updateScrollButtonsState(), 80);
    }
  }

  private sendGaEvent(eventName: string, eventParams?: Record<string, any>) {
    if (GA_MEASUREMENT_ID && typeof window.gtag === 'function') {
      try {
        window.gtag('event', eventName, eventParams);
        if (ENABLE_LOGGING) console.log(`GA Event sent: ${eventName}`, eventParams || '');
      } catch (e) {
        if (ENABLE_LOGGING) console.error('Error sending GA event:', e);
      }
    }
  }

  private _makeDistortionCurve(amount: number = 0): Float32Array {
    const k = amount * 200; // amount is already ensured to be finite
    const n_samples = 44100;
    const curve = new Float32Array(n_samples);
    const deg = Math.PI / 180;
    if (k === 0) { // Linear response if amount is 0
        for (let i = 0; i < n_samples; ++i) {
            curve[i] = (i * 2) / n_samples - 1; // x
        }
    } else {
        for (let i = 0; i < n_samples; ++i) {
            const x = (i * 2) / n_samples - 1;
            curve[i] = ((3 + k) * x * 20 * deg) / (Math.PI + k * Math.abs(x));
        }
    }
    return curve;
  }

  private async _setupVinylPlayer() {
    try {
        if (!this.vinylGainNode) {
          this.vinylGainNode = this.audioContext.createGain();
          const effectiveVolume = (this.isMuted ? 0 : this.masterVolume) * this.vinylVolume;
          this.vinylGainNode.gain.value = effectiveVolume;
          this.vinylGainNode.connect(this.audioContext.destination);
        }

        const vinylUrl = `${import.meta.env.BASE_URL}vinil.mp3`;
        const response = await fetch(vinylUrl);
        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }
        const arrayBuffer = await response.arrayBuffer();
        this.vinylAudioBuffer = await this.audioContext.decodeAudioData(arrayBuffer);
        djLog('success', 'Vinyl sound loaded and decoded successfully.');
    } catch (error) {
        if (ENABLE_LOGGING) console.error('Failed to load vinyl sound:', error);
        this.toastMessage?.show('Ошибка: Не удалось загрузить vinil.mp3.');
    }
  }

  private _playVinyl(fadeInDuration = 0, asSilenceBridge = false) {
    if (this.vinylSourceNode || !this.vinylAudioBuffer) {
      if (!this.vinylAudioBuffer) {
        this._setupVinylPlayer().then(() => {
          if (this.vinylAudioBuffer && !this.vinylSourceNode) {
            this._playVinyl(fadeInDuration, asSilenceBridge);
          }
        });
      }
      return;
    }

    // Clear any pending fade out, so we can start immediately
    if (this.vinylFadeOutTimerId) {
      clearTimeout(this.vinylFadeOutTimerId);
      this.vinylFadeOutTimerId = undefined;
    }

    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume().catch(() => {});
    }

    this.vinylSourceNode = this.audioContext.createBufferSource();
    this.vinylSourceNode.buffer = this.vinylAudioBuffer;
    // When playing as silence bridge, ALWAYS loop so the atmosphere never abruptly cuts!
    this.vinylSourceNode.loop = asSilenceBridge ? true : this.vinylLoopEnabled;
    this.vinylSourceNode.connect(this.vinylGainNode);

    // Handle fade-in
    const targetVolume = Math.max(0.0001, (this.isMuted ? 0 : this.masterVolume) * this.vinylVolume);
    this.vinylGainNode.gain.cancelScheduledValues(this.audioContext.currentTime);
    if (fadeInDuration > 0) {
        this.vinylGainNode.gain.setValueAtTime(0.0001, this.audioContext.currentTime);
        this.vinylGainNode.gain.linearRampToValueAtTime(targetVolume, this.audioContext.currentTime + fadeInDuration);
    } else {
        this.vinylGainNode.gain.setValueAtTime(targetVolume, this.audioContext.currentTime);
    }

    try {
        this.vinylSourceNode.start(0);
        djLog('info', `Vinyl started: fadeIn=${fadeInDuration}s, loop=${this.vinylSourceNode.loop}, asSilenceBridge=${asSilenceBridge}`);
    } catch (e) {
        if (ENABLE_LOGGING) console.error("Error starting vinyl audio:", e);
        this.toastMessage?.show('Браузер заблокировал звук винила.');
        this.vinylSourceNode = null;
        return;
    }

    this.vinylSourceNode.onended = () => {
        if (this.isVinylPlaying && !this.vinylSourceNode?.loop) {
             this.isVinylPlaying = false;
        }
        this.vinylSourceNode = null;
    };
  }

  private _stopVinyl(fadeOutDuration = 0) {
      if (this.vinylSourceNode) {
        if (this.vinylFadeOutTimerId) {
            clearTimeout(this.vinylFadeOutTimerId);
            this.vinylFadeOutTimerId = undefined;
        }

        this.vinylGainNode.gain.cancelScheduledValues(this.audioContext.currentTime);

        if (fadeOutDuration > 0) {
            const nodeToStop = this.vinylSourceNode;
            this.vinylGainNode.gain.setValueAtTime(this.vinylGainNode.gain.value, this.audioContext.currentTime);
            this.vinylGainNode.gain.linearRampToValueAtTime(0.0001, this.audioContext.currentTime + fadeOutDuration);

            this.vinylFadeOutTimerId = window.setTimeout(() => {
                if (nodeToStop) {
                    try {
                      nodeToStop.onended = null;
                      nodeToStop.stop(0);
                      nodeToStop.disconnect();
                    } catch (e) {}
                }
                if (this.vinylSourceNode === nodeToStop) {
                    this.vinylSourceNode = null;
                }
                this.vinylFadeOutTimerId = undefined;
            }, fadeOutDuration * 1000);
        } else {
            const effectiveVolume = (this.isMuted ? 0 : this.masterVolume) * this.vinylVolume;
            this.vinylGainNode.gain.setValueAtTime(effectiveVolume, this.audioContext.currentTime);
            try {
              this.vinylSourceNode.onended = null;
              this.vinylSourceNode.stop(0);
              this.vinylSourceNode.disconnect();
            } catch (e) {}
            this.vinylSourceNode = null;
        }
      }
  }

  private _setupAudioEffects() {
    this.stabilizerFadeNode = this.audioContext.createGain();
    this.effectsChainInput = this.audioContext.createGain();
    this.effectsChainOutput = this.audioContext.createGain();

    // Connect stabilizer node to the beginning of the effects chain
    this.stabilizerFadeNode.connect(this.effectsChainInput);


    // Master Volume
    this.masterVolumeNode = this.audioContext.createGain();
    this.masterVolumeNode.gain.value = this.masterVolume;

    // Auto Volume LFO setup
    this.autoVolumeLFO = this.audioContext.createOscillator();
    this.autoVolumeLFOGain = this.audioContext.createGain();
    this.autoVolumeLFO.type = 'sine';
    this.autoVolumeLFO.frequency.value = 0; // Will be set on enable
    this.autoVolumeLFOGain.gain.value = 0; // Depth is 0 when disabled
    this.autoVolumeLFO.start();
    this.autoVolumeLFO.connect(this.autoVolumeLFOGain);

    // Distortion
    this.distortionInputGain = this.audioContext.createGain();
    this.distortionNode = this.audioContext.createWaveShaper();
    this.distortionNode.curve = this._makeDistortionCurve(0); // Initial: disabled
    this.distortionNode.oversample = '4x';
    this.distortionOutputGain = this.audioContext.createGain();
    this.distortionInputGain.connect(this.distortionNode);
    this.distortionNode.connect(this.distortionOutputGain);

    // Chorus
    this.chorusInputGain = this.audioContext.createGain();
    this.chorusDelayNode = this.audioContext.createDelay(0.1);
    this.chorusLFO = this.audioContext.createOscillator();
    this.chorusLFOGain = this.audioContext.createGain();
    this.chorusFeedbackGain = this.audioContext.createGain();
    this.chorusWetGain = this.audioContext.createGain();
    this.chorusDryGain = this.audioContext.createGain();
    this.chorusOutputGain = this.audioContext.createGain();
    this.chorusWetGain.gain.value = 0;
    this.chorusDryGain.gain.value = 1;
    this.chorusLFOGain.gain.value = 0; // Disable LFO effect
    this.chorusFeedbackGain.gain.value = 0; // Disable feedback
    this.chorusLFO.type = 'sine';
    this.chorusLFO.frequency.value = this.defaultConfigValues.chorusRate ?? 1.5;
    this.chorusDelayNode.delayTime.value = this.defaultConfigValues.chorusDelay ?? 0.025;
    this.chorusLFO.connect(this.chorusLFOGain);
    this.chorusLFOGain.connect(this.chorusDelayNode.delayTime);
    this.chorusInputGain.connect(this.chorusDelayNode);
    this.chorusDelayNode.connect(this.chorusWetGain);
    this.chorusInputGain.connect(this.chorusDryGain);
    this.chorusDelayNode.connect(this.chorusFeedbackGain);
    this.chorusFeedbackGain.connect(this.chorusDelayNode);
    this.chorusWetGain.connect(this.chorusOutputGain);
    this.chorusDryGain.connect(this.chorusOutputGain);
    this.chorusLFO.start();

    // UI Echo
    this.echoUiInputGain = this.audioContext.createGain();
    this.echoUiDelayNode = this.audioContext.createDelay(1.0);
    this.echoUiFeedbackGain = this.audioContext.createGain();
    this.echoUiWetGain = this.audioContext.createGain();
    this.echoUiDryGain = this.audioContext.createGain();
    this.echoUiOutputGain = this.audioContext.createGain();
    this.echoUiWetGain.gain.value = 0;
    this.echoUiDryGain.gain.value = 1;
    this.echoUiFeedbackGain.gain.value = 0; // Disable feedback
    this.echoUiDelayNode.delayTime.value = this.defaultConfigValues.echoUiDelayTime ?? 0.25;
    this.echoUiInputGain.connect(this.echoUiDelayNode);
    this.echoUiDelayNode.connect(this.echoUiFeedbackGain);
    this.echoUiFeedbackGain.connect(this.echoUiDelayNode);
    this.echoUiDelayNode.connect(this.echoUiWetGain);
    this.echoUiInputGain.connect(this.echoUiDryGain);
    this.echoUiWetGain.connect(this.echoUiOutputGain);
    this.echoUiDryGain.connect(this.echoUiOutputGain);

    // UI Reverb (simple delay-based)
    this.reverbUiInputGain = this.audioContext.createGain();
    this.reverbUiDelayNode = this.audioContext.createDelay(0.5);
    this.reverbUiFeedbackGain = this.audioContext.createGain();
    this.reverbUiWetGain = this.audioContext.createGain();
    this.reverbUiDryGain = this.audioContext.createGain();
    this.reverbUiOutputGain = this.audioContext.createGain();
    this.reverbUiWetGain.gain.value = 0;
    this.reverbUiDryGain.gain.value = 1;
    this.reverbUiFeedbackGain.gain.value = 0; // Disable feedback (decay)
    this.reverbUiDelayNode.delayTime.value = this.defaultConfigValues.reverbUiDelayTime ?? 0.05;
    this.reverbUiInputGain.connect(this.reverbUiDelayNode);
    this.reverbUiDelayNode.connect(this.reverbUiFeedbackGain);
    this.reverbUiFeedbackGain.connect(this.reverbUiDelayNode);
    this.reverbUiDelayNode.connect(this.reverbUiWetGain);
    this.reverbUiInputGain.connect(this.reverbUiDryGain);
    this.reverbUiWetGain.connect(this.reverbUiOutputGain);
    this.reverbUiDryGain.connect(this.reverbUiOutputGain);

    // Flanger
    this.flangerInputGain = this.audioContext.createGain();
    this.flangerDelayNode = this.audioContext.createDelay(0.02);
    this.flangerLFO = this.audioContext.createOscillator();
    this.flangerLFOGain = this.audioContext.createGain();
    this.flangerFeedbackGain = this.audioContext.createGain();
    this.flangerWetGain = this.audioContext.createGain();
    this.flangerDryGain = this.audioContext.createGain();
    this.flangerOutputGain = this.audioContext.createGain();
    this.flangerWetGain.gain.value = 0;
    this.flangerDryGain.gain.value = 1;
    this.flangerLFOGain.gain.value = 0; // Disable LFO effect
    this.flangerFeedbackGain.gain.value = 0; // Disable feedback
    this.flangerLFO.type = 'sine';
    this.flangerLFO.frequency.value = this.defaultConfigValues.flangerRate ?? 0.2;
    this.flangerDelayNode.delayTime.value = this.defaultConfigValues.flangerDelay ?? 0.005;
    this.flangerLFO.connect(this.flangerLFOGain);
    this.flangerLFOGain.connect(this.flangerDelayNode.delayTime);
    this.flangerInputGain.connect(this.flangerDelayNode);
    this.flangerDelayNode.connect(this.flangerFeedbackGain);
    this.flangerFeedbackGain.connect(this.flangerDelayNode);
    this.flangerDelayNode.connect(this.flangerWetGain);
    this.flangerInputGain.connect(this.flangerDryGain);
    this.flangerWetGain.connect(this.flangerOutputGain);
    this.flangerDryGain.connect(this.flangerOutputGain);
    this.flangerLFO.start();

    // Wideband Graphic Equalizer (37 bands from 1 Hz to 25 kHz)
    this.multiBandEqInputGain = this.audioContext.createGain();
    this.multiBandEqDryGain = this.audioContext.createGain();
    this.multiBandEqWetGain = this.audioContext.createGain();
    this.multiBandEqPreampGain = this.audioContext.createGain();
    this.multiBandEqOutputGain = this.audioContext.createGain();

    this.multiBandEqWetGain.gain.value = 0;
    this.multiBandEqDryGain.gain.value = 1;
    this.multiBandEqPreampGain.gain.value = 1;

    this.multiBandEqInputGain.connect(this.multiBandEqDryGain);
    this.multiBandEqDryGain.connect(this.multiBandEqOutputGain);
    this.multiBandEqInputGain.connect(this.multiBandEqWetGain);

    const maxSampleFreq = Math.floor((this.audioContext.sampleRate / 2) - 1);
    this.multiBandEqNodes = [];
    let lastEqStage: AudioNode = this.multiBandEqWetGain;

    for (let i = 0; i < EQ_BAND_FREQUENCIES.length; i++) {
        const targetFreq = EQ_BAND_FREQUENCIES[i];
        const safeFreq = Math.max(1, Math.min(targetFreq, maxSampleFreq));
        const filterNode = this.audioContext.createBiquadFilter();

        if (i === 0) {
            filterNode.type = 'lowshelf';
            filterNode.Q.value = 0.707;
        } else if (i === EQ_BAND_FREQUENCIES.length - 1) {
            filterNode.type = 'highshelf';
            filterNode.Q.value = 0.707;
        } else {
            filterNode.type = 'peaking';
            filterNode.Q.value = 1.414;
        }

        filterNode.frequency.value = safeFreq;
        filterNode.gain.value = 0;

        lastEqStage.connect(filterNode);
        lastEqStage = filterNode;
        this.multiBandEqNodes.push(filterNode);
    }

    lastEqStage.connect(this.multiBandEqPreampGain);
    this.multiBandEqPreampGain.connect(this.multiBandEqOutputGain);

    // Parametric Filter / EQ
    this.eqInputGain = this.audioContext.createGain();
    this.eqDryGain = this.audioContext.createGain();
    this.eqWetGain = this.audioContext.createGain();
    this.eqNode = this.audioContext.createBiquadFilter();
    this.eqOutputGain = this.audioContext.createGain();
    this.eqWetGain.gain.value = 0;
    this.eqDryGain.gain.value = 1;
    this.eqNode.type = 'allpass'; // Benign type for disabled state
    this.eqNode.frequency.value = this.defaultConfigValues.eqFrequency ?? 800;
    this.eqNode.Q.value = this.defaultConfigValues.eqQ ?? 1;
    this.eqNode.gain.value = 0;
    this.eqInputGain.connect(this.eqDryGain);
    this.eqInputGain.connect(this.eqWetGain);
    this.eqWetGain.connect(this.eqNode);
    this.eqDryGain.connect(this.eqOutputGain);
    this.eqNode.connect(this.eqOutputGain);

    // Compressor
    this.compressorInputGain = this.audioContext.createGain();
    this.compressorDryGain = this.audioContext.createGain();
    this.compressorWetGain = this.audioContext.createGain();
    this.compressorNode = this.audioContext.createDynamicsCompressor();
    this.compressorOutputGain = this.audioContext.createGain();
    this.compressorWetGain.gain.value = 0;
    this.compressorDryGain.gain.value = 1;
    // Set compressor defaults
    this.compressorNode.threshold.value = this.defaultConfigValues.compressorThreshold ?? -24;
    this.compressorNode.knee.value = this.defaultConfigValues.compressorKnee ?? 30;
    this.compressorNode.ratio.value = this.defaultConfigValues.compressorRatio ?? 12;
    this.compressorNode.attack.value = this.defaultConfigValues.compressorAttack ?? 0.003;
    this.compressorNode.release.value = this.defaultConfigValues.compressorRelease ?? 0.25;
    this.compressorInputGain.connect(this.compressorDryGain);
    this.compressorInputGain.connect(this.compressorWetGain);
    this.compressorWetGain.connect(this.compressorNode);
    this.compressorDryGain.connect(this.compressorOutputGain);
    this.compressorNode.connect(this.compressorOutputGain);

    // Phaser
    this.phaserInputGain = this.audioContext.createGain();
    this.phaserLFO = this.audioContext.createOscillator();
    this.phaserLFOGain = this.audioContext.createGain();
    this.phaserFeedbackGain = this.audioContext.createGain();
    this.phaserWetGain = this.audioContext.createGain();
    this.phaserDryGain = this.audioContext.createGain();
    this.phaserOutputGain = this.audioContext.createGain();
    this.phaserWetGain.gain.value = 0;
    this.phaserDryGain.gain.value = 1;
    this.phaserLFOGain.gain.value = 0; // Disable LFO effect
    this.phaserFeedbackGain.gain.value = 0; // Disable feedback
    this.phaserLFO.type = 'sine';
    this.phaserLFO.frequency.value = this.defaultConfigValues.phaserRate ?? 0.5;
    this.phaserLFO.connect(this.phaserLFOGain);
    let lastPhaserStageOutput: AudioNode = this.phaserInputGain;
    const defaultPhaserBaseFreq = this.defaultConfigValues.phaserBaseFrequency ?? 700;
    for (let i = 0; i < this.MAX_PHASER_STAGES; i++) {
        const stage = this.audioContext.createBiquadFilter();
        stage.type = 'allpass';
        stage.frequency.value = defaultPhaserBaseFreq; // Set initial frequency
        this.phaserStagesNodes.push(stage);
        lastPhaserStageOutput.connect(stage);
        lastPhaserStageOutput = stage;
    }
    lastPhaserStageOutput.connect(this.phaserFeedbackGain);
    this.phaserFeedbackGain.connect(this.phaserInputGain);
    lastPhaserStageOutput.connect(this.phaserWetGain);
    this.phaserInputGain.connect(this.phaserDryGain);
    this.phaserWetGain.connect(this.phaserOutputGain);
    this.phaserDryGain.connect(this.phaserOutputGain);
    this.phaserLFO.start();

    // Tremolo
    this.tremoloInputGain = this.audioContext.createGain();
    this.tremoloLFO = this.audioContext.createOscillator();
    this.tremoloDepthGain = this.audioContext.createGain();
    this.tremoloSignalGain = this.audioContext.createGain();
    this.tremoloOutputGain = this.audioContext.createGain();
    this.tremoloDepthGain.gain.value = 0; // LFO has no effect
    this.tremoloSignalGain.gain.value = 1; // Signal passes through
    this.tremoloLFO.type = 'sine';
    this.tremoloLFO.frequency.value = this.defaultConfigValues.tremoloRate ?? 5;
    this.tremoloLFO.connect(this.tremoloDepthGain);
    this.tremoloDepthGain.connect(this.tremoloSignalGain.gain);
    this.tremoloInputGain.connect(this.tremoloSignalGain);
    this.tremoloSignalGain.connect(this.tremoloOutputGain);
    this.tremoloLFO.start();

    // Stereo Phase Shift (Right Channel)
    this.stereoPhaseShiftInputGain = this.audioContext.createGain();
    this.stereoPhaseSplitterNode = this.audioContext.createChannelSplitter(2);
    this.stereoPhaseProcessingGainNode = this.audioContext.createGain(); // Default gain 1 (0 deg shift)
    this.stereoPhaseMergerNode = this.audioContext.createChannelMerger(2);
    this.stereoPhaseShiftOutputGain = this.audioContext.createGain();
    this.stereoPhaseShiftInputGain.connect(this.stereoPhaseSplitterNode);
    this.stereoPhaseSplitterNode.connect(this.stereoPhaseMergerNode, 0, 0);
    this.stereoPhaseSplitterNode.connect(this.stereoPhaseProcessingGainNode, 1, 0);
    this.stereoPhaseProcessingGainNode.connect(this.stereoPhaseMergerNode, 0, 1);
    this.stereoPhaseMergerNode.connect(this.stereoPhaseShiftOutputGain);

    // Connect the chain with Smart Bypass (zero-overhead when all effects are disabled):
    this.effectsChainBypassGain = this.audioContext.createGain();
    this.effectsChainWetGain = this.audioContext.createGain();
    this.effectsChainBypassGain.gain.value = 1; // Default: bypassed directly to output
    this.effectsChainWetGain.gain.value = 0;

    // Direct 1-hop dry path:
    this.effectsChainInput.connect(this.effectsChainBypassGain);
    this.effectsChainBypassGain.connect(this.effectsChainOutput);

    // Wet effects chain path:
    this.effectsChainInput.connect(this.effectsChainWetGain);
    this.effectsChainWetGain.connect(this.distortionInputGain);
    this.distortionOutputGain.connect(this.chorusInputGain);
    this.chorusOutputGain.connect(this.echoUiInputGain);
    this.echoUiOutputGain.connect(this.reverbUiInputGain);
    this.reverbUiOutputGain.connect(this.flangerInputGain);
    this.flangerOutputGain.connect(this.multiBandEqInputGain);
    this.multiBandEqOutputGain.connect(this.eqInputGain);
    this.eqOutputGain.connect(this.compressorInputGain);
    this.compressorOutputGain.connect(this.phaserInputGain);
    this.phaserOutputGain.connect(this.tremoloInputGain);
    this.tremoloOutputGain.connect(this.stereoPhaseShiftInputGain);
    this.stereoPhaseShiftOutputGain.connect(this.effectsChainOutput);

    // Breathing rhythm modulation nodes (after analyser so silence detector stays accurate)
    this.breathFilterNode = this.audioContext.createBiquadFilter();
    this.breathFilterNode.type = 'lowpass';
    this.breathFilterNode.frequency.value = 20000;
    this.breathFilterNode.Q.value = 0.65;

    this.breathGainNode = this.audioContext.createGain();
    this.breathGainNode.gain.value = 1.0;

    // Uploaded audio guide layer nodes (plays directly to speakers with live RMS analyser)
    this.audioGuideGainNode = this.audioContext.createGain();
    this.audioGuideGainNode.gain.value = this.audioGuideState.volume;
    this.audioGuideAnalyser = this.audioContext.createAnalyser();
    this.audioGuideAnalyser.fftSize = 512;
    this.audioGuideAnalyser.smoothingTimeConstant = 0.65;
    this.audioGuideGainNode.connect(this.audioContext.destination);

    // Route effects -> breathing filter/gain -> master volume -> play/pause mute control
    this.effectsChainOutput.connect(this.breathFilterNode);
    this.breathFilterNode.connect(this.breathGainNode);
    this.breathGainNode.connect(this.masterVolumeNode);
    this.masterVolumeNode.connect(this.outputNode);

    // Realtime audio stream spectrum analyser (for physical silence & stall detection)
    this.musicAnalyserNode = this.audioContext.createAnalyser();
    this.musicAnalyserNode.fftSize = 512;
    this.musicAnalyserNode.smoothingTimeConstant = 0.4;
    this.effectsChainOutput.connect(this.musicAnalyserNode);
  }

  private _setupFxRecorder() {
    // Create ScriptProcessorNode for capturing audio after effects
    // Buffer size, input channels (2 for stereo), output channels (2 for stereo)
    this.fxRecordProcessorNode = this.audioContext.createScriptProcessor(4096, 2, 2);
    this.fxRecordProcessorNode.onaudioprocess = this.handleFxAudioProcess.bind(this);

    // Create the silent destination node but do NOT connect it to the graph yet.
    // This will be done only when FX recording is active to completely isolate
    // the node when it's not in use, preventing memory leaks.
    this.fxRecordSilentDestinationNode = this.audioContext.createGain();
    this.fxRecordSilentDestinationNode.gain.setValueAtTime(0, this.audioContext.currentTime);
  }

  private handleFxAudioProcess(event: AudioProcessingEvent) {
    if (!this.isRecordingFx || this.playbackState !== 'playing') return;

    const inputBuffer = event.inputBuffer;
    // We expect stereo data from Lyria and the effects chain
    const leftChannelData = inputBuffer.getChannelData(0); // Float32Array
    const rightChannelData = inputBuffer.getChannelData(1); // Float32Array

    // Interleave the stereo Float32 data into a single Float32Array
    const interleavedData = new Float32Array(leftChannelData.length + rightChannelData.length);
    for (let i = 0, j = 0; i < leftChannelData.length; i++) {
      interleavedData[j++] = leftChannelData[i];
      interleavedData[j++] = rightChannelData[i];
    }
    // Store a copy of the interleaved data
    this.recordedFxAudioChunks.push(interleavedData.slice());
  }

  private handleConnectionError(customReason?: string) {
    djLog('error', 'handleConnectionError triggered', {
      customReason,
      playbackState: this.playbackState,
      continuousPlayback: this.continuousPlaybackEnabled,
    });
    if (this.isReconnecting || this.isCheckingInternet) {
      return;
    }
    this.connectionError = true;

    if (this.continuousPlaybackEnabled && this.playbackState !== 'stopped' && this.playbackState !== 'paused') {
      // Start fade-out and schedule reconnection, but only if not already happening.
      if (!this.isStabilizerFadingOut) {
          const FADE_DURATION_SECONDS = 3.0;
          this.isStabilizerFadingOut = true;
          this.stabilizerFadeNode.gain.cancelScheduledValues(this.audioContext.currentTime);
          this.stabilizerFadeNode.gain.setValueAtTime(this.stabilizerFadeNode.gain.value, this.audioContext.currentTime);
          this.stabilizerFadeNode.gain.linearRampToValueAtTime(0.0001, this.audioContext.currentTime + FADE_DURATION_SECONDS);

          if (this.silenceFillerEnabled && !this.isVinylPlaying && !this.vinylSourceNode) {
              this._playVinyl(FADE_DURATION_SECONDS); // Start vinyl with a fade-in
          }

          // Wait for the fade-out to complete before attempting to reconnect.
          setTimeout(() => {
            // This check prevents starting reconnection if user has paused/stopped during the fade
            if (this.playbackState !== 'stopped' && this.playbackState !== 'paused') {
              this.startInternetCheckLoop();
            }
          }, FADE_DURATION_SECONDS * 1000);
      }
    } else {
      // Original behavior if continuous playback is OFF
      this.toastMessage.show(customReason || 'Connection error, please restart audio.');
      if (this.stabilizerEnabled && (this.playbackState === 'playing' || this.playbackState === 'loading')) {
        // Fade out and then stop
        if (this.isStabilizerFadingOut) return;
        const FADE_DURATION_SECONDS = 3.0;
        this.isStabilizerFadingOut = true;
        this.stabilizerFadeNode.gain.cancelScheduledValues(this.audioContext.currentTime);
        this.stabilizerFadeNode.gain.setValueAtTime(this.stabilizerFadeNode.gain.value, this.audioContext.currentTime);
        this.stabilizerFadeNode.gain.linearRampToValueAtTime(0.0001, this.audioContext.currentTime + FADE_DURATION_SECONDS);
        setTimeout(() => {
          this.stopAudio(false);
        }, FADE_DURATION_SECONDS * 1000);
      } else {
        // Stop abruptly
        this.stopAudio(true);
      }
    }
  }


  private async connectToSession() {
    djLog('info', 'Connecting to Gemini Live Music via server proxy...', {
      model,
      audioContextState: this.audioContext.state,
    });

    try {
      this.session = await connectLiveMusicSession({
          onmessage: async (e: LiveMusicServerMessage) => {
            if (e.setupComplete) {
              djLog('success', 'Server message: setupComplete received!');
              this.connectionError = false;
              this.stopReconnectionAttempts();
            }
            if (e.filteredPrompt) {
              djLog('warn', 'Prompt filtered by safety filter:', e.filteredPrompt);
              if (e.filteredPrompt.text) {
                this.filteredPrompts = new Set([
                  ...this.filteredPrompts,
                  e.filteredPrompt.text,
                ]);
              }
              if (e.filteredPrompt.filteredReason) {
                this.toastMessage.show(e.filteredPrompt.filteredReason);
              }
            }
            
            const audioChunk = e.serverContent?.audioChunks?.[0];
            if (audioChunk?.data) {
              this.lastAudioChunkReceivedTimestamp = Date.now();
              this.consecutiveSilenceCount = 0;
              this.isSeamlessRecovering = false;
              djLog('success', 'Received audio chunk from Lyria!', {
                dataLength: audioChunk.data.length,
                playbackState: this.playbackState,
              });
              this.stopReconnectionAttempts();

              if (this.silenceFillerEnabled && !this.isVinylPlaying && this.vinylSourceNode) {
                  this._stopVinyl(3.0);
              }

              if (
                this.playbackState === 'paused' ||
                this.playbackState === 'stopped'
              )
                return;

              const audioData = audioChunk.data;
              if (this.isRecording && (this.playbackState === 'playing' || this.playbackState === 'loading')) {
                  try {
                      const decodedChunk = decode(audioData);
                      this.recordedAudioChunks.push(decodedChunk);
                  } catch (err) {
                      djLog('error', 'Error decoding audio chunk for recording:', err);
                      this.toastMessage.show('Error processing audio for recording.');
                  }
              }

              const audioBuffer = await decodeAudioData(
                decode(audioData),
                this.audioContext,
                this.sampleRate,
                2, // Lyria is stereo
              );
              djLog('info', `Audio buffer decoded: duration=${audioBuffer.duration.toFixed(2)}s`);
              const source = this.audioContext.createBufferSource();
              source.buffer = audioBuffer;
              source.connect(this.stabilizerFadeNode);

              if (this.stabilizerEnabled) {
                this.isStabilizerFadingOut = false;
                if (this.stabilizerFadeNode.gain.value < 1.0 && this.nextStartTime > 0) {
                  const FADE_DURATION_SECONDS = 3.0;
                  this.stabilizerFadeNode.gain.cancelScheduledValues(this.audioContext.currentTime);
                  this.stabilizerFadeNode.gain.setValueAtTime(this.stabilizerFadeNode.gain.value, this.audioContext.currentTime);
                  this.stabilizerFadeNode.gain.linearRampToValueAtTime(1, this.audioContext.currentTime + FADE_DURATION_SECONDS);
                }
              }

              if (this.nextStartTime === 0) {
                const bufferTime = this.getBufferTime();
                const FADE_IN_DURATION = this.ecoMode ? 1.5 : 3.0;
                this.nextStartTime = this.audioContext.currentTime + bufferTime;
                djLog('info', `First chunk: scheduled playback at ${this.nextStartTime.toFixed(2)}s (bufferTime=${bufferTime}s, ecoMode=${this.ecoMode})`);

                this.outputNode.gain.cancelScheduledValues(this.audioContext.currentTime);
                this.outputNode.gain.setValueAtTime(0.0001, this.nextStartTime);
                this.outputNode.gain.linearRampToValueAtTime(1, this.nextStartTime + FADE_IN_DURATION);

                this.stabilizerFadeNode.gain.cancelScheduledValues(this.audioContext.currentTime);
                this.stabilizerFadeNode.gain.setValueAtTime(0.0001, this.nextStartTime);
                this.stabilizerFadeNode.gain.linearRampToValueAtTime(1, this.nextStartTime + FADE_IN_DURATION);

                setTimeout(() => {
                  if (this.playbackState === 'loading') {
                       this.playbackState = 'playing';
                       this.stopAutoRestartTimer();
                       this._startBackgroundAudio();
                       this.isSeamlessRecovering = false;
                       djLog('success', 'Playback state changed to playing!');
                  }
                }, bufferTime * 1000);
              }

              const currentTime = this.audioContext.currentTime;
              const lag = currentTime - this.nextStartTime;

              if (lag > 0) {
                // Device experienced jitter/pause (GC, decode latency, weak CPU)
                const softJitterThreshold = this.ecoMode ? 3.0 : 0.9;
                if (lag < softJitterThreshold) {
                  // Resilient soft recovery: schedule immediately with a tiny offset to avoid audio dropout
                  const recoveryOffset = this.ecoMode ? 0.04 : 0.025;
                  const playAt = currentTime + recoveryOffset;
                  djLog('warn', `Soft jitter recovery (no dropout): lag=${lag.toFixed(3)}s, playing at ${playAt.toFixed(2)}s`);
                  source.start(playAt);
                  this.nextStartTime = playAt + audioBuffer.duration;
                } else {
                  // Real gap exceeding the safety limit
                  djLog('warn', `Buffer underrun: lag=${lag.toFixed(2)}s > threshold (${softJitterThreshold}s)`);
                  if (this.silenceFillerEnabled && !this.isVinylPlaying && !this.vinylSourceNode) {
                    this._playVinyl(1.5, true);
                  }
                  if (this.continuousPlaybackEnabled) {
                    this.triggerSeamlessStreamRecovery('Обрыв буфера воспроизведения');
                  } else {
                    this.playbackState = 'loading';
                    this.startAutoRestartTimer();
                    this.nextStartTime = 0;
                  }
                  return;
                }
              } else {
                source.start(this.nextStartTime);
                this.nextStartTime += audioBuffer.duration;
              }
            }
          },
          onerror: (e: LiveMusicErrorEvent) => {
            if (this.isReconnecting) return;
            const errSummary = {
              type: e?.type,
              message: e?.message || 'WebSocket error event',
            };
            djLog('error', 'WebSocket onerror triggered!', errSummary);
            if (this.playbackState === 'playing' || this.playbackState === 'loading') {
              this.handleConnectionError('Ошибка сокета: ' + errSummary.message);
            }
          },
          onclose: (e: LiveMusicCloseEvent) => {
            if (this.isReconnecting) return;
            djLog('warn', `WebSocket onclose: code=${e.code}, reason="${e.reason}", wasClean=${e.wasClean}`);
            if (this.playbackState === 'playing' || this.playbackState === 'loading') {
              const closeMsg = e.reason ? `Соединение закрыто: ${e.reason} (код ${e.code})` : `Соединение закрыто (код ${e.code})`;
              this.handleConnectionError(closeMsg);
            }
          },
      });

      djLog('success', 'WebSocket connected to server Live Music proxy');

      if (this.settingsController) {
          const initialSettings = this.settingsController.getAppConfig() as AppLiveMusicGenerationConfig;
          this.currentConfig = initialSettings;
          const cleanConfig = this._stripUiEffects(initialSettings);
          djLog('info', 'Sending clean musicGenerationConfig...', cleanConfig);
          await this.session.setMusicGenerationConfig({musicGenerationConfig: cleanConfig});
          this._applyAudioSettings(initialSettings);
      }
    } catch (connectErr: any) {
      djLog('error', 'connectLiveMusicSession() threw an error:', connectErr?.message || connectErr);
      throw connectErr;
    }
  }

  private _stripUiEffects(config: AppLiveMusicGenerationConfig): LiveMusicGenerationConfig {
    const musicGenConfig: LiveMusicGenerationConfig = {};
    const clamp = (val: unknown, min: number, max: number): number | undefined => {
      if (typeof val !== 'number' || !Number.isFinite(val)) return undefined;
      return Math.min(max, Math.max(min, val));
    };

    const temperature = clamp(config.temperature, 0, 3);
    if (temperature !== undefined) musicGenConfig.temperature = temperature;

    const topK = clamp(config.topK, 1, 1000);
    if (topK !== undefined) musicGenConfig.topK = Math.round(topK);

    const seed = clamp(config.seed, 0, 2_147_483_647);
    if (seed !== undefined) musicGenConfig.seed = Math.round(seed);

    const guidance = clamp(config.guidance, 0, 6);
    if (guidance !== undefined) musicGenConfig.guidance = guidance;

    const bpm = clamp(config.bpm, 60, 200);
    if (bpm !== undefined) musicGenConfig.bpm = Math.round(bpm);

    const density = clamp(config.density, 0, 1);
    if (density !== undefined) musicGenConfig.density = density;

    const brightness = clamp(config.brightness, 0, 1);
    if (brightness !== undefined) musicGenConfig.brightness = brightness;

    if (config.scale) musicGenConfig.scale = config.scale;
    if (typeof config.muteBass === 'boolean') musicGenConfig.muteBass = config.muteBass;
    if (typeof config.muteDrums === 'boolean') musicGenConfig.muteDrums = config.muteDrums;
    if (typeof config.onlyBassAndDrums === 'boolean') musicGenConfig.onlyBassAndDrums = config.onlyBassAndDrums;
    if (config.musicGenerationMode) musicGenConfig.musicGenerationMode = config.musicGenerationMode;
    return musicGenConfig;
  }

  private _ensureFinite(value: number | undefined, defaultValue: number): number {
    if (typeof value === 'number' && isFinite(value)) {
        return value;
    }
    // if (ENABLE_LOGGING) console.warn(`Value ${value} is not finite, using default ${defaultValue}`);
    return defaultValue;
  }

 private _applyAudioSettings(config: AppLiveMusicGenerationConfig) {
    this.currentConfig = config;
    const now = this.audioContext.currentTime;
    const rampTime = 0.02; // Short ramp time for smooth transitions

    // Ensure defaultConfigValues is populated
    if (Object.keys(this.defaultConfigValues).length === 0 && this.settingsController) {
        this.defaultConfigValues = this.settingsController.getDefaultConfig();
    }
    const defaults = this.defaultConfigValues;


    if (typeof config.ecoMode === 'boolean' && config.ecoMode !== this.ecoMode) {
      this.setEcoMode(config.ecoMode);
    }

    // Distortion
    const distortionEnabled = config.distortionEnabled ?? defaults.distortionEnabled ?? false;
    let distortionAmountFinal = 0;
    if (distortionEnabled) {
      const defaultDistAmount = defaults.distortionAmount!;
      let currentDistAmount = config.distortionAmount ?? defaultDistAmount;
      distortionAmountFinal = this._ensureFinite(currentDistAmount, defaultDistAmount);
    }
    this.distortionNode.curve = distortionEnabled ? this._makeDistortionCurve(distortionAmountFinal) : null;
    this.distortionNode.oversample = (this.ecoMode || !distortionEnabled) ? 'none' : '4x';


    // Chorus
    const chorusEnabled = config.chorusEnabled ?? defaults.chorusEnabled ?? false;
    this.chorusDryGain.gain.setTargetAtTime(chorusEnabled ? 0.5 : 1, now, rampTime);
    this.chorusWetGain.gain.setTargetAtTime(chorusEnabled ? 0.5 : 0, now, rampTime);
    if (chorusEnabled) {
        const rate = this._ensureFinite(config.chorusRate, defaults.chorusRate!);
        const depth = this._ensureFinite(config.chorusDepth, defaults.chorusDepth!);
        const delay = this._ensureFinite(config.chorusDelay, defaults.chorusDelay!);
        const feedback = this._ensureFinite(config.chorusFeedback, defaults.chorusFeedback!);
        
        this.chorusLFO.frequency.setTargetAtTime(rate, now, rampTime);
        this.chorusLFOGain.gain.setTargetAtTime(this._ensureFinite(depth * 0.005, 0), now, rampTime);
        this.chorusDelayNode.delayTime.setTargetAtTime(delay, now, rampTime);
        this.chorusFeedbackGain.gain.setTargetAtTime(feedback, now, rampTime);
    } else {
        this.chorusLFOGain.gain.setTargetAtTime(0, now, rampTime);
        this.chorusFeedbackGain.gain.setTargetAtTime(0, now, rampTime);
        this.chorusLFO.frequency.setTargetAtTime(defaults.chorusRate!, now, rampTime);
        this.chorusDelayNode.delayTime.setTargetAtTime(defaults.chorusDelay!, now, rampTime);
    }

    // UI Echo
    const echoUiEnabled = config.echoUiEnabled ?? defaults.echoUiEnabled ?? false;
    const echoUiMixDefault = defaults.echoUiMix!;
    let currentEchoUiMix = config.echoUiMix ?? echoUiMixDefault;
    currentEchoUiMix = this._ensureFinite(currentEchoUiMix, echoUiMixDefault);

    this.echoUiDryGain.gain.setTargetAtTime(echoUiEnabled ? 1 - currentEchoUiMix : 1, now, rampTime);
    this.echoUiWetGain.gain.setTargetAtTime(echoUiEnabled ? currentEchoUiMix : 0, now, rampTime);
    if (echoUiEnabled) {
        const delayTime = this._ensureFinite(config.echoUiDelayTime, defaults.echoUiDelayTime!);
        const feedback = this._ensureFinite(config.echoUiFeedback, defaults.echoUiFeedback!);
        this.echoUiDelayNode.delayTime.setTargetAtTime(delayTime, now, rampTime);
        this.echoUiFeedbackGain.gain.setTargetAtTime(feedback, now, rampTime);
    } else {
        this.echoUiFeedbackGain.gain.setTargetAtTime(0, now, rampTime);
        this.echoUiDelayNode.delayTime.setTargetAtTime(defaults.echoUiDelayTime!, now, rampTime);
    }

    // UI Reverb
    const reverbUiEnabled = config.reverbUiEnabled ?? defaults.reverbUiEnabled ?? false;
    const reverbUiMixDefault = defaults.reverbUiMix!;
    let currentReverbUiMix = config.reverbUiMix ?? reverbUiMixDefault;
    currentReverbUiMix = this._ensureFinite(currentReverbUiMix, reverbUiMixDefault);

    this.reverbUiDryGain.gain.setTargetAtTime(reverbUiEnabled ? 1 - currentReverbUiMix : 1, now, rampTime);
    this.reverbUiWetGain.gain.setTargetAtTime(reverbUiEnabled ? currentReverbUiMix : 0, now, rampTime);
    if (reverbUiEnabled) {
        const delayTime = this._ensureFinite(config.reverbUiDelayTime, defaults.reverbUiDelayTime!);
        const decay = this._ensureFinite(config.reverbUiDecay, defaults.reverbUiDecay!);
        this.reverbUiDelayNode.delayTime.setTargetAtTime(delayTime, now, rampTime);
        this.reverbUiFeedbackGain.gain.setTargetAtTime(decay, now, rampTime);
    } else {
        this.reverbUiFeedbackGain.gain.setTargetAtTime(0, now, rampTime);
        this.reverbUiDelayNode.delayTime.setTargetAtTime(defaults.reverbUiDelayTime!, now, rampTime);
    }

    // Flanger
    const flangerEnabled = config.flangerEnabled ?? defaults.flangerEnabled ?? false;
    this.flangerDryGain.gain.setTargetAtTime(flangerEnabled ? 0.5 : 1, now, rampTime);
    this.flangerWetGain.gain.setTargetAtTime(flangerEnabled ? 0.5 : 0, now, rampTime);
    if (flangerEnabled) {
        const rate = this._ensureFinite(config.flangerRate, defaults.flangerRate!);
        const depth = this._ensureFinite(config.flangerDepth, defaults.flangerDepth!);
        const delay = this._ensureFinite(config.flangerDelay, defaults.flangerDelay!);
        const feedback = this._ensureFinite(config.flangerFeedback, defaults.flangerFeedback!);

        this.flangerLFO.frequency.setTargetAtTime(rate, now, rampTime);
        this.flangerLFOGain.gain.setTargetAtTime(depth, now, rampTime); // Depth is already LFO gain for flanger
        this.flangerDelayNode.delayTime.setTargetAtTime(delay, now, rampTime);
        this.flangerFeedbackGain.gain.setTargetAtTime(feedback, now, rampTime);
    } else {
        this.flangerLFOGain.gain.setTargetAtTime(0, now, rampTime);
        this.flangerFeedbackGain.gain.setTargetAtTime(0, now, rampTime);
        this.flangerLFO.frequency.setTargetAtTime(defaults.flangerRate!, now, rampTime);
        this.flangerDelayNode.delayTime.setTargetAtTime(defaults.flangerDelay!, now, rampTime);
    }

    // Wideband Graphic Equalizer (37 bands, 1 Hz - 25 kHz)
    const multiBandEqEnabled = config.multiBandEqEnabled ?? defaults.multiBandEqEnabled ?? false;
    this.multiBandEqDryGain.gain.setTargetAtTime(multiBandEqEnabled ? 0 : 1, now, rampTime);
    this.multiBandEqWetGain.gain.setTargetAtTime(multiBandEqEnabled ? 1 : 0, now, rampTime);

    const preampDb = this._ensureFinite(config.multiBandEqPreamp, defaults.multiBandEqPreamp ?? 0);
    const preampLinear = Math.pow(10, preampDb / 20);
    this.multiBandEqPreampGain.gain.setTargetAtTime(preampLinear, now, rampTime);

    const gains = config.multiBandEqGains || {};
    for (let i = 0; i < EQ_BAND_FREQUENCIES.length; i++) {
        const freq = EQ_BAND_FREQUENCIES[i];
        const node = this.multiBandEqNodes[i];
        if (node) {
            const rawGain = gains[freq] ?? 0;
            const bandGain = multiBandEqEnabled ? this._ensureFinite(rawGain, 0) : 0;
            node.gain.setTargetAtTime(bandGain, now, rampTime);
        }
    }

    // Parametric Filter / EQ
    const eqEnabled = config.eqEnabled ?? defaults.eqEnabled ?? false;
    this.eqDryGain.gain.setTargetAtTime(eqEnabled ? 0 : 1, now, rampTime);
    this.eqWetGain.gain.setTargetAtTime(eqEnabled ? 1 : 0, now, rampTime);
    if (eqEnabled) {
        this.eqNode.type = config.eqType ?? defaults.eqType!;
        const frequency = this._ensureFinite(config.eqFrequency, defaults.eqFrequency!);
        const qFactor = this._ensureFinite(config.eqQ, defaults.eqQ!);
        this.eqNode.frequency.setTargetAtTime(frequency, now, rampTime);
        this.eqNode.Q.setTargetAtTime(qFactor, now, rampTime);
        
        let eqGainValue = 0;
        if (this.eqNode.type === 'peaking' || this.eqNode.type === 'lowshelf' || this.eqNode.type === 'highshelf') {
            eqGainValue = this._ensureFinite(config.eqGain, defaults.eqGain!);
        }
        this.eqNode.gain.setTargetAtTime(eqGainValue, now, rampTime);
    } else {
        this.eqNode.type = 'allpass';
        this.eqNode.frequency.setTargetAtTime(defaults.eqFrequency!, now, rampTime);
        this.eqNode.Q.setTargetAtTime(defaults.eqQ!, now, rampTime);
        this.eqNode.gain.setTargetAtTime(0, now, rampTime);
    }

    // Compressor
    const compressorEnabled = config.compressorEnabled ?? defaults.compressorEnabled ?? false;
    this.compressorDryGain.gain.setTargetAtTime(compressorEnabled ? 0 : 1, now, rampTime);
    this.compressorWetGain.gain.setTargetAtTime(compressorEnabled ? 1 : 0, now, rampTime);

    const threshold = this._ensureFinite(config.compressorThreshold, defaults.compressorThreshold!);
    const knee = this._ensureFinite(config.compressorKnee, defaults.compressorKnee!);
    const ratio = this._ensureFinite(config.compressorRatio, defaults.compressorRatio!);
    const attack = this._ensureFinite(config.compressorAttack, defaults.compressorAttack!);
    const release = this._ensureFinite(config.compressorRelease, defaults.compressorRelease!);

    if (compressorEnabled) {
        this.compressorNode.threshold.setTargetAtTime(threshold, now, rampTime);
        this.compressorNode.knee.setTargetAtTime(knee, now, rampTime);
        this.compressorNode.ratio.setTargetAtTime(ratio, now, rampTime);
        this.compressorNode.attack.setTargetAtTime(attack, now, rampTime);
        this.compressorNode.release.setTargetAtTime(release, now, rampTime);
    } else {
        // Reset compressor to defaults when disabled (using ensured default values)
        this.compressorNode.threshold.setTargetAtTime(defaults.compressorThreshold!, now, rampTime);
        this.compressorNode.knee.setTargetAtTime(defaults.compressorKnee!, now, rampTime);
        this.compressorNode.ratio.setTargetAtTime(defaults.compressorRatio!, now, rampTime);
        this.compressorNode.attack.setTargetAtTime(defaults.compressorAttack!, now, rampTime);
        this.compressorNode.release.setTargetAtTime(defaults.compressorRelease!, now, rampTime);
    }

    // Phaser
    const phaserEnabled = config.phaserEnabled ?? defaults.phaserEnabled ?? false;
    this.phaserDryGain.gain.setTargetAtTime(phaserEnabled ? 0.5 : 1, now, rampTime);
    this.phaserWetGain.gain.setTargetAtTime(phaserEnabled ? 0.5 : 0, now, rampTime);
    
    const defaultPhaserBaseFreq = defaults.phaserBaseFrequency!;
    let currentPhaserBaseFreq = config.phaserBaseFrequency ?? defaultPhaserBaseFreq;
    currentPhaserBaseFreq = this._ensureFinite(currentPhaserBaseFreq, defaultPhaserBaseFreq);

    if (phaserEnabled) {
        const defaultPhaserRate = defaults.phaserRate!;
        let currentPhaserRate = config.phaserRate ?? defaultPhaserRate;
        currentPhaserRate = this._ensureFinite(currentPhaserRate, defaultPhaserRate);
        this.phaserLFO.frequency.setTargetAtTime(currentPhaserRate, now, rampTime);

        const defaultPhaserDepth = defaults.phaserDepth!;
        let currentPhaserDepth = config.phaserDepth ?? defaultPhaserDepth;
        currentPhaserDepth = this._ensureFinite(currentPhaserDepth, defaultPhaserDepth);
        
        let lfoGainVal = currentPhaserDepth * currentPhaserBaseFreq * 0.7; // currentPhaserBaseFreq is already ensured
        lfoGainVal = this._ensureFinite(lfoGainVal, 0); // Default LFO modulation to 0
        this.phaserLFOGain.gain.setTargetAtTime(lfoGainVal, now, rampTime);

        const defaultPhaserFeedback = defaults.phaserFeedback!;
        let currentPhaserFeedback = config.phaserFeedback ?? defaultPhaserFeedback;
        currentPhaserFeedback = this._ensureFinite(currentPhaserFeedback, defaultPhaserFeedback);
        this.phaserFeedbackGain.gain.setTargetAtTime(currentPhaserFeedback, now, rampTime);

        const defaultPhaserStages = defaults.phaserStages!;
        let currentPhaserStages = config.phaserStages ?? defaultPhaserStages;
        currentPhaserStages = Math.round(this._ensureFinite(currentPhaserStages, defaultPhaserStages));

        this.phaserStagesNodes.forEach((stage, i) => {
            stage.frequency.setTargetAtTime(currentPhaserBaseFreq, now, rampTime);
            try { this.phaserLFOGain.disconnect(stage.frequency); } catch(e) {/* ignore */}
            if (i < currentPhaserStages) {
                this.phaserLFOGain.connect(stage.frequency);
            }
        });
    } else {
        this.phaserLFOGain.gain.setTargetAtTime(0, now, rampTime);
        this.phaserFeedbackGain.gain.setTargetAtTime(0, now, rampTime);
        this.phaserLFO.frequency.setTargetAtTime(defaults.phaserRate!, now, rampTime);
        this.phaserStagesNodes.forEach((stage) => {
            try { this.phaserLFOGain.disconnect(stage.frequency); } catch(e) {/* ignore */}
            stage.frequency.setTargetAtTime(currentPhaserBaseFreq, now, rampTime); // currentPhaserBaseFreq is ensured
        });
    }

    // Tremolo
    const tremoloEnabled = config.tremoloEnabled ?? defaults.tremoloEnabled ?? false;
    if (tremoloEnabled) {
        const defaultTremoloRate = defaults.tremoloRate!;
        let currentTremoloRate = config.tremoloRate ?? defaultTremoloRate;
        currentTremoloRate = this._ensureFinite(currentTremoloRate, defaultTremoloRate);
        this.tremoloLFO.frequency.setTargetAtTime(currentTremoloRate, now, rampTime);

        const defaultTremoloDepth = defaults.tremoloDepth!;
        let currentTremoloDepth = config.tremoloDepth ?? defaultTremoloDepth;
        currentTremoloDepth = this._ensureFinite(currentTremoloDepth, defaultTremoloDepth);
        
        let signalGainVal = 1 - (currentTremoloDepth / 2);
        signalGainVal = this._ensureFinite(signalGainVal, 1); // Default to full signal if calc is non-finite
        this.tremoloSignalGain.gain.setTargetAtTime(signalGainVal, now, rampTime);
        
        let depthGainVal = currentTremoloDepth / 2;
        depthGainVal = this._ensureFinite(depthGainVal, 0); // Default to no LFO effect if calc is non-finite
        this.tremoloDepthGain.gain.setTargetAtTime(depthGainVal, now, rampTime);
    } else {
        this.tremoloSignalGain.gain.setTargetAtTime(1, now, rampTime);
        this.tremoloDepthGain.gain.setTargetAtTime(0, now, rampTime);
        this.tremoloLFO.frequency.setTargetAtTime(defaults.tremoloRate!, now, rampTime);
    }

    // Stereo Phase Shift (Right Channel)
    const defaultPhaseShift = defaults.stereoPhaseShiftAmount ?? 0;
    let currentPhaseShift = config.stereoPhaseShiftAmount ?? defaultPhaseShift;
    currentPhaseShift = this._ensureFinite(currentPhaseShift, defaultPhaseShift);
    
    let phaseGainValue = Math.cos(currentPhaseShift * 2 * Math.PI);
    phaseGainValue = this._ensureFinite(phaseGainValue, 1); // Default to gain 1 (0 or 360 deg) if Math.cos is non-finite (unlikely with finite input)
    this.stereoPhaseProcessingGainNode.gain.setTargetAtTime(phaseGainValue, now, rampTime);

    // Smart Master Effects Bypass:
    // If no client-side audio effects are enabled at all, bypass the entire 40-node chain with zero overhead!
    const hasActiveEffects = !!(
      distortionEnabled ||
      chorusEnabled ||
      echoUiEnabled ||
      reverbUiEnabled ||
      flangerEnabled ||
      multiBandEqEnabled ||
      eqEnabled ||
      compressorEnabled ||
      phaserEnabled ||
      tremoloEnabled ||
      currentPhaseShift !== 0
    );

    this.effectsChainBypassGain.gain.setTargetAtTime(hasActiveEffects ? 0 : 1, now, rampTime);
    this.effectsChainWetGain.gain.setTargetAtTime(hasActiveEffects ? 1 : 0, now, rampTime);
}


  private setSessionPrompts = throttle(async () => {
    if (!this.session) return;
    let promptsToSend = Array.from(this.prompts.values()).filter((p) => {
      return !this.filteredPrompts.has(p.text) && p.weight !== 0;
    });
    if (promptsToSend.length === 0 && this.prompts.size > 0) {
      const firstPrompt = Array.from(this.prompts.values())[0];
      firstPrompt.weight = 1;
      promptsToSend = [firstPrompt];
      this.dispatchPromptsChange();
    }
    if (promptsToSend.length === 0) return;
    try {
      const cleanPrompts = promptsToSend.map((p) => ({
        text: p.text,
        weight: Number(p.weight),
      }));
      djLog('info', 'Sending weightedPrompts to Lyria...', cleanPrompts);
      await this.session.setWeightedPrompts({
        weightedPrompts: cleanPrompts,
      });
      djLog('success', 'weightedPrompts accepted by Lyria server');
      this.updateMediaSession();
    } catch (e: any) {
      djLog('error', 'setWeightedPrompts failed:', e?.message || e);
      this.toastMessage.show(e.message);
      this.pauseAudio();
    }
  }, 200);

  private dispatchPromptsChange() {
    this.dispatchEvent(
      new CustomEvent('prompts-changed', {detail: this.prompts}),
    );
  }

  private handlePromptChanged(e: CustomEvent<Partial<Prompt>>) {
    const {promptId, text, weight} = e.detail;
    if (!promptId) {
        if (ENABLE_LOGGING) console.error('Prompt ID missing in prompt-changed event');
        return;
    }
    const prompt = this.prompts.get(promptId);

    if (!prompt) {
      if (ENABLE_LOGGING) console.error('prompt not found', promptId);
      return;
    }

    if (text !== undefined) prompt.text = text;
    if (weight !== undefined) prompt.weight = weight;

    const newPrompts = new Map(this.prompts);
    newPrompts.set(promptId, prompt);

    this.prompts = newPrompts;
    this.setSessionPrompts();
    this.requestUpdate();
    this.dispatchPromptsChange();
  }

  private handlePromptLockToggled(e: CustomEvent<{promptId: string; locked: boolean}>) {
    const {promptId, locked} = e.detail;
    const prompt = this.prompts.get(promptId);
    if (prompt) {
      prompt.locked = locked;
      this.prompts = new Map(this.prompts); // Trigger update
      this.dispatchPromptsChange(); // Save to localStorage
      this.requestUpdate('prompts');
    }
  }


  private cachedBackgroundKey = '';
  private cachedBackgroundCss = '';

  /** Generates radial gradients for each prompt based on weight and color (memoized). */
  private makeBackground() {
    let key = '';
    for (const p of this.prompts.values()) {
      key += `${p.promptId}:${p.weight.toFixed(3)}:${p.color};`;
    }
    if (key === this.cachedBackgroundKey && this.cachedBackgroundCss) {
      return this.cachedBackgroundCss;
    }

    const clamp01 = (v: number) => Math.min(Math.max(v, 0), 1);
    const MAX_WEIGHT = 0.5;
    const MAX_ALPHA = 0.6;
    const bg: string[] = [];

    let i = 0;
    for (const p of this.prompts.values()) {
      const alphaPct = clamp01(p.weight / MAX_WEIGHT) * MAX_ALPHA;
      const alpha = Math.round(alphaPct * 0xff)
        .toString(16)
        .padStart(2, '0');

      const stop = p.weight / 2;
      const x = (i % 4) / 3;
      const y = Math.floor(i / 4) / 3;
      const s = `radial-gradient(circle at ${x * 100}% ${y * 100}%, ${p.color}${alpha} 0px, ${p.color}00 ${stop * 100}%)`;

      bg.push(s);
      i++;
    }

    this.cachedBackgroundKey = key;
    this.cachedBackgroundCss = bg.join(', ');
    return this.cachedBackgroundCss;
  }

  private async handlePlayPause() {
    djLog('info', 'handlePlayPause called', {
      currentState: this.playbackState,
      audioContextState: this.audioContext.state,
      connectionError: this.connectionError,
      hasSession: !!this.session,
    });
    this.stopReconnectionAttempts();
    if (this.audioContext.state === 'suspended') {
      try {
        await this.audioContext.resume();
        djLog('info', 'AudioContext resumed successfully. State: ' + this.audioContext.state);
      } catch (e) {
        djLog('error', 'AudioContext resume failed:', e);
      }
    }

    if (this.playbackState === 'playing') {
      this.pauseAudio();
    } else if (
      this.playbackState === 'paused' ||
      this.playbackState === 'stopped'
    ) {
      this._startBackgroundAudio();
      const isSessionActive = this.session && (this.session as any).conn?.readyState === 1;
      djLog('info', 'Checking session status:', { isSessionActive, connectionError: this.connectionError });
      if (!isSessionActive || this.connectionError) {
        try {
          this.connectionError = false;
          try {
            this.session?.close();
          } catch {}
          this.session = null;
          await this.connectToSession();
          await this.setSessionPrompts();
        } catch (err: any) {
          djLog('error', 'Connection failed in handlePlayPause:', err);
          this.session = null;
          this.connectionError = true;
          this.toastMessage?.show(err?.message ? `Ошибка подключения: ${err.message}` : 'Ошибка подключения. Откройте Инфо для просмотра логов.');
          return;
        }
      } else {
        await this.setSessionPrompts();
      }
      this.loadAudio();
      this.sendGaEvent('start_music_generation', { model_id: model });
    } else if (this.playbackState === 'loading') {
      this.stopAudio();
    }
    if (ENABLE_LOGGING) console.debug('handlePlayPause');
  }

  private pauseAudio() {
    this._stopBackgroundAudio();
    this.stopReconnectionAttempts();
    this.stopAutoRestartTimer();
    if (this.isRecording) {
        this.stopRecordingAndSave();
    }
    if (this.isRecordingFx) { // New
        this.stopRecordingFxAndSave();
    }
    this.session?.pause();
    this.playbackState = 'paused';
    this.isSeamlessRecovering = false;
    if (this.audioGuideState.syncWithMusic && this.audioGuideState.isPlaying) {
      this._pauseAudioGuidePlayback();
    }
    if (this.silenceFillerEnabled && !this.isVinylPlaying && this.vinylSourceNode) {
      this._stopVinyl(0.5);
    }
    if (this.audioContext.state === 'running') {
        const FADE_OUT_DURATION = 2.0;
        this.outputNode.gain.cancelScheduledValues(this.audioContext.currentTime);
        this.outputNode.gain.setValueAtTime(this.outputNode.gain.value, this.audioContext.currentTime);
        this.outputNode.gain.linearRampToValueAtTime(0.0001, this.audioContext.currentTime + FADE_OUT_DURATION);
        
        this.stabilizerFadeNode.gain.cancelScheduledValues(this.audioContext.currentTime);
        this.stabilizerFadeNode.gain.setValueAtTime(this.stabilizerFadeNode.gain.value, this.audioContext.currentTime);
        this.stabilizerFadeNode.gain.linearRampToValueAtTime(0.0001, this.audioContext.currentTime + FADE_OUT_DURATION);

    } else {
        this.outputNode.gain.value = 0;
        this.stabilizerFadeNode.gain.value = 0;
    }
    this.nextStartTime = 0;
    this.stopBufferCheck();
    this.isStabilizerFadingOut = false;
  }

  private loadAudio() {
    djLog('info', 'loadAudio() called: calling session.play()');
    this.audioContext.resume();
    this._startBackgroundAudio();
    // Reset the next start time whenever we begin loading a new stream.
    // This is crucial for restarts and reconnections to ensure the first
    // audio chunk is scheduled correctly and playback state is updated.
    this.nextStartTime = 0;

    // Set gain to 0 immediately. The fade-in will be handled when the first audio chunk arrives.
    if (this.audioContext.state === 'running') {
        this.outputNode.gain.cancelScheduledValues(this.audioContext.currentTime);
        this.outputNode.gain.setValueAtTime(0.0001, this.audioContext.currentTime);
        
        this.stabilizerFadeNode.gain.cancelScheduledValues(this.audioContext.currentTime);
        this.stabilizerFadeNode.gain.setValueAtTime(0.0001, this.audioContext.currentTime);
    } else {
        // If context isn't running, just set the value. It will be picked up on resume.
        this.outputNode.gain.value = 0.0001;
        this.stabilizerFadeNode.gain.value = 0.0001;
    }

    try {
      this.session?.play();
      djLog('success', 'session.play() sent to Lyria server');
    } catch (err: any) {
      djLog('error', 'session.play() failed:', err?.message || err);
    }
    if (this.audioGuideState.syncWithMusic && this.audioGuideBuffer && !this.audioGuideState.isPlaying) {
      this._startAudioGuidePlayback();
    }
    this.playbackState = 'loading';
    this.startBufferCheck();
    this.startAutoRestartTimer();
  }

  private stopAudio(resetGain = true) {
    this._stopBackgroundAudio();
    this.stopReconnectionAttempts();
    this.stopAutoRestartTimer();
    if (this.isRecording) {
        this.stopRecordingAndSave();
    }
    if (this.isRecordingFx) { // New
        this.stopRecordingFxAndSave();
    }
    this.session?.stop();
    this.playbackState = 'stopped';
    this.isSeamlessRecovering = false;
    if (this.sleepTimerIntervalId) {
      this.cancelSleepTimer(false);
    }
    if (this.audioGuideState.syncWithMusic && this.audioGuideState.isPlaying) {
      this._stopAudioGuidePlayback(false);
    }
    if (this.silenceFillerEnabled && !this.isVinylPlaying && this.vinylSourceNode) {
      this._stopVinyl(0.5);
    }
    if (resetGain) {
      if (this.audioContext.state === 'running') {
          this.outputNode.gain.cancelScheduledValues(this.audioContext.currentTime);
          this.outputNode.gain.setValueAtTime(0, this.audioContext.currentTime);
          this.stabilizerFadeNode.gain.cancelScheduledValues(this.audioContext.currentTime);
          this.stabilizerFadeNode.gain.setValueAtTime(0, this.audioContext.currentTime);
      } else {
           this.outputNode.gain.value = 0;
           this.stabilizerFadeNode.gain.value = 0;
      }
    }
    this.nextStartTime = 0;
    this.stopBufferCheck();
    this.isStabilizerFadingOut = false;
  }

  private async handleAddPrompt() {
    const newPromptId = `prompt-${this.nextPromptId++}`;
    const usedColors = [...this.prompts.values()].map((p) => p.color);
    const newPrompt: Prompt = {
      promptId: newPromptId,
      text: 'New Prompt', // Default text
      weight: 0,
      color: getUnusedRandomColor(usedColors),
      locked: false,
    };
    const newPrompts = new Map(this.prompts);
    newPrompts.set(newPromptId, newPrompt);
    this.prompts = newPrompts;

    await this.setSessionPrompts();
    this.dispatchPromptsChange();

    await this.updateComplete;

    const newPromptElement = this.renderRoot.querySelector<PromptController>(
      `prompt-controller[promptId="${newPromptId}"]`,
    );
    if (newPromptElement) {
      newPromptElement.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
        inline: 'end',
      });

      const textSpan =
        newPromptElement.shadowRoot?.querySelector<HTMLSpanElement>('#text');
      if (textSpan) {
        textSpan.focus();
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(textSpan);
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
    }
    this.updateScrollButtonsState();
  }

  private async handleAddRandomPrompt() {
    const newPromptId = `prompt-${this.nextPromptId++}`;
    const usedColors = [...this.prompts.values()].map((p) => p.color);

    let randomText = 'Random Prompt'; // Fallback
    if (PROMPT_TEXT_PRESETS.length > 0) {
        const randomIndex = Math.floor(Math.random() * PROMPT_TEXT_PRESETS.length);
        randomText = PROMPT_TEXT_PRESETS[randomIndex];
    }

    const newPrompt: Prompt = {
      promptId: newPromptId,
      text: randomText,
      weight: 0,
      color: getUnusedRandomColor(usedColors),
      locked: false,
    };
    const newPrompts = new Map(this.prompts);
    newPrompts.set(newPromptId, newPrompt);
    this.prompts = newPrompts;

    await this.setSessionPrompts();
    this.dispatchPromptsChange();

    await this.updateComplete;

    const newPromptElement = this.renderRoot.querySelector<PromptController>(
      `prompt-controller[promptId="${newPromptId}"]`,
    );
    if (newPromptElement) {
      newPromptElement.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
        inline: 'end',
      });
      // Optionally focus and select the pre-filled text
      const textSpan = newPromptElement.shadowRoot?.querySelector<HTMLSpanElement>('#text');
      if (textSpan) {
        textSpan.focus();
        const selection = window.getSelection();
        const range = document.createRange();
        range.selectNodeContents(textSpan);
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
    }
    this.updateScrollButtonsState();
  }

  private handlePromptRemoved(e: CustomEvent<string>) {
    e.stopPropagation();
    const promptIdToRemove = e.detail;
    const promptToRemove = this.prompts.get(promptIdToRemove);

    if (promptToRemove?.locked) {
        this.toastMessage.show('Cannot remove a locked prompt.');
        return;
    }

    if (this.prompts.has(promptIdToRemove)) {
      this.prompts.delete(promptIdToRemove);
      const newPrompts = new Map(this.prompts);
      this.prompts = newPrompts;
      this.setSessionPrompts();
      this.dispatchPromptsChange();
      setTimeout(() => this.updateScrollButtonsState(), 60);
    } else {
      if (ENABLE_LOGGING) console.warn(
        `Attempted to remove non-existent prompt ID: ${promptIdToRemove}`,
      );
    }
  }

  private scrollRafId: number | null = null;
  public updateScrollButtonsState = () => {
    if (this.scrollRafId !== null) return;
    this.scrollRafId = requestAnimationFrame(() => {
      this.scrollRafId = null;
      const el = this.renderRoot?.querySelector('#prompts-container') as HTMLElement | null;
      if (!el) return;
      const scrollLeft = el.scrollLeft;
      const maxScroll = el.scrollWidth - el.clientWidth;
      const canLeft = scrollLeft > 12;
      const canRight = maxScroll > 8 && scrollLeft < maxScroll - 12;
      if (this.canScrollLeft !== canLeft) {
        this.canScrollLeft = canLeft;
      }
      if (this.canScrollRight !== canRight) {
        this.canScrollRight = canRight;
      }
    });
  };

  private scrollPrompts(direction: 'left' | 'right') {
    const el = this.renderRoot?.querySelector('#prompts-container') as HTMLElement | null;
    if (!el) return;
    const scrollAmount = Math.max(200, Math.floor(el.clientWidth * 0.45));
    el.scrollBy({
      left: direction === 'left' ? -scrollAmount : scrollAmount,
      behavior: 'smooth',
    });
  }

  private handlePromptsContainerWheel = (e: WheelEvent) => {
    const container = e.currentTarget as HTMLElement;
    // Prefer deltaX if trackpad horizontal swipe, otherwise deltaY for vertical mouse wheel
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (delta !== 0) {
      e.preventDefault();
      container.scrollLeft += delta;
      this.updateScrollButtonsState();
    }
  };

  private handleContainerMouseDown = (e: MouseEvent) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (
      target.closest('.slider-track-wrapper') ||
      target.closest('input') ||
      target.closest('button') ||
      target.closest('#text')
    ) {
      return;
    }
    const container = this.renderRoot?.querySelector('#prompts-container') as HTMLElement | null;
    if (!container) return;

    this.isContainerDragging = true;
    this.containerDragStartX = e.pageX;
    this.containerDragScrollLeft = container.scrollLeft;
    container.classList.add('is-grabbing');
  };

  private handleContainerMouseMove = (e: MouseEvent) => {
    if (!this.isContainerDragging) return;
    const container = this.renderRoot?.querySelector('#prompts-container') as HTMLElement | null;
    if (!container) return;
    e.preventDefault();
    const walk = e.pageX - this.containerDragStartX;
    container.scrollLeft = this.containerDragScrollLeft - walk;
    this.updateScrollButtonsState();
  };

  private handleContainerMouseUp = () => {
    if (!this.isContainerDragging) return;
    this.isContainerDragging = false;
    const container = this.renderRoot?.querySelector('#prompts-container') as HTMLElement | null;
    container?.classList.remove('is-grabbing');
  };

  private updateSettings = throttle(
    async (e: CustomEvent<AppLiveMusicGenerationConfig>) => {
      const newConfig = e.detail;
      this.currentConfig = newConfig;
      if (typeof newConfig.ecoMode === 'boolean' && newConfig.ecoMode !== this.ecoMode) {
        this.setEcoMode(newConfig.ecoMode);
      }
      this._applyAudioSettings(newConfig);
      if (!this.session) return;
      await this.session.setMusicGenerationConfig({
        musicGenerationConfig: this._stripUiEffects(newConfig),
      });
    },
    200,
  );

  private async handleReset() {
    this.stopReconnectionAttempts();
    if (this.isRecording) {
        this.stopRecordingAndSave();
    }
    if (this.isRecordingFx) { // New
        this.stopRecordingFxAndSave();
    }
    if (this.connectionError || !this.session) {
      try {
        await this.connectToSession();
      } catch (e) {
        if (ENABLE_LOGGING) console.warn('Reset connection error:', e);
      }
    }
    this.pauseAudio();
    this.session?.resetContext();
    if (this.settingsController) {
        this.settingsController.resetToDefaults();
        // After reset, settingsController would have emitted 'settings-changed'
        // which calls updateSettings and _applyAudioSettings.
        // So this.currentConfig should be updated automatically.
        // We explicitly get the reset config to ensure _applyAudioSettings uses it.
        const resetConfig = this.settingsController.getAppConfig();
        this.currentConfig = resetConfig;
        this.defaultConfigValues = this.settingsController.getDefaultConfig(); // Update defaultConfigValues too
        this._applyAudioSettings(resetConfig); // Re-apply the reset audio settings
    }
    setTimeout(() => {
        this.setSessionPrompts();
        if (this.playbackState !== 'playing' && this.playbackState !== 'loading') {
            this.loadAudio();
        }
    } , 200);
  }

  private async handleRecordToggle() {
    if (this.isRecording) {
      this.stopRecordingAndSave();
    } else {
      this.isRecording = true;
      this.recordedAudioChunks = [];
      this.toastMessage.show('Recording raw audio started...');
      if (this.recordButton) this.recordButton.recording = true;

      if (this.playbackState === 'stopped' || this.playbackState === 'paused') {
        if (this.connectionError || !this.session) {
            try {
              await this.connectToSession();
              this.setSessionPrompts();
            } catch (e) {
              if (ENABLE_LOGGING) console.warn('Record connection error:', e);
            }
        }
        this.loadAudio();
      }
    }
  }

  private stopRecordingAndSave() {
    if (!this.isRecording && this.recordedAudioChunks.length === 0) return;

    this.isRecording = false;
    if (this.recordButton) this.recordButton.recording = false;

    if (this.recordedAudioChunks.length === 0) {
      this.toastMessage.show('No raw audio data to save.');
      return;
    }

    try {
      let totalLength = 0;
      for (const chunk of this.recordedAudioChunks) {
        totalLength += chunk.length;
      }
      const concatenatedPcm = new Uint8Array(totalLength);
      let offset = 0;
      for (const chunk of this.recordedAudioChunks) {
        concatenatedPcm.set(chunk, offset);
        offset += chunk.length;
      }

      const wavBlob = pcmToWav(concatenatedPcm, 2, this.sampleRate, 16);
      downloadBlob(wavBlob, 'prompt-dj-recording-raw.wav');
      this.toastMessage.show('Raw audio recording saved as WAV.');
    } catch (error) {
      if (ENABLE_LOGGING) console.error('Error saving raw WAV file:', error);
      this.toastMessage.show('Error saving raw recording.');
    } finally {
      this.recordedAudioChunks = [];
    }
  }


  private async handleRecordFxToggle() {
    if (this.isRecordingFx) {
      this.stopRecordingFxAndSave();
    } else {
      // Connect the processor and its destination to the graph right before starting.
      this.fxRecordSilentDestinationNode!.connect(this.audioContext.destination);
      this.effectsChainOutput.connect(this.fxRecordProcessorNode!);
      this.fxRecordProcessorNode!.connect(this.fxRecordSilentDestinationNode!);

      this.isRecordingFx = true;
      this.recordedFxAudioChunks = [];
      this.toastMessage.show('Recording audio with FX started...');
      if (this.recordFxButton) this.recordFxButton.recording = true;

      // Ensure audio context is active and music is playing
      this.audioContext.resume();
      if (this.playbackState === 'stopped' || this.playbackState === 'paused') {
        if (this.connectionError || !this.session) {
          try {
            await this.connectToSession();
            this.setSessionPrompts();
          } catch (e) {
            if (ENABLE_LOGGING) console.warn('Record FX connection error:', e);
          }
        }
        this.loadAudio(); // This will set playbackState to 'loading' then 'playing'
      }
    }
  }

  private stopRecordingFxAndSave() {
    // If we are not in a recording state, do nothing.
    if (!this.isRecordingFx) return;

    // First, disconnect the entire FX recording subgraph from the main graph.
    try {
      this.effectsChainOutput.disconnect(this.fxRecordProcessorNode!);
      this.fxRecordProcessorNode!.disconnect(this.fxRecordSilentDestinationNode!);
      this.fxRecordSilentDestinationNode!.disconnect(this.audioContext.destination);
    } catch (e) {
      if (ENABLE_LOGGING) console.warn('Ignoring error while disconnecting FX recorder:', e);
    }

    this.isRecordingFx = false;
    if (this.recordFxButton) this.recordFxButton.recording = false;

    if (this.recordedFxAudioChunks.length === 0) {
      this.toastMessage.show('No FX audio data to save.');
      return;
    }

    try {
      let totalLength = 0;
      for (const chunk of this.recordedFxAudioChunks) {
        totalLength += chunk.length; // Each chunk is a Float32Array
      }
      const concatenatedFloat32 = new Float32Array(totalLength);
      let offset = 0;
      for (const chunk of this.recordedFxAudioChunks) {
        concatenatedFloat32.set(chunk, offset);
        offset += chunk.length;
      }

      // Convert Float32Array to Int16Array
      const int16Array = new Int16Array(concatenatedFloat32.length);
      for (let i = 0; i < concatenatedFloat32.length; i++) {
        // Clamp values and scale to Int16 range
        const val = Math.max(-1.0, Math.min(1.0, concatenatedFloat32[i]));
        int16Array[i] = val * 32767;
      }

      // Get Uint8Array view of the Int16Array buffer
      const pcmDataUint8 = new Uint8Array(int16Array.buffer);

      // Create WAV blob (2 channels, specified sampleRate, 16 bits per sample)
      const wavBlob = pcmToWav(pcmDataUint8, 2, this.sampleRate, 16);
      downloadBlob(wavBlob, 'prompt-dj-recording-fx.wav');
      this.toastMessage.show('FX audio recording saved as WAV.');
    } catch (error) {
      if (ENABLE_LOGGING) console.error('Error saving FX WAV file:', error);
      this.toastMessage.show('Error saving FX recording.');
    } finally {
      this.recordedFxAudioChunks = [];
    }
  }

  private setMasterVolume(newVolume: number) {
    this.masterVolume = Math.max(0, Math.min(1, newVolume));
    if (this.masterVolume > 0) {
      this.isMuted = false;
    }
  
    if (this.autoVolumeEnabled) {
      this.startAutoVolumeModulation();
    } else {
      const vol = this.isMuted ? 0 : this.masterVolume;
      this.masterVolumeNode?.gain?.setTargetAtTime(vol, this.audioContext?.currentTime || 0, 0.01);
    }

    if (this.vinylGainNode) {
      const vinylVol = (this.isMuted ? 0 : this.masterVolume) * this.vinylVolume;
      this.vinylGainNode.gain.setTargetAtTime(vinylVol, this.audioContext?.currentTime || 0, 0.01);
    }
  }

  private handleVolumeMuteToggle = () => {
    if (this.isMuted || this.masterVolume === 0) {
      this.isMuted = false;
      this.setMasterVolume(this.previousVolumeBeforeMute > 0 ? this.previousVolumeBeforeMute : 1);
    } else {
      this.previousVolumeBeforeMute = this.masterVolume;
      this.isMuted = true;
      this.masterVolumeNode?.gain?.setTargetAtTime(0, this.audioContext?.currentTime || 0, 0.01);
      if (this.vinylGainNode) {
        this.vinylGainNode.gain.setTargetAtTime(0, this.audioContext?.currentTime || 0, 0.01);
      }
    }
  };

  private handleVolumeChange(e: Event) {
    const target = e.target as HTMLInputElement;
    const newVolume = target.valueAsNumber;
    this.setMasterVolume(newVolume);
  }

  private renderVolumeIcon() {
    const speakerOn = svg`<path d="M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z"/>`;
    const speakerMute = svg`<path d="M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3L3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4L9.91 6.09 12 8.18V4z"/>`;

    return html`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor">
      ${!this.isMuted && this.masterVolume > 0 ? speakerOn : speakerMute}
    </svg>`;
  }

  private startBufferCheck() {
    this.stopBufferCheck(); // Ensure no multiple intervals running

    this.bufferCheckInterval = window.setInterval(() => {
      this.checkAudioSilenceAndBuffer();
    }, 200);
  }

  private checkAudioSilenceAndBuffer() {
    if (this.playbackState !== 'playing' || this.isSeamlessRecovering || this.isReconnecting) {
      return;
    }

    const now = Date.now();
    const currentTime = this.audioContext.currentTime;
    const bufferRemaining = this.nextStartTime > 0 ? this.nextStartTime - currentTime : 0;
    const timeSinceLastChunk = this.lastAudioChunkReceivedTimestamp > 0 
      ? (now - this.lastAudioChunkReceivedTimestamp) / 1000 
      : 0;

    // 1. Spectrum Analyser Real Signal Check (Анализатор спектра и амплитуды RMS)
    let rms = 0;
    let maxFrequency = 0;
    if (this.musicAnalyserNode) {
      this.musicAnalyserNode.getFloatTimeDomainData(this.musicTimeDomainData);
      let sumSquares = 0;
      for (let i = 0; i < this.musicTimeDomainData.length; i++) {
        const val = this.musicTimeDomainData[i];
        sumSquares += val * val;
      }
      rms = Math.sqrt(sumSquares / this.musicTimeDomainData.length);

      this.musicAnalyserNode.getByteFrequencyData(this.musicFrequencyData);
      for (let i = 0; i < this.musicFrequencyData.length; i++) {
        if (this.musicFrequencyData[i] > maxFrequency) {
          maxFrequency = this.musicFrequencyData[i];
        }
      }
    }

    const isSignalSilent = rms < 0.003 && maxFrequency < 8; // Physical audio silence detected by analyser!
    
    // Low buffer threshold for early crossfade
    const FADE_THRESHOLD_SECONDS = this.ecoMode ? 2.5 : 1.5;
    const FADE_DURATION_SECONDS = 2.5;

    // If buffer is running low, start graceful crossfade into vinyl crackle BEFORE it drops out
    if (this.stabilizerEnabled && bufferRemaining > 0 && bufferRemaining < FADE_THRESHOLD_SECONDS && !this.isStabilizerFadingOut) {
      this.isStabilizerFadingOut = true;
      this.stabilizerFadeNode.gain.cancelScheduledValues(this.audioContext.currentTime);
      this.stabilizerFadeNode.gain.setValueAtTime(this.stabilizerFadeNode.gain.value, this.audioContext.currentTime);
      this.stabilizerFadeNode.gain.linearRampToValueAtTime(0.0001, this.audioContext.currentTime + FADE_DURATION_SECONDS);

      if (this.silenceFillerEnabled && !this.isVinylPlaying && !this.vinylSourceNode) {
        this._playVinyl(FADE_DURATION_SECONDS, true);
      }
    }

    // Check for actual stalled playback / silence:
    // Conditions for silence detection:
    // A) Audio buffer is fully drained (bufferRemaining <= 0.15s) while timeSinceLastChunk > 2.0s
    // B) AnalyserNode detects physical silence (RMS < 0.003) for consecutive cycles while timeSinceLastChunk > 3.0s
    // C) No audio chunks received for > 5.0 seconds from Gemini Lyria WebSocket
    const bufferExhausted = this.nextStartTime > 0 && bufferRemaining <= 0.15;
    const serverStalled = this.lastAudioChunkReceivedTimestamp > 0 && timeSinceLastChunk > (this.ecoMode ? 5.5 : 4.0);

    if ((bufferExhausted || serverStalled) && isSignalSilent) {
      this.consecutiveSilenceCount++;
    } else if (!isSignalSilent && bufferRemaining > 0.5) {
      this.consecutiveSilenceCount = 0;
    }

    // If silence is confirmed for >= 3 cycles (approx 600ms):
    if (this.consecutiveSilenceCount >= 3) {
      djLog('warn', 'Silence detected by Spectrum Analyser & Buffer Monitor!', {
        rms: rms.toFixed(5),
        maxFrequency,
        bufferRemaining: bufferRemaining.toFixed(2),
        timeSinceLastChunk: timeSinceLastChunk.toFixed(1),
        continuousPlayback: this.continuousPlaybackEnabled,
      });

      this.consecutiveSilenceCount = 0;

      // 1. Immediately ensure vinyl crackle is smoothly playing as the bridge
      if (this.silenceFillerEnabled && !this.isVinylPlaying && !this.vinylSourceNode) {
        this._playVinyl(1.5, true);
      }

      // 2. If continuous playback is enabled, trigger seamless reconnection!
      if (this.continuousPlaybackEnabled) {
        this.triggerSeamlessStreamRecovery('Тишина в аудиопотоке (детектор спектра)');
      } else {
        // If continuous playback disabled, gracefully set loading and auto-restart timer
        this.playbackState = 'loading';
        this.startAutoRestartTimer();
        this.nextStartTime = 0;
      }
    }
  }

  private async triggerSeamlessStreamRecovery(reason: string) {
    if (this.isSeamlessRecovering || this.isReconnecting || this.isCheckingInternet) {
      return;
    }

    this.isSeamlessRecovering = true;
    djLog('warn', `Initiating seamless stream recovery: ${reason}`);

    // Ensure atmospheric vinyl crackle bridge is playing
    if (this.silenceFillerEnabled && !this.isVinylPlaying && !this.vinylSourceNode) {
      this._playVinyl(1.5, true);
    }

    this.toastMessage.show('Атмосферный винил: плавное переподключение потока...', 4000);

    const isOnline = typeof navigator !== 'undefined' && 'onLine' in navigator ? navigator.onLine : true;
    if (!isOnline) {
      this.startInternetCheckLoop();
      return;
    }

    try {
      try {
        this.session?.close();
      } catch (err) {}

      this.nextStartTime = 0;
      this.isStabilizerFadingOut = false;

      await this.connectToSession();

      // Wait for connection to be ready
      await new Promise<void>((resolve, reject) => {
        const timeout = 8000;
        const interval = 100;
        let elapsed = 0;
        const intervalId = setInterval(() => {
          if (!this.connectionError) {
            clearInterval(intervalId);
            resolve();
            return;
          }
          elapsed += interval;
          if (elapsed >= timeout) {
            clearInterval(intervalId);
            reject(new Error("Reconnect confirmation timed out."));
          }
        }, interval);
      });

      await this.setSessionPrompts();
      this.loadAudio();
      djLog('success', 'Seamless recovery complete: waiting for new chunks.');
    } catch (e) {
      djLog('error', 'Seamless recovery encountered error, falling back to InternetCheckLoop:', e);
      this.isSeamlessRecovering = false;
      this.startInternetCheckLoop();
    }
  }

  private stopBufferCheck() {
    if (this.bufferCheckInterval) {
        clearInterval(this.bufferCheckInterval);
        this.bufferCheckInterval = undefined;
    }
  }

  private stopReconnectionAttempts() {
    if (this.reconnectionTimerId) {
      clearTimeout(this.reconnectionTimerId);
      this.reconnectionTimerId = undefined;
    }
    if (this.internetCheckIntervalId) {
      clearInterval(this.internetCheckIntervalId);
      this.internetCheckIntervalId = undefined;
    }
    this.reconnectionAttempt = 0;
    this.isReconnecting = false;
    this.isCheckingInternet = false;
    this.isSeamlessRecovering = false;
  }

  private handleContinuousPlaybackToggle(e: Event) {
    const isChecked = (e.target as HTMLInputElement).checked;
    if (!isChecked) {
      // User is switching OFF continuous mode:
      // Open sleep timer popup so user can choose sleep duration before turning off!
      this.continuousPlaybackEnabled = false;
      this.stopReconnectionAttempts();
      this.isSleepTimerModalOpen = true;
    } else {
      // User is turning continuous mode back ON:
      this.continuousPlaybackEnabled = true;
      this.cancelSleepTimer(false);
      this.toastMessage?.show('♾️ Непрерывный режим включен (таймер сна отключен)');
    }
  }

  private startSleepTimer(minutes: number, fadeOut: boolean = true) {
    this.cancelSleepTimer(false);
    this.sleepTimerInitialMinutes = minutes;
    this.sleepTimerRemainingSeconds = minutes * 60;
    this.sleepTimerFadeEnabled = fadeOut;
    this.isSleepTimerFading = false;
    this.sleepTimerOriginalVolume = this.masterVolume;

    this.sleepTimerIntervalId = window.setInterval(() => {
      if (this.sleepTimerRemainingSeconds !== null && this.sleepTimerRemainingSeconds > 0) {
        this.sleepTimerRemainingSeconds--;

        // Gentle fade-out in the last 45 seconds
        if (this.sleepTimerFadeEnabled && this.sleepTimerRemainingSeconds <= 45 && !this.isSleepTimerFading) {
          this.isSleepTimerFading = true;
          const fadeDuration = Math.max(5, this.sleepTimerRemainingSeconds);
          djLog('info', `Sleep timer: starting gentle fade-out (${fadeDuration}s)`);
          if (this.masterVolumeNode && this.audioContext.state === 'running') {
            this.masterVolumeNode.gain.cancelScheduledValues(this.audioContext.currentTime);
            this.masterVolumeNode.gain.setValueAtTime(this.masterVolumeNode.gain.value, this.audioContext.currentTime);
            this.masterVolumeNode.gain.linearRampToValueAtTime(0.0001, this.audioContext.currentTime + fadeDuration);
          }
        }

        if (this.sleepTimerRemainingSeconds <= 0) {
          this.handleSleepTimerExpired();
        }
      }
    }, 1000);
  }

  private handleSleepTimerExpired() {
    this.cancelSleepTimer(false);
    djLog('info', 'Sleep timer expired: stopping playback.');
    this.stopAudio(true);
    // Restore master volume level for next session
    if (this.masterVolumeNode && this.audioContext.state === 'running') {
      this.masterVolumeNode.gain.setValueAtTime(this.sleepTimerOriginalVolume, this.audioContext.currentTime);
    }
    this.toastMessage?.show('🌙 Таймер сна завершен. Музыка остановлена. Спокойной ночи! 😴', 6000);
  }

  private cancelSleepTimer(showToast = true) {
    if (this.sleepTimerIntervalId) {
      clearInterval(this.sleepTimerIntervalId);
      this.sleepTimerIntervalId = undefined;
    }
    if (this.isSleepTimerFading && this.masterVolumeNode && this.audioContext.state === 'running') {
      this.masterVolumeNode.gain.cancelScheduledValues(this.audioContext.currentTime);
      this.masterVolumeNode.gain.setValueAtTime(this.sleepTimerOriginalVolume, this.audioContext.currentTime);
    }
    this.isSleepTimerFading = false;
    this.sleepTimerRemainingSeconds = null;
    if (showToast) {
      this.toastMessage?.show('Таймер сна отменен');
    }
  }

  private extendSleepTimer(additionalMinutes: number) {
    if (this.sleepTimerRemainingSeconds !== null) {
      this.sleepTimerRemainingSeconds += additionalMinutes * 60;
      if (this.isSleepTimerFading && this.masterVolumeNode && this.audioContext.state === 'running') {
        this.masterVolumeNode.gain.cancelScheduledValues(this.audioContext.currentTime);
        this.masterVolumeNode.gain.setValueAtTime(this.sleepTimerOriginalVolume, this.audioContext.currentTime);
        this.isSleepTimerFading = false;
      }
      this.toastMessage?.show(`Таймер сна продлен на +${additionalMinutes} мин`);
    }
  }

  private formatSleepTimer(seconds: number): string {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
  }

  private handleSleepTimerStarted(e: CustomEvent<{ minutes: number; fadeOut: boolean }>) {
    const { minutes, fadeOut } = e.detail;
    this.continuousPlaybackEnabled = false;
    this.startSleepTimer(minutes, fadeOut);
    this.isSleepTimerModalOpen = false;
    this.toastMessage?.show(`🌙 Таймер сна установлен на ${minutes} мин. Приятного отдыха!`, 4000);
  }

  private handleSleepTimerDisableNoTimer() {
    this.continuousPlaybackEnabled = false;
    this.cancelSleepTimer(false);
    this.isSleepTimerModalOpen = false;
    this.toastMessage?.show('Непрерывный режим выключен (без таймера)');
  }

  private handleSleepTimerStopNow() {
    this.continuousPlaybackEnabled = false;
    this.cancelSleepTimer(false);
    this.stopAudio(true);
    this.isSleepTimerModalOpen = false;
    this.toastMessage?.show('Воспроизведение остановлено');
  }

  private handleSleepTimerClosed() {
    this.isSleepTimerModalOpen = false;
    // If no sleep timer is running, revert continuousPlaybackEnabled to true
    if (this.sleepTimerRemainingSeconds === null) {
      this.continuousPlaybackEnabled = true;
    }
  }
  
  private startInternetCheckLoop() {
    if (this.isCheckingInternet) return;
    
    this.isCheckingInternet = true;
    this.playbackState = 'loading'; // Show spinner while checking
    // Do NOT start the 32-second auto-restart timer here.
    // The internet check loop is its own recovery mechanism.
  
    const checkAndReconnect = async () => {
      const hasInternet = await checkInternetConnection();
  
      if (hasInternet) {
        if (ENABLE_LOGGING) console.log('Internet connection detected. Attempting to reconnect session.');
        this.toastMessage.show('Reconnecting to music service...');
        this.stopReconnectionAttempts(); // Stops this interval via isCheckingInternet=false
        this.attemptReconnection();
      } else {
        if (ENABLE_LOGGING) console.log('No internet connection. Will check again in 5s.');
        this.toastMessage.show('Нет подключения к Интернету. Проверяем...', 6000);
      }
    };
  
    // Initial check
    checkAndReconnect();
  
    // Set up polling interval
    this.internetCheckIntervalId = window.setInterval(checkAndReconnect, 5000);
  }

  private async attemptReconnection() {
    if (this.isReconnecting) return;
    this.isReconnecting = true;
  
    if (this.playbackState === 'stopped' || this.playbackState === 'paused') {
      this.stopReconnectionAttempts();
      return;
    }
  
    try {
      this.session?.close();
      await this.connectToSession();
  
      await new Promise<void>((resolve, reject) => {
        const timeout = 10000;
        const checkInterval = 100;
        let elapsed = 0;
  
        const intervalId = setInterval(() => {
          if (!this.connectionError) {
            clearInterval(intervalId);
            resolve();
            return;
          }
          elapsed += checkInterval;
          if (elapsed >= timeout) {
            clearInterval(intervalId);
            this.connectionError = true;
            reject(new Error("Reconnect confirmation timed out."));
          }
        }, checkInterval);
      });
  
      this.toastMessage.show('Reconnected successfully!');
      this.reconnectionAttempt = 0;
      this.isReconnecting = false;
  
      await this.setSessionPrompts();
      this.loadAudio();
    } catch (e) {
      if (ENABLE_LOGGING) console.error('Reconnect attempt failed:', e);
      this.isReconnecting = false;
      this.handleConnectionError();
    }
  }

  private startAutoRestartTimer() {
    this.stopAutoRestartTimer(); // Ensure no duplicates

    const RESTART_SECONDS = 32;
    this.autoRestartCountdown = RESTART_SECONDS;

    this.autoRestartCountdownIntervalId = window.setInterval(() => {
        if (this.autoRestartCountdown !== null && this.autoRestartCountdown > 0) {
            this.autoRestartCountdown--;
        } else if (this.autoRestartCountdown !== null) { // at 0 or less
            this.stopAutoRestartTimer(); // Stop this interval
        }
    }, 1000);

    this.autoRestartTimerId = window.setTimeout(() => {
        this.performAutoRestart();
    }, RESTART_SECONDS * 1000);
  }

  private stopAutoRestartTimer() {
    if (this.autoRestartTimerId) {
        clearTimeout(this.autoRestartTimerId);
        this.autoRestartTimerId = undefined;
    }
    if (this.autoRestartCountdownIntervalId) {
        clearInterval(this.autoRestartCountdownIntervalId);
        this.autoRestartCountdownIntervalId = undefined;
    }
    this.autoRestartCountdown = null;
  }

  private async performAutoRestart() {
    if (this.playbackState === 'loading') {
        if (ENABLE_LOGGING) console.log(`Auto-restarting playback due to being stuck in loading state.`);
        this.toastMessage.show('Автоматический перезапуск воспроизведения...', 2000);

        // Stop all current audio and state, this is the first part of the "double tap"
        this.stopAudio(true);

        // After a short delay, perform a full reconnect and restart.
        setTimeout(async () => {
            // Ensure the user hasn't manually changed the state to 'paused' etc. in the meantime.
            if (this.playbackState === 'stopped') {
                try {
                    if (ENABLE_LOGGING) console.log('Auto-restart: Re-establishing session...');
                    // Being stuck in loading usually means the session is unresponsive.
                    // It's safer to close the old one and create a new one.
                    this.session?.close();
                    await this.connectToSession();
                    // This await is now meaningful because of the throttle fix.
                    await this.setSessionPrompts();
                    
                    // Now that we have a fresh session, load the audio.
                    this.loadAudio();
                } catch (e) {
                    if (ENABLE_LOGGING) console.error('Auto-restart failed during reconnection:', e);
                    this.toastMessage.show('Автоматический перезапуск не удался. Пожалуйста, попробуйте вручную.', 4000);
                    // Put the app back into a definitive stopped state if reconnect fails.
                    this.stopAudio(true);
                }
            }
        }, 250);
    }
  }

  private _handleOpenPresetManager() {
    this.isPresetManagerOpen = true;
  }

  private _handleClosePresetManager() {
    this.isPresetManagerOpen = false;
  }

  private _handleSavePresetRequest(e: CustomEvent<{ name: string }>) {
    if (!this.settingsController) {
        this.toastMessage.show('Error: Settings controller not available.');
        return;
    }
    const newPreset: Preset = {
      id: `preset-${Date.now()}`,
      name: e.detail.name,
      prompts: Array.from(this.prompts.values()).map(p => ({...p})), // Deep copy prompts
      settings: {
        ...this.currentConfig,
        multiBandEqGains: this.currentConfig.multiBandEqGains ? { ...this.currentConfig.multiBandEqGains } : undefined,
      },
      autoDensity: this.settingsController.autoDensity,
      autoBrightness: this.settingsController.autoBrightness,
    };

    this.presets.set(newPreset.id, newPreset);
    this.presets = new Map(this.presets); // Trigger Lit update
    setStoredPresets(this.presets);
    this.toastMessage.show(`Preset '${newPreset.name}' saved.`);
    if (this.presetManagerModal) this.presetManagerModal.requestUpdate(); // Ensure modal list updates
  }

  private async _handleLoadPresetRequest(e: CustomEvent<{ presetId: string }>) {
    const preset = this.presets.get(e.detail.presetId);
    if (preset && this.settingsController) {
      // Create new Maps/Arrays to avoid direct mutation issues and ensure reactivity
      this.prompts = new Map(preset.prompts.map(p => [p.promptId, {...p}]));

      // Update settings controller first
      this.settingsController.setAppConfig({ ...preset.settings });
      this.settingsController.autoDensity = preset.autoDensity;
      this.settingsController.autoBrightness = preset.autoBrightness;
      
      // Crucially, update currentConfig in PromptDJ and apply audio settings
      this.currentConfig = this.settingsController.getAppConfig();
      // Also update defaultConfigValues in case _applyAudioSettings relies on it for defaults not present in currentConfig (though less likely with full preset)
      this.defaultConfigValues = this.settingsController.getDefaultConfig();
      this._applyAudioSettings(this.currentConfig); // Apply new audio settings
      // The settings-changed event will also fire from setAppConfig, potentially calling updateSettings again.
      // Ensure this doesn't cause issues, or streamline if necessary.
      // For now, direct application after setting controller ensures audio settings match loaded preset.

      // Ensure UI updates for prompts
      this.requestUpdate('prompts');
      await this.updateComplete; // Wait for prompt controllers to re-render

      await this.setSessionPrompts(); // Update Lyria session with new prompts

      this.isPresetManagerOpen = false;
      this.toastMessage.show(`Preset '${preset.name}' loaded.`);
    } else {
      this.toastMessage.show('Error loading preset.');
    }
  }

  private _handleDeletePresetRequest(e: CustomEvent<{ presetId: string }>) {
    const presetToDelete = this.presets.get(e.detail.presetId);
    if (presetToDelete) {
      this.presetIdToDelete = presetToDelete.id;
      this.presetNameToDelete = presetToDelete.name;
      this.isConfirmDeleteModalOpen = true;
    }
  }

  private _handleExportPresetRequest(e: CustomEvent<{ presetId: string }>) {
    const preset = this.presets.get(e.detail.presetId);
    if (preset) {
        try {
            const presetJson = JSON.stringify(preset, null, 2);
            const blob = new Blob([presetJson], {type: 'application/json'});
            // Sanitize preset name for use in filename
            const filename = `${preset.name.replace(/[^a-z0-9]/gi, '_').toLowerCase() || 'preset'}.json`;
            downloadBlob(blob, filename);
            this.toastMessage.show(`Preset '${preset.name}' exported.`);
        } catch (error) {
            if (ENABLE_LOGGING) console.error('Error exporting preset:', error);
            this.toastMessage.show('Error exporting preset.');
        }
    } else {
        this.toastMessage.show('Could not find preset to export.');
    }
  }

  private _isValidPreset(obj: any): obj is Preset {
    return obj && typeof obj.id === 'string' &&
           typeof obj.name === 'string' &&
           Array.isArray(obj.prompts) &&
           typeof obj.settings === 'object' && obj.settings !== null &&
           typeof obj.autoDensity === 'boolean' &&
           typeof obj.autoBrightness === 'boolean' &&
           obj.prompts.every((p: any) => this._isValidPrompt(p));
  }

  private _isValidPrompt(obj: any): obj is Prompt {
    return obj && typeof obj.promptId === 'string' &&
            typeof obj.color === 'string' &&
            typeof obj.text === 'string' &&
            typeof obj.weight === 'number' &&
            (obj.locked === undefined || typeof obj.locked === 'boolean');
  }


  private _handleImportPresetsRequest(e: CustomEvent<{ presetsData: Preset | Preset[] }>) {
    const { presetsData } = e.detail;
    let importedCount = 0;
    let errorCount = 0;

    const processPreset = (presetToImport: any) => {
        if (this._isValidPreset(presetToImport)) {
            // Ensure ID is unique or handle as needed. For now, overwrite if ID exists.
            // If ID is missing (though it shouldn't be from own exports), create one.
            if (!presetToImport.id) {
                presetToImport.id = `preset-${Date.now()}-${Math.random().toString(36).substring(2,7)}`;
            }
            this.presets.set(presetToImport.id, presetToImport);
            importedCount++;
        } else {
            if (ENABLE_LOGGING) console.warn('Invalid preset object in imported file:', presetToImport);
            errorCount++;
        }
    };

    if (Array.isArray(presetsData)) {
        presetsData.forEach(processPreset);
    } else if (typeof presetsData === 'object' && presetsData !== null) {
        processPreset(presetsData);
    } else {
        this.toastMessage.show('Invalid preset file format. Expected a preset object or an array of presets.');
        return;
    }

    if (importedCount > 0) {
        this.presets = new Map(this.presets); // Trigger update
        setStoredPresets(this.presets);
        this.toastMessage.show(`${importedCount} preset(s) imported successfully.`);
        if (this.presetManagerModal) this.presetManagerModal.requestUpdate();
    }
    if (errorCount > 0) {
        this.toastMessage.show(`${errorCount} invalid preset object(s) found in the file and were skipped.`, 5000);
    }
    if (importedCount === 0 && errorCount === 0) {
        this.toastMessage.show('No valid presets found in the file.');
    }
  }
  
  private _handlePresetImportError(e: CustomEvent<{ message: string }>) {
    this.toastMessage.show(`Import Error: ${e.detail.message}`, 5000);
  }


  private _confirmDeletePreset() {
    if (this.presetIdToDelete) {
      const presetName = this.presets.get(this.presetIdToDelete)?.name || 'Unknown Preset';
      this.presets.delete(this.presetIdToDelete);
      this.presets = new Map(this.presets); // Trigger Lit update
      setStoredPresets(this.presets);
      this.toastMessage.show(`Preset '${presetName}' deleted.`);
      if (this.presetManagerModal) this.presetManagerModal.requestUpdate();
    }
    this._closeConfirmDeleteModal();
  }

  private _closeConfirmDeleteModal() {
    this.isConfirmDeleteModalOpen = false;
    this.presetIdToDelete = null;
    this.presetNameToDelete = null;
  }

  private handleAutoVolumeSettingChanged(e: CustomEvent<{key: string, value: number | boolean}>) {
      const { key, value } = e.detail;

      if (key === 'toggle') {
          this.autoVolumeEnabled = value as boolean;
          if (this.autoVolumeEnabled) {
              // Connect the LFO modulator to the gain parameter
              this.autoVolumeLFOGain.connect(this.masterVolumeNode.gain);
              this.startAutoVolumeModulation();
          } else {
              this.stopAutoVolumeModulation(); // This will disconnect and ramp back to normal
          }
      } else {
          if (key === 'frequency') {
              if (typeof value === 'number' && value > 0) this.autoVolumeFrequencyHz = value;
              else this.autoVolumeFrequencyHz = 0;
          } else if (key === 'interval') {
              if (typeof value === 'number' && value > 0) this.autoVolumeFrequencyHz = 1 / (value * 60);
              else this.autoVolumeFrequencyHz = 0;
          } else if (key === 'min-level') {
              // Allow 0 for min level
              if (typeof value === 'number' && !isNaN(value)) this.autoVolumeMinLevelPercent = value;
          }
          // If the feature is already active, restart the modulation with new settings
          if (this.autoVolumeEnabled) {
              this.startAutoVolumeModulation();
          }
          this.requestUpdate(); // To update the calculated displays
      }
  }


  private startAutoVolumeModulation() {
    // This function assumes the LFO is connected and running.
    // It only updates the parameters for the sinusoidal modulation.
    if (!this.autoVolumeEnabled) return;

    const frequency = this.autoVolumeFrequencyHz;
    if (frequency <= 0) {
      // If settings become invalid, turn off the effect gracefully.
      this.stopAutoVolumeModulation();
      return;
    }

    const maxGain = this.masterVolume;
    const minGain = maxGain * (this.autoVolumeMinLevelPercent / 100);
    
    // The sine wave from the LFO oscillates between -1 and 1.
    // We need to scale and offset it to fit the [minGain, maxGain] range.
    // The amplitude of our modulation is half the range.
    const amplitude = (maxGain - minGain) / 2;
    // The offset is the center of the range.
    const offset = (maxGain + minGain) / 2;

    const now = this.audioContext.currentTime;
    const rampTime = 0.5; // Smoothly transition to new modulation settings

    // Update the LFO parameters.
    this.autoVolumeLFO.frequency.setTargetAtTime(frequency, now, 0.1);
    this.autoVolumeLFOGain.gain.setTargetAtTime(amplitude, now, rampTime);
    
    // The master volume's gain now becomes the center point (offset) of the modulation.
    this.masterVolumeNode.gain.setTargetAtTime(offset, now, rampTime);
  }

  private stopAutoVolumeModulation(rampBack = true) {
    // Disconnect the LFO modulator from the gain parameter
    try {
        this.autoVolumeLFOGain.disconnect(this.masterVolumeNode.gain);
    } catch (e) {
        // It's safe to ignore errors here, it might already be disconnected.
    }

    const now = this.audioContext.currentTime;
    this.masterVolumeNode.gain.cancelScheduledValues(now);

    if (rampBack) {
      // Ramp gain back to the target master volume smoothly from its current modulated value.
      this.masterVolumeNode.gain.setTargetAtTime(this.masterVolume, now, 0.5);
    }
  }

  private async handleApplyMicSync(e: CustomEvent<{ bpm: number; scale: Scale; scaleLabel: string }>) {
    const { bpm, scale, scaleLabel } = e.detail;
    this.currentBpm = bpm;
    this.currentScale = scale;

    if (this.settingsController) {
      const cfg = this.settingsController.getAppConfig();
      cfg.bpm = bpm;
      cfg.scale = scale;
      this.settingsController.setAppConfig(cfg);
    }

    this.currentConfig = {
      ...this.currentConfig,
      bpm,
      scale,
    };

    if (this.session) {
      try {
        const cleanConfig = this._stripUiEffects(this.currentConfig);
        await this.session.setMusicGenerationConfig({ musicGenerationConfig: cleanConfig });
        this.toastMessage.show(`Ритм установлен: ${bpm} BPM (${scaleLabel})`);
      } catch (err: any) {
        console.warn('Could not apply mic sync to session:', err);
      }
    } else {
      this.toastMessage.show(`Ритм установлен: ${bpm} BPM (${scaleLabel}). Нажмите Play!`);
    }
  }

  // ===== Breathing Meditation Rhythm & Custom Audio Guide =====

  private _setupBreathEngine() {
    this.breathEngine = new BreathEngine(
      this.audioContext,
      this.breathGainNode,
      this.breathFilterNode,
      this.audioContext.destination,
      this.breathConfig,
      {
        onSnapshot: (snap) => {
          const nowMs = performance.now();
          const phaseChanged = snap.phase !== this.lastBreathUiPhase;
          const minInterval = (this.isBreathModalOpen || this.isBreathMinimized) ? 45 : 220;
          if (!snap.running || phaseChanged || nowMs - this.lastBreathUiRenderMs >= minInterval) {
            this.lastBreathUiRenderMs = nowMs;
            this.lastBreathUiPhase = snap.phase;
            this.breathSnapshot = snap;
          }
        },
        onPhaseChange: (phase, duration) => {
          this._handleBreathPhaseChange(phase, duration);
        },
      },
    );
    this.breathSnapshot = this.breathEngine.getSnapshot();

    this.breathMicDetector = new BreathMicDetector(this.audioContext, {
      onSnapshot: (snap) => {
        if (snap.active && snap.mode === 'live' && !snap.calibrating) {
          this.breathEngine?.setExternalEnvelope('wave', snap.breathWaveLevel);
        } else if (!snap.active) {
          if (!this.audioGuideState.isPlaying || this.audioGuideState.followMode === 'off') {
            this.breathEngine?.setExternalEnvelope('off', null);
          }
        }

        const nowMs = performance.now();
        const phaseChanged = snap.phase !== this.lastMicPhase;
        const minInterval = (this.isBreathModalOpen || this.isBreathMinimized) ? 50 : 220;
        if (
          !snap.active ||
          phaseChanged ||
          Boolean(snap.error) ||
          nowMs - this.lastMicUiRenderMs >= minInterval
        ) {
          this.lastMicUiRenderMs = nowMs;
          this.lastMicPhase = snap.phase;
          this.micBreathState = snap;
          this.syncBreathAppliedTelemetry();
        }
      },
      onMeasureComplete: (result) => {
        if (this.breathMicDetector) {
          this.micBreathState = this.breathMicDetector.getSnapshot();
        }
        if (!this.audioGuideState.isPlaying || this.audioGuideState.followMode === 'off') {
          this.breathEngine?.setExternalEnvelope('off', null);
        }
        if (result.inhale !== null && result.exhale !== null) {
          this.breathConfig = {
            ...this.breathConfig,
            inhale: result.inhale,
            holdIn: 0,
            exhale: result.exhale,
            holdOut: result.pause && result.pause >= 1.5 ? result.pause : 0,
          };
          saveStoredBreathConfig(this.breathConfig);
          this.breathEngine?.setConfig(this.breathConfig);
          if (this.breathConfig.autoSyncBpm) {
            const aligned = computeAlignedBreathBpm(
              this.breathConfig.inhale,
              this.breathConfig.holdIn,
              this.breathConfig.exhale,
              this.breathConfig.holdOut,
            );
            if (aligned !== this.currentBpm) {
              this._applyBreathBpm(aligned, false);
            }
          }
          if (this.playbackState === 'playing') {
            this.breathEngine?.start();
          } else if (this.breathEngine) {
            this.breathSnapshot = this.breathEngine.getSnapshot();
          }
          const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
          this.toastMessage.show(
            `Замер завершён: ${fmt(result.inhale)}·${fmt(result.exhale)} с (микрофон выключен)`,
          );
        } else {
          this.toastMessage.show(
            'Вдохи не распознаны — попробуйте ближе к микрофону или кнопки вручную',
          );
        }
      },
    });
  }

  private syncBreathAppliedTelemetry() {
    if (!this.breathEngine || this.breathSnapshot.running) return;
    const mod = this.breathEngine.getAppliedModulation();
    if (
      this.breathSnapshot.appliedGainPercent !== mod.gainPercent ||
      this.breathSnapshot.appliedFilterHz !== mod.filterHz
    ) {
      this.breathSnapshot = {
        ...this.breathSnapshot,
        appliedGainPercent: mod.gainPercent,
        appliedFilterHz: mod.filterHz,
      };
    }
  }

  private openBreathModal() {
    this.isBreathMinimized = false;
    this.isBreathModalOpen = true;
    this.breathMicDetector?.refreshDevices().then(() => {
      if (this.breathMicDetector) {
        this.micBreathState = this.breathMicDetector.getSnapshot();
      }
    }).catch(() => {});
  }

  private minimizeBreathModal() {
    this.isBreathModalOpen = false;
    this.isBreathMinimized = true;
  }

  private dismissBreathMiniDock() {
    this.isBreathMinimized = false;
  }

  private formatBreathFreq(hz: number): string {
    return hz >= 1000 ? `${(hz / 1000).toFixed(1)} кГц` : `${Math.round(hz)} Гц`;
  }

  private async _handleBreathPhaseChange(phase: BreathPhase, duration: number) {
    if (
      !this.breathConfig.lyriaPhaseModulation ||
      duration < 4 ||
      !this.session ||
      (this.session as any).conn?.readyState !== 1 ||
      this.playbackState !== 'playing'
    ) {
      return;
    }
    if (phase !== 'inhale' && phase !== 'exhale') return;
    try {
      const base = this._stripUiEffects(this.currentConfig);
      const nextBrightness = phase === 'inhale' ? 0.68 : 0.3;
      const nextDensity = phase === 'inhale' ? 0.56 : 0.34;
      await this.session.setMusicGenerationConfig({
        musicGenerationConfig: {
          ...base,
          brightness: nextBrightness,
          density: nextDensity,
        },
      });
    } catch {
      // Ignore transient phase modulation errors so playback stays uninterrupted
    }
  }

  private handleBreathConfigChanged(e: CustomEvent<BreathConfig>) {
    this.breathConfig = { ...e.detail };
    saveStoredBreathConfig(this.breathConfig);
    this.breathEngine?.setConfig(this.breathConfig);
    if (!this.breathSnapshot.running && this.breathEngine) {
      this.breathSnapshot = this.breathEngine.getSnapshot();
    }
  }

  private handleBreathToggle() {
    if (!this.breathEngine) return;
    if (this.breathEngine.isActive()) {
      this.breathEngine.stop();
      // Restore user's base brightness/density if Lyria phase modulation was enabled
      if (this.breathConfig.lyriaPhaseModulation && this.session && (this.session as any).conn?.readyState === 1) {
        const cleanConfig = this._stripUiEffects(this.currentConfig);
        this.session.setMusicGenerationConfig({ musicGenerationConfig: cleanConfig }).catch(() => {});
      }
      this.toastMessage.show('Ритм дыхания остановлен');
    } else {
      if (this.audioContext.state === 'suspended') {
        this.audioContext.resume().catch(() => {});
      }
      if (this.breathMicDetector?.getSnapshot().active) {
        this.breathMicDetector.stop(true);
      }
      this.breathEngine.start();
      if (this.breathConfig.autoSyncBpm) {
        const aligned = computeAlignedBreathBpm(
          this.breathConfig.inhale,
          this.breathConfig.holdIn,
          this.breathConfig.exhale,
          this.breathConfig.holdOut,
        );
        if (aligned !== this.currentBpm) {
          this._applyBreathBpm(aligned, false);
        }
      }
      const c = this.breathConfig;
      const label =
        c.holdIn > 0 || c.holdOut > 0
          ? `${c.inhale}·${c.holdIn}·${c.exhale}${c.holdOut > 0 ? `·${c.holdOut}` : ''}`
          : `${c.inhale}·${c.exhale}`;
      this.toastMessage.show(`Дыхание запущено (${label} с)`);
    }
  }

  private async handleBreathMicStart(e: CustomEvent<{ mode: 'measure' | 'live' }>) {
    if (!this.breathMicDetector) return;
    if (this.audioGuideState.isRecording) {
      this.handleAudioGuideRecordCancel();
    }
    if (this.breathEngine?.isActive()) {
      this.breathEngine.stop();
    }
    if (e.detail.mode === 'live' && this.audioGuideState.isPlaying && this.audioGuideState.followMode !== 'off') {
      this.audioGuideState = { ...this.audioGuideState, followMode: 'off' };
    }
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume().catch(() => {});
    }
    const ok = await this.breathMicDetector.start({ mode: e.detail.mode });
    this.micBreathState = this.breathMicDetector.getSnapshot();
    if (ok) {
      this.toastMessage.show(
        e.detail.mode === 'measure'
          ? 'Замер дыхания запущен — дышите спокойно'
          : 'Постоянный контроль дыхания по микрофону включён',
      );
    }
  }

  private handleBreathMicStop() {
    this.breathMicDetector?.stop(true);
    if (this.breathMicDetector) {
      this.micBreathState = this.breathMicDetector.getSnapshot();
    }
    if (!this.audioGuideState.isPlaying || this.audioGuideState.followMode === 'off') {
      this.breathEngine?.setExternalEnvelope('off', null);
      this.syncBreathAppliedTelemetry();
    }
    this.toastMessage.show('Контроль дыхания по микрофону остановлен');
  }

  private handleBreathMicFinishMeasure() {
    this.breathMicDetector?.finishMeasurementNow();
  }

  private handleBreathMicRecalibrate() {
    this.breathMicDetector?.recalibrate();
    if (this.breathMicDetector) {
      this.micBreathState = this.breathMicDetector.getSnapshot();
    }
  }

  private handleBreathMicMark(e: CustomEvent<{ phase: 'inhale' | 'exhale' }>) {
    this.breathMicDetector?.markPhase(e.detail.phase);
    if (this.breathMicDetector) {
      this.micBreathState = this.breathMicDetector.getSnapshot();
    }
  }

  private handleBreathMicSettings(
    e: CustomEvent<{
      measureDurationSec?: number;
      sensitivity?: number;
      speakerEchoMode?: boolean;
      selectedDeviceId?: string;
    }>,
  ) {
    if (!this.breathMicDetector) return;
    const prevSnap = this.breathMicDetector.getSnapshot();
    const needsRestart =
      prevSnap.active &&
      (e.detail.selectedDeviceId !== undefined || e.detail.speakerEchoMode !== undefined);
    this.breathMicDetector.updateSettings(e.detail);
    this.micBreathState = this.breathMicDetector.getSnapshot();
    if (needsRestart && (prevSnap.mode === 'measure' || prevSnap.mode === 'live')) {
      this.breathMicDetector.start({ mode: prevSnap.mode }).then(() => {
        if (this.breathMicDetector) {
          this.micBreathState = this.breathMicDetector.getSnapshot();
        }
      });
    }
  }

  private async _applyBreathBpm(bpm: number, showToast = true) {
    const safeBpm = Math.max(60, Math.min(200, Math.round(bpm)));
    this.currentBpm = safeBpm;
    if (this.settingsController) {
      const cfg = this.settingsController.getAppConfig();
      cfg.bpm = safeBpm;
      this.settingsController.setAppConfig(cfg);
    }
    this.currentConfig = { ...this.currentConfig, bpm: safeBpm };
    if (this.session && (this.session as any).conn?.readyState === 1) {
      try {
        const cleanConfig = this._stripUiEffects(this.currentConfig);
        await this.session.setMusicGenerationConfig({ musicGenerationConfig: cleanConfig });
        if (showToast) {
          this.toastMessage.show(`Темп музыки установлен: ${safeBpm} BPM`);
        }
      } catch (err) {
        djLog('warn', 'Could not apply breath BPM to session:', err);
      }
    } else if (showToast) {
      this.toastMessage.show(`Темп установлен: ${safeBpm} BPM (применится при Play)`);
    }
  }

  private handleBreathSavePreset(
    e: CustomEvent<{ name: string; subtitle: string; inhale: number; holdIn: number; exhale: number; holdOut: number }>,
  ) {
    const d = e.detail;
    const preset: BreathPreset = {
      id: `breath-${Date.now()}`,
      name: d.name,
      subtitle: d.subtitle,
      inhale: d.inhale,
      holdIn: d.holdIn,
      exhale: d.exhale,
      holdOut: d.holdOut,
      custom: true,
    };
    this.customBreathPresets = [...this.customBreathPresets, preset];
    saveCustomBreathPresets(this.customBreathPresets);
    this.toastMessage.show(`Ритм «${preset.subtitle}» (${preset.name}) сохранён`);
  }

  private handleBreathDeletePreset(e: CustomEvent<{ id: string }>) {
    this.customBreathPresets = this.customBreathPresets.filter((p) => p.id !== e.detail.id);
    saveCustomBreathPresets(this.customBreathPresets);
  }

  private async handleAudioGuideUpload(e: CustomEvent<{ file: File }>) {
    const file = e.detail.file;
    if (!file) return;

    const MAX_BYTES = 100 * 1024 * 1024; // 100 MB safety guard
    if (file.size > MAX_BYTES) {
      this.audioGuideState = {
        ...this.audioGuideState,
        error: 'Файл слишком большой (максимум 100 МБ).',
      };
      return;
    }

    this._stopAudioGuidePlayback(true);
    this.audioGuideBuffer = null;
    this.audioGuideState = {
      ...this.audioGuideState,
      fileName: file.name,
      isDecoding: true,
      error: null,
      isPlaying: false,
      currentTime: 0,
      duration: 0,
      analysis: null,
    };

    try {
      const arrayBuffer = await file.arrayBuffer();
      const decoded = await this.audioContext.decodeAudioData(arrayBuffer.slice(0));
      const analysis = analyzeAudioRhythm(decoded);

      this.audioGuideBuffer = decoded;
      this.audioGuideOffsetSec = 0;
      this.audioGuideState = {
        ...this.audioGuideState,
        fileName: file.name,
        isDecoding: false,
        error: null,
        duration: decoded.duration,
        currentTime: 0,
        analysis,
        canDownloadRecording: false,
      };
      this.toastMessage.show(
        analysis.detectedBpm
          ? `Загружено: ${file.name} (~${analysis.detectedBpm} BPM)`
          : `Загружено: ${file.name}`,
      );
    } catch (err) {
      djLog('error', 'Failed to decode uploaded audio guide:', err);
      this.audioGuideBuffer = null;
      this.audioGuideState = {
        ...this.audioGuideState,
        fileName: null,
        isDecoding: false,
        error: 'Не удалось прочитать аудиофайл. Попробуйте MP3, WAV, M4A, OGG или WebM.',
        duration: 0,
        currentTime: 0,
        analysis: null,
        canDownloadRecording: false,
      };
    }
  }

  private async handleAudioGuideRecordStart() {
    if (this.audioGuideState.isRecording) return;
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function' ||
      typeof MediaRecorder === 'undefined'
    ) {
      this.audioGuideState = {
        ...this.audioGuideState,
        error: 'Запись с микрофона не поддерживается в этом браузере. Загрузите готовый аудиофайл.',
      };
      return;
    }

    // Stop active mic breath detector so microphone stream isn't contended
    if (this.breathMicDetector?.getSnapshot().active) {
      this.breathMicDetector.stop(true);
    }
    // Pause active audio guide so the microphone captures a clean take
    if (this.audioGuideState.isPlaying) {
      this._pauseAudioGuidePlayback();
    }
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume().catch(() => {});
    }

    this.dictaphoneCancelFlag = false;
    this.dictaphoneChunks = [];

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      this.dictaphoneStream = stream;

      const preferredTypes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
      ];
      const mimeType =
        typeof MediaRecorder.isTypeSupported === 'function'
          ? preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || ''
          : '';

      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      this.dictaphoneRecorder = recorder;

      // Live mic level meter
      const micSource = this.audioContext.createMediaStreamSource(stream);
      const analyser = this.audioContext.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.55;
      micSource.connect(analyser);
      this.dictaphoneMicSource = micSource;
      this.dictaphoneAnalyser = analyser;

      recorder.ondataavailable = (ev: BlobEvent) => {
        if (ev.data && ev.data.size > 0) {
          this.dictaphoneChunks.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        const wasCancelled = this.dictaphoneCancelFlag;
        const recordedMime = recorder.mimeType || mimeType || 'audio/webm';
        const chunks = this.dictaphoneChunks.slice();
        this._cleanupDictaphone();

        if (wasCancelled || chunks.length === 0) {
          this.audioGuideState = {
            ...this.audioGuideState,
            isRecording: false,
            recordingSeconds: 0,
            recordingLevel: 0,
          };
          return;
        }

        const blob = new Blob(chunks, { type: recordedMime });
        const timeTag = new Date().toTimeString().slice(0, 5).replace(':', '-');
        const label = `Диктофон ${timeTag}.wav`;

        this.audioGuideState = {
          ...this.audioGuideState,
          isRecording: false,
          recordingSeconds: 0,
          recordingLevel: 0,
          isDecoding: true,
          error: null,
          fileName: label,
        };

        try {
          const arrayBuffer = await blob.arrayBuffer();
          const decoded = await this.audioContext.decodeAudioData(arrayBuffer.slice(0));
          const analysis = analyzeAudioRhythm(decoded);

          this._stopAudioGuidePlayback(true);
          this.audioGuideBuffer = decoded;
          this.audioGuideOffsetSec = 0;
          this.audioGuideState = {
            ...this.audioGuideState,
            fileName: label,
            isDecoding: false,
            error: null,
            isPlaying: false,
            currentTime: 0,
            duration: decoded.duration,
            analysis,
            canDownloadRecording: true,
          };
          this.toastMessage.show(
            analysis.detectedBpm
              ? `Запись готова (${Math.round(decoded.duration)} с, ~${analysis.detectedBpm} BPM)`
              : `Запись готова (${Math.round(decoded.duration)} с)`,
          );
        } catch (decodeErr) {
          djLog('error', 'Failed to decode dictaphone recording:', decodeErr);
          this.audioGuideState = {
            ...this.audioGuideState,
            fileName: null,
            isDecoding: false,
            error: 'Не удалось обработать запись. Попробуйте записать чуть дольше (от 2 секунд).',
            duration: 0,
            currentTime: 0,
            analysis: null,
            canDownloadRecording: false,
          };
        }
      };

      recorder.start(250);
      this.dictaphoneStartedAtMs = performance.now();
      this.audioGuideState = {
        ...this.audioGuideState,
        isRecording: true,
        recordingSeconds: 0,
        recordingLevel: 0,
        error: null,
      };

      this.dictaphoneMeterIntervalId = window.setInterval(() => {
        if (!this.dictaphoneAnalyser || !this.audioGuideState.isRecording) return;
        this.dictaphoneAnalyser.getFloatTimeDomainData(this.dictaphoneMeterData);
        let sum = 0;
        for (let i = 0; i < this.dictaphoneMeterData.length; i++) {
          const v = this.dictaphoneMeterData[i];
          sum += v * v;
        }
        const rms = Math.sqrt(sum / this.dictaphoneMeterData.length);
        const level = Math.min(1, rms * 4.5);
        const elapsed = (performance.now() - this.dictaphoneStartedAtMs) / 1000;

        // Auto-stop after 10 minutes to protect browser memory
        if (elapsed >= 600) {
          this.handleAudioGuideRecordStop();
          return;
        }

        this.audioGuideState = {
          ...this.audioGuideState,
          recordingSeconds: elapsed,
          recordingLevel: level,
        };
      }, 65);
    } catch (err: any) {
      this._cleanupDictaphone();
      const denied = err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError';
      this.audioGuideState = {
        ...this.audioGuideState,
        isRecording: false,
        recordingSeconds: 0,
        recordingLevel: 0,
        error: denied
          ? 'Доступ к микрофону запрещён. Разрешите микрофон в настройках браузера и повторите.'
          : 'Не удалось включить микрофон. Проверьте подключение устройства.',
      };
    }
  }

  private handleAudioGuideRecordStop() {
    if (this.dictaphoneRecorder && this.dictaphoneRecorder.state !== 'inactive') {
      this.dictaphoneCancelFlag = false;
      try {
        this.dictaphoneRecorder.stop();
      } catch {
        this._cleanupDictaphone();
      }
    }
  }

  private handleAudioGuideRecordCancel() {
    this.dictaphoneCancelFlag = true;
    if (this.dictaphoneRecorder && this.dictaphoneRecorder.state !== 'inactive') {
      try {
        this.dictaphoneRecorder.stop();
      } catch {
        this._cleanupDictaphone();
      }
    } else {
      this._cleanupDictaphone();
    }
    this.audioGuideState = {
      ...this.audioGuideState,
      isRecording: false,
      recordingSeconds: 0,
      recordingLevel: 0,
    };
  }

  private handleAudioGuideRecordDownload() {
    if (!this.audioGuideBuffer) return;
    const buf = this.audioGuideBuffer;
    const numChannels = Math.min(2, buf.numberOfChannels);
    const length = buf.length;
    const int16 = new Int16Array(length * numChannels);
    for (let i = 0; i < length; i++) {
      for (let ch = 0; ch < numChannels; ch++) {
        const sample = Math.max(-1, Math.min(1, buf.getChannelData(ch)[i]));
        int16[i * numChannels + ch] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
      }
    }
    const wavBlob = pcmToWav(
      new Uint8Array(int16.buffer),
      numChannels,
      buf.sampleRate,
      16,
    );
    const baseName = (this.audioGuideState.fileName || 'dictaphone-rhythm.wav').replace(/\.[^.]+$/, '');
    downloadBlob(wavBlob, `${baseName}.wav`);
  }

  private _cleanupDictaphone() {
    if (this.dictaphoneMeterIntervalId !== undefined) {
      clearInterval(this.dictaphoneMeterIntervalId);
      this.dictaphoneMeterIntervalId = undefined;
    }
    if (this.dictaphoneMicSource) {
      try {
        this.dictaphoneMicSource.disconnect();
      } catch {
        // Ignore
      }
      this.dictaphoneMicSource = null;
    }
    this.dictaphoneAnalyser = null;
    if (this.dictaphoneStream) {
      for (const track of this.dictaphoneStream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore
        }
      }
      this.dictaphoneStream = null;
    }
    this.dictaphoneRecorder = null;
    this.dictaphoneChunks = [];
  }

  private handleAudioGuideRemove() {
    this._cleanupDictaphone();
    this._stopAudioGuidePlayback(true);
    this.audioGuideBuffer = null;
    this.audioGuideOffsetSec = 0;
    this.audioGuideState = {
      ...this.audioGuideState,
      fileName: null,
      isDecoding: false,
      error: null,
      isPlaying: false,
      currentTime: 0,
      duration: 0,
      analysis: null,
      isRecording: false,
      recordingSeconds: 0,
      recordingLevel: 0,
      canDownloadRecording: false,
    };
    this.breathEngine?.setExternalEnvelope('off', null);
  }

  private handleAudioGuideToggle() {
    if (!this.audioGuideBuffer) return;
    if (this.audioGuideState.isPlaying) {
      this._pauseAudioGuidePlayback();
    } else {
      this._startAudioGuidePlayback();
    }
  }

  private handleAudioGuideSeek(e: CustomEvent<{ time: number }>) {
    if (!this.audioGuideBuffer) return;
    const clamped = Math.max(0, Math.min(this.audioGuideBuffer.duration, e.detail.time));
    const wasPlaying = this.audioGuideState.isPlaying;
    this.audioGuideOffsetSec = clamped;
    this.audioGuideState = { ...this.audioGuideState, currentTime: clamped };
    if (wasPlaying) {
      this._stopAudioGuideSourceOnly();
      this._startAudioGuidePlayback();
    }
  }

  private handleAudioGuideSetting(e: CustomEvent<Partial<AudioGuideUiState>>) {
    const patch = e.detail;
    const next = { ...this.audioGuideState, ...patch };
    this.audioGuideState = next;

    if (typeof patch.volume === 'number' && this.audioGuideGainNode) {
      this.audioGuideGainNode.gain.setTargetAtTime(patch.volume, this.audioContext.currentTime, 0.03);
    }
    if (typeof patch.playbackRate === 'number' && this.audioGuideSource) {
      // Snapshot current playback position before changing playback rate
      this.audioGuideOffsetSec = this._getCurrentAudioGuideTime();
      this.audioGuideStartedCtxTime = this.audioContext.currentTime;
      this.audioGuideSource.playbackRate.setTargetAtTime(
        patch.playbackRate,
        this.audioContext.currentTime,
        0.02,
      );
    }
    if (typeof patch.loop === 'boolean' && this.audioGuideSource) {
      this.audioGuideSource.loop = patch.loop;
    }
    if (patch.followMode !== undefined && (patch.followMode === 'off' || !next.isPlaying)) {
      this.breathEngine?.setExternalEnvelope('off', null);
    }
  }

  private _getCurrentAudioGuideTime(): number {
    if (!this.audioGuideBuffer) return 0;
    const dur = this.audioGuideBuffer.duration;
    if (!this.audioGuideState.isPlaying || dur <= 0) {
      return Math.max(0, Math.min(dur, this.audioGuideOffsetSec));
    }
    const elapsed = (this.audioContext.currentTime - this.audioGuideStartedCtxTime) * this.audioGuideState.playbackRate;
    const raw = this.audioGuideOffsetSec + elapsed;
    if (this.audioGuideState.loop) {
      return ((raw % dur) + dur) % dur;
    }
    return Math.min(dur, Math.max(0, raw));
  }

  private _stopAudioGuideSourceOnly() {
    if (this.audioGuideSource) {
      this.audioGuideSource.onended = null;
      try {
        this.audioGuideSource.stop();
        this.audioGuideSource.disconnect();
      } catch {
        // Ignore already stopped source
      }
      this.audioGuideSource = null;
    }
  }

  private _startAudioGuidePlayback() {
    if (!this.audioGuideBuffer) return;
    if (this.audioContext.state === 'suspended') {
      this.audioContext.resume().catch(() => {});
    }
    this._stopAudioGuideSourceOnly();

    const dur = this.audioGuideBuffer.duration;
    if (!this.audioGuideState.loop && this.audioGuideOffsetSec >= dur - 0.05) {
      this.audioGuideOffsetSec = 0;
    }

    const src = this.audioContext.createBufferSource();
    src.buffer = this.audioGuideBuffer;
    src.loop = this.audioGuideState.loop;
    src.playbackRate.value = this.audioGuideState.playbackRate;

    src.connect(this.audioGuideAnalyser);
    src.connect(this.audioGuideGainNode);

    const startOffset = Math.max(0, Math.min(dur, this.audioGuideOffsetSec));
    this.audioGuideStartedCtxTime = this.audioContext.currentTime;
    this.audioGuideSource = src;

    src.onended = () => {
      if (this.audioGuideSource === src && !this.audioGuideState.loop) {
        this._stopAudioGuidePlayback(true);
      }
    };

    src.start(0, startOffset);
    this.audioGuideState = { ...this.audioGuideState, isPlaying: true };

    if (this.audioGuideIntervalId === undefined) {
      this.audioGuideIntervalId = window.setInterval(() => this._tickAudioGuide(), 60);
    }
  }

  private _pauseAudioGuidePlayback() {
    this.audioGuideOffsetSec = this._getCurrentAudioGuideTime();
    this._stopAudioGuideSourceOnly();
    if (this.audioGuideIntervalId !== undefined) {
      clearInterval(this.audioGuideIntervalId);
      this.audioGuideIntervalId = undefined;
    }
    this.audioGuideSmoothedEnv = 0;
    const isMicLiveActive = this.micBreathState.active && this.micBreathState.mode === 'live';
    if (!isMicLiveActive) {
      this.breathEngine?.setExternalEnvelope('off', null);
    }
    this.audioGuideState = {
      ...this.audioGuideState,
      isPlaying: false,
      currentTime: this.audioGuideOffsetSec,
    };
  }

  private _stopAudioGuidePlayback(resetOffset: boolean) {
    this._stopAudioGuideSourceOnly();
    if (this.audioGuideIntervalId !== undefined) {
      clearInterval(this.audioGuideIntervalId);
      this.audioGuideIntervalId = undefined;
    }
    if (resetOffset) {
      this.audioGuideOffsetSec = 0;
    }
    this.audioGuideSmoothedEnv = 0;
    const isMicLiveActive = this.micBreathState.active && this.micBreathState.mode === 'live';
    if (!isMicLiveActive) {
      this.breathEngine?.setExternalEnvelope('off', null);
    }
    if (this.audioGuideState.isPlaying || (resetOffset && this.audioGuideState.currentTime !== 0)) {
      this.audioGuideState = {
        ...this.audioGuideState,
        isPlaying: false,
        currentTime: resetOffset ? 0 : this.audioGuideOffsetSec,
      };
    }
  }

  private _tickAudioGuide() {
    if (!this.audioGuideState.isPlaying || !this.audioGuideBuffer) return;
    const currentTime = this._getCurrentAudioGuideTime();

    // Update live envelope modulation when user picked 'wave' or 'duck' (unless live mic is driving it)
    const isMicLiveActive = this.micBreathState.active && this.micBreathState.mode === 'live';
    const mode = this.audioGuideState.followMode;
    if (!isMicLiveActive) {
      if (mode !== 'off') {
        this.audioGuideAnalyser.getFloatTimeDomainData(this.audioGuideTimeData);
        let sum = 0;
        for (let i = 0; i < this.audioGuideTimeData.length; i++) {
          const s = this.audioGuideTimeData[i];
          sum += s * s;
        }
        const rms = Math.sqrt(sum / this.audioGuideTimeData.length);
        // Scale RMS softly into 0..1 perceptual range
        const normalized = Math.min(1, rms * 3.8);
        const smoothing = mode === 'duck' ? 0.35 : 0.16;
        this.audioGuideSmoothedEnv =
          this.audioGuideSmoothedEnv * (1 - smoothing) + normalized * smoothing;
        this.breathEngine?.setExternalEnvelope(mode, this.audioGuideSmoothedEnv);
      } else {
        this.breathEngine?.setExternalEnvelope('off', null);
      }
    }

    // Re-render waveform playhead smoothly when modal or mini-dock is open, or lightly for badge when closed
    if (this.isBreathModalOpen || this.isBreathMinimized || Math.floor(currentTime) !== Math.floor(this.audioGuideState.currentTime)) {
      this.audioGuideState = {
        ...this.audioGuideState,
        currentTime,
      };
      this.syncBreathAppliedTelemetry();
    }
  }

  private handleVinylSettingChanged(e: CustomEvent<{key: string, value: number | boolean}>) {
      const { key, value } = e.detail;
      switch (key) {
          case 'vinylVolume':
              this.vinylVolume = value as number;
              if (this.vinylGainNode) {
                  this.vinylGainNode.gain.setTargetAtTime(this.vinylVolume, this.audioContext.currentTime, 0.01);
              }
              break;
          case 'vinylLoopEnabled':
              this.vinylLoopEnabled = value as boolean;
              if (this.vinylSourceNode) {
                  this.vinylSourceNode.loop = this.vinylLoopEnabled;
              }
              break;
          case 'silenceFillerEnabled':
              this.silenceFillerEnabled = value as boolean;
              if (!this.silenceFillerEnabled && !this.isVinylPlaying && this.vinylSourceNode) {
                  this._stopVinyl();
              }
              break;
      }
      this.requestUpdate();
  }


  private handleVinylPlayToggle() {
      this.isVinylPlaying = !this.isVinylPlaying;
      if (this.isVinylPlaying) {
          this._playVinyl();
      } else {
          this._stopVinyl();
      }
  }


  private renderInfoModalContent() {
    const supportedStyles = PROMPT_TEXT_PRESETS.join(', ');
    return html`
      <h2>Руководство по элементам управления</h2>

      <section>
        <h3>Управление подсказками (Prompts)</h3>
        <p><strong>Текстовые подсказки:</strong> Вводите музыкальные идеи, жанры, настроения или инструменты. ИИ попытается интерпретировать их для генерации музыки.</p>
        <p><em>Примеры поддерживаемых стилей: ${supportedStyles}. Вы также можете экспериментировать с другими описаниями!</em></p>
        <p><strong>Регуляторы веса:</strong> Настройте влияние каждой подсказки. Больший вес означает, что ИИ будет больше уделять внимание этой подсказке. Перетаскивайте ползунок или используйте колесо мыши. Значение от 0 (нет влияния) до 2.</p>
        <p><strong>Замок (🔒/🔓):</strong> Нажмите, чтобы заблокировать/разблокировать карточку. Заблокированные карточки нельзя удалить, и они сохранят свое состояние при следующей загрузке.</p>
        <p><strong>Удалить подсказку (×):</strong> Нажмите '×' на карточке подсказки, чтобы удалить ее (невозможно, если карточка заблокирована).</p>
      </section>

      <section>
        <h3>Основные элементы управления</h3>
        <p><strong>Кнопка Play/Pause:</strong> Запускает, приостанавливает или возобновляет генерацию музыки. Отображает индикатор загрузки при первоначальном подключении или буферизации.</p>
        <p><strong>Кнопка записи (красная):</strong> Нажмите, чтобы начать запись "сырого" аудиопотока (без клиентских эффектов). Нажмите снова, чтобы остановить и загрузить запись в формате WAV.</p>
        <p><strong>Кнопка записи FX (синяя):</strong> Нажмите, чтобы начать запись аудиопотока после применения всех клиентских эффектов (дисторшн, хорус, эквалайзер и т.д.). Нажмите снова, чтобы остановить и загрузить запись в формате WAV.</p>
        <p><strong>Кнопка сброса:</strong> Сбрасывает все настройки генерации (включая эффекты) до значений по умолчанию, очищает текущий музыкальный контекст и перезапускает генерацию. Подсказки сохраняются.</p>
        <p><strong>Кнопка настроек (шестеренка):</strong> Открывает модальное окно с категориями настроек. Навигация внутри окна позволяет изменять все параметры генерации и эффектов без прокрутки основной страницы.</p>
        <p><strong>Регулятор общей громкости:</strong> Управляет общей громкостью всего приложения.</p>
        <p><strong>Стабилизатор:</strong> Этот режим всегда включен для обеспечения плавной буферизации. Если интернет-соединение прерывается, музыка будет плавно затухать, а не обрываться резко. При восстановлении соединения громкость так же плавно вернется.</p>
        <p><strong>Непрерывное воспроизведение (переключатель):</strong> Если включено, приложение будет автоматически пытаться переподключиться и возобновить воспроизведение при потере интернет-соединения.</p>
        <p><strong>Кнопка добавления подсказки (+):</strong> Добавляет новую пустую карточку подсказки справа.</p>
        <p><strong>Кнопка добавления случайной подсказки (+🎲):</strong> Добавляет новую карточку подсказки со случайно выбранным стилем из списка пресетов.</p>
      </section>

      <section>
        <h3>Настройки (внутри модального окна)</h3>
        <p><strong>Основные настройки:</strong> Temperature, Guidance, Top K всегда видны сверху для быстрого доступа.</p>
        <p><strong>Категории настроек:</strong> Нажмите на любую кнопку в сетке (например, "Filter / EQ", "Chorus"), чтобы перейти на страницу с соответствующими ползунками и переключателями. Каждая страница разработана так, чтобы помещаться на экране без вертикальной прокрутки.</p>
        <p><strong>Управление пресетами:</strong> Внутри настроек можно найти кнопку для открытия менеджера пресетов. Там вы можете сохранять, загружать, удалять, экспортировать и импортировать полные конфигурации приложения (подсказки и все настройки).</p>
        <p><strong>Информация:</strong> Кнопка для открытия этого окна с руководством также находится в меню настроек.</p>
      </section>
    `;
  }


  override render() {
    const bg = styleMap({
      backgroundImage: this.makeBackground(),
    });

    return html`<div id="background" style=${bg}></div>
      <div class="prompts-area-wrapper">
        <button
          class="prompts-nav-btn prev ${this.canScrollLeft ? 'visible' : ''}"
          @click=${() => this.scrollPrompts('left')}
          title="Прокрутить каналы влево (или колесо мыши)"
          aria-label="Scroll left">
          ‹
        </button>

        <div class="prompts-edge-shadow-left ${this.canScrollLeft ? 'visible' : ''}"></div>
        <div class="prompts-edge-shadow-right ${this.canScrollRight ? 'visible' : ''}"></div>

        <div
          id="prompts-container"
          @prompt-removed=${this.handlePromptRemoved}
          @prompt-lock-toggled=${this.handlePromptLockToggled}
          @wheel=${this.handlePromptsContainerWheel}
          @scroll=${this.updateScrollButtonsState}
          @mousedown=${this.handleContainerMouseDown}
          @mousemove=${this.handleContainerMouseMove}
          @mouseup=${this.handleContainerMouseUp}
          @mouseleave=${this.handleContainerMouseUp}>
          ${this.renderPrompts()}
        </div>

        <button
          class="prompts-nav-btn next ${this.canScrollRight ? 'visible' : ''}"
          @click=${() => this.scrollPrompts('right')}
          title="Прокрутить каналы вправо (или колесо мыши)"
          aria-label="Scroll right">
          ›
        </button>

        <div class="add-prompt-button-container">
          <add-prompt-button @click=${this.handleAddPrompt} title="Add New Prompt"></add-prompt-button>
          <add-random-prompt-button @click=${this.handleAddRandomPrompt} title="Add Random Prompt"></add-random-prompt-button>
        </div>
      </div>
      ${this.isBreathMinimized ? this.renderBreathMiniDock() : ''}
      <div id="middle-controls">
        <div class="playback-container">
          <play-pause-button
            @click=${this.handlePlayPause}
            .playbackState=${this.playbackState}
            .countdown=${this.autoRestartCountdown}
            title="Play/Pause Music"></play-pause-button>
          <record-button
              .recording=${this.isRecording}
              @click=${this.handleRecordToggle}
              title="Record Raw Audio (No FX)"></record-button>
          <record-fx-button
              .recording=${this.isRecordingFx}
              @click=${this.handleRecordFxToggle}
              title="Record Audio With FX"></record-fx-button>
          <mic-sync-button
              @click=${() => this.isMicSyncModalOpen = true}
              title="Захват ритма и мотива с микрофона (BPM & Scale)"></mic-sync-button>
          <breath-button
              .active=${this.breathSnapshot.running}
              .audioGuideActive=${this.audioGuideState.isPlaying}
              .micLiveActive=${this.micBreathState.active && this.micBreathState.mode === 'live'}
              @click=${() => this.openBreathModal()}
              title="Ритм дыхания для медитации, микрофон и свой аудио-ритм (диктофон / MP3)"></breath-button>
          <reset-button @click=${this.handleReset} title="Reset Settings and Audio"></reset-button>
          <settings-button @click=${() => this.isSettingsModalOpen = true} title="Open Settings"></settings-button>
          <info-button @click=${() => this.isInfoModalOpen = true} title="Справка & Вики (F.A.Q. и руководство)"></info-button>
          <volume-button
              .volume=${this.isMuted ? 0 : this.masterVolume}
              .isMuted=${this.isMuted}
              @volume-change=${(e: CustomEvent<{ volume: number }>) => this.setMasterVolume(e.detail.volume)}
              @volume-mute-toggle=${this.handleVolumeMuteToggle}
              title="Громкость (наведение/клик для слайдера, колесо мыши для регулировки)"></volume-button>
        </div>
        <div class="playback-container">
          <div class="stabilizer-container ${this.ecoMode ? 'eco-active' : ''}" title="Облегченный режим: увеличенный защитный буфер и оптимизация DSP для слабых устройств и смартфонов (устраняет заикания и рваный звук)">
              <label for="eco-mode-toggle">⚡ Облегченный</label>
              <label class="switch">
                  <input type="checkbox" id="eco-mode-toggle"
                      .checked=${this.ecoMode}
                      @change=${(e: Event) => this.setEcoMode((e.target as HTMLInputElement).checked, true)}>
                  <span class="slider"></span>
              </label>
          </div>
          <div class="stabilizer-container ${this.keepScreenOn ? 'screen-active' : ''}" title="Не гасить экран: запрещает устройству выключать дисплей и уходить в сон во время воспроизведения музыки">
              <label for="screen-wake-toggle">📱 Экран</label>
              <label class="switch">
                  <input type="checkbox" id="screen-wake-toggle"
                      .checked=${this.keepScreenOn}
                      @change=${this.toggleKeepScreenOn}>
                  <span class="slider"></span>
              </label>
          </div>
          <div class="stabilizer-container ${this.continuousPlaybackEnabled ? 'continuous-active' : ''}" title="Непрерывное воспроизведение: мониторинг спектроанализатора и буфера, плавный переход в атмосферный винил при обрыве и бесшовное автопереподключение">
              <label for="continuous-playback-toggle">♾️ Непрерывно</label>
              <label class="switch">
                  <input type="checkbox" id="continuous-playback-toggle"
                      .checked=${this.continuousPlaybackEnabled}
                      @change=${this.handleContinuousPlaybackToggle}>
                  <span class="slider"></span>
              </label>
          </div>
          ${this.sleepTimerRemainingSeconds !== null ? html`
            <div class="sleep-timer-badge"
                 @click=${() => this.isSleepTimerModalOpen = true}
                 title="Таймер сна активен. Нажмите для настройки или отмены">
              <span class="sleep-moon">🌙</span>
              <span class="sleep-time">${this.formatSleepTimer(this.sleepTimerRemainingSeconds)}</span>
            </div>
          ` : ''}
          ${!this.isBreathMinimized && (this.breathSnapshot.running || this.audioGuideState.isPlaying || this.micBreathState.active) ? html`
            <button
              class="breath-live-btn ${this.micBreathState.active ? 'mic-live' : this.breathSnapshot.running ? `phase-${this.breathSnapshot.phase}` : ''}"
              @click=${() => this.openBreathModal()}
              title="Открыть панель дыхания и аудио-ритма">
              ${this.micBreathState.active
                ? this.micBreathState.calibrating
                  ? html`<span>Калибровка</span><span>·</span><span>${Math.ceil(this.micBreathState.calibrationRemainingSec)} с</span>`
                  : this.micBreathState.mode === 'measure'
                    ? html`<span>Замер</span><span>·</span><span>${Math.ceil(this.micBreathState.measureRemainingSec)} с</span>`
                    : html`<span>Микрофон</span><span>·</span><span>${this.micBreathState.phaseLabel}</span>`
                : this.breathSnapshot.running
                  ? html`<span>${this.breathSnapshot.phaseLabel}</span><span>·</span><span>${this.breathSnapshot.phaseRemaining >= 10 ? Math.ceil(this.breathSnapshot.phaseRemaining) : this.breathSnapshot.phaseRemaining.toFixed(1)} с</span>`
                  : html`<span>Аудио-ритм</span><span>·</span><span>${this.formatSleepTimer(Math.floor(this.audioGuideState.currentTime))}</span>`}
            </button>
          ` : ''}
        </div>
      </div>
      <toast-message></toast-message>
      <info-modal
        .active=${this.isInfoModalOpen}
        .supportedStyles=${PROMPT_TEXT_PRESETS.join(', ')}
        @closed=${() => this.isInfoModalOpen = false}>
      </info-modal>
      <settings-modal
        .active=${this.isSettingsModalOpen}
        @closed=${() => this.isSettingsModalOpen = false}>
        <settings-controller
            @settings-changed=${this.updateSettings}
            @vinyl-setting-changed=${this.handleVinylSettingChanged}
            @vinyl-play-toggled=${this.handleVinylPlayToggle}
            @auto-volume-setting-changed=${this.handleAutoVolumeSettingChanged}
            @open-presets-manager=${() => { this.isSettingsModalOpen = false; this.isPresetManagerOpen = true; }}
            @open-info-modal=${() => { this.isSettingsModalOpen = false; this.isInfoModalOpen = true; }}
            .keepScreenOn=${this.keepScreenOn}
            @toggle-keep-screen-on=${() => this.toggleKeepScreenOn()}
            .vinylVolume=${this.vinylVolume}
            .isVinylPlaying=${this.isVinylPlaying}
            .vinylLoopEnabled=${this.vinylLoopEnabled}
            .silenceFillerEnabled=${this.silenceFillerEnabled}
            .autoVolumeEnabled=${this.autoVolumeEnabled}
            .autoVolumeFrequencyHz=${this.autoVolumeFrequencyHz}
            .autoVolumeMinLevelPercent=${this.autoVolumeMinLevelPercent}
          ></settings-controller>
      </settings-modal>
      <mic-sync-modal
        .active=${this.isMicSyncModalOpen}
        .currentAppBpm=${this.currentBpm}
        .currentAppScale=${this.currentScale}
        @closed=${() => this.isMicSyncModalOpen = false}
        @apply-sync=${this.handleApplyMicSync}
      ></mic-sync-modal>
      <preset-manager-modal
        .active=${this.isPresetManagerOpen}
        .presets=${this.presets}
        @closed=${this._handleClosePresetManager}
        @save-preset=${this._handleSavePresetRequest}
        @load-preset=${this._handleLoadPresetRequest}
        @delete-preset=${this._handleDeletePresetRequest}
        @export-preset=${this._handleExportPresetRequest}
        @import-presets=${this._handleImportPresetsRequest}
        @import-error=${this._handlePresetImportError}
      ></preset-manager-modal>
      <confirmation-modal
        .active=${this.isConfirmDeleteModalOpen}
        .message=${`Вы уверены, что хотите удалить пресет '${this.presetNameToDelete}'?`}
        confirmText="Удалить"
        cancelText="Отмена"
        @confirmed=${this._confirmDeletePreset}
        @cancelled=${this._closeConfirmDeleteModal}
      ></confirmation-modal>
      <sleep-timer-modal
        .active=${this.isSleepTimerModalOpen}
        .remainingSeconds=${this.sleepTimerRemainingSeconds}
        .initialMinutes=${this.sleepTimerInitialMinutes}
        @timer-started=${this.handleSleepTimerStarted}
        @timer-cancelled=${() => this.cancelSleepTimer(true)}
        @timer-extended=${(e: CustomEvent<{ additionalMinutes: number }>) => this.extendSleepTimer(e.detail.additionalMinutes)}
        @disable-no-timer=${this.handleSleepTimerDisableNoTimer}
        @stop-now=${this.handleSleepTimerStopNow}
        @closed=${this.handleSleepTimerClosed}
      ></sleep-timer-modal>
      <breath-modal
        .active=${this.isBreathModalOpen}
        .config=${this.breathConfig}
        .snapshot=${this.breathSnapshot}
        .customPresets=${this.customBreathPresets}
        .currentAppBpm=${this.currentBpm}
        .audioGuide=${this.audioGuideState}
        .micBreath=${this.micBreathState}
        @closed=${() => (this.isBreathModalOpen = false)}
        @breath-minimize=${this.minimizeBreathModal}
        @breath-config-changed=${this.handleBreathConfigChanged}
        @breath-toggle=${this.handleBreathToggle}
        @breath-sync-bpm=${(e: CustomEvent<{ bpm: number }>) => this._applyBreathBpm(e.detail.bpm, true)}
        @breath-save-preset=${this.handleBreathSavePreset}
        @breath-delete-preset=${this.handleBreathDeletePreset}
        @breath-mic-start=${this.handleBreathMicStart}
        @breath-mic-stop=${this.handleBreathMicStop}
        @breath-mic-finish-measure=${this.handleBreathMicFinishMeasure}
        @breath-mic-recalibrate=${this.handleBreathMicRecalibrate}
        @breath-mic-mark=${this.handleBreathMicMark}
        @breath-mic-settings=${this.handleBreathMicSettings}
        @audio-guide-upload=${this.handleAudioGuideUpload}
        @audio-guide-remove=${this.handleAudioGuideRemove}
        @audio-guide-toggle=${this.handleAudioGuideToggle}
        @audio-guide-seek=${this.handleAudioGuideSeek}
        @audio-guide-setting=${this.handleAudioGuideSetting}
        @audio-guide-record-start=${this.handleAudioGuideRecordStart}
        @audio-guide-record-stop=${this.handleAudioGuideRecordStop}
        @audio-guide-record-cancel=${this.handleAudioGuideRecordCancel}
        @audio-guide-record-download=${this.handleAudioGuideRecordDownload}
      ></breath-modal>
      <!-- [DEBUG_LOG_BLOCK] Remove this element and its import when debugging is done -->
      <debug-log-drawer></debug-log-drawer>
      `;
  }

  private renderBreathMiniDock() {
    const s = this.breathSnapshot;
    const m = this.micBreathState;
    const orbScale = m.active
      ? 0.72 + m.breathWaveLevel * 0.45
      : s.running
        ? 0.72 + s.level * 0.45
        : 0.85;
    const dockClass = m.active
      ? 'mic-live'
      : s.running
        ? `phase-${s.phase}`
        : '';

    const statusText = m.active
      ? m.calibrating
        ? `Микрофон · калибровка (${Math.ceil(m.calibrationRemainingSec)} с)`
        : m.mode === 'measure'
          ? `Замер ритма · ${Math.ceil(m.measureRemainingSec)} с (циклов: ${m.detectedCycles})`
          : `Микрофон Live · ${m.phaseLabel} (циклов: ${m.detectedCycles})`
      : s.running
        ? `${s.phaseLabel} · ${s.phaseRemaining >= 10 ? Math.ceil(s.phaseRemaining) : s.phaseRemaining.toFixed(1)} с · Круг ${s.cycleCount + 1}`
        : `Медитация на паузе · ${this.breathConfig.inhale}·${this.breathConfig.exhale} с`;

    return html`
      <div class="breath-mini-dock ${dockClass}" role="region" aria-label="Свёрнутое окно медитации">
        <div class="breath-mini-left">
          <div class="breath-mini-orb" style="transform: scale(${orbScale.toFixed(3)})"></div>
          <div class="breath-mini-info">
            <div class="breath-mini-title">${statusText}</div>
            <div class="breath-mini-meta">
              Громкость: ${s.appliedGainPercent}% · Фильтр: ${this.formatBreathFreq(s.appliedFilterHz)} · Темп: ${this.currentBpm} BPM
            </div>
          </div>
        </div>
        <div class="breath-mini-actions">
          ${m.active
            ? html`
                <button class="breath-mini-btn primary stop" @click=${this.handleBreathMicStop}>
                  Стоп микр.
                </button>
              `
            : html`
                <button
                  class="breath-mini-btn primary ${s.running ? 'stop' : ''}"
                  @click=${this.handleBreathToggle}>
                  ${s.running ? 'Стоп' : 'Старт'}
                </button>
              `}
          <button
            class="breath-mini-btn"
            @click=${this.openBreathModal}
            title="Развернуть окно медитации">
            Развернуть
          </button>
          <button
            class="breath-mini-btn close"
            @click=${this.dismissBreathMiniDock}
            title="Скрыть мини-панель">
            ✕
          </button>
        </div>
      </div>
    `;
  }

  private renderPrompts() {
    return [...this.prompts.values()].map((prompt) => {
      return html`<prompt-controller
        .promptId=${prompt.promptId}
        filtered=${this.filteredPrompts.has(prompt.text)}
        .text=${prompt.text}
        .weight=${prompt.weight}
        .color=${prompt.color}
        .locked=${prompt.locked ?? false}
        @prompt-changed=${this.handlePromptChanged}>
      </prompt-controller>`;
    });
  }
}

function getStoredPrompts(): Map<string, Prompt> {
  const {localStorage} = window;
  const storedPrompts = localStorage.getItem('prompts');

  if (storedPrompts) {
    try {
      const parsedPrompts = JSON.parse(storedPrompts) as Prompt[];
      if (ENABLE_LOGGING) console.log('Loading stored prompts', parsedPrompts);
      // Ensure all prompts have a 'locked' state, defaulting to false if missing
      const promptsWithLockState = parsedPrompts.map(prompt => ({
        ...prompt,
        locked: prompt.locked ?? false,
      }));
      return new Map(promptsWithLockState.map((prompt) => [prompt.promptId, prompt]));
    } catch (e) {
      if (ENABLE_LOGGING) console.error('Failed to parse stored prompts', e);
    }
  }

  if (ENABLE_LOGGING) console.log('No stored prompts, creating prompt presets');

  const numDefaultPrompts = Math.min(4, PROMPT_TEXT_PRESETS.length);
  const shuffledPresetTexts = [...PROMPT_TEXT_PRESETS].sort(
    () => Math.random() - 0.5,
  );
  const defaultPrompts: Prompt[] = [];
  const usedColors: string[] = [];
  for (let i = 0; i < numDefaultPrompts; i++) {
    const text = shuffledPresetTexts[i];
    const color = getUnusedRandomColor(usedColors);
    usedColors.push(color);
    defaultPrompts.push({
      promptId: `prompt-${i}`,
      text,
      weight: 0,
      color,
      locked: false,
    });
  }
  // Randomly select up to 2 prompts to set their weight to 1.
  const promptsToActivate = [...defaultPrompts].sort(() => Math.random() - 0.5);
  const numToActivate = Math.min(2, defaultPrompts.length);
  for (let i = 0; i < numToActivate; i++) {
    if (promptsToActivate[i]) {
      promptsToActivate[i].weight = 1;
    }
  }
  return new Map(defaultPrompts.map((p) => [p.promptId, p]));
}

function setStoredPrompts(prompts: Map<string, Prompt>) {
  const storedPrompts = JSON.stringify([...prompts.values()]);
  const {localStorage} = window;
  localStorage.setItem('prompts', storedPrompts);
}

function getStoredPresets(): Map<string, Preset> {
  const { localStorage } = window;
  const storedData = localStorage.getItem('presets');
  if (storedData) {
    try {
      const parsedPresetsArray = JSON.parse(storedData) as Preset[];
      // Ensure all presets have necessary fields, defaulting if missing
      const validatedPresets = parsedPresetsArray.map(preset => ({
        ...preset,
        prompts: preset.prompts || [],
        settings: preset.settings || {},
        autoDensity: preset.autoDensity === undefined ? true : preset.autoDensity,
        autoBrightness: preset.autoBrightness === undefined ? true : preset.autoBrightness,
        id: preset.id || `preset-${Date.now()}-${Math.random()}`, // Ensure ID exists
        name: preset.name || "Unnamed Preset"
      }));
      return new Map(validatedPresets.map(preset => [preset.id, preset]));
    } catch (e) {
      if (ENABLE_LOGGING) console.error('Failed to parse stored presets', e);
    }
  }
  return new Map();
}

function setStoredPresets(presets: Map<string, Preset>) {
  // Convert Map to Array for storing in localStorage
  const presetsArray = Array.from(presets.values());
  const { localStorage } = window;
  localStorage.setItem('presets', JSON.stringify(presetsArray));
}


function main(container: HTMLElement) {
  const initialPrompts = getStoredPrompts();
  const initialPresets = getStoredPresets(); // Load presets

  const pdj = new PromptDj(initialPrompts, initialPresets); // Pass presets to constructor
  container.appendChild(pdj); 

  // Store prompts on changes
  pdj.addEventListener('prompts-changed', (e: Event) => {
    const customEvent = e as CustomEvent<Map<string, Prompt>>;
    setStoredPrompts(customEvent.detail);
  });
}

main(document.body);

declare global {
  interface HTMLElementTagNameMap {
    'prompt-dj': PromptDj;
    'prompt-controller': import('./components/prompt-controller').PromptController;
    'settings-controller': import('./components/settings-controller').SettingsController;
    'add-prompt-button': import('./components/add-prompt-button').AddPromptButton;
    'add-random-prompt-button': import('./components/add-random-prompt-button').AddRandomPromptButton; // New
    'play-pause-button': import('./components/play-pause-button').PlayPauseButton;
    'reset-button': import('./components/reset-button').ResetButton;
    'record-button': import('./components/record-button').RecordButton;
    'record-fx-button': import('./components/record-fx-button').RecordFxButton; // New
    'settings-button': import('./components/settings-button').SettingsButton; // New
    'weight-slider': import('./components/weight-slider').WeightSlider;
    'toast-message': import('./components/toast-message').ToastMessage;
    'info-modal': import('./components/info-modal').InfoModal;
    'info-button': import('./components/info-button').InfoButton;
    'mic-sync-button': import('./components/mic-sync-button').MicSyncButton;
    'mic-sync-modal': import('./components/mic-sync-modal').MicSyncModal;
    'volume-button': import('./components/volume-button').VolumeButton;
    'settings-modal': import('./components/settings-modal').SettingsModal; // New
    'preset-manager-modal': import('./components/preset-manager-modal').PresetManagerModal; // New
    'confirmation-modal': import('./components/confirmation-modal').ConfirmationModal; // New
    'sleep-timer-modal': import('./components/sleep-timer-modal').SleepTimerModal; // Sleep Timer Modal
    'breath-button': import('./components/breath-button').BreathButton;
    'breath-modal': import('./components/breath-modal').BreathModal;
  }
}