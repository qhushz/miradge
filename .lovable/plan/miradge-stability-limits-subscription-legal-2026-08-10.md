# MIRADGE — Stability, Limits, Subscription & Legal

## 1. Speed, accuracy and traffic stability

- Keep the multi-provider racer, but add a small in-memory **latency scoreboard**: every successful reply records how fast that provider answered, and the next request starts with the currently fastest keys instead of a fixed order. Slow or failing keys get cooled off for a few minutes automatically.
- Trim the parallel race so we don't burn every key on every message (race the top 2–3, cascade the rest only on failure). This lowers cost and reduces the chance of hitting limits.
- Shorter first-token timeout so a stalled provider is dropped fast instead of making the user wait.
- Any total failure still shows only: "Traffic is high right now — please retry."
- Web-search injection stays, but it only fires when the question actually needs fresh info, and it gets a hard time budget so it can never slow a normal reply.

## 2. Sidebar toggle on laptop (bug fix)

Confirmed issue: the open-sidebar button is rendered only on mobile, so once the sidebar is collapsed on desktop there is no way to bring it back. Fix: always render a small toggle button in the top-left of the chat area whenever the sidebar is closed — on desktop and mobile.

## 3. Message actions (ChatGPT / Grok style)

A hover action row under every message:
- Assistant: Copy, Regenerate, Read aloud, Good/Bad feedback
- User: Copy, Edit (edit resends from that point and drops the replies after it)

## 4. Landing page

A real landing page at `/` — logo, tagline, what MIRADGE does (chat, images, video, voice, code), pricing, Sign in / Start chatting buttons, footer links to Privacy and Terms, plus proper page title and description. Signed-in users still jump straight to their last chat.

## 5. Rate limits & free tier

- **20 messages per minute** hard rate limit per user/device.
- **Free tier: 20 messages, then locked for 2 hours.** A clear counter ("12 of 20 left today") plus an upgrade card when locked.
- **$2/month subscription = unlimited messages.**
- Counting happens on the server so it can't be bypassed from the browser.

## 6. Subscription & payments

You picked Lovable's built-in payments (no provider account or API keys needed — cards and wallets, no PayPal button). Flow:
1. Enable the built-in payments integration.
2. Create the $2/month plan.
3. New `/pricing` page: Free vs Pro comparison, Subscribe button, checkout, and a "manage subscription" state for existing subscribers.
4. Subscription status is stored in the backend and unlocks unlimited messages instantly after payment.

## 7. Code runner in chat

- I'll request your **onlinecompiler.io API key** as the first build step (secure form).
- Code blocks in chat get a **Run** button; output appears under the block.
- HTML/CSS/JavaScript runs live in a sandboxed preview inside the chat, so JS canvas/animation demos render right there.

## 8. Privacy Policy & Terms

- `/privacy` and `/terms` pages with your exact text (dated August 10, 2026), linked from the landing page footer and the sidebar.
- Signup requires ticking "I agree to the Terms and Privacy Policy" — the account can't be created without it, and the agreement timestamp is recorded.

## Technical notes

- New tables: `profiles` (agreement acceptance), `usage_counters` (message counts, lock-until timestamps), `subscriptions` (plan status). All with RLS scoped to the user; server-side enforcement in the chat/image/video/tts routes.
- Guests are limited by a device identifier; signing in migrates them to their account record.
- Rate limiting and quota checks live in a shared server helper used by every AI route, so no endpoint can be used to bypass the cap.
- Provider scoreboard lives in the server driver module; no schema needed.
