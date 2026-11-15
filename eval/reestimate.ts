/**
 * デフォルメ層からの尤度の再推定と、尤度表の合成（仕様 docs/problem-definition.md §5）。
 * 純関数。
 */

import { JUDGMENTAL_AXES, SPECIES } from "../src/axes.ts";
import type { Species } from "../src/axes.ts";
import { normalizeTable, validateTable } from "../src/likelihood.ts";
import type { LikelihoodTable } from "../src/likelihood.ts";
import type { AxisReadings } from "../src/stage1/extractor.ts";
import type { Layer } from "./metrics.ts";

export interface LabeledReading {
  readonly id: string;
  readonly layer: Layer;
  readonly trueLabel: Species;
  readonly readings: AxisReadings;
}

/** 仕様 §5 の既定の擬似観測数。 */
export const DEFAULT_KAPPA = 5;

/** 感度分析で併記する擬似観測数（仕様 §5）。 */
export const KAPPA_SENSITIVITY: readonly number[] = [2, 5, 10];

/**
 * 事前分布として基準表に縮小しながら、観測から尤度を再推定する。
 *
 * 軸の値ごとに Dirichlet の事後平均を取る。
 *   P(z_i = v | y) = (κ * 事前_v + 観測数_v) / (κ + 観測数の合計)
 * 値が 2 つの軸では Beta の事後平均と一致する。判定に使う軸はすべて 2 値なので、
 * 仕様が Beta と書いているのと同じ計算になる。
 *
 * 観測は soft な分布なので、観測数は小数になる。観測できなかった軸は数に入れない。
 */
export const reestimate = (
  samples: readonly LabeledReading[],
  base: LikelihoodTable,
  kappa: number = DEFAULT_KAPPA,
): LikelihoodTable => {
  if (!(kappa > 0)) throw new Error(`擬似観測数が正でない: ${kappa}`);
  const prior = normalizeTable(base);

  const entries: Record<string, Record<string, Record<Species, number>>> = {};

  for (const axis of JUDGMENTAL_AXES) {
    const perValue: Record<string, Record<Species, number>> = {};
    for (const value of axis.values) perValue[value.id] = { cat: 0, tanuki: 0 };

    for (const species of SPECIES) {
      const ofSpecies = samples.filter((s) => s.trueLabel === species);
      const counts: Record<string, number> = {};
      for (const value of axis.values) counts[value.id] = 0;
      let observed = 0;

      for (const sample of ofSpecies) {
        const distribution = sample.readings[axis.id];
        if (distribution === null || distribution === undefined) continue;
        observed += 1;
        for (const value of axis.values) {
          counts[value.id] = counts[value.id]! + (distribution[value.id] ?? 0);
        }
      }

      for (const value of axis.values) {
        const priorMass = kappa * prior.entries[axis.id]![value.id]![species];
        perValue[value.id]![species] = (priorMass + counts[value.id]!) / (kappa + observed);
      }
    }

    entries[axis.id] = perValue;
  }

  const table: LikelihoodTable = {
    provenance: `${base.provenance} + reestimated from deformed layer (kappa=${kappa})`,
    entries,
  };
  validateTable(table);
  return table;
};

/**
 * 二つの尤度表の log 空間平均（仕様 §5 の第三の候補）。
 * 幾何平均を取ったあと、軸と種ごとに正規化して条件付き分布に戻す。
 */
export const logMeanTable = (a: LikelihoodTable, b: LikelihoodTable): LikelihoodTable => {
  validateTable(a);
  validateTable(b);
  const entries: Record<string, Record<string, Record<Species, number>>> = {};

  for (const axis of JUDGMENTAL_AXES) {
    const perValue: Record<string, Record<Species, number>> = {};
    for (const value of axis.values) {
      perValue[value.id] = { cat: 0, tanuki: 0 };
      for (const species of SPECIES) {
        const pa = a.entries[axis.id]![value.id]![species];
        const pb = b.entries[axis.id]![value.id]![species];
        perValue[value.id]![species] = Math.exp((Math.log(pa) + Math.log(pb)) / 2);
      }
    }
    entries[axis.id] = perValue;
  }

  return normalizeTable({
    provenance: `log-mean of (${a.provenance}) and (${b.provenance})`,
    entries,
  });
};
