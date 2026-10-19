import assert from "node:assert/strict";
import test from "node:test";

import { resolveOpenUrlCommand } from "./open-url.ts";
import { requiresAgentApproval } from "./agent-intent.ts";

const supportedCommands = [
  ["open youtube", "https://www.youtube.com/"],
  ["open gmail", "https://mail.google.com/"],
  ["open reddit", "https://www.reddit.com/"],
  ["open calendar", "https://calendar.google.com/"],
  ["open google keep", "https://keep.google.com/"],
  ["open Google Cloud Console", "https://console.cloud.google.com/"],
  ["please open the Google Cloud Console in a new tab", "https://console.cloud.google.com/"],
  ["open Google Cloud Storage", "https://console.cloud.google.com/storage/browser"],
  ["open Google Drive", "https://drive.google.com/"],
  ["open Google Docs", "https://docs.google.com/"],
  ["open google calendar", "https://calendar.google.com/"],
  ["open microsoft teams", "https://teams.microsoft.com/"],
  ["open AWS Console", "https://console.aws.amazon.com/"],
  ["open shubha.co", "https://shubha.co/"],
  ["open https://example.com/some/path", "https://example.com/some/path"],
  ["open profile of Diljit Dosanjh in insta", "https://www.instagram.com/explore/search/keyword/?q=Diljit%20Dosanjh"],
  ["open instagram and search for Taylor Swift", "https://www.instagram.com/explore/search/keyword/?q=Taylor%20Swift"],
  ["open profile of Diljit Dosanjh on TikTok", "https://www.tiktok.com/search/user?q=Diljit%20Dosanjh"],
  ["open profile of Taylor Swift on X", "https://x.com/search?q=Taylor%20Swift&f=user"],
  ["open profile of MrBeast on YouTube", "https://www.youtube.com/results?search_query=MrBeast"],
  ["open Diljit Dosanjh's Instagram profile", "https://www.instagram.com/explore/search/keyword/?q=Diljit%20Dosanjh"],
  ["open diljit dosanjh", "https://www.google.com/search?q=diljit%20dosanjh"],
];

for (const [command, expectedUrl] of supportedCommands) {
  test(`${command} resolves directly to ${expectedUrl}`, () => {
    assert.equal(resolveOpenUrlCommand(command), expectedUrl);
  });
}

test("keeps native desktop app launches on the computer-agent path", () => {
  assert.equal(resolveOpenUrlCommand("open calculator"), null);
  assert.equal(resolveOpenUrlCommand("open File Explorer"), null);
  assert.equal(resolveOpenUrlCommand("launch Google Chrome"), null);
  assert.equal(resolveOpenUrlCommand("open Windows Settings"), null);
});

test("does not treat ordinary conversation as a navigation command", () => {
  assert.equal(resolveOpenUrlCommand("Can you explain Google Cloud Console?"), null);
});

test("rejects dangerous or invalid URL targets", () => {
  assert.equal(resolveOpenUrlCommand("open javascript:alert(1)"), null);
  assert.equal(resolveOpenUrlCommand("open https://user:pass@example.com"), null);
});


test("downloads always require explicit user approval", () => {
  assert.equal(requiresAgentApproval({ actions: [{ action: "download", url: "https://example.com/report.pdf" }] }), true);
  assert.equal(requiresAgentApproval({ actions: [{ action: "download_file", url: "https://example.com/report.pdf" }] }), true);
});

test("checking an existing download can proceed without a new approval", () => {
  assert.equal(requiresAgentApproval({ actions: [{ action: "check_download", downloadId: 17 }] }), false);
});
