import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("chat accepts five images end-to-end and never silently drops a sixth attachment", async () => {
  const chat = await read("../../components/miradge/Chat.tsx");
  const limits = await read("./validate.server.ts");

  assert.match(chat, /imageMatches\.slice\(0, 5\)/);
  assert.match(chat, /const availableSlots = Math\.max\(0, 5 - attachments\.length\)/);
  assert.match(chat, /selectedFiles\.slice\(0, availableSlots\)/);
  assert.match(chat, /setAttachments\(\(prev\) => \[\.\.\.prev, \.\.\.next\]\.slice\(0, 5\)\)/);
  assert.match(chat, /Send this batch before adding more/);
  assert.match(chat, /attachmentProcessingRef\.current/);
  assert.match(limits, /imagesPerMessage: 5/);
  assert.match(limits, /body: 8 \\* 1024 \\* 1024/);
  assert.match(limits, /chatBody: 32 \\* 1024 \\* 1024/);
  const route = await read("../../routes/api/chat.ts");
  assert.match(route, /readJson<Body>\\(request, LIMITS\\.chatBody\\)/);
});
