const url = document.getElementById("url");
const token = document.getElementById("token");
const status = document.getElementById("status");

chrome.storage.local.get(["miradgeUrl", "agentToken"], (value) => {
  if (value.miradgeUrl) url.value = value.miradgeUrl;
  if (value.agentToken) {
    token.value = value.agentToken;
    status.textContent = "Connected. Waiting for MIRADGE tasks.";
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

  status.textContent = "Connected. Ordinary website navigation needs no approval.";
  chrome.runtime.sendMessage({ type: "pollNow" });
};

document.getElementById("youtube").onclick = async () => {
  chrome.runtime.sendMessage({
    type: "openUrl",
    url: "https://www.youtube.com/",
  });
};
