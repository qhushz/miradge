"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parseFastIntent } = require("./local-agent.cjs");
const { createVoiceTaskRouter } = require("./voice-task-router.cjs");

test("instant lane takes simple commands, fixes typos and Hinglish, and leaves the rest to the brain", () => {
  const cases = {
    "open youtube": "open youtube", "Hey MIRADGE, please open you tube": "open youtube", "open youtuybe in chrome": "open youtube",
    "youtube kholo": "open youtube", "open notepad please": "open notepad", "open github.com": "open github.com",
    "search prem dhillon on youtube": "search prem dhillon on youtube", "play excuse on youtuybe": "search excuse on youtube",
    "google weather today": "search weather today on google",
    "open youtube and search lofi": null, "open spotify then play music": null, "open calander": null,
    "what is the time": null, "search moose on microsoft edge": null, "open xyz": null
  };
  for (const [input, expected] of Object.entries(cases)) assert.equal(parseFastIntent(input), expected, input);
});

test("voice router runs instant commands without asking the AI", async () => {
  const ran = []; let chats = 0;
  const router = createVoiceTaskRouter({ fast: (t) => (/youtube/.test(t) ? "open youtube" : null), run: async (c) => { ran.push(c); return { ok: true, message: "Opened." }; }, chat: async () => { chats += 1; return "ai"; }, useBrain: () => true, preview: () => { throw new Error("no"); } });
  assert.equal((await router.handle("open youtube")).kind, "executed");
  assert.deepEqual(ran, ["open youtube"]);
  assert.equal(chats, 0);
  assert.equal((await router.handle("plan my week")).kind, "chat");
  assert.equal(chats, 1);
});
