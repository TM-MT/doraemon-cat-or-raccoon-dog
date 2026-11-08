import { test } from "node:test";
import assert from "node:assert/strict";

import type { Asset } from "@typesafe-ai/sdk";

import { AXES, JUDGMENTAL_AXES } from "../axes.ts";
import { infer } from "../infer.ts";
import { HAND_LIKELIHOODS } from "../likelihood.ts";
import { toObservations } from "./extractor.ts";
import { NOTES_KEY, buildPrompt, createVlmExtractor, parseVlmOutput } from "./vlm.ts";

const image = { type: "image", format: "png", data_base64: "AAAA" } as unknown as Asset;

test("プロンプトに全ての軸と選択肢が並ぶ", () => {
  const prompt = buildPrompt({ kind: "L1" });
  for (const axis of AXES) {
    assert.ok(prompt.includes(axis.id), `${axis.id} が無い`);
    for (const value of axis.values) {
      assert.ok(prompt.includes(value.id), `${axis.id}.${value.id} が無い`);
    }
  }
});

test("L1 のプロンプトに禁止語が無い", () => {
  const prompt = buildPrompt({ kind: "L1" });
  for (const word of ["ドラえもん", "ロボット", "鈴", "ポケット", "青"]) {
    assert.ok(!prompt.includes(word), `含まれている: ${word}`);
  }
});

// Jev との非対称性。VLM は自由にテキストを書けるので、名前を書かせない指示が必要になる。
test("VLM のプロンプトは名前を書かせない指示を含む", () => {
  const prompt = buildPrompt({ kind: "L1" });
  assert.ok(prompt.includes("名前"));
  assert.ok(prompt.includes("推測"));
});

test("観察できない項目を null にする指示を含む", () => {
  // 推測で埋められると、欠損であるべき軸が偽の証拠になる。
  assert.ok(buildPrompt({ kind: "L1" }).includes("null"));
});

test("L0 は渡された同一性を明示する", () => {
  const prompt = buildPrompt({ kind: "L0", disclosedIdentity: "テスト対象A" });
  assert.ok(prompt.includes("テスト対象A"));
});

test("正常な JSON 出力を読み取り結果に変換できる", () => {
  const raw = JSON.stringify({
    A1: { long: 0.1, short: 0.9 },
    A2: { slender: 0, stocky: 1 },
    A3: null,
    B1: { flat: 1, protruding: 0 },
    C1: { present: 0, absent: 1 },
    C2: { slit: 0.3, round: 0.7 },
    D1: { prominent: 1, faint: 0 },
    E1: { triangular: 0, small_round: 0, absent: 1 },
  });
  const { readings } = parseVlmOutput(raw);
  assert.deepEqual(readings["A1"], { long: 0.1, short: 0.9 });
  assert.equal(readings["A3"], null);

  // そのまま合成に流せる
  const result = infer(toObservations(readings), HAND_LIKELIHOODS);
  assert.ok(result.pCat > 0 && result.pCat < 1);
});

test("自由記述は読み取り結果に混ざらない", () => {
  const raw = JSON.stringify({
    A1: { long: 0, short: 1 },
    [NOTES_KEY]: { A1: "胴に対してかなり短い" },
  });
  const { readings, notes } = parseVlmOutput(raw, ["A1"]);
  assert.deepEqual(Object.keys(readings), ["A1"]);
  assert.equal(notes["A1"], "胴に対してかなり短い");
});

// 自由記述に禁止語が出ていたら、記述語彙の制限が効いていないという信号になる（§6）。
test("自由記述に混ざった禁止語を検出する", () => {
  const raw = JSON.stringify({
    A1: { long: 0, short: 1 },
    [NOTES_KEY]: { A1: "青い体で鈴を着けている" },
  });
  const { leakedWords } = parseVlmOutput(raw, ["A1"]);
  assert.equal(leakedWords.length, 1);
});

test("禁止語が無ければリークとして報告しない", () => {
  const raw = JSON.stringify({
    A1: { long: 0, short: 1 },
    [NOTES_KEY]: { A1: "脚は胴に対して短い" },
  });
  assert.deepEqual(parseVlmOutput(raw, ["A1"]).leakedWords, []);
});

test("JSON として読めない出力を拒否する", () => {
  assert.throws(() => parseVlmOutput("これは JSON ではない"), /JSON として読めない/);
});

test("分布でない値を拒否する", () => {
  assert.throws(() => parseVlmOutput(JSON.stringify({ A1: "short" }), ["A1"]), /分布でない/);
});

test("合計 1 でない分布を拒否する", () => {
  assert.throws(
    () => parseVlmOutput(JSON.stringify({ A1: { long: 0.2, short: 0.2 } }), ["A1"]),
    /合計/,
  );
});

test("バックエンド経由で読み取り結果を取得できる", async () => {
  const output = JSON.stringify(
    Object.fromEntries(
      JUDGMENTAL_AXES.map((axis) => [
        axis.id,
        Object.fromEntries(axis.values.map((v, i) => [v.id, i === 0 ? 1 : 0])),
      ]),
    ),
  );
  const extractor = createVlmExtractor(
    { describe: async () => output },
    image,
    JUDGMENTAL_AXES.map((a) => a.id),
  );
  const readings = await extractor.extract({ kind: "L1" });
  assert.equal(Object.keys(readings).length, JUDGMENTAL_AXES.length);
});
