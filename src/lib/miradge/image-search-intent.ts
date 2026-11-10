const PRONOUN = /^(?:his|her|their|its|him|them|those|these|that|this)$/i;
const COMPUTER_ACTION_FOLLOWUP = /\b(?:open|click|download|save|like|subscribe|comment|fill|submit|scroll|type|navigate|visit|upload|send|post|share|delete|edit|book|purchase|buy|play|watch)\b/i;
const GENERIC_IMAGE_REQUEST = /^\s*(?:please\s+)?(?:show|find|search(?:\s+for)?|display|get|fetch|give)\s+(?:me\s+)?(?:some|the|a|an)?\s*(?:photos?|pics?|pictures?|images?)\s*[\/!?.]*\s*$/i;
const SUBJECT_STOP_WORDS = new Set(["I", "The", "A", "An", "It", "This", "That", "Here", "Sure", "Okay", "Let", "Earlier", "Previously", "First", "Next", "Finally", "Thanks", "Please", "What", "Who", "How", "Why", "When", "Where"]);

function cleanSubject(value: string): string | null {
  const subject = value
    .replace(/^[\s"'“”‘’]+|[\s"'“”‘’]+$/g, "")
    .replace(/^(?:the|a|an)\s+/i, "")
    .replace(/['’]s$/i, "")
    .replace(/\s+(?:please|thanks|thank you)$/i, "")
    .replace(/[\/]+$/g, "")
    .replace(/[\s,;:.!?]+$/g, "")
    .trim();
  if (subject.length < 2 || subject.length > 100 || /^(?:how|what|where|when|why|who|to)\b/i.test(subject) || PRONOUN.test(subject)) return null;
  return subject;
}

function resolvePronoun(text: string, context: string, matchIndex: number): string | null {
  const prior = [text.slice(0, matchIndex), context].filter(Boolean).join("\n");
  const candidates = [
    ...prior.matchAll(/\b(?:who is|what is|tell me about|more about|explain)\s+([^?!.;\n]+)/gi),
    ...prior.matchAll(/\b(?:about|regarding|called|named)\s+((?:the\s+)?[A-Z][\p{L}\p{N}'’.-]*(?:\s+[A-Z][\p{L}\p{N}'’.-]*){0,3})/gu),
  ];
  const explicit = candidates.at(-1)?.[1];
  if (explicit) { const cleaned = cleanSubject(explicit); if (cleaned) return cleaned; }
  const priorLines = prior.split(/\n+/).map((line) => line.replace(/^\s*(?:user|assistant):\s*/i, "").trim()).filter(Boolean);
  const lastLine = priorLines.at(-1) ?? "";
  if (lastLine.length >= 2 && lastLine.length <= 60 && !/[.!?]/.test(lastLine)) {
    const standalone = cleanSubject(lastLine);
    if (standalone && !/^(?:show me|find me|search for|tell me|what is|who is)\b/i.test(standalone)) return standalone;
  }
  for (const line of [...priorLines].reverse()) {
    const named = [...line.matchAll(/\b([A-Z][\p{L}\p{N}'’.-]{2,}(?:\s+[A-Z][\p{L}\p{N}'’.-]{2,}){0,2})\b/gu)]
      .map((match) => match[1]).filter((candidate) => !SUBJECT_STOP_WORDS.has(candidate.split(/\s+/)[0]));
    if (named.length) return cleanSubject(named[0]);
  }
  return null;
}

function isAnswerToPendingImageClarification(text: string, context: string): string | null {
  const lastContextLine = context.trim().split(/\n+/).at(-1) ?? "";
  const pendingPrompt = /^assistant:\s*.*what would you like (?:some )?(?:photos?|pics?|pictures?|images?) of\s*\??\s*$/i.test(lastContextLine);
  if (!pendingPrompt || COMPUTER_ACTION_FOLLOWUP.test(text)) return null;
  return cleanSubject(text);
}

export function isImageSearchRequest(text: string): boolean {
  return GENERIC_IMAGE_REQUEST.test(text) || /\b(?:show|find|search(?:\s+for)?|display|get|fetch|give)\s+(?:me\s+)?(?:some|the|a|an)?\s*(?:photos?|pics?|pictures?|images?)\b/i.test(text);
}

export function isUnresolvedImageSearchRequest(text: string, context = ""): boolean {
  return isImageSearchRequest(text) && detectImageSearchIntent(text, context) === null;
}

export function detectImageSearchIntent(text: string, context = ""): string | null {
  if (!text || text.trim().length < 2 || COMPUTER_ACTION_FOLLOWUP.test(text)) return null;

  // The user may answer a clarification on the next turn with only the subject.
  const clarificationSubject = isAnswerToPendingImageClarification(text.trim(), context);
  if (clarificationSubject) return clarificationSubject;

  const genericMatch = GENERIC_IMAGE_REQUEST.exec(text);
  if (genericMatch) return resolvePronoun(text, context, genericMatch.index);

  // Support a factual question followed by a photo request in the same message:
  // "What is Bugatti? Show me pics" or "Who is Einstein, show me photos".
  const combinedMatch = /\b(?:what is|who is|tell me about|explain)\s+(.+?)\s*[,.!?]?\s+(?:and\s+)?(?:please\s+)?(?:show|find|search(?:\s+for)?|display|get|fetch|give)\s+(?:me\s+)?(?:some|the|a|an)?\s*(?:photos?|pics?|pictures?|images?)\b/i.exec(text);
  if (combinedMatch) return cleanSubject(combinedMatch[1]);

  const ofMatch = /\b(?:show|find|search(?:\s+for)?|display|get|fetch|give)\s+(?:me\s+)?(?:some|the|a|an)?\s*(?:photos?|pics?|pictures?|images?)\s+(?:of|for|showing)\s+(.+?)(?=$|[?.!,;])/i.exec(text);
  if (ofMatch) return cleanSubject(ofMatch[1]);

  const possessiveMatch = /\b(?:show|find|display|get|fetch|give)\s+(?:me\s+)?(?!me\b)(.+?)\s+(?:photos?|pics?|pictures?|images?)\b/i.exec(text);
  if (!possessiveMatch) return null;
  const subject = possessiveMatch[1].trim();
  return PRONOUN.test(subject) ? resolvePronoun(text, context, possessiveMatch.index) : cleanSubject(subject);
}
