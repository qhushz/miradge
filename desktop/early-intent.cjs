"use strict";
// Starts simple "open X" commands from live (partial) speech, before the user has finished and before the full
// transcript exists. It fires only when the words stop changing for `stableMs`, so a longer sentence is not cut off,
// and only for open-commands (a closed list of names), because live speech is less exact than the full transcript.
function createEarlyIntent({ parse, fire, stableMs = 550, setTimer = setTimeout, clearTimer = clearTimeout, now = Date.now }) {
  let timer = null;
  let fired = null; // { cmd, at }

  const clear = () => { if (timer) { clearTimer(timer); timer = null; } };
  return {
    start() { clear(); fired = null; },
    partial(text) {
      if (fired) return;
      clear();
      const cmd = parse(text);
      if (!cmd || !/^open /.test(cmd)) return;
      timer = setTimer(() => { timer = null; fired = { cmd, at: now() }; try { fire(cmd); } catch {} }, stableMs);
    },
    // True when the full transcript is just the command we already ran (so it must not run twice).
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

module.exports = { createEarlyIntent };
