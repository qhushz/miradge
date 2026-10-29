import path from "node:path";
import { keyboard, mouse, screen, Button, Key } from "@computer-use/nut-js";
import { z } from "zod";

const BASE_URL = process.env.MIRADGE_URL ?? "http://localhost:3000";
const SESSION_TOKEN = process.env.MIRADGE_SESSION_TOKEN;
const POLL_MS = Number(process.env.MIRADGE_AGENT_POLL_MS ?? 1500);
if (!SESSION_TOKEN) throw new Error("MIRADGE_SESSION_TOKEN is required.");

const ResearchAction = z.object({
  action: z.literal("research"),
  query: z.string().min(1).max(4000),
});

const McpAction = z.object({
  action: z.literal("mcp_call"),
  connectorId: z.string().uuid(),
  toolName: z.string().min(1).max(200),
  arguments: z.record(z.string(), z.unknown()).default({}),
});

const DesktopAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("open_app"), app: z.enum(["chrome", "notepad", "calculator", "explorer"]) }),
  z.object({ action: z.literal("type"), text: z.string().max(10000) }),
  z.object({ action: z.literal("press"), key: z.string().min(1).max(50) }),
  z.object({ action: z.literal("move"), x: z.number().min(0).max(10000), y: z.number().min(0).max(10000), targetDescription: z.string().min(1).max(200) }),
  z.object({ action: z.literal("click"), x: z.number().min(0).max(10000), y: z.number().min(0).max(10000) }),
  z.object({ action: z.literal("screenshot") }),
]);

const ShellAction = z.object({
  action: z.literal("shell"),
  command: z.string().min(1).max(12000),
  cwd: z.string().max(1000).optional(),
});

type Task = {
  id:string;
  kind:"desktop"|"code";
  status:string;
  title:string;
  instructions:{actions?:unknown[];goal?:string};
  result?:{observations?:string[];pendingActions?:unknown[];summary?:string;stepCount?:number}|null;
  created_at?: string;
};

async function api(path:string, init:RequestInit={}) {
  const headers = new Headers(init.headers);
  headers.set("Authorization", "Bearer " + SESSION_TOKEN);
  headers.set("Content-Type", "application/json");
  const response = await fetch(BASE_URL + path, { ...init, headers });
  if (!response.ok) throw new Error("MIRADGE API " + response.status);
  return response.json();
}

async function updateTask(taskId:string,status:string,extra:Record<string,unknown>={}) {
  await api("/api/agent/tasks",{method:"PATCH",body:JSON.stringify({taskId,status,...extra})});
}

function desktopKeys(input:string):Key[] {
  const aliases:Record<string,Key>={
    ENTER:Key.Enter,RETURN:Key.Enter,TAB:Key.Tab,ESC:Key.Escape,ESCAPE:Key.Escape,
    BACKSPACE:Key.Backspace,DELETE:Key.Delete,SPACE:Key.Space,
    CTRL:Key.LeftControl,CONTROL:Key.LeftControl,ALT:Key.LeftAlt,SHIFT:Key.LeftShift,
    CMD:Key.LeftSuper,COMMAND:Key.LeftSuper,WIN:Key.LeftSuper,WINDOWS:Key.LeftSuper,
    LEFT:Key.Left,RIGHT:Key.Right,UP:Key.Up,DOWN:Key.Down,
    HOME:Key.Home,END:Key.End,PAGEUP:Key.PageUp,PAGEDOWN:Key.PageDown,
  };
  const names=input.split("+").map((part)=>part.trim().toUpperCase());
  if(!names.length || names.length>4 || names.some((name)=>!name)) throw new Error("Use a supported key or shortcut such as CTRL+L.");
  const keys=names.map((name)=>aliases[name]??(Key as unknown as Record<string,Key>)[name]);
  if(keys.some((key)=>key===undefined)) throw new Error("Unsupported desktop key or shortcut: "+input);
  return keys;
}

async function moveCursor(x:number,y:number) {
  const [width,height]=await Promise.all([screen.width(),screen.height()]);
  if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||y<0||x>=width||y>=height) {
    throw new Error("Cursor coordinates are outside the current screen.");
  }
  await mouse.setPosition({x,y});
}

const CODE_WORKSPACE = path.resolve(process.env.MIRADGE_CODE_WORKSPACE || process.cwd());

function safeCodeCwd(requested?: string): string {
  const candidate = path.resolve(CODE_WORKSPACE, requested || ".");
  const root = CODE_WORKSPACE.endsWith(path.sep) ? CODE_WORKSPACE : CODE_WORKSPACE + path.sep;
  if (candidate !== CODE_WORKSPACE && !candidate.startsWith(root)) {
    throw new Error("Code task cwd must remain inside MIRADGE_CODE_WORKSPACE.");
  }
  return candidate;
}

const codeObservations = new Map<string, string[]>();

async function runCode(task:Task) {
  const observations = codeObservations.get(task.id) ?? [...(task.result?.observations ?? [])];
  codeObservations.set(task.id, observations);

  const goal = task.instructions.goal?.trim() || task.title;
  const maxSteps = 24;
  const startingStep = Number(task.result?.stepCount ?? 0);

  for (let stepNumber = startingStep; stepNumber < maxSteps; stepNumber += 1) {
    const response = await api("/api/agent/step", {
      method: "POST",
      body: JSON.stringify({
        taskId: task.id,
        goal,
        observations: observations.slice(-12),
      }),
    });

    const step = response.step as {
      done?: boolean;
      summary?: string;
      requiresApproval?: boolean;
      actions?: unknown[];
    };

    if (step.summary) observations.push(`STEP ${stepNumber + 1}: ${step.summary}`);

    const actions = Array.isArray(step.actions) ? step.actions : [];

    if (step.requiresApproval) {
      // /api/agent/step already persisted awaiting_user_approval and the exact
      // pending action. Do not attempt a second, invalid state transition here.
      return;
    }

    if (actions.length === 0 && step.done) {
      // The step endpoint has already marked this task completed.
      return;
    }

    const parsed = actions.map((action) => ShellAction.parse(action));

    for (const action of parsed) {
      const cp = await import("node:child_process");
      const isWindows = process.platform === "win32";
      const command = isWindows ? "cmd.exe" : "bash";
      const args = isWindows ? ["/d", "/s", "/c", action.command] : ["-lc", action.command];

      const result = await new Promise<{code:number|null;stdout:string;stderr:string}>((resolve, reject) => {
        const child = cp.spawn(command, args, {
          cwd: safeCodeCwd(action.cwd),
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
        });
        let stdout = "";
        let stderr = "";
        const timer = setTimeout(() => {
          child.kill();
          reject(new Error("shell command timed out after 60 seconds"));
        }, 60000);
        child.stdout.on("data", (chunk) => { stdout += String(chunk); });
        child.stderr.on("data", (chunk) => { stderr += String(chunk); });
        child.on("error", (error) => {
          clearTimeout(timer);
          reject(error);
        });
        child.on("close", (code) => {
          clearTimeout(timer);
          resolve({ code, stdout: stdout.slice(0, 30000), stderr: stderr.slice(0, 30000) });
        });
      });

      observations.push(
        `COMMAND: ${action.command}\nEXIT: ${result.code ?? "unknown"}\nSTDOUT:\n${result.stdout}\nSTDERR:\n${result.stderr}`,
      );
    }
  }

  throw new Error(`MIRADGE CODE stopped after ${maxSteps} execution steps without reaching a verified result.`);
}

async function runResearch(query: string) {
  const start = await api("/api/research", {
    method: "POST",
    body: JSON.stringify({ action: "start", query }),
  });

  if (start.status === "completed" && start.report) {
    return {
      status: "completed",
      report: String(start.report).slice(0, 30000),
      sourcesFound: Number(start.sourcesFound ?? 0),
    };
  }

  const interactionId = typeof start.interactionId === "string" ? start.interactionId : "";
  if (!interactionId) throw new Error("Deep Research could not be started.");

  const deadline = Date.now() + 4 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 5000));
    const status = await api(
      "/api/research",
      {
        method: "POST",
        body: JSON.stringify({ action: "status", interactionId }),
      },
    );
    if (status.status === "completed" && status.report) {
      return {
        status: "completed",
        report: String(status.report).slice(0, 30000),
        sourcesFound: Number(status.sourcesFound ?? 0),
      };
    }
    if (status.status === "failed" || status.status === "cancelled" || status.status === "incomplete") {
      throw new Error("Deep Research did not complete.");
    }
  }

  throw new Error("Deep Research timed out.");
}

async function runMcp(action: z.infer<typeof McpAction>) {
  const body = await api("/api/mcp", {
    method: "POST",
    body: JSON.stringify({
      action: "call_tool",
      id: action.connectorId,
      toolName: action.toolName,
      arguments: action.arguments,
    }),
  });
  return body;
}

async function runDesktop(actions:unknown[]) {
  const parsed=actions.map((a)=>DesktopAction.parse(a));
  const results:unknown[]=[];
  for(const action of parsed) {
    switch(action.action) {
      case "open_app": {
        const cp=await import("node:child_process");
        const commands:Record<string,{command:string,args:string[]}>= {
          chrome:process.platform==="win32"?{command:"cmd.exe",args:["/c","start","","chrome"]}:{command:"open",args:["-a","Google Chrome"]},
          notepad:process.platform==="win32"?{command:"notepad.exe",args:[]}:{command:"open",args:["-a","TextEdit"]},
          calculator:process.platform==="win32"?{command:"calc.exe",args:[]}:{command:"open",args:["-a","Calculator"]},
          explorer:process.platform==="win32"?{command:"explorer.exe",args:[]}:{command:"open",args:["."]},
        };
        const target=commands[action.app];
        const child=cp.spawn(target.command,target.args,{detached:true,stdio:"ignore"});
        child.unref();
        results.push({action:"open_app",app:action.app});
        break;
      }
      case "type": await keyboard.type(action.text); results.push({action:"type",chars:action.text.length}); break;
      case "press": await keyboard.type(...desktopKeys(action.key)); results.push({action:"press",key:action.key}); break;
      case "move": await moveCursor(action.x,action.y); results.push({action:"move",x:action.x,y:action.y,targetDescription:action.targetDescription}); break;
      case "click": await moveCursor(action.x,action.y); await mouse.click(Button.LEFT); results.push({action:"click",x:action.x,y:action.y}); break;
      case "screenshot": results.push({action:"screenshot",data:await screen.capture().then((image)=>image.toDataURL())}); break;
    }
  }
  return results;
}


async function runIterativeDesktop(task: Task) {
  const goal = task.instructions.goal?.trim() || task.title;
  const observations = [...(task.result?.observations ?? [])];
  let screenshotData: string | undefined;
  const startingStep = Number(task.result?.stepCount ?? 0);

  for (let stepNumber = startingStep; stepNumber < 24; stepNumber += 1) {
    const body: Record<string, unknown> = {
      taskId: task.id,
      goal,
      observations: observations.slice(-12),
    };
    if (screenshotData) body.screenshotData = screenshotData;
    const response = await api("/api/agent/step", {
      method: "POST",
      body: JSON.stringify(body),
    });
    const step = response.step as {
      done?: boolean;
      summary?: string;
      requiresApproval?: boolean;
      actions?: unknown[];
    };
    const actions = Array.isArray(step.actions) ? step.actions : [];

    if (step.requiresApproval) return;
    if (step.done && actions.length === 0) return;
    if (actions.length !== 1) throw new Error("Desktop agent returned an invalid step.");

    const results = await runDesktop(actions);
    // Always observe the screen after an action, unless that action already
    // captured it. The next model decision must use post-action reality.
    if (!actions.some((action) => action && typeof action === "object" && (action as { action?: unknown }).action === "screenshot")) {
      await new Promise((resolve) => setTimeout(resolve, 650));
      results.push(...await runDesktop([{ action: "screenshot" }]));
    }
    const safeResults: unknown[] = [];
    screenshotData = undefined;
    for (const item of results as Array<Record<string, unknown>>) {
      if (item.action === "screenshot" && typeof item.data === "string") {
        const candidate = item.data;
        if (
          candidate.length <= 6 * 1024 * 1024 &&
          /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(candidate)
        ) screenshotData = candidate;
        safeResults.push({ action: "screenshot", captured: Boolean(screenshotData) });
      } else {
        safeResults.push(item);
      }
    }

    observations.push(
      "STEP " + (stepNumber + 1) + ": " + String(step.summary ?? "") +
      "\nACTION RESULT: " + JSON.stringify(safeResults),
    );
    await updateTask(task.id, "executing", {
      result: {
        summary: step.summary ?? "Desktop action executed.",
        observations: observations.slice(-20),
        pendingActions: [],
        stepCount: stepNumber + 1,
        executor: "local-agent",
      },
    });
  }
  throw new Error("Desktop agent stopped after 24 steps without verifying the goal.");
}

async function execute(task:Task) {
  await updateTask(task.id,"executing");
  try {
    if (task.kind === "code") {
      await runCode(task);
      return;
    }
    const actions=Array.isArray(task.instructions?.actions)?task.instructions.actions.slice(0, 40):[];
    if (task.kind === "desktop" && actions.length === 0 && task.instructions.goal?.trim()) {
      await runIterativeDesktop(task);
      return;
    }
    const results: unknown[] = [];
    const desktopActions: unknown[] = [];

    for (const raw of actions) {
      if (raw && typeof raw === "object" && (raw as any).action === "research") {
        const action = ResearchAction.parse(raw);
        results.push({
          action: "research",
          query: action.query,
          result: await runResearch(action.query),
        });
        continue;
      }

      if (raw && typeof raw === "object" && (raw as any).action === "mcp_call") {
        const action = McpAction.parse(raw);
        results.push({
          action: "mcp_call",
          connectorId: action.connectorId,
          toolName: action.toolName,
          result: await runMcp(action),
        });
        continue;
      }

      if (task.kind === "desktop") desktopActions.push(raw);
    }

    if (task.kind === "desktop" && desktopActions.length > 0) {
      results.push(...await runDesktop(desktopActions));
    }

    await updateTask(task.id, "completed", {
      result: { actions: results, verified: true },
    });
  } catch(error) {
    await updateTask(task.id,"failed",{error:error instanceof Error?error.message:"Agent execution failed"});
  }
}

let pollInFlight = false;

async function poll() {
  // Polling must be single-flight: computer-use tasks can take longer than
  // the interval, and overlapping polls waste requests while racing to claim.
  if (pollInFlight) return;
  pollInFlight = true;
  try {
    // Browser tasks belong exclusively to chrome-extension/service-worker.js.
    // The local process claims only desktop and code tasks to avoid racing the
    // extension and opening duplicate or unintended browser sessions.
    const [desktopData, codeData] = await Promise.all([
      api("/api/agent/tasks?status=pending&kind=desktop"),
      api("/api/agent/tasks?status=pending&kind=code"),
    ]);
    const tasks = [
      ...((desktopData.tasks ?? []) as Task[]),
      ...((codeData.tasks ?? []) as Task[]),
    ].filter((task) => task.status === "pending" && (task.kind === "desktop" || task.kind === "code"));
    if (tasks.length === 0) return;
    // Prefer the oldest pending task across both queues.
    tasks.sort((a, b) => Date.parse(a.created_at ?? "") - Date.parse(b.created_at ?? ""));
    await execute(tasks[0]);
  } finally {
    pollInFlight = false;
  }
}

console.log("MIRADGE local agent connected to "+BASE_URL);
setInterval(()=>{poll().catch((error)=>console.error("[MIRADGE agent]",error));},POLL_MS);
await poll();