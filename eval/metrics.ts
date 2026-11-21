/**
 * 評価指標（仕様 docs/problem-definition.md §5, docs/method.md §4）。純関数。
 */

import type { Species } from "../src/axes.ts";

export type Layer = "real" | "deformed";

export interface Prediction {
  readonly id: string;
  readonly layer: Layer;
  readonly trueLabel: Species;
  /** 合成が出した P(cat)。 */
  readonly pCat: number;
}

/** P(cat) < 0.5 をたぬき判定とする（問題定義 §5）。 */
export const predictedLabel = (pCat: number): Species => (pCat < 0.5 ? "tanuki" : "cat");

export const isCorrect = (p: Prediction): boolean => predictedLabel(p.pCat) === p.trueLabel;

export const accuracy = (predictions: readonly Prediction[]): number => {
  if (predictions.length === 0) throw new Error("予測が空では accuracy を定義できない");
  return predictions.filter(isCorrect).length / predictions.length;
};

/** 二値の Brier score。0 が完全、0.25 が常に 0.5 と答えた場合。 */
export const brierScore = (predictions: readonly Prediction[]): number => {
  if (predictions.length === 0) throw new Error("予測が空では Brier score を定義できない");
  const total = predictions.reduce((s, p) => {
    const outcome = p.trueLabel === "cat" ? 1 : 0;
    return s + (p.pCat - outcome) ** 2;
  }, 0);
  return total / predictions.length;
};

/**
 * ECE のビン数。確信度は argmax の確率なので [0.5, 1] に入り、その区間を等幅に分ける。
 * 手法 §4 のとおり ECE は合格基準には使わず、併記するだけ。
 */
export const ECE_BINS = 5;

export interface CalibrationBin {
  readonly lower: number;
  readonly upper: number;
  readonly count: number;
  /** ビン内の平均確信度。 */
  readonly meanConfidence: number;
  /** ビン内の的中率。 */
  readonly accuracy: number;
}

export const calibrationBins = (
  predictions: readonly Prediction[],
  bins: number = ECE_BINS,
): CalibrationBin[] => {
  const width = 0.5 / bins;
  return Array.from({ length: bins }, (_, i) => {
    const lower = 0.5 + i * width;
    const upper = lower + width;
    // 最後のビンだけ上端を含める
    const inBin = predictions.filter((p) => {
      const confidence = Math.max(p.pCat, 1 - p.pCat);
      return confidence >= lower && (i === bins - 1 ? confidence <= upper : confidence < upper);
    });
    const count = inBin.length;
    return {
      lower,
      upper,
      count,
      meanConfidence:
        count === 0 ? 0 : inBin.reduce((s, p) => s + Math.max(p.pCat, 1 - p.pCat), 0) / count,
      accuracy: count === 0 ? 0 : inBin.filter(isCorrect).length / count,
    };
  });
};

/** 期待較正誤差。ビンごとの |的中率 - 平均確信度| を件数で重み付けした和。 */
export const expectedCalibrationError = (
  predictions: readonly Prediction[],
  bins: number = ECE_BINS,
): number => {
  if (predictions.length === 0) throw new Error("予測が空では ECE を定義できない");
  return calibrationBins(predictions, bins).reduce(
    (s, b) => s + (b.count / predictions.length) * Math.abs(b.accuracy - b.meanConfidence),
    0,
  );
};

export interface LayerMetrics {
  readonly layer: Layer;
  readonly count: number;
  readonly accuracy: number;
  readonly brierScore: number;
  /** 併記用。合格基準には使わない。 */
  readonly expectedCalibrationError: number;
}

export const layerMetrics = (predictions: readonly Prediction[], layer: Layer): LayerMetrics => {
  const inLayer = predictions.filter((p) => p.layer === layer);
  return {
    layer,
    count: inLayer.length,
    accuracy: accuracy(inLayer),
    brierScore: brierScore(inLayer),
    expectedCalibrationError: expectedCalibrationError(inLayer),
  };
};
