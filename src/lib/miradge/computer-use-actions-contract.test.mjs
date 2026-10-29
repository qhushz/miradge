import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("Desktop agent exposes real cursor movement and native keyboard shortcuts", async () => {
  const runtime = await read("../../../agent/src/index.ts");
  const route = await read("../../routes/api/agent/step.ts");
  const planner = await read("../../routes/api/agent/plan.ts");
  assert.ok(runtime.includes('z.literal("move")'), "local runtime must validate move actions");
  assert.ok(runtime.includes("await mouse.setPosition({x,y})"), "move must move the real OS cursor");
  assert.ok(runtime.includes("keyboard.type(...desktopKeys(action.key))"), "desktop key actions must support key combinations");
  assert.ok(route.includes('if (name === "move" || name === "click")'), "server must validate desktop move coordinates and target context");
  assert.ok(planner.includes("CTRL+L"), "planner must know a browser address-bar shortcut");
});

test("Chrome agent can fill observed form controls without submitting them", async () => {
  const serviceWorker = await read("../../../chrome-extension/service-worker.js");
  const route = await read("../../routes/api/agent/step.ts");
  const planner = await read("../../routes/api/agent/plan.ts");
  assert.ok(serviceWorker.includes('if (action.action === "fill_form")'), "extension must execute fill_form");
  assert.ok(serviceWorker.includes("submitted:false"), "form fill and key press must not submit implicitly");
  assert.ok(serviceWorker.includes("verified:matches"), "form fill must report field-state verification without returning field values");
  assert.ok(serviceWorker.includes("el.dispatchEvent(new Event(\"change\",{bubbles:true}))"), "controlled fields must receive change events");
  assert.ok(route.includes('if (name === "fill_form")'), "server must validate fill fields");
  assert.ok(route.includes('if (!isText(type, 30)) return false'), "every field must carry its actual observed type for sensitive-field checks");
  assert.ok(planner.includes('"action":"fill_form"'), "planner must know the form-fill action");
});

test("Sensitive form fills require approval and file inputs cannot be scripted", async () => {
  const intent = await read("../../lib/miradge/agent-intent.ts");
  const serviceWorker = await read("../../../chrome-extension/service-worker.js");
  assert.ok(intent.includes('if (action === "fill_form")'), "form-fill risk checks must exist");
  assert.ok(intent.includes("api[-_ ]?key"), "API-key fields must be treated as sensitive");
  assert.ok(serviceWorker.includes('el.type === "file"'), "extension must refuse to fake a file upload");
});
