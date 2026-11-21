/**
 * 検証を実行し、合格判定と尤度表の選択結果を表示する
 * （仕様 docs/problem-definition.md §5, docs/method.md §4）。
 *
 *   node eval/run.ts --readings <path>   抽出済みの読み取り結果を評価する
 *   node eval/run.ts --demo              合成データで経路を確認する（API 不要）
 *
 * 合格基準を満たさない場合は非ゼロで終了する。
 */

import { readFileSync } from "node:fs";

import { JUDGMENTAL_AXES } from "../src/axes.ts";
import { HAND_LIKELIHOODS } from "../src/likelihood.ts";
import type { LikelihoodTable } from "../src/likelihood.ts";
import { elicitLikelihoods } from "../src/stage2/elicit.ts";
import { createDefaultClient } from "../src/typesafe/client.ts";
import { DATASET, validateDataset } from "./dataset.ts";
import { KAPPA_SENSITIVITY, logMeanTable } from "./reestimate.ts";
import type { LabeledReading } from "./reestimate.ts";
import { buildCandidates, selectCandidates } from "./select.ts";
import type { BaseTable, CandidateResult } from "./select.ts";
import { ECE_BINS } from "./metrics.ts";

const num = (x: number): string => x.toFixed(4).padStart(7);
const mark = (ok: boolean): string => (ok ? "合格" : "不合格");

/**
 * 合成データ。偶数番目を一方の値に寄せ、1 点だけ逆向きに振って誤りを作る。
 * 経路が通ることの確認用で、性能の評価には使わない。
 */
const demoSample = (
  id: string,
  layer: "real" | "deformed",
  trueLabel: "cat" | "tanuki",
  catLike: boolean,
): LabeledReading => ({
  id,
  layer,
  trueLabel,
  readings: Object.fromEntries(
    JUDGMENTAL_AXES.map((axis) => {
      // C1 だけ 1 番目の値（模様あり）がたぬき寄りなので向きが逆になる
      const [first, second] = axis.values;
      const catValue = axis.id === "C1" ? second!.id : first!.id;
      const tanukiValue = axis.id === "C1" ? first!.id : second!.id;
      return [axis.id, { [catLike ? catValue : tanukiValue]: 1 }];
    }),
  ),
});

const demoSamples = (): LabeledReading[] => {
  const make = demoSample;
  const samples: LabeledReading[] = [];
  for (let i = 0; i < 5; i += 1) {
    samples.push(make(`real-cat-${i}`, "real", "cat", true));
    samples.push(make(`real-tanuki-${i}`, "real", "tanuki", false));
    // デフォルメ層のアニメ猫 3 点をたぬき寄りに振り、発動条件を満たす形にする
    samples.push(make(`deformed-cat-${i}`, "deformed", "cat", i >= 3));
    samples.push(make(`deformed-tanuki-${i}`, "deformed", "tanuki", false));
  }
  return samples;
};

const loadReadings = (path: string): LabeledReading[] => {
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!Array.isArray(parsed)) throw new Error(`${path} は配列ではない`);
  return parsed as LabeledReading[];
};

const baseTables = async (): Promise<BaseTable[]> => {
  const bases: BaseTable[] = [{ name: "2-A hand", table: HAND_LIKELIHOODS }];

  let elicited: LikelihoodTable | undefined;
  try {
    elicited = await elicitLikelihoods(createDefaultClient({ cache: true }));
  } catch (error) {
    console.log(
      `2-B は使えない（${error instanceof Error ? error.message.split("\n")[0] : error}）`,
    );
    console.log("2-A のみで評価する。npm run record で記録すれば 2-B も候補に入る。");
    console.log("");
  }

  if (elicited !== undefined) {
    bases.push({ name: "2-B elicited", table: elicited });
    bases.push({ name: "log-mean", table: logMeanTable(HAND_LIKELIHOODS, elicited) });
  }
  return bases;
};

const printResult = (r: CandidateResult): void => {
  const { real, deformed } = r.evaluation;
  console.log(`  ${r.name}`);
  console.log(
    `    実写層      acc ${num(real.metrics.accuracy)}  Brier ${num(real.metrics.brierScore)}  ` +
      `ECE ${num(real.metrics.expectedCalibrationError)}  ${mark(real.passed)}`,
  );
  console.log(
    `    デフォルメ層 acc ${num(deformed.metrics.accuracy)}  Brier ${num(deformed.metrics.brierScore)}  ` +
      `ECE ${num(deformed.metrics.expectedCalibrationError)}  ${mark(deformed.passed)}`,
  );
  console.log(`    選択指標（デフォルメ層 Brier） ${num(r.score)}`);
};

const main = async (argv: readonly string[]): Promise<number> => {
  const demo = argv.includes("--demo");
  const readingsIndex = argv.indexOf("--readings");

  if (!demo && readingsIndex < 0) {
    console.error("使い方: node eval/run.ts --readings <path> | --demo");
    return 1;
  }

  const problems = validateDataset(DATASET);
  console.log(`=== 検証セット（${DATASET.length} 点）===`);
  if (problems.length === 0) {
    console.log("  問題定義 §5 の構成要件を満たす");
  } else {
    for (const p of problems) console.log(`  不足: ${p}`);
  }
  console.log("");

  const samples = demo ? demoSamples() : loadReadings(argv[readingsIndex + 1] ?? "");
  if (demo) console.log("合成データで経路を確認している。性能の評価ではない。\n");

  const bases = await baseTables();
  const { candidates, triggers } = buildCandidates(bases, samples);

  console.log("=== 再推定の発動判定 ===");
  for (const [name, d] of triggers) {
    console.log(
      `  ${name}: ${d.fired ? "発動" : "発動しない"}` +
        `（デフォルメ層不合格 ${d.deformedFailed} / アニメ猫の誤り ${d.misclassifiedAnimeCats}/${d.animeCats}` +
        ` / 実写層合格 ${d.realPassed}）`,
    );
  }
  console.log("");

  const selection = selectCandidates(candidates, samples);
  console.log(`=== 候補の評価（${selection.results.length} 個）===`);
  for (const r of selection.results) printResult(r);
  console.log("");

  console.log("=== 選択 ===");
  if (selection.winners.length === 0) {
    console.log("  実写層の合格基準を満たす候補が無い。尤度表か特徴抽出に問題がある。");
    return 1;
  }
  if (selection.winners.length === 1) {
    console.log(`  ${selection.winners[0]!.name}`);
  } else {
    console.log("  差が許容範囲内のため勝者を決めず全て併記する:");
    for (const w of selection.winners) console.log(`    ${w.name}  Brier ${num(w.score)}`);
  }
  console.log("");

  console.log("=== 擬似観測数の感度（デフォルメ層 Brier）===");
  for (const kappa of KAPPA_SENSITIVITY) {
    const set = buildCandidates(bases, samples, kappa);
    const result = selectCandidates(set.candidates, samples);
    const scores = result.results
      .filter((r) => r.name.includes("reestimated"))
      .map((r) => `${r.name} ${num(r.score)}`);
    console.log(`  kappa=${kappa}: ${scores.length > 0 ? scores.join(", ") : "再推定版なし"}`);
  }
  console.log("");

  const winners = selection.winners;
  const allPassed = winners.every((w) => w.evaluation.passed);
  console.log(`較正（ECE）は併記のみで合格基準には使わない（ビン数 ${ECE_BINS}）。`);
  console.log(allPassed ? "合格基準を満たした。" : "合格基準を満たしていない候補がある。");
  return allPassed ? 0 : 1;
};

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(`エラー: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
