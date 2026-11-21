/**
 * 軸の値を自然文の形状記述にしたもの。
 *
 * 軸 id や値 id をそのままモデルに渡しても意味が伝わらないため、ここで言語化する。
 * 2-B の尤度推定（種について問う）と Stage 1 の特徴抽出（画像について問う）の
 * 両方が同じ記述を使う。食い違うと、推定した尤度と抽出した特徴が別物を指してしまう。
 *
 * 記述は種を示唆しない形状の言葉だけで書く。「猫のような」「たぬきのような」は使わない。
 */

const FEATURE_PHRASES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  A1: {
    long: "脚の長さが胴の厚み（背から腹まで）と同程度かそれ以上",
    short: "脚の長さが胴の厚み（背から腹まで）の半分程度かそれ以下",
  },
  A2: {
    slender: "体型がしなやかで細身である",
    stocky: "体型がずんぐりとして寸胴である",
  },
  A3: {
    thin_long: "尾の長さが頭から尾の付け根までの長さの半分以上ある。毛を除いた芯は細い",
    thick_short: "尾の長さが頭から尾の付け根までの長さの半分に満たない。毛を含めると太く見える",
  },
  B1: {
    flat: "顔が平たく、吻が前方へ突き出た塊を作っていない",
    protruding: "吻が前方へ明瞭な塊として突き出ている",
  },
  C1: {
    present: "目の周囲に暗い帯状の模様がある",
    absent: "目の周囲に暗い帯状の模様がない",
  },
  // C2 は判定に使わないが、リーク検査のために抽出する（手法 §5）。
  C2: {
    slit: "瞳孔が縦長のスリット状である",
    round: "瞳孔が丸い",
  },
  D1: {
    prominent: "ヒゲ（洞毛）が長く明瞭に目立つ",
    faint: "ヒゲ（洞毛）が短く目立たない",
  },
  E1: {
    triangular: "耳が大きな三角形で、直立している",
    small_round: "耳が小さく丸い",
    absent: "耳が見当たらない",
  },
};

export const featurePhrase = (axisId: string, valueId: string): string => {
  const phrase = FEATURE_PHRASES[axisId]?.[valueId];
  if (phrase === undefined) throw new Error(`特徴の言語化が無い: ${axisId}.${valueId}`);
  return phrase;
};
