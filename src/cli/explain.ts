/**
 * 手打ちの特徴ベクトルから事後確率と軸別の寄与を表示する。
 *
 *   node src/cli/explain.ts A1=short A2=stocky C1=absent
 *   node src/cli/explain.ts A1=short:0.7,long:0.3 C1=absent
 *
 * API キーは不要。尤度表と合成規則だけで完結する。
 */

import { AXES, JUDGMENTAL_AXES, axisById } from "../axes.ts";
import { HAND_LIKELIHOODS } from "../likelihood.ts";
import { certain, infer, observed } from "../infer.ts";
import type { Observation, ValueDistribution } from "../infer.ts";

const usage = (): string => {
  const lines = ["使い方: node src/cli/explain.ts <軸>=<値>[ <軸>=<値> ...]", "", "軸と値:"];
  for (const axis of AXES) {
    const mark = axis.judgmental ? "  " : "* ";
    const values = axis.values.map((v) => `${v.id} (${v.label})`).join(" | ");
    lines.push(`${mark}${axis.id}  ${axis.label}`);
    lines.push(`      ${values}`);
  }
  lines.push("");
  lines.push("* は判定に使わない軸（問題定義 §4）。渡すと例外になる。");
  lines.push("分布で渡す場合: A1=short:0.7,long:0.3");
  return lines.join("\n");
};

const parseObservation = (token: string): Observation => {
  const eq = token.indexOf("=");
  if (eq < 0) throw new Error(`'軸=値' の形式ではない: ${token}`);
  const axisId = token.slice(0, eq);
  const spec = token.slice(eq + 1);
  axisById(axisId); // 未知の軸ならここで例外

  if (!spec.includes(":")) return certain(axisId, spec);

  const distribution: Record<string, number> = {};
  for (const part of spec.split(",")) {
    const [valueId, raw] = part.split(":");
    if (valueId === undefined || raw === undefined) {
      throw new Error(`'値:確率' の形式ではない: ${part}`);
    }
    const p = Number(raw);
    if (!Number.isFinite(p)) throw new Error(`確率が数値でない: ${part}`);
    distribution[valueId] = p;
  }
  return observed(axisId, distribution as ValueDistribution);
};

const formatDistribution = (distribution: ValueDistribution): string => {
  return Object.entries(distribution)
    .filter(([, p]) => p > 0)
    .map(([v, p]) => (p === 1 ? v : `${v}:${p.toFixed(2)}`))
    .join(", ");
};

const main = (argv: readonly string[]): number => {
  if (argv.length === 0 || argv.includes("-h") || argv.includes("--help")) {
    console.log(usage());
    return argv.length === 0 ? 1 : 0;
  }

  const observations = argv.map(parseObservation);
  const result = infer(observations, HAND_LIKELIHOODS);

  console.log(`尤度表: ${result.tableProvenance}`);
  console.log(`事前  : P(cat) = ${result.prior.toFixed(3)}`);
  console.log("");
  console.log("寄与内訳 (正 = 猫寄り, 負 = たぬき寄り):");

  for (const group of result.groups) {
    if (group.axes.length === 0) {
      console.log(`  [${group.groupId}] 観測なし → 寄与 0`);
      continue;
    }
    console.log(`  [${group.groupId}] 重み ${group.weight} 相関 ${group.correlation}`);
    for (const axis of group.axes) {
      const sign = axis.expectedLogLR >= 0 ? "+" : "";
      console.log(
        `      ${axis.axisId.padEnd(3)} ${formatDistribution(axis.distribution).padEnd(28)} ` +
          `logLR = ${sign}${axis.expectedLogLR.toFixed(4)}`,
      );
    }
    const sign = group.weightedLogLR >= 0 ? "+" : "";
    console.log(
      `      → グループ平均 ${group.meanLogLR.toFixed(4)} ` +
        `× 実効標本数 ${group.effectiveSampleSize.toFixed(4)} ` +
        `→ 寄与 ${sign}${group.weightedLogLR.toFixed(4)}`,
    );
  }

  const observedCount = result.groups.reduce((s, g) => s + g.axes.length, 0);
  console.log("");
  console.log(`観測軸数: ${observedCount} / ${JUDGMENTAL_AXES.length}`);
  console.log(`log オッズ: ${result.logOdds.toFixed(4)}`);
  console.log("");
  console.log(`  P(cat)    = ${result.pCat.toFixed(4)}`);
  console.log(`  P(tanuki) = ${result.pTanuki.toFixed(4)}`);
  return 0;
};

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(`エラー: ${error instanceof Error ? error.message : String(error)}`);
  console.error("");
  console.error(usage());
  process.exitCode = 1;
}
