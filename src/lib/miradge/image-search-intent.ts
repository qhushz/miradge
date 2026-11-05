const PRONOUN = /^(?:his|her|their|its|him|them|those|these|that|this)$/i;
const COMPUTER_ACTION_FOLLOWUP = /\b(?:open|click|download|save|like|subscribe|comment|fill|submit|scroll|type|navigate|visit|upload|send|post|share|delete|edit|book|purchase|buy|play|watch)\b/i;

function cleanSubject(value: string): string | null {
  const subject = value
    .replace(/^[\s"'“”‘’]+|[\s"'“”‘’]+$/g, "")
    .replace(/^(?:the|a|an)\s+/i, "")
    .replace(/['’]s$/i, "")
    .replace(/\s+(?:please|thanks|thank you)$/i, "")
    .trim();
  if (subject.length < 2 || subject.length > 100) return null;
  if (/^(?:how|what|where|when|why|who|to)\b/i.test(subject)) return null;
  if (PRONOUN.test(subject)) return null;
  return subject;
}

function resolvePronoun(text: string, context: string, matchIndex: number): string | null {
  const prior = [text.slice(0, matchIndex), context].filter(Boolean).join("\n");
  const candidates = [
    ...prior.matchAll(/\b(?:who is|what is|tell me about|more about)\s+([^?!.;\n]+)/gi),
  ];
  const last = candidates.at(-1)?.[1];
  return last ? cleanSubject(last) : null;
}

/**
 * Detect image retrieval only when the user explicitly asks to see/find photos.
 * Generic questions and image-generation prompts must not trigger this path.
 */
export function detectImageSearchIntent(text: string, context = ""): string | null {
  if (!text || text.trim().length < 4) return null;
  if (COMPUTER_ACTION_FOLLOWUP.test(text)) return null;

  const ofPattern = /\b(?:show|find|search(?:\s+for)?|display|get|fetch|give)\s+(?:me\s+)?(?:some|the|a|an)?\s*(?:photos?|pics?|pictures?|images?)\s+(?:of|for|showing)\s+(.+?)(?=$|[?.!,;])/i;
  const ofMatch = ofPattern.exec(text);
  if (ofMatch) return cleanSubject(ofMatch[1]);

  const possessivePattern = /\b(?:show|find|display|get|fetch|give)\s+(?:me\s+)?(?!me\b)(.+?)\s+(?:photos?|pics?|pictures?|images?)\b/i;
  const possessiveMatch = possessivePattern.exec(text);
  if (!possessiveMatch) return null;

  const subject = possessiveMatch[1].trim();
  if (PRONOUN.test(subject)) {
    return resolvePronoun(text, context, possessiveMatch.index);
  }
  return cleanSubject(subject);
}
