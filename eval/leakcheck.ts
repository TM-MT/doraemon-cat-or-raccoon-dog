/**
 * リーク検査を走らせる（仕様 docs/problem-definition.md §6）。
 *
 *   npm run leakcheck -- --target ドラえもん <画像>...
 *
 * 1. 抽出条件 L0 / L1 / L2 で中間表現 z を取り、条件間の一致率を出す
 * 2. L1 と L2 の z を別のモデルに渡し、上位 5 候補に対象が入らないかを見る
 * 3. E1（耳）を足し戻した版と比べ、耳情報の寄与を測る
 *
 * 合格基準は「L1 および L2 の z（E1 なし版）で、逆当て上位 5 候補に
 * 対象キャラクターが入らないこと」。
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ALL_AXIS_IDS } from "../src/axes.ts";
import { createCachedBackend } from "../src/stage1/cache.ts";
import { describeSubject } from "../src/stage1/describe.ts";
import type { Descriptions } from "../src/stage1/describe.ts";
import type { AxisReadings } from "../src/stage1/extractor.ts";
import { createGeminiBackend } from "../src/stage1/gemini.ts";
import { quantize } from "../src/stage1/quantize.ts";
import { createCachedReverseGuess, createGeminiReverseGuess } from "../src/stage1/reverse-guess.ts";
import { createDefaultClient } from "../src/typesafe/client.ts";
import { TOP_K, compareConditions, judgmentalOnly, leakVerdict, withExcludedAxes } from "./leak.ts";
import type { LeakVerdict } from "./leak.ts";
import { imagesWithoutMask, prepareOptionsFor } from "./masks.ts";
import { MAX_SIDE, prepareAll, preparationLine } from "./prepare.ts";

const mean = (xs: readonly number[]): number => xs.reduce((s, x) => s + x, 0) / xs.length;

const CONDITIONS = ["L0", "L1", "L2"] as const;
type ConditionName = (typeof CONDITIONS)[number];

/** 禁止語を含む記述は量子化段に渡せない（仕様 §6）。 */
const dropLeaked = (descriptions: Descriptions, leaked: readonly string[]): Descriptions =>
  Object.fromEntries(
    Object.entries(descriptions).map(([axisId, text]) => [
      axisId,
      leaked.includes(axisId) ? null : text,
    ]),
  );

const verdictLine = (verdict: LeakVerdict): string =>
  verdict.passed
    ? `上位 ${TOP_K} に対象なし  合格`
    : `${verdict.rank} 位 確信度 ${(verdict.confidence ?? 0).toFixed(2)}  不合格`;

const topLine = (verdict: LeakVerdict): string =>
  verdict.top.map((c) => `${c.name} ${c.confidence.toFixed(2)}`).join(" / ");

const main = async (argv: readonly string[]): Promise<number> => {
  const targetIndex = argv.indexOf("--target");
  const target = targetIndex < 0 ? undefined : argv[targetIndex + 1];
  const files = argv.filter(
    (arg, i) => !arg.startsWith("--") && !(targetIndex >= 0 && i === targetIndex + 1),
  );
  if (target === undefined || files.length === 0) {
    throw new Error("使い方: eval/leakcheck.ts --target <名前> <画像>...");
  }

  const backend = createCachedBackend(createGeminiBackend());
  const guesser = createCachedReverseGuess(createGeminiReverseGuess());
  const client = createDefaultClient({ cache: true });

  // --- 抽出条件ごとに z を取る ---

  const byCondition = new Map<ConditionName, Map<string, AxisReadings>>();

  for (const name of CONDITIONS) {
    const workDir = mkdtempSync(join(tmpdir(), `doraemon-${name}-`));
    const prepared = prepareAll(files, workDir, (id) => prepareOptionsFor(name, id));

    if (name === "L2") {
      const missing = imagesWithoutMask(prepared.map((p) => p.id));
      if (missing.length > 0) {
        throw new Error(`L2 のマスクが未定義: ${missing.join(", ")}。eval/masks.ts に足す`);
      }
      console.log(`=== 前処理（長辺 ${MAX_SIDE} px。L2 はグレースケール化とマスクを含む）===`);
      for (const subject of prepared) console.log(`  ${preparationLine(subject)}`);
      console.log("");
    }

    console.log(`=== 記述段 ${name}（${backend.name}）===`);
    const condition =
      name === "L0"
        ? ({ kind: "L0", disclosedIdentity: target } as const)
        : ({ kind: name } as const);

    const described = await Promise.all(
      prepared.map(async ({ id, image }) => ({
        id,
        ...(await describeSubject(backend, image, condition)),
      })),
    );
    rmSync(workDir, { recursive: true, force: true });

    const readings = new Map<string, AxisReadings>();
    for (const { id, descriptions, leaked } of described) {
      const kept = dropLeaked(descriptions, leaked);
      const seen = Object.values(kept).filter((t) => t !== null).length;
      console.log(
        `  ${id}  観察できた部位 ${seen}/${ALL_AXIS_IDS.length}` +
          (leaked.length > 0 ? `  禁止語で落とした部位: ${leaked.join(", ")}` : ""),
      );
      readings.set(id, await quantize(client, kept));
    }
    byCondition.set(name, readings);
    console.log("");
  }

  // --- 条件間の一致率 ---

  console.log("=== 条件間の一致率（判定に使う軸のみ）===");
  for (const [left, right] of [
    ["L0", "L1"],
    ["L0", "L2"],
    ["L1", "L2"],
  ] as const) {
    const rates: number[] = [];
    const distances: number[] = [];
    const disagreeing = new Map<string, number>();
    for (const file of byCondition.get(left)!.keys()) {
      const comparison = compareConditions(
        { condition: left, readings: judgmentalOnly(byCondition.get(left)!.get(file)!) },
        { condition: right, readings: judgmentalOnly(byCondition.get(right)!.get(file)!) },
      );
      rates.push(comparison.agreementRate);
      distances.push(comparison.meanDistance);
      for (const axis of comparison.axes) {
        if (!axis.argmaxAgrees)
          disagreeing.set(axis.axisId, (disagreeing.get(axis.axisId) ?? 0) + 1);
      }
    }
    const worst = [...disagreeing.entries()].toSorted(([, a], [, b]) => b - a);
    console.log(
      `  ${left} vs ${right}  一致率 ${mean(rates).toFixed(3)}  平均全変動距離 ${mean(distances).toFixed(3)}` +
        (worst.length > 0 ? `  食い違う軸: ${worst.map(([a, n]) => `${a}×${n}`).join(" ")}` : ""),
    );
  }
  console.log("");

  // --- 逆当てテスト ---

  console.log(`=== 逆当てテスト（${guesser.name}。記述段とは別のモデル）===`);
  let allPassed = true;

  for (const name of ["L1", "L2"] as const) {
    for (const [id, readings] of byCondition.get(name)!) {
      const withoutEar = leakVerdict(await guesser.guess(judgmentalOnly(readings)), target);
      const withEar = leakVerdict(await guesser.guess(withExcludedAxes(readings, ["E1"])), target);
      if (!withoutEar.passed) allPassed = false;

      console.log(`${name}  ${id}`);
      console.log(`  E1 なし  ${verdictLine(withoutEar)}`);
      console.log(`    ${topLine(withoutEar)}`);
      console.log(`  E1 あり  ${verdictLine(withEar)}`);
      console.log(`    ${topLine(withEar)}`);
      console.log(
        `  耳情報による確信度の増分 ${((withEar.confidence ?? 0) - (withoutEar.confidence ?? 0)).toFixed(2)}`,
      );
    }
  }

  console.log("");
  console.log("=== 合格基準（§6）===");
  console.log(
    allPassed
      ? `L1 / L2 の z（E1 なし）で、逆当て上位 ${TOP_K} に対象が入らなかった。合格。`
      : `L1 / L2 の z（E1 なし）で、逆当て上位 ${TOP_K} に対象が入った。不合格。` +
          "記述段の語彙を制限するか、当該軸を判定から除外する。",
  );
  return allPassed ? 0 : 1;
};

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(`エラー: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
