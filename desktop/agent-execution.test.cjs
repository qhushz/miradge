"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createExecutionLedger } = require("./execution-ledger.cjs");
const { createExecutionEngine, validatePlan } = require("./agent-execution.cjs");
const { RISK } = require("./agent-brain.cjs");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "miradge-exec-"));

test("ledger is append-only, reloadable, redacts secrets and detects tampering", () => {
  const file = path.join(tmp(), "trace.jsonl");
  const ledger = createExecutionLedger({ file, now: () => 123 });
  ledger.startRun("Open site; password=supersecret", "voice");
  ledger.record("step.executed", { apiKey: "sk-verylongsecretvalue", tool: "open_app" });
  ledger.endRun({ ok: false, reply: "Stopped." });
  assert.equal(ledger.verify().ok, true);
  const raw = fs.readFileSync(file, "utf8");
  assert.ok(!raw.includes("supersecret"));
  assert.ok(!raw.includes("sk-verylongsecretvalue"));
  assert.equal(createExecutionLedger({ file }).verify().records, 3);
  fs.appendFileSync(file, '{"seq":999,"tampered":true}\n');
  const broken = createExecutionLedger({ file });
  assert.equal(broken.verify().ok, false);
  assert.throws(() => broken.record("should.not.append"), /integrity check failed/);
});

test("validates dependencies and rejects cycles and unknown tools", () => {
  const tools = { read: { risk: RISK.READ, execute: async () => "ok" } };
  const plan = { summary: "read twice", steps: [{ id: "first", tool: "read", args: {} }, { id: "second", tool: "read", args: {}, dependsOn: ["first"] }] };
  assert.equal(validatePlan(plan, tools).length, 2);
  assert.throws(() => validatePlan({ summary: "bad", steps: [{ id: "a", tool: "missing", args: {} }] }, tools), /Unavailable/);
  assert.throws(() => validatePlan({ summary: "cycle", steps: [{ id: "a", tool: "read", args: {}, dependsOn: ["b"] }, { id: "b", tool: "read", args: {}, dependsOn: ["a"] }] }, tools), /cycle/);
});

test("runs independent reads concurrently and dependent steps only after prerequisites", async () => {
  let active = 0, peak = 0;
  const order = [];
  const tools = {
    read_a: { risk: RISK.READ, execute: async () => { active++; peak=Math.max(peak,active); await new Promise(r=>setTimeout(r,20)); active--; order.push("a"); return "A"; }, verify: async () => true },
    read_b: { risk: RISK.READ, execute: async () => { active++; peak=Math.max(peak,active); await new Promise(r=>setTimeout(r,20)); active--; order.push("b"); return "B"; }, verify: async () => true },
    read_c: { risk: RISK.READ, validate: async () => { assert.ok(order.includes("a") && order.includes("b")); return {}; }, execute: async () => "C", verify: async () => true }
  };
  const engine = createExecutionEngine({ tools, maxParallelReads: 2 });
  const result = await engine.run({ summary: "parallel checks", steps: [{ id:"a",tool:"read_a",args:{} },{ id:"b",tool:"read_b",args:{} },{ id:"c",tool:"read_c",args:{},dependsOn:["a","b"] }] });
  assert.equal(peak,2);
  assert.deepEqual(order.slice(0,2).sort(),["a","b"]);
  assert.equal(result.ok,true);
  assert.equal(result.verified,true);
});

test("write actions require approval; guide and dry-run block side effects", async () => {
  let ran=0, asked=0;
  const tools = {
    write: { risk:RISK.WRITE, execute:async()=>{ran++;return "done";}, verify:async()=>true },
    open_tab: { risk:RISK.READ, changesState:true, execute:async()=>{ran++;return "opened";} }
  };
  const plan={summary:"change something",steps:[{id:"write",tool:"write",args:{} }]};
  const engine=createExecutionEngine({tools,requestApproval:async()=>{asked++;return true;}});
  assert.equal((await engine.run(plan,{mode:"drive"})).ok,true);
  assert.equal(asked,1);
  assert.equal((await engine.run(plan,{mode:"guide"})).steps[0].status,"guided");
  assert.equal((await engine.run({summary:"open",steps:[{id:"open",tool:"open_tab",args:{}}]},{mode:"dry-run"})).steps[0].status,"preview");
  assert.equal(ran,1);
});

test("unverified actions never count as verified success", async () => {
  const engine=createExecutionEngine({tools:{click:{risk:RISK.READ,changesState:true,execute:async()=>"clicked"}}});
  const result=await engine.run({summary:"click",steps:[{id:"click",tool:"click",args:{}}]});
  assert.equal(result.ok,false);
  assert.equal(result.unverified,1);
  assert.equal(result.steps[0].status,"unverified");
});

test("cancellation releases held input and prevents subsequent steps", async () => {
  let released=0, ran=0;
  const controller=new AbortController();
  const engine=createExecutionEngine({tools:{wait:{risk:RISK.READ,execute:async(_a,{signal})=>{await new Promise((resolve,reject)=>{signal.addEventListener("abort",()=>reject(new Error("aborted")),{once:true});});}},later:{risk:RISK.READ,execute:async()=>{ran++;}}},releaseAll:async()=>{released++;}});
  const run=engine.run({summary:"cancel",steps:[{id:"wait",tool:"wait",args:{}},{id:"later",tool:"later",args:{},dependsOn:["wait"]}]},{signal:controller.signal});
  setTimeout(()=>controller.abort(new Error("user takeover")),10);
  const result=await run;
  assert.equal(result.cancelled,true);
  assert.equal(released,1);
  assert.equal(ran,0);
});


test("ledger detects a removed tail while the current process still knows the previous head", () => {
  const file = path.join(tmp(), "live-trace.jsonl");
  const ledger = createExecutionLedger({ file });
  ledger.startRun("task");
  ledger.record("step.executed", { tool: "read" });
  ledger.endRun({ ok: true });
  const lines = fs.readFileSync(file, "utf8").trim().split("\n");
  fs.writeFileSync(file, lines.slice(0, -1).join("\n") + "\n");
  assert.equal(ledger.verify().ok, false);
});


test("scheduler runs ready independent reads before a write without parallelizing the write", async () => {
  const order = [];
  const tools = {
    write: { risk: RISK.WRITE, execute: async () => { order.push("write"); return "changed"; }, verify: async () => true },
    read_a: { risk: RISK.READ, execute: async () => { order.push("read_a"); return "a"; } },
    read_b: { risk: RISK.READ, execute: async () => { order.push("read_b"); return "b"; } }
  };
  const engine = createExecutionEngine({ tools, requestApproval: async () => true });
  const result = await engine.run({ summary: "parallel reads then write", steps: [
    { id: "write", tool: "write", args: {} },
    { id: "read_a", tool: "read_a", args: {} },
    { id: "read_b", tool: "read_b", args: {} }
  ] });
  assert.deepEqual(order.slice(0, 2).sort(), ["read_a", "read_b"]);
  assert.equal(order[2], "write");
  assert.equal(result.ok, true);
});


test("engine stops later steps when the audit ledger fails during execution", async () => {
  const ran = [];
  const ledger = { record: event => { if (event === "execution.step.executed") throw new Error("disk full"); } };
  const tools = {
    first: { risk: RISK.READ, execute: async () => { ran.push("first"); return "read"; } },
    second: { risk: RISK.READ, execute: async () => { ran.push("second"); return "read"; } }
  };
  const engine = createExecutionEngine({ tools, ledger });
  const result = await engine.run({ summary: "stop on audit failure", steps: [
    { id: "first", tool: "first", args: {} },
    { id: "second", tool: "second", args: {}, dependsOn: ["first"] }
  ] });
  assert.deepEqual(ran, ["first"]);
  assert.equal(result.ok, false);
  assert.equal(result.steps[0].status, "unverified");
  assert.equal(result.steps[1].status, "blocked");
  assert.match(result.ledgerError, /disk full/);
});


test("dependent actions are blocked when a prerequisite side effect is unverified", async () => {
  const ran = [];
  const tools = {
    click: { risk: RISK.READ, changesState: true, execute: async () => { ran.push("click"); return "clicked"; } },
    submit: { risk: RISK.WRITE, execute: async () => { ran.push("submit"); return "submitted"; }, verify: async () => true }
  };
  const engine = createExecutionEngine({ tools, requestApproval: async () => true });
  const result = await engine.run({ summary: "do not chain from uncertain state", steps: [
    { id: "click", tool: "click", args: {} },
    { id: "submit", tool: "submit", args: {}, dependsOn: ["click"] }
  ] });
  assert.deepEqual(ran, ["click"]);
  assert.equal(result.ok, false);
  assert.equal(result.unverified, 1);
  assert.equal(result.steps.find(step => step.id === "submit").status, "blocked");
});


test("step deadline aborts the tool signal so cooperative actions can stop", async () => {
  let observedAbort = false;
  const engine = createExecutionEngine({
    stepTimeoutMs: 15,
    tools: {
      wait: {
        risk: RISK.READ,
        execute: async (_args, { signal }) => new Promise((resolve, reject) => {
          signal.addEventListener("abort", () => {
            observedAbort = true;
            reject(signal.reason || new Error("aborted"));
          }, { once: true });
        })
      }
    }
  });
  const result = await engine.run({
    summary: "stop a timed-out operation",
    steps: [{ id: "wait", tool: "wait", args: {} }]
  });
  assert.equal(observedAbort, true);
  assert.equal(result.ok, false);
  assert.equal(result.steps[0].status, "failed");
});
