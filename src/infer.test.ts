import { test } from "node:test";
import assert from "node:assert/strict";

import { JUDGMENTAL_AXES, SPECIES } from "./axes.ts";
import { HAND_LIKELIHOODS, logLikelihoodRatio } from "./likelihood.ts";
import type { LikelihoodTable } from "./likelihood.ts";
import { certain, infer, missing, observed, sigmoid } from "./infer.ts";
import type { Species } from "./axes.ts";

const T = HAND_LIKELIHOODS;
const near = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;

/** 猫とたぬきの尤度を入れ替えた表。対称性の確認に使う。 */
const swapSpecies = (table: LikelihoodTable): LikelihoodTable => {
  const entries: Record<string, Record<string, Record<Species, number>>> = {};
  for (const [axisId, axisEntry] of Object.entries(table.entries)) {
    const swapped: Record<string, Record<Species, number>> = {};
    for (const [valueId, l] of Object.entries(axisEntry)) {
      swapped[valueId] = { cat: l.tanuki, tanuki: l.cat };
    }
    entries[axisId] = swapped;
  }
  return { provenance: `${table.provenance} [swapped]`, entries };
};

// --- 性質 1: 事前が漏れていないこと ---

test("証拠が無ければ事後確率は事前のまま 0.5", () => {
  assert.ok(near(infer([], T).pCat, 0.5));
});

test("全ての軸が欠損でも 0.5 のまま", () => {
  const all = JUDGMENTAL_AXES.map((a) => missing(a.id));
  assert.ok(near(infer(all, T).pCat, 0.5));
});

// --- 性質 2: 単一軸の one-hot が手計算と一致すること ---

test("C1.absent 単独で pCat = 0.9（手計算値）", () => {
  // P(absent|cat)=0.90, P(absent|tanuki)=0.10 → LR=9 → 事後オッズ 9 → 0.9
  const result = infer([certain("C1", "absent")], T);
  assert.ok(near(result.pCat, 0.9), `pCat = ${result.pCat}`);
  assert.ok(near(result.logOdds, Math.log(9)));
});

test("A1.short 単独で手計算値と一致", () => {
  const result = infer([certain("A1", "short")], T);
  assert.ok(near(result.pCat, sigmoid(Math.log(0.15 / 0.85))));
  assert.ok(near(result.pCat, 0.15), `pCat = ${result.pCat}`);
});

// --- 性質 3: 三重計上していないこと（§4 の核心。最重要テスト） ---

test("グループ A の3軸を全てたぬき側にしても、独立に積を取るより 0.5 に近い", () => {
  const result = infer(
    [certain("A1", "short"), certain("A2", "stocky"), certain("A3", "thick_short")],
    T,
  );

  const independentLogOdds =
    logLikelihoodRatio(T, "A1", "short") +
    logLikelihoodRatio(T, "A2", "stocky") +
    logLikelihoodRatio(T, "A3", "thick_short");
  const independentPCat = sigmoid(independentLogOdds);

  assert.ok(
    Math.abs(result.pCat - 0.5) < Math.abs(independentPCat - 0.5),
    `grouped=${result.pCat} independent=${independentPCat}`,
  );
  // 平均を取っているので、log オッズはちょうど 3 分の 1 になる
  assert.ok(near(result.logOdds, independentLogOdds / 3));
  assert.ok(near(result.pCat, 0.1409009, 1e-6), `pCat = ${result.pCat}`);
});

test("グループ A は何軸観測しても 1 票分の重みしか持たない", () => {
  // 同じ向きの証拠を 1 軸だけ見た場合と 3 軸見た場合で、log オッズの桁が変わらない。
  const one = infer([certain("A2", "stocky")], T);
  const three = infer(
    [certain("A1", "short"), certain("A2", "stocky"), certain("A3", "thick_short")],
    T,
  );
  assert.ok(Math.abs(three.logOdds) < 1.5 * Math.abs(one.logOdds));
});

// --- 性質 4: 対称性 ---

test("猫とたぬきを入れ替えると確率が入れ替わる", () => {
  const observations = [
    certain("A1", "short"),
    certain("B1", "flat"),
    observed("D1", { prominent: 0.3, faint: 0.7 }),
  ];
  const original = infer(observations, T);
  const swapped = infer(observations, swapSpecies(T));
  assert.ok(near(swapped.pCat, original.pTanuki), `${swapped.pCat} vs ${original.pTanuki}`);
});

// --- 性質 5: 欠損が結果を動かさないこと ---

test("欠損軸を加えても結果が変わらない", () => {
  const base = infer([certain("C1", "absent")], T);
  const withMissing = infer(
    [certain("C1", "absent"), missing("A1"), missing("A2"), missing("D1")],
    T,
  );
  assert.ok(near(base.pCat, withMissing.pCat));
});

test("グループ内の一部が欠損しても、残りの軸だけで平均される", () => {
  const onlyA2 = infer([certain("A2", "stocky")], T);
  const withMissingSiblings = infer([certain("A2", "stocky"), missing("A1"), missing("A3")], T);
  assert.ok(near(onlyA2.pCat, withMissingSiblings.pCat));
});

// --- 性質 6: 一様分布は欠損と等価でないこと（soft z 固有の罠） ---

test("一様分布の軸は欠損と同じ結果にならない", () => {
  const uniform = infer([observed("A3", { thin_long: 0.5, thick_short: 0.5 })], T);
  const absent = infer([missing("A3")], T);

  assert.ok(near(absent.pCat, 0.5));
  assert.ok(!near(uniform.pCat, 0.5, 1e-3), `一様で ${uniform.pCat} になるべきでない`);
  // A3 は値によって尤度比が非対称（cat 0.90/0.10 に対し tanuki 0.25/0.75）なので、
  // 一様分布でも期待 log 尤度比は 0 にならずたぬき側へ寄る。
  assert.ok(near(uniform.pCat, 0.4092703, 1e-6), `pCat = ${uniform.pCat}`);
});

// --- 性質 7: one-hot と硬いカテゴリの一致 ---

test("certain と明示的な one-hot 分布の結果が一致する", () => {
  const a = infer([certain("A1", "short")], T);
  const b = infer([observed("A1", { long: 0, short: 1 })], T);
  assert.ok(near(a.pCat, b.pCat));
});

// --- 入力の検証 ---

test("判定除外軸を渡すと例外になる", () => {
  // 黙って無視すると、除外されていることに気付けないまま結果が出てしまう。
  assert.throws(() => infer([certain("E1", "absent")], T), /判定除外軸/);
  assert.throws(() => infer([certain("C2", "round")], T), /判定除外軸/);
});

test("軸の重複を検出する", () => {
  assert.throws(() => infer([certain("A1", "short"), certain("A1", "long")], T), /重複/);
});

test("合計が 1 でない分布を拒否する", () => {
  assert.throws(() => infer([observed("A1", { long: 0.3, short: 0.3 })], T), /合計/);
});

test("軸に存在しない値を拒否する", () => {
  assert.throws(() => infer([observed("A1", { medium: 1 })], T), /値 medium はない/);
});

test("範囲外の事前確率を拒否する", () => {
  assert.throws(() => infer([], T, { prior: 0 }), /事前確率/);
  assert.throws(() => infer([], T, { prior: 1 }), /事前確率/);
});

// --- 寄与内訳 ---

test("寄与内訳が全ての合成グループを含み、重み付き和が log オッズに一致する", () => {
  const result = infer(
    [certain("A1", "short"), certain("C1", "absent"), certain("D1", "prominent")],
    T,
  );
  assert.deepEqual(
    result.groups.map((g) => g.groupId),
    ["A", "B", "C", "D"],
  );
  const total = result.groups.reduce((s, g) => s + g.weightedLogLR, 0);
  assert.ok(near(result.logOdds, Math.log(result.prior / (1 - result.prior)) + total));

  // 観測の無いグループ B は寄与ゼロ
  const b = result.groups.find((g) => g.groupId === "B")!;
  assert.equal(b.axes.length, 0);
  assert.equal(b.weightedLogLR, 0);
});

test("グループ重みを下げると証拠の効きが弱まる", () => {
  const full = infer([certain("C1", "absent")], T);
  const damped = infer([certain("C1", "absent")], T, { weights: { C: 0.5 } });
  assert.ok(near(damped.logOdds, full.logOdds * 0.5));
  assert.ok(damped.pCat < full.pCat);
  assert.ok(damped.pCat > 0.5);
});

test("pCat と pTanuki が合計 1 になる", () => {
  const result = infer([certain("A2", "stocky"), certain("C1", "present")], T);
  assert.ok(near(result.pCat + result.pTanuki, 1));
  assert.ok(SPECIES.length === 2);
});
