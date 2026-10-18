export type ScheduleFrequency = "once" | "hourly" | "daily" | "weekly";

export type ScheduledRunInput = {
  type: ScheduleFrequency;
  time: string;
  timeZone: string;
  dayOfWeek?: number | null;
  date?: string | null;
};

type LocalDateTime = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

function parseTime(value: string): { hour: number; minute: number } {
  const match = /^(?:([01]\d|2[0-3])):([0-5]\d)$/.exec(value);
  if (!match) throw new Error("Choose a valid time in HH:MM format.");
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

function localParts(date: Date, timeZone: string): LocalDateTime {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return {
    year: value("year"),
    month: value("month"),
    day: value("day"),
    hour: value("hour"),
    minute: value("minute"),
  };
}

function dateTimeAsUtc(value: LocalDateTime): number {
  return Date.UTC(value.year, value.month - 1, value.day, value.hour, value.minute);
}

function sameLocalDateTime(a: LocalDateTime, b: LocalDateTime): boolean {
  return a.year === b.year && a.month === b.month && a.day === b.day &&
    a.hour === b.hour && a.minute === b.minute;
}

/**
 * Convert a wall-clock date/time in a named timezone to an instant.
 * Normal local times converge quickly. If the selected time falls into a DST
 * spring-forward gap, use the first representable local time after the gap.
 */
function localDateTimeToUtc(target: LocalDateTime, timeZone: string): number {
  const targetAsUtc = dateTimeAsUtc(target);
  let candidate = targetAsUtc;

  for (let attempt = 0; attempt < 6; attempt += 1) {
    const actual = localParts(new Date(candidate), timeZone);
    if (sameLocalDateTime(actual, target)) return candidate;
    candidate += targetAsUtc - dateTimeAsUtc(actual);
  }

  const targetMinuteOfDay = target.hour * 60 + target.minute;
  let firstAfterGap: { timestamp: number; minuteOfDay: number } | null = null;
  // A bounded scan is only reached for an ambiguous/nonexistent DST wall time.
  for (let timestamp = candidate - 4 * HOUR; timestamp <= candidate + 4 * HOUR; timestamp += MINUTE) {
    const actual = localParts(new Date(timestamp), timeZone);
    if (actual.year !== target.year || actual.month !== target.month || actual.day !== target.day) continue;
    const minuteOfDay = actual.hour * 60 + actual.minute;
    if (minuteOfDay < targetMinuteOfDay) continue;
    if (!firstAfterGap || minuteOfDay < firstAfterGap.minuteOfDay ||
      (minuteOfDay === firstAfterGap.minuteOfDay && timestamp < firstAfterGap.timestamp)) {
      firstAfterGap = { timestamp, minuteOfDay };
    }
  }
  if (firstAfterGap) return firstAfterGap.timestamp;
  throw new Error("MIRADGE could not resolve that local schedule time. Choose another time or timezone.");
}

export function nextScheduledRun(input: ScheduledRunInput, from = new Date()): string {
  const { type, time, timeZone } = input;
  const { hour, minute } = parseTime(time);

  if (!Number.isFinite(from.getTime())) throw new Error("Invalid reference date.");
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format(from);
  } catch {
    throw new Error("Choose a valid timezone, such as Asia/Kolkata.");
  }

  if (type === "once") {
    const match = /^(\\d{4})-(\\d{2})-(\\d{2})$/.exec(input.date ?? "");
    if (!match) throw new Error("Choose a date for this one-time task.");
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const calendarDate = new Date(Date.UTC(year, month - 1, day));
    if (calendarDate.getUTCFullYear() !== year || calendarDate.getUTCMonth() !== month - 1 || calendarDate.getUTCDate() !== day) {
      throw new Error("Choose a valid date for this one-time task.");
    }
    const timestamp = localDateTimeToUtc({ year, month, day, hour, minute }, timeZone);
    if (timestamp <= from.getTime() + 30_000) throw new Error("Choose a future date and time for this one-time task.");
    return new Date(timestamp).toISOString();
  }

  if (type === "hourly") {
    const current = localParts(from, timeZone);
    // For hourly schedules, the minute portion of the selected time is used
    // every hour (e.g. selecting 09:15 means run at :15 past each hour).
    const currentMinute = current.minute;
    const hourBase = Date.UTC(current.year, current.month - 1, current.day, current.hour, 0);
    const desiredHour = currentMinute < minute ? hourBase : hourBase + HOUR;
    const hourDate = new Date(desiredHour);
    const target: LocalDateTime = {
      year: hourDate.getUTCFullYear(),
      month: hourDate.getUTCMonth() + 1,
      day: hourDate.getUTCDate(),
      hour: hourDate.getUTCHours(),
      minute,
    };
    let timestamp = localDateTimeToUtc(target, timeZone);
    if (timestamp <= from.getTime() + 30_000) {
      const nextHour = new Date(desiredHour + HOUR);
      timestamp = localDateTimeToUtc({
        year: nextHour.getUTCFullYear(),
        month: nextHour.getUTCMonth() + 1,
        day: nextHour.getUTCDate(),
        hour: nextHour.getUTCHours(),
        minute,
      }, timeZone);
    }
    return new Date(timestamp).toISOString();
  }

  if (type !== "daily" && type !== "weekly") throw new Error("Choose once, hourly, daily, or weekly.");
  if (type === "weekly" && (!Number.isInteger(input.dayOfWeek) || (input.dayOfWeek as number) < 0 || (input.dayOfWeek as number) > 6)) {
    throw new Error("Choose a day of the week for a weekly schedule.");
  }

  const current = localParts(from, timeZone);
  const targetMinute = hour * 60 + minute;
  for (let offset = 0; offset <= 8; offset += 1) {
    const day = new Date(Date.UTC(current.year, current.month - 1, current.day + offset, 12));
    const year = day.getUTCFullYear();
    const month = day.getUTCMonth() + 1;
    const date = day.getUTCDate();
    const weekday = new Date(Date.UTC(year, month - 1, date)).getUTCDay();
    if (type === "weekly" && weekday !== input.dayOfWeek) continue;

    const target: LocalDateTime = { year, month, day: date, hour, minute };
    const timestamp = localDateTimeToUtc(target, timeZone);
    if (timestamp <= from.getTime() + 30_000) continue;

    const actual = localParts(new Date(timestamp), timeZone);
    // Guard against a skipped local time near DST transitions.
    if (actual.year === year && actual.month === month && actual.day === date &&
      actual.hour * 60 + actual.minute >= targetMinute) {
      return new Date(timestamp).toISOString();
    }
  }
  throw new Error("MIRADGE could not find the next run. Check the schedule timezone and day.");
}
