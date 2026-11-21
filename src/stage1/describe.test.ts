import { test } from "node:test";
import assert from "node:assert/strict";

import { ALL_AXIS_IDS } from "../axes.ts";
import { featurePhrase } from "../phrases.ts";
import { buildDescriptionPrompt, parseDescription } from "./describe.ts";

test("プロンプトに全ての部位が並ぶ", () => {
  const prompt = buildDescriptionPrompt({ kind: "L1" });
  for (const axisId of ALL_AXIS_IDS) assert.ok(prompt.includes(axisId), axisId);
});

// 選択肢の語彙を見せると、それに合わせて書かれてしまい、量子化段の材料が選択肢になる。
test("プロンプトに選択肢の言語化を含まない", () => {
  const prompt = buildDescriptionPrompt({ kind: "L1" });
  assert.ok(!prompt.includes(featurePhrase("A1", "short")));
  assert.ok(!prompt.includes(featurePhrase("A3", "thick_short")));
  assert.ok(!prompt.includes(featurePhrase("B1", "protruding")));
});

test("L1 のプロンプトに禁止語が無い", () => {
  assert.doesNotThrow(() => buildDescriptionPrompt({ kind: "L1" }));
  assert.doesNotThrow(() => buildDescriptionPrompt({ kind: "L2" }));
});

test("L0 は渡された同一性を明示する", () => {
  const prompt = buildDescriptionPrompt({ kind: "L0", disclosedIdentity: "テスト対象" });
  assert.ok(prompt.includes("テスト対象"));
});

test("記述と null を読み分ける", () => {
  const { descriptions, leaked } = parseDescription('{"A1": "背までの高さの 1/3", "A3": null}', [
    "A1",
    "A3",
  ]);
  assert.equal(descriptions["A1"], "背までの高さの 1/3");
  assert.equal(descriptions["A3"], null);
  assert.deepEqual(leaked, []);
});

// 禁止語が混ざった記述は量子化段に渡してはならない（手法 §1）。
test("禁止語が混ざった部位を列挙する", () => {
  const { leaked } = parseDescription('{"C1": "青みがかった領域", "C2": "丸い"}', ["C1", "C2"]);
  assert.deepEqual(leaked, ["C1"]);
});

test("記述が文字列でない出力を拒否する", () => {
  assert.throws(() => parseDescription('{"A1": {"short": 1}}', ["A1"]), /文字列でない/);
  assert.throws(() => parseDescription("not json", ["A1"]), /JSON として読めない/);
});

test("コードフェンスで囲まれた出力も読める", () => {
  const { descriptions } = parseDescription('```json\n{"A1": "短い記述"}\n```', ["A1"]);
  assert.equal(descriptions["A1"], "短い記述");
});
