# MIRADGE visual upgrade plan

**Yes — this is realistic within the existing project.** This is a focused visual and interaction refresh, not a rebuild. The attached image is the new visual reference: a tall luminous four-point star, a fine tilted orbit, a smaller spark, and warm antique-gold light against black. Preserve that recognizable composition rather than substituting a generic star icon. No application code or assets will change until this plan is approved.

## A. Already existing / can be reused
- **KEEP — NO NEED TO REBUILD:** The chat thread flow, guest mode, saved history for signed-in users, existing sign-in/sign-up/recovery/2FA flows, and current generation and code-running actions.
- **KEEP — NO NEED TO REBUILD:** The basic empty-chat concept, chat composer, collapsible desktop sidebar/mobile drawer, message actions, media downloads, and install option. Refine their presentation and spacing instead.
- **KEEP — NO NEED TO REBUILD:** The current black foundation and existing semantic styling variables. Extend them with charcoal, ivory, restrained antique gold, borders, and interaction states rather than replacing the styling system.
- Existing pages: `/` redirects into a chat, `/$threadId` hosts the workspace, `/auth`, `/reset-password`, `/security`, `/pricing`, `/terms`, `/privacy`. The signed-out security page redirects to sign-in; there is no standalone general Settings, Profile, or Artifacts page today.

## B. Design changes required
- Replace the camel identity across visible surfaces with the supplied star-and-orbit identity, retaining the original asset until the replacement is checked.
- Set a coherent visual language: black canvas, charcoal functional surfaces, ivory text, sparing gold only for identity/focus/status, fewer pills and oversized cards, clearer typography and quieter borders. Avoid gradients and ornamental effects except restrained light inherent to the logo.
- Turn the current plain `MIRADGE / Igniting the fire…` redirect screen into a short logo-led opening that moves into the welcome/sign-in experience without delaying returning users or preventing guest access. Use a continuous transition, not a separate theatrical loading page on every conversation.
- Simplify authentication presentation while retaining Google/email, verification, password rules, reset, required terms agreement, guest access, and 2FA challenge. Make sign-in, sign-up, recovery, and account security visually consistent.
- Refine empty chat, usable suggestion prompts, response measure, markdown/code hierarchy, visible touch actions, attachment previews, media results, scrolling and composer clearance. Replace three loading dots with the logo in thinking, generating, and settled states; preserve readable progress labels and streaming text.
- Tighten sidebar hierarchy around new conversation and recent chats; retain existing install, pricing, security, legal, account, sign-out and guest links. Do not add navigation to destinations that do not exist.
- Align the existing Security page with the new system. Treat a full Settings/Profile/Artifacts experience as a separate feature request, not a cosmetic change disguised as existing functionality.

## C. New components required
- One reusable brand symbol component with static, thinking, generating and completed variants, sized for nav, welcome, chat avatar and processing states. Accessible status text and reduced-motion behavior are part of the component.
- Small shared presentation patterns for buttons, fields and icon actions using the existing design-system controls; reuse across auth, chat and security rather than duplicating styles.
- A lightweight opening transition for the current root/auth flow, coordinated with routing and reduced-motion preferences.

## D. New assets required
- Use the supplied JPEG as the visual source for the new logo. Prepare a carefully adapted version for on-screen use and a separately optimized tiny app icon/favicon, retaining the star, orbit and secondary spark. The JPEG has a black background and fine luminous lines: check legibility at 16–32 px and avoid promising a perfect transparent/vector conversion from a raster image.
- Update the installable-app manifest and browser icon together. Keep the existing camel logo asset available until all replacements and icon rendering have been verified.
- No stock imagery, new dashboard artwork or unrelated decorative assets are needed.

## E. Existing components/pages to modify
- `Chat` and its markdown/code presentation: empty state, transcript, actions, composer, result presentation and processing states.
- `Sidebar` and thread layout: logo, history/navigation hierarchy, accessible drawer behavior and breakpoint spacing.
- Root redirect/opening screen, authentication, password reset and security screens; pricing/legal shells only for shared brand/style consistency, not content or policy changes.
- Global styling tokens and PWA/head icon references. Keep logo use centralized.

## F. Possible technical risks and checks
- The uploaded logo is a small, dark-backed raster image; very thin orbital detail may disappear at favicon size or show a visible square on charcoal surfaces. Validate adaptations against black/charcoal at actual sizes before replacing the old mark.
- The `/` route immediately redirects to a chat, so a splash on every navigation would add latency and interrupt existing guest/signed-in flows. Keep any first-visit opening brief and nonblocking; do not delay messages.
- Chat has a fixed bottom composer and scrollable transcript; long replies, media, mobile landscape and software keyboards can cause overlap or hidden actions. Test portrait/landscape, tablet/laptop/desktop, sidebar open/closed, long text, media and input focus.
- Motion should use lightweight opacity/transform and stop under reduced-motion. Keep status meaning understandable without animation.
- Preserve authentication and chat behavior while changing presentation. Verify guest and signed-in flows, MFA/recovery entry points, installed-app branding, media and history after the redesign. No existing API-provider behavior is being claimed as fully verified by a visual audit.

## G. Features that should not be touched
- Authentication/session rules, permissions, email confirmation, MFA, password rules and rate limits; chat persistence/guest semantics; quota/subscription logic; model routing/failover; image/video/voice and code-runner endpoints; uploaded-file handling; legal copy and pricing claims.

## H. Estimated implementation order
1. Prepare and test the new logo adaptations; establish visual tokens and reusable symbol/status variants.
2. Refresh the opening/auth/recovery experience while preserving all entry and recovery actions.
3. Refine the chat welcome, transcript, processing states, composer, code/media and action controls.
4. Refine sidebar and security/account presentation; align pricing/legal branding without rewriting their content.
5. Replace favicon/install icon only after the asset is validated; verify keyboard, reduced-motion, mobile orientations, desktop, guest and signed-in flows, and check for visual regressions.

## I. What is not realistic without additional scope
- A full Settings, Profile or Artifacts product cannot be *restyled* as an existing screen because those dedicated screens do not currently exist. Adding them would require separate product decisions and potentially new data/behavior; this plan does not invent them.
- An exact scalable/transparent recreation of the attached JPEG is not guaranteed automatically. A carefully derived small-size version can preserve its identity, but should be visually checked before adopting it everywhere.
- A splash cannot honestly turn every return visit into a continuous authentication transition while also keeping instant guest chat and existing redirect behavior. The opening must be conditional, short and skippable/nonblocking.
