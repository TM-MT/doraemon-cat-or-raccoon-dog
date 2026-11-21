/**
 * 検証セットのメタデータ（仕様 docs/problem-definition.md §5）。
 *
 * 画像そのものは `eval/images/` に置き、コミットしない。
 * ここに持つのは正解ラベルと層だけで、これはコミットする。
 */

import type { Species } from "../src/axes.ts";
import type { Layer } from "./metrics.ts";

/** 問題定義 §5 が要求するハードネガティブ。実写層に必ず含める。 */
export type HardNegative = "short-legged-cat" | "folded-ear-cat";

export interface DatasetEntry {
  readonly id: string;
  /** `eval/images/` からの相対パス。 */
  readonly file: string;
  readonly layer: Layer;
  readonly trueLabel: Species;
  readonly hardNegative?: HardNegative;
  readonly note?: string;
}

/** 問題定義 §5 の各層・各ラベルの最小点数。 */
export const MIN_PER_LABEL = 5;

export const REQUIRED_HARD_NEGATIVES: readonly HardNegative[] = [
  "short-legged-cat",
  "folded-ear-cat",
];

/**
 * 検証セット。画像を集めたら追記する。
 *
 * デフォルメ層には対象作品の登場キャラクターを入れない（問題定義 §5）。
 */
export const DATASET: readonly DatasetEntry[] = [];

/** 問題定義 §5 の構成要件に対する不足を列挙する。空なら要件を満たす。 */
export const validateDataset = (entries: readonly DatasetEntry[]): string[] => {
  const problems: string[] = [];

  const ids = entries.map((e) => e.id);
  const duplicated = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (duplicated.length > 0)
    problems.push(`id が重複している: ${[...new Set(duplicated)].join(", ")}`);

  for (const layer of ["real", "deformed"] as const) {
    for (const label of ["cat", "tanuki"] as const) {
      const count = entries.filter((e) => e.layer === layer && e.trueLabel === label).length;
      if (count < MIN_PER_LABEL) {
        problems.push(`${layer} 層の ${label} が ${count} 点。${MIN_PER_LABEL} 点以上必要`);
      }
    }
  }

  for (const required of REQUIRED_HARD_NEGATIVES) {
    const present = entries.some((e) => e.layer === "real" && e.hardNegative === required);
    if (!present) problems.push(`実写層にハードネガティブ ${required} が無い`);
  }

  return problems;
};
