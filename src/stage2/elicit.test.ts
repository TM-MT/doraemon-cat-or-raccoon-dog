import { test } from "node:test";
import assert from "node:assert/strict";

import type { NoulResponse } from "@typesafe-ai/sdk";

import { JUDGMENTAL_AXES, SPECIES } from "../axes.ts";
import { validateTable } from "../likelihood.ts";
import type { SystemOneClient } from "../typesafe/client.ts";
import {
  buildElicitationRequest,
  elicitLikelihoods,
  parseElicitationResult,
  questionId,
} from "./elicit.ts";
import { featurePhrase } from "../phrases.ts";

/** 全ての質問に同じ確率を返す偽の回答。 */
const answersWith = (value: (axisId: string, valueId: string, species: string) => number) => {
  const answers: Record<string, NoulResponse> = {};
  for (const axis of JUDGMENTAL_AXES) {
    for (const v of axis.values) {
      for (const species of SPECIES) {
        answers[questionId(axis.id, v.id, species)] = {
          type: "noul",
          noul: value(axis.id, v.id, species),
        };
      }
    }
  }
  return answers;
};

test("判定に使う全ての (軸, 値) に自然文の特徴が定義されている", () => {
  for (const axis of JUDGMENTAL_AXES) {
    for (const value of axis.values) {
      assert.doesNotThrow(() => featurePhrase(axis.id, value.id), `${axis.id}.${value.id}`);
    }
  }
});

test("1 リクエストに全ての (軸, 値, 種) が載る", () => {
  const request = buildElicitationRequest();
  const ids = Object.keys(request.questions);
  const expected = JUDGMENTAL_AXES.reduce((s, a) => s + a.values.length * SPECIES.length, 0);
  assert.equal(ids.length, expected);
  for (const axis of JUDGMENTAL_AXES) {
    for (const value of axis.values) {
      for (const species of SPECIES) {
        assert.ok(ids.includes(questionId(axis.id, value.id, species)));
      }
    }
  }
});

test("全ての質問が noul である", () => {
  for (const question of Object.values(buildElicitationRequest().questions)) {
    assert.equal(question.type, "noul");
  }
});

// 2-B の設計上の核心。ここにキャラクターを特定しうる語が混ざると、
// 「リーク経路が構造的に存在しない」という主張が崩れる。
test("リクエストにリーク源となる語が含まれない", () => {
  const serialized = JSON.stringify(buildElicitationRequest());
  for (const word of [
    "ドラえもん",
    "doraemon",
    "キャラクター",
    "アニメ",
    "漫画",
    "ロボット",
    "青",
    "鈴",
    "ポケット",
  ]) {
    assert.ok(!serialized.includes(word), `禁止語が含まれている: ${word}`);
  }
});

test("リクエストに画像が含まれない", () => {
  assert.equal(buildElicitationRequest().assets, undefined);
});

test("タヌキの記述がアライグマと区別されている", () => {
  // ここが曖昧だと尤度がまるごとずれる。
  const serialized = JSON.stringify(buildElicitationRequest());
  assert.ok(serialized.includes("Nyctereutes procyonoides"));
  assert.ok(serialized.includes("アライグマ"));
});

test("Noul の答えから妥当な尤度表が組み上がる", () => {
  const table = parseElicitationResult(
    answersWith((_axisId, valueId) => (valueId.includes("short") ? 0.8 : 0.4)),
  );
  assert.doesNotThrow(() => validateTable(table));
  assert.match(table.provenance, /Jev/);
});

test("値方向の和が 1 になるよう正規化される", () => {
  // Noul は値ごとに独立なので、素の答えは和が 1 にならない。
  const table = parseElicitationResult(answersWith(() => 0.9));
  for (const axis of JUDGMENTAL_AXES) {
    for (const species of SPECIES) {
      let total = 0;
      for (const value of axis.values) {
        total += table.entries[axis.id]![value.id]![species];
      }
      assert.ok(Math.abs(total - 1) < 1e-9, `${axis.id}/${species} = ${total}`);
    }
  }
});

test("回答が欠けていると例外になる", () => {
  const answers = answersWith(() => 0.5);
  delete answers[questionId("A1", "short", "cat")];
  assert.throws(() => parseElicitationResult(answers), /回答が無い/);
});

test("確率でない Noul の値を拒否する", () => {
  const answers = answersWith(() => 0.5);
  answers[questionId("A1", "short", "cat")] = { type: "noul", noul: 1.5 };
  assert.throws(() => parseElicitationResult(answers), /確率でない/);
});

test("クライアント経由で尤度表を取得できる", async () => {
  const client: SystemOneClient = {
    systemOne: async () => {
      return { answers: answersWith((_a, v) => (v.includes("stocky") ? 0.7 : 0.3)) } as never;
    },
  };
  const table = await elicitLikelihoods(client);
  assert.doesNotThrow(() => validateTable(table));
  assert.ok(table.entries["A2"]!["stocky"]!.cat > 0.5);
});
