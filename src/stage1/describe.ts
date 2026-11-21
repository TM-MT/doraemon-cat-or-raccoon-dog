/**
 * 記述段: 画像を見たモデルに部位ごとの形状を書かせる
 * （仕様 docs/problem-definition.md §7）。
 *
 * ここでは分類も確率も求めない。選択肢の語彙を見せると、それに合わせて
 * 書かれてしまい、量子化段が読む材料が選択肢そのものになる。
 * 画像を見るのはこの段だけで、以降はテキストしか流れない。
 */

import { ALL_AXIS_IDS, axisById } from "../axes.ts";
import { assertNameBlind, unfence } from "./extractor.ts";
import type { Condition, SubjectImage, VlmBackend } from "./extractor.ts";

/**
 * 部位ごとに「何を見るか」。
 * 選択肢の語彙（long / short など）はここに出さない。出すと結論が先に与えられる。
 */
const OBSERVATION_PROMPTS: Readonly<Record<string, string>> = {
  A1: "脚が写っているか。写っているなら、胴の厚み（背から腹まで）に対して脚の長さがどれくらいか",
  A2: "胴の長さと太さの関係。肩から腰にかけての輪郭",
  A3: "尾が写っているか。写っているなら、頭の先から尾の付け根までの長さに対して尾がどれくらいの長さか。太さは、毛の膨らみを含めた外形と、その内側の芯の太さを分けて書く",
  B1: "顔を横または斜めから見たときの輪郭。目のあたりから鼻先までが平坦に近いか、吻が前方へ別の塊として突き出ているか",
  C1: "目の周囲の明暗の分布。周りと区切られた領域があるなら、その形と広がり",
  C2: "瞳孔の形",
  D1: "口の周りの洞毛が写っているか。写っているなら、顔の幅に対する長さと目立ち方",
  E1: "耳の形、大きさ、向き",
};

export const buildDescriptionPrompt = (
  condition: Condition,
  axisIds: readonly string[] = ALL_AXIS_IDS,
): string => {
  const lines: string[] = [];

  if (condition.kind === "L0") {
    lines.push(`参考情報: この画像の対象は ${condition.disclosedIdentity} である。`);
    lines.push("");
  }

  lines.push("画像に写っている対象について、以下の部位を見えたまま記述する。");
  lines.push("");
  lines.push("制約:");
  lines.push("- 対象の名前・作品名を書かない。推測も書かない");
  lines.push("- 色の名前を書かない。白い・黒い・明るい・暗いは書いてよい");
  lines.push("- 身に着けているもの、持ち物には言及しない");
  lines.push("- 形、比率、輪郭、向きだけを書く");
  lines.push("- 分類しない。「長い」「短い」で片付けず、何に対してどれくらいかを書く");
  lines.push("- 画像から読み取れることだけを書く。この種はこうだという一般論を書かない");
  lines.push("- 部位が写っていない、隠れている、角度が悪くて形が分からない場合は null とする");
  lines.push("");
  lines.push("部位:");

  for (const axisId of axisIds) {
    lines.push(`- ${axisId} (${axisById(axisId).label}): ${OBSERVATION_PROMPTS[axisId] ?? ""}`);
  }

  lines.push("");
  lines.push("出力は次の形の JSON のみ。各部位に記述の文字列か null を置く。");
  lines.push("");
  lines.push('{"A1": "後肢が右半分に写っている。背までの高さのおよそ 1/3 ...", "A3": null}');

  const prompt = lines.join("\n");
  if (condition.kind !== "L0") assertNameBlind(prompt);
  return prompt;
};

export type Descriptions = Readonly<Record<string, string | null>>;

/**
 * 記述段の出力を読む。
 * 禁止語が混ざった記述は量子化段に渡してはならないので、ここで列挙する（仕様 §6）。
 */
export const parseDescription = (
  raw: string,
  axisIds: readonly string[] = ALL_AXIS_IDS,
): { descriptions: Descriptions; leaked: string[] } => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(unfence(raw));
  } catch {
    throw new Error("記述段の出力が JSON として読めない");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("記述段の出力がオブジェクトでない");
  }
  const record = parsed as Record<string, unknown>;

  const descriptions: Record<string, string | null> = {};
  const leaked: string[] = [];

  for (const axisId of axisIds) {
    const value = record[axisId];
    if (value === undefined || value === null) {
      descriptions[axisId] = null;
      continue;
    }
    if (typeof value !== "string") throw new Error(`部位 ${axisId} の記述が文字列でない`);
    descriptions[axisId] = value;
    try {
      assertNameBlind(value);
    } catch {
      leaked.push(axisId);
    }
  }

  return { descriptions, leaked };
};

export const describeSubject = async (
  backend: VlmBackend,
  image: SubjectImage,
  condition: Condition,
  axisIds: readonly string[] = ALL_AXIS_IDS,
): Promise<{ descriptions: Descriptions; leaked: string[] }> =>
  parseDescription(
    await backend.describe(buildDescriptionPrompt(condition, axisIds), image),
    axisIds,
  );
