const url = document.getElementById("url");
const token = document.getElementById("token");
const status = document.getElementById("status");
const connection = document.getElementById("connection");
const last = document.getElementById("last");

chrome.storage.local.get(["miradgeUrl", "agentToken"], (value) => {
  if (value.miradgeUrl) url.value = value.miradgeUrl;
  if (value.agentToken) {
    token.value = value.agentToken;
    status.textContent = "Connected. Waiting for MIRADGE tasks.";
    connection.textContent = "Status: connected";
  }
  if (value.lastTask) {
    last.textContent = value.lastTask.message + " · " + new Date(value.lastTask.at).toLocaleString();
  }
});

document.getElementById("save").onclick = async () => {
  const base = url.value.trim().replace(/\/$/, "");
  const secret = token.value.trim();

  if (!secret) {
    status.textContent = "Paste the pairing token from MIRADGE /agent.";
    return;
  }

  await chrome.storage.local.set({
    miradgeUrl: base,
    agentToken: secret,
  });

  status.textContent = "Connected. Waiting for MIRADGE execution tasks.";
  connection.textContent = "Status: connected";
  chrome.runtime.sendMessage({ type: "pollNow" });
};

document.getElementById("youtube").onclick = async () => {
  chrome.runtime.sendMessage({
    type: "openUrl",
    url: "https://www.youtube.com/",
  });
};


document.getElementById("poll").onclick = async () => {
  const result = await chrome.runtime.sendMessage({ type: "pollNow" });
  status.textContent = result?.ok ? "MIRADGE task check completed." : (result?.error || "Task check failed.");
};

setInterval(async () => {
  const value = await chrome.storage.local.get(["lastTask"]);
  if (value.lastTask) last.textContent = value.lastTask.message + " · " + new Date(value.lastTask.at).toLocaleString();
}, 1500);
