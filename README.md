# MIRADGE

MIRADGE is an AI workspace and agent project built with TanStack Start, Supabase, Electron, and a Chrome extension.

**Website:** https://miradge.in  
**Desktop download page:** https://miradge.in/agent  
**Feature readiness and limitations:** [docs/MIRADGE-FEATURE-READINESS-2026-11-05.md](docs/MIRADGE-FEATURE-READINESS-2026-11-05.md)  
**Launch acceptance checklist:** [docs/MIRADGE-LAUNCH-QA-CHECKLIST-2026-12-08.md](docs/MIRADGE-LAUNCH-QA-CHECKLIST-2026-12-08.md)

## Project components

- `src/` — TanStack Start web app and server routes.
- `supabase/migrations/` — database migrations and access-control changes.
- `supabase/tests/` — SQL checks intended for a migrated test database.
- `agent/` — cloud paired-agent execution service.
- `desktop/` — Electron desktop client, local agent runtime, offline speech/model support.
- `chrome-extension/` — Chrome extension agent.
- `docs/` — feature readiness, release verification and QA requirements.

## Development

Requires Node.js 24 and npm. Desktop and offline voice/model builds may additionally require Windows build tools and Python 3.11.

```sh
npm ci
npm run test:intents
npm run build
npx tsc --noEmit
```

Desktop runtime tests:

```sh
node --test desktop/agent-runtime.test.cjs desktop/security.test.cjs desktop/local-agent.test.cjs
```

## Capability claims

The project is actively developed. Do not treat a route, UI control, provider adapter, or code path as proof of a production-ready feature. Live provider setup, account permissions, payments, desktop behavior on a clean Windows machine, and user-to-user data isolation require the real end-to-end checks listed in the readiness and launch QA documents.

## Release signing

Trusted main-branch Windows installer publication is gated on Authenticode signing and signature verification. Configure the certificate bundle and password as GitHub Actions secrets named `MIRADGE_CODESIGN_CERTIFICATE_BASE64` and `MIRADGE_CODESIGN_CERTIFICATE_PASSWORD`. The workflow attaches a SHA-256 checksum sidecar to the public release. Without a valid trusted signing certificate, the installer publish job intentionally fails closed; a CI build alone is not a signed release.

## Security

- Keep provider credentials and signing certificates in a secret manager; never commit or paste them into issue comments or chat.
- Browser content, files, screenshots, accessibility trees and tool output are untrusted input to the agent.
- Mutating or consequential agent actions require explicit user approval.
- Review Supabase RLS and policies for every public table before enabling real user data or payments.
