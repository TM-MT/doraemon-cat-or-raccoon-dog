/**
 * 送信前の画像の前処理。
 *
 * API は画像を縮小せず、制約を外れたものを拒否する（1 辺 280–1568 px、
 * 総画素 2,458,624 以下、PNG / JPEG のみ）。EXIF の向きも適用されないため、
 * 画素そのものを起こしてから送る。
 *
 * 長辺は API の上限ではなく MAX_SIDE まで落とす。1024 px を下回ると
 * D1（洞毛）の読み取りが同条件の揺らぎを超えて崩れる。
 *
 * ImageMagick（magick または convert）を使う。
 */

import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { basename, extname, join } from "node:path";

import type { SubjectImage } from "../src/stage1/extractor.ts";

/** 送信する画像の長辺。 */
export const MAX_SIDE = 1024;

/** API の制約。 */
export const API_MIN_SIDE = 280;
export const API_MAX_SIDE = 1568;
export const API_MAX_PIXELS = 2_458_624;

export type ImageFormat = "png" | "jpeg";

export interface ImageSize {
  readonly format: ImageFormat;
  readonly width: number;
  readonly height: number;
}

/**
 * PNG / JPEG のヘッダから寸法を読む。
 * API は他の形式を拒否するので、ここで形式も確かめる。
 */
export const imageSize = (bytes: Uint8Array): ImageSize => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    if (bytes.byteLength < 24) throw new Error("PNG のヘッダが短い");
    return { format: "png", width: view.getUint32(16), height: view.getUint32(20) };
  }

  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < bytes.byteLength) {
      if (bytes[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = bytes[offset + 1]!;
      // パディング、SOI、TEM、RST は長さを持たない
      if (
        marker === 0xff ||
        marker === 0xd8 ||
        marker === 0x01 ||
        (marker >= 0xd0 && marker <= 0xd7)
      ) {
        offset += 2;
        continue;
      }
      const length = view.getUint16(offset + 2);
      // SOF。DHT (C4)、JPG (C8)、DAC (CC) は寸法を持たない
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc
      ) {
        return {
          format: "jpeg",
          height: view.getUint16(offset + 5),
          width: view.getUint16(offset + 7),
        };
      }
      offset += 2 + length;
    }
    throw new Error("JPEG に寸法の節が無い");
  }

  throw new Error("PNG でも JPEG でもない");
};

/**
 * 送信する寸法を決める。長辺を MAX_SIDE まで縮め、短辺が API の下限を
 * 下回る場合だけ拡大する。縦横比が極端で両立しない画像は使えない。
 */
export const plannedSize = (width: number, height: number): { width: number; height: number } => {
  if (!(width > 0 && height > 0)) throw new Error(`寸法が不正: ${width}x${height}`);

  const shrink = Math.min(1, MAX_SIDE / Math.max(width, height));
  let w = Math.max(1, Math.round(width * shrink));
  let h = Math.max(1, Math.round(height * shrink));

  if (Math.min(w, h) < API_MIN_SIDE) {
    const grow = API_MIN_SIDE / Math.min(w, h);
    w = Math.ceil(w * grow);
    h = Math.ceil(h * grow);
  }

  if (Math.max(w, h) > API_MAX_SIDE || w * h > API_MAX_PIXELS) {
    throw new Error(
      `縦横比が極端で API の制約を満たせない: ${width}x${height} → ${w}x${h}。` +
        `1 辺 ${API_MIN_SIDE}–${API_MAX_SIDE} px に収まるよう切り抜く`,
    );
  }
  return { width: w, height: h };
};

let cachedCommand: string | undefined;

/** ImageMagick 7 は magick、6 は convert。 */
const imagemagick = (): string => {
  if (cachedCommand !== undefined) return cachedCommand;
  for (const command of ["magick", "convert"]) {
    try {
      execFileSync(command, ["-version"], { stdio: "ignore" });
      cachedCommand = command;
      return command;
    } catch {
      continue;
    }
  }
  throw new Error("ImageMagick が無い。magick または convert が要る");
};

export interface PreparedImage {
  readonly path: string;
  readonly source: ImageSize;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
}

/** 前処理後のファイル名。形式は保つ。線画を JPEG に落とすと輪郭が崩れる。 */
export const preparedPath = (directory: string, id: string, format: ImageFormat): string =>
  join(directory, `${id}.${format === "png" ? "png" : "jpg"}`);

/** 覆い隠す矩形。画像の幅・高さに対する割合で持つ。縮小しても位置がずれない。 */
export interface MaskBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PrepareOptions {
  /** 色相を落とす（抽出条件 L2）。 */
  readonly grayscale?: boolean;
  /** 覆い隠す領域（抽出条件 L2 の鈴・ポケット）。 */
  readonly masks?: readonly MaskBox[];
}

/**
 * マスクを ImageMagick の引数にする。
 * 塗り色は中間の灰にする。白や黒だと明暗の記述（C1）に影響が出る。
 */
const maskArguments = (
  masks: readonly MaskBox[],
  width: number,
  height: number,
): readonly string[] => {
  if (masks.length === 0) return [];
  const rectangles = masks.map((box) => {
    for (const [name, v] of Object.entries(box)) {
      if (!(v >= 0 && v <= 1)) throw new Error(`マスクの ${name} が 0–1 の外: ${v}`);
    }
    const x0 = Math.round(box.x * width);
    const y0 = Math.round(box.y * height);
    const x1 = Math.round((box.x + box.width) * width);
    const y1 = Math.round((box.y + box.height) * height);
    return `rectangle ${x0},${y0} ${x1},${y1}`;
  });
  return ["-fill", "gray50", "-draw", rectangles.join(" ")];
};

/**
 * 画像を 1 枚前処理して destination に書く。
 * 画素を起こし、寸法を決め、透過を白で埋め、メタデータを落とす。
 * JPEG は baseline で書く。
 */
export const prepareImage = (
  bytes: Uint8Array,
  source: string,
  destination: string,
  options: PrepareOptions = {},
): PreparedImage => {
  const size = imageSize(bytes);
  const { width, height } = plannedSize(size.width, size.height);

  execFileSync(imagemagick(), [
    source,
    "-auto-orient",
    "-resize",
    `${width}x${height}!`,
    // 透過はモデルに何が見えるか定まらないので埋める。
    "-background",
    "white",
    "-alpha",
    "remove",
    "-alpha",
    "off",
    ...(options.grayscale === true ? ["-colorspace", "Gray"] : []),
    ...maskArguments(options.masks ?? [], width, height),
    "-alpha",
    "off",
    "-strip",
    ...(size.format === "jpeg" ? ["-interlace", "none", "-quality", "85"] : []),
    destination,
  ]);

  return { path: destination, source: size, width, height, bytes: statSync(destination).size };
};

export interface PreparedSubject {
  readonly id: string;
  readonly image: SubjectImage;
  readonly prepared: PreparedImage;
  readonly sourceBytes: number;
}

/**
 * 画像をまとめて前処理する。id はファイル名から取る。
 * optionsFor は画像ごとに前処理を変えるために使う（L2 のマスクは画像ごとに違う）。
 */
export const prepareAll = (
  files: readonly string[],
  directory: string,
  optionsFor: (id: string) => PrepareOptions = () => ({}),
): PreparedSubject[] =>
  files.map((file) => {
    const id = basename(file, extname(file));
    const bytes = readFileSync(file);
    const format = imageSize(bytes).format;
    const prepared = prepareImage(bytes, file, preparedPath(directory, id, format), optionsFor(id));
    return {
      id,
      image: { format, bytes: readFileSync(prepared.path) },
      prepared,
      sourceBytes: bytes.byteLength,
    };
  });

const kb = (bytes: number): string => `${(bytes / 1024).toFixed(0)} KB`;

/** 前処理の結果を 1 行で表す。 */
export const preparationLine = (subject: PreparedSubject): string =>
  `${subject.id}  ${subject.prepared.source.width}x${subject.prepared.source.height}` +
  ` \u2192 ${subject.prepared.width}x${subject.prepared.height}` +
  `  ${kb(subject.sourceBytes)} \u2192 ${kb(subject.prepared.bytes)}`;
