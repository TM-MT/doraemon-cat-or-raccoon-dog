/**
 * 画像を見るモデルの応答をディスクに控える。
 *
 * 同じ画像と同じプロンプトなら呼び直さない。API の利用枠が限られるため、
 * 実験を繰り返すたびに同じ画像を投げ直すのを避ける。
 *
 * 鍵はモデル名・プロンプト・画像の中身から作る。どれが変わっても別物になる。
 */

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { SubjectImage, VlmBackend } from "./extractor.ts";

export const DEFAULT_CACHE_DIR = "eval/cache";

export const cacheKey = (name: string, prompt: string, image: SubjectImage): string =>
  createHash("sha256")
    .update(name)
    .update("\0")
    .update(prompt)
    .update("\0")
    .update(image.format)
    .update(image.bytes)
    .digest("hex")
    .slice(0, 32);

interface CacheEntry {
  readonly key: string;
  readonly recordedAt: string;
  readonly model: string;
  /** 画像そのものは控えない。同一性の確認にだけ使う。 */
  readonly imageSha256: string;
  readonly prompt: string;
  readonly response: string;
}

export const createCachedBackend = (
  inner: VlmBackend,
  dir: string = DEFAULT_CACHE_DIR,
): VlmBackend => ({
  name: inner.name,
  describe: async (prompt: string, image: SubjectImage): Promise<string> => {
    const key = cacheKey(inner.name, prompt, image);
    const path = join(dir, `${key}.json`);

    try {
      return (JSON.parse(readFileSync(path, "utf8")) as CacheEntry).response;
    } catch {
      // 控えが無い、または読めない。呼び直す。
    }

    const response = await inner.describe(prompt, image);
    const entry: CacheEntry = {
      key,
      recordedAt: new Date().toISOString(),
      model: inner.name,
      imageSha256: createHash("sha256").update(image.bytes).digest("hex"),
      prompt,
      response,
    };
    mkdirSync(dir, { recursive: true });
    writeFileSync(path, `${JSON.stringify(entry, null, 2)}\n`, "utf8");
    return response;
  },
});
