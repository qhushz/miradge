const DEFAULT_URL = "https://miradge-n2zt.vercel.app";
const POLL_MS = 2000;

async function config() {
  return chrome.storage.local.get(["miradgeUrl", "agentToken", "lastTask"]);
}

function isSafeNavigation(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

async function badge(text, color = "#c5a85a") {
  try {
    await chrome.action.setBadgeText({ text });
    await chrome.action.setBadgeBackgroundColor({ color });
  } catch {
    // Ignore badge failures in restricted Chrome contexts.
  }
}

async function status(message, taskId = "") {
  await chrome.storage.local.set({
    lastTask: {
      message,
      taskId,
      at: new Date().toISOString(),
    },
  });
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

async function updateProgress(base, token, taskId, observations) {
  await fetch(base + "/api/agent/tasks", {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      "X-MIRADGE-AGENT-TOKEN": token,
    },
    body: JSON.stringify({
      taskId,
      status: "executing",
      result: {
        executor: "chrome-extension",
        observations: observations.slice(-12),
      },
    }),
  });
}

async function finishTask(base, token, taskId, statusValue, extra = {}) {
  await fetch(base + "/api/agent/tasks", {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      "X-MIRADGE-AGENT-TOKEN": token,
    },
    body: JSON.stringify({ taskId, status: statusValue, ...extra }),
  });
}

async function activeHttpTab() {
  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const tab = tabs[0];
  if (!tab?.id || !isSafeNavigation(tab.url || "")) {
    throw new Error("MIRADGE needs an active http/https tab for this browser action.");
  }
  return tab;
}

async function runDom(tabId, fn, args = []) {
  const result = await chrome.scripting.executeScript({
    target: { tabId },
    func: fn,
    args,
  });
  return result?.[0]?.result;
}

async function executeBrowserAction(action) {
  switch (action?.action) {
    case "open": {
      if (!isSafeNavigation(action.url)) throw new Error("Only http/https navigation is allowed.");
      const tab = await chrome.tabs.create({ url: action.url, active: true });
      return {
        action: "open",
        url: action.url,
        tabId: tab.id ?? null,
      };
    }

    case "back": {
      const tab = await activeHttpTab();
      await chrome.tabs.goBack(tab.id).catch(() => {});
      return { action: "back", tabId: tab.id };
    }

    case "reload": {
      const tab = await activeHttpTab();
      await chrome.tabs.reload(tab.id);
      return { action: "reload", tabId: tab.id };
    }

    case "scroll": {
      const tab = await activeHttpTab();
      await runDom(tab.id, (amount) => window.scrollBy({ top: amount, left: 0, behavior: "instant" }), [action.amount]);
      return { action: "scroll", amount: action.amount, url: tab.url };
    }

    case "click": {
      const tab = await activeHttpTab();
      const result = await runDom(
        tab.id,
        (selector) => {
          const element = document.querySelector(selector);
          if (!(element instanceof HTMLElement)) {
            throw new Error("Element not found: " + selector);
          }
          element.scrollIntoView({ block: "center", inline: "center" });
          element.click();
          return {
            tag: element.tagName,
            text: (element.innerText || element.getAttribute("aria-label") || "").slice(0, 300),
          };
        },
        [action.selector],
      );
      return { action: "click", selector: action.selector, result };
    }

    case "type": {
      const tab = await activeHttpTab();
      const result = await runDom(
        tab.id,
        (selector, value) => {
          const element = document.querySelector(selector);
          if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement || element instanceof HTMLElement)) {
            throw new Error("Editable element not found: " + selector);
          }
          element.scrollIntoView({ block: "center", inline: "center" });
          if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
            element.focus();
            const prototype = element instanceof HTMLInputElement
              ? HTMLInputElement.prototype
              : HTMLTextAreaElement.prototype;
            const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
            setter?.call(element, value);
            element.dispatchEvent(new Event("input", { bubbles: true }));
            element.dispatchEvent(new Event("change", { bubbles: true }));
          } else {
            element.focus();
            document.execCommand("insertText", false, value);
            element.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
          }
          return { tag: element.tagName };
        },
        [action.selector, action.text],
      );
      return { action: "type", selector: action.selector, chars: action.text.length, result };
    }

    case "press": {
      const tab = await activeHttpTab();
      const result = await runDom(
        tab.id,
        (key) => {
          const target = document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
          const eventInit = { key, code: key, bubbles: true, cancelable: true };
          target.dispatchEvent(new KeyboardEvent("keydown", eventInit));
          target.dispatchEvent(new KeyboardEvent("keyup", eventInit));
          if (key === "Enter" && target instanceof HTMLButtonElement) target.click();
          if (key === "Enter" && target instanceof HTMLInputElement) target.form?.requestSubmit();
          return { target: target.tagName, key };
        },
        [action.key],
      );
      return { action: "press", key: action.key, result };
    }

    case "inspect": {
      const tab = await activeHttpTab();
      const result = await runDom(tab.id, () => ({
        url: location.href,
        title: document.title,
        text: document.body.innerText.slice(0, 20000),
        links: [...document.querySelectorAll("a")].slice(0, 80).map((element) => ({
          text: (element.textContent || element.getAttribute("aria-label") || "").trim().slice(0, 160),
          href: (element instanceof HTMLAnchorElement ? element.href : "").slice(0, 500),
        })),
        buttons: [...document.querySelectorAll("button,[role='button'],input,textarea,select")].slice(0, 120).map((element) => ({
          tag: element.tagName,
          text: (element.textContent || element.getAttribute("aria-label") || element.getAttribute("placeholder") || "").trim().slice(0, 160),
        })),
      }));
      return { action: "inspect", result };
    }

    case "screenshot": {
      const tab = await activeHttpTab();
      const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
      return { action: "screenshot", data: dataUrl };
    }

    default:
      throw new Error("Unsupported browser action: " + String(action?.action || ""));
  }
}

async function executeTask(base, token, task) {
  if (!(await claimTask(base, token, task))) return;

  await badge("RUN", "#c5a85a");
  await status("Executing " + task.title, task.id);

  const actions = Array.isArray(task.instructions?.actions)
    ? task.instructions.actions
    : [];

  const results = [];

  try {
    for (const action of actions.slice(0, 40)) {
      const result = await executeBrowserAction(action);
      results.push(result);
      await status("Executed " + String(action.action), task.id);
      await updateProgress(base, token, task.id, results);
    }

    await finishTask(base, token, task.id, "completed", {
      result: {
        executor: "chrome-extension",
        actions: results,
        verified: true,
      },
    });
    await badge("OK", "#4ade80");
    await status("Task completed: " + task.title, task.id);
  } catch (error) {
    await finishTask(base, token, task.id, "failed", {
      error: error instanceof Error ? error.message : "Chrome execution failed",
      result: {
        executor: "chrome-extension",
        actions: results,
        verified: false,
      },
    });
    await badge("ERR", "#ef4444");
    await status("Task failed: " + task.title, task.id);
  }
}

async function poll() {
  const { miradgeUrl, agentToken } = await config();
  if (!agentToken) {
    await badge("", "#c5a85a");
    return;
  }

  const base = (miradgeUrl || DEFAULT_URL).replace(/\/$/, "");

  try {
    const response = await fetch(base + "/api/agent/tasks?status=pending", {
      headers: { "X-MIRADGE-AGENT-TOKEN": agentToken },
      cache: "no-store",
    });

    if (!response.ok) {
      await badge("!", "#ef4444");
      return;
    }

    const data = await response.json();
    const tasks = Array.isArray(data.tasks) ? data.tasks : [];

    if (tasks.length === 0) {
      await badge("•", "#737373");
      return;
    }

    await badge("1", "#c5a85a");

    for (const task of tasks.slice(0, 3)) {
      if (task.kind === "browser" && task.status === "pending") {
        await executeTask(base, agentToken, task);
      }
    }
  } catch (error) {
    await badge("!", "#ef4444");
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
  if (alarm.name === "miradge-poll") void poll();
});

void poll();
