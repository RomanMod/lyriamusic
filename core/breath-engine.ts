/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type BreathPhase = 'inhale' | 'holdIn' | 'exhale' | 'holdOut';
export type BreathCueMode = 'none' | 'bowl' | 'ocean' | 'both';
export type AudioGuideFollowMode = 'off' | 'wave' | 'duck';

export interface BreathPreset {
  id: string;
  name: string;
  subtitle: string;
  inhale: number;
  holdIn: number;
  exhale: number;
  holdOut: number;
  custom?: boolean;
}

export interface BreathConfig {
  inhale: number;
  holdIn: number;
  exhale: number;
  holdOut: number;
  /** Depth of smooth volume swell (0..0.75) */
  volumeDepth: number;
  /** Depth of lowpass filter opening/closing (0..1) */
  filterDepth: number;
  /** Acoustic cues played at phase transitions / continuously */
  cueMode: BreathCueMode;
  /** Cue mix level (0..1) */
  cueVolume: number;
  /** Subtle soft wooden tick every second for counting long phases */
  secondTickEnabled: boolean;
  /** Gentle phone vibration on phase transitions (Android/supported browsers) */
  hapticEnabled: boolean;
  /** Automatically update Lyria BPM when starting or changing rhythm */
  autoSyncBpm: boolean;
  /** Gently nudge Lyria brightness between inhale & exhale for long phases */
  lyriaPhaseModulation: boolean;

  /** Progressive rhythm ramp (gradually transition from starting to target rhythm) */
  rampEnabled: boolean;
  rampDurationMin: number;
  rampTargetInhale: number;
  rampTargetHoldIn: number;
  rampTargetExhale: number;
  rampTargetHoldOut: number;

  /** Stereo binaural beats layer (for headphones) */
  binauralEnabled: boolean;
  /** Frequency difference between left and right ears (1..20 Hz) */
  binauralBeatHz: number;
  /** Carrier tone frequency (100..360 Hz) */
  binauralBaseHz: number;
  /** Binaural mix volume (0..0.5) */
  binauralVolume: number;
  /** Keep binaural tone playing even when breathing countdown is stopped */
  binauralAlwaysOn: boolean;
}

export interface BreathStateSnapshot {
  running: boolean;
  phase: BreathPhase;
  phaseLabel: string;
  /** Elapsed seconds inside current phase */
  phaseElapsed: number;
  /** Total seconds of current phase */
  phaseDuration: number;
  /** Remaining seconds inside current phase */
  phaseRemaining: number;
  /** Linear progress 0..1 inside current phase */
  phaseProgress: number;
  /** Eased breath level 0 (empty lungs) .. 1 (full lungs) */
  level: number;
  /** Completed full cycles count */
  cycleCount: number;
  /** Elapsed session duration in seconds */
  sessionSeconds: number;
  /** Progressive ramp completion 0..1 */
  rampProgress: number;
  /** Effective phase durations at the current point in the ramp */
  effectiveInhale: number;
  effectiveHoldIn: number;
  effectiveExhale: number;
  effectiveHoldOut: number;
  /** Currently applied music volume multiplier in percent (12..100) */
  appliedGainPercent: number;
  /** Currently applied low-pass filter cutoff frequency in Hz (250..20000) */
  appliedFilterHz: number;
}

export const BUILTIN_BREATH_PRESETS: BreathPreset[] = [
  { id: 'coherent-5-5', name: '5 · 5', subtitle: 'Равное', inhale: 5, holdIn: 0, exhale: 5, holdOut: 0 },
  { id: 'calm-2-4', name: '2 · 4', subtitle: 'Лёгкое', inhale: 2, holdIn: 0, exhale: 4, holdOut: 0 },
  { id: 'deep-7-22', name: '7 · 22', subtitle: 'Длинный выдох', inhale: 7, holdIn: 0, exhale: 22, holdOut: 0 },
  { id: 'sleep-4-7-8', name: '4 · 7 · 8', subtitle: 'Перед сном', inhale: 4, holdIn: 7, exhale: 8, holdOut: 0 },
  { id: 'box-4-4-4-4', name: '4 · 4 · 4 · 4', subtitle: 'Квадрат', inhale: 4, holdIn: 4, exhale: 4, holdOut: 4 },
  { id: 'meditate-6-2-8-2', name: '6 · 2 · 8 · 2', subtitle: 'Медитация', inhale: 6, holdIn: 2, exhale: 8, holdOut: 2 },
];

export const DEFAULT_BREATH_CONFIG: BreathConfig = {
  inhale: 5,
  holdIn: 0,
  exhale: 5,
  holdOut: 0,
  volumeDepth: 0.44,
  filterDepth: 0.65,
  cueMode: 'bowl',
  cueVolume: 0.35,
  secondTickEnabled: false,
  hapticEnabled: false,
  autoSyncBpm: true,
  lyriaPhaseModulation: false,
  rampEnabled: false,
  rampDurationMin: 15,
  rampTargetInhale: 7,
  rampTargetHoldIn: 0,
  rampTargetExhale: 22,
  rampTargetHoldOut: 0,
  binauralEnabled: false,
  binauralBeatHz: 6,
  binauralBaseHz: 174,
  binauralVolume: 0.14,
  binauralAlwaysOn: false,
};

export interface BinauralPreset {
  id: string;
  label: string;
  hz: number;
  desc: string;
}

export const BINAURAL_PRESETS: BinauralPreset[] = [
  { id: 'delta', label: 'Дельта', hz: 2, desc: 'Глубокий сон' },
  { id: 'theta', label: 'Тета', hz: 6, desc: 'Медитация' },
  { id: 'alpha', label: 'Альфа', hz: 10, desc: 'Спокойствие' },
  { id: 'beta', label: 'Бета', hz: 14, desc: 'Ясность' },
];

export const PHASE_LABELS_RU: Record<BreathPhase, string> = {
  inhale: 'Вдох',
  holdIn: 'Задержка',
  exhale: 'Выдох',
  holdOut: 'Пауза',
};

const STORAGE_CONFIG_KEY = 'promptdj_breath_config_v1';
const STORAGE_PRESETS_KEY = 'promptdj_breath_custom_presets_v1';

export function loadStoredBreathConfig(): BreathConfig {
  try {
    const raw = localStorage.getItem(STORAGE_CONFIG_KEY);
    if (!raw) return { ...DEFAULT_BREATH_CONFIG };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_BREATH_CONFIG,
      ...parsed,
      inhale: clampDuration(parsed.inhale, 1, 60, DEFAULT_BREATH_CONFIG.inhale),
      holdIn: clampDuration(parsed.holdIn, 0, 30, DEFAULT_BREATH_CONFIG.holdIn),
      exhale: clampDuration(parsed.exhale, 1, 60, DEFAULT_BREATH_CONFIG.exhale),
      holdOut: clampDuration(parsed.holdOut, 0, 30, DEFAULT_BREATH_CONFIG.holdOut),
      volumeDepth: clampNumber(parsed.volumeDepth, 0, 0.75, DEFAULT_BREATH_CONFIG.volumeDepth),
      filterDepth: clampNumber(parsed.filterDepth, 0, 1, DEFAULT_BREATH_CONFIG.filterDepth),
      cueVolume: clampNumber(parsed.cueVolume, 0, 1, DEFAULT_BREATH_CONFIG.cueVolume),
      rampEnabled: Boolean(parsed.rampEnabled),
      rampDurationMin: Math.round(clampNumber(parsed.rampDurationMin, 1, 60, DEFAULT_BREATH_CONFIG.rampDurationMin)),
      rampTargetInhale: clampDuration(parsed.rampTargetInhale, 1, 60, DEFAULT_BREATH_CONFIG.rampTargetInhale),
      rampTargetHoldIn: clampDuration(parsed.rampTargetHoldIn, 0, 30, DEFAULT_BREATH_CONFIG.rampTargetHoldIn),
      rampTargetExhale: clampDuration(parsed.rampTargetExhale, 1, 60, DEFAULT_BREATH_CONFIG.rampTargetExhale),
      rampTargetHoldOut: clampDuration(parsed.rampTargetHoldOut, 0, 30, DEFAULT_BREATH_CONFIG.rampTargetHoldOut),
      binauralEnabled: Boolean(parsed.binauralEnabled),
      binauralBeatHz: Math.round(clampNumber(parsed.binauralBeatHz, 0.5, 24, DEFAULT_BREATH_CONFIG.binauralBeatHz) * 2) / 2,
      binauralBaseHz: Math.round(clampNumber(parsed.binauralBaseHz, 80, 440, DEFAULT_BREATH_CONFIG.binauralBaseHz)),
      binauralVolume: clampNumber(parsed.binauralVolume, 0, 0.45, DEFAULT_BREATH_CONFIG.binauralVolume),
      binauralAlwaysOn: Boolean(parsed.binauralAlwaysOn),
    };
  } catch {
    return { ...DEFAULT_BREATH_CONFIG };
  }
}

export function saveStoredBreathConfig(config: BreathConfig): void {
  try {
    localStorage.setItem(STORAGE_CONFIG_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadCustomBreathPresets(): BreathPreset[] {
  try {
    const raw = localStorage.getItem(STORAGE_PRESETS_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr
      .filter((p) => p && typeof p.id === 'string' && typeof p.name === 'string')
      .map((p) => ({
        id: p.id,
        name: String(p.name).slice(0, 32),
        subtitle: typeof p.subtitle === 'string' ? p.subtitle.slice(0, 28) : 'Свой ритм',
        inhale: clampDuration(p.inhale, 1, 60, 5),
        holdIn: clampDuration(p.holdIn, 0, 30, 0),
        exhale: clampDuration(p.exhale, 1, 60, 5),
        holdOut: clampDuration(p.holdOut, 0, 30, 0),
        custom: true,
      }));
  } catch {
    return [];
  }
}

export function saveCustomBreathPresets(presets: BreathPreset[]): void {
  try {
    localStorage.setItem(STORAGE_PRESETS_KEY, JSON.stringify(presets));
  } catch {
    // Ignore storage quota errors
  }
}

function clampDuration(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.max(min, Math.min(max, n)) * 2) / 2;
}

function clampNumber(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function cosineEase(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return 0.5 - 0.5 * Math.cos(Math.PI * clamped);
}

/**
 * Precision Web Audio breathing synthesizer & modulator.
 * Runs using a lightweight timer (so cues & modulation continue even when tab is backgrounded / screen locked)
 * and modulates dedicated gain + lowpass filter nodes inserted into the master chain.
 */
export class BreathEngine {
  private ctx: AudioContext;
  private modGainNode: GainNode;
  private modFilterNode: BiquadFilterNode;
  private cueMasterGain: GainNode;

  // Ocean / breath noise nodes (lazy-created)
  private oceanSource: AudioBufferSourceNode | null = null;
  private oceanFilter: BiquadFilterNode | null = null;
  private oceanGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Stereo binaural beats nodes (lazy-created via ChannelMergerNode for universal stereo support)
  private cueDestination: AudioNode;
  private binauralLeftOsc: OscillatorNode | null = null;
  private binauralRightOsc: OscillatorNode | null = null;
  private binauralMerger: ChannelMergerNode | null = null;
  private binauralGain: GainNode | null = null;

  private config: BreathConfig;
  private isRunning = false;
  private startedAt = 0;
  private phaseStartedAt = 0;
  private currentPhase: BreathPhase = 'inhale';
  private activePhaseDuration = 5;
  private cycleCount = 0;
  private lastTickSecond = -1;
  private tickIntervalId: number | null = null;

  // External audio-guide / live mic envelope override
  private externalLevel: number | null = null;
  private externalMode: AudioGuideFollowMode = 'off';

  // Current applied audio parameters for live UI feedback
  private currentAppliedGain = 1.0;
  private currentAppliedFilterHz = 20000;

  private onSnapshot?: (snapshot: BreathStateSnapshot) => void;
  private onPhaseChange?: (phase: BreathPhase, duration: number, cycleCount: number) => void;

  constructor(
    ctx: AudioContext,
    modGainNode: GainNode,
    modFilterNode: BiquadFilterNode,
    cueDestination: AudioNode,
    initialConfig: BreathConfig,
    callbacks?: {
      onSnapshot?: (snapshot: BreathStateSnapshot) => void;
      onPhaseChange?: (phase: BreathPhase, duration: number, cycleCount: number) => void;
    },
  ) {
    this.ctx = ctx;
    this.modGainNode = modGainNode;
    this.modFilterNode = modFilterNode;
    this.cueDestination = cueDestination;
    this.config = { ...initialConfig };
    this.activePhaseDuration = Math.max(1, initialConfig.inhale);
    this.onSnapshot = callbacks?.onSnapshot;
    this.onPhaseChange = callbacks?.onPhaseChange;

    this.cueMasterGain = this.ctx.createGain();
    this.cueMasterGain.gain.value = this.config.cueVolume;
    this.cueMasterGain.connect(cueDestination);

    this.resetModulationNodes(0.02);
  }

  public getConfig(): BreathConfig {
    return { ...this.config };
  }

  public setConfig(next: BreathConfig): void {
    const prevCueMode = this.config.cueMode;
    this.config = { ...next };

    const now = this.ctx.currentTime;
    this.cueMasterGain.gain.setTargetAtTime(this.config.cueVolume, now, 0.05);
    this.syncBinauralState();

    if (this.isRunning) {
      const wantsOcean = this.config.cueMode === 'ocean' || this.config.cueMode === 'both';
      const hadOcean = prevCueMode === 'ocean' || prevCueMode === 'both';
      if (wantsOcean && !hadOcean) {
        this.startOceanNoise();
      } else if (!wantsOcean && hadOcean) {
        this.stopOceanNoise();
      }

      const nowSec = performance.now() / 1000;
      const updatedDur = this.getPhaseDurationAt(this.currentPhase, nowSec);
      if (updatedDur <= 0) {
        this.advancePhase(nowSec);
      } else {
        this.activePhaseDuration = updatedDur;
      }
      this.emitSnapshot(nowSec);
    } else if (this.externalMode !== 'off' && this.externalLevel !== null) {
      this.applyExternalModulation(this.externalLevel, this.externalMode);
    }
  }

  public getAppliedModulation(): { gainPercent: number; filterHz: number } {
    return {
      gainPercent: Math.round(this.currentAppliedGain * 100),
      filterHz: Math.round(this.currentAppliedFilterHz),
    };
  }

  /**
   * Lets an uploaded audio guide temporarily drive the music modulation nodes.
   */
  public setExternalEnvelope(mode: AudioGuideFollowMode, level: number | null): void {
    this.externalMode = mode;
    this.externalLevel = level;
    if (!this.isRunning) {
      if (mode === 'off' || level === null) {
        this.resetModulationNodes(0.18);
      } else {
        this.applyExternalModulation(level, mode);
      }
    }
  }

  public start(): void {
    if (this.isRunning) return;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this.isRunning = true;
    const nowSec = performance.now() / 1000;
    this.startedAt = nowSec;
    this.phaseStartedAt = nowSec;
    this.currentPhase = 'inhale';
    this.activePhaseDuration = this.getPhaseDurationAt('inhale', nowSec);
    this.cycleCount = 0;
    this.lastTickSecond = 0;

    if (this.config.cueMode === 'ocean' || this.config.cueMode === 'both') {
      this.startOceanNoise();
    }
    this.syncBinauralState();
    this.triggerPhaseCue('inhale');
    this.onPhaseChange?.('inhale', this.activePhaseDuration, 0);
    this.emitSnapshot(nowSec);

    // 50ms interval stays active and low-CPU both on screen and in background audio tabs
    this.tickIntervalId = window.setInterval(() => {
      this.tick();
    }, 50);
  }

  public stop(): void {
    if (!this.isRunning) return;
    this.isRunning = false;
    if (this.tickIntervalId !== null) {
      clearInterval(this.tickIntervalId);
      this.tickIntervalId = null;
    }
    this.stopOceanNoise();
    this.syncBinauralState();
    if (this.externalMode === 'off' || this.externalLevel === null) {
      this.resetModulationNodes(0.35);
    }
    this.onSnapshot?.(this.getSnapshot());
  }

  public isActive(): boolean {
    return this.isRunning;
  }

  public destroy(): void {
    this.stop();
    this.stopBinaural();
    try {
      this.cueMasterGain.disconnect();
    } catch {
      // Ignore
    }
  }

  public getSnapshot(): BreathStateSnapshot {
    if (!this.isRunning) {
      return {
        running: false,
        phase: 'inhale',
        phaseLabel: PHASE_LABELS_RU.inhale,
        phaseElapsed: 0,
        phaseDuration: this.config.inhale,
        phaseRemaining: this.config.inhale,
        phaseProgress: 0,
        level: 0.25,
        cycleCount: this.cycleCount,
        sessionSeconds: 0,
        rampProgress: 0,
        effectiveInhale: this.config.inhale,
        effectiveHoldIn: this.config.holdIn,
        effectiveExhale: this.config.exhale,
        effectiveHoldOut: this.config.holdOut,
        appliedGainPercent: Math.round(this.currentAppliedGain * 100),
        appliedFilterHz: Math.round(this.currentAppliedFilterHz),
      };
    }
    const nowSec = performance.now() / 1000;
    const duration = Math.max(0.5, this.activePhaseDuration);
    const elapsed = Math.max(0, Math.min(duration, nowSec - this.phaseStartedAt));
    const progress = elapsed / duration;
    const eff = this.getEffectiveDurations(nowSec);
    return {
      running: true,
      phase: this.currentPhase,
      phaseLabel: PHASE_LABELS_RU[this.currentPhase],
      phaseElapsed: elapsed,
      phaseDuration: duration,
      phaseRemaining: Math.max(0, duration - elapsed),
      phaseProgress: progress,
      level: this.computeBreathLevel(this.currentPhase, progress),
      cycleCount: this.cycleCount,
      sessionSeconds: Math.max(0, nowSec - this.startedAt),
      rampProgress: eff.rampProgress,
      effectiveInhale: eff.inhale,
      effectiveHoldIn: eff.holdIn,
      effectiveExhale: eff.exhale,
      effectiveHoldOut: eff.holdOut,
      appliedGainPercent: Math.round(this.currentAppliedGain * 100),
      appliedFilterHz: Math.round(this.currentAppliedFilterHz),
    };
  }

  private getEffectiveDurations(nowSec: number): {
    inhale: number;
    holdIn: number;
    exhale: number;
    holdOut: number;
    rampProgress: number;
  } {
    const c = this.config;
    if (!c.rampEnabled || !this.isRunning) {
      return {
        inhale: Math.max(1, c.inhale),
        holdIn: Math.max(0, c.holdIn),
        exhale: Math.max(1, c.exhale),
        holdOut: Math.max(0, c.holdOut),
        rampProgress: 0,
      };
    }
    const rampSec = Math.max(60, c.rampDurationMin * 60);
    const progress = Math.max(0, Math.min(1, (nowSec - this.startedAt) / rampSec));
    const lerpHalf = (a: number, b: number, min: number) =>
      Math.max(min, Math.round((a + (b - a) * progress) * 2) / 2);

    return {
      inhale: lerpHalf(c.inhale, c.rampTargetInhale, 1),
      holdIn: lerpHalf(c.holdIn, c.rampTargetHoldIn, 0),
      exhale: lerpHalf(c.exhale, c.rampTargetExhale, 1),
      holdOut: lerpHalf(c.holdOut, c.rampTargetHoldOut, 0),
      rampProgress: progress,
    };
  }

  private getPhaseDurationAt(phase: BreathPhase, nowSec: number): number {
    const eff = this.getEffectiveDurations(nowSec);
    switch (phase) {
      case 'inhale':
        return eff.inhale;
      case 'holdIn':
        return eff.holdIn;
      case 'exhale':
        return eff.exhale;
      case 'holdOut':
        return eff.holdOut;
    }
  }

  private getNextPhase(phase: BreathPhase, nowSec: number): { next: BreathPhase; completedCycle: boolean } {
    const order: BreathPhase[] = ['inhale', 'holdIn', 'exhale', 'holdOut'];
    let idx = order.indexOf(phase);
    let completedCycle = false;
    for (let step = 0; step < 4; step++) {
      idx = (idx + 1) % 4;
      if (idx === 0) completedCycle = true;
      const candidate = order[idx];
      if (this.getPhaseDurationAt(candidate, nowSec) > 0) {
        return { next: candidate, completedCycle };
      }
    }
    return { next: 'inhale', completedCycle: true };
  }

  private computeBreathLevel(phase: BreathPhase, progress: number): number {
    switch (phase) {
      case 'inhale':
        return cosineEase(progress);
      case 'holdIn':
        return 1;
      case 'exhale':
        return 1 - cosineEase(progress);
      case 'holdOut':
        return 0;
    }
  }

  private tick(): void {
    if (!this.isRunning) return;
    const nowSec = performance.now() / 1000;
    const duration = this.activePhaseDuration;
    let elapsed = nowSec - this.phaseStartedAt;

    if (elapsed >= duration) {
      this.advancePhase(nowSec);
      elapsed = 0;
    } else if (this.config.secondTickEnabled) {
      const wholeSec = Math.floor(elapsed);
      if (wholeSec > this.lastTickSecond && wholeSec > 0 && wholeSec < duration) {
        this.lastTickSecond = wholeSec;
        this.playSecondTick(this.currentPhase === 'inhale' || this.currentPhase === 'holdIn');
      }
    }

    this.emitSnapshot(nowSec);
  }

  private advancePhase(nowSec: number): void {
    const { next, completedCycle } = this.getNextPhase(this.currentPhase, nowSec);
    this.currentPhase = next;
    this.phaseStartedAt = nowSec;
    this.activePhaseDuration = this.getPhaseDurationAt(next, nowSec);
    this.lastTickSecond = 0;
    if (completedCycle) {
      this.cycleCount += 1;
    }
    this.triggerPhaseCue(next);
    this.onPhaseChange?.(next, this.activePhaseDuration, this.cycleCount);
  }

  private emitSnapshot(nowSec: number): void {
    const duration = Math.max(0.5, this.activePhaseDuration);
    const elapsed = Math.max(0, Math.min(duration, nowSec - this.phaseStartedAt));
    const progress = duration > 0 ? elapsed / duration : 0;
    const level = this.computeBreathLevel(this.currentPhase, progress);
    const eff = this.getEffectiveDurations(nowSec);

    // Apply modulation to Web Audio music chain
    if (this.externalMode !== 'off' && this.externalLevel !== null) {
      this.applyExternalModulation(this.externalLevel, this.externalMode);
    } else {
      this.applyBreathModulation(level);
    }

    // Modulate ocean cue if active
    if (this.oceanGain && this.oceanFilter) {
      const t = this.ctx.currentTime;
      const targetOceanGain = 0.03 + level * 0.24;
      const targetOceanFreq = 260 + level * 920;
      this.oceanGain.gain.setTargetAtTime(targetOceanGain, t, 0.08);
      this.oceanFilter.frequency.setTargetAtTime(targetOceanFreq, t, 0.08);
    }

    // Subtle organic breathing lift on binaural background when active
    if (this.binauralGain && this.config.binauralEnabled) {
      const breathFactor = 0.82 + level * 0.18;
      this.binauralGain.gain.setTargetAtTime(
        this.config.binauralVolume * breathFactor,
        this.ctx.currentTime,
        0.12,
      );
    }

    this.onSnapshot?.({
      running: true,
      phase: this.currentPhase,
      phaseLabel: PHASE_LABELS_RU[this.currentPhase],
      phaseElapsed: elapsed,
      phaseDuration: duration,
      phaseRemaining: Math.max(0, duration - elapsed),
      phaseProgress: progress,
      level,
      cycleCount: this.cycleCount,
      sessionSeconds: Math.max(0, nowSec - this.startedAt),
      rampProgress: eff.rampProgress,
      effectiveInhale: eff.inhale,
      effectiveHoldIn: eff.holdIn,
      effectiveExhale: eff.exhale,
      effectiveHoldOut: eff.holdOut,
      appliedGainPercent: Math.round(this.currentAppliedGain * 100),
      appliedFilterHz: Math.round(this.currentAppliedFilterHz),
    });
  }

  private applyBreathModulation(level: number): void {
    const now = this.ctx.currentTime;
    const volDepth = this.config.volumeDepth;
    // Swell between (1 - volDepth * 1.12) on empty lungs up to 1.0 on full inhale
    const targetGain = Math.max(0.12, 1 - volDepth * 1.12 * (1 - level));
    this.currentAppliedGain = targetGain;
    this.modGainNode.gain.setTargetAtTime(targetGain, now, 0.07);

    const filterDepth = this.config.filterDepth;
    if (filterDepth <= 0.01) {
      this.currentAppliedFilterHz = 20000;
      this.modFilterNode.frequency.setTargetAtTime(20000, now, 0.1);
      this.modFilterNode.Q.setTargetAtTime(0.65, now, 0.1);
    } else {
      // Sweeps smoothly into warm musical midrange (~770 Hz..19.5 kHz at 65%, down to ~256 Hz at 100%)
      const minCutoff = 16000 * Math.pow(0.016, Math.pow(filterDepth, 0.72));
      const maxCutoff = 19500;
      const cutoff = minCutoff * Math.pow(maxCutoff / minCutoff, level);
      this.currentAppliedFilterHz = cutoff;
      this.modFilterNode.frequency.setTargetAtTime(cutoff, now, 0.08);
      const q = 0.68 + filterDepth * 0.65 * (1 - level * 0.35);
      this.modFilterNode.Q.setTargetAtTime(q, now, 0.1);
    }
  }

  private applyExternalModulation(envLevel: number, mode: AudioGuideFollowMode): void {
    const now = this.ctx.currentTime;
    const clamped = Math.max(0, Math.min(1, envLevel));
    if (mode === 'wave') {
      const volDepth = Math.max(0.3, this.config.volumeDepth);
      const gain = Math.max(0.14, 1 - volDepth * 1.12 * (1 - clamped));
      this.currentAppliedGain = gain;
      this.modGainNode.gain.setTargetAtTime(gain, now, 0.06);

      const filterDepth = Math.max(0.45, this.config.filterDepth);
      const minCutoff = 16000 * Math.pow(0.016, Math.pow(filterDepth, 0.72));
      const cutoff = minCutoff * Math.pow(19500 / minCutoff, clamped);
      this.currentAppliedFilterHz = cutoff;
      this.modFilterNode.frequency.setTargetAtTime(cutoff, now, 0.07);
      const q = 0.68 + filterDepth * 0.65 * (1 - clamped * 0.35);
      this.modFilterNode.Q.setTargetAtTime(q, now, 0.09);
    } else if (mode === 'duck') {
      // Gently duck music underneath voice/dictaphone instructions
      const duckGain = Math.max(0.22, 1 - clamped * 0.68);
      this.currentAppliedGain = duckGain;
      this.modGainNode.gain.setTargetAtTime(duckGain, now, 0.05);
      const cutoff = Math.max(900, 19500 - clamped * 12000);
      this.currentAppliedFilterHz = cutoff;
      this.modFilterNode.frequency.setTargetAtTime(cutoff, now, 0.08);
      this.modFilterNode.Q.setTargetAtTime(0.7, now, 0.09);
    }
  }

  private resetModulationNodes(timeConstant: number): void {
    this.currentAppliedGain = 1.0;
    this.currentAppliedFilterHz = 20000;
    const now = this.ctx.currentTime;
    this.modGainNode.gain.setTargetAtTime(1.0, now, timeConstant);
    this.modFilterNode.frequency.setTargetAtTime(20000, now, timeConstant);
    this.modFilterNode.Q.setTargetAtTime(0.65, now, timeConstant);
  }

  private triggerPhaseCue(phase: BreathPhase): void {
    if (this.config.cueMode === 'bowl' || this.config.cueMode === 'both') {
      this.playSingingBowl(phase);
    }
    if (this.config.hapticEnabled && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        if (phase === 'inhale') navigator.vibrate([35, 45, 55]);
        else if (phase === 'exhale') navigator.vibrate([60]);
        else navigator.vibrate([22]);
      } catch {
        // Ignore blocked vibration calls
      }
    }
  }

  /**
   * Warm harmonic singing-bowl tone so phase changes are unmistakable with eyes closed.
   */
  private playSingingBowl(phase: BreathPhase): void {
    if (this.ctx.state !== 'running' || this.config.cueVolume <= 0.005) return;
    const now = this.ctx.currentTime;

    // Solfeggio-inspired warm harmonic intervals:
    // Inhale = lifting (D4 ~ 293.66 Hz), Exhale = grounding (A3 ~ 220 Hz), Holds = soft fifth/octave shimmer
    const baseFreq =
      phase === 'inhale' ? 293.66 :
      phase === 'exhale' ? 220.0 :
      phase === 'holdIn' ? 440.0 : 196.0;

    const decay = phase === 'inhale' || phase === 'exhale' ? 2.4 : 1.1;
    const peakGain = phase === 'inhale' || phase === 'exhale' ? 0.24 : 0.11;

    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    const overtoneGain = this.ctx.createGain();

    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(baseFreq, now);
    osc2.type = 'sine';
    // Slight metallic Tibetan bowl harmonic ratio (2.76x produces gentle warmth)
    osc2.frequency.setValueAtTime(baseFreq * 2.0, now);
    overtoneGain.gain.setValueAtTime(0.18, now);
    overtoneGain.gain.exponentialRampToValueAtTime(0.001, now + decay * 0.6);

    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(peakGain, now + 0.045);
    env.gain.exponentialRampToValueAtTime(0.0001, now + decay);

    osc1.connect(env);
    osc2.connect(overtoneGain);
    overtoneGain.connect(env);
    env.connect(this.cueMasterGain);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + decay + 0.05);
    osc2.stop(now + decay + 0.05);
  }

  /**
   * Subtle muted wooden click every second to help hold long counts (like 22s exhale).
   */
  private playSecondTick(isRising: boolean): void {
    if (this.ctx.state !== 'running' || this.config.cueVolume <= 0.005) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'triangle';
    const startFreq = isRising ? 540 : 420;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(startFreq * 0.55, now + 0.045);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.075, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);

    osc.connect(gain);
    gain.connect(this.cueMasterGain);
    osc.start(now);
    osc.stop(now + 0.065);
  }

  private ensureNoiseBuffer(): AudioBuffer {
    if (this.noiseBuffer) return this.noiseBuffer;
    const length = this.ctx.sampleRate * 4;
    const buf = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    // Soft pink-ish noise (Paul Kellet's filter)
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.055;
      b6 = white * 0.115926;
    }
    this.noiseBuffer = buf;
    return buf;
  }

  private startOceanNoise(): void {
    if (this.oceanSource) return;
    const source = this.ctx.createBufferSource();
    source.buffer = this.ensureNoiseBuffer();
    source.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 340;
    filter.Q.value = 0.7;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, this.ctx.currentTime);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.cueMasterGain);
    source.start();

    this.oceanSource = source;
    this.oceanFilter = filter;
    this.oceanGain = gain;
  }

  private stopOceanNoise(): void {
    if (!this.oceanSource) return;
    const src = this.oceanSource;
    const g = this.oceanGain;
    this.oceanSource = null;
    this.oceanFilter = null;
    this.oceanGain = null;

    if (g) {
      const now = this.ctx.currentTime;
      g.gain.cancelScheduledValues(now);
      g.gain.setValueAtTime(g.gain.value, now);
      g.gain.linearRampToValueAtTime(0.0001, now + 0.25);
    }
    window.setTimeout(() => {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // Ignore
      }
    }, 300);
  }

  // ===== Stereo Binaural Beats Synthesizer (Left/Right Ear Sine Pair) =====

  private syncBinauralState(): void {
    const shouldPlay =
      this.config.binauralEnabled && (this.isRunning || this.config.binauralAlwaysOn);

    if (shouldPlay) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      if (!this.binauralLeftOsc || !this.binauralRightOsc || !this.binauralGain) {
        this.startBinaural();
      } else {
        const now = this.ctx.currentTime;
        const halfBeat = this.config.binauralBeatHz / 2;
        const leftHz = Math.max(40, this.config.binauralBaseHz - halfBeat);
        const rightHz = this.config.binauralBaseHz + halfBeat;
        this.binauralLeftOsc.frequency.setTargetAtTime(leftHz, now, 0.08);
        this.binauralRightOsc.frequency.setTargetAtTime(rightHz, now, 0.08);
        if (!this.isRunning) {
          this.binauralGain.gain.setTargetAtTime(this.config.binauralVolume, now, 0.12);
        }
      }
    } else if (this.binauralLeftOsc) {
      this.stopBinaural();
    }
  }

  private startBinaural(): void {
    const now = this.ctx.currentTime;
    const halfBeat = this.config.binauralBeatHz / 2;
    const leftOsc = this.ctx.createOscillator();
    const rightOsc = this.ctx.createOscillator();
    leftOsc.type = 'sine';
    rightOsc.type = 'sine';
    leftOsc.frequency.setValueAtTime(Math.max(40, this.config.binauralBaseHz - halfBeat), now);
    rightOsc.frequency.setValueAtTime(this.config.binauralBaseHz + halfBeat, now);

    const merger = this.ctx.createChannelMerger(2);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(Math.max(0.0001, this.config.binauralVolume), now + 0.45);

    leftOsc.connect(merger, 0, 0);
    rightOsc.connect(merger, 0, 1);
    merger.connect(gain);
    gain.connect(this.cueDestination);

    leftOsc.start(now);
    rightOsc.start(now);

    this.binauralLeftOsc = leftOsc;
    this.binauralRightOsc = rightOsc;
    this.binauralMerger = merger;
    this.binauralGain = gain;
  }

  private stopBinaural(): void {
    const left = this.binauralLeftOsc;
    const right = this.binauralRightOsc;
    const merger = this.binauralMerger;
    const gain = this.binauralGain;
    this.binauralLeftOsc = null;
    this.binauralRightOsc = null;
    this.binauralMerger = null;
    this.binauralGain = null;

    if (gain) {
      const now = this.ctx.currentTime;
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
      gain.gain.linearRampToValueAtTime(0.0001, now + 0.3);
    }
    window.setTimeout(() => {
      try {
        left?.stop();
        right?.stop();
        left?.disconnect();
        right?.disconnect();
        merger?.disconnect();
        gain?.disconnect();
      } catch {
        // Ignore already stopped oscillators
      }
    }, 360);
  }
}
