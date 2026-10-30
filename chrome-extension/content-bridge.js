// Wake the paired worker immediately when a task is created in the MIRADGE web app.
// Only accept same-window messages from the exact MIRADGE page origin.
window.addEventListener("message", (event) => {
  if (event.source !== window || event.origin !== window.location.origin) return;
  const message = event.data;
  if (
    !message ||
    message.source !== "miradge-web" ||
    message.type !== "wake-agent" ||
    typeof message.taskId !== "string" ||
    message.taskId.length > 100
  ) return;

  chrome.runtime.sendMessage({ type: "pollNow", taskId: message.taskId }, () => {
    void chrome.runtime.lastError;
  });
});
