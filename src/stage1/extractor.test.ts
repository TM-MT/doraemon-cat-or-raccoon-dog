import { test } from "node:test";
import assert from "node:assert/strict";

import { AXES, JUDGMENTAL_AXES } from "../axes.ts";
import { certain, infer } from "../infer.ts";
import { featurePhrase } from "../phrases.ts";
import { HAND_LIKELIHOODS } from "../likelihood.ts";
import { assertNameBlind, toObservations, validateReadings } from "./extractor.ts";
import type { AxisReadings } from "./extractor.ts";

test("toObservations は判定に使う全ての軸を返す", () => {
  const observations = toObservations({});
  assert.equal(observations.length, JUDGMENTAL_AXES.length);
  assert.deepEqual(
    observations.map((o) => o.axisId).toSorted(),
    JUDGMENTAL_AXES.map((a) => a.id).toSorted(),
  );
});

// 読み取り結果に E1 が入っていても合成には届かない。
// 判定に使う軸だけを拾う構造になっているため。
test("toObservations は E1 を構造的に落とす", () => {
  const readings: AxisReadings = {
    E1: { absent: 1 },
    A1: { short: 1 },
  };
  const observations = toObservations(readings);
  assert.ok(!observations.some((o) => o.axisId === "E1"));
  assert.ok(observations.some((o) => o.axisId === "A1"));
});

test("E1 を含む読み取り結果でも合成が通る", () => {
  // E1 を渡すと infer は例外を投げる仕様なので、toObservations を経由すれば
  // 安全に合成できることを結合として確認する。
  const readings: AxisReadings = { E1: { absent: 1 }, C1: { absent: 1 } };
  const result = infer(toObservations(readings), HAND_LIKELIHOODS);
  // E1 が落ちるので、C1 だけを渡したときと同じになる
  const c1Only = infer([certain("C1", "absent")], HAND_LIKELIHOODS);
  assert.ok(Math.abs(result.pCat - c1Only.pCat) < 1e-9);
});

test("null の軸は欠損になる", () => {
  const observations = toObservations({ A1: null, C1: { absent: 1 } });
  const a1 = observations.find((o) => o.axisId === "A1")!;
  const c1 = observations.find((o) => o.axisId === "C1")!;
  assert.equal(a1.kind, "missing");
  assert.equal(c1.kind, "observed");
});

test("未指定の軸も欠損になる", () => {
  const observations = toObservations({ C1: { absent: 1 } });
  assert.equal(observations.find((o) => o.axisId === "D1")!.kind, "missing");
});

test("validateReadings が軸に無い値を拒否する", () => {
  assert.throws(() => validateReadings({ A1: { medium: 1 } }), /値 medium はない/);
});

test("validateReadings が合計 1 でない分布を拒否する", () => {
  assert.throws(() => validateReadings({ A1: { long: 0.3, short: 0.3 } }), /合計/);
});

test("validateReadings は null を許す", () => {
  assert.doesNotThrow(() => validateReadings({ A1: null }));
});

test("assertNameBlind が禁止語を検出する", () => {
  assert.throws(() => assertNameBlind("青い体のロボット"), /禁止語/);
  assert.doesNotThrow(() => assertNameBlind("脚が胴の高さに対して短い"));
});

// C1 は目の周囲の暗い帯状模様で定義されるので、明暗を禁じるとこの軸を記述できない。
// 対象を指すのは色相であって明暗ではない。
test("明暗を指す語は禁止語ではない", () => {
  assert.doesNotThrow(() => assertNameBlind("目の周囲に黒っぽい帯状の領域がある"));
  assert.doesNotThrow(() => assertNameBlind("白い光の反射点が見える"));
  assert.throws(() => assertNameBlind("青みがかった領域"), /禁止語/);
});

test("プロンプトに入る全ての記述に禁止語が含まれていない", () => {
  // 形状の記述に色や所持品の語が混ざると、プロンプト経由でリークする。
  // 検査対象は実際にモデルへ渡る文字列、すなわち軸ラベルと featurePhrase。
  // E1 もプロンプトには入る（リーク検査のため読むので）ため含める。
  for (const axis of AXES) {
    assert.doesNotThrow(() => assertNameBlind(axis.label), `${axis.id} のラベル`);
    for (const value of axis.values) {
      assert.doesNotThrow(
        () => assertNameBlind(featurePhrase(axis.id, value.id)),
        `${axis.id}.${value.id} の記述`,
      );
    }
  }
});
