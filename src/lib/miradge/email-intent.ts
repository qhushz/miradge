export type GmailCommand =
  | { action: "draft"; to: string; instruction: string }
  | { action: "send_draft" }
  | { action: "summarize_inbox" };

/** Deterministic routing for explicit Gmail requests; unrelated chat stays chat. */
export function detectGmailCommand(
  input: string,
  hasPendingDraft: boolean,
): GmailCommand | null {
  const text = input.trim();

  const draft = /^(?:please\s+)?(?:draft|write|compose|prepare)\s+(?:me\s+)?(?:a|an|the)?\s*(?:email|e-?mail|mail)\s+to\s+([^\s,;<>]+)([\s\S]*)$/i.exec(text);
  if (draft) {
    const to = draft[1].trim().replace(/[.,;]+$/, "");
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(to)) return null;
    let instruction = draft[2].trim().replace(/^[\s,;:.!?-]+/, "");
    instruction = instruction.replace(
      /^(?:about|regarding|for|saying|to say|with subject|subject(?: line)?(?: is)?|that says|and say|and tell (?:them|him|her)(?: that)?|tell (?:them|him|her)(?: that)?)\s*:?\s*/i,
      "",
    ).trim();
    return { action: "draft", to, instruction };
  }

  // A bare "send" is an explicit confirmation only when MIRADGE has a
  // persisted pending draft. Without one, it remains ordinary chat.
  if (hasPendingDraft && /^(?:please\s+)?(?:send|send it|send it now|send the draft|send this draft|send that draft|send the email|send this email|send that email)[.!]?$/i.test(text)) {
    return { action: "send_draft" };
  }

  if (/\b(?:what(?:'s| is) (?:the )?(?:last|latest|most recent) (?:mail|email|message)(?: we| i)? (?:received|got)|what (?:was|is) (?:the )?(?:last|latest|most recent) (?:mail|email|message)(?: that)? (?:we|i) received|show (?:me )?(?:the )?(?:last|latest|most recent) (?:mail|email|message)(?: we| i)? (?:received|got)|last (?:mail|email|message) (?:we|i) received|tell me about (?:the )?(?:emails?|messages?) (?:we |i )?(?:received|got)|what (?:emails?|messages?) (?:have we )?(?:received|got)|(?:summari[sz]e|summarize) (?:my |our )?(?:emails?|inbox|mail)|check (?:my |our )?(?:gmail|inbox|emails?)|(?:read|review) (?:my |our )?(?:latest |new |recent )?(?:emails?|messages?)|what (?:did|does) (?:the |a )?(?:client|customer) ask(?:s)?|what (?:the )?(?:client|customer) asks?|what is the client asking)\b/i.test(text)) {
    return { action: "summarize_inbox" };
  }

  return null;
}
