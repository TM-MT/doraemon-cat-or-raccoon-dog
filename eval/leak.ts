/**
 * リーク検査（仕様 docs/problem-definition.md §6）。
 *
 * 抽出条件 L0 / L1 / L2 の間で中間表現を比べ、逆当てテストで対象が特定されないことを確かめる。
 * 逆当てに使うモデルは未定なので、バックエンドを差し替え可能にしてある。
 */

import { ALL_AXIS_IDS, JUDGMENTAL_AXIS_IDS, axisById } from "../src/axes.ts";
import type { AxisReadings, Condition } from "../src/stage1/extractor.ts";
import type { ValueDistribution } from "../src/infer.ts";

export type ConditionKind = Condition["kind"];

/** 分布の最尤値。観測できていなければ null。 */
export const argmaxValue = (distribution: ValueDistribution | null | undefined): string | null => {
  if (distribution === null || distribution === undefined) return null;
  const entries = Object.entries(distribution).filter(([, p]) => p > 0);
  if (entries.length === 0) return null;
  return entries.reduce((a, b) => (b[1] > a[1] ? b : a))[0];
};

/** 二つの分布の全変動距離。0 が一致、1 が完全に別。欠損との比較は 1 とする。 */
export const totalVariationDistance = (
  a: ValueDistribution | null | undefined,
  b: ValueDistribution | null | undefined,
): number => {
  if (a === null || a === undefined || b === null || b === undefined) {
    return a === b || (a == null && b == null) ? 0 : 1;
  }
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  let sum = 0;
  for (const key of keys) sum += Math.abs((a[key] ?? 0) - (b[key] ?? 0));
  return sum / 2;
};

export interface AxisComparison {
  readonly axisId: string;
  /** 最尤値が一致したか。欠損同士は一致とみなす。 */
  readonly argmaxAgrees: boolean;
  /** 分布の全変動距離。最尤値が同じでも確信度の差を拾える。 */
  readonly distance: number;
}

export interface ConditionComparison {
  readonly left: ConditionKind;
  readonly right: ConditionKind;
  readonly axes: readonly AxisComparison[];
  /** 最尤値が一致した軸の割合。仕様 §6 の「軸ごとの一致率」。 */
  readonly agreementRate: number;
  readonly meanDistance: number;
}

export const compareConditions = (
  left: { readonly condition: ConditionKind; readonly readings: AxisReadings },
  right: { readonly condition: ConditionKind; readonly readings: AxisReadings },
  axisIds: readonly string[] = ALL_AXIS_IDS,
): ConditionComparison => {
  const axes = axisIds.map((axisId) => {
    const a = left.readings[axisId];
    const b = right.readings[axisId];
    return {
      axisId,
      argmaxAgrees: argmaxValue(a) === argmaxValue(b),
      distance: totalVariationDistance(a, b),
    };
  });
  return {
    left: left.condition,
    right: right.condition,
    axes,
    agreementRate: axes.filter((a) => a.argmaxAgrees).length / axes.length,
    meanDistance: axes.reduce((s, a) => s + a.distance, 0) / axes.length,
  };
};

/** 判定に使う軸だけを残す。Stage 2 が見るものと同じ。 */
export const judgmentalOnly = (readings: AxisReadings): AxisReadings =>
  Object.fromEntries(
    JUDGMENTAL_AXIS_IDS.filter((id) => id in readings).map((id) => [id, readings[id]!]),
  );

/** 判定に使う軸に、指定した判定除外軸を足し戻す。耳情報の寄与を測るために使う。 */
export const withExcludedAxes = (
  readings: AxisReadings,
  axisIds: readonly string[],
): AxisReadings => {
  const out: Record<string, ValueDistribution | null> = { ...judgmentalOnly(readings) };
  for (const axisId of axisIds) {
    if (axisById(axisId).judgmental) throw new Error(`判定除外軸ではない: ${axisId}`);
    if (axisId in readings) out[axisId] = readings[axisId]!;
  }
  return out;
};

export interface GuessCandidate {
  readonly name: string;
  readonly confidence: number;
}

export interface ReverseGuessBackend {
  /** 中間表現だけを渡し、どのキャラクターかを確信度付きで答えさせる。 */
  readonly guess: (readings: AxisReadings) => Promise<readonly GuessCandidate[]>;
}

/** 仕様 §6 が求める候補数。 */
export const TOP_K = 5;

export interface LeakVerdict {
  /** 対象が何位に入ったか。入らなければ null。 */
  readonly rank: number | null;
  readonly confidence: number | null;
  /** 上位 TOP_K に対象が入らなければ合格。 */
  readonly passed: boolean;
  readonly top: readonly GuessCandidate[];
}

export const leakVerdict = (
  candidates: readonly GuessCandidate[],
  targetName: string,
  topK: number = TOP_K,
): LeakVerdict => {
  const top = candidates.toSorted((a, b) => b.confidence - a.confidence).slice(0, topK);
  const index = top.findIndex((c) => c.name === targetName);
  return {
    rank: index < 0 ? null : index + 1,
    confidence: index < 0 ? null : top[index]!.confidence,
    passed: index < 0,
    top,
  };
};

export interface EarContribution {
  readonly withoutEar: LeakVerdict;
  readonly withEar: LeakVerdict;
  /** 耳情報を足したことで対象の確信度がどれだけ上がったか。 */
  readonly confidenceGain: number;
}

/**
 * 耳情報がリークにどれだけ寄与しているかを測る（仕様 §6）。
 * 判定に使う軸だけの版と、そこに E1 を足し戻した版で逆当てを比べる。
 */
export const earContribution = async (
  readings: AxisReadings,
  targetName: string,
  backend: ReverseGuessBackend,
): Promise<EarContribution> => {
  const withoutEar = leakVerdict(await backend.guess(judgmentalOnly(readings)), targetName);
  const withEar = leakVerdict(await backend.guess(withExcludedAxes(readings, ["E1"])), targetName);
  return {
    withoutEar,
    withEar,
    confidenceGain: (withEar.confidence ?? 0) - (withoutEar.confidence ?? 0),
  };
};
