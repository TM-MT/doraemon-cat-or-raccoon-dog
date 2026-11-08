/**
 * 尤度表 P(z_i = v | y)（仕様 docs/problem-definition.md §4）。
 *
 * 判定に使うのは「猫が満たすか」ではなく「猫とたぬきで当てはまりやすさが違うか」、
 * すなわち尤度比である。両者が共に満たす特徴は尤度比が 1 に近くなり自動的に無視される。
 */

import { JUDGMENTAL_AXES, SPECIES, axisById, hasValue } from "./axes.ts";
import type { Species } from "./axes.ts";

/**
 * 尤度のクリップ範囲（仕様 §4）。
 * 0 と 1 を使うと単一の特徴だけで事後確率が 0 か 1 に潰れてしまうため、
 * どれほど強い証拠でもこの範囲に収める。
 */
export const CLIP_MIN = 0.05;
export const CLIP_MAX = 0.95;

export type SpeciesLikelihood = Readonly<Record<Species, number>>;
export type AxisLikelihoods = Readonly<Record<string, SpeciesLikelihood>>;

export interface LikelihoodTable {
  /** この表の出所。2-A は人手、2-B は Jev による推定。結果を比較するため区別する。 */
  readonly provenance: string;
  /** 軸 id → 値 id → 種 → P(値 | 種) */
  readonly entries: Readonly<Record<string, AxisLikelihoods>>;
}

export const clip = (p: number): number => {
  return Math.min(CLIP_MAX, Math.max(CLIP_MIN, p));
};

/**
 * 2-A: 人手で事前登録した尤度表。
 *
 * 実写の猫・たぬきを基準とした値で、「見分けられる人が各 10 体ずつ観察したら
 * 何体が当てはまるか」で置いている。デフォルメされたキャラクターに対しては
 * 系統的にずれる可能性があり、それ自体を §6 の検証で測る。
 */
export const HAND_LIKELIHOODS: LikelihoodTable = {
  provenance: "hand-authored (spec §4, real-animal basis)",
  entries: {
    A1: {
      long: { cat: 0.85, tanuki: 0.15 },
      short: { cat: 0.15, tanuki: 0.85 },
    },
    A2: {
      slender: { cat: 0.85, tanuki: 0.2 },
      stocky: { cat: 0.15, tanuki: 0.8 },
    },
    A3: {
      thin_long: { cat: 0.9, tanuki: 0.25 },
      thick_short: { cat: 0.1, tanuki: 0.75 },
    },
    B1: {
      flat: { cat: 0.85, tanuki: 0.15 },
      protruding: { cat: 0.15, tanuki: 0.85 },
    },
    C1: {
      present: { cat: 0.1, tanuki: 0.9 },
      absent: { cat: 0.9, tanuki: 0.1 },
    },
    C2: {
      slit: { cat: 0.85, tanuki: 0.05 },
      round: { cat: 0.15, tanuki: 0.95 },
    },
    D1: {
      prominent: { cat: 0.9, tanuki: 0.35 },
      faint: { cat: 0.1, tanuki: 0.65 },
    },
  },
};

export const likelihood = (
  table: LikelihoodTable,
  axisId: string,
  valueId: string,
  species: Species,
): number => {
  const axis = table.entries[axisId];
  if (axis === undefined) throw new Error(`尤度表に軸がない: ${axisId}`);
  const value = axis[valueId];
  if (value === undefined) throw new Error(`尤度表に値がない: ${axisId}.${valueId}`);
  return clip(value[species]);
};

/** log P(v | cat) - log P(v | tanuki)。正なら猫寄り、負ならたぬき寄り。 */
export const logLikelihoodRatio = (
  table: LikelihoodTable,
  axisId: string,
  valueId: string,
): number => {
  return (
    Math.log(likelihood(table, axisId, valueId, "cat")) -
    Math.log(likelihood(table, axisId, valueId, "tanuki"))
  );
};

/**
 * 表が判定に使う全ての (軸, 値) を過不足なく覆っていることを確認する。
 * 2-B が生成した表も合成に渡す前にこれを通す。
 */
export const validateTable = (table: LikelihoodTable): void => {
  for (const axis of JUDGMENTAL_AXES) {
    const entry = table.entries[axis.id];
    if (entry === undefined) throw new Error(`尤度表に軸がない: ${axis.id}`);
    for (const value of axis.values) {
      const l = entry[value.id];
      if (l === undefined) throw new Error(`尤度表に値がない: ${axis.id}.${value.id}`);
      for (const species of SPECIES) {
        const p = l[species];
        if (!Number.isFinite(p))
          throw new Error(`尤度が数値でない: ${axis.id}.${value.id}.${species}`);
      }
    }
    for (const valueId of Object.keys(entry)) {
      if (!hasValue(axisById(axis.id), valueId)) {
        throw new Error(`尤度表に未知の値がある: ${axis.id}.${valueId}`);
      }
    }
  }
  for (const axisId of Object.keys(table.entries)) {
    if (!JUDGMENTAL_AXES.some((a) => a.id === axisId)) {
      throw new Error(`尤度表に判定対象外の軸がある: ${axisId}`);
    }
  }
};

/**
 * (軸, 種) ごとに値方向で正規化して、条件付き分布として成立させる。
 *
 * 2-B は値ごとに独立した Noul で尤度を推定するため、和が 1 になる保証がない。
 * 人手の表 (2-A) は最初から和が 1 なので、これを通しても変わらない。
 */
export const normalizeTable = (table: LikelihoodTable): LikelihoodTable => {
  const entries: Record<string, Record<string, Record<Species, number>>> = {};
  for (const [axisId, axisEntry] of Object.entries(table.entries)) {
    const valueIds = Object.keys(axisEntry);
    const normalized: Record<string, Record<Species, number>> = {};
    for (const valueId of valueIds) normalized[valueId] = { cat: 0, tanuki: 0 };
    for (const species of SPECIES) {
      let total = 0;
      for (const valueId of valueIds) total += axisEntry[valueId]![species];
      if (total <= 0) throw new Error(`正規化できない (合計が 0 以下): ${axisId}.${species}`);
      for (const valueId of valueIds) {
        normalized[valueId]![species] = axisEntry[valueId]![species] / total;
      }
    }
    entries[axisId] = normalized;
  }
  return { provenance: `${table.provenance} [normalized]`, entries };
};
