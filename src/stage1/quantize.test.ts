import { test } from "node:test";
import assert from "node:assert/strict";

import type { ChoiceResponse } from "@typesafe-ai/sdk";

import { featurePhrase } from "../phrases.ts";
import type { SystemOneClient } from "../typesafe/client.ts";
import { buildQuantizationRequest, parseQuantization, quantize } from "./quantize.ts";

const descriptions = { A1: "背までの高さの 1/3", A3: null, B1: "目の面から前に出ている" };

test("記述のある部位だけを質問にする", () => {
  const request = buildQuantizationRequest(descriptions, ["A1", "A3", "B1"]);
  assert.deepEqual(Object.keys(request.questions).toSorted(), ["A1", "B1"]);
  const state = request.state as Record<string, string>;
  assert.equal(state["A1"], "背までの高さの 1/3");
  assert.ok(!("A3" in state));
});

// 画像を渡さないことがこの段の要点（仕様 §6）。
test("リクエストに画像が入らない", () => {
  const request = buildQuantizationRequest(descriptions, ["A1", "A3", "B1"]);
  assert.equal(request.assets, undefined);
});

test("選択肢は軸の言語化をそのまま使う", () => {
  const request = buildQuantizationRequest(descriptions, ["A1"]);
  const criteria = (request.questions["A1"] as { criteria: Record<string, string> }).criteria;
  assert.equal(criteria["short"], featurePhrase("A1", "short"));
  assert.equal(criteria["long"], featurePhrase("A1", "long"));
});

// 禁止語を含む記述を渡すと、この段が同一性を知りうる（仕様 §6）。
test("禁止語を含む記述は渡さない", () => {
  assert.throws(() => buildQuantizationRequest({ C1: "青みがかった領域" }, ["C1"]), /禁止語/);
});

test("回答を分布にし、記述の無い部位は欠損にする", () => {
  const answers = {
    A1: {
      type: "choice",
      choice: "short",
      confidence: 0.9,
      probabilities: { long: 0.1, short: 0.9 },
    },
  } as unknown as Record<string, ChoiceResponse>;
  const readings = parseQuantization(answers, { A1: "記述", A3: null }, ["A1", "A3"]);
  assert.deepEqual(readings["A1"], { long: 0.1, short: 0.9 });
  assert.equal(readings["A3"], null);
});

test("観察できた部位が無ければ API を呼ばない", async () => {
  const client: SystemOneClient = {
    systemOne: async () => {
      throw new Error("呼んではいけない");
    },
  };
  const readings = await quantize(client, { A1: null, A3: null }, ["A1", "A3"]);
  assert.deepEqual(readings, { A1: null, A3: null });
});
