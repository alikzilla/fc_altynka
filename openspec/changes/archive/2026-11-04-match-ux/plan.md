# Match UX Implementation Plan

**Goal:** Make creation, appointment and billing one coherent, accessible flow.
**Architecture:** Existing React/Wouter + native dialog; shared resource refresh; domain lifecycle guards and authenticated group metadata.
**Tech Stack:** React 19, TypeScript, Hono, Drizzle/D1, Vitest, Playwright.
**Spec:** `openspec/changes/archive/2026-11-04-match-ux/design.md`

## Constraints and decisions

User explicitly asked to fix and implement; proceed in existing `codex/airofit-app` branch and retain pre-existing dirty changes. Do not commit unrelated existing work. No new dependency or migration. Group selection has one real available option. No date-elapsed requirement for billing. Venue optional. Native implementation, independent final review.

## Review focus

Failed/repeated submission preserves input; direct unauthorized URLs; legacy bills remain readable/editable; archive refresh resets pages; short viewport and focus cannot escape modal; hidden skeletons do not duplicate announcements.

### Task 1: Server lifecycle and group contract

- [x] Add failing domain/API tests: collecting bill rejected with `not_scheduled` 409 and no mutations, valid scheduled bill succeeds, closed cannot reschedule/rebill, stale/closed teams cannot publish, foreign signup cannot be deleted, real calendar/group validation.
- [x] Run worker tests and observe failures.
- [x] Update core MeDto community; API me/create validation; bills domain guards and error mapping; teams publishing guards; signup tenancy.
- [x] Update existing billing fixtures to schedule games before billing; run worker suite.

### Task 2: Creation sheet, lists and loading

- [x] Add failing integration tests for modal create/error, active/past tabs and bill/schedule preconditions.
- [x] Implement route-backed native dialog, real group/date/comment form, preserve errors and redirect active matches; update Matches and resource refresh.
- [x] Implement full-width, viewport-filling skeleton variants and process guidance; fix appointment/edit/payment form states.
- [x] Run miniapp tests and typecheck.

### Task 3: Browser verification and review

- [x] Update browser tests for new navigation; add modal focus/error/dismiss, loading geometry, active/past and lifecycle tests.
- [x] Run production browser tests at 320/390/768/1440 and short viewport, inspect screenshots, axe and detector.
- [x] Independent final code review and fix material findings; run relevant final suites, document evidence and update DESIGN.md.

## Completion evidence

See `openspec/changes/archive/2026-11-04-match-ux/review.md`: 201 unit/integration tests and 20 browser scenarios pass; typecheck/build/diff checks pass. Independent review findings reproduced RED→GREEN. Existing dirty changes retained; no commit or deployment.
