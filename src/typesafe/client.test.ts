import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Questions, SystemOneRequest } from "@typesafe-ai/sdk";

import {
  createFixtureClient,
  createRecordingClient,
  fixtureKey,
} from "./client.ts";
import type { SystemOneClient } from "./client.ts";

const tempDir = (): string => {
  return mkdtempSync(join(tmpdir(), "doraemon-fixtures-"));
}

/** 任意のレスポンスを返す偽のクライアント。呼ばれた回数を数える。 */
const stubClient = (result: unknown): SystemOneClient & { calls: number } => {
  const stub = {
    calls: 0,
    systemOne: async (): Promise<never> => {
      stub.calls += 1;
      return result as never;
    },
  };
  return stub as SystemOneClient & { calls: number };
}

const request = {
  state: "脚は胴高に対して短い",
  questions: { typical_for_cat: { type: "noul", instructions: "実在する猫で典型的か" } },
} as unknown as SystemOneRequest<Questions>;

test("fixtureKey はキーの順序に依存しない", () => {
  const a = { state: "x", questions: { q: 1 } } as unknown as SystemOneRequest<Questions>;
  const b = { questions: { q: 1 }, state: "x" } as unknown as SystemOneRequest<Questions>;
  assert.equal(fixtureKey(a), fixtureKey(b));
});

test("fixtureKey は内容が変わると変わる", () => {
  const other = { ...request, state: "脚は長い" } as SystemOneRequest<Questions>;
  assert.notEqual(fixtureKey(request), fixtureKey(other));
});

test("記録したフィクスチャを再生できる", async () => {
  const dir = tempDir();
  const answers = { answers: { typical_for_cat: { type: "noul", noul: 0.17 } } };

  const stub = stubClient(answers);
  const recording = createRecordingClient(stub, dir);
  const recorded = await recording.systemOne(request);
  assert.deepEqual(recorded, answers);
  assert.equal(stub.calls, 1);

  // 再生側は API を呼ばずに同じ結果を返す
  const replayed = await createFixtureClient(dir).systemOne(request);
  assert.deepEqual(replayed, answers);
  assert.equal(stub.calls, 1);
});

test("フィクスチャが無いときは記録方法を示して失敗する", async () => {
  await assert.rejects(
    () => createFixtureClient(tempDir()).systemOne(request),
    /npm run record/,
  );
});

test("保存されるファイルに鍵とリクエストと記録時刻が含まれる", async () => {
  const dir = tempDir();
  await createRecordingClient(stubClient({ answers: {} }), dir).systemOne(request);

  const files = readdirSync(dir);
  assert.equal(files.length, 1);
  const fixture = JSON.parse(readFileSync(join(dir, files[0]!), "utf8"));
  assert.equal(fixture.key, fixtureKey(request));
  assert.equal(fixture.request.state, "脚は胴高に対して短い");
  assert.ok(Date.parse(fixture.recordedAt) > 0);
});

test("画像の base64 は保存時に要約され、鍵は元のリクエストから計算される", async () => {
  const dir = tempDir();
  const data = "A".repeat(4096);
  const withImage = {
    state: "<photo>",
    questions: { q: { type: "noul", instructions: "test" } },
    assets: { "<photo>": { type: "image", format: "png", data_base64: data } },
  } as unknown as SystemOneRequest<Questions>;

  await createRecordingClient(stubClient({ answers: {} }), dir).systemOne(withImage);
  const fixture = JSON.parse(readFileSync(join(dir, readdirSync(dir)[0]!), "utf8"));

  // base64 本体は保存されない（リポジトリを肥大させないため）
  assert.ok(!JSON.stringify(fixture.request).includes(data));
  assert.match(fixture.request.assets["<photo>"].data_base64, /^<4096 bytes, sha256:[0-9a-f]{16}>$/);

  // 鍵は要約前のリクエストから計算されるので、再生で引き当てられる
  assert.equal(fixture.key, fixtureKey(withImage));
  const replayed = await createFixtureClient(dir).systemOne(withImage);
  assert.deepEqual(replayed, { answers: {} });
});
