import assert from "node:assert/strict";
import test from "node:test";

import { nextScheduledRun } from "./scheduling.ts";

test("daily schedules honor a named timezone and selected local time", () => {
  assert.equal(
    nextScheduledRun(
      { type: "daily", time: "09:15", timeZone: "Asia/Kolkata" },
      new Date("2026-10-17T00:00:00.000Z"),
    ),
    "2026-10-17T03:45:00.000Z",
  );
});

test("daily schedules move to the next local day when today's time passed", () => {
  assert.equal(
    nextScheduledRun(
      { type: "daily", time: "09:15", timeZone: "Asia/Kolkata" },
      new Date("2026-10-17T06:00:00.000Z"),
    ),
    "2026-10-18T03:45:00.000Z",
  );
});

test("weekly schedules respect the selected weekday in the user's timezone", () => {
  assert.equal(
    nextScheduledRun(
      { type: "weekly", time: "09:00", timeZone: "Asia/Kolkata", dayOfWeek: 1 },
      new Date("2026-10-17T00:00:00.000Z"),
    ),
    "2026-10-19T03:30:00.000Z",
  );
});

test("hourly schedules run at the selected minute every hour", () => {
  assert.equal(
    nextScheduledRun(
      { type: "hourly", time: "09:15", timeZone: "UTC" },
      new Date("2026-10-17T04:20:00.000Z"),
    ),
    "2026-10-17T05:15:00.000Z",
  );
});

test("one-time schedules honor the selected timezone and date", () => {
  assert.equal(
    nextScheduledRun(
      { type: "once", date: "2026-10-19", time: "09:30", timeZone: "Asia/Kolkata" },
      new Date("2026-10-18T10:00:00.000Z"),
    ),
    "2026-10-19T04:00:00.000Z",
  );
});

test("one-time schedules reject past dates instead of silently moving them", () => {
  assert.throws(
    () => nextScheduledRun(
      { type: "once", date: "2026-10-17", time: "09:00", timeZone: "Asia/Kolkata" },
      new Date("2026-10-18T10:00:00.000Z"),
    ),
    /future date and time/i,
  );
});

test("one-time schedules reject missing and invalid dates", () => {
  assert.throws(
    () => nextScheduledRun({ type: "once", time: "09:00", timeZone: "UTC" }),
    /choose a date/i,
  );
  assert.throws(
    () => nextScheduledRun({ type: "once", date: "2026-02-30", time: "09:00", timeZone: "UTC" }),
    /valid date/i,
  );
});

test("invalid time and timezone are rejected rather than silently changed", () => {
  assert.throws(
    () => nextScheduledRun({ type: "daily", time: "25:61", timeZone: "Asia/Kolkata" }),
    /valid time/i,
  );
  assert.throws(
    () => nextScheduledRun({ type: "daily", time: "09:00", timeZone: "Not/A_Timezone" }),
    /valid timezone/i,
  );
});

test("scheduled failures refund only a resource that was actually reserved", async () => {
  const { readFileSync } = await import("node:fs");
  const cronSource = readFileSync(new URL("../../routes/api/cron.ts", import.meta.url), "utf8");
  assert.match(cronSource, /let reservedResource: "cowork" \| "research" \| null = null;/);
  assert.match(cronSource, /reservedResource = resource;\s*const result = isResearch/);
  assert.match(cronSource, /if \(reservedResource\) \{\s*await refundScheduledCredits\(schedule\.user_id, reservedResource\);/);
});
