/**
 * 記述段だけを走らせて、画像から何が読み取れたかを見る
 * （仕様 docs/problem-definition.md §7）。
 *
 *   npm run describe -- <画像>...
 *
 * ここは分類も確率も出さない。量子化段に渡す前のテキストを確かめるための口。
 */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ALL_AXIS_IDS, axisById } from "../src/axes.ts";
import { describeSubject } from "../src/stage1/describe.ts";
import type { Descriptions } from "../src/stage1/describe.ts";
import { createCachedBackend } from "../src/stage1/cache.ts";
import { createGeminiBackend } from "../src/stage1/gemini.ts";
import { MAX_SIDE, prepareAll, preparationLine } from "./prepare.ts";

const main = async (argv: readonly string[]): Promise<number> => {
  const outIndex = argv.indexOf("--out");
  const out = outIndex < 0 ? undefined : argv[outIndex + 1];
  // --out が無いと outIndex は -1 になる。素朴に i !== outIndex + 1 と書くと
  // 先頭の引数が常に落ちる。
  const files = argv.filter(
    (arg, i) => !arg.startsWith("--") && !(outIndex >= 0 && i === outIndex + 1),
  );
  if (files.length === 0) {
    console.error("使い方: node eval/describe.ts [--out <path>] <画像>...");
    return 1;
  }

  const backend = createCachedBackend(createGeminiBackend());
  const workDir = mkdtempSync(join(tmpdir(), "doraemon-describe-"));
  console.log(`=== 前処理（長辺 ${MAX_SIDE} px）===`);
  const prepared = prepareAll(files, workDir);
  for (const subject of prepared) console.log(`  ${preparationLine(subject)}`);
  console.log("");

  const results = await Promise.all(
    prepared.map(async ({ id, image }) => ({
      id,
      ...(await describeSubject(backend, image, { kind: "L1" })),
    })),
  );
  rmSync(workDir, { recursive: true, force: true });

  const record: Record<string, Descriptions> = {};
  for (const result of results) {
    record[result.id] = result.descriptions;
    console.log(`=== ${result.id} ===`);
    for (const axisId of ALL_AXIS_IDS) {
      const text = result.descriptions[axisId];
      const label = `${axisId} (${axisById(axisId).label})`;
      console.log(text === null || text === undefined ? `  ${label}: 観察できない` : `  ${label}`);
      if (text !== null && text !== undefined) console.log(`    ${text}`);
    }
    if (result.leaked.length > 0) {
      console.log(`  禁止語が混ざった部位: ${result.leaked.join(", ")}`);
    }
    console.log("");
  }

  if (out !== undefined) {
    writeFileSync(out, `${JSON.stringify(record, null, 2)}\n`, "utf8");
    console.log(`記述を書いた: ${out}`);
  }
  return 0;
};

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(`エラー: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
