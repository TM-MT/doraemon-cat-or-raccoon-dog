/**
 * 1-B: Jev に画像を渡し、軸ごとの Choice で中間表現 z を直接取る
 * （仕様 docs/problem-definition.md §3）。
 *
 * Jev はテキストや推論過程を生成せず、定義した型の答えだけを返す。
 * 「ドラえもんです」と出力する経路が構造的に無いため、自由記述する VLM より
 * 中間表現が汚れにくい。ただしモデル内部で対象を認識している可能性は排除できないので、
 * §7 のリーク検査は 1-A / 1-B の両方に対して実施する。
 *
 * Choice は選択肢ごとの確率分布を返すので、硬いカテゴリではなく
 * そのまま soft な z として使える。confidence は分布の集中度の要約であり、
 * 2 択なら peak の単調変換で情報量がゼロなので使わない。
 */

import { choice } from "@typesafe-ai/sdk";
import type { Asset, ChoiceQuestion, ChoiceResponse, SystemOneRequest } from "@typesafe-ai/sdk";

import { AXES, axisById } from "../axes.ts";
import { featurePhrase } from "../phrases.ts";
import type { ValueDistribution } from "../infer.ts";
import type { SystemOneClient } from "../typesafe/client.ts";
import { ALL_AXIS_IDS, assertNameBlind, validateReadings } from "./extractor.ts";
import type { AxisReadings, Condition, FeatureExtractor } from "./extractor.ts";

/** 画像を参照するための名前。state 中に文字列として現れた箇所が画像に差し替わる。 */
const SUBJECT_REF = "<subject>";

export const buildExtractionRequest = (
  image: Asset,
  condition: Condition,
  axisIds: readonly string[] = ALL_AXIS_IDS,
): SystemOneRequest<Record<string, ChoiceQuestion>> => {
  const questions: Record<string, ChoiceQuestion> = {};

  for (const axisId of axisIds) {
    const axis = axisById(axisId);
    const criteria: Record<string, string> = {};
    for (const value of axis.values) criteria[value.id] = featurePhrase(axis.id, value.id);

    questions[axis.id] = choice(
      {
        aspect: axis.label,
        question:
          "`subject` に写っている対象の `aspect` について、" +
          "最も近い記述を選ぶ。形状と比率のみで判断する。",
      },
      criteria,
    );
  }

  // L1 / L2 では同一性に一切触れない。
  // 「名前を特定しないでください」と書くと、そこに特定しうる対象が存在することを
  // 教えてしまい、かえって既有知識を呼び起こす。Choice の出力は選択肢に
  // 制約されているので、そもそも名前を出力する経路が無い。
  const state: Record<string, string> =
    condition.kind === "L0"
      ? { subject: SUBJECT_REF, identity: condition.disclosedIdentity }
      : { subject: SUBJECT_REF };

  const request: SystemOneRequest<Record<string, ChoiceQuestion>> = {
    state,
    questions,
    assets: { [SUBJECT_REF]: image },
  };

  if (condition.kind !== "L0") {
    // 画像そのものは検査できないが、プロンプト側に禁止語が混ざっていないことは保証する。
    assertNameBlind(JSON.stringify({ state, questions }));
  }

  return request;
};

export const parseExtractionResult = (
  answers: Readonly<Record<string, ChoiceResponse>>,
  axisIds: readonly string[] = ALL_AXIS_IDS,
): AxisReadings => {
  const readings: Record<string, ValueDistribution | null> = {};

  for (const axisId of axisIds) {
    const answer = answers[axisId];
    if (answer === undefined) throw new Error(`回答が無い: ${axisId}`);
    readings[axisId] = answer.probabilities as ValueDistribution;
  }

  validateReadings(readings);
  return readings;
};

export const createJevExtractor = (
  client: SystemOneClient,
  image: Asset,
  axisIds: readonly string[] = ALL_AXIS_IDS,
): FeatureExtractor => ({
  extract: async (condition: Condition): Promise<AxisReadings> => {
    const result = await client.systemOne(buildExtractionRequest(image, condition, axisIds));
    return parseExtractionResult(
      result.answers as Readonly<Record<string, ChoiceResponse>>,
      axisIds,
    );
  },
});

/** 判定に使う軸だけを抽出対象にする（リーク検査をしない通常運用向け）。 */
export const JUDGMENTAL_AXIS_IDS: readonly string[] = AXES.filter((a) => a.judgmental).map(
  (a) => a.id,
);
