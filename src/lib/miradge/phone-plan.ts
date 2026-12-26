// Planning for heavy phone goals. The planner sees only the user's goal (never screen text),
// so websites and apps cannot write into the plan.

const CONNECTORS = /\b(and|then|after that|also|aur|phir|fir|uske baad|&)\b/gi;

/** Multi-part or long goals get a written plan first; short single jobs go straight to action. */
export function isHeavyGoal(goal: string): boolean {
  const g = goal.trim();
  if (g.length >= 90) return true;
  return (g.match(CONNECTORS)?.length ?? 0) >= 2;
}

export const PHONE_PLAN_PROMPT = [
  "You plan tasks for MIRADGE, an agent that operates an Android phone through its screen.",
  'Reply with JSON only: {"plan":["step 1","step 2"]}.',
  "Write 3 to 8 short, ordered checkpoints (each under 140 characters) that, done in order, finish the goal.",
  "Each checkpoint names an app or screen and the outcome to reach, for example: Open WhatsApp and find the chat with Mom.",
  "Put anything risky (sending, paying, deleting, posting) as its own checkpoint that says it needs the user's approval.",
  "Never plan to type passwords, OTPs, card numbers or PINs; add a checkpoint that asks the user to do that part.",
  "Do not include explanations or any text outside the JSON.",
].join("\n");

export function extractPlan(text: string): string[] | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const o = JSON.parse(text.slice(start, end + 1));
    if (!o || !Array.isArray(o.plan)) return null;
    const steps = o.plan
      .filter((s: unknown): s is string => typeof s === "string")
      .map((s: string) => s.replace(/\s+/g, " ").trim().slice(0, 140))
      .filter(Boolean)
      .slice(0, 8);
    return steps.length >= 2 ? steps : null;
  } catch {
    return null;
  }
}

export function formatPlan(plan: string[]): string {
  return "PLAN (follow in order; say which checkpoint you are on in your summary; the real screen always wins):\n" +
    plan.map((s, i) => (i + 1) + ". " + s).join("\n");
}
