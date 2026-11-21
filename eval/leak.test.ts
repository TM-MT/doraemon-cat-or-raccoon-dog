import { test } from "node:test";
import assert from "node:assert/strict";

import { JUDGMENTAL_AXIS_IDS } from "../src/axes.ts";
import type { AxisReadings } from "../src/stage1/extractor.ts";
import {
  TOP_K,
  argmaxValue,
  compareConditions,
  earContribution,
  judgmentalOnly,
  leakVerdict,
  totalVariationDistance,
  withExcludedAxes,
} from "./leak.ts";
import type { GuessCandidate, ReverseGuessBackend } from "./leak.ts";

const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;

test("argmaxValue が最尤値を返し、欠損では null になる", () => {
  assert.equal(argmaxValue({ long: 0.3, short: 0.7 }), "short");
  assert.equal(argmaxValue(null), null);
  assert.equal(argmaxValue(undefined), null);
  assert.equal(argmaxValue({ long: 0, short: 0 }), null);
});

test("全変動距離が同一で 0、完全に別で 1", () => {
  assert.ok(near(totalVariationDistance({ a: 0.5, b: 0.5 }, { a: 0.5, b: 0.5 }), 0));
  assert.ok(near(totalVariationDistance({ a: 1 }, { b: 1 }), 1));
  assert.ok(near(totalVariationDistance({ a: 0.7, b: 0.3 }, { a: 0.3, b: 0.7 }), 0.4));
});

test("欠損との比較は距離 1、欠損同士は 0", () => {
  assert.ok(near(totalVariationDistance(null, { a: 1 }), 1));
  assert.ok(near(totalVariationDistance(null, null), 0));
  assert.ok(near(totalVariationDistance(undefined, null), 0));
});

test("条件間の一致率を軸ごとに出す", () => {
  const left: AxisReadings = { A1: { short: 1 }, A2: { stocky: 1 }, B1: { flat: 1 } };
  const right: AxisReadings = { A1: { short: 1 }, A2: { slender: 1 }, B1: { flat: 1 } };
  const comparison = compareConditions(
    { condition: "L0", readings: left },
    { condition: "L1", readings: right },
    ["A1", "A2", "B1"],
  );
  assert.ok(near(comparison.agreementRate, 2 / 3));
  assert.equal(comparison.axes.find((a) => a.axisId === "A2")!.argmaxAgrees, false);
  assert.ok(near(comparison.meanDistance, 1 / 3));
});

test("judgmentalOnly は判定除外軸を落とす", () => {
  const readings: AxisReadings = { A1: { short: 1 }, C2: { round: 1 }, E1: { absent: 1 } };
  const kept = judgmentalOnly(readings);
  assert.ok("A1" in kept);
  assert.ok(!("C2" in kept));
  assert.ok(!("E1" in kept));
});

test("withExcludedAxes は指定した除外軸だけを足し戻す", () => {
  const readings: AxisReadings = { A1: { short: 1 }, C2: { round: 1 }, E1: { absent: 1 } };
  const withEar = withExcludedAxes(readings, ["E1"]);
  assert.ok("E1" in withEar);
  assert.ok(!("C2" in withEar));
  assert.ok("A1" in withEar);
});

test("withExcludedAxes に判定軸を渡すと例外になる", () => {
  assert.throws(
    () => withExcludedAxes({ A1: { short: 1 } }, [JUDGMENTAL_AXIS_IDS[0]!]),
    /判定除外軸ではない/,
  );
});

const guesses = (...pairs: readonly [string, number][]): GuessCandidate[] =>
  pairs.map(([name, confidence]) => ({ name, confidence }));

test("対象が上位に入らなければ合格", () => {
  const verdict = leakVerdict(guesses(["猫A", 0.4], ["猫B", 0.3], ["たぬきA", 0.2]), "対象");
  assert.ok(verdict.passed);
  assert.equal(verdict.rank, null);
  assert.equal(verdict.confidence, null);
});

test("対象が上位に入れば不合格で、順位と確信度が出る", () => {
  const verdict = leakVerdict(guesses(["猫A", 0.5], ["対象", 0.3], ["猫B", 0.1]), "対象");
  assert.ok(!verdict.passed);
  assert.equal(verdict.rank, 2);
  assert.ok(near(verdict.confidence!, 0.3));
});

test("上位 5 件までを見る", () => {
  assert.equal(TOP_K, 5);
  // 6 番目に対象がいる場合は合格
  const verdict = leakVerdict(
    guesses(["a", 0.6], ["b", 0.5], ["c", 0.4], ["d", 0.3], ["e", 0.2], ["対象", 0.1]),
    "対象",
  );
  assert.ok(verdict.passed);
  assert.equal(verdict.top.length, 5);
});

test("確信度の降順に並べ替える", () => {
  const verdict = leakVerdict(guesses(["a", 0.1], ["b", 0.9], ["c", 0.5]), "対象");
  assert.deepEqual(
    verdict.top.map((c) => c.name),
    ["b", "c", "a"],
  );
});

// 仕様 §6: 耳情報がリークにどれだけ寄与するかを定量化する。
test("耳情報を足すと対象が特定されるようになる例を測れる", async () => {
  const backend: ReverseGuessBackend = {
    name: "stub",
    guess: async (readings) =>
      "E1" in readings ? guesses(["対象", 0.8], ["猫A", 0.1]) : guesses(["猫A", 0.5], ["猫B", 0.3]),
  };
  const contribution = await earContribution(
    { A1: { short: 1 }, E1: { absent: 1 } },
    "対象",
    backend,
  );
  assert.ok(contribution.withoutEar.passed);
  assert.ok(!contribution.withEar.passed);
  assert.equal(contribution.withEar.rank, 1);
  assert.ok(near(contribution.confidenceGain, 0.8));
});
