export type ScheduleOutcome = "reminder" | "success" | "failure" | "skipped";

export type ScheduleNotificationContent = {
  title: string;
  body: string;
  kind: "reminder" | "success" | "failure" | "skipped";
  href: string | null;
};

/**
 * Natural-language reminder jobs should behave like alarms, not spend model
 * credits generating a report that nobody asked for.
 */
export function buildReminderCopy(
  name: string,
  goal: string,
): { title: string; body: string } | null {
  const prefix = /^\s*(?:please\s+)?(?:remind me (to|about|of)\b|set (?:a )?reminder(?: (to|for))?\b|create (?:a )?reminder(?: (to|for))?\b|alarm (for|to)\b|wake me(?: up)?\b|don't forget to\b)\s*/i;
  const match = prefix.exec(goal);
  if (!match) return null;

  const intent = (match[1] || match[2] || match[3] || match[4] || match[5] || "").toLowerCase();
  const action = goal
    .slice(match[0].length)
    .replace(/\s+(?:in|inside) (?:the )?chat\s*$/i, "")
    .replace(/\s+at\s+\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?)?\s*$/i, "")
    .replace(/[.!?\s]+$/g, "")
    .trim();

  if (!action) return null;

  const useTo = intent === "to" || /^(?:wake me|don't forget)/i.test(match[0]) ||
    /^set |^create /i.test(match[0]);
  const body = useTo ? "Time to " + action + "." : "Time for " + action + ".";
  return {
    title: "Reminder: " + (name.trim() || action).slice(0, 140),
    body: body.slice(0, 2000),
  };
}

export function buildScheduleNotification(
  name: string,
  goal: string,
  outcome: ScheduleOutcome,
  error?: string | null,
): ScheduleNotificationContent {
  if (outcome === "reminder") {
    const reminder = buildReminderCopy(name, goal) ?? {
      title: "Reminder: " + (name.trim() || "MIRADGE reminder").slice(0, 140),
      body: ("Time to " + (goal.trim() || name.trim()) + ".").slice(0, 2000),
    };
    return { ...reminder, kind: "reminder", href: null };
  }

  if (outcome === "success") {
    return {
      title: "Scheduled task completed: " + name.slice(0, 125),
      body: "MIRADGE finished the scheduled task and saved its result in Artifacts.",
      kind: "success",
      href: "/workspace?tab=artifacts",
    };
  }

  if (outcome === "skipped") {
    return {
      title: "Scheduled task skipped: " + name.slice(0, 125),
      body: (error || "The task could not run, so MIRADGE skipped this occurrence.").slice(0, 2000),
      kind: "skipped",
      href: "/workspace?tab=schedules",
    };
  }

  return {
    title: "Scheduled task failed: " + name.slice(0, 125),
    body: (error || "MIRADGE could not complete this scheduled task.").slice(0, 2000),
    kind: "failure",
    href: "/workspace?tab=schedules",
  };
}
