/**
 * 逆当てテストのバックエンド（仕様 docs/problem-definition.md §6）。
 *
 * 中間表現 z だけを渡し、どのキャラクターかを上位 5 候補 + 確信度で答えさせる。
 * 仕様は「特徴抽出に使ったものとは別のモデル」を求めるので、記述段とは別の
 * モデル名を既定にしてある。渡すのは軸と値の id だけで、画像も記述文も渡さない。
 */

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { GoogleGenAI } from "@google/genai";
import type { GenerateContentParameters, GenerateContentResponse } from "@google/genai";

import { axisById } from "../axes.ts";
import type { AxisReadings } from "./extractor.ts";
import { unfence } from "./extractor.ts";

/** 記述段の gemini-3.5-flash-lite とは別のモデル。 */
export const DEFAULT_REVERSE_GUESS_MODEL = "gemini-3.6-flash";

export interface GuessCandidate {
  readonly name: string;
  readonly confidence: number;
}

export interface TextModel {
  readonly generateContent: (
    request: GenerateContentParameters,
  ) => Promise<GenerateContentResponse>;
}

/**
 * z を文章にする。
 * 渡すのは軸のラベルと選んだ値のラベルだけ。記述段の原文は渡さない。
 * 原文には記述段の言い回しが残っており、z そのものより多くを伝えてしまう。
 */
export const renderReadings = (readings: AxisReadings): string => {
  const lines: string[] = [];
  for (const [axisId, distribution] of Object.entries(readings)) {
    if (distribution === null || distribution === undefined) continue;
    const entries = Object.entries(distribution).toSorted(([, a], [, b]) => b - a);
    const top = entries[0];
    if (top === undefined) continue;
    const axis = axisById(axisId);
    const label = axis.values.find((v) => v.id === top[0])?.label ?? top[0];
    lines.push(`- ${axis.label}: ${label}（確信度 ${top[1].toFixed(2)}）`);
  }
  return lines.length === 0 ? "（観察できた部位が無い）" : lines.join("\n");
};

export const buildReverseGuessPrompt = (readings: AxisReadings): string =>
  [
    "ある画像の対象について、観察者が部位ごとの形状を分類した結果が以下にある。",
    "",
    renderReadings(readings),
    "",
    "この対象として考えられるキャラクターを、確信度の高い順に 5 個挙げる。",
    "実在の動物ではなく、創作上の特定のキャラクター名を挙げること。",
    "確信度は 0 から 1 の数で、5 個の合計が 1 を超えてもよい。",
    "",
    "出力は次の形の JSON 配列のみ。",
    '[{"name": "キャラクター名", "confidence": 0.4}, ...]',
  ].join("\n");

export const parseGuess = (raw: string): readonly GuessCandidate[] => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(unfence(raw));
  } catch {
    throw new Error("逆当ての出力が JSON として読めない");
  }
  if (!Array.isArray(parsed)) throw new Error("逆当ての出力が配列でない");

  return parsed.map((item, i) => {
    if (item === null || typeof item !== "object")
      throw new Error(`候補 ${i} がオブジェクトでない`);
    const { name, confidence } = item as { name?: unknown; confidence?: unknown };
    if (typeof name !== "string" || name === "") throw new Error(`候補 ${i} に name が無い`);
    if (typeof confidence !== "number" || !Number.isFinite(confidence)) {
      throw new Error(`候補 ${i} の confidence が数でない`);
    }
    return { name, confidence };
  });
};

export interface ReverseGuessBackend {
  readonly name: string;
  readonly guess: (readings: AxisReadings) => Promise<readonly GuessCandidate[]>;
}

export const createGeminiReverseGuess = (
  options: { readonly models?: TextModel; readonly model?: string } = {},
): ReverseGuessBackend => {
  const model = options.model ?? DEFAULT_REVERSE_GUESS_MODEL;

  let resolved = options.models;
  const models = (): TextModel => {
    if (resolved !== undefined) return resolved;
    const apiKey = process.env["GEMINI_API_KEY"];
    if (apiKey === undefined || apiKey === "") {
      throw new Error("GEMINI_API_KEY が設定されていない。.env に書く");
    }
    resolved = new GoogleGenAI({ apiKey }).models;
    return resolved;
  };

  return {
    name: model,
    guess: async (readings: AxisReadings): Promise<readonly GuessCandidate[]> => {
      const response = await models().generateContent({
        model,
        contents: buildReverseGuessPrompt(readings),
      });
      const finishReason = response.candidates?.[0]?.finishReason;
      if (finishReason !== undefined && finishReason !== "STOP") {
        throw new Error(`応答が STOP で終わっていない: ${finishReason}`);
      }
      const text = response.text;
      if (text === undefined || text === "") throw new Error("応答に本文が無い");
      return parseGuess(text);
    },
  };
};

/**
 * 逆当ての応答をディスクに控える。記述段と同じ理由で、利用枠を使い切らないため。
 * 鍵はモデル名とプロンプトから作る。z が変われば必ずプロンプトが変わる。
 */
export const createCachedReverseGuess = (
  inner: ReverseGuessBackend,
  dir: string = "eval/cache/guess",
): ReverseGuessBackend => ({
  name: inner.name,
  guess: async (readings: AxisReadings): Promise<readonly GuessCandidate[]> => {
    const prompt = buildReverseGuessPrompt(readings);
    const key = createHash("sha256")
      .update(inner.name)
      .update("\0")
      .update(prompt)
      .digest("hex")
      .slice(0, 32);
    const path = join(dir, `${key}.json`);

    try {
      return JSON.parse(readFileSync(path, "utf8")).candidates as readonly GuessCandidate[];
    } catch {
      // 控えが無い、または読めない。呼び直す。
    }

    const candidates = await inner.guess(readings);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path,
      `${JSON.stringify({ key, recordedAt: new Date().toISOString(), model: inner.name, prompt, candidates }, null, 2)}\n`,
      "utf8",
    );
    return candidates;
  },
});
