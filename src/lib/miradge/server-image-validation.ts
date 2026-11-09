/**
 * Server-side validation for chat image data URLs.
 * The browser also decodes and re-encodes uploads, but requests can bypass the
 * browser. Reject remote URLs, GIF/SVG, malformed base64, MIME mismatches, and
 * payloads outside the configured size limit before forwarding images upstream.
 */
export function isSafeInlineImageDataUrl(value: string, maxChars: number): boolean {
  if (typeof value !== "string" || value.length === 0 || value.length > maxChars) return false;
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) return false;
  const [, mime, encoded] = match;
  if (encoded.length % 4 !== 0) return false;

  let bytes: Buffer;
  try {
    bytes = Buffer.from(encoded, "base64");
  } catch {
    return false;
  }
  if (bytes.length === 0 || bytes.toString("base64") !== encoded) return false;

  if (mime === "image/jpeg") {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (mime === "image/png") {
    return bytes.length >= 8 &&
      bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
      bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  }
  return bytes.length >= 12 &&
    bytes.toString("ascii", 0, 4) === "RIFF" &&
    bytes.toString("ascii", 8, 12) === "WEBP";
}
