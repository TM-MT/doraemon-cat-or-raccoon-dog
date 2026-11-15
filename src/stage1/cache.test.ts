import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { cacheKey, createCachedBackend } from "./cache.ts";
import type { SubjectImage, VlmBackend } from "./extractor.ts";

const image: SubjectImage = { format: "jpeg", bytes: new Uint8Array([1, 2, 3]) };

const counting = (name: string, response: string): VlmBackend & { calls: number } => {
  const backend = {
    name,
    calls: 0,
    describe: async (): Promise<string> => {
      backend.calls += 1;
      return response;
    },
  };
  return backend;
};

test("モデル・プロンプト・画像のどれが変わっても鍵が変わる", () => {
  const base = cacheKey("m", "p", image);
  assert.notEqual(base, cacheKey("m2", "p", image));
  assert.notEqual(base, cacheKey("m", "p2", image));
  assert.notEqual(base, cacheKey("m", "p", { format: "jpeg", bytes: new Uint8Array([9]) }));
  assert.equal(base, cacheKey("m", "p", image));
});

test("二度目は控えから返し、呼び直さない", async () => {
  const dir = mkdtempSync(join(tmpdir(), "doraemon-cache-"));
  try {
    const inner = counting("m", "応答");
    const cached = createCachedBackend(inner, dir);

    assert.equal(await cached.describe("p", image), "応答");
    assert.equal(await cached.describe("p", image), "応答");
    assert.equal(inner.calls, 1);

    // 控えは別のインスタンスからも引ける。
    const another = counting("m", "別の応答");
    assert.equal(await createCachedBackend(another, dir).describe("p", image), "応答");
    assert.equal(another.calls, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("プロンプトが変われば呼び直す", async () => {
  const dir = mkdtempSync(join(tmpdir(), "doraemon-cache-"));
  try {
    const inner = counting("m", "応答");
    const cached = createCachedBackend(inner, dir);
    await cached.describe("p", image);
    await cached.describe("別のプロンプト", image);
    assert.equal(inner.calls, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
