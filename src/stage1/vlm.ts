/**
 * 1-A: 自由記述する VLM に画像を見せて中間表現 z を取る
 * （仕様 docs/problem-definition.md §8）。
 *
 * モデルは未確定なので、バックエンドを差し替え可能なインタフェースにし、
 * プロンプトの組み立てと出力の解釈だけを実装する。この二つはモデルに依存せず、
 * モデル無しでテストできる。
 *
 * 1-B（Jev の Choice）との重要な違いは、同一性への言及が必要になることである。
 * Jev は出力が選択肢に制約されていて名前を出す経路が無いので、L1 では同一性に
 * 一切触れない方がよい（触れると、特定しうる対象が存在することを教えてしまう）。
 * 一方 VLM は自由にテキストを書けるため、名前を書かせない指示を明示する必要がある。
 * この非対称性は意図的なものであり、どちらが汚れにくいかは §7 のリーク検査で測る。
 */

import type { Asset } from "@typesafe-ai/sdk";

import { AXES, axisById } from "../axes.ts";
import { featurePhrase } from "../phrases.ts";
import type { ValueDistribution } from "../infer.ts";
import { ALL_AXIS_IDS, assertNameBlind, validateReadings } from "./extractor.ts";
import type { AxisReadings, Condition, FeatureExtractor } from "./extractor.ts";

export interface VlmBackend {
  /** プロンプトと画像を渡し、生のテキストを受け取る。 */
  readonly describe: (prompt: string, image: Asset) => Promise<string>;
}

/** 自由記述の置き場。軸設計の見落としに気付くために残すが、判定には使わない。 */
export const NOTES_KEY = "_notes";

export const buildPrompt = (
  condition: Condition,
  axisIds: readonly string[] = ALL_AXIS_IDS,
): string => {
  const lines: string[] = [];

  if (condition.kind === "L0") {
    lines.push(`参考情報: この画像の対象は ${condition.disclosedIdentity} である。`);
    lines.push("");
  }

  lines.push("画像に写っている対象の形状を観察し、以下の各項目について判断する。");
  lines.push("");
  lines.push("制約:");
  lines.push("- 対象の名前・作品名を書かない。推測も書かない");
  lines.push("- 色、身に着けているもの、持ち物には言及しない");
  lines.push("- 形状と部位の比率のみで判断する");
  lines.push("- 観察できない項目は null とする。推測で埋めない");
  lines.push("");
  lines.push("項目:");

  for (const axisId of axisIds) {
    const axis = axisById(axisId);
    lines.push(`- ${axis.id} (${axis.label})`);
    for (const value of axis.values) {
      lines.push(`    ${value.id}: ${featurePhrase(axis.id, value.id)}`);
    }
  }

  lines.push("");
  lines.push("出力は次の形の JSON のみ。各項目に、選択肢 id を鍵とする確率分布を");
  lines.push("合計 1 で与える。確信がある場合は 1 と 0 でよい。");
  lines.push("観察できない項目は null とする。");
  lines.push(`自由記述は ${NOTES_KEY} に項目 id ごとに置く（判定には使わない）。`);
  lines.push("");
  lines.push('{"A1": {"long": 0.2, "short": 0.8}, "C2": null, "_notes": {"A1": "..."}}');

  const prompt = lines.join("\n");
  if (condition.kind !== "L0") assertNameBlind(prompt);
  return prompt;
};

/**
 * VLM の出力を読み取り結果に変換する。
 *
 * 自由記述は読み取り結果に含めない。リーク経路になりうるため判定には渡さず、
 * 禁止語が混ざっていないかの検査にだけ使う。
 */
export const parseVlmOutput = (
  raw: string,
  axisIds: readonly string[] = ALL_AXIS_IDS,
): { readings: AxisReadings; notes: Readonly<Record<string, string>>; leakedWords: string[] } => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("VLM の出力が JSON として読めない");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("VLM の出力がオブジェクトでない");
  }
  const record = parsed as Record<string, unknown>;

  const notes: Record<string, string> = {};
  const rawNotes = record[NOTES_KEY];
  if (rawNotes !== undefined && rawNotes !== null) {
    if (typeof rawNotes !== "object" || Array.isArray(rawNotes)) {
      throw new Error(`${NOTES_KEY} がオブジェクトでない`);
    }
    for (const [key, value] of Object.entries(rawNotes as Record<string, unknown>)) {
      notes[key] = String(value);
    }
  }

  // 自由記述に禁止語が出ていたら、記述語彙の制限が効いていないという信号になる（§7）。
  const leakedWords: string[] = [];
  for (const note of Object.values(notes)) {
    try {
      assertNameBlind(note);
    } catch {
      leakedWords.push(note);
    }
  }

  const readings: Record<string, ValueDistribution | null> = {};
  for (const axisId of axisIds) {
    const value = record[axisId];
    if (value === undefined || value === null) {
      readings[axisId] = null;
      continue;
    }
    if (typeof value !== "object" || Array.isArray(value)) {
      throw new Error(`軸 ${axisId} の値が分布でない`);
    }
    readings[axisId] = value as ValueDistribution;
  }

  validateReadings(readings);
  return { readings, notes, leakedWords };
};

export const createVlmExtractor = (
  backend: VlmBackend,
  image: Asset,
  axisIds: readonly string[] = ALL_AXIS_IDS,
): FeatureExtractor => ({
  extract: async (condition: Condition): Promise<AxisReadings> => {
    const raw = await backend.describe(buildPrompt(condition, axisIds), image);
    return parseVlmOutput(raw, axisIds).readings;
  },
});

export const ALL_AXES_FOR_PROMPT: readonly string[] = AXES.map((a) => a.id);
