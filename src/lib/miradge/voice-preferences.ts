export const VOICE_OPTIONS = [
  { id: "aria", label: "Aria · warm female" },
  { id: "sarah", label: "Sarah · soft female" },
  { id: "lily", label: "Lily · bright female" },
  { id: "roger", label: "Roger · deep male" },
  { id: "george", label: "George · calm male" },
  { id: "charlie", label: "Charlie · playful male" },
] as const;

export type MiradgeVoiceId = (typeof VOICE_OPTIONS)[number]["id"];
export const DEFAULT_VOICE_STORAGE_KEY = "miradge-default-voice";

export function isMiradgeVoiceId(value: unknown): value is MiradgeVoiceId {
  return typeof value === "string" && VOICE_OPTIONS.some((voice) => voice.id === value);
}

export function readDefaultVoice(): MiradgeVoiceId {
  if (typeof window === "undefined") return "aria";
  const stored = window.localStorage.getItem(DEFAULT_VOICE_STORAGE_KEY);
  return isMiradgeVoiceId(stored) ? stored : "aria";
}
