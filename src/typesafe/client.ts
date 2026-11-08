/**
 * TypeSafe System One API のラッパ（仕様 docs/problem-definition.md §9）。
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

/** 画像を含むリクエストに必要なヘッダ。 */
export const DANGER_ZONE_IMAGES_HEADER = "TypeSafe-Danger-Zone-Images";

/** 仕様 §3 で確認したモデル。 */
export const DEFAULT_MODEL = "jev-latest";

/** box プリミティブを使う場合に必要なモデル。 */
export const BOX_MODEL = "jev-preview";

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

/**
 * フィクスチャに保存する際、画像の base64 を要約に置き換える。
 * フィクスチャの可読性を保ち、リポジトリを肥大させないため。
 * 鍵は置換前のリクエスト全体から計算するので、再生時の同一性は保たれる。
 */
const summarizeRequest = (request: SystemOneRequest<Questions>): unknown => {
  const assets = request.assets;
  if (assets === undefined) return request;
  const elided: Record<string, unknown> = {};
  for (const [name, asset] of Object.entries(assets)) {
    const data = (asset as { data_base64?: string }).data_base64;
    elided[name] =
      data === undefined
        ? asset
        : {
            ...asset,
            data_base64: `<${data.length} bytes, sha256:${createHash("sha256")
              .update(data)
              .digest("hex")
              .slice(0, 16)}>`,
          };
  }
  return { ...request, assets: elided };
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
    ): Promise<SystemOneResult<Q>> => {
      // 画像を含むリクエストだけヘッダを付ける。
      const needsImageHeader = request.assets !== undefined;
      const merged: RequestOptions = {
        ...options,
        ...(needsImageHeader
          ? { headers: { [DANGER_ZONE_IMAGES_HEADER]: "true", ...options?.headers } }
          : {}),
      };
      return await client.systemOne(request, merged);
    },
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
        request: summarizeRequest(request as SystemOneRequest<Questions>),
        result,
      };
      writeFileSync(join(dir, `${key}.json`), `${JSON.stringify(fixture, null, 2)}\n`, "utf8");
      return result;
    },
  };
};

/**
 * 既定のクライアント。
 * TYPESAFE_API_KEY が無ければフィクスチャ再生になるので、キー無しでもテストが走る。
 */
export const createDefaultClient = (
  options: { readonly record?: boolean; readonly fixtureDir?: string } = {},
): SystemOneClient => {
  const dir = options.fixtureDir ?? DEFAULT_FIXTURE_DIR;
  const apiKey = process.env["TYPESAFE_API_KEY"];
  if (apiKey === undefined || apiKey === "") return createFixtureClient(dir);
  const live = createLiveClient({ apiKey });
  return options.record === true ? createRecordingClient(live, dir) : live;
};
