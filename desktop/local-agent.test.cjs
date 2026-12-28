const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { LocalAgent } = require("./local-agent.cjs");
const { parseLocalCommand, safeName } = require("./local-agent.cjs");

test("parses allowlisted offline app launches", () => {
  assert.deepEqual(parseLocalCommand("open Chrome"), { action: "open_app", app: "chrome" });
  assert.deepEqual(parseLocalCommand("launch calculator"), { action: "open_app", app: "calculator" });
  assert.deepEqual(parseLocalCommand("open File Explorer"), { action: "open_app", app: "explorer" });
  assert.deepEqual(parseLocalCommand("open Firefox"), { action: "open_app", app: "firefox" });
  assert.deepEqual(parseLocalCommand("open Blender"), { action: "open_app", app: "Blender" });
  assert.deepEqual(parseLocalCommand("launch Visual Studio Code"), { action: "open_app", app: "vscode" });
  assert.deepEqual(parseLocalCommand("start My Custom App"), { action: "open_app", app: "My Custom App" });
});

test("parses and normalizes website URLs", () => {
  const result = parseLocalCommand("open youtube.com");
  assert.equal(result.action, "open_url");
  assert.equal(result.url, "https://youtube.com/");
  const search = parseLocalCommand("search for local AI agents on YouTube");
  assert.equal(search.action, "open_url");
  assert.equal(search.url, "https://www.youtube.com/results?search_query=local%20AI%20agents");
  assert.throws(() => parseLocalCommand("open javascript:alert(1)"), /offline tasks/);
});

test("opens common services and handles natural YouTube search phrasing", () => {
  assert.equal(parseLocalCommand("open YouTube").url, "https://www.youtube.com/");
  assert.equal(parseLocalCommand("open Gmail").url, "https://mail.google.com/");
  assert.equal(parseLocalCommand("find Nixi desktop assistant on YouTube").url,
    "https://www.youtube.com/results?search_query=Nixi%20desktop%20assistant");
  assert.equal(parseLocalCommand("play local AI assistant on YouTube").url,
    "https://www.youtube.com/results?search_query=local%20AI%20assistant");
  assert.equal(parseLocalCommand("Google search for desktop assistant").url,
    "https://www.google.com/search?q=desktop%20assistant");
});

test("parses local note creation and file operations", () => {
  assert.deepEqual(parseLocalCommand("create note named Launch Plan with Ship MIRADGE"), {
    action: "create_note", name: "Launch Plan", content: "Ship MIRADGE"
  });
  assert.equal(parseLocalCommand("list files").action, "list_files");
  assert.deepEqual(parseLocalCommand("read file notes.txt"), { action: "read_file", name: "notes.txt" });
});

test("rejects arbitrary shell commands and unsafe names", () => {
  assert.throws(() => parseLocalCommand("run powershell and delete files"), /Arbitrary shell commands are blocked/);
  assert.equal(safeName("../../hello?.txt"), "hello-.txt");
  assert.throws(() => safeName("..."), /valid file name/);
});

test("executes local note create, list and read without overwriting", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "miradge-local-agent-"));
  const agent = new LocalAgent({ app: { getPath: () => root }, shell: { openExternal: async () => {} } });
  try {
    const created = await agent.run("create note named Launch Plan with Ship MIRADGE");
    assert.equal(created.ok, true);
    assert.match(created.message, /Launch Plan.txt/);
    const listed = await agent.run("list files");
    assert.deepEqual(listed.files, ["Launch Plan.txt"]);
    const read = await agent.run("read file Launch Plan.txt");
    assert.equal(read.message, "Ship MIRADGE\n");
    await assert.rejects(agent.run("create note named Launch Plan with overwrite"), /EEXIST/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("refuses to read a symbolic link outside the local notes folder", async (t) => {
  if (process.platform === "win32") return t.skip("Windows CI may not grant symbolic-link creation privileges; the lstat guard remains active.");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "miradge-local-agent-link-"));
  const agent = new LocalAgent({ app: { getPath: () => root }, shell: { openExternal: async () => {} } });
  const outside = path.join(root, "outside.txt");
  try {
    await fs.mkdir(agent.workspace, { recursive: true });
    await fs.writeFile(outside, "private");
    await fs.symlink(outside, path.join(agent.workspace, "link.txt"));
    await assert.rejects(agent.run("read file link.txt"), /symbolic links are blocked/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("parses local keyboard and mouse tasks with explicit confirmation", () => {
  assert.deepEqual(parseLocalCommand("type hello there"), {
    action: "type_text", text: "hello there", requiresConfirmation: true
  });
  assert.deepEqual(parseLocalCommand("press CTRL+L"), {
    action: "press_key", key: "CTRL+L", requiresConfirmation: true
  });
  assert.deepEqual(parseLocalCommand("click 640, 360"), {
    action: "click", x: 640, y: 360, requiresConfirmation: true
  });
  assert.deepEqual(parseLocalCommand("scroll down 30"), {
    action: "scroll", direction: "down", amount: 10, requiresConfirmation: true
  });
  assert.equal(parseLocalCommand("screenshot").action, "screenshot");
});

test("preview describes actions and requires confirmation for input events", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "miradge-local-agent-preview-"));
  const agent = new LocalAgent({ app: { getPath: () => root }, shell: { openExternal: async () => {} } });
  try {
    assert.deepEqual(agent.preview("type hello"), {
      action: "type_text", summary: "Type text into the currently focused application", requiresConfirmation: true
    });
    await assert.rejects(agent.run("type hello"), /explicit confirmation/);
    assert.equal(agent.preview("screenshot").requiresConfirmation, false);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("executes confirmed local keyboard, mouse, scroll and screenshot actions", async () => {
  const calls = [];
  const computer = {
    keyboard: { type: async (...args) => calls.push(["type", ...args]), pressKey: async (...args) => calls.push(["press", ...args]), releaseKey: async (...args) => calls.push(["release", ...args]) },
    mouse: {
      setPosition: async (point) => calls.push(["move", point]),
      click: async (button) => calls.push(["click", button]),
      doubleClick: async (button) => calls.push(["double", button]),
      scrollDown: async (amount) => calls.push(["down", amount]),
      scrollUp: async (amount) => calls.push(["up", amount])
    },
    screen: {
      width: async () => 1280,
      height: async () => 720,
      capture: async () => ({ toDataURL: () => "data:image/png;base64,dGVzdA==" })
    },
    Button: { LEFT: "LEFT" },
    Key: { LeftControl: "CTRL", L: "L" }
  };
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "miradge-local-agent-actions-"));
  const agent = new LocalAgent({ app: { getPath: () => root }, shell: { openExternal: async () => {} }, computer });
  try {
    await assert.rejects(agent.run("click 100, 200"), /explicit confirmation/);
    await agent.run("type hello", { confirmed: true });
    await agent.run("press CTRL+L", { confirmed: true });
    await agent.run("click 100, 200", { confirmed: true });
    await agent.run("scroll down 2", { confirmed: true });
    const screenshot = await agent.run("screenshot");
    assert.equal(screenshot.screenshot, "data:image/png;base64,dGVzdA==");
    assert.deepEqual(calls[0], ["type", "hello"]);
    assert.deepEqual(calls[1], ["press", "CTRL", "L"]);
    assert.deepEqual(calls[2], ["release", "CTRL", "L"]);
    assert.deepEqual(calls[3], ["move", { x: 100, y: 200 }]);
    assert.deepEqual(calls[4], ["click", "LEFT"]);
    assert.deepEqual(calls[5], ["down", 2]);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("captures screenshots through the Electron desktop capture bridge", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "miradge-local-agent-capture-"));
  let calls = 0;
  const agent = new LocalAgent({
    app: { getPath: () => root },
    shell: { openExternal: async () => {} },
    captureScreen: async () => { calls += 1; return "data:image/png;base64,c2NyZWVu"; }
  });
  try {
    const result = await agent.run("screenshot");
    assert.equal(result.ok, true);
    assert.equal(result.screenshot, "data:image/png;base64,c2NyZWVu");
    assert.equal(calls, 1);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("blocks mouse clicks outside the current display", async () => {
  const computer = {
    keyboard: { type: async () => {} },
    mouse: { setPosition: async () => { throw new Error("should not move"); }, click: async () => {} },
    screen: { width: async () => 100, height: async () => 100 },
    Button: { LEFT: "LEFT" }, Key: {}
  };
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "miradge-local-agent-bounds-"));
  const agent = new LocalAgent({ app: { getPath: () => root }, shell: { openExternal: async () => {} }, computer });
  try {
    await assert.rejects(agent.run("click 100, 100", { confirmed: true }), /outside the current screen/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("previews and executes a confirmed multi-step local sequence", async () => {
  const calls = [];
  const computer = {
    keyboard: { type: async (...args) => calls.push(["type", ...args]), pressKey: async (...args) => calls.push(["press", ...args]), releaseKey: async (...args) => calls.push(["release", ...args]) },
    mouse: {},
    screen: {},
    Button: { LEFT: "LEFT" },
    Key: { LeftControl: "CTRL", L: "L" }
  };
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "miradge-local-agent-sequence-"));
  const agent = new LocalAgent({
    app: { getPath: () => root },
    shell: { openExternal: async (url) => calls.push(["open", url]) },
    computer
  });
  const command = "open youtube.com then press CTRL+L then type youtube.com";
  try {
    const preview = agent.preview(command);
    assert.equal(preview.action, "sequence");
    assert.equal(preview.steps, 3);
    assert.equal(preview.requiresConfirmation, true);
    await assert.rejects(agent.run(command), /explicit confirmation/);
    const result = await agent.run(command, { confirmed: true });
    assert.equal(result.ok, true);
    assert.equal(result.results.length, 3);
    assert.deepEqual(calls[0], ["open", "https://youtube.com/"]);
    assert.deepEqual(calls[1], ["press", "CTRL", "L"]);
    assert.deepEqual(calls[2], ["release", "CTRL", "L"]);
    assert.deepEqual(calls[3], ["type", "youtube.com"]);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("parses project workspace list, read and confirmed create commands", () => {
  assert.equal(parseLocalCommand("workspace list files").action, "workspace_list_files");
  assert.deepEqual(parseLocalCommand("project read file brief.txt"), {
    action: "workspace_read_file", name: "brief.txt"
  });
  assert.deepEqual(parseLocalCommand("workspace create file brief.txt with MIRADGE plan"), {
    action: "workspace_create_file", name: "brief.txt", content: "MIRADGE plan", requiresConfirmation: true
  });
});

test("executes workspace list, read and create with confirmation and no overwrite", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "miradge-project-workspace-"));
  const agent = new LocalAgent({ app: { getPath: () => root }, shell: { openExternal: async () => {} } });
  try {
    await assert.rejects(agent.run("workspace create file brief.txt with a plan"), /explicit confirmation/);
    const created = await agent.run("workspace create file brief.txt with a plan", { confirmed: true });
    assert.equal(created.ok, true);
    const listed = await agent.run("workspace list files");
    assert.deepEqual(listed.files, ["brief.txt"]);
    const read = await agent.run("workspace read file brief.txt");
    assert.equal(read.message, "a plan\\n");
    await assert.rejects(agent.run("workspace create file brief.txt with overwrite", { confirmed: true }), /EEXIST/);
    await assert.rejects(agent.run("workspace read file ../outside.txt"), /ENOENT/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("Python project execution is parsed and requires explicit confirmation", () => {
  assert.deepEqual(parseLocalCommand("run python file hello.py"), {
    action: "run_python", file: "hello.py", requiresConfirmation: true
  });
  const root = "C:\\temp\\miradge-test";
  const agent = new LocalAgent({ app: { getPath: () => root }, shell: { openExternal: async () => {} } });
  assert.deepEqual(agent.preview("run python file hello.py"), {
    action: "run_python",
    summary: "Run Python file hello.py inside MIRADGE Projects workspace",
    requiresConfirmation: true
  });
});


test("workspace exact-match edit requires confirmation and supports backup undo", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "miradge-workspace-edit-"));
  const agent = new LocalAgent({ app: { getPath: () => root }, shell: { openExternal: async () => {} } });
  try {
    const target = path.join(root, "MIRADGE Workspace", "Projects", "hello.py");
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, "print('hello')\nprint('world')\n", "utf8");
    const command = "workspace replace in file hello.py text \"hello\" with \"MIRADGE\"";
    assert.equal(agent.preview(command).requiresConfirmation, true);
    await assert.rejects(agent.run(command), /explicit confirmation/);
    const edited = await agent.run(command, { confirmed: true });
    assert.equal(edited.ok, true);
    assert.equal(await fs.readFile(target, "utf8"), "print('MIRADGE')\nprint('world')\n");
    const undo = await agent.run("workspace undo last edit", { confirmed: true });
    assert.equal(undo.ok, true);
    assert.equal(await fs.readFile(target, "utf8"), "print('hello')\nprint('world')\n");
    await assert.rejects(agent.run("workspace replace in file hello.py text \"print\" with \"x\"", { confirmed: true }), /more than once/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("browser-qualified and plain search commands are understood without the AI model", () => {
  const { parseLocalCommand } = require("./local-agent.cjs");
  assert.equal(parseLocalCommand("open youtube in chrome").url, "https://www.youtube.com/");
  assert.equal(parseLocalCommand("open gmail on firefox").browser, "firefox");
  assert.match(parseLocalCommand("search iron man on chrome").url, /google\.com\/search\?q=iron%20man$/);
  assert.match(parseLocalCommand("search iron man").url, /google\.com\/search\?q=iron%20man$/);
  assert.match(parseLocalCommand("search iron man on youtube").url, /youtube\.com\/results/);
  assert.equal(parseLocalCommand("open chrome").app, "chrome");
  assert.equal(parseLocalCommand("open vs code").app, "vscode");
});


test("local agent refuses to start an action after cancellation", async () => {
  const agent = new LocalAgent({ app: { getPath: () => os.tmpdir() }, shell: { openExternal: async () => { throw new Error("must not run"); } } });
  const controller = new AbortController();
  controller.abort(new Error("user stopped"));
  await assert.rejects(agent.run("open youtube", { signal: controller.signal }), /Cancelled/);
});

test("apps opened for the user are launched with a visible window", () => {
  const src = require("node:fs").readFileSync(require("node:path").join(__dirname, "local-agent.cjs"), "utf8");
  const launch = src.split("\n").find(line => line.includes("spawn(command, args"));
  assert.ok(launch, "open_app launch line exists");
  assert.match(launch, /windowsHide: false/, "windowsHide:true makes Notepad and other GUI apps start invisible on Windows");
});

test("multi-step tasks are not mistaken for app names or web searches", () => {
  for (const task of ["open notepad and write hello", "open minecraft creative and build a home", "go to blender and create a cube", "play minecraft in browser", "show me the weather in the web"]) {
    assert.throws(() => parseLocalCommand(task), /offline tasks/, task);
  }
  assert.deepEqual(parseLocalCommand("open notepad"), { action: "open_app", app: "notepad" });
  assert.equal(parseLocalCommand("play lofi on youtube").action, "open_url");
  assert.equal(parseLocalCommand("search for flights on google").action, "open_url");
  assert.equal(parseLocalCommand("open Plants vs Zombies").action, "open_app");
});
