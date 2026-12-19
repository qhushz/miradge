import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer, type Server } from "node:http";
import fs from "node:fs";
import path from "node:path";

export type EventTrigger = {
  id: string;
  eventType: string;
  title: string;
  goal: string;
  secret: string;
  enabled?: boolean;
};

export function parseEventTriggers(raw: string): EventTrigger[] {
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw new Error("MIRADGE event trigger configuration must be valid JSON."); }
  if (!Array.isArray(parsed) || parsed.length > 20) throw new Error("Configure between zero and 20 event triggers.");
  const ids = new Set<string>();
  return parsed.map((value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid event trigger.");
    const item = value as Record<string, unknown>;
    const id = typeof item.id === "string" ? item.id : "";
    const eventType = typeof item.eventType === "string" ? item.eventType : "";
    const title = typeof item.title === "string" ? item.title.trim() : "";
    const goal = typeof item.goal === "string" ? item.goal.trim() : "";
    const secret = typeof item.secret === "string" ? item.secret : "";
    if (!/^[a-z0-9_-]{3,64}$/i.test(id) || ids.has(id)) throw new Error("Event trigger IDs must be unique and valid.");
    if (!/^[a-z0-9_.:-]{3,100}$/i.test(eventType)) throw new Error("Invalid event type.");
    if (!title || title.length > 160 || !goal || goal.length > 4000) throw new Error("Event trigger title or goal is invalid.");
    if (Buffer.byteLength(secret, "utf8") < 32 || secret.length > 256) throw new Error("Each event trigger needs a 32- to 256-character signing secret.");
    if (item.enabled !== undefined && typeof item.enabled !== "boolean") throw new Error("Invalid event trigger enabled flag.");
    ids.add(id);
    return { id, eventType, title, goal, secret, enabled: item.enabled !== false };
  });
}

export function verifySignedEvent(rawBody: string, timestamp: string, signature: string, secret: string, nowMs = Date.now()): boolean {
  if (!/^\d{10}$/.test(timestamp) || !/^sha256=[a-f0-9]{64}$/i.test(signature)) return false;
  const sentAt = Number(timestamp) * 1000;
  if (!Number.isFinite(sentAt) || Math.abs(nowMs - sentAt) > 5 * 60_000) return false;
  const expected = createHmac("sha256", secret).update(timestamp + "." + rawBody, "utf8").digest();
  const supplied = Buffer.from(signature.slice(7), "hex");
  return supplied.length === expected.length && timingSafeEqual(expected, supplied);
}

class EventDedupeStore {
  private records: Record<string, "pending" | "sent"> = {};
  private file: string;
  private maxRecords: number;
  constructor(file: string, maxRecords = 2000) {
    this.file = file;
    this.maxRecords = maxRecords;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        this.records = Object.fromEntries(Object.entries(parsed).filter(([key, value]) =>
          key.length <= 200 && (value === "pending" || value === "sent")).slice(-maxRecords)) as Record<string, "pending" | "sent">;
      }
    } catch {}
  }
  status(key: string) { return this.records[key] || null; }
  pendingKeys() { return Object.entries(this.records).filter(([, status]) => status === "pending").map(([key]) => key); }
  set(key: string, status: "pending" | "sent") {
    this.records[key] = status;
    const entries = Object.entries(this.records).slice(-this.maxRecords);
    this.records = Object.fromEntries(entries);
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = this.file + "." + process.pid + ".tmp";
    try {
      fs.writeFileSync(temp, JSON.stringify(this.records), { mode: 0o600 });
      fs.renameSync(temp, this.file);
    } catch (error) {
      try { fs.rmSync(temp, { force: true }); } catch {}
      throw error;
    }
  }
}

export function createEventTriggerServer(options: {
  triggers: EventTrigger[];
  dedupeFile: string;
  submitTask: (task: { kind: "code"; title: string; instructions: Record<string, unknown> }) => Promise<unknown>;
  host?: string;
  port?: number;
  now?: () => number;
}): { server: Server; listen: () => Server } {
  const triggers = new Map(options.triggers.filter(item => item.enabled !== false).map(item => [item.id, item]));
  const dedupe = new EventDedupeStore(options.dedupeFile);
  const inFlight = new Set<string>();
  const rateBuckets = new Map<string, number[]>();
  const submit = async (trigger: EventTrigger, eventId: string, key: string) => {
    if (inFlight.has(key)) return { duplicate: true, pending: true };
    inFlight.add(key);
    try {
      dedupe.set(key, "pending");
      const task = await options.submitTask({
        kind: "code",
        title: trigger.title,
        instructions: { goal: trigger.goal, actions: [], target: "pc", forceApproval: true, eventTriggerId: trigger.id, eventId },
      });
      dedupe.set(key, "sent");
      return { task, duplicate: false };
    } finally { inFlight.delete(key); }
  };
  const replayPending = async () => {
    for (const key of dedupe.pendingKeys()) {
      const separator = key.indexOf(":");
      if (separator < 1) continue;
      const trigger = triggers.get(key.slice(0, separator));
      const eventId = key.slice(separator + 1);
      if (!trigger) continue;
      try { await submit(trigger, eventId, key); } catch {}
    }
  };
  const server = createServer((request, response) => {
    void (async () => {
      const url = new URL(request.url || "/", "http://localhost");
      const match = /^\/events\/([a-z0-9_-]{3,64})$/i.exec(url.pathname);
      if (request.method !== "POST" || !match) {
        response.writeHead(404).end();
        return;
      }
      const trigger = triggers.get(match[1]);
      if (!trigger) {
        response.writeHead(404).end();
        return;
      }
      let rawBody = "";
      for await (const chunk of request) {
        rawBody += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
        if (Buffer.byteLength(rawBody, "utf8") > 8192) {
          response.writeHead(413).end();
          return;
        }
      }
      const timestamp = String(request.headers["x-miradge-timestamp"] || "");
      const signature = String(request.headers["x-miradge-signature"] || "");
      const eventId = String(request.headers["x-miradge-event-id"] || "");
      const nowMs = options.now?.() ?? Date.now();
      if (!/^[A-Za-z0-9._:-]{1,128}$/.test(eventId) ||
        !verifySignedEvent(rawBody, timestamp, signature, trigger.secret, nowMs)) {
        response.writeHead(401).end(JSON.stringify({ error: "Invalid event signature or timestamp." }));
        return;
      }
      let payload: unknown;
      try { payload = JSON.parse(rawBody); } catch {
        response.writeHead(400).end(JSON.stringify({ error: "Invalid event JSON." }));
        return;
      }
      const recentEvents = (rateBuckets.get(trigger.id) || []).filter(time => nowMs - time < 60_000);
      if (recentEvents.length >= 60) {
        response.writeHead(429, { "Retry-After": "60" }).end();
        return;
      }
      recentEvents.push(nowMs);
      rateBuckets.set(trigger.id, recentEvents);
      const eventType = payload && typeof payload === "object" && !Array.isArray(payload)
        ? String((payload as Record<string, unknown>).type || (payload as Record<string, unknown>).eventType || "")
        : "";
      if (eventType !== trigger.eventType) {
        response.writeHead(422).end(JSON.stringify({ error: "Event type does not match this trigger." }));
        return;
      }

      const key = trigger.id + ":" + eventId;
      if (dedupe.status(key) === "sent") {
        response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true, duplicate: true }));
        return;
      }
      try {
        // Pending records are replayed on startup; the API deduplicates by trigger/event ID.
        const delivered = await submit(trigger, eventId, key);
        response.writeHead(delivered.duplicate ? 202 : 202, { "Content-Type": "application/json" })
          .end(JSON.stringify({ ok: true, approvalRequired: true, ...(delivered.duplicate ? { duplicate: true, pending: true } : { task: delivered.task }) }));
      } catch (error) {
        response.writeHead(503, { "Content-Type": "application/json", "Retry-After": "30" })
          .end(JSON.stringify({ error: String(error instanceof Error ? error.message : error).slice(0, 200) }));
      }
    })().catch(() => {
      if (!response.headersSent) response.writeHead(500).end();
      else response.end();
    });
  });
  return {
    server,
    listen: () => { void replayPending(); return server.listen(options.port ?? 8081, options.host ?? "127.0.0.1"); },
  };
}
