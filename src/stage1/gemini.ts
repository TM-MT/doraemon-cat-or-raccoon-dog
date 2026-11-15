/**
 * 記述段のバックエンド: Gemini Flash Lite に画像を見せる
 * （仕様 docs/problem-definition.md §7）。
 *
 * ここが担うのは往復だけで、プロンプトの組み立ても出力の解釈も describe.ts にある。
 * モデルを差し替えても軸の定義と読み取りの規則は変わらない。
 */

import { GoogleGenAI, createPartFromBase64, createUserContent } from "@google/genai";
import type { GenerateContentParameters, GenerateContentResponse } from "@google/genai";

import type { SubjectImage, VlmBackend } from "./extractor.ts";

export const DEFAULT_MODEL = "gemini-3.5-flash-lite";

const MIME_TYPE = { png: "image/png", jpeg: "image/jpeg" } as const;

/** 注入できるのは生成の口だけでよい。テストで実物の SDK を立てずに済む。 */
export interface GeminiModels {
  readonly generateContent: (
    request: GenerateContentParameters,
  ) => Promise<GenerateContentResponse>;
}

export const createGeminiBackend = (
  options: { readonly models?: GeminiModels; readonly model?: string } = {},
): VlmBackend => {
  const model = options.model ?? DEFAULT_MODEL;

  // 鍵は実際に呼ぶ直前まで要求しない。控えで足りる実行を鍵無しで通すため。
  let resolved = options.models;
  const models = (): GeminiModels => {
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
    describe: async (prompt: string, image: SubjectImage): Promise<string> => {
      const response = await models().generateContent({
        model,
        contents: createUserContent([
          createPartFromBase64(
            Buffer.from(image.bytes).toString("base64"),
            MIME_TYPE[image.format],
          ),
          prompt,
        ]),
      });

      // STOP 以外は、安全フィルタか出力切れか空応答。いずれも読み取りとして扱えない。
      const finishReason = response.candidates?.[0]?.finishReason;
      if (finishReason !== undefined && finishReason !== "STOP") {
        throw new Error(`応答が STOP で終わっていない: ${finishReason}`);
      }

      const text = response.text;
      if (text === undefined || text === "") throw new Error("応答に本文が無い");
      return text;
    },
  };
};
