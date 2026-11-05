const http = require("node:http");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const [nodeExe, loaderUrl, entry] = process.argv.slice(2);
if (!nodeExe || !loaderUrl || !entry) throw new Error("Pass the bundled node.exe, TSX loader URL, and agent entry path.");
const agentPackage = JSON.parse(fs.readFileSync(path.join(path.dirname(entry), "..", "package.json"), "utf8"));
if (agentPackage.type !== "module") throw new Error("Bundled local agent package must preserve type=module.");

const token = "CI-LOCAL-AGENT-AUTH-SMOKE-TOKEN";
let authenticatedRequest = false;
const server = http.createServer((request, response) => {
  if (request.url?.startsWith("/api/agent/tasks") && request.headers.authorization === "Bearer " + token) {
    authenticatedRequest = true;
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ tasks: [] }));
    return;
  }
  response.writeHead(401, { "content-type": "application/json" });
  response.end(JSON.stringify({ error: "Unauthorized" }));
});

function closeServer() {
  return new Promise(resolve => server.close(() => resolve()));
}

server.listen(0, "127.0.0.1", () => {
  const address = server.address();
  const env = {
    ...process.env,
    MIRADGE_URL: "http://127.0.0.1:" + address.port,
    MIRADGE_SESSION_TOKEN: token,
    MIRADGE_AGENT_POLL_MS: "1000"
  };
  const agent = spawn(nodeExe, ["--import", loaderUrl, entry], {
    cwd: require("node:path").dirname(entry),
    env,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"]
  });
  let output = "";
  let errors = "";
  let finished = false;
  const finish = async (error) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    if (!agent.killed) agent.kill();
    await closeServer();
    if (error) {
      process.stderr.write(error.message + "\n" + output + "\n" + errors);
      process.exitCode = 1;
    } else {
      process.stdout.write("MIRADGE_AGENT_AUTH_SMOKE_OK: bundled agent sent the exact bearer token and received an authenticated queue response.\n");
    }
  };
  agent.stdout.on("data", chunk => {
    output += String(chunk);
    if (output.includes("MIRADGE_AGENT_STATUS:connected")) {
      if (authenticatedRequest) void finish();
      else void finish(new Error("Agent reported connected without an authenticated mock request."));
    }
  });
  agent.stderr.on("data", chunk => { errors += String(chunk).slice(0, 5000); });
  agent.on("error", error => { void finish(error); });
  agent.on("exit", code => {
    if (!finished) void finish(new Error("Bundled agent exited before authenticating (code " + code + ")."));
  });
  const timer = setTimeout(() => finish(new Error("Bundled agent did not authenticate within 15 seconds.")), 15_000);
});
