const fs = require("node:fs");
const path = require("node:path");

const agentRoot = path.resolve(__dirname, "..", "agent");
const source = path.join(agentRoot, "src");
const agentPackage = path.join(agentRoot, "package.json");
const destination = path.join(__dirname, "agent-build", "src");
const destinationRoot = path.dirname(destination);

if (!fs.existsSync(source)) {
  throw new Error("MIRADGE local agent source was not found at ../agent/src");
}
if (!fs.existsSync(agentPackage)) {
  throw new Error("MIRADGE local agent package metadata was not found at ../agent/package.json");
}
const metadata = JSON.parse(fs.readFileSync(agentPackage, "utf8"));
if (metadata.type !== "module") {
  throw new Error("MIRADGE local agent must declare type=module for top-level await.");
}

fs.rmSync(destinationRoot, { recursive: true, force: true });
fs.mkdirSync(destinationRoot, { recursive: true });
fs.cpSync(source, destination, { recursive: true });
// Keep the agent's ESM package boundary beside src/index.ts. Without this
// package.json, TSX sees the enclosing Electron app's CommonJS package scope
// and rejects the agent's top-level await when run from the installed app.
fs.copyFileSync(agentPackage, path.join(destinationRoot, "package.json"));
console.log("Prepared bundled MIRADGE local agent with its ESM package metadata.");
