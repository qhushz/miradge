"use strict";
// electron-builder afterPack hook: switches off the Electron features that make a shipped app easy to pick apart.
// - RunAsNode: stops the MIRADGE.exe being used as a plain Node.js shell (ELECTRON_RUN_AS_NODE).
// - NodeOptions env var / --inspect: stops attaching a debugger or injecting code via environment or flags.
// - OnlyLoadAppFromAsar: the app only loads code from its own package, not a replacement folder next to it.
const path = require("node:path");

const WANTED = (FuseV1Options) => ({
  [FuseV1Options.RunAsNode]: false,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.EnableNodeCliInspectArguments]: false,
  [FuseV1Options.OnlyLoadAppFromAsar]: true
});

async function applyFuses(exePath) {
  const { flipFuses, FuseVersion, FuseV1Options } = require("@electron/fuses");
  await flipFuses(exePath, { version: FuseVersion.V1, resetAdHocDarwinSignature: false, ...WANTED(FuseV1Options) });
}

exports.default = async function afterPack(context) {
  const name = context.packager.appInfo.productFilename;
  const exe = context.electronPlatformName === "win32" ? name + ".exe" : name;
  await applyFuses(path.join(context.appOutDir, exe));
  console.log("MIRADGE hardening: Electron fuses applied to " + exe);
};
exports.applyFuses = applyFuses;
