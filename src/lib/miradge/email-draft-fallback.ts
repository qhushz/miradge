export type DeterministicEmailDraft = {
  subject: string;
  body: string;
};

/**
 * Conservative email fallback for provider outages.
 * It only formats the user's supplied instruction; it does not invent dates,
 * promises, recipients, attachments, or other facts. The returned draft still
 * must be reviewed and explicitly sent by the user.
 */
export function buildDeterministicEmailFallback(
  instruction: string,
): DeterministicEmailDraft | null {
  const source = instruction.trim().replace(/\s+/g, " ");
  if (!source) return null;

  const content = source
    .replace(/^(?:please\s+)?(?:tell|let)\s+(?:them|him|her|the recipient)\s+(?:know\s+)?(?:that\s+)?/i, "")
    .replace(/^(?:please\s+)?(?:say|write|mention|include)\s+(?:that\s+)?/i, "")
    .trim();

  if (!content) return null;

  const firstCharacter = content.charAt(0);
  const sentence = (/^[A-Z]/.test(firstCharacter)
    ? content
    : firstCharacter.toLocaleUpperCase() + content.slice(1)
  ).replace(/\s*([.!?])?$/, (_match, punctuation: string | undefined) => punctuation ? punctuation : ".");

  const subjectSource = sentence.split(/(?<=[.!?])\s+/)[0]
    .replace(/[.!?]+$/, "")
    .trim();
  const subject = subjectSource.length <= 80
    ? subjectSource
    : subjectSource.slice(0, 77).replace(/\s+\S*$/, "") + "...";

  if (!subject) return null;

  return {
    subject,
    body: ["Hello,", "", sentence, "", "Best regards,", "[Your Name]"].join("\n"),
  };
}
