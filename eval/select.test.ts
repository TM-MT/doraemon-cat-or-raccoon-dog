import { test } from "node:test";
import assert from "node:assert/strict";

import { JUDGMENTAL_AXES } from "../src/axes.ts";
import type { Species } from "../src/axes.ts";
import { infer } from "../src/infer.ts";
import { HAND_LIKELIHOODS } from "../src/likelihood.ts";
import { toObservations } from "../src/stage1/extractor.ts";
import type { AxisReadings } from "../src/stage1/extractor.ts";
import { reestimate } from "./reestimate.ts";
import type { LabeledReading } from "./reestimate.ts";
import {
  SELECTION_TOLERANCE,
  buildCandidates,
  fixedTableCandidate,
  reestimatedCandidate,
  selectCandidates,
} from "./select.ts";
import type { Candidate } from "./select.ts";

const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;

/** その種にとって尤度が高い値へ全軸を振った読み取り結果。 */
const readingFor = (side: Species): AxisReadings =>
  Object.fromEntries(
    JUDGMENTAL_AXES.map((axis) => {
      const best = axis.values.reduce((a, b) =>
        HAND_LIKELIHOODS.entries[axis.id]![b.id]![side] >
        HAND_LIKELIHOODS.entries[axis.id]![a.id]![side]
          ? b
          : a,
      );
      return [axis.id, { [best.id]: 1 }];
    }),
  );

const sample = (
  id: string,
  layer: "real" | "deformed",
  trueLabel: Species,
  looksLike: Species,
): LabeledReading => ({ id, layer, trueLabel, readings: readingFor(looksLike) });

/** 実写層は正しく、デフォルメ層のアニメ猫 3 点がたぬき寄りに見えるセット。 */
const triggeringSamples = (): LabeledReading[] => {
  const out: LabeledReading[] = [];
  for (let i = 0; i < 5; i += 1) {
    out.push(sample(`rc${i}`, "real", "cat", "cat"));
    out.push(sample(`rt${i}`, "real", "tanuki", "tanuki"));
    out.push(sample(`dc${i}`, "deformed", "cat", i < 3 ? "tanuki" : "cat"));
    out.push(sample(`dt${i}`, "deformed", "tanuki", "tanuki"));
  }
  return out;
};

const cleanSamples = (): LabeledReading[] =>
  triggeringSamples().map((s) =>
    s.layer === "deformed" && s.trueLabel === "cat"
      ? { id: s.id, layer: s.layer, trueLabel: s.trueLabel, readings: readingFor("cat") }
      : s,
  );

test("許容差が仕様 §5 と一致する", () => {
  assert.equal(SELECTION_TOLERANCE, 0.02);
});

test("固定表の候補は合成を直接呼んだ結果と一致する", () => {
  const samples = cleanSamples();
  const predictions = fixedTableCandidate("hand", HAND_LIKELIHOODS).predict(samples);
  for (const [i, prediction] of predictions.entries()) {
    const expected = infer(toObservations(samples[i]!.readings), HAND_LIKELIHOODS).pCat;
    assert.ok(near(prediction.pCat, expected), prediction.id);
  }
});

test("固定表の候補の予測は他のサンプルに依存しない", () => {
  const samples = triggeringSamples();
  const candidate = fixedTableCandidate("hand", HAND_LIKELIHOODS);
  const all = candidate.predict(samples);
  const subset = candidate.predict(samples.slice(0, 4));
  for (const prediction of subset) {
    const same = all.find((p) => p.id === prediction.id)!;
    assert.ok(near(prediction.pCat, same.pCat), prediction.id);
  }
});

// 入れ子 leave-one-out の要点。デフォルメ層の各点は自分を除いた表で採点される。
test("再推定版はデフォルメ層の各点を自分を除いた表で採点する", () => {
  const samples = triggeringSamples();
  const predictions = reestimatedCandidate("loo", HAND_LIKELIHOODS).predict(samples);

  const deformed = samples.filter((s) => s.layer === "deformed");
  const target = deformed.find((s) => s.id === "dc0")!;

  // 自分を含めて当てはめた表で採点すると違う値になる（含めていない証拠）
  const withSelf = infer(
    toObservations(target.readings),
    reestimate(deformed, HAND_LIKELIHOODS),
  ).pCat;
  const looPrediction = predictions.find((p) => p.id === "dc0")!.pCat;
  assert.ok(!near(looPrediction, withSelf, 1e-6), `loo=${looPrediction} withSelf=${withSelf}`);

  // 自分を除いて当てはめた表と一致する
  const withoutSelf = infer(
    toObservations(target.readings),
    reestimate(
      deformed.filter((s) => s.id !== "dc0"),
      HAND_LIKELIHOODS,
    ),
  ).pCat;
  assert.ok(near(looPrediction, withoutSelf), `loo=${looPrediction} withoutSelf=${withoutSelf}`);
});

test("実写層はデフォルメ層全体から作った表で採点する", () => {
  const samples = triggeringSamples();
  const predictions = reestimatedCandidate("loo", HAND_LIKELIHOODS).predict(samples);
  const deformed = samples.filter((s) => s.layer === "deformed");
  const target = samples.find((s) => s.id === "rc0")!;

  // 実写層は当てはめに使われていないので、除外する必要がない
  const expected = infer(
    toObservations(target.readings),
    reestimate(deformed, HAND_LIKELIHOODS),
  ).pCat;
  assert.ok(near(predictions.find((p) => p.id === "rc0")!.pCat, expected));
});

test("発動条件を満たす基準表には再推定版が加わる", () => {
  const { candidates, triggers } = buildCandidates(
    [{ name: "2-A", table: HAND_LIKELIHOODS }],
    triggeringSamples(),
  );
  assert.ok(triggers.get("2-A")!.fired);
  assert.deepEqual(
    candidates.map((c) => c.name),
    ["2-A", "2-A + reestimated"],
  );
});

test("発動しない基準表には再推定版を加えない", () => {
  const { candidates, triggers } = buildCandidates(
    [{ name: "2-A", table: HAND_LIKELIHOODS }],
    cleanSamples(),
  );
  assert.ok(!triggers.get("2-A")!.fired);
  assert.deepEqual(
    candidates.map((c) => c.name),
    ["2-A"],
  );
});

test("実写層の合格基準を満たさない候補を除外する", () => {
  // 猫とたぬきを入れ替えた表は実写層で落ちる
  const swapped = {
    provenance: "swapped",
    entries: Object.fromEntries(
      Object.entries(HAND_LIKELIHOODS.entries).map(([axisId, values]) => [
        axisId,
        Object.fromEntries(
          Object.entries(values).map(([v, l]) => [v, { cat: l.tanuki, tanuki: l.cat }]),
        ),
      ]),
    ),
  };
  const result = selectCandidates(
    [fixedTableCandidate("hand", HAND_LIKELIHOODS), fixedTableCandidate("swapped", swapped)],
    cleanSamples(),
  );
  assert.equal(result.results.length, 2);
  assert.deepEqual(
    result.survivors.map((r) => r.name),
    ["hand"],
  );
  assert.deepEqual(
    result.winners.map((r) => r.name),
    ["hand"],
  );
});

test("差が許容範囲内の候補は勝者を決めず全て併記する", () => {
  const samples = cleanSamples();
  // 同じ表を名前だけ変えて 2 つ並べると、差は 0 なので両方が残る
  const result = selectCandidates(
    [fixedTableCandidate("a", HAND_LIKELIHOODS), fixedTableCandidate("b", HAND_LIKELIHOODS)],
    samples,
  );
  assert.equal(result.winners.length, 2);
});

test("実写層を通る候補が無ければ勝者は空になる", () => {
  const alwaysHalf: Candidate = {
    name: "flat",
    predict: (samples) =>
      samples.map((s) => ({ id: s.id, layer: s.layer, trueLabel: s.trueLabel, pCat: 0.5 })),
  };
  const result = selectCandidates([alwaysHalf], cleanSamples());
  assert.equal(result.survivors.length, 0);
  assert.equal(result.winners.length, 0);
});
