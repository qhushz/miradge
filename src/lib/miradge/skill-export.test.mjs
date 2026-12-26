import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { skillSlug, skillToMarkdown, skillsToBundle } from "./skill-export.ts";

test("a learned skill becomes a valid SKILL.md with frontmatter and numbered steps", () => {
  const { name, content } = skillToMarkdown({ goal_text: "Play lofi on YouTube!", steps: ["open_app", "click:Search", "type"], uses: 3 });
  assert.equal(name, "play-lofi-on-youtube");
  assert.match(content, /^---\nname: play-lofi-on-youtube\ndescription: "/);
  assert.match(content, /\n---\n/);
  assert.match(content, /1\. open_app\n2\. click:Search\n3\. type/);
  assert.match(content, /worked 3 times/);
});

test("slugs are safe and bundles keep names unique", () => {
  assert.equal(skillSlug("  ../../etc/passwd  "), "etc-passwd");
  assert.equal(skillSlug("!!!"), "skill");
  const bundle = skillsToBundle([{ goal_text: "a task", steps: ["back", "home"] }, { goal_text: "a task", steps: ["home", "back"] }]);
  assert.equal((bundle.match(/SKILL\.md =====/g) ?? []).length, 2);
  assert.notEqual(bundle.match(/name: (\S+)/g)[0], bundle.match(/name: (\S+)/g)[1]);
});

test("the export endpoint is owner-only and download-only", async () => {
  const api = await readFile(new URL("../../routes/api/agent/skills-export.ts", import.meta.url), "utf8");
  assert.match(api, /\.eq\("user_id", uid\)/);
  assert.match(api, /Unauthorized/);
  assert.match(api, /Content-Disposition/);
});
