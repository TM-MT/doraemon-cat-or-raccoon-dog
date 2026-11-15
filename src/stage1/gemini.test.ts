import { test } from "node:test";
import assert from "node:assert/strict";

import type { GenerateContentParameters, GenerateContentResponse } from "@google/genai";

import { DEFAULT_MODEL, createGeminiBackend } from "./gemini.ts";
import type { GeminiModels } from "./gemini.ts";
import type { SubjectImage } from "./extractor.ts";

const image: SubjectImage = { format: "jpeg", bytes: new Uint8Array([1, 2, 3]) };

const fakeModels = (
  response: Record<string, unknown>,
  capture?: (request: GenerateContentParameters) => void,
): GeminiModels => ({
  generateContent: async (request) => {
    capture?.(request);
    return response as unknown as GenerateContentResponse;
  },
});

const stopped = (text: string): Record<string, unknown> => ({
  text,
  candidates: [{ finishReason: "STOP" }],
});

test("画像とプロンプトを 1 つの内容として送る", async () => {
  let sent: GenerateContentParameters | undefined;
  const backend = createGeminiBackend({
    models: fakeModels(stopped('{"A1": null}'), (request) => {
      sent = request;
    }),
  });

  assert.equal(await backend.describe("項目を答える", image), '{"A1": null}');
  assert.ok(sent !== undefined);
  assert.equal(sent.model, DEFAULT_MODEL);

  const parts = (sent.contents as { parts: Record<string, unknown>[] }).parts;
  assert.deepEqual(parts[0], { inlineData: { data: "AQID", mimeType: "image/jpeg" } });
  assert.deepEqual(parts[1], { text: "項目を答える" });
});

// 安全フィルタや出力切れを本文として読むと、分かりにくい失敗になる。
test("STOP で終わらなかった応答を落とす", async () => {
  const backend = createGeminiBackend({
    models: fakeModels({ text: '{"A1"', candidates: [{ finishReason: "MAX_TOKENS" }] }),
  });
  await assert.rejects(() => backend.describe("p", image), /MAX_TOKENS/);
});

test("本文が無い応答を落とす", async () => {
  const backend = createGeminiBackend({
    models: fakeModels({ candidates: [{ finishReason: "STOP" }] }),
  });
  await assert.rejects(() => backend.describe("p", image), /本文が無い/);
});
