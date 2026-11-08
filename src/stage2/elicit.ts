/**
 * 2-B: Jev に尤度 P(z_i = v | y) そのものを推定させる
 * （仕様 docs/problem-definition.md §3）。
 *
 * Jev に「この特徴は猫寄りかたぬき寄りか」と聞くと事前確率と尤度が混ざった答えが返り、
 * コード側でベイズ合成する意味が薄れる。そこで代わりに
 * 「実在する猫において、脚が短いことは典型的か」を Noul で聞く。
 *
 * この質問には画像も対象キャラクターも登場しない。猫とタヌキ一般についての問いなので、
 * リーク経路が構造的に存在しない。Noul は confidence を持たず戻り値がそのまま確率なので、
 * confidence から尤度比への変換も不要になる。
 */

import { noul } from "@typesafe-ai/sdk";
import type { NoulQuestion, NoulResponse, SystemOneRequest } from "@typesafe-ai/sdk";

import { JUDGMENTAL_AXES, SPECIES } from "../axes.ts";
import type { Species } from "../axes.ts";
import { normalizeTable, validateTable } from "../likelihood.ts";
import type { LikelihoodTable } from "../likelihood.ts";
import type { SystemOneClient } from "../typesafe/client.ts";

/**
 * 種の記述。タヌキはアライグマ・アナグマと混同されやすいので学名と科で限定する。
 * ここが曖昧だと尤度がまるごとずれる。
 */
const SPECIES_DESCRIPTION: Readonly<Record<Species, string>> = {
  cat: "イエネコ（Felis catus）。品種を特定しない一般的な成獣。",
  tanuki:
    "タヌキ（Nyctereutes procyonoides、イヌ科）の成獣。" +
    "アライグマ（Procyon lotor）やアナグマとは別の種である。",
};

/**
 * 軸の値を自然文の特徴として述べたもの。
 * 軸 id や値 id をそのまま渡すと意味が伝わらないため、ここで言語化する。
 */
export const FEATURE_PHRASES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  A1: {
    long: "脚が胴の高さに対して長い",
    short: "脚が胴の高さに対して短い",
  },
  A2: {
    slender: "体型がしなやかで細身である",
    stocky: "体型がずんぐりとして寸胴である",
  },
  A3: {
    thin_long: "尾が細く長い",
    thick_short: "尾が太く短い",
  },
  B1: {
    flat: "顔が平たく、鼻先がほとんど前方に突き出ていない",
    protruding: "鼻先（吻）が前方に明瞭に突き出ている",
  },
  C1: {
    present: "目の周囲に暗い帯状の模様がある",
    absent: "目の周囲に暗い帯状の模様がない",
  },
  C2: {
    slit: "瞳孔が縦長のスリット状である",
    round: "瞳孔が丸い",
  },
  D1: {
    prominent: "ヒゲ（洞毛）が長く明瞭に目立つ",
    faint: "ヒゲ（洞毛）が短く目立たない",
  },
};

export const featurePhrase = (axisId: string, valueId: string): string => {
  const phrase = FEATURE_PHRASES[axisId]?.[valueId];
  if (phrase === undefined) throw new Error(`特徴の言語化が無い: ${axisId}.${valueId}`);
  return phrase;
}

export const questionId = (axisId: string, valueId: string, species: Species): string => {
  return `${axisId}__${valueId}__${species}`;
}

const parseQuestionId = (id: string): { axisId: string; valueId: string; species: Species } => {
  const parts = id.split("__");
  const [axisId, valueId, species] = parts;
  if (parts.length !== 3 || axisId === undefined || valueId === undefined) {
    throw new Error(`質問 id の形式が不正: ${id}`);
  }
  if (species !== "cat" && species !== "tanuki") throw new Error(`未知の種: ${id}`);
  return { axisId, valueId, species };
}

/**
 * 判定に使う全ての (軸, 値, 種) を 1 リクエストに載せる。
 * System One は 1 リクエスト内の質問を並列に評価し、質問は互いの答えを参照できないので、
 * 軸ごとに分けて投げる必要がない。
 */
export const buildElicitationRequest = (): SystemOneRequest<Record<string, NoulQuestion>> => {
  const questions: Record<string, NoulQuestion> = {};
  for (const axis of JUDGMENTAL_AXES) {
    for (const value of axis.values) {
      for (const species of SPECIES) {
        questions[questionId(axis.id, value.id, species)] = noul(
          {
            species: SPECIES_DESCRIPTION[species],
            feature: featurePhrase(axis.id, value.id),
            question:
              "`species` の標準的な外見において、`feature` は典型的に当てはまるか。",
          },
          {
            true: "その種の大多数の個体に当てはまる",
            false: "その種の大多数の個体には当てはまらない",
          },
        );
      }
    }
  }

  return {
    // 画像もキャラクター名も含めない。実在する動物の外見についての一般知識だけを問う。
    state: "実在する動物の外見的特徴に関する一般的な知識にもとづいて判断する。",
    questions,
  };
}

/** Noul の答えを尤度表に組み直す。値方向の和が 1 になる保証がないため正規化する。 */
export const parseElicitationResult = (answers: Readonly<Record<string, NoulResponse>>): LikelihoodTable => {
  const entries: Record<string, Record<string, Record<Species, number>>> = {};

  for (const axis of JUDGMENTAL_AXES) {
    for (const value of axis.values) {
      for (const species of SPECIES) {
        const id = questionId(axis.id, value.id, species);
        const answer = answers[id];
        if (answer === undefined) throw new Error(`回答が無い: ${id}`);
        const p = answer.noul;
        if (!Number.isFinite(p) || p < 0 || p > 1) {
          throw new Error(`Noul の値が確率でない: ${id} = ${p}`);
        }
        const { axisId, valueId } = parseQuestionId(id);
        entries[axisId] ??= {};
        entries[axisId]![valueId] ??= { cat: 0, tanuki: 0 };
        entries[axisId]![valueId]![species] = p;
      }
    }
  }

  const table = normalizeTable({ provenance: "elicited from Jev (2-B)", entries });
  validateTable(table);
  return table;
}

export const elicitLikelihoods = async (client: SystemOneClient): Promise<LikelihoodTable> => {
  const result = await client.systemOne(buildElicitationRequest());
  return parseElicitationResult(result.answers as Readonly<Record<string, NoulResponse>>);
}
