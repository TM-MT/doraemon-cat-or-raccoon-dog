import { test } from "node:test";
import assert from "node:assert/strict";

import { AXES, COMPOSITION_GROUPS, JUDGMENTAL_AXES, axisById, hasValue } from "./axes.ts";
import type { JudgmentalAxisId } from "./axes.ts";

const inCompositionGroups = (id: string): boolean =>
  COMPOSITION_GROUPS.some((group) => group.id === id);

test("軸 id が一意である", () => {
  const ids = AXES.map((a) => a.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("各軸の値 id が軸内で一意で、2 個以上ある", () => {
  for (const axis of AXES) {
    const ids = axis.values.map((v) => v.id);
    assert.ok(ids.length >= 2, `${axis.id} の値が足りない`);
    assert.equal(new Set(ids).size, ids.length, `${axis.id} の値 id が重複`);
  }
});

test("合成グループ id が一意である", () => {
  const ids = COMPOSITION_GROUPS.map((g) => g.id);
  assert.equal(new Set(ids).size, ids.length);
});

// 問題定義 §4: 耳は判定に使わない。合成に混入すると、
// 欠損を証拠として数えてしまううえ、最大のリーク源をそのまま取り込むことになる。
//
// この不変条件は型レベルでも成立している。JudgmentalAxisId に "E1" が含まれていたら
// 次の宣言が型エラーになり、npm run typecheck が落ちる。
const e1IsExcludedStatically: "E1" extends JudgmentalAxisId ? never : true = true;

test("E1（耳）は判定に使われない", () => {
  assert.equal(axisById("E1").judgmental, false);
  assert.ok(e1IsExcludedStatically);

  // 実行時にも確認する。型を広げているのは、E1 が除外済みであることを
  // コンパイラが知っているため比較自体が型エラーになるから。
  const judgmentalIds: readonly string[] = JUDGMENTAL_AXES.map((a) => a.id);
  assert.ok(!judgmentalIds.includes("E1"));
});

test("判定に使わない軸は C2 と E1 である", () => {
  const nonJudgmental = AXES.filter((a) => !a.judgmental).map((a) => a.id);
  assert.deepEqual(nonJudgmental, ["C2", "E1"]);
});

test("判定に使う全ての軸が合成グループに属する", () => {
  for (const axis of JUDGMENTAL_AXES) {
    assert.ok(inCompositionGroups(axis.group), `${axis.id} のグループが未定義`);
  }
});

// 判定除外軸のグループ E は合成グループの一覧に存在しない。
// 仮に誤って JUDGMENTAL_AXES を介さず全軸を合成へ流しても、ここで例外になって気付ける。
test("判定除外軸のグループは合成グループに存在しない", () => {
  for (const axis of AXES.filter((a) => !a.judgmental)) {
    assert.ok(!inCompositionGroups(axis.group), `${axis.id}`);
  }
});

test("グループ重みの初期値は全て 1.0", () => {
  for (const group of COMPOSITION_GROUPS) {
    assert.equal(group.weight, 1.0, `${group.id} の重みが 1.0 でない`);
  }
});

test("axisById は未知の軸で例外を投げる", () => {
  assert.throws(() => axisById("Z9"));
});

test("hasValue が軸の値を判定する", () => {
  assert.ok(hasValue(axisById("A1"), "short"));
  assert.ok(!hasValue(axisById("A1"), "stocky"));
});
