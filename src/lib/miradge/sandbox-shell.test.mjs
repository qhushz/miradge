import test from "node:test";
import assert from "node:assert/strict";
import { Shell, normalize } from "./sandbox-shell.ts";

const runner = {
  python: async ({ fs, file, code }) => ({ output: "py:" + (code ?? file), files: { ...fs, "/home/user/out.txt": "made by python" } }),
  javascript: async ({ code }) => ({ output: "js:" + code }),
  pip: async (p) => "installed " + p.join(","),
};
const sh = () => new Shell({}, runner);

test("files, directories and redirection", async () => {
  const s = sh();
  await s.exec("mkdir proj");
  await s.exec('echo "hello world" > proj/a.txt');
  await s.exec("echo second >> proj/a.txt");
  assert.equal(await s.exec("cat proj/a.txt"), "hello world\nsecond\n");
  assert.equal(await s.exec("ls proj"), "a.txt");
  assert.equal(await s.exec("ls"), "proj/");
  await s.exec("cd proj");
  assert.equal(await s.exec("pwd"), "/home/user/proj");
  assert.equal(await s.exec("wc -l a.txt"), "2");
});

test("pipes, grep, head, sort", async () => {
  const s = sh();
  await s.exec('echo "b\na\nc" > l.txt');
  assert.equal(await s.exec("cat l.txt | sort"), "a\nb\nc");
  assert.equal(await s.exec("cat l.txt | grep a"), "a");
  assert.equal(await s.exec("grep -n c l.txt"), "3:c");
  assert.equal(await s.exec("cat l.txt | head -n 1"), "b");
});

test("cp, mv, rm and error messages", async () => {
  const s = sh();
  await s.exec("echo x > a.txt"); await s.exec("cp a.txt b.txt"); await s.exec("mv b.txt c.txt");
  assert.equal(await s.exec("ls"), "a.txt  c.txt");
  await s.exec("rm a.txt");
  assert.match(await s.exec("cat a.txt"), /No such file/);
  assert.match(await s.exec("nope"), /command not found/);
  assert.match(await s.exec("rm /"), /No such file|directory/);
});

test("python/node/pip go through the runner and python can create files", async () => {
  const s = sh();
  assert.equal(await s.exec('python -c "print(1)"'), "py:print(1)");
  assert.equal(await s.exec("cat out.txt"), "made by python\n".replace("\n", ""));
  assert.equal(await s.exec('node -c "1+1"'), "js:1+1");
  assert.equal(await s.exec("pip install numpy"), "installed numpy");
});

test("paths cannot escape and limits hold", async () => {
  assert.equal(normalize("/home/user", "../../../etc"), "/etc");
  const s = sh();
  assert.match(await s.exec("cat ../../../../../etc/passwd"), /No such file/);
  const big = "x".repeat(2_100_000);
  assert.match(await new Shell({ "/a": big.slice(0, 1_900_000) }, runner).exec('echo ' + big.slice(0, 200_001) + ' > /b'), /full/);
});
