/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface AnalyzedAudioRhythm {
  duration: number;
  sampleRate: number;
  channels: number;
  /** Downsampled peak amplitudes (0..1) for waveform canvas rendering */
  waveformPeaks: Float32Array;
  /** Smoothed slow envelope (0..1) sampled at envelopeHz for breathing detection */
  slowEnvelope: Float32Array;
  envelopeHz: number;
  /** Estimated tempo clamped into Lyria's 60..200 BPM range (null if unmeasurable) */
  detectedBpm: number | null;
  bpmConfidence: number;
  /** Estimated breathing cycle from slow amplitude swells (null if not cyclic) */
  detectedInhaleSec: number | null;
  detectedExhaleSec: number | null;
  detectedCycleSec: number | null;
}

/**
 * Computes a mono mixdown from an AudioBuffer without allocating excess copies.
 */
function getMonoChannel(buffer: AudioBuffer): Float32Array {
  const { numberOfChannels, length } = buffer;
  if (numberOfChannels === 1) {
    return buffer.getChannelData(0);
  }
  const mono = new Float32Array(length);
  const inv = 1 / numberOfChannels;
  for (let ch = 0; ch < numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      mono[i] += data[i] * inv;
    }
  }
  return mono;
}

/**
 * Estimates BPM using onset flux autocorrelation on a 100 Hz RMS envelope.
 * Searches lags corresponding to 50..200 BPM and folds into Lyria's 60..200 BPM range.
 */
function estimateBpm(mono: Float32Array, sampleRate: number): { bpm: number | null; confidence: number } {
  const duration = mono.length / sampleRate;
  if (duration < 1.5) return { bpm: null, confidence: 0 };

  // Analyze up to the first 90 seconds to keep mobile decoding instant
  const maxSamples = Math.min(mono.length, Math.floor(sampleRate * 90));
  const envRate = 100; // 10ms frames
  const hop = Math.max(1, Math.floor(sampleRate / envRate));
  const frameCount = Math.floor(maxSamples / hop);
  if (frameCount < 150) return { bpm: null, confidence: 0 };

  const rms = new Float32Array(frameCount);
  for (let f = 0; f < frameCount; f++) {
    let sum = 0;
    const start = f * hop;
    const end = Math.min(maxSamples, start + hop);
    for (let i = start; i < end; i++) {
      const s = mono[i];
      sum += s * s;
    }
    rms[f] = Math.sqrt(sum / (end - start));
  }

  // Half-wave rectified first-order difference (onset energy novelty)
  const flux = new Float32Array(frameCount);
  let fluxMean = 0;
  for (let f = 1; f < frameCount; f++) {
    const diff = rms[f] - rms[f - 1];
    flux[f] = diff > 0 ? diff : 0;
    fluxMean += flux[f];
  }
  fluxMean /= frameCount;
  if (fluxMean < 1e-5) return { bpm: null, confidence: 0 };

  // Zero-mean flux for clean autocorrelation
  let energy = 0;
  for (let f = 0; f < frameCount; f++) {
    const v = flux[f] - fluxMean;
    flux[f] = v;
    energy += v * v;
  }
  if (energy < 1e-9) return { bpm: null, confidence: 0 };

  const minLag = Math.max(1, Math.floor((envRate * 60) / 190)); // ~190 BPM
  const maxLag = Math.min(Math.floor(frameCount / 2), Math.ceil((envRate * 60) / 50)); // ~50 BPM
  if (maxLag <= minLag) return { bpm: null, confidence: 0 };

  let bestLag = minLag;
  let bestScore = -Infinity;
  let scoreSum = 0;
  let scoreCount = 0;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    const limit = frameCount - lag;
    for (let i = 0; i < limit; i++) {
      corr += flux[i] * flux[i + lag];
    }
    const normalized = corr / limit;
    // Slight perceptual weighting favoring calm meditation tempos (60..130 BPM)
    const candidateBpm = (envRate * 60) / lag;
    const tempoPrior = 1 - Math.min(0.25, Math.abs(candidateBpm - 92) / 360);
    const weighted = normalized * tempoPrior;

    scoreSum += Math.max(0, normalized);
    scoreCount++;
    if (weighted > bestScore) {
      bestScore = weighted;
      bestLag = lag;
    }
  }

  const avgPos = scoreCount > 0 ? scoreSum / scoreCount : 0;
  const rawBpm = (envRate * 60) / bestLag;
  let folded = rawBpm;
  while (folded < 60) folded *= 2;
  while (folded > 200) folded /= 2;
  const bpm = Math.round(Math.max(60, Math.min(200, folded)));

  const confidence = avgPos > 0 ? Math.max(0, Math.min(1, (bestScore / (avgPos * 3.5)))) : 0;
  return { bpm, confidence };
}

/**
 * Estimates slow cyclic breathing inhale/exhale durations from a low-pass RMS envelope.
 * Detects cycles between 3s and 60s (e.g. 2+2=4s up to 7+22=29s or longer).
 */
function estimateBreathCycle(
  mono: Float32Array,
  sampleRate: number,
): {
  slowEnvelope: Float32Array;
  envelopeHz: number;
  inhaleSec: number | null;
  exhaleSec: number | null;
  cycleSec: number | null;
} {
  const envelopeHz = 10; // 100ms per sample
  const hop = Math.max(1, Math.floor(sampleRate / envelopeHz));
  const totalFrames = Math.max(1, Math.floor(mono.length / hop));
  const rawEnv = new Float32Array(totalFrames);

  let peak = 0;
  for (let f = 0; f < totalFrames; f++) {
    let sum = 0;
    const start = f * hop;
    const end = Math.min(mono.length, start + hop);
    for (let i = start; i < end; i++) {
      const s = mono[i];
      sum += s * s;
    }
    const val = Math.sqrt(sum / Math.max(1, end - start));
    rawEnv[f] = val;
    if (val > peak) peak = val;
  }

  // Smooth with a ~0.5s moving average window
  const slowEnvelope = new Float32Array(totalFrames);
  const halfWin = 3;
  const scale = peak > 1e-6 ? 1 / peak : 1;
  for (let f = 0; f < totalFrames; f++) {
    let acc = 0;
    let cnt = 0;
    const lo = Math.max(0, f - halfWin);
    const hi = Math.min(totalFrames - 1, f + halfWin);
    for (let j = lo; j <= hi; j++) {
      acc += rawEnv[j];
      cnt++;
    }
    slowEnvelope[f] = (acc / cnt) * scale;
  }

  // Need at least 5 seconds of audio to estimate a breathing cycle
  const analysisFrames = Math.min(totalFrames, envelopeHz * 180);
  if (analysisFrames < envelopeHz * 5) {
    return { slowEnvelope, envelopeHz, inhaleSec: null, exhaleSec: null, cycleSec: null };
  }

  let mean = 0;
  for (let i = 0; i < analysisFrames; i++) mean += slowEnvelope[i];
  mean /= analysisFrames;

  // Autocorrelation for cycle lengths from 3s to 45s
  const minLag = envelopeHz * 3;
  const maxLag = Math.min(Math.floor(analysisFrames * 0.55), envelopeHz * 45);
  if (maxLag <= minLag) {
    return { slowEnvelope, envelopeHz, inhaleSec: null, exhaleSec: null, cycleSec: null };
  }

  let bestLag = -1;
  let bestCorr = 0;
  let variance = 0;
  for (let i = 0; i < analysisFrames; i++) {
    const d = slowEnvelope[i] - mean;
    variance += d * d;
  }
  variance /= analysisFrames;
  if (variance < 0.002) {
    return { slowEnvelope, envelopeHz, inhaleSec: null, exhaleSec: null, cycleSec: null };
  }

  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    const n = analysisFrames - lag;
    for (let i = 0; i < n; i++) {
      sum += (slowEnvelope[i] - mean) * (slowEnvelope[i + lag] - mean);
    }
    const corr = sum / (n * variance);
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }

  if (bestLag < 0 || bestCorr < 0.16) {
    return { slowEnvelope, envelopeHz, inhaleSec: null, exhaleSec: null, cycleSec: null };
  }

  const cycleSec = Math.round((bestLag / envelopeHz) * 2) / 2;

  // Fold the envelope onto one average cycle to estimate inhale (rise) vs exhale (fall) ratio
  const avgCycle = new Float32Array(bestLag);
  const counts = new Float32Array(bestLag);
  for (let i = 0; i < analysisFrames; i++) {
    const idx = i % bestLag;
    avgCycle[idx] += slowEnvelope[i];
    counts[idx] += 1;
  }
  let minIdx = 0;
  let maxIdx = 0;
  for (let i = 0; i < bestLag; i++) {
    avgCycle[i] /= Math.max(1, counts[i]);
    if (avgCycle[i] < avgCycle[minIdx]) minIdx = i;
    if (avgCycle[i] > avgCycle[maxIdx]) maxIdx = i;
  }

  // Distance from trough (minIdx) to peak (maxIdx) represents rising inhale segment
  const riseFrames = (maxIdx - minIdx + bestLag) % bestLag;
  const fallFrames = bestLag - riseFrames;

  let inhaleSec = Math.round((riseFrames / envelopeHz) * 2) / 2;
  let exhaleSec = Math.round((fallFrames / envelopeHz) * 2) / 2;

  if (inhaleSec < 1 || exhaleSec < 1) {
    inhaleSec = Math.max(1, Math.round((cycleSec / 2) * 2) / 2);
    exhaleSec = Math.max(1, Math.round((cycleSec - inhaleSec) * 2) / 2);
  }

  return { slowEnvelope, envelopeHz, inhaleSec, exhaleSec, cycleSec };
}

/**
 * Analyzes an AudioBuffer offline to extract waveform peaks, BPM, and slow breath envelope.
 */
export function analyzeAudioRhythm(buffer: AudioBuffer, waveformBars = 180): AnalyzedAudioRhythm {
  const mono = getMonoChannel(buffer);
  const { sampleRate, numberOfChannels, duration } = buffer;

  // Waveform peak bars for canvas display
  const waveformPeaks = new Float32Array(waveformBars);
  const blockSize = Math.max(1, Math.floor(mono.length / waveformBars));
  let maxPeak = 0;
  for (let b = 0; b < waveformBars; b++) {
    const start = b * blockSize;
    const end = Math.min(mono.length, start + blockSize);
    const step = Math.max(1, Math.floor((end - start) / 64));
    let localMax = 0;
    for (let i = start; i < end; i += step) {
      const a = Math.abs(mono[i]);
      if (a > localMax) localMax = a;
    }
    waveformPeaks[b] = localMax;
    if (localMax > maxPeak) maxPeak = localMax;
  }
  if (maxPeak > 1e-6) {
    for (let b = 0; b < waveformBars; b++) {
      waveformPeaks[b] /= maxPeak;
    }
  }

  const bpmResult = estimateBpm(mono, sampleRate);
  const breathResult = estimateBreathCycle(mono, sampleRate);

  return {
    duration,
    sampleRate,
    channels: numberOfChannels,
    waveformPeaks,
    slowEnvelope: breathResult.slowEnvelope,
    envelopeHz: breathResult.envelopeHz,
    detectedBpm: bpmResult.bpm,
    bpmConfidence: bpmResult.confidence,
    detectedInhaleSec: breathResult.inhaleSec,
    detectedExhaleSec: breathResult.exhaleSec,
    detectedCycleSec: breathResult.cycleSec,
  };
}

/**
 * Calculates a Lyria-compatible BPM (60..120) whose beats align evenly with a breathing cycle.
 */
export function computeAlignedBreathBpm(
  inhale: number,
  holdIn: number,
  exhale: number,
  holdOut: number,
): number {
  const total = Math.max(2, inhale + holdIn + exhale + holdOut);
  // 60 BPM = 1 beat per exact second — always accurate when phases are integer seconds.
  // Check calm tempos between 60 and 96 BPM that divide nicely into all active phases.
  const activePhases = [inhale, holdIn, exhale, holdOut].filter((d) => d > 0);
  const candidates = [60, 64, 66, 68, 72, 75, 80, 84, 90, 96];

  let bestBpm = 60;
  let bestError = Infinity;

  for (const bpm of candidates) {
    const beatsPerSec = bpm / 60;
    let phaseError = 0;
    for (const sec of activePhases) {
      const beats = sec * beatsPerSec;
      phaseError += Math.abs(beats - Math.round(beats));
    }
    // Prefer calmer BPM for longer meditation cycles (> 14s)
    const targetBpm = total >= 18 ? 60 : total >= 12 ? 66 : total >= 8 ? 72 : 80;
    const tempoPenalty = Math.abs(bpm - targetBpm) * 0.008;
    const score = phaseError + tempoPenalty;
    if (score < bestError) {
      bestError = score;
      bestBpm = bpm;
    }
  }

  return bestBpm;
}
