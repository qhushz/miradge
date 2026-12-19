const test = require("node:test"); const assert = require("node:assert/strict");
const { createPhoneTools } = require("./phone-tools.cjs");
test("phone_do sends a phone-targeted task and returns the phone's answer", async () => {
  const calls = [];
  const fetchImpl = async (url, o) => { calls.push([o.method, url, o.body]); const get = o.method === "GET";
    const body = !get ? { task: { id: "t1" } } : url.includes("taskId") ? { task: { id: "t1", status: "completed", result: { summary: "Reminder set" } } } : { devices: [{ id: "d1", name: "Redmi", platform: "android", online: true }] };
    return { ok: true, status: 200, json: async () => body }; };
  const t = createPhoneTools({ getToken: () => "tok", baseUrl: "https://x", fetchImpl, sleep: async () => {} });
  const out = await t.phone_do.execute(t.phone_do.validate({ goal: " set a reminder " }));
  assert.match(out, /Reminder set/);
  assert.match(calls[1][2], /"targetDeviceId":"d1"/);
  assert.throws(() => t.phone_do.validate({ goal: "  " }));
});
