/**
 * 判定対象にかける（仕様 docs/problem-definition.md §5 の選択手続きの後）。
 *
 *   npm run judge -- <画像>...
 *
 * `eval/extract.ts` と同じ経路を通るが、正解ラベルを取らない。
 * 対象には正解が無いので、正解数も Brier も出さない。出るのは P(cat) だけ。
 *
 * 尤度表は §5 の手続きが選んだものを使う。表の選択は一度だけ行い、
 * ここでの結果を見てから選び直してはならない。
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { AXES } from "../src/axes.ts";
import { infer } from "../src/infer.ts";
import { HAND_LIKELIHOODS } from "../src/likelihood.ts";
import { createCachedBackend } from "../src/stage1/cache.ts";
import { describeSubject } from "../src/stage1/describe.ts";
import type { Descriptions } from "../src/stage1/describe.ts";
import { toObservations } from "../src/stage1/extractor.ts";
import { createGeminiBackend } from "../src/stage1/gemini.ts";
import { quantize } from "../src/stage1/quantize.ts";
import { createDefaultClient } from "../src/typesafe/client.ts";
import { MAX_SIDE, prepareAll, preparationLine } from "./prepare.ts";

/** §5 が選んだ尤度表。 */
const SELECTED = HAND_LIKELIHOODS;

/** 禁止語を含む記述は量子化段に渡せないので、その部位を欠損にする（仕様 §6）。 */
const dropLeaked = (descriptions: Descriptions, leaked: readonly string[]): Descriptions =>
  Object.fromEntries(
    Object.entries(descriptions).map(([axisId, text]) => [
      axisId,
      leaked.includes(axisId) ? null : text,
    ]),
  );

const main = async (argv: readonly string[]): Promise<number> => {
  const files = argv.filter((a) => !a.startsWith("--"));
  if (files.length === 0) throw new Error("使い方: eval/judge.ts <画像>...");

  const backend = createCachedBackend(createGeminiBackend());
  const client = createDefaultClient({ cache: true });

  const workDir = mkdtempSync(join(tmpdir(), "doraemon-judge-"));
  console.log(`=== 前処理（長辺 ${MAX_SIDE} px）===`);
  const prepared = prepareAll(files, workDir);
  for (const subject of prepared) console.log(`  ${preparationLine(subject)}`);
  console.log("");

  console.log(`=== 記述段（${backend.name}。条件 L1: 名前を渡さない）===`);
  const described = await Promise.all(
    prepared.map(async ({ id, image }) => ({
      id,
      ...(await describeSubject(backend, image, { kind: "L1" })),
    })),
  );
  rmSync(workDir, { recursive: true, force: true });

  const usable = described.map(({ id, descriptions, leaked }) => {
    const kept = dropLeaked(descriptions, leaked);
    const seen = Object.values(kept).filter((t) => t !== null).length;
    console.log(
      `  ${id}  観察できた部位 ${seen}/${AXES.length}` +
        (leaked.length > 0 ? `  禁止語で落とした部位: ${leaked.join(", ")}` : ""),
    );
    return { id, descriptions: kept };
  });
  console.log("");

  console.log("=== 量子化段（テキストのみ。画像は渡さない）===");
  const judged = await Promise.all(
    usable.map(async ({ id, descriptions }) => {
      const readings = await quantize(client, descriptions);
      return { id, result: infer(toObservations(readings), SELECTED) };
    }),
  );

  console.log(`尤度表: ${SELECTED.provenance}`);
  console.log("");
  for (const { id, result } of judged) {
    console.log(id);
    console.log(`  P(cat) = ${result.pCat.toFixed(4)}   log オッズ ${result.logOdds.toFixed(3)}`);
    for (const group of result.groups) {
      if (group.axes.length === 0) continue;
      const axes = group.axes
        .map((a) => `${a.axisId} ${a.expectedLogLR >= 0 ? "+" : ""}${a.expectedLogLR.toFixed(2)}`)
        .join("  ");
      console.log(
        `    群 ${group.groupId}  寄与 ${group.weightedLogLR >= 0 ? "+" : ""}` +
          `${group.weightedLogLR.toFixed(3)}  ( ${axes} )`,
      );
    }
  }

  // 同一対象の複数画像をどう束ねるかは仕様が定めていないので、束ねない。
  console.log("");
  console.log(
    `${judged.length} 枚の P(cat): ${judged.map((j) => j.result.pCat.toFixed(3)).join("  ")}`,
  );
  console.log("複数画像の合成規則は仕様に無い。枚数で割った代表値は出さない。");
  return 0;
};

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(`エラー: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
