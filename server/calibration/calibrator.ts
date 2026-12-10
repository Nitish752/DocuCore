import type { FieldValueOrigin } from '../../shared/types.ts';

export interface ConfidenceSignals {
  ocrConfidence: number; // [0..1]
  groundingScore: number; // [0..1]
  normalizationClean: boolean;
  deterministicSupport: number; // 1.0 passed, 0.0 failed rule touching field, 0.75 neutral
  valueOrigin: FieldValueOrigin;
  crossPassAgreement?: number; // [0..1]
}

export interface CalibratedConfidenceResult {
  calibratedConfidence: number;
  calibrationVersion: string;
  rawScore: number;
}

export interface IsotonicBin {
  upperBound: number;
  calibratedProb: number;
}

/**
 * Default monotonic piecewise calibration map (cold-start conservative prior before Phase 10 fit).
 * Caps unverified predictions below 0.96 so low-grounding fields never falsely auto-approve.
 */
export const DEFAULT_CALIBRATION_BINS: IsotonicBin[] = [
  { upperBound: 0.25, calibratedProb: 0.18 },
  { upperBound: 0.45, calibratedProb: 0.38 },
  { upperBound: 0.65, calibratedProb: 0.61 },
  { upperBound: 0.78, calibratedProb: 0.76 },
  { upperBound: 0.88, calibratedProb: 0.86 },
  { upperBound: 0.94, calibratedProb: 0.92 },
  { upperBound: 1.0, calibratedProb: 0.965 },
];

export function computeCalibratedConfidence(
  signals: ConfidenceSignals,
  bins: IsotonicBin[] = DEFAULT_CALIBRATION_BINS,
): CalibratedConfidenceResult {
  if (signals.valueOrigin === 'MISSING' || signals.valueOrigin === 'ILLEGIBLE') {
    return {
      calibratedConfidence: signals.valueOrigin === 'ILLEGIBLE' ? 0.15 : 0.0,
      calibrationVersion: 'edip-cal-v1',
      rawScore: 0.0,
    };
  }

  const normScore = signals.normalizationClean ? 1.0 : 0.45;
  const originFactor = signals.valueOrigin === 'INFERRED' ? 0.72 : 1.0;
  const consistency = signals.crossPassAgreement ?? 0.92;

  const rawWeighted =
    0.3 * clamp01(signals.ocrConfidence) +
    0.3 * clamp01(signals.groundingScore) +
    0.15 * normScore +
    0.15 * clamp01(signals.deterministicSupport) +
    0.1 * clamp01(consistency);

  const rawScore = Number((rawWeighted * originFactor).toFixed(4));

  // If deterministic validation explicitly failed for this field, hard-cap below review threshold
  if (signals.deterministicSupport <= 0.1) {
    return {
      calibratedConfidence: Math.min(0.45, rawScore),
      calibrationVersion: 'edip-cal-v1',
      rawScore,
    };
  }

  let calibrated = bins[bins.length - 1].calibratedProb;
  for (const bin of bins) {
    if (rawScore <= bin.upperBound) {
      calibrated = bin.calibratedProb;
      break;
    }
  }

  return {
    calibratedConfidence: Number(calibrated.toFixed(4)),
    calibrationVersion: 'edip-cal-v1',
    rawScore,
  };
}

export function computeExpectedCalibrationError(
  samples: Array<{ confidence: number; correct: boolean }>,
  numBins = 10,
): number {
  if (samples.length === 0) return 0;

  let ece = 0;
  for (let b = 0; b < numBins; b++) {
    const low = b / numBins;
    const high = (b + 1) / numBins;
    const inBin = samples.filter((s) =>
      b === numBins - 1 ? s.confidence >= low && s.confidence <= high : s.confidence >= low && s.confidence < high,
    );
    if (inBin.length === 0) continue;

    const avgConf = inBin.reduce((sum, s) => sum + s.confidence, 0) / inBin.length;
    const acc = inBin.filter((s) => s.correct).length / inBin.length;
    ece += (inBin.length / samples.length) * Math.abs(acc - avgConf);
  }

  return Number(ece.toFixed(4));
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}
