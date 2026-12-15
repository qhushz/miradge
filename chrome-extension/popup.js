import { normalizeAgentBase } from "./queue-utils.js";

const url = document.getElementById("url");
const token = document.getElementById("token");
const status = document.getElementById("status");
async function renderStatus() {
  const value = await chrome.storage.local.get(["connectionHealth", "lastTask"]);
  const health = value.connectionHealth;
  const task = value.lastTask;
  if (!health) {
    status.textContent = "Not checked yet. Press Connect to test the connection.";
    return;
  }
  const when = health.checkedAt ? new Date(health.checkedAt).toLocaleTimeString() : "";
  status.textContent = (health.state === "connected" ? "Connected and verified" : health.state === "error" ? "Connection error" : "Not connected") +
    (health.message ? ": " + health.message : "") + (when ? " Checked " + when + "." : "") +
    (task?.message ? " Latest task: " + task.message : "");
}

chrome.storage.local.get(["miradgeUrl", "agentToken"], (value) => {
  if (value.miradgeUrl) url.value = value.miradgeUrl;
  if (value.agentToken) token.value = value.agentToken;
  void renderStatus();
});

document.getElementById("save").onclick = async () => {
  let base;
  try { base = normalizeAgentBase(url.value); } catch { status.textContent = "Enter a valid HTTP or HTTPS MIRADGE URL."; return; }
  const secret = token.value.trim();
  if (!secret) {
    status.textContent = "Paste the pairing token from MIRADGE /agent.";
    return;
  }
  url.value = base;
  await chrome.storage.local.set({ miradgeUrl: base, agentToken: secret });
  status.textContent = "Checking connection with MIRADGE…";
  chrome.runtime.sendMessage({ type: "pollNow" }, async (result) => {
    if (chrome.runtime.lastError) {
      status.textContent = "Could not start the agent worker: " + chrome.runtime.lastError.message;
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 500));
    await renderStatus();
  });
};

document.getElementById("check").onclick = async () => {
  status.textContent = "Checking connection with MIRADGE…";
  chrome.runtime.sendMessage({ type: "pollNow" }, async () => {
    if (chrome.runtime.lastError) { status.textContent = "Agent worker error: " + chrome.runtime.lastError.message; return; }
    await new Promise(resolve => setTimeout(resolve, 500));
    await renderStatus();
  });
};


// Desktop control needs access to the pages the desktop app works on. It is optional and asked only from this button.
const desktopButton = document.getElementById("desktop");
const desktopStatus = document.getElementById("desktopStatus");
async function refreshDesktopAccess() {
  const granted = await chrome.permissions.contains({ origins: ["<all_urls>"] }).catch(() => false);
  desktopStatus.textContent = granted ? "Desktop control is on. Keep the MIRADGE desktop app open." : "Desktop control is off.";
  desktopButton.textContent = granted ? "Turn off desktop control" : "Allow desktop control";
}
desktopButton.onclick = async () => {
  const granted = await chrome.permissions.contains({ origins: ["<all_urls>"] }).catch(() => false);
  if (granted) await chrome.permissions.remove({ origins: ["<all_urls>"] }).catch(() => {});
  else await chrome.permissions.request({ origins: ["<all_urls>"] }).catch(() => false);
  await refreshDesktopAccess();
};
void refreshDesktopAccess();
