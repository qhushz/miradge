const DEFAULT_URL = "https://miradge-n2zt.vercel.app";

async function config() {
  return chrome.storage.local.get(["miradgeUrl", "agentToken"]);
}

function isSafeNavigation(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

async function claimTask(base, token, task) {
  const response = await fetch(base + "/api/agent/tasks", {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      "X-MIRADGE-AGENT-TOKEN": token,
    },
    body: JSON.stringify({ taskId: task.id, status: "executing" }),
  });

  if (response.status === 409) return false;
  if (!response.ok) throw new Error("Task claim failed");
  return true;
}

async function finishTask(base, token, taskId, status, extra = {}) {
  await fetch(base + "/api/agent/tasks", {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      "X-MIRADGE-AGENT-TOKEN": token,
    },
    body: JSON.stringify({ taskId, status, ...extra }),
  });
}

async function executeTask(base, token, task) {
  if (!(await claimTask(base, token, task))) return;

  try {
    const actions = Array.isArray(task.instructions?.actions)
      ? task.instructions.actions
      : [];

    const results = [];

    for (const action of actions) {
      if (action?.action !== "open" || typeof action.url !== "string" || !isSafeNavigation(action.url)) {
        throw new Error("This Chrome executor only permits safe web navigation.");
      }

      const tab = await chrome.tabs.create({
        url: action.url,
        active: true,
      });

      results.push({
        action: "open",
        url: action.url,
        tabId: tab.id ?? null,
      });
    }

    await finishTask(base, token, task.id, "completed", {
      result: { executor: "chrome-extension", actions: results },
    });
  } catch (error) {
    await finishTask(base, token, task.id, "failed", {
      error: error instanceof Error ? error.message : "Chrome execution failed",
    });
  }
}

async function poll() {
  const { miradgeUrl, agentToken } = await config();
  if (!agentToken) return;

  const base = (miradgeUrl || DEFAULT_URL).replace(/\/$/, "");

  try {
    const response = await fetch(base + "/api/agent/tasks?status=pending", {
      headers: { "X-MIRADGE-AGENT-TOKEN": agentToken },
      cache: "no-store",
    });

    if (!response.ok) return;

    const data = await response.json();
    const tasks = Array.isArray(data.tasks) ? data.tasks : [];

    for (const task of tasks.slice(0, 3)) {
      if (task.kind === "browser") {
        await executeTask(base, agentToken, task);
      }
    }
  } catch (error) {
    console.debug("[MIRADGE Agent]", error);
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "pollNow") {
    poll()
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: String(error) }));
    return true;
  }

  if (message?.type === "openUrl") {
    const url = String(message.url || "");
    if (!isSafeNavigation(url)) {
      sendResponse({ ok: false, error: "Only http/https URLs are allowed." });
      return;
    }

    chrome.tabs.create({ url, active: true })
      .then(() => sendResponse({ ok: true }))
      .catch((error) => sendResponse({ ok: false, error: String(error) }));

    return true;
  }
});

chrome.commands.onCommand.addListener((command) => {
  if (command === "open-youtube") {
    chrome.tabs.create({ url: "https://www.youtube.com/", active: true });
  }
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.alarms.create("miradge-poll", { periodInMinutes: 0.5 });
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "miradge-poll") poll();
});

poll();
