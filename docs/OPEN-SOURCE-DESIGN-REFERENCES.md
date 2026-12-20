# Open-source design references

This MIRADGE implementation is independently written. It does not copy source files from the projects below; it adapts publicly documented interaction and architecture patterns to MIRADGE's existing Electron agent, offline voice worker, and approval system.

## OpenUltron

- Source: https://github.com/codeWithNitish01/OpenUltron
- License: Apache License 2.0
- Referenced patterns: local-first voice assistant, offline wake-word and speech pipeline, local-model fallback, and a desktop assistant HUD.
- MIRADGE already has local wake-word recognition, offline speech, offline model support, and NVIDIA NIM provider routing. The work here does not vendor OpenUltron or OpenJarvis code.

## Freefall

- Source: https://github.com/walidboulanouar/freefall
- License: MIT
- Referenced patterns: explicit execution modes, dry-run before live control, user-visible action previews, and keeping the user in control of consequential desktop actions.
- MIRADGE's Drive, Dry run, and Guide modes are implemented against MIRADGE's own tool registry and existing approval flow. No Freefall source files are copied.

## Name clarification

The desktop computer-use project referred to in this implementation is **Freefall**, not **Firefall**. The separate NASA Space Apps project named Firefall is a spacecraft fire-safety collaboration demo and is not a desktop automation assistant.

## Scope and limitations

- Drive mode preserves MIRADGE's existing approval requirement for write actions.
- Dry run permits read-only tools but blocks state-changing tools before execution.
- Guide mode blocks all tool execution.
- These modes do not claim to provide Freefall's complete cross-platform screen-streaming, live voice interruption, or physical-input takeover behavior.
