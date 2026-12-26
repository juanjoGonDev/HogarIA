# Spec · Weekly plan: member diets, provider 413 and demo planning

Status: in progress · Branch: `feat/calendar-recipe-cooking` · PR #72

## Context

- A demo vegetarian household received «arroz con pollo» from `POST /api/ai/plan-week/preview`.
  `resolveAiParticipantContext` (`server/src/utils/ai-participants.ts`) only reads allergies, likes
  and dislikes; member diets are never sent. The demo seed stores the diet only as free text in
  `taste.notes`.
- A provider `HTTP 413` (request too large) reached the client as a generic `500` with the raw
  provider message and no server log, so it was invisible in DevBar.
- Only one demo persona (`solo-beginner`) gets planned meals (21 days). The demo profile table
  (`/auth/demo`) does not show whether a profile has planning or which dates are planned.

## Unit 1 · Member diets reach the weekly plan prompt

- [x] The taste profile accepts an optional `diets` list (same vocabulary as guest diets, e.g.
      `vegetariana`, `vegana`), persisted in `users.preferences.taste.diets` and returned by the
      taste API. Missing or invalid values read as `[]`.
- [x] `resolveAiParticipantContext` includes the selected members' diets in the prompt
      («Dietas de los participantes: …»), alongside guest diets. Names and ids never reach the prompt.
- [x] The AI persona seed writes each persona's diet into `taste.diets`.
- [ ] Live: the vegetarian couple has `taste.diets: ["vegetariana"]` stored (verified). The prompt line is unit-tested; whether the provider honours it is not checked live (the couple persona has no `meals` module).

## Unit 2 · Provider errors in the weekly plan are explicit

- [x] `plan-week` and `plan-week/preview` map `AiCallError` like the recipe improvement route:
      timeout → `504 AI_TIMEOUT`, no config → `503 AI_NOT_CONFIGURED`, invalid JSON →
      `502 INVALID_AI_RESULT`, provider `413` → `502 AI_REQUEST_TOO_LARGE`, other → `502 AI_PROVIDER_ERROR`.
- [x] The response never echoes the raw provider message; the server logs one line with the code
      and provider HTTP status (no prompt, no secrets).

## Unit 3 · Demo accounts with planning active have the next 2 weeks planned

- [x] «Planning active» = the persona's `modules` include `meals`.
- [x] The demo plan seed plans lunch and dinner for 14 days starting today (Europe/Madrid) for
      every planning-active persona, not only `solo-beginner`. Existing slots are not duplicated.
- [x] `GET /api/auth/demo/profiles` returns per profile `planning: { active, from, to, days }`
      computed from stored meals from today on.
- [x] The demo profile table shows a «Planificación» entry: active + planned range and days, or
      «Sin planificación».

## Verification

- Server and script unit tests for each unit; client unit test for the table.
- Real Playwright run of the demo plan seed with an isolated DB; live check on the demo server via
  DevBar; screenshots of the demo table (desktop and mobile).

## Out of scope / follow-ups

- Editing diets from the profile UI.
- Diet-to-ingredient strict verification (guest diets are prompt-only today too).

## Evidence (2026-12-09)

- Server: `vitest run src/utils src/routes src/schemas src/config src/scripts` → 125 files, 2280 passed.
- Scripts: `node --test scripts/ai-persona-seeds.test.mjs scripts/demo-meal-plan-seed.test.mjs` → 10 pass.
- Frontend: demo-profiles + auth.service specs → 41 SUCCESS; `check:ui` and `typecheck:e2e` clean.
- Live demo (regenerated): 3 planning-active personas report `2026-12-09 → 2026-12-22, 14 days`;
  table row «Activa · 9/12/26 – 22/12/26 · 14 días» on desktop and 375 px mobile.
- Runtime helper `server/src/config/demo-planning.ts` mirrors the seed rules so production
  (`server/dist` only) never imports `scripts/`; a spec keeps both in step.
- Pending: Playwright `demo-meal-plan-seeds.spec.ts` was not run in isolation for this change.
