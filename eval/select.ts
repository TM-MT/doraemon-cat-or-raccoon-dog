/**
 * 尤度表の候補の構築と選択（仕様 docs/problem-definition.md §5）。
 */

import { infer } from "../src/infer.ts";
import type { LikelihoodTable } from "../src/likelihood.ts";
import { toObservations } from "../src/stage1/extractor.ts";
import { evaluate, selectionScore, triggerDecision } from "./gates.ts";
import type { Evaluation, TriggerDecision } from "./gates.ts";
import type { Prediction } from "./metrics.ts";
import { DEFAULT_KAPPA, reestimate } from "./reestimate.ts";
import type { LabeledReading } from "./reestimate.ts";

/** 最良との差がこれ未満の候補は、勝者を決めず全て併記する（仕様 §5）。 */
export const SELECTION_TOLERANCE = 0.02;

export interface Candidate {
  readonly name: string;
  /** 全サンプルの予測を返す。再推定版は fold ごとに表を作り直す。 */
  readonly predict: (samples: readonly LabeledReading[]) => Prediction[];
}

const predictOne = (sample: LabeledReading, table: LikelihoodTable): Prediction => ({
  id: sample.id,
  layer: sample.layer,
  trueLabel: sample.trueLabel,
  pCat: infer(toObservations(sample.readings), table).pCat,
});

/** 固定した尤度表で予測する候補。デフォルメ層に当てはめていないため漏れがない。 */
export const fixedTableCandidate = (name: string, table: LikelihoodTable): Candidate => ({
  name,
  predict: (samples) => samples.map((s) => predictOne(s, table)),
});

/**
 * デフォルメ層から再推定する候補。入れ子の leave-one-out で評価する（仕様 §5）。
 *
 * デフォルメ層の各点は、自分を除いた残りから作った表で採点する。
 * 実写層は当てはめに使われていないので、デフォルメ層全体から作った表で採点する。
 */
export const reestimatedCandidate = (
  name: string,
  base: LikelihoodTable,
  kappa: number = DEFAULT_KAPPA,
): Candidate => ({
  name,
  predict: (samples) => {
    const deformed = samples.filter((s) => s.layer === "deformed");
    return samples.map((sample) => {
      const fitting =
        sample.layer === "deformed" ? deformed.filter((s) => s.id !== sample.id) : deformed;
      return predictOne(sample, reestimate(fitting, base, kappa));
    });
  },
});

export interface BaseTable {
  readonly name: string;
  readonly table: LikelihoodTable;
}

export interface CandidateSet {
  readonly candidates: readonly Candidate[];
  /** 基準表ごとの発動判定。再推定版を加えたかどうかの根拠になる。 */
  readonly triggers: ReadonlyMap<string, TriggerDecision>;
}

/**
 * 候補集合を作る。基準表そのものと、発動条件を満たした基準表の再推定版。
 * 選択は候補集合を確定させた後に一度だけ行う（仕様 §5）。
 */
export const buildCandidates = (
  bases: readonly BaseTable[],
  samples: readonly LabeledReading[],
  kappa: number = DEFAULT_KAPPA,
): CandidateSet => {
  const candidates: Candidate[] = [];
  const triggers = new Map<string, TriggerDecision>();

  for (const base of bases) {
    const fixed = fixedTableCandidate(base.name, base.table);
    candidates.push(fixed);

    const decision = triggerDecision(fixed.predict(samples));
    triggers.set(base.name, decision);
    if (decision.fired) {
      candidates.push(reestimatedCandidate(`${base.name} + reestimated`, base.table, kappa));
    }
  }

  return { candidates, triggers };
};

export interface CandidateResult {
  readonly name: string;
  readonly predictions: readonly Prediction[];
  readonly evaluation: Evaluation;
  /** デフォルメ層の Brier score。小さいほどよい。 */
  readonly score: number;
}

export interface SelectionResult {
  readonly results: readonly CandidateResult[];
  /** 実写層の合格基準を満たした候補。 */
  readonly survivors: readonly CandidateResult[];
  /** 最良から SELECTION_TOLERANCE 未満の候補。複数なら勝者を決めず併記する。 */
  readonly winners: readonly CandidateResult[];
}

export const selectCandidates = (
  candidates: readonly Candidate[],
  samples: readonly LabeledReading[],
): SelectionResult => {
  const results = candidates.map((candidate) => {
    const predictions = candidate.predict(samples);
    return {
      name: candidate.name,
      predictions,
      evaluation: evaluate(predictions),
      score: selectionScore(predictions),
    };
  });

  const survivors = results.filter((r) => r.evaluation.real.passed);
  if (survivors.length === 0) return { results, survivors, winners: [] };

  const best = Math.min(...survivors.map((r) => r.score));
  const winners = survivors.filter((r) => r.score - best < SELECTION_TOLERANCE);
  return { results, survivors, winners };
};
