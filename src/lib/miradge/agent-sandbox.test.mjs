import test from "node:test";
import assert from "node:assert/strict";
import { runSandboxedTool } from "../../../agent/src/sandbox.ts";

test("sandbox runs fixed commands with no network, no capabilities, and bounded resources", async () => {
  let captured;
  const fakeSpawn = (command, args, options) => {
    captured = { command, args, options };
    const handlers = {};
    const stream = { on(name, fn) { handlers[name] = fn; return this; } };
    const child = {
      stdout: stream, stderr: stream,
      on(name, fn) { handlers[name] = fn; if (name === "close") queueMicrotask(() => fn(0)); return this; },
      kill() {},
    };
    return child;
  };
  const result = await runSandboxedTool({ workspace: "/tmp/miradge-workspace", tool: "npm_test", spawnProcess: fakeSpawn });
  assert.equal(result.code, 0);
  assert.equal(captured.command, "docker");
  assert.ok(captured.args.includes("--network") && captured.args.includes("none"));
  assert.ok(captured.args.includes("--read-only"));
  assert.ok(captured.args.includes("--init") && captured.args.includes("--name"));
  assert.ok(captured.args.includes("--cap-drop") && captured.args.includes("ALL"));
  assert.ok(captured.args.includes("--security-opt") && captured.args.includes("no-new-privileges"));
  assert.ok(captured.args.includes("--memory") && captured.args.includes("1g"));
  assert.ok(captured.args.includes("--pids-limit") && captured.args.includes("128"));
  assert.ok(captured.args.includes("npm") && captured.args.includes("test"));
  assert.equal(captured.options.shell, false);
  assert.equal(Object.hasOwn(captured.options.env, "OPENAI_API_KEY"), false);
});

test("sandbox rejects arbitrary commands, unsafe image names, and malformed limits", async () => {
  await assert.rejects(() => runSandboxedTool({ workspace: "/tmp/w", tool: "shell" }), /Unsupported sandbox tool/);
  await assert.rejects(() => runSandboxedTool({ workspace: "/tmp/w", tool: "node_test", image: "bad image" }), /image name/);
  await assert.rejects(() => runSandboxedTool({ workspace: "/tmp/w", tool: "node_test", memory: "unlimited" }), /memory limit/);
});
