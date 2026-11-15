import { test } from "node:test";
import assert from "node:assert/strict";

import { JUDGMENTAL_AXES, SPECIES } from "../src/axes.ts";
import type { Species } from "../src/axes.ts";
import { HAND_LIKELIHOODS, validateTable } from "../src/likelihood.ts";
import type { AxisReadings } from "../src/stage1/extractor.ts";
import { DEFAULT_KAPPA, KAPPA_SENSITIVITY, logMeanTable, reestimate } from "./reestimate.ts";
import type { LabeledReading } from "./reestimate.ts";

const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;

/** 一方が一様分布の場合の幾何平均。 */
const geoWithUniform = (p: number): number => Math.sqrt(p * 0.5);

const sample = (id: string, trueLabel: Species, readings: AxisReadings): LabeledReading => ({
  id,
  layer: "deformed",
  trueLabel,
  readings,
});

/** 全軸を 1 番目の値に振った読み取り結果。 */
const firstValues = (): AxisReadings =>
  Object.fromEntries(JUDGMENTAL_AXES.map((a) => [a.id, { [a.values[0]!.id]: 1 }]));

test("既定の擬似観測数と感度の範囲が仕様 §5 と一致する", () => {
  assert.equal(DEFAULT_KAPPA, 5);
  assert.deepEqual([...KAPPA_SENSITIVITY], [2, 5, 10]);
});

test("観測が無ければ基準表と一致する", () => {
  const table = reestimate([], HAND_LIKELIHOODS);
  for (const axis of JUDGMENTAL_AXES) {
    for (const value of axis.values) {
      for (const species of SPECIES) {
        assert.ok(
          near(
            table.entries[axis.id]![value.id]![species],
            HAND_LIKELIHOODS.entries[axis.id]![value.id]![species],
          ),
          `${axis.id}.${value.id}.${species}`,
        );
      }
    }
  }
});

test("観測が事前を動かし、擬似観測数が大きいほど事前に近い", () => {
  // 猫 5 点すべてが A1=short。事前の P(short|cat) は 0.15。
  const samples = Array.from({ length: 5 }, (_, i) => sample(`c${i}`, "cat", { A1: { short: 1 } }));
  const at = (kappa: number): number =>
    reestimate(samples, HAND_LIKELIHOODS, kappa).entries["A1"]!["short"]!.cat;

  assert.ok(near(at(2), 0.7571428571, 1e-9));
  assert.ok(near(at(5), 0.575, 1e-9));
  assert.ok(near(at(10), 0.4333333333, 1e-9));
  // 事前（0.15）からの距離が kappa とともに縮む
  assert.ok(Math.abs(at(10) - 0.15) < Math.abs(at(5) - 0.15));
  assert.ok(Math.abs(at(5) - 0.15) < Math.abs(at(2) - 0.15));
});

test("soft な観測は小数の重みとして効く", () => {
  const table = reestimate(
    [sample("c0", "cat", { A1: { short: 0.6, long: 0.4 } })],
    HAND_LIKELIHOODS,
    5,
  );
  assert.ok(near(table.entries["A1"]!["short"]!.cat, 0.225, 1e-9));
});

test("欠損軸は観測数に数えない", () => {
  const withMissing = reestimate(
    [sample("c0", "cat", { A1: null, A2: { stocky: 1 } })],
    HAND_LIKELIHOODS,
    5,
  );
  // A1 は観測ゼロなので事前のまま
  assert.ok(near(withMissing.entries["A1"]!["short"]!.cat, 0.15, 1e-9));
  // A2 は観測されたので動く
  assert.ok(withMissing.entries["A2"]!["stocky"]!.cat > 0.15);
});

test("再推定した表は各 (軸, 種) で 1 に合計し、検証を通る", () => {
  const samples = [sample("c0", "cat", firstValues()), sample("t0", "tanuki", firstValues())];
  const table = reestimate(samples, HAND_LIKELIHOODS);
  assert.doesNotThrow(() => validateTable(table));
  for (const axis of JUDGMENTAL_AXES) {
    for (const species of SPECIES) {
      const total = axis.values.reduce((s, v) => s + table.entries[axis.id]![v.id]![species], 0);
      assert.ok(near(total, 1), `${axis.id}/${species} = ${total}`);
    }
  }
});

test("判定除外軸は再推定の結果に現れない", () => {
  const table = reestimate(
    [sample("c0", "cat", { C2: { round: 1 }, E1: { absent: 1 } })],
    HAND_LIKELIHOODS,
  );
  assert.equal(table.entries["C2"], undefined);
  assert.equal(table.entries["E1"], undefined);
});

test("正でない擬似観測数を拒否する", () => {
  assert.throws(() => reestimate([], HAND_LIKELIHOODS, 0), /擬似観測数/);
  assert.throws(() => reestimate([], HAND_LIKELIHOODS, -1), /擬似観測数/);
});

test("同じ表の log 空間平均は元の表と一致する", () => {
  const table = logMeanTable(HAND_LIKELIHOODS, HAND_LIKELIHOODS);
  for (const axis of JUDGMENTAL_AXES) {
    for (const value of axis.values) {
      for (const species of SPECIES) {
        assert.ok(
          near(
            table.entries[axis.id]![value.id]![species],
            HAND_LIKELIHOODS.entries[axis.id]![value.id]![species],
          ),
          `${axis.id}.${value.id}.${species}`,
        );
      }
    }
  }
});

test("log 空間平均が幾何平均を正規化したものになる", () => {
  const other = {
    provenance: "test",
    entries: Object.fromEntries(
      JUDGMENTAL_AXES.map((axis) => [
        axis.id,
        Object.fromEntries(
          axis.values.map((v, i) => [
            v.id,
            { cat: i === 0 ? 0.5 : 0.5, tanuki: i === 0 ? 0.5 : 0.5 },
          ]),
        ),
      ]),
    ),
  };
  const table = logMeanTable(HAND_LIKELIHOODS, other);

  // 一方が一様なら、幾何平均は sqrt(p * 0.5) を正規化したものになる
  const a = HAND_LIKELIHOODS.entries["A1"]!;
  const z = geoWithUniform(a["long"]!.cat) + geoWithUniform(a["short"]!.cat);
  assert.ok(near(table.entries["A1"]!["long"]!.cat, geoWithUniform(a["long"]!.cat) / z, 1e-9));
  assert.doesNotThrow(() => validateTable(table));
});
