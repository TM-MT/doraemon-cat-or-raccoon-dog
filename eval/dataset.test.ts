import { test } from "node:test";
import assert from "node:assert/strict";

import { DATASET, MIN_PER_LABEL, REQUIRED_HARD_NEGATIVES, validateDataset } from "./dataset.ts";
import type { DatasetEntry } from "./dataset.ts";

/** 問題定義 §5 の構成要件を満たす最小のデータセット。 */
const complete = (): DatasetEntry[] => {
  const entries: DatasetEntry[] = [];
  for (let i = 0; i < MIN_PER_LABEL; i += 1) {
    entries.push({ id: `rc${i}`, file: `real/cat${i}.jpg`, layer: "real", trueLabel: "cat" });
    entries.push({ id: `rt${i}`, file: `real/tanuki${i}.jpg`, layer: "real", trueLabel: "tanuki" });
    entries.push({
      id: `dc${i}`,
      file: `deformed/cat${i}.png`,
      layer: "deformed",
      trueLabel: "cat",
    });
    entries.push({
      id: `dt${i}`,
      file: `deformed/tanuki${i}.png`,
      layer: "deformed",
      trueLabel: "tanuki",
    });
  }
  // ハードネガティブは実写層の猫に付ける。問題定義 §5 が実写層に要求しているもの。
  const realCats = entries.filter((e) => e.layer === "real" && e.trueLabel === "cat");
  return entries.map((e) => {
    if (e.id === realCats[0]!.id) return { ...e, hardNegative: "short-legged-cat" as const };
    if (e.id === realCats[1]!.id) return { ...e, hardNegative: "folded-ear-cat" as const };
    return e;
  });
};

test("要件を満たすデータセットは不足なし", () => {
  assert.deepEqual(validateDataset(complete()), []);
});

test("現在のデータセットは未整備であることを検出する", () => {
  // 画像を集めるまでは不足が出る。空のまま合格扱いにならないことを固定する。
  assert.ok(validateDataset(DATASET).length > 0);
});

test("点数の不足を層とラベルごとに検出する", () => {
  const entries = complete().filter((e) => !(e.layer === "deformed" && e.trueLabel === "tanuki"));
  const problems = validateDataset(entries);
  assert.equal(problems.length, 1);
  assert.match(problems[0]!, /deformed 層の tanuki が 0 点/);
});

test("ハードネガティブの欠落を検出する", () => {
  // exactOptionalPropertyTypes のため undefined を代入せず、項目を落とした形を作る
  const entries = complete().map((e) =>
    e.hardNegative === "folded-ear-cat"
      ? { id: e.id, file: e.file, layer: e.layer, trueLabel: e.trueLabel }
      : e,
  );
  assert.ok(validateDataset(entries).some((m) => m.includes("folded-ear-cat")));
  assert.equal(REQUIRED_HARD_NEGATIVES.length, 2);
});

test("id の重複を検出する", () => {
  const entries = complete();
  const problems = validateDataset([...entries, { ...entries[0]!, file: "other.jpg" }]);
  assert.ok(problems.some((m) => m.includes("id が重複")));
});
