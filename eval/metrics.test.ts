import { test } from "node:test";
import assert from "node:assert/strict";

import {
  ECE_BINS,
  accuracy,
  brierScore,
  calibrationBins,
  expectedCalibrationError,
  isCorrect,
  layerMetrics,
  predictedLabel,
} from "./metrics.ts";
import type { Prediction } from "./metrics.ts";

const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;

const p = (
  id: string,
  layer: "real" | "deformed",
  trueLabel: "cat" | "tanuki",
  pCat: number,
): Prediction => ({ id, layer, trueLabel, pCat });

// 問題定義 §5 は P(cat) < 0.5 をたぬき判定と定める。境界は cat 側に入る。
test("判定の境界は P(cat) = 0.5 で cat 側", () => {
  assert.equal(predictedLabel(0.5), "cat");
  assert.equal(predictedLabel(0.4999), "tanuki");
  assert.equal(predictedLabel(0.5001), "cat");
});

test("accuracy が的中率を返す", () => {
  const predictions = [
    p("a", "real", "cat", 0.9),
    p("b", "real", "cat", 0.1),
    p("c", "real", "tanuki", 0.1),
    p("d", "real", "tanuki", 0.1),
  ];
  assert.ok(near(accuracy(predictions), 0.75));
  assert.deepEqual(predictions.map(isCorrect), [true, false, true, true]);
});

test("Brier score が既知の値と一致する", () => {
  // 完全な予測は 0
  assert.ok(near(brierScore([p("a", "real", "cat", 1), p("b", "real", "tanuki", 0)]), 0));
  // 常に 0.5 と答えると 0.25
  assert.ok(near(brierScore([p("a", "real", "cat", 0.5), p("b", "real", "tanuki", 0.5)]), 0.25));
  // 完全に外すと 1
  assert.ok(near(brierScore([p("a", "real", "cat", 0), p("b", "real", "tanuki", 1)]), 1));
});

test("ECE は完全に較正されていれば 0、確信して外せば 1", () => {
  assert.ok(
    near(expectedCalibrationError([p("a", "real", "cat", 1), p("b", "real", "tanuki", 0)]), 0),
  );
  assert.ok(
    near(expectedCalibrationError([p("a", "real", "cat", 0), p("b", "real", "tanuki", 1)]), 1),
  );
});

test("較正ビンの件数の合計が全件に一致し、上端が最後のビンに入る", () => {
  const predictions = [0.5, 0.6, 0.7, 0.8, 0.9, 1.0].map((v, i) => p(`x${i}`, "real", "cat", v));
  const bins = calibrationBins(predictions);
  assert.equal(bins.length, ECE_BINS);
  assert.equal(
    bins.reduce((s, b) => s + b.count, 0),
    predictions.length,
  );
  // 確信度 1.0 は最後のビンに入る（上端を含める扱い）
  assert.ok(bins[ECE_BINS - 1]!.count >= 1);
});

test("layerMetrics が層でフィルタする", () => {
  const predictions = [
    p("a", "real", "cat", 1),
    p("b", "real", "tanuki", 0),
    p("c", "deformed", "cat", 0),
  ];
  const real = layerMetrics(predictions, "real");
  const deformed = layerMetrics(predictions, "deformed");
  assert.equal(real.count, 2);
  assert.ok(near(real.accuracy, 1));
  assert.equal(deformed.count, 1);
  assert.ok(near(deformed.accuracy, 0));
});

test("空の予測は例外になる", () => {
  assert.throws(() => accuracy([]), /accuracy/);
  assert.throws(() => brierScore([]), /Brier/);
  assert.throws(() => expectedCalibrationError([]), /ECE/);
});
