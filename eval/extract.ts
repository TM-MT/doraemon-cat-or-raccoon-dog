/**
 * 画像から読み取り結果を作る（仕様 docs/problem-definition.md §6, §7）。
 *
 *   npm run extract -- --layer real --label tanuki <画像>...
 *
 * 記述段（画像を見る）と量子化段（テキストだけを見る）を順に通す。
 * 出力した JSON は `npm run eval -- --readings <path>` に渡せる。
 * どちらの段も応答を控えるので、同じ画像で二度目を走らせても API を呼ばない。
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { AXES } from "../src/axes.ts";
import type { Species } from "../src/axes.ts";
import { infer } from "../src/infer.ts";
import { HAND_LIKELIHOODS } from "../src/likelihood.ts";
import { createCachedBackend } from "../src/stage1/cache.ts";
import { describeSubject } from "../src/stage1/describe.ts";
import type { Descriptions } from "../src/stage1/describe.ts";
import { toObservations } from "../src/stage1/extractor.ts";
import type { AxisReadings } from "../src/stage1/extractor.ts";
import { createGeminiBackend } from "../src/stage1/gemini.ts";
import { quantize } from "../src/stage1/quantize.ts";
import { createDefaultClient } from "../src/typesafe/client.ts";
import type { Layer } from "./metrics.ts";
import { MAX_SIDE, prepareAll, preparationLine } from "./prepare.ts";
import type { LabeledReading } from "./reestimate.ts";

interface Args {
  readonly layer: Layer;
  readonly label: Species;
  readonly out?: string;
  readonly files: readonly string[];
}

const parseArgs = (argv: readonly string[]): Args => {
  let layer: Layer | undefined;
  let label: Species | undefined;
  let out: string | undefined;
  const files: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    const next = (): string => {
      const value = argv[i + 1];
      if (value === undefined) throw new Error(`${arg} に値が無い`);
      i += 1;
      return value;
    };
    if (arg === "--layer") {
      const value = next();
      if (value !== "real" && value !== "deformed") throw new Error(`層が不正: ${value}`);
      layer = value;
    } else if (arg === "--label") {
      const value = next();
      if (value !== "cat" && value !== "tanuki") throw new Error(`ラベルが不正: ${value}`);
      label = value;
    } else if (arg === "--out") {
      out = next();
    } else if (arg.startsWith("--")) {
      throw new Error(`不明な引数: ${arg}`);
    } else {
      files.push(arg);
    }
  }

  if (layer === undefined || label === undefined || files.length === 0) {
    throw new Error("使い方: eval/extract.ts --layer real|deformed --label cat|tanuki <画像>...");
  }
  return { layer, label, ...(out === undefined ? {} : { out }), files };
};

/** 軸ごとの最有力の値と確率。読み取りが何を見たのかを一行で出すため。 */
const summarizeReadings = (readings: AxisReadings): string =>
  AXES.map((axis) => {
    const distribution = readings[axis.id];
    if (distribution === null || distribution === undefined) return `${axis.id}=--`;
    const top = Object.entries(distribution).toSorted(([, a], [, b]) => b - a)[0];
    if (top === undefined) return `${axis.id}=--`;
    return `${axis.id}=${top[0]} ${top[1].toFixed(2)}`;
  }).join("  ");

/** 禁止語を含む記述は量子化段に渡せないので、その部位を欠損にする（仕様 §6）。 */
const dropLeaked = (descriptions: Descriptions, leaked: readonly string[]): Descriptions =>
  Object.fromEntries(
    Object.entries(descriptions).map(([axisId, text]) => [
      axisId,
      leaked.includes(axisId) ? null : text,
    ]),
  );

const observedCount = (descriptions: Descriptions): number =>
  Object.values(descriptions).filter((text) => text !== null).length;

const main = async (argv: readonly string[]): Promise<number> => {
  const args = parseArgs(argv);
  const backend = createCachedBackend(createGeminiBackend());
  const client = createDefaultClient({ cache: true });

  const workDir = mkdtempSync(join(tmpdir(), "doraemon-eval-"));
  console.log(`=== 前処理（長辺 ${MAX_SIDE} px）===`);
  const prepared = prepareAll(args.files, workDir);
  for (const subject of prepared) console.log(`  ${preparationLine(subject)}`);
  console.log("");

  console.log(`=== 記述段（${backend.name}）===`);
  const described = await Promise.all(
    prepared.map(async ({ id, image }) => ({
      id,
      ...(await describeSubject(backend, image, { kind: "L1" })),
    })),
  );
  rmSync(workDir, { recursive: true, force: true });

  const usable = described.map(({ id, descriptions, leaked }) => {
    const kept = dropLeaked(descriptions, leaked);
    console.log(
      `  ${id}  観察できた部位 ${observedCount(kept)}/${AXES.length}` +
        (leaked.length > 0 ? `  禁止語で落とした部位: ${leaked.join(", ")}` : ""),
    );
    return { id, descriptions: kept };
  });
  console.log("");

  console.log("=== 量子化段（テキストのみ。画像は渡さない）===");
  const results: LabeledReading[] = await Promise.all(
    usable.map(async ({ id, descriptions }) => ({
      id,
      layer: args.layer,
      trueLabel: args.label,
      readings: await quantize(client, descriptions),
    })),
  );

  const posteriors = results.map((r) => infer(toObservations(r.readings), HAND_LIKELIHOODS).pCat);

  for (const [i, result] of results.entries()) {
    const pCat = posteriors[i]!;
    const predicted = pCat < 0.5 ? "tanuki" : "cat";
    console.log(result.id);
    console.log(
      `  P(cat) = ${pCat.toFixed(4)}  判定 ${predicted}  ` +
        `${predicted === args.label ? "正解" : "誤り"}`,
    );
    console.log(`  ${summarizeReadings(result.readings)}`);
  }

  const correct = posteriors.filter((p) => (p < 0.5 ? "tanuki" : "cat") === args.label).length;
  const outcome = args.label === "cat" ? 1 : 0;
  const brier = posteriors.reduce((s, p) => s + (p - outcome) ** 2, 0) / posteriors.length;
  console.log("");
  console.log(
    `${args.layer} 層 / ${args.label} ${posteriors.length} 点: ` +
      `正解 ${correct}  Brier ${brier.toFixed(4)}`,
  );

  if (args.out !== undefined) {
    writeFileSync(args.out, `${JSON.stringify(results, null, 2)}\n`, "utf8");
    console.log(`読み取り結果を書いた: ${args.out}`);
  }
  return 0;
};

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(`エラー: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
