export type ScheduledGmailOutcome = "sent" | "failed";

export type ScheduledGmailNoticeInput = {
  id: string;
  recipient_email: string;
  subject: string;
};

export type ScheduledGmailNotice = {
  title: string;
  body: string;
  kind: "success" | "failure";
  href: string;
  dedupeKey: string;
};

export function buildScheduledGmailNotice(
  job: ScheduledGmailNoticeInput,
  outcome: ScheduledGmailOutcome,
  reason?: string | null,
): ScheduledGmailNotice {
  const subject = job.subject.trim().slice(0, 120) || "(no subject)";
  const recipient = job.recipient_email.trim().slice(0, 254) || "the recipient";

  if (outcome === "sent") {
    return {
      title: "Scheduled email sent",
      body: `MIRADGE confirmed the email “${subject}” was sent to ${recipient}.`,
      kind: "success",
      href: "/workspace?tab=apps",
      dedupeKey: "scheduled-gmail:" + job.id + ":sent",
    };
  }

  return {
    title: "Scheduled email failed",
    body: (`MIRADGE couldn't confirm sending “${subject}” to ${recipient}. ${reason?.trim() || "Check Gmail Sent and the schedule status before trying again."}`).slice(0, 2000),
    kind: "failure",
    href: "/workspace?tab=apps",
    dedupeKey: "scheduled-gmail:" + job.id + ":failed",
  };
}
