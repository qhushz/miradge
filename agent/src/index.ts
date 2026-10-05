import { chromium, type Browser, type Page } from "playwright";
import path from "node:path";
import { keyboard, mouse, screen, Button, Key } from "@nut-tree/nut-js";
import { z } from "zod";

const BASE_URL = process.env.MIRADGE_URL ?? "http://localhost:3000";
const SESSION_TOKEN = process.env.MIRADGE_SESSION_TOKEN;
const POLL_MS = Number(process.env.MIRADGE_AGENT_POLL_MS ?? 1500);
if (!SESSION_TOKEN) throw new Error("MIRADGE_SESSION_TOKEN is required.");

const BrowserAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("open"), url: z.string().url() }),
  z.object({ action: z.literal("back") }),
  z.object({ action: z.literal("reload") }),
  z.object({ action: z.literal("click"), selector: z.string().min(1).max(500) }),
  z.object({ action: z.literal("type"), selector: z.string().min(1).max(500), text: z.string().max(10000) }),
  z.object({ action: z.literal("press"), key: z.string().min(1).max(50) }),
  z.object({ action: z.literal("scroll"), amount: z.number().min(-3000).max(3000) }),
  z.object({ action: z.literal("inspect") }),
  z.object({ action: z.literal("screenshot") }),
]);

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
  kind:"browser"|"desktop"|"code";
  status:string;
  title:string;
  instructions:{actions?:unknown[];goal?:string};
  result?:{observations?:string[]}|null;
};
let browser: Browser | null = null;
let page: Page | null = null;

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

async function ensureBrowser() {
  if (!browser) browser = await chromium.launch({headless:false});
  if (!page || page.isClosed()) page = await browser.newPage({viewport:{width:1440,height:900}});
  return page;
}

async function runBrowser(actions:unknown[]) {
  const current=await ensureBrowser();
  const parsed=actions.map((a)=>BrowserAction.parse(a));
  const results:unknown[]=[];
  for (const action of parsed) {
    switch(action.action) {
      case "open": await current.goto(action.url,{waitUntil:"domcontentloaded",timeout:30000}); results.push({action:"open",url:current.url(),title:await current.title()}); break;
      case "back": await current.goBack({waitUntil:"domcontentloaded",timeout:30000}).catch(()=>{}); results.push({action:"back",url:current.url()}); break;
      case "reload": await current.reload({waitUntil:"domcontentloaded",timeout:30000}); results.push({action:"reload",url:current.url()}); break;
      case "click": await current.locator(action.selector).first().click({timeout:10000}); results.push({action:"click",selector:action.selector}); break;
      case "type": await current.locator(action.selector).first().fill(action.text,{timeout:10000}); results.push({action:"type",selector:action.selector}); break;
      case "press": await current.keyboard.press(action.key); results.push({action:"press",key:action.key}); break;
      case "scroll": await current.mouse.wheel(0,action.amount); results.push({action:"scroll",amount:action.amount}); break;
      case "inspect": results.push({action:"inspect",url:current.url(),title:await current.title(),text:(await current.locator("body").innerText()).slice(0,20000)}); break;
      case "screenshot": results.push({action:"screenshot",data:await current.screenshot({type:"png"}).then((b)=>b.toString("base64"))}); break;
    }
  }
  return results;
}

function desktopKey(key:string):Key {
  const map:Record<string,Key>={ENTER:Key.Enter,TAB:Key.Tab,ESC:Key.Escape,BACKSPACE:Key.Backspace,DELETE:Key.Delete,SPACE:Key.Space,CTRL:Key.LeftControl,ALT:Key.LeftAlt,SHIFT:Key.LeftShift};
  const mapped=map[key.toUpperCase()];
  if(mapped) return mapped;
  const single=(Key as unknown as Record<string,Key>)[key.toUpperCase()];
  if(single) return single;
  throw new Error("Unsupported desktop key: "+key);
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

  for (let stepNumber = 0; stepNumber < maxSteps; stepNumber += 1) {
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
      observations.push("Waiting for user approval before the next consequential action.");
      await updateTask(task.id, "awaiting_user_approval", {
        result: {
          summary: step.summary ?? "Approval required",
          observations: observations.slice(-20),
          pendingActions: actions,
        },
      });
      return;
    }

    if (actions.length === 0 && step.done) {
      await updateTask(task.id, "completed", {
        result: {
          summary: step.summary ?? "Coding task completed.",
          observations: observations.slice(-20),
        },
      });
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
      case "press": await keyboard.type(desktopKey(action.key)); results.push({action:"press",key:action.key}); break;
      case "click": await mouse.setPosition({x:action.x,y:action.y}); await mouse.click(Button.LEFT); results.push({action:"click",x:action.x,y:action.y}); break;
      case "screenshot": results.push({action:"screenshot",data:await screen.capture().then((image)=>image.toDataURL())}); break;
    }
  }
  return results;
}

async function execute(task:Task) {
  await updateTask(task.id,"executing");
  try {
    if (task.kind === "code") {
      await runCode(task);
      return;
    }
    const actions=Array.isArray(task.instructions?.actions)?task.instructions.actions:[];
    const results: unknown[] = [];

    for (const raw of actions.slice(0, 40)) {
      if (raw && typeof raw === "object" && (raw as any).action === "research") {
        const action = ResearchAction.parse(raw);
        results.push({ action: "research", query: action.query, result: await runResearch(action.query) });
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
      results.push(raw);
    }

    const browserActions = results.filter((item: any) => item && typeof item === "object" && ["open","back","reload","click","type","press","scroll","inspect","screenshot"].includes(item.action));
    if (browserActions.length > 0 && task.kind === "browser") {
      // Backward-compatible browser execution for plans that contain browser actions.
      const browserResults = await runBrowser(browserActions);
      results.splice(0, results.length, ...browserResults);
    } else if (task.kind === "browser") {
      const browserResults = await runBrowser(actions);
      results.splice(0, results.length, ...browserResults);
    }

    if (task.kind === "desktop") {
      const desktopActions = actions;
      const desktopResults = await runDesktop(desktopActions);
      results.splice(0, results.length, ...desktopResults);
    }

    await updateTask(task.id,"completed",{result:{actions:results,verified:true}});
  } catch(error) {
    await updateTask(task.id,"failed",{error:error instanceof Error?error.message:"Agent execution failed"});
  }
}

async function poll() {
  const data=await api("/api/agent/tasks?status=pending");
  const tasks=(data.tasks ?? []) as Task[];
  if (tasks[0]) await execute(tasks[0]);
}

console.log("MIRADGE local agent connected to "+BASE_URL);
setInterval(()=>{poll().catch((error)=>console.error("[MIRADGE agent]",error));},POLL_MS);
await poll();