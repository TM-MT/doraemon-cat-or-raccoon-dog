import { test } from "node:test";
import assert from "node:assert/strict";

import {
  API_MAX_PIXELS,
  API_MAX_SIDE,
  API_MIN_SIDE,
  MAX_SIDE,
  imageSize,
  plannedSize,
  preparedPath,
} from "./prepare.ts";

/** 寸法だけを持つ最小の PNG ヘッダ。 */
const pngHeader = (width: number, height: number): Uint8Array => {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
};

/** SOI → 飛ばすべき節 → SOF0 を並べた最小の JPEG ヘッダ。 */
const jpegHeader = (width: number, height: number): Uint8Array => {
  const skipped = [0xff, 0xe0, 0x00, 0x06, 0x01, 0x02, 0x03, 0x04];
  const bytes = new Uint8Array([
    0xff,
    0xd8,
    ...skipped,
    0xff,
    0xc0,
    0x00,
    0x11,
    0x08,
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x03,
    0x01,
    0x11,
    0x00,
    0x02,
    0x11,
    0x01,
    0x03,
    0x11,
    0x01,
  ]);
  return bytes;
};

test("PNG と JPEG のヘッダから寸法を読む", () => {
  assert.deepEqual(imageSize(pngHeader(1920, 1280)), {
    format: "png",
    width: 1920,
    height: 1280,
  });
  assert.deepEqual(imageSize(jpegHeader(650, 433)), {
    format: "jpeg",
    width: 650,
    height: 433,
  });
});

// API は PNG と JPEG 以外を拒否するので、送る前に弾く。
test("PNG でも JPEG でもないものは読めない", () => {
  assert.throws(() => imageSize(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0])));
});

test("長辺を MAX_SIDE まで縮め、縦横比を保つ", () => {
  assert.deepEqual(plannedSize(1920, 1280), { width: MAX_SIDE, height: 683 });
  assert.deepEqual(plannedSize(2240, 1260), { width: MAX_SIDE, height: 576 });
  assert.deepEqual(plannedSize(1000, 1500), { width: 683, height: MAX_SIDE });
});

// 長辺が MAX_SIDE 以下の画像は拡大しない。情報は増えず、送る量だけ増える。
test("MAX_SIDE 以下の画像はそのまま", () => {
  assert.deepEqual(plannedSize(650, 433), { width: 650, height: 433 });
});

test("短辺が API の下限を割る場合だけ拡大する", () => {
  const planned = plannedSize(2000, 400);
  assert.ok(planned.height >= API_MIN_SIDE);
  assert.ok(planned.width <= API_MAX_SIDE);
  assert.ok(planned.width * planned.height <= API_MAX_PIXELS);
});

test("縦横比が極端で制約を両立できない画像は弾く", () => {
  assert.throws(() => plannedSize(6000, 200), /縦横比/);
});

test("前処理後のファイルは形式を保つ", () => {
  assert.equal(preparedPath("/tmp/x", "cat0", "png"), "/tmp/x/cat0.png");
  assert.equal(preparedPath("/tmp/x", "cat0", "jpeg"), "/tmp/x/cat0.jpg");
});
