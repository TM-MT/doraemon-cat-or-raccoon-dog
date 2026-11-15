/**
 * 合格基準と再推定の発動条件（仕様 docs/problem-definition.md §5）。純関数。
 */

import { accuracy, brierScore, layerMetrics, predictedLabel } from "./metrics.ts";
import type { LayerMetrics, Prediction } from "./metrics.ts";

/** 仕様 §5 の合格基準。 */
export const CRITERIA = {
  realAccuracy: 0.9,
  deformedAccuracy: 0.8,
  /** 両層それぞれがこの値以下であること。 */
  brierScore: 0.2,
} as const;

/** 発動条件のうち、アニメ猫の誤りの最小体数（仕様 §5）。 */
export const TRIGGER_MISCLASSIFIED_ANIME_CATS = 3;

export interface LayerVerdict {
  readonly metrics: LayerMetrics;
  readonly accuracyPassed: boolean;
  readonly brierPassed: boolean;
  readonly passed: boolean;
}

const verdict = (metrics: LayerMetrics, accuracyThreshold: number): LayerVerdict => {
  const accuracyPassed = metrics.accuracy >= accuracyThreshold;
  const brierPassed = metrics.brierScore <= CRITERIA.brierScore;
  return { metrics, accuracyPassed, brierPassed, passed: accuracyPassed && brierPassed };
};

export interface Evaluation {
  readonly real: LayerVerdict;
  readonly deformed: LayerVerdict;
  readonly passed: boolean;
}

export const evaluate = (predictions: readonly Prediction[]): Evaluation => {
  const real = verdict(layerMetrics(predictions, "real"), CRITERIA.realAccuracy);
  const deformed = verdict(layerMetrics(predictions, "deformed"), CRITERIA.deformedAccuracy);
  return { real, deformed, passed: real.passed && deformed.passed };
};

export interface TriggerDecision {
  readonly fired: boolean;
  /** デフォルメ層が合格基準を満たさないこと。 */
  readonly deformedFailed: boolean;
  /** たぬきと判定されたアニメ猫の体数。 */
  readonly misclassifiedAnimeCats: number;
  readonly animeCats: number;
  /** 誤りがアニメ猫 → たぬきの方向に偏っていること。 */
  readonly biasedTowardTanuki: boolean;
  /** 実写層が合格基準を満たすこと。 */
  readonly realPassed: boolean;
}

/**
 * 再推定の発動条件（仕様 §5）。三つすべてを満たすときだけ発動する。
 *
 * 発動判定は基準となる尤度表の評価だけに依存する。2-A / 2-B / log 空間平均は
 * いずれもデフォルメ層に当てはめていないため、ここにデータの漏れはない。
 * 漏れが生じるのは再推定版の評価で、そちらは入れ子の交差検証で扱う。
 */
export const triggerDecision = (predictions: readonly Prediction[]): TriggerDecision => {
  const evaluation = evaluate(predictions);
  const animeCats = predictions.filter((p) => p.layer === "deformed" && p.trueLabel === "cat");
  const misclassified = animeCats.filter((p) => predictedLabel(p.pCat) === "tanuki").length;
  const biasedTowardTanuki = misclassified >= TRIGGER_MISCLASSIFIED_ANIME_CATS;

  return {
    fired: !evaluation.deformed.passed && biasedTowardTanuki && evaluation.real.passed,
    deformedFailed: !evaluation.deformed.passed,
    misclassifiedAnimeCats: misclassified,
    animeCats: animeCats.length,
    biasedTowardTanuki,
    realPassed: evaluation.real.passed,
  };
};

/** 候補の選択に使うデフォルメ層の Brier score（仕様 §5）。 */
export const selectionScore = (predictions: readonly Prediction[]): number =>
  brierScore(predictions.filter((p) => p.layer === "deformed"));

/** 参考用。層を指定しない全体の accuracy。 */
export const overallAccuracy = (predictions: readonly Prediction[]): number =>
  accuracy(predictions);
