# Eduba Reader project guidance

- Preserve the Reader's existing visual design and themes. Change them only when the task requires it.
- Do not remove or simplify existing features while implementing a new one.
- Check for regressions in related existing features after each change.
- For EPUB, distinguish the iframe and rendering engine's document/layout from the outer React layout. Apply styles and geometry in the layer that owns them.
- Keep one clear source of truth for reader preferences and persist it consistently.
- Preserve single-page, facing-page, and continuous scroll reading modes.
- Maintain Korean, English, Hebrew, RTL, and general Unicode rendering and selection support.
- Inspect the relevant existing architecture before editing it.
- Fix root causes instead of adding temporary workarounds.
- Check Git status before a large change.
- Make a meaningful Git commit at each working milestone.
- After a new release is successfully verified, keep only the latest installer and its companion files; remove superseded installers, blockmaps/checksums, preview apps and disposable unpacked packaging output. Never remove a running app bundle, the installed app, user data or QA evidence.

- Public source is published from a reviewed clean checkout with a fresh initial history. Keep local private history and handoff documents out of public remotes.
- Read PROJECT_HANDOFF.md and AGENT_HANDOFF.md when they are available locally. Keep private research, screenshots and local machine details excluded from commits.
