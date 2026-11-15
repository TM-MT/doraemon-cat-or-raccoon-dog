/**
 * TypeSafe System One API のラッパ。
 *
 * API キーが無い環境でも実験を再現できるよう、呼び出しをインタフェースで包み、
 * 記録済みレスポンスの再生を既定にする。キーが来たら一度 record して以後は決定的に走る。
 */

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { TypeSafeClient } from "@typesafe-ai/sdk";
import type {
  Questions,
  RequestOptions,
  SystemOneRequest,
  SystemOneResult,
} from "@typesafe-ai/sdk";

/** モデルは https://docs.typesafe.ai を参照。 */
export const DEFAULT_MODEL = "jev-latest";

export const DEFAULT_FIXTURE_DIR = "fixtures";

export interface SystemOneClient {
  systemOne<const Q extends Questions>(
    request: SystemOneRequest<Q>,
    options?: RequestOptions,
  ): Promise<SystemOneResult<Q>>;
}

/**
 * キーの順序に依存しない JSON 文字列化。
 * リクエストの等価性でフィクスチャを引くので、キー順で別物になってはいけない。
 */
const stableStringify = (value: unknown): string => {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`);
  return `{${entries.join(",")}}`;
};

export const fixtureKey = (request: SystemOneRequest<Questions>): string => {
  return createHash("sha256").update(stableStringify(request)).digest("hex").slice(0, 32);
};

interface FixtureFile {
  readonly key: string;
  readonly recordedAt: string;
  readonly request: unknown;
  readonly result: unknown;
}

export const createLiveClient = (config: { apiKey?: string } = {}): SystemOneClient => {
  const client = new TypeSafeClient({
    ...(config.apiKey === undefined ? {} : { apiKey: config.apiKey }),
    defaultModel: DEFAULT_MODEL,
  });

  return {
    systemOne: async <const Q extends Questions>(
      request: SystemOneRequest<Q>,
      options?: RequestOptions,
    ): Promise<SystemOneResult<Q>> => await client.systemOne(request, options),
  };
};

export const createFixtureClient = (dir: string = DEFAULT_FIXTURE_DIR): SystemOneClient => {
  return {
    systemOne: async <const Q extends Questions>(
      request: SystemOneRequest<Q>,
    ): Promise<SystemOneResult<Q>> => {
      const key = fixtureKey(request as SystemOneRequest<Questions>);
      const path = join(dir, `${key}.json`);
      let raw: string;
      try {
        raw = readFileSync(path, "utf8");
      } catch {
        throw new Error(
          `フィクスチャが無い: ${path}\n` +
            `TYPESAFE_API_KEY を設定して npm run record を実行すると記録される。`,
        );
      }
      const fixture = JSON.parse(raw) as FixtureFile;
      return fixture.result as SystemOneResult<Q>;
    },
  };
};

export const createRecordingClient = (
  inner: SystemOneClient,
  dir: string = DEFAULT_FIXTURE_DIR,
): SystemOneClient => {
  return {
    systemOne: async <const Q extends Questions>(
      request: SystemOneRequest<Q>,
      options?: RequestOptions,
    ): Promise<SystemOneResult<Q>> => {
      const result = await inner.systemOne(request, options);
      const key = fixtureKey(request as SystemOneRequest<Questions>);
      mkdirSync(dir, { recursive: true });
      const fixture: FixtureFile = {
        key,
        recordedAt: new Date().toISOString(),
        request,
        result,
      };
      writeFileSync(join(dir, `${key}.json`), `${JSON.stringify(fixture, null, 2)}\n`, "utf8");
      return result;
    },
  };
};

/**
 * 控えがあればそれを返し、無ければ呼んで控える。
 * API の利用枠が限られるので、同じリクエストを投げ直さない。
 */
export const createCachingClient = (
  inner: SystemOneClient,
  dir: string = DEFAULT_FIXTURE_DIR,
): SystemOneClient => {
  const replay = createFixtureClient(dir);
  const record = createRecordingClient(inner, dir);
  return {
    systemOne: async <const Q extends Questions>(
      request: SystemOneRequest<Q>,
      options?: RequestOptions,
    ): Promise<SystemOneResult<Q>> => {
      try {
        return await replay.systemOne(request);
      } catch {
        // 控えが無い。呼びに行く。
      }
      return await record.systemOne(request, options);
    },
  };
};

/**
 * 既定のクライアント。
 * TYPESAFE_API_KEY が無ければフィクスチャ再生になるので、キー無しでもテストが走る。
 */
export const createDefaultClient = (
  options: {
    readonly record?: boolean;
    readonly cache?: boolean;
    readonly fixtureDir?: string;
  } = {},
): SystemOneClient => {
  const dir = options.fixtureDir ?? DEFAULT_FIXTURE_DIR;
  const apiKey = process.env["TYPESAFE_API_KEY"];
  if (apiKey === undefined || apiKey === "") return createFixtureClient(dir);
  const live = createLiveClient({ apiKey });
  if (options.cache === true) return createCachingClient(live, dir);
  return options.record === true ? createRecordingClient(live, dir) : live;
};
