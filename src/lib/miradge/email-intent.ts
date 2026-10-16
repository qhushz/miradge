export type GmailCommand =
  | { action: "draft"; to: string; instruction: string }
  | { action: "send_draft" }
  | { action: "summarize_inbox" }
  | { action: "list_drive_files"; query: string }
  | { action: "list_calendar_events" }
  | { action: "schedule_send"; to: string | null; timeText: string };

/** Deterministic routing for explicit Gmail requests; unrelated chat stays chat. */
export function detectGmailCommand(
  input: string,
  hasPendingDraft: boolean,
): GmailCommand | null {
  const text = input.trim();

  // Intercept explicit actions before they fall through to ordinary AI chat.
  if (/\b(?:schedule|scheduled|send it at|send .* at)\b/i.test(text) && /\b(?:email|gmail|send it|send the draft|send this)\b/i.test(text)) {
    const email = /\bto\s+([^\s,;<>]+@[^\s,;<>]+\.[^\s,;<>]+)\b/i.exec(text)?.[1] ?? null;
    const time = /\b(?:at\s+)?(\d{1,2}\s*:\s*\d{2}\s*(?:a\.?m\.?|p\.?m\.?))\b/i.exec(text)?.[1]
      ?? /\bat\s+(\d{1,2}:\d{2})\b/i.exec(text)?.[1]
      ?? "";
    return { action: "schedule_send", to: email, timeText: time.trim() };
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
