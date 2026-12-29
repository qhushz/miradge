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

test("phone_send_file finds files by name inside the user folder and refuses secrets and outside paths", async () => {
  const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
  const { resolveSendTarget, filesToSend } = require("./phone-tools.cjs");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "home-"));
  fs.mkdirSync(path.join(home, "Pictures", "Trip"), { recursive: true });
  fs.mkdirSync(path.join(home, ".ssh"), { recursive: true });
  fs.writeFileSync(path.join(home, "Pictures", "Trip", "ship.jpg"), "x");
  fs.writeFileSync(path.join(home, "Pictures", "Trip", "passwords.txt"), "x");
  fs.writeFileSync(path.join(home, "Pictures", "Trip", "setup.exe"), "x");
  fs.writeFileSync(path.join(home, ".ssh", "id_rsa"), "x");
  assert.equal(resolveSendTarget("ship", home), path.join(home, "Pictures", "Trip", "ship.jpg"));
  assert.throws(() => resolveSendTarget(path.join(home, ".ssh", "id_rsa"), home), /private/);
  assert.throws(() => resolveSendTarget("/etc/passwd", home), /user folder/);
  assert.throws(() => resolveSendTarget("nothing-here", home), /could not find/);
  const sendable = filesToSend(path.join(home, "Pictures", "Trip")).map(f => path.basename(f));
  assert.ok(sendable.includes("ship.jpg") && !sendable.includes("passwords.txt"));
});
