/**
 * 中間表現 z の軸とグループの定義（仕様 docs/problem-definition.md §3, §4）。
 *
 * 軸は「猫とたぬきで当てはまりやすさが異なる形状特徴」であり、
 * 両者が共に満たす特徴（四足、ヒゲの存在、鼻の存在など）は尤度比が 1 に近くなるだけなので
 * ここには含めない。
 */

export type Species = "cat" | "tanuki";

export const SPECIES: readonly Species[] = ["cat", "tanuki"];

/**
 * A-D は合成に参加するグループ。E は判定から除外される軸の置き場で、
 * COMPOSITION_GROUPS には含まれない。
 */
export type GroupId = "A" | "B" | "C" | "D" | "E";

export interface Group {
  readonly id: GroupId;
  readonly label: string;
  /**
   * 仕様 §4 のグループ重み w_g。初期値は 1.0。
   * 較正が過信側に出た場合にのみ 1 未満へ下げる。
   */
  readonly weight: number;
  /**
   * グループ内の軸どうしの相関 ρ（仕様 §4）。
   * 実効標本数 k / (1 + (k-1)ρ) に使い、グループの寄与に掛ける。
   * ρ=1 なら軸を何本観測してもグループは 1 票分、ρ=0 なら独立に数える。
   * 軸が 1 本のグループでは、どの値でも実効標本数は 1 になり結果に影響しない。
   */
  readonly correlation: number;
}

export interface AxisValue {
  readonly id: string;
  readonly label: string;
}

export interface Axis {
  readonly id: string;
  readonly group: GroupId;
  readonly label: string;
  /**
   * 判定に使うか。false の軸はリーク検査（仕様 §6）にのみ使い、
   * 事後確率の合成には一切入らない。
   */
  readonly judgmental: boolean;
  readonly values: readonly AxisValue[];
}

/**
 * 合成に参加するグループ。
 *
 * グループ A の3軸は「丸っこさ」という単一因子の三つの現れ方であり独立ではない。
 * 素直に積を取ると同じ証拠を三重に数えるため、グループ内で平均して 1 票として扱う（§4）。
 */
export const COMPOSITION_GROUPS = [
  // A の 3 軸は「丸っこさ」という単一因子の現れ方なので相関が強い。
  // B・C・D は 1 軸なので correlation は結果に影響しない。
  { id: "A", label: "体のプロポーション", weight: 1.0, correlation: 0.7 },
  { id: "B", label: "吻（鼻先）", weight: 1.0, correlation: 1.0 },
  { id: "C", label: "顔の模様", weight: 1.0, correlation: 1.0 },
  { id: "D", label: "ヒゲ", weight: 1.0, correlation: 1.0 },
] as const satisfies readonly Group[];

export const AXES = [
  {
    id: "A1",
    group: "A",
    label: "脚の長さ（胴高に対する比）",
    judgmental: true,
    values: [
      { id: "long", label: "長い" },
      { id: "short", label: "短い" },
    ],
  },
  {
    id: "A2",
    group: "A",
    label: "体型",
    judgmental: true,
    values: [
      { id: "slender", label: "しなやか・細身" },
      { id: "stocky", label: "ずんぐり・寸胴" },
    ],
  },
  {
    id: "A3",
    group: "A",
    label: "尾の形状",
    judgmental: true,
    values: [
      { id: "thin_long", label: "細く長い" },
      { id: "thick_short", label: "太く短い" },
    ],
  },
  {
    id: "B1",
    group: "B",
    label: "鼻先の突出",
    judgmental: true,
    values: [
      { id: "flat", label: "平たく短い顔" },
      { id: "protruding", label: "前方に突き出た吻" },
    ],
  },
  {
    id: "C1",
    group: "C",
    label: "目の周囲の暗い帯状模様",
    judgmental: true,
    values: [
      { id: "present", label: "あり" },
      { id: "absent", label: "なし" },
    ],
  },
  {
    /**
     * 瞳の形は判定に使わない（仕様 §3）。安定して観察できないため。
     * 猫の瞳孔は明るさに依存して丸くもなり、デフォルメされた対象では
     * 瞳孔と眼球の区別がつかないことが多い。
     * リーク検査のためだけに定義を保持する。
     */
    id: "C2",
    group: "E",
    label: "瞳の形",
    judgmental: false,
    values: [
      { id: "slit", label: "縦長のスリット" },
      { id: "round", label: "丸い" },
    ],
  },
  {
    id: "D1",
    group: "D",
    label: "ヒゲの目立ち方",
    judgmental: true,
    values: [
      { id: "prominent", label: "長く明瞭" },
      { id: "faint", label: "短い・目立たない" },
    ],
  },
  {
    /**
     * 耳は判定に使わない（仕様 §3）。理由は二つ。
     * 1. 対象において欠損しており、「なし」はどちらの動物の分布にも属さないため証拠にならない
     * 2. 「耳がない」は本件における最大のリーク源であり、下流がキャラクターを特定しうる
     * リーク検査のためだけに定義を保持する。
     */
    id: "E1",
    group: "E",
    label: "耳の形",
    judgmental: false,
    values: [
      { id: "triangular", label: "大きな三角形・直立" },
      { id: "small_round", label: "小さく丸い" },
      { id: "absent", label: "なし" },
    ],
  },
] as const satisfies readonly Axis[];

/**
 * 合成に使う軸だけ。E1 はここに現れない。
 * TypeScript の推論型述語により、この配列の要素型からも E1 は除かれる。
 */
export const JUDGMENTAL_AXES = AXES.filter((a) => a.judgmental);

/** 合成に使う軸の id。E1 を含まないことが型レベルで保証される。 */
export type JudgmentalAxisId = (typeof JUDGMENTAL_AXES)[number]["id"];

/** 全軸の id。判定除外の E1 を含む。Stage 1 はリーク検査のため全軸を読む。 */
export const ALL_AXIS_IDS: readonly string[] = AXES.map((a) => a.id);

/** 合成に使う軸の id。 */
export const JUDGMENTAL_AXIS_IDS: readonly string[] = JUDGMENTAL_AXES.map((a) => a.id);

const AXIS_BY_ID = new Map<string, Axis>(AXES.map((a) => [a.id, a]));

export const axisById = (id: string): Axis => {
  const axis = AXIS_BY_ID.get(id);
  if (axis === undefined) throw new Error(`unknown axis: ${id}`);
  return axis;
};

export const groupById = (id: GroupId): Group => {
  const group = COMPOSITION_GROUPS.find((g) => g.id === id);
  if (group === undefined) throw new Error(`unknown composition group: ${id}`);
  return group;
};

export const hasValue = (axis: Axis, valueId: string): boolean => {
  return axis.values.some((v) => v.id === valueId);
};
