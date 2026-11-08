/**
 * Stage 1: 画像から中間表現 z を抽出する層の共通定義
 * （仕様 docs/problem-definition.md §7, §8）。
 *
 * この層の責務は、判定段に画像もキャラクター名も渡さないことである。
 * 抽出結果は部位ごとの形状カテゴリの確率分布だけで、色・所持品・固有名詞を含まない。
 */

import { AXES, JUDGMENTAL_AXES } from "../axes.ts";
import { hasValue } from "../axes.ts";
import { axisById } from "../axes.ts";
import { missing, observed } from "../infer.ts";
import type { Observation, ValueDistribution } from "../infer.ts";

/**
 * リーク検査の条件（仕様 §7）。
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

/** 軸 id → 値の確率分布。null は観測できなかったことを表す。 */
export type AxisReadings = Readonly<Record<string, ValueDistribution | null>>;

export interface FeatureExtractor {
  /** 全軸（判定除外の E1 を含む）を読む。E1 はリーク検査にのみ使う。 */
  readonly extract: (condition: Condition) => Promise<AxisReadings>;
}

/**
 * プロンプトに現れてはならない語（仕様 §8）。
 * 種の形態と無関係な付属物と、対象を特定しうる語。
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
  "白",
  "黒",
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
 * （一様分布で代用してはならない。仕様 §5）。
 */
export const toObservations = (readings: AxisReadings): Observation[] =>
  JUDGMENTAL_AXES.map((axis) => {
    const distribution = readings[axis.id];
    return distribution === null || distribution === undefined
      ? missing(axis.id)
      : observed(axis.id, distribution);
  });

/** 分布が軸の値を正しく覆い、確率として成立していることを確認する。 */
export const validateReadings = (readings: AxisReadings): void => {
  for (const [axisId, distribution] of Object.entries(readings)) {
    if (distribution === null) continue;
    const axis = axisById(axisId);
    let total = 0;
    for (const [valueId, p] of Object.entries(distribution)) {
      if (!hasValue(axis, valueId)) throw new Error(`軸 ${axisId} に値 ${valueId} はない`);
      if (!Number.isFinite(p) || p < 0) throw new Error(`確率が不正: ${axisId}.${valueId} = ${p}`);
      total += p;
    }
    if (Math.abs(total - 1) > 1e-6) {
      throw new Error(`軸 ${axisId} の分布の合計が ${total} で 1 でない`);
    }
  }
};

/** 全軸（E1 を含む）の id。抽出対象の既定値。 */
export const ALL_AXIS_IDS: readonly string[] = AXES.map((a) => a.id);
