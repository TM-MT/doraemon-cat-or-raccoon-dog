/**
 * 抽出条件 L2 で覆い隠す領域（仕様 docs/problem-definition.md §6）。
 *
 * L2 は「名前なし ＋ グレースケール化 ＋ 鈴・ポケット領域のマスク」。
 * 鈴とポケットの位置は画像ごとに違うので、ここに表として持つ。
 *
 * **この矩形は目分量で置いたものである。** 自動検出していない。
 * 広すぎれば体型（A2）や胸の輪郭を潰し、狭すぎれば鈴が残る。
 * L2 の結果を読むときは、マスクの精度がそのまま結果の精度になることを踏まえる。
 *
 * 座標は画像の幅・高さに対する割合。前処理で縮小しても位置がずれない。
 */

import type { MaskBox, PrepareOptions } from "./prepare.ts";

/** 画像 id ごとのマスク。id は拡張子を除いたファイル名。 */
export const L2_MASKS: Readonly<Record<string, readonly MaskBox[]>> = {
  // 体が右を向いている。鈴は格子を重ねて読んだ（x 0.55–0.67, y 0.60–0.70）。
  // ポケットは体の向きで隠れて写っていない。
  "DORAEMON-1": [{ x: 0.53, y: 0.58, width: 0.17, height: 0.14 }],
  // 正面立ち姿。鈴は色で測った（x 0.279–0.403, y 0.585–0.640）。
  // 二つめは白い腹を横切るポケットの切れ込み。腹全体を覆うと体型（A2）が消えるので帯に留める。
  Doraemon_versi_2005: [
    { x: 0.25, y: 0.555, width: 0.2, height: 0.11 },
    { x: 0.24, y: 0.65, width: 0.38, height: 0.08 },
  ],
  // 上半身のみ。鈴は色で測った（x 0.486–0.549, y 0.693–0.743）。ポケットは枠の下に切れている。
  img_keyvisual: [{ x: 0.44, y: 0.66, width: 0.17, height: 0.12 }],
  // 立像。鈴は格子を重ねて読んだ（x 0.48–0.58, y 0.50–0.60）。ポケットの切れ込みは見えない。
  "Doraemon-no-akichi": [{ x: 0.46, y: 0.48, width: 0.14, height: 0.14 }],
  // 小さく粗い白黒の線画。色から測れず、鈴の位置の確度が最も低い。
  // ポケットの弧は大きく、覆うと下半身の輪郭（A2）もかなり削れる。
  Doraemon_first_appearance: [
    { x: 0.48, y: 0.42, width: 0.18, height: 0.12 },
    { x: 0.36, y: 0.55, width: 0.38, height: 0.14 },
  ],
};

/** 抽出条件ごとの前処理。L0 と L1 は画像を変えない。 */
export const prepareOptionsFor = (condition: "L0" | "L1" | "L2", id: string): PrepareOptions =>
  condition === "L2" ? { grayscale: true, masks: L2_MASKS[id] ?? [] } : {};

/** マスクの表に無い画像。L2 を回すときに黙って素通りさせないため。 */
export const imagesWithoutMask = (ids: readonly string[]): readonly string[] =>
  ids.filter((id) => L2_MASKS[id] === undefined);
