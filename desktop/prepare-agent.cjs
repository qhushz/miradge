const fs = require("node:fs");
const path = require("node:path");

const source = path.resolve(__dirname, "..", "agent", "src");
const destination = path.join(__dirname, "agent-build", "src");

if (!fs.existsSync(source)) {
  throw new Error("MIRADGE local agent source was not found at ../agent/src");
}

fs.rmSync(path.dirname(destination), { recursive: true, force: true });
fs.mkdirSync(path.dirname(destination), { recursive: true });
fs.cpSync(source, destination, { recursive: true });
console.log("Prepared bundled MIRADGE local agent.");
