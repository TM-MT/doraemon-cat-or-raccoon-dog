/**
 * Stage 1: 画像から中間表現 z を抽出する層の共通定義
 * （仕様 docs/problem-definition.md §6, §7）。
 *
 * この層の責務は、判定段に画像もキャラクター名も渡さないことである。
 * 抽出結果は部位ごとの形状カテゴリの確率分布だけで、色・所持品・固有名詞を含まない。
 */

import { JUDGMENTAL_AXES } from "../axes.ts";
import { missing, observed, validateDistribution } from "../infer.ts";
import type { Observation, ValueDistribution } from "../infer.ts";

/**
 * リーク検査の条件（仕様 §6）。
 *
 * - L0: 対象の同一性を明示する。リークの上限を測るための条件
 * - L1: 同一性に触れない。通常運用の条件
 * - L2: L1 に加え、呼び出し側がグレースケール化と所持品のマスクを施した画像を渡す。
 *   プロンプトは L1 と同一で、違いは画像の前処理にある
 */
export type Condition =
  | { readonly kind: "L0"; readonly disclosedIdentity: string }
  | { readonly kind: "L1" }
  | { readonly kind: "L2" };

/**
 * Stage 1 に渡す画像。形式は PNG / JPEG に限る。
 * 送る前の縮小と向きの補正は呼び出し側の責任（eval/prepare.ts）。
 */
export interface SubjectImage {
  readonly format: "png" | "jpeg";
  readonly bytes: Uint8Array;
}

/** 画像を見るモデルの差込口。プロンプトの組み立てと出力の解釈は呼び出し側が持つ。 */
export interface VlmBackend {
  /** モデルを区別する名前。応答の控えの鍵に入る。 */
  readonly name: string;
  /** プロンプトと画像を渡し、生のテキストを受け取る。 */
  readonly describe: (prompt: string, image: SubjectImage) => Promise<string>;
}

/** 軸 id → 値の確率分布。null は観測できなかったことを表す。 */
export type AxisReadings = Readonly<Record<string, ValueDistribution | null>>;

/**
 * 現れてはならない語（仕様 §7）。
 * 種の形態と無関係な付属物と、対象を特定しうる語。
 *
 * 明暗を指す語は含まない。C1 が「目の周囲の暗い帯状模様」で定義されている以上、
 * 明暗は軸そのものであり、禁じると当該軸を記述できなくなる。
 */
export const FORBIDDEN_WORDS: readonly string[] = [
  "ロボット",
  "機械",
  "道具",
  "鈴",
  "ポケット",
  "キャラクター",
  "アニメ",
  "漫画",
  "青",
  "赤",
  "黄",
  "緑",
];

/**
 * L1 / L2 のプロンプトに禁止語が混ざっていないことを確認する。
 * L0 は同一性を明示する条件なので対象外。
 */
export const assertNameBlind = (text: string): void => {
  const found = FORBIDDEN_WORDS.filter((word) => text.includes(word));
  if (found.length > 0) throw new Error(`禁止語が含まれている: ${found.join(", ")}`);
};

/**
 * 抽出結果を合成への入力に変換する。
 *
 * 判定に使う軸だけを拾うため、E1 は構造的にここで落ちる。読み取り結果に
 * E1 が入っていても合成には届かない。未観測の軸は欠損として渡す
 * （一様分布で代用してはならない。仕様 §4）。
 */
export const toObservations = (readings: AxisReadings): Observation[] =>
  JUDGMENTAL_AXES.map((axis) => {
    const distribution = readings[axis.id];
    return distribution === null || distribution === undefined
      ? missing(axis.id)
      : observed(axis.id, distribution);
  });

/** 自由記述するモデルは JSON をコードフェンスで囲むことがある。 */
export const unfence = (raw: string): string => {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("```")) return trimmed;
  return trimmed.replace(/^```[a-zA-Z]*\r?\n?/, "").replace(/\r?\n?```$/, "");
};

/** 読み取り結果の各分布を検証する。null（欠損）は検証対象外。 */
export const validateReadings = (readings: AxisReadings): void => {
  for (const [axisId, distribution] of Object.entries(readings)) {
    if (distribution !== null) validateDistribution(axisId, distribution);
  }
};
