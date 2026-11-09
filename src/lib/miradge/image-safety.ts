const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const MAX_IMAGE_PIXELS = 40_000_000;
const MAX_IMAGE_DIMENSION = 8_192;
const MAX_OUTPUT_DIMENSION = 1_280;

function detectRasterImage(bytes: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e &&
      bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "image/png";
  if (bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" &&
      String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP") return "image/webp";
  return null;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("Image conversion failed."));
    reader.onerror = () => reject(new Error("Image conversion failed."));
    reader.readAsDataURL(blob);
  });
}

/**
 * Accept only JPEG/PNG/WebP by their file signatures, decode and re-encode to
 * a fresh JPEG. This strips file metadata and non-image payloads; it does not
 * prove that pixel-level steganography or visual prompt injection is absent.
 */
export async function sanitizeImageForChat(file: File): Promise<string> {
  if (file.size <= 0 || file.size > MAX_IMAGE_BYTES) {
    throw new Error("Images must be between 1 byte and 12 MB.");
  }
  const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const detected = detectRasterImage(bytes);
  if (!detected || file.type !== detected) {
    throw new Error("Unsupported or mismatched image. Upload a genuine JPEG, PNG, or WebP photo.");
  }
  if (typeof createImageBitmap !== "function") {
    throw new Error("This browser cannot safely decode images. Update your browser and retry.");
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("This image is invalid or could not be safely decoded.");
  }

  try {
    const { width, height } = bitmap;
    if (!width || !height || width > MAX_IMAGE_DIMENSION || height > MAX_IMAGE_DIMENSION ||
        width * height > MAX_IMAGE_PIXELS) {
      throw new Error("Image dimensions are too large. Use an image under 8,192 px per side and 40 megapixels.");
    }
    const scale = Math.min(1, MAX_OUTPUT_DIMENSION / Math.max(width, height));
    const outputWidth = Math.max(1, Math.round(width * scale));
    const outputHeight = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = outputWidth;
    canvas.height = outputHeight;
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("MIRADGE could not safely process this image.");
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, outputWidth, outputHeight);
    context.drawImage(bitmap, 0, 0, outputWidth, outputHeight);
    const sanitized = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("MIRADGE could not sanitize this image.")), "image/jpeg", 0.82);
    });
    return await blobToDataUrl(sanitized);
  } finally {
    bitmap.close();
  }
}
