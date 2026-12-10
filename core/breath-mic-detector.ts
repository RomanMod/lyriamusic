/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type BreathMicMode = 'off' | 'measure' | 'live';
export type LiveBreathState = 'calibrating' | 'inhale' | 'holdIn' | 'exhale' | 'holdOut';

export interface MicInputDeviceInfo {
  deviceId: string;
  label: string;
}

export interface BreathMicSnapshot {
  mode: BreathMicMode;
  active: boolean;
  calibrating: boolean;
  calibrationRemainingSec: number;
  phase: LiveBreathState;
  phaseLabel: string;
  /** Filtered breath airflow meter 0..1 */
  signalLevel: number;
  /** Smooth lung-volume wave 0..1 that modulates music */
  breathWaveLevel: number;
  /** Measured inhale duration (median/rounded half-second, null until measured) */
  measuredInhaleSec: number | null;
  /** Measured exhale duration (median/rounded half-second, null until measured) */
  measuredExhaleSec: number | null;
  /** Measured pause/hold duration if significant */
  measuredPauseSec: number | null;
  detectedCycles: number;
  measureDurationSec: number;
  measureRemainingSec: number;
  elapsedSec: number;
  sensitivity: number;
  speakerEchoMode: boolean;
  selectedDeviceId: string;
  devices: MicInputDeviceInfo[];
  error: string | null;
}

export interface BreathMicStartOptions {
  mode: 'measure' | 'live';
  measureDurationSec?: number;
  sensitivity?: number;
  speakerEchoMode?: boolean;
  deviceId?: string;
}

const PHASE_LABELS: Record<LiveBreathState, string> = {
  calibrating: 'Калибровка тишины…',
  inhale: 'Вдох',
  holdIn: 'Задержка',
  exhale: 'Выдох',
  holdOut: 'Пауза',
};

function medianHalfSec(values: number[], minVal = 1, maxVal = 60): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const med =
    sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
  const clamped = Math.max(minVal, Math.min(maxVal, med));
  return Math.round(clamped * 2) / 2;
}

export function createInitialBreathMicSnapshot(): BreathMicSnapshot {
  return {
    mode: 'off',
    active: false,
    calibrating: false,
    calibrationRemainingSec: 0,
    phase: 'calibrating',
    phaseLabel: 'Микрофон выкл',
    signalLevel: 0,
    breathWaveLevel: 0.25,
    measuredInhaleSec: null,
    measuredExhaleSec: null,
    measuredPauseSec: null,
    detectedCycles: 0,
    measureDurationSec: 30,
    measureRemainingSec: 30,
    elapsedSec: 0,
    sensitivity: 1.0,
    speakerEchoMode: false,
    selectedDeviceId: '',
    devices: [],
    error: null,
  };
}

/**
 * Local Web Audio microphone breath tracker & rhythm calibrator.
 * Supports two complementary modes:
 * 1) 'measure': 30–60s capture to determine inhale/exhale durations, then stops & frees mic.
 * 2) 'live': continuous real-time breath-phase tracking driving music modulation directly.
 */
export class BreathMicDetector {
  private ctx: AudioContext;
  private stream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private hpFilter: BiquadFilterNode | null = null;
  private lpFilter: BiquadFilterNode | null = null;
  private analyser: AnalyserNode | null = null;
  private timeData = new Float32Array(512);
  private tickIntervalId: number | null = null;

  private mode: BreathMicMode = 'off';
  private active = false;
  private startedAtSec = 0;
  private measureDurationSec = 30;
  private sensitivity = 1.0;
  private speakerEchoMode = false;
  private selectedDeviceId = '';
  private devices: MicInputDeviceInfo[] = [];
  private lastError: string | null = null;

  // Calibration & adaptive floor
  private calibrationSec = 2.0;
  private calibrationSamples: number[] = [];
  private noiseFloor = 0.008;
  private dynamicPeak = 0.04;
  private smoothedRms = 0;

  // Phase state machine
  private phase: LiveBreathState = 'calibrating';
  private phaseEnteredAtSec = 0;
  private lastActiveBreathKind: 'inhale' | 'exhale' = 'exhale';
  private aboveEnterMs = 0;
  private belowExitMs = 0;
  private lastTickSec = 0;
  private breathWaveLevel = 0.25;
  private signalLevel = 0;

  // Recorded completed phase durations
  private inhaleDurations: number[] = [];
  private exhaleDurations: number[] = [];
  private pauseDurations: number[] = [];

  private onSnapshot?: (snapshot: BreathMicSnapshot) => void;
  private onMeasureComplete?: (result: {
    inhale: number | null;
    exhale: number | null;
    pause: number | null;
    cycles: number;
  }) => void;

  constructor(
    ctx: AudioContext,
    callbacks?: {
      onSnapshot?: (snapshot: BreathMicSnapshot) => void;
      onMeasureComplete?: (result: {
        inhale: number | null;
        exhale: number | null;
        pause: number | null;
        cycles: number;
      }) => void;
    },
  ) {
    this.ctx = ctx;
    this.onSnapshot = callbacks?.onSnapshot;
    this.onMeasureComplete = callbacks?.onMeasureComplete;
  }

  public getSnapshot(): BreathMicSnapshot {
    const nowSec = performance.now() / 1000;
    const elapsedSec = this.active ? Math.max(0, nowSec - this.startedAtSec) : 0;
    const calibrating = this.active && elapsedSec < this.calibrationSec;
    const calibrationRemainingSec = calibrating ? Math.max(0, this.calibrationSec - elapsedSec) : 0;
    const measureRemainingSec =
      this.active && this.mode === 'measure'
        ? Math.max(0, this.measureDurationSec - elapsedSec)
        : this.measureDurationSec;

    return {
      mode: this.mode,
      active: this.active,
      calibrating,
      calibrationRemainingSec,
      phase: this.active ? this.phase : 'calibrating',
      phaseLabel: this.active ? PHASE_LABELS[this.phase] : 'Микрофон выкл',
      signalLevel: this.signalLevel,
      breathWaveLevel: this.breathWaveLevel,
      measuredInhaleSec: medianHalfSec(this.inhaleDurations),
      measuredExhaleSec: medianHalfSec(this.exhaleDurations),
      measuredPauseSec: medianHalfSec(this.pauseDurations, 0, 30),
      detectedCycles: Math.min(this.inhaleDurations.length, this.exhaleDurations.length),
      measureDurationSec: this.measureDurationSec,
      measureRemainingSec,
      elapsedSec,
      sensitivity: this.sensitivity,
      speakerEchoMode: this.speakerEchoMode,
      selectedDeviceId: this.selectedDeviceId,
      devices: this.devices,
      error: this.lastError,
    };
  }

  public async refreshDevices(): Promise<MicInputDeviceInfo[]> {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.enumerateDevices !== 'function'
    ) {
      return [];
    }
    try {
      const list = await navigator.mediaDevices.enumerateDevices();
      const inputs = list
        .filter((d) => d.kind === 'audioinput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label || `Микрофон ${idx + 1}`,
        }));
      this.devices = inputs;
      return inputs;
    } catch {
      return [];
    }
  }

  public updateSettings(patch: {
    sensitivity?: number;
    speakerEchoMode?: boolean;
    measureDurationSec?: number;
    selectedDeviceId?: string;
  }): void {
    if (typeof patch.sensitivity === 'number') {
      this.sensitivity = Math.max(0.4, Math.min(2.2, patch.sensitivity));
    }
    if (typeof patch.speakerEchoMode === 'boolean') {
      this.speakerEchoMode = patch.speakerEchoMode;
    }
    if (typeof patch.measureDurationSec === 'number') {
      this.measureDurationSec = Math.max(15, Math.min(90, Math.round(patch.measureDurationSec)));
    }
    if (typeof patch.selectedDeviceId === 'string') {
      this.selectedDeviceId = patch.selectedDeviceId;
    }
    this.onSnapshot?.(this.getSnapshot());
  }

  public async start(options: BreathMicStartOptions): Promise<boolean> {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      this.lastError = 'Микрофон не поддерживается в этом браузере.';
      this.onSnapshot?.(this.getSnapshot());
      return false;
    }

    this.stop(false);

    if (typeof options.measureDurationSec === 'number') {
      this.measureDurationSec = Math.max(15, Math.min(90, Math.round(options.measureDurationSec)));
    }
    if (typeof options.sensitivity === 'number') {
      this.sensitivity = Math.max(0.4, Math.min(2.2, options.sensitivity));
    }
    if (typeof options.speakerEchoMode === 'boolean') {
      this.speakerEchoMode = options.speakerEchoMode;
    }
    if (typeof options.deviceId === 'string') {
      this.selectedDeviceId = options.deviceId;
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume().catch(() => {});
    }

    const audioConstraints: MediaTrackConstraints = {
      // Keep AGC off so pauses do not amplify room noise into false breaths
      echoCancellation: this.speakerEchoMode,
      noiseSuppression: this.speakerEchoMode,
      autoGainControl: false,
    };
    if (this.selectedDeviceId) {
      audioConstraints.deviceId = { exact: this.selectedDeviceId };
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      this.stream = stream;

      const source = this.ctx.createMediaStreamSource(stream);
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 160; // Reject room rumble & handling thuds

      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 2800; // Focus on breath airflow band

      const analyser = this.ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.45;

      source.connect(hp);
      hp.connect(lp);
      lp.connect(analyser);

      this.sourceNode = source;
      this.hpFilter = hp;
      this.lpFilter = lp;
      this.analyser = analyser;

      await this.refreshDevices();
      const activeTrack = stream.getAudioTracks()[0];
      const trackDeviceId = activeTrack?.getSettings?.().deviceId;
      if (trackDeviceId && !this.selectedDeviceId) {
        this.selectedDeviceId = trackDeviceId;
      }

      const nowSec = performance.now() / 1000;
      this.mode = options.mode;
      this.active = true;
      this.lastError = null;
      this.startedAtSec = nowSec;
      this.phaseEnteredAtSec = nowSec;
      this.lastTickSec = nowSec;
      this.calibrationSamples = [];
      this.noiseFloor = 0.006;
      this.dynamicPeak = 0.03;
      this.smoothedRms = 0;
      this.phase = 'calibrating';
      this.lastActiveBreathKind = 'exhale'; // Next detected airflow becomes 'inhale'
      this.aboveEnterMs = 0;
      this.belowExitMs = 0;
      this.breathWaveLevel = 0.25;
      this.signalLevel = 0;
      this.inhaleDurations = [];
      this.exhaleDurations = [];
      this.pauseDurations = [];

      this.onSnapshot?.(this.getSnapshot());
      this.tickIntervalId = window.setInterval(() => this.tick(), 50);
      return true;
    } catch (err: any) {
      this.releaseAudioResources();
      const denied = err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError';
      this.lastError = denied
        ? 'Нет доступа к микрофону. Разрешите доступ в браузере и повторите.'
        : 'Не удалось запустить микрофон. Проверьте выбранное устройство.';
      this.mode = 'off';
      this.active = false;
      this.onSnapshot?.(this.getSnapshot());
      return false;
    }
  }

  /**
   * Re-runs the 2-second quiet room floor calibration without dropping the stream.
   */
  public recalibrate(): void {
    if (!this.active) return;
    const nowSec = performance.now() / 1000;
    this.startedAtSec = nowSec;
    this.phaseEnteredAtSec = nowSec;
    this.calibrationSamples = [];
    this.phase = 'calibrating';
    this.aboveEnterMs = 0;
    this.belowExitMs = 0;
    this.onSnapshot?.(this.getSnapshot());
  }

  /**
   * Manual tap/assist override to align phase polarity ('inhale' or 'exhale') at any moment.
   */
  public markPhase(kind: 'inhale' | 'exhale'): void {
    if (!this.active) return;
    const nowSec = performance.now() / 1000;
    // Skip remaining calibration if user manually taps phase start
    if (this.phase === 'calibrating') {
      this.startedAtSec = Math.min(this.startedAtSec, nowSec - this.calibrationSec - 0.1);
    } else {
      this.recordCompletedPhase(this.phase, nowSec - this.phaseEnteredAtSec);
    }
    this.phase = kind;
    this.phaseEnteredAtSec = nowSec;
    this.lastActiveBreathKind = kind;
    this.aboveEnterMs = 0;
    this.belowExitMs = 0;
    this.onSnapshot?.(this.getSnapshot());
  }

  public finishMeasurementNow(): void {
    if (!this.active || this.mode !== 'measure') return;
    const nowSec = performance.now() / 1000;
    this.recordCompletedPhase(this.phase, nowSec - this.phaseEnteredAtSec);
    const result = {
      inhale: medianHalfSec(this.inhaleDurations),
      exhale: medianHalfSec(this.exhaleDurations),
      pause: medianHalfSec(this.pauseDurations, 0, 30),
      cycles: Math.min(this.inhaleDurations.length, this.exhaleDurations.length),
    };
    this.stop(true);
    this.onMeasureComplete?.(result);
  }

  public stop(emit = true): void {
    const wasActive = this.active;
    this.releaseAudioResources();
    this.active = false;
    this.mode = 'off';
    this.signalLevel = 0;
    if (emit && wasActive) {
      this.onSnapshot?.(this.getSnapshot());
    }
  }

  public destroy(): void {
    this.stop(false);
  }

  private releaseAudioResources(): void {
    if (this.tickIntervalId !== null) {
      clearInterval(this.tickIntervalId);
      this.tickIntervalId = null;
    }
    try {
      this.sourceNode?.disconnect();
      this.hpFilter?.disconnect();
      this.lpFilter?.disconnect();
      this.analyser?.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    this.sourceNode = null;
    this.hpFilter = null;
    this.lpFilter = null;
    this.analyser = null;

    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      }
      this.stream = null;
    }
  }

  private tick(): void {
    if (!this.active || !this.analyser) return;
    const nowSec = performance.now() / 1000;
    const dt = Math.max(0.01, Math.min(0.25, nowSec - this.lastTickSec));
    const dtMs = dt * 1000;
    this.lastTickSec = nowSec;
    const elapsedSec = nowSec - this.startedAtSec;

    this.analyser.getFloatTimeDomainData(this.timeData);
    let sum = 0;
    for (let i = 0; i < this.timeData.length; i++) {
      const s = this.timeData[i];
      sum += s * s;
    }
    const rms = Math.sqrt(sum / this.timeData.length);
    this.smoothedRms = this.smoothedRms * 0.72 + rms * 0.28;

    // 1) Initial 2-second quiet room noise-floor calibration
    if (elapsedSec < this.calibrationSec) {
      this.phase = 'calibrating';
      this.calibrationSamples.push(this.smoothedRms);
      const sorted = [...this.calibrationSamples].sort((a, b) => a - b);
      // Use 65th percentile of quiet calibration as floor so tiny bumps don't skew it
      const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.65));
      this.noiseFloor = Math.max(0.0015, sorted[idx] || 0.004);
      this.dynamicPeak = Math.max(this.noiseFloor * 4, 0.02);
      this.signalLevel = Math.min(1, this.smoothedRms / Math.max(0.015, this.dynamicPeak));
      this.onSnapshot?.(this.getSnapshot());
      return;
    }

    // Transition out of calibration into pause waiting for first breath
    if (this.phase === 'calibrating') {
      this.phase = 'holdOut';
      this.phaseEnteredAtSec = nowSec;
      this.lastActiveBreathKind = 'exhale';
    }

    // Track gentle peak envelope for meter display
    if (this.smoothedRms > this.dynamicPeak) {
      this.dynamicPeak = this.dynamicPeak * 0.85 + this.smoothedRms * 0.15;
    } else {
      this.dynamicPeak = Math.max(this.noiseFloor * 3.5, this.dynamicPeak * 0.996);
    }

    const enterRatio = Math.max(1.25, 2.05 / this.sensitivity);
    const exitRatio = Math.max(1.08, 1.38 / this.sensitivity);
    const enterThreshold = Math.max(0.0025, this.noiseFloor * enterRatio);
    const exitThreshold = Math.max(0.0018, this.noiseFloor * exitRatio);

    this.signalLevel = Math.max(
      0,
      Math.min(1, (this.smoothedRms - this.noiseFloor * 0.75) / Math.max(0.005, this.dynamicPeak - this.noiseFloor * 0.75)),
    );

    const isQuietPhase = this.phase === 'holdIn' || this.phase === 'holdOut';
    const phaseDur = nowSec - this.phaseEnteredAtSec;

    // Very slowly adapt noise floor downwards if room gets quieter during pauses
    if (isQuietPhase && this.smoothedRms < this.noiseFloor * 1.15) {
      this.noiseFloor = Math.max(0.0012, this.noiseFloor * 0.992 + this.smoothedRms * 0.008);
    }

    if (isQuietPhase) {
      if (this.smoothedRms >= enterThreshold) {
        this.aboveEnterMs += dtMs;
      } else {
        this.aboveEnterMs = Math.max(0, this.aboveEnterMs - dtMs * 1.5);
      }

      // Require >= 160ms sustained airflow to enter breath phase (ignores brief clicks)
      if (this.aboveEnterMs >= 160) {
        this.recordCompletedPhase(this.phase, phaseDur);
        const nextKind: 'inhale' | 'exhale' =
          this.lastActiveBreathKind === 'exhale' ? 'inhale' : 'exhale';
        this.phase = nextKind;
        this.lastActiveBreathKind = nextKind;
        this.phaseEnteredAtSec = nowSec;
        this.aboveEnterMs = 0;
        this.belowExitMs = 0;
      }
    } else {
      // Currently in 'inhale' or 'exhale'
      if (this.smoothedRms < exitThreshold) {
        this.belowExitMs += dtMs;
      } else {
        this.belowExitMs = 0;
      }

      // Require >= 300ms quiet drop to end a breath phase cleanly
      if (this.belowExitMs >= 300 && phaseDur >= 0.7) {
        this.recordCompletedPhase(this.phase, phaseDur);
        this.phase = this.phase === 'inhale' ? 'holdIn' : 'holdOut';
        this.phaseEnteredAtSec = nowSec;
        this.belowExitMs = 0;
        this.aboveEnterMs = 0;
      } else if (phaseDur > 28) {
        // Safety cap against stuck noisy phase
        this.phase = 'holdOut';
        this.phaseEnteredAtSec = nowSec;
        this.belowExitMs = 0;
      }
    }

    // Update smooth breath wave 0..1 that guides music filter & swell
    const activeStrength = Math.max(0.35, Math.min(1, 0.45 + this.signalLevel * 0.55));
    if (this.phase === 'inhale') {
      this.breathWaveLevel = Math.min(1, this.breathWaveLevel + dt * 0.28 * activeStrength);
    } else if (this.phase === 'holdIn') {
      this.breathWaveLevel = Math.min(1, this.breathWaveLevel + dt * 0.05);
    } else if (this.phase === 'exhale') {
      this.breathWaveLevel = Math.max(0, this.breathWaveLevel - dt * 0.22 * activeStrength);
    } else {
      // holdOut
      this.breathWaveLevel = Math.max(0, this.breathWaveLevel - dt * 0.08);
    }

    // Check auto-completion for measure mode
    if (this.mode === 'measure' && elapsedSec >= this.measureDurationSec) {
      this.finishMeasurementNow();
      return;
    }

    this.onSnapshot?.(this.getSnapshot());
  }

  private recordCompletedPhase(phase: LiveBreathState, durationSec: number): void {
    if (phase === 'inhale' && durationSec >= 0.8 && durationSec <= 60) {
      this.inhaleDurations.push(durationSec);
      if (this.inhaleDurations.length > 16) this.inhaleDurations.shift();
    } else if (phase === 'exhale' && durationSec >= 0.8 && durationSec <= 60) {
      this.exhaleDurations.push(durationSec);
      if (this.exhaleDurations.length > 16) this.exhaleDurations.shift();
    } else if ((phase === 'holdOut' || phase === 'holdIn') && durationSec >= 1.2 && durationSec <= 30) {
      this.pauseDurations.push(durationSec);
      if (this.pauseDurations.length > 16) this.pauseDurations.shift();
    }
  }
}
