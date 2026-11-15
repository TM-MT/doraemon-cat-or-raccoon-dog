/**
 * 事後確率の合成（仕様 docs/problem-definition.md §4）。純関数。
 *
 *   logit P(cat | z) = logit P(cat) + Σ_g w_g * mean_{i ∈ g_obs} Σ_v P(z_i = v) log LR_i(v)
 *
 * グループ内で平均を取るのは、相関する軸が同じ証拠を多重に数えるのを防ぐため。
 * グループ A の3軸（脚・体型・尾）は「丸っこさ」という単一因子の三つの現れ方であり、
 * 素直に積を取ると事後確率が 1 に張り付く。
 */

import { COMPOSITION_GROUPS, JUDGMENTAL_AXES, axisById, hasValue } from "./axes.ts";
import type { GroupId } from "./axes.ts";
import { logLikelihoodRatio, validateTable } from "./likelihood.ts";
import type { LikelihoodTable } from "./likelihood.ts";

/** 軸の値 id → 確率。合計 1。省略された値の確率は 0 とみなす。 */
export type ValueDistribution = Readonly<Record<string, number>>;

export type Observation =
  | { readonly axisId: string; readonly kind: "observed"; readonly distribution: ValueDistribution }
  | { readonly axisId: string; readonly kind: "missing" };

export interface AxisContribution {
  readonly axisId: string;
  readonly group: GroupId;
  readonly distribution: ValueDistribution;
  /** Σ_v P(v) log LR(v)。正なら猫寄り、負ならたぬき寄り。 */
  readonly expectedLogLR: number;
}

export interface GroupContribution {
  readonly groupId: GroupId;
  readonly weight: number;
  readonly axes: readonly AxisContribution[];
  /** グループ内の軸どうしの相関 ρ。 */
  readonly correlation: number;
  /** 実効標本数 k / (1 + (k-1)ρ)。観測ゼロなら 0。 */
  readonly effectiveSampleSize: number;
  /** グループ内の観測済み軸の平均。観測ゼロなら 0。 */
  readonly meanLogLR: number;
  /** w_g * 実効標本数 * meanLogLR。これが log オッズに足される量。 */
  readonly weightedLogLR: number;
}

export interface InferenceResult {
  readonly pCat: number;
  readonly pTanuki: number;
  readonly logOdds: number;
  readonly prior: number;
  readonly tableProvenance: string;
  /** 軸ごと・グループごとの寄与内訳。どの特徴がどちらにどれだけ効いたかを示す。 */
  readonly groups: readonly GroupContribution[];
}

export interface InferOptions {
  /** 事前確率 P(cat)。仕様 §4 の既定は 0.5。 */
  readonly prior?: number;
  /** グループ重みの上書き。較正で過信が判明した場合にのみ使う。 */
  readonly weights?: Readonly<Partial<Record<GroupId, number>>>;
  /** グループ内相関の上書き。感度分析に使う。 */
  readonly correlations?: Readonly<Partial<Record<GroupId, number>>>;
}

const SUM_TOLERANCE = 1e-6;

export const logit = (p: number): number => {
  return Math.log(p / (1 - p));
};

export const sigmoid = (x: number): number => {
  return 1 / (1 + Math.exp(-x));
};

/**
 * 相関のある k 本の指標の実効標本数（仕様 §4）。
 *
 * 一致する観測を増やしても確信がまったく増えないのを避けるために掛ける。
 * ρ=1 なら 1（グループは常に 1 票分）、ρ=0 なら k（独立に数える＝証拠の多重計上）。
 * k が 1 なら ρ に関わらず 1 になる。
 */
export const effectiveSampleSize = (count: number, correlation: number): number =>
  count === 0 ? 0 : count / (1 + (count - 1) * correlation);

/** 観測された軸。分布は合計 1 でなければならない。 */
export const observed = (axisId: string, distribution: ValueDistribution): Observation => {
  return { axisId, kind: "observed", distribution };
};

/** 単一の値に確信がある場合（one-hot）。 */
export const certain = (axisId: string, valueId: string): Observation => {
  return observed(axisId, { [valueId]: 1 });
};

/**
 * 観測できなかった軸。
 *
 * 一様分布で代用してはならない。一様分布でも Σ_v P(v) log LR(v) は一般に 0 にならず
 * （A3 を一様にすると -0.37 でたぬき側に寄る）、証拠がないことを表さない。
 */
export const missing = (axisId: string): Observation => {
  return { axisId, kind: "missing" };
};

/** 分布が軸の値を正しく覆い、確率として成立していることを確認する。 */
export const validateDistribution = (axisId: string, distribution: ValueDistribution): void => {
  const axis = axisById(axisId);
  let total = 0;
  for (const [valueId, p] of Object.entries(distribution)) {
    if (!hasValue(axis, valueId)) throw new Error(`軸 ${axisId} に値 ${valueId} はない`);
    if (!Number.isFinite(p) || p < 0) throw new Error(`確率が不正: ${axisId}.${valueId} = ${p}`);
    total += p;
  }
  if (Math.abs(total - 1) > SUM_TOLERANCE) {
    throw new Error(`軸 ${axisId} の分布の合計が ${total} で 1 でない`);
  }
};

const expectedLogLR = (
  table: LikelihoodTable,
  axisId: string,
  distribution: ValueDistribution,
): number => {
  let sum = 0;
  for (const [valueId, p] of Object.entries(distribution)) {
    if (p === 0) continue;
    sum += p * logLikelihoodRatio(table, axisId, valueId);
  }
  return sum;
};

export const infer = (
  observations: readonly Observation[],
  table: LikelihoodTable,
  options: InferOptions = {},
): InferenceResult => {
  validateTable(table);

  const prior = options.prior ?? 0.5;
  if (!(prior > 0 && prior < 1)) throw new Error(`事前確率が範囲外: ${prior}`);

  const byAxis = new Map<string, Observation>();
  for (const observation of observations) {
    const axis = axisById(observation.axisId);
    if (!axis.judgmental) {
      // 仕様 §3: 判定除外軸は合成に入れない。黙って無視すると
      // 除外されていることに気付けないため例外にする。
      throw new Error(`判定除外軸は合成に渡せない: ${observation.axisId}`);
    }
    if (byAxis.has(observation.axisId)) {
      throw new Error(`軸が重複している: ${observation.axisId}`);
    }
    if (observation.kind === "observed") {
      validateDistribution(observation.axisId, observation.distribution);
    }
    byAxis.set(observation.axisId, observation);
  }

  const groups: GroupContribution[] = [];
  let logOdds = logit(prior);

  for (const group of COMPOSITION_GROUPS) {
    const axes: AxisContribution[] = [];
    for (const axis of JUDGMENTAL_AXES) {
      if (axis.group !== group.id) continue;
      const observation = byAxis.get(axis.id);
      // 未指定の軸も欠損として扱う。欠損はグループ平均から除外する。
      if (observation === undefined || observation.kind === "missing") continue;
      axes.push({
        axisId: axis.id,
        group: group.id,
        distribution: observation.distribution,
        expectedLogLR: expectedLogLR(table, axis.id, observation.distribution),
      });
    }

    const weight = options.weights?.[group.id] ?? group.weight;
    const correlation = options.correlations?.[group.id] ?? group.correlation;
    if (!(correlation >= 0 && correlation <= 1)) {
      throw new Error(`グループ内相関が範囲外: ${group.id} = ${correlation}`);
    }
    const meanLogLR =
      axes.length === 0 ? 0 : axes.reduce((s, a) => s + a.expectedLogLR, 0) / axes.length;
    const ess = effectiveSampleSize(axes.length, correlation);
    const weightedLogLR = weight * ess * meanLogLR;
    logOdds += weightedLogLR;

    groups.push({
      groupId: group.id,
      weight,
      correlation,
      effectiveSampleSize: ess,
      axes,
      meanLogLR,
      weightedLogLR,
    });
  }

  const pCat = sigmoid(logOdds);
  return {
    pCat,
    pTanuki: 1 - pCat,
    logOdds,
    prior,
    tableProvenance: table.provenance,
    groups,
  };
};
