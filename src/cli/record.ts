/**
 * Jev に尤度を推定させ（2-B）、応答をフィクスチャに記録する。
 *
 *   TYPESAFE_API_KEY=... npm run record
 *
 * 一度記録すれば、以後はキー無しで決定的に再生される。
 * 記録した尤度表を人手の表（2-A）と並べて表示するので、手法 §4 の選択手続きに
 * かける前にどれだけ食い違っているかが見える。
 */

import { JUDGMENTAL_AXES } from "../axes.ts";
import { HAND_LIKELIHOODS, clip, logLikelihoodRatio } from "../likelihood.ts";
import type { LikelihoodTable } from "../likelihood.ts";
import { elicitLikelihoods } from "../stage2/elicit.ts";
import { createDefaultClient } from "../typesafe/client.ts";

const pad = (s: string, n: number): string => s.padEnd(n);
const num = (x: number): string => x.toFixed(3).padStart(6);

const compare = (hand: LikelihoodTable, jev: LikelihoodTable): void => {
  console.log("");
  console.log(
    `${pad("軸.値", 20)} ${pad("人手 cat/tanuki", 16)} ${pad("Jev cat/tanuki", 16)} ` +
      `${pad("logLR 人手", 11)} ${pad("logLR Jev", 11)} 差`,
  );
  console.log("-".repeat(96));

  let maxGap = 0;
  let maxGapAt = "";

  for (const axis of JUDGMENTAL_AXES) {
    for (const value of axis.values) {
      // クリップ後の値を表示する。log 尤度比はクリップ後から計算されるので、
      // 生の値を並べると表と logLR が食い違って見える。
      const h = hand.entries[axis.id]![value.id]!;
      const j = jev.entries[axis.id]![value.id]!;
      const hlr = logLikelihoodRatio(hand, axis.id, value.id);
      const jlr = logLikelihoodRatio(jev, axis.id, value.id);
      const gap = Math.abs(hlr - jlr);
      if (gap > maxGap) {
        maxGap = gap;
        maxGapAt = `${axis.id}.${value.id}`;
      }
      console.log(
        `${pad(`${axis.id}.${value.id}`, 20)} ${pad(`${num(clip(h.cat))} /${num(clip(h.tanuki))}`, 16)} ` +
          `${pad(`${num(clip(j.cat))} /${num(clip(j.tanuki))}`, 16)} ${pad(num(hlr), 11)} ` +
          `${pad(num(jlr), 11)} ${num(gap)}`,
      );
    }
  }

  console.log("");
  console.log(`log 尤度比の最大乖離: ${maxGapAt} で ${maxGap.toFixed(3)}`);
  console.log("");
  console.log("どちらの表を採るかは検証セットの成績で決める（手法 §4）。");
  console.log("対象の判定を見てから選ぶと恣意的になるため、ここでは選択しない。");
};

const main = async (): Promise<number> => {
  // createDefaultClient はキーが無いとフィクスチャ再生に落ちるので、
  // ここで明示的に弾く。落ちた先では「フィクスチャが無い」という
  // 分かりにくい失敗になってしまう。
  const apiKey = process.env["TYPESAFE_API_KEY"];
  if (apiKey === undefined || apiKey === "") {
    console.error("TYPESAFE_API_KEY が設定されていない。");
    console.error("記録には実際の API 呼び出しが必要。");
    return 1;
  }

  console.log("Jev に尤度を推定させている（1 リクエストに全問）...");
  const elicited = await elicitLikelihoods(createDefaultClient({ record: true }));

  console.log(`記録完了: ${elicited.provenance}`);
  compare(HAND_LIKELIHOODS, elicited);
  return 0;
};

try {
  process.exitCode = await main();
} catch (error) {
  console.error(`エラー: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
