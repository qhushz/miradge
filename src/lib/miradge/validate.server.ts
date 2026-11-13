// Server-side input validation for every MIRADGE API route.
// Hard caps keep payloads bounded (no memory/disk exhaustion, no unbounded
// upstream spend) and reject anything that isn't the exact expected shape.

export const LIMITS = {
  body: 8 * 1024 * 1024, // Default request body cap for non-chat API routes
  chatBody: 32 * 1024 * 1024, // Chat-only cap for up to five sanitized inline images
  prompt: 4000,
  ttsText: 2500,
  code: 40_000,
  stdin: 4000,
  messages: 80,
  messageChars: 24_000,
  imagesPerMessage: 5,
  imageDataUrl: 6 * 1024 * 1024,
} as const;

export class BadRequest extends Error {}

/** Parse JSON with a hard size cap. Throws BadRequest on oversize/invalid input. */
export async function readJson<T>(request: Request, maxBytes = LIMITS.body): Promise<T> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > maxBytes) throw new BadRequest("Payload too large.");
  const text = await request.text();
  if (text.length > maxBytes) throw new BadRequest("Payload too large.");
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new BadRequest("Invalid request body.");
  }
}

export function requireString(value: unknown, max: number, field: string): string {
  if (typeof value !== "string") throw new BadRequest(`${field} is required.`);
  const trimmed = value.trim();
  if (!trimmed) throw new BadRequest(`${field} is required.`);
  if (trimmed.length > max) throw new BadRequest(`${field} is too long.`);
  return trimmed;
}

export function optionalString(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  return value.slice(0, max);
}

/** Generic 400 response — never leaks stack traces or internals. */
export function badRequest(err: unknown): Response {
  const message = err instanceof BadRequest ? err.message : "Invalid request.";
  return Response.json({ error: message }, { status: 400 });
}
