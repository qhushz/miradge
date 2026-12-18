"use strict";
// Starts safe, reversible "open X" commands from live partial speech.
// It may extract the app/site prefix from a compound sentence ("open WhatsApp and call..."),
// but it never extracts or runs the consequential part of that sentence.
function parseEarlyOpen(text, parse) {
  const full = parse(text);
  if (full && /^open /.test(full)) return full;
  const prefix = String(text || "").trim().match(/^(?:(?:hey|hi|ok|okay)\\s+)?(?:miradge\\s*,?\\s*)?(?:please\\s+)?(?:open|launch|start)\\s+(.+?)\\s+(?:and|then|after that|aur phir|phir)\\b/i);
  if (!prefix) return null;
  const candidate = parse("open " + prefix[1].trim());
  return candidate && /^open /.test(candidate) ? candidate : null;
}

function createEarlyIntent({ parse, fire, stableMs = 180, setTimer = setTimeout, clearTimer = clearTimeout, now = Date.now }) {
  let timer = null;
  let fired = null;

  const clear = () => { if (timer) { clearTimer(timer); timer = null; } };
  return {
    start() { clear(); fired = null; },
    partial(text) {
      if (fired) return;
      clear();
      const cmd = parseEarlyOpen(text, parse);
      if (!cmd) return;
      timer = setTimer(() => {
        timer = null;
        fired = { cmd, at: now() };
        try { fire(cmd); } catch {}
      }, stableMs);
    },
    // A simple final transcript matching the already-run command is suppressed.
    // A longer compound transcript is deliberately sent to the full agent.
    handledByEarly(transcript) {
      clear();
      const hit = fired && now() - fired.at < 30000 && parse(transcript) === fired.cmd;
      fired = null;
      return Boolean(hit);
    },
    hasFired: () => Boolean(fired),
    stop: clear
  };
}

module.exports = { createEarlyIntent, parseEarlyOpen };
