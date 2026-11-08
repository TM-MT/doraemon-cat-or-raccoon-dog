import { test } from "node:test";
import assert from "node:assert/strict";

import { JUDGMENTAL_AXES, SPECIES } from "./axes.ts";
import {
  CLIP_MAX,
  CLIP_MIN,
  HAND_LIKELIHOODS,
  clip,
  likelihood,
  logLikelihoodRatio,
  normalizeTable,
  validateTable,
} from "./likelihood.ts";
import type { LikelihoodTable } from "./likelihood.ts";

test("人手の尤度表が判定対象の全ての (軸, 値) を覆う", () => {
  assert.doesNotThrow(() => validateTable(HAND_LIKELIHOODS));
});

test("人手の尤度表は判定除外軸 E1 を含まない", () => {
  assert.equal(HAND_LIKELIHOODS.entries["E1"], undefined);
});

test("人手の尤度表の値が全てクリップ範囲内にある", () => {
  // 範囲外の値があると clip が黙って握り潰し、表の数値と実際の計算が食い違う。
  for (const axis of JUDGMENTAL_AXES) {
    for (const value of axis.values) {
      for (const species of SPECIES) {
        const p = HAND_LIKELIHOODS.entries[axis.id]![value.id]![species];
        assert.ok(
          p >= CLIP_MIN && p <= CLIP_MAX,
          `${axis.id}.${value.id}.${species} = ${p} がクリップ範囲外`,
        );
      }
    }
  }
});

test("人手の尤度表は (軸, 種) ごとに確率分布として 1 に合計する", () => {
  for (const axis of JUDGMENTAL_AXES) {
    for (const species of SPECIES) {
      let total = 0;
      for (const value of axis.values) {
        total += HAND_LIKELIHOODS.entries[axis.id]![value.id]![species];
      }
      assert.ok(
        Math.abs(total - 1) < 1e-9,
        `${axis.id} / ${species} の合計が ${total} で 1 でない`,
      );
    }
  }
});

test("clip が範囲外を丸める", () => {
  assert.equal(clip(0.0), CLIP_MIN);
  assert.equal(clip(1.0), CLIP_MAX);
  assert.equal(clip(0.5), 0.5);
});

test("logLikelihoodRatio が手計算と一致する", () => {
  // A1.short: P(short|cat) = 0.15, P(short|tanuki) = 0.85
  assert.ok(
    Math.abs(logLikelihoodRatio(HAND_LIKELIHOODS, "A1", "short") - Math.log(0.15 / 0.85)) < 1e-12,
  );
  // C1.absent: P(absent|cat) = 0.90, P(absent|tanuki) = 0.10 → 猫寄りに強く効く
  assert.ok(
    Math.abs(logLikelihoodRatio(HAND_LIKELIHOODS, "C1", "absent") - Math.log(9)) < 1e-12,
  );
});

test("尤度比の符号が仕様の向きと一致する", () => {
  // 短い脚・ずんぐり・太く短い尾・突き出た吻・目の周りの帯・丸い瞳はたぬき寄り
  for (const [axisId, valueId] of [
    ["A1", "short"],
    ["A2", "stocky"],
    ["A3", "thick_short"],
    ["B1", "protruding"],
    ["C1", "present"],
    ["C2", "round"],
    ["D1", "faint"],
  ] as const) {
    assert.ok(
      logLikelihoodRatio(HAND_LIKELIHOODS, axisId, valueId) < 0,
      `${axisId}.${valueId} がたぬき寄りになっていない`,
    );
  }
});

test("likelihood は未知の軸・値で例外を投げる", () => {
  assert.throws(() => likelihood(HAND_LIKELIHOODS, "E1", "absent", "cat"));
  assert.throws(() => likelihood(HAND_LIKELIHOODS, "A1", "medium", "cat"));
});

test("validateTable が欠けた値を検出する", () => {
  const broken: LikelihoodTable = {
    provenance: "test",
    entries: { ...HAND_LIKELIHOODS.entries, A1: { long: { cat: 0.85, tanuki: 0.15 } } },
  };
  assert.throws(() => validateTable(broken), /A1\.short/);
});

test("validateTable が判定対象外の軸を検出する", () => {
  const broken: LikelihoodTable = {
    provenance: "test",
    entries: {
      ...HAND_LIKELIHOODS.entries,
      E1: { absent: { cat: 0.5, tanuki: 0.5 } },
    },
  };
  assert.throws(() => validateTable(broken), /判定対象外/);
});

test("normalizeTable は既に正規化済みの人手表を変えない", () => {
  const normalized = normalizeTable(HAND_LIKELIHOODS);
  for (const axis of JUDGMENTAL_AXES) {
    for (const value of axis.values) {
      for (const species of SPECIES) {
        const before = HAND_LIKELIHOODS.entries[axis.id]![value.id]![species];
        const after = normalized.entries[axis.id]![value.id]![species];
        assert.ok(Math.abs(before - after) < 1e-12, `${axis.id}.${value.id}.${species}`);
      }
    }
  }
});

test("normalizeTable が和 1 でない表を分布に直す", () => {
  // 2-B は値ごとに独立した Noul で尤度を出すため、和が 1 になる保証がない。
  const raw: LikelihoodTable = {
    provenance: "test",
    entries: { A1: { long: { cat: 0.8, tanuki: 0.3 }, short: { cat: 0.4, tanuki: 0.9 } } },
  };
  const n = normalizeTable(raw);
  assert.ok(Math.abs(n.entries["A1"]!["long"]!.cat - 0.8 / 1.2) < 1e-12);
  assert.ok(Math.abs(n.entries["A1"]!["short"]!.tanuki - 0.9 / 1.2) < 1e-12);
  for (const species of SPECIES) {
    const total = n.entries["A1"]!["long"]![species] + n.entries["A1"]!["short"]![species];
    assert.ok(Math.abs(total - 1) < 1e-12);
  }
});
