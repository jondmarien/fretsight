# Practice Tools Implementation Plan

> **For agentic workers:** Read [the design](../specs/2026-12-25-practice-tools-design.md) first. Work test-first: write the test, see it fail, make it pass, commit. Follow the style of the file next to yours.

**Goal:** Saved loops, a speed trainer, resume and a practice log.

**Architecture:** The server stores loops, the last place and playing time in three tables. The player counts loop rounds and asks a pure function for the speed. A session above the player reports time and place, and outlives a player that is made again.

**Tech stack:** Bun, Hono with zod-openapi, Drizzle on SQLite, React, TanStack Query and Router, Playwright.

Run after every task: `bun check -b`, `bun lint --type-aware --max-warnings 0 apps packages`, `bun fmt .`, and the tests named in it.

### Task 1: Contract, tables and API
**Create:** `packages/schema/src/practice.ts`, `apps/api/src/practice/service.ts`, `apps/api/src/practice/routes.ts`, `apps/api/test/practice.test.ts`, `apps/api/drizzle/0005_practice.sql` (`bun run db:generate --name practice`)
**Change:** `packages/schema/src/index.ts`, `apps/api/src/db/schema.ts`, `apps/api/src/app.ts`

- [ ] Tests: loops can be made, renamed, deleted and are listed by first bar. The 51st is refused. A loop must fit in the song.
- [ ] Tests: a report adds up time for a day and moves the place. Days too far away, more than 10 minutes, and other people's songs are refused.
- [ ] Tests: the log has 28 days and the songs. Deleting a song keeps the time without a name. Everything survives a backup.
- [ ] Implement, run `bun test apps/api/test/practice.test.ts`, commit.

### Task 2: Speeds of the trainer
**Create:** `apps/web/src/lib/player/trainer.ts`, `apps/web/test/trainer.test.ts`

```ts
export type TrainerPlan =
  | { kind: "build"; from: number; to: number; step: number; rounds: number }
  | { kind: "alternate"; slow: number; fast: number; rounds: number };
export function speedAt(plan: TrainerPlan, round: number): number;
export function totalRounds(plan: TrainerPlan): number | null; // null: goes on until stopped
export function nextSpeed(plan: TrainerPlan, round: number): number | null;
```

- [ ] Tests: 60 to 100 in steps of 5 with 2 rounds is 18 rounds. A last step that is too large stops at the target. Alternating goes on.
- [ ] Implement, commit.

### Task 3: Rounds in the player
**Change:** `apps/web/src/lib/player/player.ts`, `apps/web/test/player.test.ts`

- [ ] State `trainer: { plan, round } | null`, methods `startTrainer(plan)`, `stopTrainer()`.
- [ ] Tests: the speed changes after the right rounds, also when the loop ends with the recording. Pause keeps the round, a seek does not count, a manual speed or no loop ends it, another range starts again.
- [ ] Test: with count-in on, a change of speed gives a bar of clicks at the new tempo, and pause during it stays paused.
- [ ] Implement, commit.

### Task 4: Playing time and resume
**Create:** `apps/web/src/lib/practice/session.ts`, `place.ts`, `apps/web/test/practice.test.ts`
**Change:** `apps/web/src/lib/api/client.ts`, `queries.ts`, `mutations.ts`

- [ ] Tests: time counts only while playing, survives a failed report, is sent on pause, every 30 s and when the page is hidden. Nothing is sent below 5 s.
- [ ] Tests: time waits for each day on its own while offline, and what the server refuses is dropped. The place of a player is read before it is destroyed, and a new player gets it.
- [ ] Tests: which places are worth going back to, and the words for them.
- [ ] Implement, commit.

### Task 5: Screens
**Create:** `apps/web/src/components/practice/{save-loop-dialog,trainer-dialog,trainer-status,resume-notice,practice-link}.tsx`, `apps/web/src/routes/_authed/_shell/practice.tsx`
**Change:** `loop-editor.tsx`, `song-workspace.tsx`, `routes/_authed/_shell/index.tsx`, `styles/workspace.css`, `help-dialog.tsx`

- [ ] Browser tests in `e2e/tests/practice.spec.ts`, and one at 390 px in `phone.spec.ts`.
- [ ] Look at desktop and phone, light and dark.
- [ ] Commit.

### Task 6: Finish
- [ ] README and HANDOFF. All checks. Review by someone who did not write it. Draft pull request with pictures.
