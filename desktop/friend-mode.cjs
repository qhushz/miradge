"use strict";
// Always-listening ("friend") mode decides whether a heard sentence was meant for MIRADGE, so it can answer
// without "Hey MIRADGE" but does not answer the TV or a phone call in the room.
const NOISE = /^(?:thank you|thanks for watching|thanks|you|bye|okay|ok|uh|um|hmm|mm|yeah|yes|no|so|oh|ah)[.!?\s]*$/i;
const ADDRESSED = /\b(?:miradge|mira dge|mirage|miraj)\b/i;
const STARTS_LIKE_REQUEST = /^(?:open|search|play|find|show|tell|what|what's|whats|who|where|when|why|how|which|can you|could you|would you|please|remind|set|write|create|make|send|take|run|start|stop|call|explain|summari[sz]e|translate|calculate|add|delete|read|give|help|check|turn|mute|increase|decrease|scroll|go to|close|switch|launch)\b/i;
const HINGLISH = /\b(?:kholo|khol do|karo|kar do|batao|bolo|dikhao|chalao|lagao|suna|sunao|bhejo|likho|dhundo|dhoondo)\b/i;

function createFriendMode({ fast = () => null, now = Date.now, windowMs = 25000 } = {}) {
  let lastActive = 0;
  return {
    shouldRespond(text) {
      const t = String(text || "").replace(/\s+/g, " ").trim();
      if (!t || NOISE.test(t)) return false;
      const words = t.split(" ").length;
      const addressed = ADDRESSED.test(t);
      const yes = addressed || Boolean(fast(t)) || (now() - lastActive < windowMs && words >= 1) || (words >= 2 && (STARTS_LIKE_REQUEST.test(t) || HINGLISH.test(t)));
      if (yes) lastActive = now();
      return yes;
    },
    noteActivity() { lastActive = now(); },
    reset() { lastActive = 0; }
  };
}

module.exports = { createFriendMode };
