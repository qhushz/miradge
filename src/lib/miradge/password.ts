// Password policy for MIRADGE accounts.
// Weak passwords are the #1 way vibe-coded apps get popped, so the bar is high:
// 12+ chars, mixed case, a digit, a symbol, and no obvious junk.

export const MIN_PASSWORD_LENGTH = 12;

const COMMON = [
  "password",
  "123456",
  "qwerty",
  "letmein",
  "welcome",
  "admin",
  "iloveyou",
  "miradge",
  "abc123",
];

export type PasswordCheck = {
  ok: boolean;
  score: number; // 0-5
  failed: string[];
};

export function checkPassword(pw: string, email = ""): PasswordCheck {
  const failed: string[] = [];
  if (pw.length < MIN_PASSWORD_LENGTH) failed.push(`At least ${MIN_PASSWORD_LENGTH} characters`);
  if (!/[a-z]/.test(pw)) failed.push("One lowercase letter");
  if (!/[A-Z]/.test(pw)) failed.push("One uppercase letter");
  if (!/[0-9]/.test(pw)) failed.push("One number");
  if (!/[^A-Za-z0-9]/.test(pw)) failed.push("One symbol");

  const lower = pw.toLowerCase();
  if (COMMON.some((c) => lower.includes(c))) failed.push("No common words like \"password\"");
  if (/^(.)\1+$/.test(pw)) failed.push("Not a single repeated character");

  const local = email.split("@")[0]?.toLowerCase() ?? "";
  if (local.length >= 3 && lower.includes(local)) failed.push("Must not contain your email name");

  const rules = 5;
  const passedRules =
    (pw.length >= MIN_PASSWORD_LENGTH ? 1 : 0) +
    (/[a-z]/.test(pw) ? 1 : 0) +
    (/[A-Z]/.test(pw) ? 1 : 0) +
    (/[0-9]/.test(pw) ? 1 : 0) +
    (/[^A-Za-z0-9]/.test(pw) ? 1 : 0);

  return { ok: failed.length === 0, score: Math.min(rules, passedRules), failed };
}

export function strengthLabel(score: number): string {
  return ["Very weak", "Weak", "Weak", "Okay", "Strong", "Very strong"][score] ?? "Weak";
}
