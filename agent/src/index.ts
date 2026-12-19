import path from "node:path";
import { readFile, readdir, stat, mkdir, writeFile, realpath, lstat } from "node:fs/promises";
let computerUseModule: typeof import("@computer-use/nut-js") | null = null;
async function getComputerUse() {
  if (!computerUseModule) computerUseModule = await import("@computer-use/nut-js");
  return computerUseModule;
}
import { z } from "zod";
import { runSandboxedTool } from "./sandbox.ts";
import { createEventTriggerServer, parseEventTriggers } from "./event-triggers.ts";

const BASE_URL = process.env.MIRADGE_URL ?? "http://localhost:3000";
const SESSION_TOKEN = process.env.MIRADGE_SESSION_TOKEN;
const POLL_MS = Math.max(1500, Number(process.env.MIRADGE_AGENT_POLL_MS ?? 3000));
const CLOUD_CODE_ONLY = process.env.MIRADGE_AGENT_MODE === "cloud-code";
if (CLOUD_CODE_ONLY && process.env.MIRADGE_AGENT_SANDBOX !== "docker") throw new Error("Cloud-code mode requires MIRADGE_AGENT_SANDBOX=docker.");
if (CLOUD_CODE_ONLY && !process.env.MIRADGE_CODE_WORKSPACE) throw new Error("Cloud-code mode requires a dedicated MIRADGE_CODE_WORKSPACE.");
if (!SESSION_TOKEN) throw new Error("MIRADGE_SESSION_TOKEN is required.");

const ResearchAction = z.object({
  action: z.literal("research"),
  query: z.string().min(1).max(4000),
});

const DesktopAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("open_app"), app: z.enum(["chrome", "notepad", "calculator", "explorer"]) }),
  z.object({ action: z.literal("type"), text: z.string().max(10000), targetDescription: z.string().min(1).max(200) }),
  z.object({ action: z.literal("press"), key: z.string().min(1).max(50), targetDescription: z.string().min(1).max(200) }),
  z.object({ action: z.literal("move"), x: z.number().min(0).max(10000), y: z.number().min(0).max(10000), targetDescription: z.string().min(1).max(200) }),
  z.object({ action: z.literal("click"), x: z.number().min(0).max(10000), y: z.number().min(0).max(10000), targetDescription: z.string().min(1).max(200).optional() }),
  z.object({ action: z.literal("double_click"), x: z.number().min(0).max(10000), y: z.number().min(0).max(10000), targetDescription: z.string().min(1).max(200) }),
  z.object({ action: z.literal("drag"), fromX: z.number().min(0).max(10000), fromY: z.number().min(0).max(10000), toX: z.number().min(0).max(10000), toY: z.number().min(0).max(10000), targetDescription: z.string().min(1).max(200) }),
  z.object({ action: z.literal("scroll"), amount: z.number().int().min(-40).max(40), x: z.number().min(0).max(10000).optional(), y: z.number().min(0).max(10000).optional() }),
  z.object({ action: z.literal("wait"), milliseconds: z.number().int().min(0).max(10000) }),
  z.object({ action: z.literal("list_windows") }),
  z.object({ action: z.literal("inspect_desktop"), handle: z.string().regex(/^[0-9a-f]+$/i).max(16) }),
  z.object({ action: z.literal("click_control"), handle: z.string().regex(/^[0-9a-f]+$/i).max(16), automationId: z.string().max(200).optional(), name: z.string().max(300).optional(), controlType: z.string().max(100).optional(), targetDescription: z.string().min(1).max(200) }),
  z.object({ action: z.literal("set_control_value"), handle: z.string().regex(/^[0-9a-f]+$/i).max(16), automationId: z.string().max(200).optional(), name: z.string().max(300).optional(), controlType: z.string().max(100).optional(), targetDescription: z.string().min(1).max(200), value: z.string().max(5000), isPassword: z.boolean().optional() }),
  z.object({ action: z.literal("focus_window"), handle: z.string().regex(/^[0-9a-f]+$/i).max(16) }),
  z.object({ action: z.literal("clipboard_read") }),
  z.object({ action: z.literal("clipboard_write"), text: z.string().max(20000) }),
  z.object({ action: z.literal("file_list"), path: z.string().max(1000).optional() }),
  z.object({ action: z.literal("file_read"), path: z.string().min(1).max(1000) }),
  z.object({ action: z.literal("file_write"), path: z.string().min(1).max(1000), text: z.string().max(20000) }),
  z.object({ action: z.literal("screenshot") }),
]);

const CodeAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("run_tool"), tool: z.enum(["git_status", "git_diff", "test_unit"]) }),
  z.object({ action: z.literal("delegate_team"), tasks: z.array(z.object({ id: z.string().regex(/^[a-z][a-z0-9_-]{1,39}$/i), role: z.string().min(1).max(60), goal: z.string().min(1).max(2000), dependsOn: z.array(z.string()).max(4).optional() })).min(1).max(4) }),
  z.object({ action: z.literal("workspace_list"), path: z.string().max(1000).optional() }),
  z.object({ action: z.literal("workspace_read"), path: z.string().min(1).max(1000) }),
  z.object({ action: z.literal("workspace_write"), path: z.string().min(1).max(1000), text: z.string().max(20000) }),
]);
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
  const response = await fetch(BASE_URL + path, { ...init, headers, redirect: "error" });
  if (!response.ok) {
    const retryAfter = Number(response.headers.get("retry-after") || 0);
    const payload = await response.json().catch(() => ({})) as { error?: unknown };
    const serverMessage = typeof payload.error === "string" ? payload.error.slice(0, 240) : "";
    throw Object.assign(new Error(serverMessage || "MIRADGE API " + response.status), {
      status: response.status,
      retryAfterMs: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 0,
    });
  }
  return response.json();
}

async function updateTask(taskId:string,status:string,extra:Record<string,unknown>={}) {
  await api("/api/agent/tasks",{method:"PATCH",body:JSON.stringify({taskId,status,...extra})});
}
class TaskCancelledError extends Error { constructor(){ super("Task cancelled by user."); this.name="TaskCancelledError"; } }
const cancelledTaskIds = new Set<string>();
async function assertTaskActive(taskId:string) {
  if(cancelledTaskIds.has(taskId)) throw new TaskCancelledError();
  try { await updateTask(taskId,"executing",{heartbeat:true}); }
  catch(error) { if(Number((error as {status?:number})?.status)===409){cancelledTaskIds.add(taskId);throw new TaskCancelledError();} throw error; }
}

function desktopKeys(input:string): any[] {
  const Key = computerUseModule?.Key;
  if (!Key) throw new Error("Desktop keyboard runtime is not initialized.");
  const aliases:Record<string,any>={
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
  const { screen, mouse } = await getComputerUse();
  const [width,height]=await Promise.all([screen.width(),screen.height()]);
  if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||y<0||x>=width||y>=height) {
    throw new Error("Cursor coordinates are outside the current screen.");
  }
  await mouse.setPosition({x,y});
}

async function runPowerShell(script:string): Promise<string> {
  if (process.platform !== "win32") throw new Error("This native desktop action is currently supported on Windows only.");
  const cp = await import("node:child_process");
  return new Promise((resolve,reject) => {
    const child = cp.spawn("powershell.exe",["-NoProfile","-NonInteractive","-ExecutionPolicy","Bypass","-Command",script],{windowsHide:true,stdio:["ignore","pipe","pipe"]});
    let stdout="",stderr="";
    const timer=setTimeout(()=>{child.kill();reject(new Error("Windows automation command timed out."));},10000);
    child.stdout.on("data",chunk=>{stdout+=String(chunk);if(stdout.length>50000){child.kill();}});
    child.stderr.on("data",chunk=>{stderr+=String(chunk).slice(0,4000);});
    child.on("error",error=>{clearTimeout(timer);reject(error);});
    child.on("close",code=>{clearTimeout(timer);if(code!==0)reject(new Error(stderr.trim()||"Windows automation command failed."));else resolve(stdout.trim());});
  });
}

const WINDOW_API = String.raw`$source = @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class MIRADGEWindowApi {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc callback, IntPtr extraData);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int command);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  public static string[] List() {
    var items = new List<string>();
    EnumWindows((hWnd, extra) => {
      if (IsWindowVisible(hWnd)) {
        int length = GetWindowTextLength(hWnd);
        if (length > 0) {
          var text = new StringBuilder(length + 1);
          GetWindowText(hWnd, text, text.Capacity);
          uint pid; GetWindowThreadProcessId(hWnd, out pid);
          items.Add(hWnd.ToInt64().ToString("X") + "|" + pid.ToString() + "|" + text.ToString().Replace("|", " "));
        }
      }
      return true;
    }, IntPtr.Zero);
    return items.ToArray();
  }
  public static bool Focus(string handle) {
    var hWnd = new IntPtr(Convert.ToInt64(handle, 16));
    ShowWindow(hWnd, 9);
    return SetForegroundWindow(hWnd);
  }
}
'@
Add-Type -TypeDefinition $source
`;

async function listWindows() {
  const output=await runPowerShell(WINDOW_API+"[MIRADGEWindowApi]::List() | ConvertTo-Json -Compress");
  if(!output)return [];
  const lines=JSON.parse(output);
  const values=Array.isArray(lines)?lines:[lines];
  return values.map(line=>{
    const [handle,processId,...title]=String(line).split("|");
    return {handle,processId:Number(processId),title:title.join("|")};
  }).filter(item=>item.handle&&item.title);
}

async function assertObservedWindow(handle:string) {
  if(!/^[0-9a-f]{1,16}$/i.test(handle))throw new Error("Invalid native window handle.");
  const windows=await listWindows();
  if(!windows.some(window=>window.handle.toUpperCase()===handle.toUpperCase())) {
    throw new Error("That window handle is not in the latest visible-window snapshot. Run list_windows again.");
  }
}

async function focusWindow(handle:string) {
  await assertObservedWindow(handle);
  const safe=handle.toUpperCase();
  const result=await runPowerShell(WINDOW_API+"[MIRADGEWindowApi]::Focus('"+safe+"')");
  if(!/true/i.test(result))throw new Error("Windows did not allow MIRADGE to focus that window.");
  return {handle:safe,focused:true};
}

async function inspectDesktopWindow(handle:string) {
  await assertObservedWindow(handle);
  const encoded = Buffer.from(JSON.stringify({handle}), "utf8").toString("base64");
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -AssemblyName UIAutomationClient",
    "Add-Type -AssemblyName UIAutomationTypes",
    "$payload = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + encoded + "')) | ConvertFrom-Json",
    "$hwnd = [IntPtr]([Convert]::ToInt64([string]$payload.handle, 16))",
    "$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)",
    "if ($null -eq $root) { throw 'Windows UI Automation could not inspect the selected window.' }",
    "$elements = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)",
    "$items = New-Object System.Collections.Generic.List[object]",
    "$allowed = @('ControlType.Button','ControlType.Edit','ControlType.ComboBox','ControlType.CheckBox','ControlType.RadioButton','ControlType.ListItem','ControlType.MenuItem','ControlType.Hyperlink','ControlType.TabItem','ControlType.TreeItem','ControlType.DataItem','ControlType.Text','ControlType.Group')",
    "foreach ($element in $elements) {",
    "  if ($items.Count -ge 300) { break }",
    "  try {",
    "    $current = $element.Current",
    "    $kind = $current.ControlType.ProgrammaticName",
    "    if ($allowed -notcontains $kind) { continue }",
    "    $bounds = $current.BoundingRectangle",
    "    if ($current.IsOffscreen -or $bounds.IsEmpty -or $bounds.Width -le 0 -or $bounds.Height -le 0) { continue }",
    "    $null = $items.Add([pscustomobject]@{ automationId=[string]$current.AutomationId; name=[string]$current.Name; controlType=[string]$kind; className=[string]$current.ClassName; isEnabled=[bool]$current.IsEnabled; isPassword=[bool]$current.IsPassword; bounds=@{ x=[math]::Round($bounds.X); y=[math]::Round($bounds.Y); width=[math]::Round($bounds.Width); height=[math]::Round($bounds.Height) } })",
    "  } catch { continue }",
    "}",
    "[pscustomobject]@{ windowName=[string]$root.Current.Name; controls=@($items.ToArray()); truncated=($elements.Count -gt 300) } | ConvertTo-Json -Compress -Depth 5"
  ].join("\n");
  const output = await runPowerShell(script);
  const result = JSON.parse(output || "{}");
  const controls = Array.isArray(result.controls) ? result.controls : result.controls ? [result.controls] : [];
  return {action:"inspect_desktop",handle,windowName:String(result.windowName || ""),controls,truncated:Boolean(result.truncated)};
}

function desktopUiAutomationScript(payload:Record<string,unknown>, body:string[]) {
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
  const header = [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -AssemblyName UIAutomationClient",
    "Add-Type -AssemblyName UIAutomationTypes",
    "$payload = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + encoded + "')) | ConvertFrom-Json",
    "if ([string]::IsNullOrWhiteSpace([string]$payload.handle) -or [string]$payload.handle -notmatch '^[0-9a-fA-F]{1,16}$') { throw 'Invalid observed window handle.' }",
    "$hwnd = [IntPtr]([Convert]::ToInt64([string]$payload.handle, 16))",
    "$root = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)",
    "if ($null -eq $root) { throw 'Windows UI Automation could not inspect the selected window.' }",
    "$elements = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)",
    "$hasId = -not [string]::IsNullOrWhiteSpace([string]$payload.automationId)",
    "$hasName = -not [string]::IsNullOrWhiteSpace([string]$payload.name)",
    "if (-not $hasId -and -not $hasName) { throw 'A unique AutomationId or accessible name is required.' }",
    "$matches = New-Object System.Collections.Generic.List[object]",
    "foreach ($element in $elements) {",
    "  try {",
    "    $current = $element.Current",
    "    $matchesId = (-not $hasId) -or ($current.AutomationId -eq [string]$payload.automationId)",
    "    $matchesName = (-not $hasName) -or ($current.Name -eq [string]$payload.name)",
    "    $matchesType = [string]::IsNullOrEmpty([string]$payload.controlType) -or ($current.ControlType.ProgrammaticName -eq [string]$payload.controlType)",
    "    if ($matchesId -and $matchesName -and $matchesType) { $null = $matches.Add($element) }",
    "  } catch { continue }",
    "}",
    "if ($matches.Count -ne 1) { throw ('Desktop control match count was ' + $matches.Count + '. Reinspect the window and choose a unique control.') }",
    "$element = $matches[0]",
    "$current = $element.Current",
    "if (-not $current.IsEnabled -or $current.IsOffscreen) { throw 'The observed desktop control is disabled or offscreen.' }"
  ];
  return header.concat(body).join("\n");
}

async function invokeDesktopControl(action:{handle:string;automationId?:string;name?:string;controlType?:string;targetDescription:string}) {
  await assertObservedWindow(action.handle);
  const body = [
    "$method = 'coordinates'",
    "$pattern = $null",
    "if ($element.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$pattern)) { $pattern.Invoke(); $method = 'InvokePattern' } elseif ($element.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$pattern)) { $pattern.Select(); $method = 'SelectionItemPattern' } elseif ($element.TryGetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern, [ref]$pattern)) { $pattern.Toggle(); $method = 'TogglePattern' } elseif ($element.TryGetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern, [ref]$pattern)) { if ($pattern.Current.ExpandCollapseState -eq [System.Windows.Automation.ExpandCollapseState]::Collapsed) { $pattern.Expand() } else { $pattern.Collapse() }; $method = 'ExpandCollapsePattern' }",
    "$bounds = $current.BoundingRectangle",
    "[pscustomobject]@{ method=$method; name=[string]$current.Name; automationId=[string]$current.AutomationId; controlType=[string]$current.ControlType.ProgrammaticName; isPassword=[bool]$current.IsPassword; bounds=@{ x=[math]::Round($bounds.X); y=[math]::Round($bounds.Y); width=[math]::Round($bounds.Width); height=[math]::Round($bounds.Height) } } | ConvertTo-Json -Compress -Depth 4"
  ];
  const output = await runPowerShell(desktopUiAutomationScript(action,body));
  return JSON.parse(output || "{}") as {method:string;name:string;automationId:string;controlType:string;isPassword:boolean;bounds:{x:number;y:number;width:number;height:number}};
}

async function setDesktopControlValue(action:{handle:string;automationId?:string;name?:string;controlType?:string;targetDescription:string;value:string;isPassword?:boolean}) {
  await assertObservedWindow(action.handle);
  const body = [
    "if ($current.IsPassword -and -not [bool]$payload.isPassword) { throw 'This desktop field is a password field. Reinspect and request approval before typing.' }",
    "$pattern = $null",
    "if (-not $element.TryGetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern, [ref]$pattern)) { throw 'This desktop field does not expose a writable ValuePattern. Use screenshot-based focus and native typing instead.' }",
    "if ($pattern.Current.IsReadOnly) { throw 'This desktop field is read-only.' }",
    "$requested = [string]$payload.value",
    "$pattern.SetValue($requested)",
    "$actual = [string]$pattern.Current.Value",
    "[pscustomobject]@{ name=[string]$current.Name; automationId=[string]$current.AutomationId; isPassword=[bool]$current.IsPassword; length=$actual.Length; verified=($actual -ceq $requested) } | ConvertTo-Json -Compress -Depth 3"
  ];
  const output = await runPowerShell(desktopUiAutomationScript(action,body));
  const result = JSON.parse(output || "{}") as {name:string;automationId:string;isPassword:boolean;length:number;verified:boolean};
  if (!result.verified) throw new Error("Windows UI Automation did not retain the exact requested field value.");
  return {action:"set_control_value",targetDescription:action.targetDescription,chars:result.length,verified:true,isPassword:result.isPassword,method:"UIAutomation ValuePattern"};
}

async function runDesktopUiAutomationSmoke() {
  const windows = await listWindows();
  const target = windows.find(window => window.title === "MIRADGE UI Automation Smoke");
  if (!target) throw new Error("Windows UI Automation smoke target was not found. The native form must remain visible.");
  const initial = await inspectDesktopWindow(target.handle);
  const edit = initial.controls.find((control:any) =>
    control.controlType === "ControlType.Edit" &&
    (control.automationId === "MiradgeSmokeTextBox" || control.name === "MIRADGE Smoke TextBox")
  );
  const button = initial.controls.find((control:any) =>
    control.controlType === "ControlType.Button" &&
    (control.automationId === "MiradgeSmokeButton" || control.name === "MIRADGE Smoke Button")
  );
  if (!edit || !button) {
    throw new Error("Windows UI Automation did not expose the smoke text field and button by accessible identity.");
  }
  const valueResult = await setDesktopControlValue({
    handle: target.handle,
    automationId: edit.automationId || undefined,
    name: edit.name || undefined,
    controlType: edit.controlType,
    targetDescription: "MIRADGE smoke text field",
    value: "MIRADGE_UIA_VALUE_OK",
    isPassword: Boolean(edit.isPassword),
  });
  if (!valueResult.verified) throw new Error("Windows UI Automation did not verify the smoke text field value.");
  const buttonResult = await invokeDesktopControl({
    handle: target.handle,
    automationId: button.automationId || undefined,
    name: button.name || undefined,
    controlType: button.controlType,
    targetDescription: "MIRADGE smoke button",
  });
  await new Promise(resolve => setTimeout(resolve, 250));
  const after = await inspectDesktopWindow(target.handle);
  if (!after.controls.some((control:any) => control.name === "MIRADGE_UIA_BUTTON_CLICKED")) {
    throw new Error("Windows UI Automation invoked the button but the expected post-click UI state was not observed.");
  }
  process.stdout.write("MIRADGE_UIA_SMOKE_OK:" + valueResult.method + ":" + buttonResult.method + "\n");
}

async function readClipboard() {
  const output=await runPowerShell("[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((Get-Clipboard -Raw)))");
  return Buffer.from(output,"base64").toString("utf8").slice(0,12000);
}

async function writeClipboard(text:string) {
  const encoded=Buffer.from(text,"utf8").toString("base64");
  await runPowerShell("$value=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('"+encoded+"')); Set-Clipboard -Value $value");
  return {chars:text.length,updated:true};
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

function assertSafeWorkspacePath(requested: string) {
  const parts = String(requested || "").split(/[\\/]+/).filter(Boolean);
  const blockedSegments = /^(?:\.env(?:\..*)?|\.npmrc|\.pypirc|\.netrc|\.git-credentials|\.git|\.svn|\.hg|\.ssh|\.aws|\.azure|\.gnupg|\.config)$/i;
  const blockedNames = /(?:^|[._-])(secret|secrets|credential|credentials|password|passwd|token|private[-_.]?key|client[-_.]?secret|api[-_.]?key|service[-_.]?account)(?:[._-]|$)|^(?:id_rsa|id_ed25519|authorized_keys|known_hosts)(?:\..*)?$/i;
  const blockedExtensions = /\.(?:pem|key|p12|pfx|jks|keystore|kdbx)$/i;
  if (parts.some(part => blockedSegments.test(part) || blockedNames.test(part) || blockedExtensions.test(part))) {
    throw new Error("MIRADGE protects secret, credential, key, and private configuration files from desktop file tools.");
  }
}
function assertInsideWorkspace(root: string, target: string) {
  const relative = path.relative(root, target);
  if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
    throw new Error("Desktop file access must remain inside MIRADGE Workspace (including resolved symlinks).");
  }
}

async function workspaceRootReal() {
  await mkdir(CODE_WORKSPACE, { recursive: true });
  return realpath(CODE_WORKSPACE);
}

async function safeExistingWorkspacePath(requested: string): Promise<string> {
  const candidate = safeCodeCwd(requested);
  const root = await workspaceRootReal();
  const relativeCandidate = path.relative(CODE_WORKSPACE, candidate);
  const rootMetadata = await lstat(CODE_WORKSPACE);
  if (rootMetadata.isSymbolicLink()) throw new Error("Workspace root cannot be a symbolic link.");
  let current = CODE_WORKSPACE;
  for (const segment of relativeCandidate.split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    const metadata = await lstat(current);
    if (metadata.isSymbolicLink()) throw new Error("Symbolic links are not allowed for workspace reads.");
  }
  const target = await realpath(candidate);
  assertInsideWorkspace(root, target);
  assertSafeWorkspacePath(path.relative(root, target));
  return target;
}

async function safeWorkspaceDirectory(requested: string) {
  assertSafeWorkspacePath(requested);
  const lexical = safeCodeCwd(requested);
  const root = await workspaceRootReal();
  const relative = path.relative(CODE_WORKSPACE, lexical);
  let current = CODE_WORKSPACE;
  for (const part of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    try {
      const resolved = await realpath(current);
      assertInsideWorkspace(root, resolved);
      // A symlinked directory may resolve to a sensitive path even when the
      // user-requested alias does not contain a blocked segment.
      assertSafeWorkspacePath(path.relative(root, resolved));
      const metadata = await stat(resolved);
      if (!metadata.isDirectory()) throw new Error("Workspace path component is not a directory.");
      current = resolved;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      await mkdir(current);
      current = await realpath(current);
      assertInsideWorkspace(root, current);
    }
  }
  return current;
}

async function safeWorkspaceWritePath(requested: string) {
  assertSafeWorkspacePath(requested);
  const lexical = safeCodeCwd(requested);
  const parent = await safeWorkspaceDirectory(path.dirname(lexical));
  const target = path.join(parent, path.basename(lexical));
  try {
    const entry = await lstat(target);
    if (entry.isSymbolicLink()) throw new Error("MIRADGE will not write through a symbolic link.");
    if (!entry.isFile()) throw new Error("Workspace write target must be a regular file.");
    const root = await workspaceRootReal();
    const resolved = await realpath(target);
    assertInsideWorkspace(root, resolved);
    assertSafeWorkspacePath(path.relative(root, resolved));
    return resolved;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return target;
  }
}

const codeObservations = new Map<string, string[]>();

async function runCode(task:Task) {
  const observations = codeObservations.get(task.id) ?? [...(task.result?.observations ?? [])];
  codeObservations.set(task.id, observations);

  const goal = task.instructions.goal?.trim() || task.title;
  const maxSteps = 24;
  const startingStep = Number(task.result?.stepCount ?? 0);

  for (let stepNumber = startingStep; stepNumber < maxSteps; stepNumber += 1) {
    await assertTaskActive(task.id);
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

    const parsed = actions.map((action) => CodeAction.parse(action));

    for (const action of parsed) {
      await assertTaskActive(task.id);
      if (action.action === "workspace_list") {
        const target = await safeExistingWorkspacePath(action.path || ".");
        const meta = await stat(target);
        if (!meta.isDirectory()) throw new Error("Workspace list target must be a directory.");
        const entries = await readdir(target, { withFileTypes: true });
        const items: Array<{ name: string; type: "directory" | "file"; size: number | null }> = [];
        for (const entry of entries) {
          if (entry.isSymbolicLink()) continue;
          try { assertSafeWorkspacePath(entry.name); } catch { continue; }
          const full = path.join(target, entry.name);
          const entryMeta = entry.isFile() ? await stat(full) : null;
          items.push({
            name: entry.name,
            type: entry.isDirectory() ? "directory" : "file",
            size: entryMeta?.size ?? null,
          });
          if (items.length >= 100) break;
        }
        observations.push(
          "WORKSPACE LIST: " + path.relative(CODE_WORKSPACE, target) + "\n" + JSON.stringify(items),
        );
        continue;
      }

      if (action.action === "workspace_read") {
        const target = await safeExistingWorkspacePath(action.path);
        const meta = await stat(target);
        if (!meta.isFile() || meta.size > 2 * 1024 * 1024) {
          throw new Error("Workspace read target must be a regular file no larger than 2 MB.");
        }
        const content = await readFile(target, "utf8");
        const redacted = content
          .replace(/((?:api[_-]?key|secret|password|passwd|token|client[_-]?secret|private[_-]?key)\s*[:=]\s*)(["'])([^"'\r\n]{8,})\2/gi, "$1[REDACTED]")
          .replace(/\b(?:sk-[A-Za-z0-9_-]{20,}|sk_live_[A-Za-z0-9_-]{20,}|sb_secret_[A-Za-z0-9_-]{20,}|rzp_live_[A-Za-z0-9_-]{14,}|whsec_[A-Za-z0-9_-]{20,}|re_[A-Za-z0-9_-]{20,}|gsk_[A-Za-z0-9_-]{20,}|GOCSPX-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{20,}|AIza[0-9A-Za-z_-]{30,}|AKIA[0-9A-Z]{16})\b/g, "[REDACTED]")
          .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[REDACTED_PRIVATE_KEY]")
          .replace(/\bBearer\s+[A-Za-z0-9._~-]{20,}/gi, "Bearer [REDACTED]")
          .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "[REDACTED_JWT]");
        observations.push(
          "WORKSPACE FILE: " + path.relative(CODE_WORKSPACE, target) + "\n" +
          redacted.slice(0, 20000) + (redacted.length > 20000 ? "\n[TRUNCATED]" : ""),
        );
        continue;
      }

      if (action.action === "delegate_team") {
        const team = await api("/api/agent/team", { method: "POST", body: JSON.stringify({ taskId: task.id, tasks: action.tasks }) });
        observations.push("SPECIALIST TEAM RESULTS (analysis only): " + JSON.stringify(team).slice(0, 12000));
        continue;
      }

      if (action.action === "workspace_write") {
        const target = await safeWorkspaceWritePath(action.path);
        await writeFile(target, action.text, { encoding: "utf8", flag: "w" });
        observations.push("WORKSPACE WRITE: " + path.relative(CODE_WORKSPACE, target) + "\nSaved " + action.text.length + " characters after explicit approval.");
        continue;
      }

      const cp = await import("node:child_process");
      const testScript = process.env.MIRADGE_AGENT_TEST_SCRIPT ?? "npm test";
      if (!["npm test", "node --test"].includes(testScript)) {
        throw new Error("MIRADGE_AGENT_TEST_SCRIPT must be one of the fixed scripts: npm test or node --test.");
      }
      const npmCli = process.env.MIRADGE_NPM_CLI_PATH || path.resolve(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js");
      const tools: Record<string, { executable: string; args: string[]; label: string }> = {
        git_status: { executable: "git", args: ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=" + (process.platform === "win32" ? "NUL" : "/dev/null"), "--no-pager", "--no-optional-locks", "status", "--short", "--branch"], label: "git status --short --branch (hooks and fsmonitor disabled)" },
        git_diff: { executable: "git", args: ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=" + (process.platform === "win32" ? "NUL" : "/dev/null"), "--no-pager", "--no-optional-locks", "diff", "--stat", "--no-ext-diff", "--no-textconv"], label: "git diff --stat (hooks, fsmonitor, ext-diff and textconv disabled)" },
        test_unit: testScript === "npm test"
        ? { executable: process.platform === "win32" ? process.execPath : "npm", args: process.platform === "win32" ? [npmCli, "test"] : ["test"], label: "configured npm test script (requires user approval)" }
        : { executable: process.platform === "win32" ? process.execPath : "node", args: process.platform === "win32" ? ["--test"] : ["--test"], label: "configured node --test script (requires user approval)" },
      };
      if (action.tool === "test_unit" && process.env.MIRADGE_AGENT_SANDBOX === "docker") {
        const sandboxWorkspace = await workspaceRootReal();
        const sandboxResult = await runSandboxedTool({ workspace: sandboxWorkspace, tool: testScript === "npm test" ? "npm_test" : "node_test" });
        observations.push("ISOLATED SANDBOX: " + testScript + "\nEXIT: " + (sandboxResult.code ?? "unknown") + "\nSTDOUT:\n" + sandboxResult.stdout + "\nSTDERR:\n" + sandboxResult.stderr);
        continue;
      }
      const selected = tools[action.tool];
      if (!selected) throw new Error("Unsupported named tool. Arbitrary shell commands are disabled.");
      const result = await new Promise<{code:number|null;stdout:string;stderr:string}>((resolve, reject) => {
        const child = cp.spawn(selected.executable, selected.args, {
          cwd: safeCodeCwd(),
          shell: false,
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
        });
        let stdout = "";
        let stderr = "";
        const timer = setTimeout(() => {
          child.kill();
          reject(new Error("Named tool timed out after 60 seconds."));
        }, 60000);
        child.stdout.on("data", (chunk) => { stdout += String(chunk); if (stdout.length > 30000) child.kill(); });
        child.stderr.on("data", (chunk) => { stderr += String(chunk); if (stderr.length > 30000) child.kill(); });
        child.on("error", (error) => { clearTimeout(timer); reject(error); });
        child.on("close", (code) => {
          clearTimeout(timer);
          resolve({ code, stdout: stdout.slice(0, 30000), stderr: stderr.slice(0, 30000) });
        });
      });
      observations.push(
        `NAMED TOOL: ${selected.label}\nEXIT: ${result.code ?? "unknown"}\nSTDOUT:\n${result.stdout}\nSTDERR:\n${result.stderr}`,
      );
    }
  }

  throw new Error(`MIRADGE CODE stopped after ${maxSteps} execution steps without reaching a verified result.`);
}

async function runResearch(query: string, taskId: string) {
  await assertTaskActive(taskId);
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
    await assertTaskActive(taskId);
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

async function runDesktop(actions:unknown[], taskId?:string) {
  const { keyboard, mouse, screen, Button } = await getComputerUse();
  const parsed=actions.map((a)=>DesktopAction.parse(a));
  const results:unknown[]=[];
  for(const action of parsed) {
    if(taskId) await assertTaskActive(taskId);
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
      case "click": await moveCursor(action.x,action.y); await mouse.click(Button.LEFT); results.push({action:"click",x:action.x,y:action.y,targetDescription:action.targetDescription||""}); break;
      case "double_click": await moveCursor(action.x,action.y); await mouse.doubleClick(Button.LEFT); results.push({action:"double_click",x:action.x,y:action.y,targetDescription:action.targetDescription}); break;
      case "drag": {
        await moveCursor(action.fromX,action.fromY);
        const [width,height]=await Promise.all([screen.width(),screen.height()]);
        if(action.toX>=width||action.toY>=height)throw new Error("Drag destination is outside the current screen.");
        await mouse.pressButton(Button.LEFT);
        try {
          for(let i=1;i<=16;i++){const t=i/16;await mouse.setPosition({x:Math.round(action.fromX+(action.toX-action.fromX)*t),y:Math.round(action.fromY+(action.toY-action.fromY)*t)});}
        } finally { await mouse.releaseButton(Button.LEFT); }
        results.push({action:"drag",from:{x:action.fromX,y:action.fromY},to:{x:action.toX,y:action.toY},targetDescription:action.targetDescription});
        break;
      }
      case "scroll": {
        if(action.x!==undefined&&action.y!==undefined)await moveCursor(action.x,action.y);
        if(action.amount>0)await mouse.scrollDown(action.amount); else if(action.amount<0)await mouse.scrollUp(Math.abs(action.amount));
        results.push({action:"scroll",amount:action.amount});
        break;
      }
      case "wait": await new Promise(resolve=>setTimeout(resolve,action.milliseconds)); results.push({action:"wait",milliseconds:action.milliseconds}); break;
      case "list_windows": {
        const windows=await listWindows();
        results.push({action:"list_windows",windows:windows.slice(0,80)});
        break;
      }
      case "inspect_desktop": {
        results.push(await inspectDesktopWindow(action.handle));
        break;
      }
      case "click_control": {
        const control=await invokeDesktopControl(action);
        if(control.method==="coordinates"){
          await moveCursor(control.bounds.x+control.bounds.width/2,control.bounds.y+control.bounds.height/2);
          await mouse.click(Button.LEFT);
        }
        results.push({action:"click_control",targetDescription:action.targetDescription,method:control.method==="coordinates"?"native-mouse":control.method,automationId:control.automationId,controlType:control.controlType,clicked:true});
        break;
      }
      case "set_control_value": results.push(await setDesktopControlValue(action)); break;
      case "focus_window": results.push({action:"focus_window",...(await focusWindow(action.handle))}); break;
      case "clipboard_read": {
        const text=await readClipboard();
        results.push({action:"clipboard_read",text});
        break;
      }
      case "clipboard_write": results.push({action:"clipboard_write",...(await writeClipboard(action.text))}); break;
      case "file_list": {
        const directory=await safeWorkspaceDirectory(action.path || ".");
        const entries=await readdir(directory,{withFileTypes:true});
        const items=[];
        for(const entry of entries){
          if(entry.isSymbolicLink()) continue;
          try { assertSafeWorkspacePath(entry.name); } catch { continue; }
          const full=path.join(directory,entry.name);
          const meta=entry.isFile()?await stat(full):null;
          items.push({name:entry.name,type:entry.isDirectory()?"directory":"file",size:meta?.size??null});
          if(items.length>=100) break;
        }
        results.push({action:"file_list",path:path.relative(CODE_WORKSPACE,directory),items});
        break;
      }
      case "file_read": {
        const target=await safeExistingWorkspacePath(action.path),meta=await stat(target);
        if(!meta.isFile()||meta.size>2*1024*1024)throw new Error("File must be a regular workspace file no larger than 2 MB.");
        const text=await readFile(target,"utf8");
        results.push({action:"file_read",path:path.relative(CODE_WORKSPACE,target),text:text.slice(0,20000),truncated:text.length>20000});
        break;
      }
      case "file_write": {
        const target=await safeWorkspaceWritePath(action.path);
        await writeFile(target,action.text,{encoding:"utf8",flag:"w"});
        results.push({action:"file_write",path:path.relative(CODE_WORKSPACE,target),chars:action.text.length,written:true});
        break;
      }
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
    await assertTaskActive(task.id);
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

    const results = await runDesktop(actions, task.id);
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
  cancelledTaskIds.delete(task.id);
  const leaseHeartbeat = setInterval(() => {
    void updateTask(task.id,"executing",{heartbeat:true}).catch(error=>{
      if(Number((error as {status?:number})?.status)===409) cancelledTaskIds.add(task.id);
      else console.error("[MIRADGE task lease]",error instanceof Error?error.message:"Heartbeat failed");
    });
  },5_000);
  try {
    await assertTaskActive(task.id);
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
        await assertTaskActive(task.id);
        results.push({
          action: "research",
          query: action.query,
          result: await runResearch(action.query, task.id),
        });
        continue;
      }

      if (task.kind === "desktop") desktopActions.push(raw);
    }

    if (task.kind === "desktop" && desktopActions.length > 0) {
      results.push(...await runDesktop(desktopActions, task.id));
    }

    await updateTask(task.id, "completed", {
      result: { actions: results, verified: true },
    });
  } catch(error) {
    if(error instanceof TaskCancelledError || Number((error as {status?:number})?.status)===409 || cancelledTaskIds.has(task.id)) console.log("[MIRADGE task]",task.id,"cancelled; stopped at safe checkpoint");
    else await updateTask(task.id,"failed",{error:error instanceof Error?error.message:"Agent execution failed"});
  } finally {
    clearInterval(leaseHeartbeat);
    cancelledTaskIds.delete(task.id);
  }
}

if (process.env.MIRADGE_AGENT_UIA_SMOKE === "1") {
  await runDesktopUiAutomationSmoke();
  process.exit(0);
}

let pollInFlight = false;
let pollBackoffMs = 0;
let nextPollAt = 0;
let authenticationRejected = false;

function reportRuntimeStatus(status: "connected" | "error", detail = "") {
  const safeDetail = String(detail || "").replace(/[\r\n]/g, " ").slice(0, 400);
  process.stdout.write("MIRADGE_AGENT_STATUS:" + status + (safeDetail ? ":" + safeDetail : "") + "\n");
}

async function poll() {
  // Computer-use tasks can outlive several poll intervals. Keep one queue read
  // in flight and back off explicitly when the API applies rate limits.
  if (pollInFlight || authenticationRejected || Date.now() < nextPollAt) return;
  pollInFlight = true;
  try {
    // Browser tasks belong exclusively to chrome-extension/service-worker.js.
    // Fetch both local executor queues in one authenticated request.
    let data: { tasks?: unknown[] };
    try {
      // Local desktop mode keeps the shared queue request /api/agent/tasks?status=pending&kinds=desktop,code.
      data = await api("/api/agent/tasks?status=pending&kinds=" + (CLOUD_CODE_ONLY ? "code" : "desktop,code"));
      pollBackoffMs = 0;
      nextPollAt = 0;
      // This is the authenticated handshake: the server accepted the paired
      // device token and returned the local executor queue successfully.
      reportRuntimeStatus("connected");
    } catch (error) {
      const status = Number((error as { status?: number })?.status ?? 0);
      if (status === 401) {
        authenticationRejected = true;
        reportRuntimeStatus("error", "MIRADGE rejected this device token. Open MIRADGE pairing, create a fresh token, and connect this PC again. Polling is paused until you re-pair.");
      } else if (status === 429) {
        const retryAfterMs = Number((error as { retryAfterMs?: number })?.retryAfterMs ?? 0);
        pollBackoffMs = retryAfterMs || Math.min(60_000, Math.max(5_000, pollBackoffMs ? pollBackoffMs * 2 : 5_000));
        nextPollAt = Date.now() + pollBackoffMs;
        reportRuntimeStatus("error", "MIRADGE rate limit reached; retrying in " + Math.ceil(pollBackoffMs / 1000) + " seconds.");
      } else {
        reportRuntimeStatus("error", error instanceof Error ? error.message : "MIRADGE connection failed.");
      }
      throw error;
    }
    const tasks = ((data.tasks ?? []) as Task[])
      .filter((task) => task.status === "pending" && (CLOUD_CODE_ONLY ? task.kind === "code" : task.kind === "desktop" || task.kind === "code"));
    if (tasks.length === 0) return;
    // Prefer the oldest pending task across both queues.
    tasks.sort((a, b) => Date.parse(a.created_at ?? "") - Date.parse(b.created_at ?? ""));
    try {
      await execute(tasks[0]);
    } catch (error) {
      // A failed task does not mean that the paired agent lost its connection.
      console.error("[MIRADGE agent task]", error);
    }
  } finally {
    pollInFlight = false;
  }
}

if (CLOUD_CODE_ONLY && process.env.MIRADGE_EVENT_TRIGGERS_JSON) {
  const triggers = parseEventTriggers(process.env.MIRADGE_EVENT_TRIGGERS_JSON);
  const port = Number(process.env.MIRADGE_EVENT_TRIGGER_PORT || 8081);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("MIRADGE_EVENT_TRIGGER_PORT must be between 1 and 65535.");
  const eventServer = createEventTriggerServer({
    triggers,
    dedupeFile: process.env.MIRADGE_EVENT_DEDUPE_FILE || "/var/lib/miradge-agent/events.json",
    host: process.env.MIRADGE_EVENT_TRIGGER_HOST || "127.0.0.1",
    port,
    submitTask: task => api("/api/agent/tasks", { method: "POST", body: JSON.stringify(task) }),
  });
  eventServer.listen();
}

console.log("MIRADGE_AGENT_STARTING");
void poll().catch((error) => console.error("[MIRADGE agent connection]", error));
setInterval(() => { poll().catch((error) => console.error("[MIRADGE agent connection]", error)); }, POLL_MS);
