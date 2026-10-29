# capture

Quick capture: turning short free-text input ("essay draft fri 2h") into a
_draft_ task or event that the user reviews before saving.

Not implemented yet (milestone M3 in `docs/ROADMAP.md`). Planned shape:

- `domain/` — a deterministic parser returning a `CaptureDraft` with extracted
  fields, the source span for each, and explicit `ambiguities` (e.g. "fri" when
  today is Friday). Pure and exhaustively unit-tested; no LLM in V1.
- `application/` — converts a reviewed draft into `tasks` / `events` use cases.

Drafts are never persisted as tasks or events without user confirmation.
