// Proven step recipes for common phone jobs. They are hints for the planner, never actions:
// the model still reads the real screen, and every action still goes through the same safety checks.

export type PhoneSkill = { id: string; match: RegExp; recipe: string };

export const PHONE_SKILLS: PhoneSkill[] = [
  {
    id: "whatsapp-message",
    match: /\b(whats\s?app|wa)\b.*\b(message|msg|text|send|bhej)|\b(message|msg|text|send|bhej)\b.*\b(on|in|via)\s+whats\s?app/i,
    recipe: "open_app WhatsApp. Tap the search icon (top right) or the contact in the chats list. Type the contact name, open the matching chat. Tap the message field, type the text. The send button is risky: put it alone as the last action so the user confirms. Verify the message shows in the chat.",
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
