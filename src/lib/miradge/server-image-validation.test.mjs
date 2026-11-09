import assert from "node:assert/strict";
import test from "node:test";
import { isSafeInlineImageDataUrl } from "./server-image-validation.ts";

const dataUrl = (mime, bytes) => `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;

test("accepts only correctly signed inline JPEG, PNG, and WebP data", () => {
  assert.equal(isSafeInlineImageDataUrl(dataUrl("image/jpeg", [0xff, 0xd8, 0xff, 0x00]), 1000), true);
  assert.equal(isSafeInlineImageDataUrl(dataUrl("image/png", [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 1000), true);
  assert.equal(isSafeInlineImageDataUrl(dataUrl("image/webp", [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]), 1000), true);
});

test("rejects remote URLs, SVG, GIF, and MIME/signature mismatches", () => {
  assert.equal(isSafeInlineImageDataUrl("https://example.com/image.png", 1000), false);
  assert.equal(isSafeInlineImageDataUrl("data:image/svg+xml;base64,PHN2Zz4=", 1000), false);
  assert.equal(isSafeInlineImageDataUrl("data:image/gif;base64,R0lGODlh", 1000), false);
  assert.equal(isSafeInlineImageDataUrl(dataUrl("image/png", [0xff, 0xd8, 0xff]), 1000), false);
});

test("rejects malformed, non-canonical, and oversized base64 payloads", () => {
  assert.equal(isSafeInlineImageDataUrl("data:image/png;base64,not-base64!", 1000), false);
  assert.equal(isSafeInlineImageDataUrl("data:image/png;base64,abc", 1000), false);
  const valid = dataUrl("image/jpeg", [0xff, 0xd8, 0xff]);
  assert.equal(isSafeInlineImageDataUrl(valid, valid.length - 1), false);
});
