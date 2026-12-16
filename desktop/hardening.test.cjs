"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

test("shipped app turns off Node mode, debugger flags and loose-code loading", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "package.json"), "utf8"));
  assert.equal(pkg.build.afterPack, "harden.cjs");
  assert.equal(pkg.build.asar, true);
  const src = fs.readFileSync(path.join(__dirname, "harden.cjs"), "utf8");
  for (const [fuse, value] of [["RunAsNode", "false"], ["EnableNodeOptionsEnvironmentVariable", "false"], ["EnableNodeCliInspectArguments", "false"], ["OnlyLoadAppFromAsar", "true"]]) {
    assert.match(src, new RegExp("FuseV1Options\\." + fuse + "\\]: " + value));
  }
  assert.ok(pkg.devDependencies["@electron/fuses"]);
});

test("packaged builds block DevTools shortcuts and the menu bar", () => {
  const main = fs.readFileSync(path.join(__dirname, "main.cjs"), "utf8");
  assert.match(main, /function lockDownInspection\(\)[\s\S]*app\.isPackaged[\s\S]*setApplicationMenu\(null\)[\s\S]*devtools-opened/);
});

test("no API keys or private keys are committed in desktop or extension code", () => {
  const bad = /(sk-[A-Za-z0-9]{24,}|AIza[0-9A-Za-z_-]{30,}|gsk_[A-Za-z0-9]{24,}|BEGIN (RSA |EC )?PRIVATE KEY)/;
  for (const dir of [__dirname, path.join(__dirname, "..", "chrome-extension")]) {
    for (const f of fs.readdirSync(dir)) {
      if (!/\.(cjs|js|mjs|html|json)$/.test(f) || /\.test\./.test(f) || f === "package-lock.json") continue;
      assert.doesNotMatch(fs.readFileSync(path.join(dir, f), "utf8"), bad, f);
    }
  }
});
