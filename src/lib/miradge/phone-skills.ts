// Proven step recipes for common phone jobs. They are hints for the planner, never actions:
// the model still reads the real screen, and every action still goes through the same safety checks.

export type PhoneSkill = { id: string; match: RegExp; recipe: string };

export const PHONE_SKILLS: PhoneSkill[] = [
  {
    id: "whatsapp-message",
    match: /\b(whats\s?app|wa)\b.*\b(message|msg|text|send|bhej)|\b(message|msg|text|send|bhej)\b.*\b(on|in|via)\s+whats\s?app/i,
    recipe: "open_app WhatsApp. Tap the search icon (top right) or the contact in the chats list. Type the contact name, open the matching chat by tapping the name text (never the round profile photo, which only shows a picture). Tap the message field, type the text. The send button is risky: put it alone as the last action so the user confirms. Verify the message shows in the chat.",
  },
  {
    id: "open-chat",
    match: /\b(open|kholo|show)\b.*\b(chat|conversation)\b|\b(chat|conversation)\s+(of|with)\b|\b(ki|ka)\s+chat\b/i,
    recipe: "open_app the messaging app (WhatsApp unless another is named). Tap the search icon, type the person's name, then tap the CHAT ROW by its name text in the results. NEVER tap the round profile photo at the left of a row: it only opens a picture preview; if a photo preview opens, press back and tap the name text instead. Verify the conversation screen shows the name in its header and a message box at the bottom.",
  },
  {
    id: "youtube-search",
    match: /\byoutube\b.*\b(search|play|find|dhundh|chala)|\b(search|play|find)\b.*\bon youtube\b/i,
    recipe: "open_app YouTube. Tap the search icon. Type the query, then press the keyboard search/enter or tap the first suggestion. If asked to play, tap the first relevant video result. Verify a video page or results list is visible.",
  },
  {
    id: "google-search",
    match: /\b(google|search)\b.*\b(for|about)\b|\bgoogle\s+\S+/i,
    recipe: "open_app Chrome (or Google). Tap the address/search bar, type the query, submit with the keyboard search key or first suggestion. Read the results from the screen and answer in summary with done:true.",
  },
  {
    id: "settings-toggle",
    match: /\b(turn|switch|toggle)\s+(on|off)\b.*\b(wi-?fi|bluetooth|hotspot|airplane|flight mode|do not disturb|dnd|location|nfc|data)\b|\b(wi-?fi|bluetooth|hotspot|airplane|dnd)\s+(on|off|chalu|band)\b/i,
    recipe: "Swipe is not available: open_app Settings, tap the matching entry (Wi-Fi, Bluetooth, Connection & sharing…), then read the switch element's 'on' flag and tap it only if it is not already in the wanted state. Verify the switch's on flag changed.",
  },
  {
    id: "alarm",
    match: /\b(set|create|add)\b.*\balarm\b|\balarm\b.*\b(set|lagao|laga)\b/i,
    recipe: "open_app Clock. Go to the Alarm tab, tap the add (+) button, set the time with the picker or typed digits, confirm with OK/Save. Verify the new alarm row shows the right time and is on.",
  },
  {
    id: "navigate",
    match: /\b(navigate|directions?|route|take me|rasta)\b.*\b(to|tak)\b|\bmaps?\b.*\b(to|for)\b/i,
    recipe: "open_app Maps. Tap the search box, type the place, tap the matching suggestion, then tap Directions and choose the travel mode. Starting navigation is fine; do not share location.",
  },
  {
    id: "camera",
    match: /\b(take|click|capture)\b.*\b(photo|picture|selfie|pic)\b/i,
    recipe: "open_app Camera. If a selfie is asked, tap the camera-flip control. Tap the shutter button once. Verify the gallery thumbnail changed.",
  },
  {
    id: "open-settings-section",
    match: /\b(go to|open|show)\b.*\b(settings?|storage|battery|display|sound|apps?|permissions?|accessibility)\b/i,
    recipe: "open_app Settings, use the search field at the top and type the section name, tap the matching result. Scroll if it is not visible. A bare section name like Payments or Storage is navigation, not an action.",
  },
];

export function matchPhoneSkill(goal: string): PhoneSkill | null {
  const g = goal.slice(0, 400);
  return PHONE_SKILLS.find((s) => s.match.test(g)) ?? null;
}

/** Struggling = the last few steps failed, found nothing, or did not change the screen. */
export const STRUGGLE = /(failed|no such element|not found|no field|nothing to scroll|\(no action\)|Looking at the screen again|screen did not change)/i;

// ---- Skills learned from this user's own successful tasks ------------------------------------------------

const STOP = new Set(["the", "a", "an", "to", "on", "in", "my", "me", "please", "and", "then", "for", "of", "is", "it", "karo", "kar", "do", "ko", "pe", "par", "mein", "ka", "ki", "ke"]);

export function goalTokens(goal: string): string[] {
  return goal.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((t) => t.length > 1 && !STOP.has(t));
}

export function normalizeGoal(goal: string): string {
  return goalTokens(goal).sort().join(" ").slice(0, 200);
}

export function goalSimilarity(a: string, b: string): number {
  const x = new Set(goalTokens(a)), y = new Set(goalTokens(b));
  if (!x.size || !y.size) return 0;
  let both = 0;
  for (const t of x) if (y.has(t)) both++;
  return both / (x.size + y.size - both);
}

export type LearnedSkill = { goal_text: string; steps: string[]; uses?: number };

export function bestLearnedSkill(goal: string, skills: LearnedSkill[], min = 0.6): LearnedSkill | null {
  let best: LearnedSkill | null = null, bestScore = 0;
  for (const s of skills) {
    const score = goalSimilarity(goal, s.goal_text);
    if (score >= min && (score > bestScore || (score === bestScore && (s.uses ?? 0) > (best?.uses ?? 0)))) { best = s; bestScore = score; }
  }
  return best;
}

/** Turns the logged action events of a SUCCESSFUL task into short step lines: names and labels only, never typed text. */
export function stepsFromEvents(events: Array<{ kind?: string; data?: unknown }>): string[] {
  const steps: string[] = [];
  for (const e of events) {
    if (e.kind !== "action" || !e.data || typeof e.data !== "object") continue;
    const acts = (e.data as { actions?: unknown }).actions;
    if (!Array.isArray(acts)) continue;
    for (const a of acts) {
      if (typeof a !== "string") continue;
      const name = a.split(":")[0];
      if (name === "wait" || name === "read") continue;
      const line = a.replace(/\s+/g, " ").slice(0, 80);
      if (steps[steps.length - 1] !== line) steps.push(line);
    }
  }
  return steps.slice(0, 12);
}

export function formatLearnedSkill(s: LearnedSkill): string {
  return "YOUR PAST SUCCESS for a similar goal (\"" + s.goal_text.slice(0, 100) + "\"): " + s.steps.join(" -> ") + ". Use it as a guide only; indexes and screens may differ.";
}

/** Goals that touch secrets or money are never learned from. */
export const NEVER_LEARN = /password|passcode|\botp\b|one[- ]time|cvv|card number|upi|\bpin\b|seed phrase|private key|pay(ment)?\b|transfer|bank/i;
