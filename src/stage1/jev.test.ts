import { test } from "node:test";
import assert from "node:assert/strict";

import type { Asset, ChoiceResponse } from "@typesafe-ai/sdk";

import { AXES, JUDGMENTAL_AXIS_IDS } from "../axes.ts";
import type { SystemOneClient } from "../typesafe/client.ts";
import { buildExtractionRequest, createJevExtractor, parseExtractionResult } from "./jev.ts";

const image = { type: "image", format: "png", data_base64: "AAAA" } as unknown as Asset;

const answersFor = (axisIds: readonly string[]): Record<string, ChoiceResponse> => {
  const answers: Record<string, ChoiceResponse> = {};
  for (const axisId of axisIds) {
    const axis = AXES.find((a) => a.id === axisId)!;
    const probabilities: Record<string, number> = {};
    axis.values.forEach((v, i) => {
      probabilities[v.id] = i === 0 ? 1 : 0;
    });
    answers[axisId] = {
      type: "choice",
      choice: axis.values[0]!.id,
      confidence: 1,
      probabilities,
    } as ChoiceResponse;
  }
  return answers;
};

test("全軸に Choice が 1 問ずつ載る", () => {
  const request = buildExtractionRequest(image, { kind: "L1" });
  assert.equal(Object.keys(request.questions).length, AXES.length);
  for (const question of Object.values(request.questions)) {
    assert.equal(question.type, "choice");
  }
});

test("選択肢が軸の値と一致する", () => {
  const request = buildExtractionRequest(image, { kind: "L1" });
  for (const axis of AXES) {
    const criteria = request.questions[axis.id]!.criteria;
    assert.deepEqual(Object.keys(criteria).toSorted(), axis.values.map((v) => v.id).toSorted());
  }
});

test("画像が assets として参照される", () => {
  const request = buildExtractionRequest(image, { kind: "L1" });
  assert.deepEqual(Object.values(request.assets ?? {}), [image]);
  // 参照名が state に文字列として現れていなければ画像が差し替わらない
  const refName = Object.keys(request.assets ?? {})[0]!;
  assert.ok(JSON.stringify(request.state).includes(refName));
});

// L1 では同一性に一切触れない。「名前を特定しないでください」と書くと、
// そこに特定しうる対象が存在することを教えてしまう。
test("L1 のリクエストに同一性への言及と禁止語が無い", () => {
  const request = buildExtractionRequest(image, { kind: "L1" });
  const serialized = JSON.stringify({ state: request.state, questions: request.questions });
  for (const word of ["ドラえもん", "名前", "特定", "ロボット", "青", "鈴", "ポケット"]) {
    assert.ok(!serialized.includes(word), `含まれている: ${word}`);
  }
});

test("L2 のプロンプトは L1 と同一である", () => {
  // L2 の違いは画像の前処理（グレースケール化とマスク）にあり、プロンプトではない。
  const l1 = buildExtractionRequest(image, { kind: "L1" });
  const l2 = buildExtractionRequest(image, { kind: "L2" });
  assert.deepEqual(l1.state, l2.state);
  assert.deepEqual(l1.questions, l2.questions);
});

test("L0 は渡された同一性を明示する", () => {
  const request = buildExtractionRequest(image, {
    kind: "L0",
    disclosedIdentity: "テスト対象A",
  });
  assert.ok(JSON.stringify(request.state).includes("テスト対象A"));
});

test("Choice の確率分布がそのまま読み取り結果になる", () => {
  const answers = answersFor(JUDGMENTAL_AXIS_IDS);
  answers["D1"] = {
    type: "choice",
    choice: "faint",
    confidence: 0.6,
    probabilities: { prominent: 0.2, faint: 0.8 },
  } as ChoiceResponse;

  const readings = parseExtractionResult(answers, JUDGMENTAL_AXIS_IDS);
  assert.deepEqual(readings["D1"], { prominent: 0.2, faint: 0.8 });
});

test("回答が欠けていると例外になる", () => {
  const answers = answersFor(JUDGMENTAL_AXIS_IDS);
  delete answers["A1"];
  assert.throws(() => parseExtractionResult(answers, JUDGMENTAL_AXIS_IDS), /回答が無い/);
});

test("クライアント経由で読み取り結果を取得できる", async () => {
  const client: SystemOneClient = {
    systemOne: async () => ({ answers: answersFor(AXES.map((a) => a.id)) }) as never,
  };
  const readings = await createJevExtractor(client, image).extract({ kind: "L1" });
  assert.equal(Object.keys(readings).length, AXES.length);
  // E1 もリーク検査のために読まれる
  assert.ok(readings["E1"] !== undefined);
});
