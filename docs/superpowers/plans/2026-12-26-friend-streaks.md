# Streaks with friends: plan

> **Dropped on 2026-12-26. Do not build this.** Plucksight is for self-hosting only.
>
> For agentic workers, as it was: Read [the design](../specs/2026-12-26-friend-streaks-design.md) first. Do not start before Jon has answered its three decisions and [PR 29](https://github.com/jondmarien/fretsight/pull/29) is in `main`. Merge `main` into `feat/friend-streaks` then. Work test-first: write the test, see it fail, make it pass, commit.

**Goal:** Two people on one server keep a streak together.

**Architecture:** Two tables hold links and friendships. The streak itself is worked out from the practice log of both, like the own one. Links work like invites.

**Tech stack:** What is there. Bun, Hono with zod-openapi, Drizzle on SQLite, React, TanStack Query and Router, Playwright. No new dependency.

Run after every task: `bun check -b`, `bun lint --type-aware --max-warnings 0 .`, `bun fmt .`, and the tests named in it.

### Task 1: The rule
**Create:** `apps/api/src/friends/shared-streak.ts`, `apps/api/test/shared-streak.test.ts`

```ts
interface Side { days: readonly string[]; today: string }
export function sharedStreak(me: Side, friend: Side, since: string): Pick<Friend, "days" | "playedToday" | "week">;
/** The day that is still going on somewhere, so nobody's day ends too early. */
export const lastOpenDay = (now: number): string => new Date(now - 12 * 3_600_000).toISOString().slice(0, 10);
```

- [ ] Tests: both play; rest days on different days; one streak ends; both begin again; an own streak that comes back brings this one back; days before the friendship do not count.
- [ ] Tests: the friend is a day ahead or behind, and nobody's streak ends before their day is over.
- [ ] Tests: the 7 marks and who has played today.
- [ ] Implement with `streakOf`, without changing it. Commit.

### Task 2: Tables and service
**Create:** `apps/api/src/friends/service.ts`, `apps/api/test/friends.test.ts`, a migration (`bun run db:generate --name friends`)
**Change:** `apps/api/src/db/schema.ts`, `packages/schema/src/index.ts`. **Create:** `packages/schema/src/friends.ts`

- [ ] Move "all days that count" out of `PracticeService.log` into a method both services use.
- [ ] Tests: a link works once, for 7 days, and not after a new one or after switching it off. Two people who accept at the same moment: one of them gets it.
- [ ] Tests: not with yourself, not twice, not with a sixth friend on either side.
- [ ] Tests: removing works from both sides. Becoming friends again starts at 0.
- [ ] Tests: deleting an account takes its links and friendships along. A backup has them.
- [ ] Implement. Making the friendship and using up the link are one write transaction. Commit.

### Task 3: API
**Create:** `apps/api/src/friends/routes.ts`. **Change:** `apps/api/src/app.ts`

- [ ] Tests: the answers have exactly the fields of the design. No email, account id, minutes, songs or own streak, also not in errors.
- [ ] Tests: a third person gets 404 for a friendship that is not theirs, and 401 without an account. The 21st try in a minute is refused.
- [ ] Implement, `bun run gen:contracts`, commit.

### Task 4: Words
**Create:** `apps/web/src/lib/friends/friends.ts`, `apps/web/test/friends.test.ts`

- [ ] Tests: the line of each state, "1 day" and "2 days", the sentence in the notice, very long names.
- [ ] Implement, commit.

### Task 5: Screens
**Create:** `apps/web/src/components/friends/{friend-list,add-friend-dialog}.tsx`, `apps/web/src/routes/add-friend.tsx`, `apps/web/src/lib/friends/pending-code.ts`
**Change:** `practice.tsx`, `streak-notice.tsx`, `sign-up.tsx`, `lib/api/{client,queries,mutations}.ts`

- [ ] `/add-friend` is outside `_authed`. It moves the code from the `#` to `sessionStorage` before it goes to sign-in, and a new account comes back to it.
- [ ] Browser tests in `e2e/tests/friends.spec.ts` with two accounts: make a link, accept, both play, remove. Also: signed out, link used twice, 320 px wide.
- [ ] A browser test that no address and no request path ever has the code in it, also on the way through sign-in.
- [ ] Look at desktop and phone, light and dark. Commit.

### Task 6: Finish
- [ ] README: how it works, what a friend sees, and that a backup brings old friendships back. HANDOFF. The text on the invite page still has to be true.
- [ ] All checks. A review of the privacy side by someone who did not write it. Pictures in the pull request.
