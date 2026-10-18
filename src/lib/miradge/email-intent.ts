export type GmailCommand =
  | { action: "draft"; to: string; instruction: string; subject?: string }
  | { action: "send_direct"; to: string; subject: string }
  | { action: "send_draft" }
  | { action: "summarize_inbox" }
  | { action: "list_drive_files"; query: string }
  | { action: "list_calendar_events" }
  | { action: "create_calendar_event"; title: string; date: string }
  | { action: "schedule_send"; to: string | null; timeText: string; dateText: string | null; subject: string; body: string };

/** Deterministic routing for explicit Gmail requests; unrelated chat stays chat. */
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

function parseEventDate(text: string, now: Date): string | null {
  const match = /\b(?:on|for)\s+(?:(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]{3,9})|([a-z]{3,9})\s+(\d{1,2})(?:st|nd|rd|th)?)(?:,?\s+(\d{4}))?\b/i.exec(text);
  if (!match) return null;
  const day = Number(match[1] ?? match[4]);
  const monthText = (match[2] ?? match[3] ?? "").toLowerCase();
  const month = MONTHS.findIndex((name) => name.startsWith(monthText));
  if (month < 0 || day < 1 || day > 31) return null;

  let year = match[5] ? Number(match[5]) : now.getUTCFullYear();
  let candidate = new Date(Date.UTC(year, month, day));
  if (candidate.getUTCMonth() !== month || candidate.getUTCDate() !== day) return null;

  if (!match[5]) {
    const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    if (candidate.getTime() < today) {
      year += 1;
      candidate = new Date(Date.UTC(year, month, day));
      if (candidate.getUTCMonth() !== month || candidate.getUTCDate() !== day) return null;
    }
  }
  return candidate.toISOString().slice(0, 10);
}

export function detectGmailCommand(
  input: string,
  hasPendingDraft: boolean,
  now = new Date(),
): GmailCommand | null {
  const text = input.trim();

  // Only route a scheduled send when the message itself starts as an email-scheduling
  // command. Long audit prompts often mention "schedule", Gmail, and sending in
  // separate sections; keyword co-occurrence must not hijack those prompts.
  const recipientMatch = /\bto\s+([^\s,;<>]+@[^\s,;<>]+\.[^\s,;<>]+)\b/i.exec(text);
  const startsWithEmailSchedule =
    /^(?:please\s+)?(?:schedule|set up|arrange)\s+(?:(?:a|an|the|this|that|my|your)\s+)?(?:google\s+)?(?:email|e-?mail|mail|gmail|message|draft)\b/i.test(text) ||
    /^(?:please\s+)?send\s+(?:the\s+)?(?:email|e-?mail|draft)\b.*\b(?:at|on|today|tomorrow)\b/i.test(text) ||
    (/^(?:please\s+)?schedule\s+this\s+again\b/i.test(text) && Boolean(recipientMatch) && /\bsend it at\b/i.test(text));

  if (startsWithEmailSchedule) {
    const email = recipientMatch?.[1] ?? null;
    const time = /\b(?:at\s+)?(\d{1,2}\s*:\s*\d{2}\s*(?:a\.?m\.?|p\.?m\.?))\b/i.exec(text)?.[1]
      ?? /\bat\s+(\d{1,2}:\d{2})\b/i.exec(text)?.[1]
      ?? "";
    const dateMatch = /\b(?:today|tomorrow|on\s+\d{1,2}(?:st|nd|rd|th)?\s+[a-z]{3,9}(?:,?\s+\d{4})?|on\s+[a-z]{3,9}\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?)\b/i.exec(text);
    const quotedSubject = /\bsubject(?:\s+is)?\s*[:=]?\s*["“]([^"”]+)["”]/i.exec(text)?.[1];
    const plainSubject = /\bsubject(?:\s+is)?\s*[:=]?\s*(.+)$/i.exec(text)?.[1]?.trim().replace(/^["“]|["”]$/g, "").replace(/[.!?]+$/, "");
    const subject = (quotedSubject ?? plainSubject ?? "").trim().slice(0, 250);
    const quotedBody = /\b(?:body|message)\s*(?:is|:)?\s*["“]([^"”]*)["”]/i.exec(text)?.[1] ?? "";
    return {
      action: "schedule_send",
      to: email,
      timeText: time.trim(),
      dateText: dateMatch?.[0] ?? null,
      subject,
      body: quotedBody.trim().slice(0, 8000),
    };
  }

  if (/\b(?:add|create|make|schedule|put)\s+(?:(?:a|an|new)\s+)?(?:google\s+)?(?:calendar\s+)?event\b/i.test(text)) {
    const date = parseEventDate(text, now);
    const rawTitle = /\b(?:named|called|titled)\s+(.+)$/i.exec(text)?.[1]
      ?? text.replace(/^.*?\bevent\b/i, "").trim();
    const withoutDate = rawTitle.replace(/\s+(?:on|for)\s+\d{1,2}(?:st|nd|rd|th)?\s+[a-z]{3,9}(?:,?\s+\d{4})?\s*$/i, "").trim();
    const title = withoutDate.replace(/[.!?]+$/, "").trim();
    return { action: "create_calendar_event", title, date: date ?? "" };
  }


  if (/\b(?:check|show|list|find|read|view|open|what(?:'s| is| are)|any|upcoming)\b/i.test(text) && /\b(?:google\s+)?calendar\b/i.test(text)) {
    return { action: "list_calendar_events" };
  }

  if (/\b(?:check|show|list|find|search|look for|are there|is there)\b/i.test(text) && /\b(?:google\s+)?drive\b/i.test(text) && /\b(?:file|files|document|documents|folder|folders|anything|what(?:'s| is)|there|named|called|containing)\b/i.test(text)) {
    const quoted = /(?:named|called|containing|for)\s+["“']([^"”']+)["”']/i.exec(text)?.[1];
    const named = /\b(?:named|called|containing)\s+(.+?)\s*$/i.exec(text)?.[1];
    return { action: "list_drive_files", query: (quoted ?? named ?? "").trim() };
  }

  // Route image/file email requests to Gmail before they reach the vision model.
  // The attached file itself is passed separately by Chat.tsx to the Gmail draft API.
  const attachAndSend = /^(?:please\s+)?(?:attach|draft|email|send)\s+(?:this|the|attached)\s+(?:image|photo|picture|file)(?:\s+and\s+(?:send|draft|email)\s+(?:it|this|the image|the file))?\s+to\s+([^\s,;<>]+)([\s\S]*)$/i.exec(text);
  if (attachAndSend) {
    const to = attachAndSend[1].trim().replace(/[.,;]+$/, "");
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(to)) return null;
    return {
      action: "draft",
      to,
      instruction: "Send the attached image or file." + (attachAndSend[2]?.trim() ? " " + attachAndSend[2].trim() : ""),
    };
  }

  const subjectOnly = /^(?:please\s+)?(send|draft|write|compose|prepare)\s+(?:(?:me)\s+)?(?:a|an|the)?\s*(?:email|e-?mail|mail|gmail)\s+to\s+([^\s,;<>]+)\s*(?:[,;]?\s*(?:with\s+)?subject(?:\s+line)?(?:\s+is)?\s*[:=]?\s*([^,;]+?))?[.!]?$/i.exec(text);
  if (subjectOnly && subjectOnly[3]) {
    const operation = subjectOnly[1].toLowerCase();
    const to = subjectOnly[2].trim().replace(/[.,;]+$/, "");
    const subject = subjectOnly[3].trim().replace(/[.!?]+$/, "").slice(0, 250);
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(to) || !subject || /[\r\n]/.test(subject)) return null;
    if (operation === "send") return { action: "send_direct", to, subject };
    return { action: "draft", to, instruction: "", subject };
  }

  const draft = /^(?:please\s+)?(?:draft|write|compose|prepare)\s+(?:me\s+)?(?:a|an|the)?\s*(?:email|e-?mail|mail|gmail)\s+to\s+([^\s,;<>]+)([\s\S]*)$/i.exec(text);
  if (draft) {
    const to = draft[1].trim().replace(/[.,;]+$/, "");
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(to)) return null;
    let instruction = draft[2].trim().replace(/^[\s,;:.!?-]+/, "");
    instruction = instruction.replace(
      /^(?:about|regarding|for|of|saying|to say|with subject|subject(?: line)?(?: is)?|that says|and say|and tell (?:them|him|her)(?: that)?|tell (?:them|him|her)(?: that)?)\s*:?\s*/i,
      "",
    ).trim();
    return { action: "draft", to, instruction };
  }

  // A bare "send" is an explicit confirmation only when MIRADGE has a
  // persisted pending draft. Without one, it remains ordinary chat.
  if (hasPendingDraft && /^(?:please\s+)?(?:send|send it|send it now|now send it|now send|send the draft|send this draft|send that draft|send the email|send this email|send that email)[.!]?$/i.test(text)) {
    return { action: "send_draft" };
  }

  const inboxIntents = [
    /\bwhat(?:'s| is| was) (?:the )?(?:last|latest|most recent) (?:mail|email|message)(?: that)? (?:we|i|you) (?:received|got)\b/i,
    /\b(?:please\s+)?(?:check|show|read|open|fetch|get|find|review|summari[sz]e|summarize) (?:me )?(?:the )?(?:(?:my|our|the) )?(?:last|latest|most recent|newest|recent) (?:mail|email|message)(?:s)?(?: that)?(?:(?: we| i| you) (?:received|got)| (?:came in|arrived))?\b/i,
    /\b(?:check|show|read|open|fetch|get|find|review) (?:me )?(?:the )?(?:last|latest|most recent|newest|recent) (?:received|incoming) (?:mail|email|message)\b/i,
    /\b(?:last|latest|most recent|newest) (?:mail|email|message)(?: we| i| you)? (?:received|got)\b/i,
    /\b(?:tell me about|what about|show me) (?:the )?(?:emails?|messages?) (?:we |i |you )?(?:received|got)\b/i,
    /\bwhat (?:emails?|messages?) (?:have we |have i |have you )?(?:received|got)\b/i,
    /\bwhat (?:email|mail|message) did (?:i|we|you) (?:receive|received|get) (?:last|most recently)\b/i,
    /\b(?:check|show|read|review|summari[sz]e|summarize) (?:my|our|the) (?:gmail|inbox|emails?|messages?)\b/i,
    /\b(?:summari[sz]e|summarize) (?:my |our )?(?:emails?|inbox|mail)\b/i,
    /\bcheck (?:my |our |the )?(?:gmail|inbox|emails?)\b/i,
    /\b(?:read|review) (?:my |our |the )?(?:latest |new |recent |last )?(?:emails?|messages?)\b/i,
    /\bwhat (?:did|does) (?:the |a )?(?:client|customer) ask(?:s)?\b/i,
    /\bwhat (?:the )?(?:client|customer) asks?\b/i,
    /\bwhat is the client asking\b/i,
  ];
  if (inboxIntents.some((pattern) => pattern.test(text))) {
    return { action: "summarize_inbox" };
  }

  return null;
}
