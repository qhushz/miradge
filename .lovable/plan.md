# MIRADGE visual upgrade — remaining plan (C–I)

This continues the previously reviewed sections A–B. **Planning only:** no application code, assets, dependencies, data, or settings change on approval of this review alone. The goal is a focused black/charcoal/ivory design refresh with a restrained antique-gold star-and-orbit identity, not a rebuild.

## C. Minimum new reusable components

1. **MIRADGE mark:** one scalable, size-configurable logo component for the welcome view, sidebar, auth, and processing. It should preserve the reference image’s tall star, tilted fine orbit, and smaller spark; support dark and light surroundings without a visible black square. A vector tracing is an *option to validate against the image*, not an assumed exact conversion.
2. **Logo motion and thinking indicator:** implement motion variants on that same mark, rather than separate logos: brief intro, near-static idle, thinking, generating, and settled. One small status wrapper can pair the mark with readable text where processing is shown. If reduced motion is requested, use the static mark and unchanged status text. Never mask streaming content with animation.
3. **Opening transition:** a small presentation wrapper around the existing redirect/welcome experience, only if needed to keep timing and visuals coherent; no new onboarding steps or auth state machine. A returning user should not wait for a splash before chat.
4. **Controls:** reuse the existing button, field, menu, and toggle primitives where useful; refine their visual variants and focus/disabled/loading states. Do not make parallel button/input libraries or create dropdown/toggle components that the current screens do not need.

## D. New assets required

- **Available reference:** the newly supplied star-and-orbit image is the visual source, not automatically a production-ready transparent icon. Preserve its composition, not a generic star.
- **To prepare and validate:** one screen-ready brand mark (prefer SVG if faithful at small sizes; otherwise an appropriately processed raster), one simplified favicon/tiny icon, and install icons sized for the existing manifest (192 and 512 pixels). A touch icon can reuse the validated large icon when suitable. Motion is applied to the mark in the interface; no extra animated image files are required.
- **Missing until created:** a verified vector original and a verified tiny-size icon. Do not claim either already exists or invent an unrelated replacement. Check the fine orbit and spark at 16–32 pixels and on black and charcoal before replacing browser/app icons.
- Keep the existing camel image pointer available until every visible replacement and installed-app icon is verified. No decorative stock imagery.

## E. Existing areas to change — current state / visual change / protected behavior

| Existing area | What exists now | Visual work only | Must stay intact |
|---|---|---|---|
| Root `/` (`src/routes/index.tsx`) | A plain wordmark/loading line while it looks up a signed-in thread or creates an anonymous thread | Brief logo-led transition, with immediate fallback to chat | Redirect choice, guest ID creation, thread lookup/creation |
| Chat workspace (`src/routes/$threadId.tsx`, if layout spacing needs it) | Full-height chat beside collapsible sidebar | Correct safe areas and layout at narrow/landscape sizes | Thread identity, signed-in persistence rule, drawer state and route transitions |
| Empty chat and composer (`Chat.tsx`) | Camel welcome image, greeting, prompts, fixed bottom composer with attachments and send/stop controls | New mark, quieter prompts, consistent control states, keyboard/safe-area clearance | Sending, intent detection, attachments/compression, stop, quota and voice selection |
| Transcript, actions, processing (`Chat.tsx`) | Markdown messages, Copy/Edit/Regenerate actions, three-dot waiting indicator, streamed response | Readable message measure, visible touch actions, mark-based status, non-overlapping action rows | Message content, edit/regenerate behavior, streaming, errors and history writes |
| Sidebar and mobile drawer (`Sidebar.tsx`) | Camel header, saved-thread list, new-chat/delete, account/install/legal links, sliding mobile panel | Cleaner hierarchy, new mark, consistent active/focus states, reliable drawer clearance | Guest/signed-in navigation, history deletion, install, account and sign-out |
| Code and generated media (`CodeBlock.tsx`, `src/lib/miradge/markdown.tsx`) | Run/preview/copy code and playable/downloadable media | Only restrained spacing, borders, typography and button presentation | Code sandbox/run, safe rendering, media URLs, playback and download |
| Sign-in/sign-up (`auth.tsx`) | Camel mark, Google/email forms, forgot mode, verification and MFA prompt | Matching brand and refined form/control presentation | Every auth call, password check, terms checkbox, MFA and guest entry |
| Recovery and security (`reset-password.tsx`, `security.tsx`) | Password reset and TOTP/security controls | Match typography, mark where present, focus and form styling | Recovery token handling, verification, factor enrollment/removal and redirects |
| Pricing and legal shell (`pricing.tsx`, `privacy.tsx`; `terms.tsx` inherits that shell) | Pricing page and shared branded legal shell use the camel mark | Align brand and shared presentation only | Prices/claims, links and policy/terms copy |
| Global styling and browser/install branding (`styles.css`, `__root.tsx`, `public/manifest.webmanifest`, `public/favicon.ico`) | Neutral black tokens, some older blue metadata/icon colors, camel-linked icon entries | Refine semantic tokens and typography; replace icon references after icon validation | Routing shell, metadata meaning, installability and existing manifest behavior |

No separate Settings, Profile, or Artifacts screen appears in the reviewed routes; do not invent one for this refresh.

## F. Risks and safest mitigations

- **Auth/session — high impact, low necessary code risk:** presentation changes around Google/email/MFA/recovery can hide required actions or disrupt redirects. Keep handlers and guards untouched; verify guest, signup, sign-in, reset-link entry and security screens in relevant real states.
- **Chat/model routing — high impact, avoidable:** chat, media and code execution should remain presentation-only. Do not edit API handlers, provider selection, streaming protocol, quota or persistence; test actual send, stream, edit/regenerate, attachment and media actions after visual work.
- **Redirect/state timing — medium:** `/` performs real async routing. Do not block navigation on an intro timer, reset a thread, or re-run the animation on every conversation; keep the first-view transition brief and optional with reduced-motion support.
- **Mobile and keyboard — medium/high:** a fixed composer and scroll area can hide message actions or collide with the drawer, landscape viewport and software keyboard. Check small portrait/landscape through desktop with long text, open drawer, uploaded images, streaming and focused input; keep action hit targets visible without hover.
- **Motion/performance — low if restrained:** animate only opacity/transform, avoid continuous heavy glow/filter effects, and show a static equivalent under reduced motion. Check lower-powered phones.
- **Tokens/CSS — medium:** shared palette changes can affect pricing, legal and security unintentionally. Centralize semantic colors and check contrast, focus, error/success and disabled states on all affected screens.
- **Asset fidelity/loading — medium:** the supplied image has a dark raster background and thin lines; conversion or downsampling could produce a square or unreadable favicon. Compare actual-size renderings, keep camel asset as rollback, and validate installed icons.
- **Routing/production hosting — low if routes unchanged:** keep TanStack routes and existing links. Do not assume a Vercel-specific deployment; confirm the preview and published hosting serve icons/manifest with correct paths and types, then check reloads and deep links there.

## G. Protected functionality — no changes planned

Authentication/session storage and permissions; Google/email sign-in and sign-up; email verification, password recovery, 2FA and password rules; guest mode and saved history; chat generation, model/API failover and rate limits; code execution and sandbox; attachments; image/video/voice generation and downloads; database schema and policies; working API calls; payment/quota behavior; legal copy; security-sensitive code and environment variables. **Never move keys or secrets into client code.** This design plan does not resolve pre-existing security or service reliability issues.

## H. Safest order after explicit implementation approval

1. **Foundation:** typography, black/charcoal/ivory/gold roles, borders, spacing and keyboard/focus/disabled states; compare affected screens.
2. **Identity:** validate the supplied image against a screen-size mark and tiny/app icons; add one reusable symbol; replace visible camel uses only after visual approval/verification. Retain the original asset.
3. **Motion:** add brief root/welcome transition and mark variants for thinking/generating/settled; respect reduced motion and preserve instant chat access.
4. **Core polish:** empty chat, composer, transcript, actions, code/media surfaces, sidebar and mobile drawer; verify touch and keyboard behavior at each stage.
5. **Secondary screens:** auth, reset and security, then pricing and shared legal branding; do not rewrite their content or flows.
6. **Responsive QA:** narrow mobile portrait and landscape, tablet, laptop and desktop; check input focus, long replies, drawer states, status and media.
7. **Regression and release checks:** real guest and signed-in chat, history, auth/recovery/2FA entry, media/download, install icons, reduced motion, accessibility and served assets. Swap favicon/manifest icons only after the new versions pass.

## I. Feasibility and final scope

- **Realistic now:** a faithful screen-ready brand treatment, conditional short opening, mark-based processing states, typography and control polish, clearer chat/sidebar/auth presentation, and responsive fixes. SVG is realistic if a tracing reproduces the supplied image convincingly; an exact automatic raster-to-vector conversion is not guaranteed.
- **Possible but limited:** improve the existing account/security presentation and media-result surfaces. A new profile/settings or artifact library is a distinct product feature, not visual polish.
- **Defer to V2:** new AI capabilities/providers, backend or database architecture, payment features, full Settings/Profile/Artifacts sections, prolonged animations and a rebuild.
- **Estimated existing areas:** about **14–15 source/config files** across the rows in E, plus validated icon files; the final count depends on whether the thread layout needs adjustment and which icon formats pass inspection. **New components:** one brand mark, one small processing-status wrapper and, only if needed, one opening wrapper. **New assets:** a screen mark and favicon plus 192/512 install icons (touch icon may reuse one); the camel stays during transition.
- **Biggest risks:** small-size logo fidelity, composer/drawer overlap, and accidental disruption of auth or chat while changing their presentation. The sequence above isolates each.
- **Final feasibility: YES.** It can be done **without rebuilding MIRADGE**. No implementation is included in this plan review.
