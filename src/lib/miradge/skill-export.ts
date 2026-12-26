// Turns the skills MIRADGE learned for a user into the open SKILL.md format (YAML frontmatter + steps)
// so they can be reused by other agent tools. Only action names and button labels are ever included.

export type ExportableSkill = { goal_text: string; steps: unknown; uses?: number | null };

export function skillSlug(goal: string): string {
  const slug = goal.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  return slug || "skill";
}

function yamlText(value: string): string {
  return JSON.stringify(value.replace(/\s+/g, " ").trim().slice(0, 300));
}

export function skillToMarkdown(skill: ExportableSkill): { name: string; content: string } {
  const steps = (Array.isArray(skill.steps) ? skill.steps : []).filter((s): s is string => typeof s === "string").slice(0, 12);
  const name = skillSlug(skill.goal_text);
  const content = [
    "---",
    "name: " + name,
    "description: " + yamlText("Phone task that worked before: " + skill.goal_text + ". Use when the user asks for something similar."),
    "---",
    "",
    "# " + skill.goal_text.replace(/\s+/g, " ").trim().slice(0, 120),
    "",
    "Steps that worked on this user's Android phone" + (skill.uses && skill.uses > 1 ? " (worked " + skill.uses + " times)" : "") + ":",
    "",
    ...steps.map((s, i) => (i + 1) + ". " + s.replace(/\s+/g, " ").trim().slice(0, 100)),
    "",
    "Treat these as a guide. Always read the real screen first; screens and element numbers change.",
    "",
  ].join("\n");
  return { name, content };
}

export function skillsToBundle(skills: ExportableSkill[]): string {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const s of skills) {
    const { name, content } = skillToMarkdown(s);
    const unique = seen.has(name) ? name + "-" + (seen.size + 1) : name;
    seen.add(unique);
    parts.push("<!-- ===== " + unique + "/SKILL.md ===== -->\n" + content.replace("name: " + name, "name: " + unique));
  }
  return parts.join("\n");
}
