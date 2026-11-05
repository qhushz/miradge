const url = document.getElementById("url");
const token = document.getElementById("token");
const status = document.getElementById("status");
function normalizeAgentBase(value) {
 const raw=typeof value==="string"&&value.trim()?value.trim():"https://www.miradge.in";
 const input=/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)?raw:"https://"+raw;
 const url=new URL(input);
 if(url.protocol!=="https:"&&url.protocol!=="http:")throw new Error("MIRADGE URL must use HTTP or HTTPS.");
 if(url.hostname.toLowerCase()==="miradge.in"){url.hostname="www.miradge.in";url.protocol="https:";}
 return url.origin;
}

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
