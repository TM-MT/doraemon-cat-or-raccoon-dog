import { test } from "node:test";
import assert from "node:assert/strict";

import {
  CRITERIA,
  TRIGGER_MISCLASSIFIED_ANIME_CATS,
  evaluate,
  selectionScore,
  triggerDecision,
} from "./gates.ts";
import type { Prediction } from "./metrics.ts";

const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;

/** 各層 5 点ずつの予測を作る。wrong に指定した体数だけ逆側に振る。 */
const predictions = (opts: {
  realCatWrong?: number;
  realTanukiWrong?: number;
  deformedCatWrong?: number;
  deformedTanukiWrong?: number;
}): Prediction[] => {
  const out: Prediction[] = [];
  const add = (layer: "real" | "deformed", trueLabel: "cat" | "tanuki", wrong: number): void => {
    for (let i = 0; i < 5; i += 1) {
      const correctP = trueLabel === "cat" ? 0.95 : 0.05;
      const wrongP = trueLabel === "cat" ? 0.05 : 0.95;
      out.push({
        id: `${layer}-${trueLabel}-${i}`,
        layer,
        trueLabel,
        pCat: i < wrong ? wrongP : correctP,
      });
    }
  };
  add("real", "cat", opts.realCatWrong ?? 0);
  add("real", "tanuki", opts.realTanukiWrong ?? 0);
  add("deformed", "cat", opts.deformedCatWrong ?? 0);
  add("deformed", "tanuki", opts.deformedTanukiWrong ?? 0);
  return out;
};

test("合格基準の値が問題定義 §5 と一致する", () => {
  assert.equal(CRITERIA.realAccuracy, 0.9);
  assert.equal(CRITERIA.deformedAccuracy, 0.8);
  assert.equal(CRITERIA.brierScore, 0.2);
  assert.equal(TRIGGER_MISCLASSIFIED_ANIME_CATS, 3);
});

test("誤りが無ければ両層とも合格", () => {
  const e = evaluate(predictions({}));
  assert.ok(e.real.passed);
  assert.ok(e.deformed.passed);
  assert.ok(e.passed);
});

test("実写層は 10 点中 1 点の誤りまで accuracy を満たす", () => {
  assert.ok(near(evaluate(predictions({ realCatWrong: 1 })).real.metrics.accuracy, 0.9));
  assert.ok(evaluate(predictions({ realCatWrong: 1 })).real.accuracyPassed);
  assert.ok(!evaluate(predictions({ realCatWrong: 2 })).real.accuracyPassed);
});

test("デフォルメ層は 10 点中 2 点の誤りまで accuracy を満たす", () => {
  assert.ok(evaluate(predictions({ deformedCatWrong: 2 })).deformed.accuracyPassed);
  assert.ok(!evaluate(predictions({ deformedCatWrong: 3 })).deformed.accuracyPassed);
});

test("accuracy と Brier の両方を満たさないと層として合格しない", () => {
  // 全件を 0.5 と答えると accuracy は満たしうるが Brier が 0.25 で落ちる
  const flat = predictions({}).map((p) => ({ ...p, pCat: p.trueLabel === "cat" ? 0.51 : 0.49 }));
  const e = evaluate(flat);
  assert.ok(e.real.accuracyPassed);
  assert.ok(!e.real.brierPassed);
  assert.ok(!e.real.passed);
});

// --- 発動条件（手法 §4）: 三つの論理積 ---

test("三条件が揃うと発動する", () => {
  const d = triggerDecision(predictions({ deformedCatWrong: 3 }));
  assert.ok(d.fired);
  assert.ok(d.deformedFailed);
  assert.equal(d.misclassifiedAnimeCats, 3);
  assert.equal(d.animeCats, 5);
  assert.ok(d.biasedTowardTanuki);
  assert.ok(d.realPassed);
});

test("デフォルメ層が合格していれば発動しない", () => {
  const d = triggerDecision(predictions({ deformedCatWrong: 2 }));
  assert.ok(!d.fired);
  assert.ok(!d.deformedFailed);
});

test("デフォルメ層が落ちても、アニメ猫の誤りが 2 点なら発動しない", () => {
  // アニメ猫 2 点とアニメたぬき 2 点を外すと accuracy 0.6 で層は落ちるが、
  // 誤りがアニメ猫に偏っていないので発動しない。
  const d = triggerDecision(predictions({ deformedCatWrong: 2, deformedTanukiWrong: 2 }));
  assert.ok(d.deformedFailed);
  assert.equal(d.misclassifiedAnimeCats, 2);
  assert.ok(!d.biasedTowardTanuki);
  assert.ok(!d.fired);
});

test("逆方向の失敗では発動しない", () => {
  // アニメたぬきが猫と判定される向き。ドメインギャップの仮説が予測しない。
  const d = triggerDecision(predictions({ deformedTanukiWrong: 3 }));
  assert.ok(d.deformedFailed);
  assert.equal(d.misclassifiedAnimeCats, 0);
  assert.ok(!d.fired);
});

test("実写層が落ちていれば発動しない", () => {
  const d = triggerDecision(predictions({ realCatWrong: 3, deformedCatWrong: 3 }));
  assert.ok(d.deformedFailed);
  assert.ok(d.biasedTowardTanuki);
  assert.ok(!d.realPassed);
  assert.ok(!d.fired);
});

test("選択指標はデフォルメ層だけを見る", () => {
  const all = predictions({ realCatWrong: 5 });
  const deformedOnly = all.filter((p) => p.layer === "deformed");
  assert.ok(near(selectionScore(all), selectionScore(deformedOnly)));
});
