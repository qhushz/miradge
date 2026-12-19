import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";

export type SandboxTool = "npm_test" | "node_test";
export type SandboxResult = { code: number | null; stdout: string; stderr: string };

export type SandboxOptions = {
  workspace: string;
  tool: SandboxTool;
  image?: string;
  timeoutMs?: number;
  memory?: string;
  cpus?: string;
  pidsLimit?: number;
  spawnProcess?: typeof spawn;
};

/**
 * Execute only fixed test commands in a disposable, network-isolated container.
 * The host workspace is the sole writable mount; host environment variables are
 * never forwarded. The Docker daemon must be separately protected by its operator.
 */
export async function runSandboxedTool(options: SandboxOptions): Promise<SandboxResult> {
  const root = path.resolve(options.workspace);
  if (!path.isAbsolute(root) || root.includes(",") || root.includes("\n")) {
    throw new Error("Sandbox workspace path is invalid.");
  }
  if (options.tool !== "npm_test" && options.tool !== "node_test") {
    throw new Error("Unsupported sandbox tool.");
  }
  const image = options.image || process.env.MIRADGE_SANDBOX_IMAGE || "node:24-bookworm-slim";
  if (!/^[a-z0-9][a-z0-9._/:@-]{1,180}$/i.test(image)) throw new Error("Sandbox image name is invalid.");
  const timeoutMs = Math.max(1000, Math.min(10 * 60_000, options.timeoutMs ?? 120_000));
  const memory = options.memory || "1g";
  if (!/^\d+(?:m|g)$/i.test(memory)) throw new Error("Sandbox memory limit is invalid.");
  const cpus = options.cpus || "2";
  if (!/^\d+(?:\.\d+)?$/.test(cpus)) throw new Error("Sandbox CPU limit is invalid.");
  const pidsLimit = Math.max(16, Math.min(512, Math.floor(options.pidsLimit ?? 128)));
  const command = options.tool === "npm_test" ? ["npm", "test"] : ["node", "--test"];
  const containerName = "miradge-test-" + randomUUID();
  const args = [
    "run", "--rm", "--init", "--name", containerName,
    "--network", "none",
    "--read-only",
    "--cap-drop", "ALL",
    "--security-opt", "no-new-privileges",
    "--pids-limit", String(pidsLimit),
    "--memory", memory,
    "--cpus", cpus,
    "--user", "0:0",
    "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=128m",
    "--tmpfs", "/root:rw,noexec,nosuid,nodev,size=64m",
    "--workdir", "/workspace",
    "--mount", "type=bind,src=" + root + ",dst=/workspace,rw",
    image,
    ...command,
  ];
  const spawnProcess = options.spawnProcess || spawn;
  return new Promise((resolve, reject) => {
    const child = spawnProcess("docker", args, {
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH || "",
        DOCKER_HOST: process.env.DOCKER_HOST || "",
        DOCKER_TLS_VERIFY: process.env.DOCKER_TLS_VERIFY || "",
        DOCKER_CERT_PATH: process.env.DOCKER_CERT_PATH || "",
      },
    });
    let stdout = "", stderr = "", settled = false;
    const finish = (fn: (value: any) => void, value: any) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const timer = setTimeout(() => {
      try { child.kill("SIGKILL"); } catch {}
      try {
        const cleanup = spawnProcess("docker", ["kill", containerName], { shell: false, windowsHide: true, stdio: "ignore", env: {
          PATH: process.env.PATH || "", DOCKER_HOST: process.env.DOCKER_HOST || "",
          DOCKER_TLS_VERIFY: process.env.DOCKER_TLS_VERIFY || "", DOCKER_CERT_PATH: process.env.DOCKER_CERT_PATH || "",
        } });
        cleanup.on("error", () => {});
      } catch {}
      finish(reject, new Error("Sandboxed test command timed out."));
    }, timeoutMs);
    child.stdout?.on("data", chunk => {
      stdout += String(chunk);
      if (stdout.length > 30_000) stdout = stdout.slice(-30_000);
    });
    child.stderr?.on("data", chunk => {
      stderr += String(chunk);
      if (stderr.length > 30_000) stderr = stderr.slice(-30_000);
    });
    child.on("error", error => finish(reject, error));
    child.on("close", code => finish(resolve, { code, stdout, stderr }));
  });
}
