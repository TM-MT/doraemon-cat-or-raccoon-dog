/**
 * 量子化段: 記述段のテキストを軸ごとの分布にする
 * （仕様 docs/problem-definition.md §4, §7）。
 *
 * この段は画像を受け取らない。渡るのはテキストだけなので、何が入力されたかを
 * 目で確かめられる。記述の無い部位は質問そのものを作らず、欠損として落とす。
 */

import { choice } from "@typesafe-ai/sdk";
import type { ChoiceQuestion, ChoiceResponse, SystemOneRequest } from "@typesafe-ai/sdk";

import { ALL_AXIS_IDS, axisById } from "../axes.ts";
import { featurePhrase } from "../phrases.ts";
import type { ValueDistribution } from "../infer.ts";
import type { Descriptions } from "./describe.ts";
import { assertNameBlind, validateReadings } from "./extractor.ts";
import type { AxisReadings } from "./extractor.ts";
import type { SystemOneClient } from "../typesafe/client.ts";

export const buildQuantizationRequest = (
  descriptions: Descriptions,
  axisIds: readonly string[] = ALL_AXIS_IDS,
): SystemOneRequest<Record<string, ChoiceQuestion>> => {
  const state: Record<string, string> = {};
  const questions: Record<string, ChoiceQuestion> = {};

  for (const axisId of axisIds) {
    const text = descriptions[axisId];
    if (text === null || text === undefined) continue;
    // 禁止語を含む記述は渡さない。ここが最後の検査点になる（仕様 §6）。
    assertNameBlind(text);

    const axis = axisById(axisId);
    const criteria: Record<string, string> = {};
    for (const value of axis.values) criteria[value.id] = featurePhrase(axisId, value.id);

    state[axisId] = text;
    questions[axisId] = choice(
      {
        aspect: axis.label,
        question:
          `\`${axisId}\` は対象を見た観察者が ${axis.label} について書いた記述である。` +
          "記述に最も合う選択肢を選ぶ。記述に無いことは補わない。",
      },
      criteria,
    );
  }

  return { state, questions };
};

export const parseQuantization = (
  answers: Readonly<Record<string, ChoiceResponse>>,
  descriptions: Descriptions,
  axisIds: readonly string[] = ALL_AXIS_IDS,
): AxisReadings => {
  const readings: Record<string, ValueDistribution | null> = {};

  for (const axisId of axisIds) {
    const text = descriptions[axisId];
    if (text === null || text === undefined) {
      readings[axisId] = null;
      continue;
    }
    const answer = answers[axisId];
    if (answer === undefined) throw new Error(`回答が無い: ${axisId}`);
    readings[axisId] = answer.probabilities as ValueDistribution;
  }

  validateReadings(readings);
  return readings;
};

/** 記述を分布にする。観察できた部位が無ければ API を呼ばない。 */
export const quantize = async (
  client: SystemOneClient,
  descriptions: Descriptions,
  axisIds: readonly string[] = ALL_AXIS_IDS,
): Promise<AxisReadings> => {
  const request = buildQuantizationRequest(descriptions, axisIds);
  if (Object.keys(request.questions).length === 0) {
    return Object.fromEntries(axisIds.map((axisId) => [axisId, null]));
  }
  const result = await client.systemOne(request);
  return parseQuantization(
    result.answers as Readonly<Record<string, ChoiceResponse>>,
    descriptions,
    axisIds,
  );
};
