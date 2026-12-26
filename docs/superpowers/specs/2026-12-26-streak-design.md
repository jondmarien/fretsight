# Practice streak

Jon asked for this on 2026-12-26, for the pull request with the [practice tools](2026-12-25-practice-tools-design.md). That design left streaks out, because a broken one punishes a day off. This one keeps that objection and designs around it.

## Goal
See how many days you have kept going, be proud of it, and show it to somebody. A day off must never cost you everything.

## What is known
| Source | Finding | What we do |
| --- | --- | --- |
| [Duolingo 2020](https://blog.duolingo.com/improving-the-streak/) | One lesson a day instead of the daily goal: 3.3% more people still there after 14 days, 10.5% more of the daily learners on a streak. Fewer reached their goal | One minute counts. No goals |
| [Duolingo 2017](https://blog.duolingo.com/how-streaks-keep-duolingo-learners-committed-to-their-language-goals/) | Free weekends: 4% more likely to come back a week later, 5% less likely to lose the streak | Rest days |
| [Duolingo 2022](https://blog.duolingo.com/how-duolingo-streak-builds-habit/) | Two streak freezes at a time instead of one: 0.38% more active learners a day | Two rest days |
| [Duolingo 2022](https://blog.duolingo.com/streak-milestone-design-animation/) | Milestones and a picture to share. A flame is not understood everywhere | Milestones, a picture, a plectrum instead of a flame |
| [Silverman and Barasch 2022](https://doi.org/10.1093/jcr/ucac029), 7 studies | Showing a broken streak makes people do **less** than showing nothing (45% against 61%). A streak that can be repaired: 85%, one that cannot: 69% | Never show what was lost. Offer the way back |
| [Sharif and Shu 2017](https://doi.org/10.1509/jmr.15.0231) | People persist more with a small reserve, because they do not want to use it up | The number of rest days is shown |
| [Katz and Wiseheart 2025](https://pmc.ncbi.nlm.nih.gov/articles/PMC13777080/) | A melody was remembered better when the sessions were 2 or 7 days apart instead of on one day. No difference between the two | A day off is not a loss for learning either |

Duolingo's numbers are its own, about languages, and small. None of this shows that a streak makes anybody a better guitarist.

## Rules
1. **A day counts** when a song played for at least one minute in all. It is the player's own calendar day, as in the log.
2. **The number is days played**, not days passed. A rest day keeps the streak and adds nothing.
3. **Two rest days** are there from the start and are used by themselves. After every 5 days played, one comes back, up to two.
4. **Coming back:** a streak that ends comes back when you play on 3 days in a row, and those 3 count too. It works when no more than 7 days were missed, and when the streak has had at least 7 days since it began or last came back. After it there are no rest days until you earn one.
5. **Today is never missed** before it is over.
6. **All days ever played** are shown too. That number can only grow.

Everything is worked out from `practice_time` each time. So there is no new table, it is in every backup, old practice counts from the start, and a report that arrives a day late repairs the past by itself. Ten years of an hour a day take 49 ms here.

### Compared with Duolingo
| | Duolingo | Here |
| --- | --- | --- |
| A day off | Freezes, from the shop or as a reward | Rest days, free and automatic |
| A lost streak | You are told | The way back, or nothing |
| Reminders | Several a day, also "last chance" at night | None |
| Turning it off | | One press |

## What the player sees
### Your practice
On top of the page: the number, a row with the last 7 days, and one line that says what today means. The marks are plectrums: full for a day played, an outline for a rest day, a dash for nothing, a dashed outline for today while it is open. Each also has its words for a screen reader.

| State | Line |
| --- | --- |
| Today played | "Today counts. You have 2 rest days." |
| Not yet, with rest days | "Play for a minute to make it 13, or take the day off: you have 2 rest days." |
| Not yet, without | "Play for a minute today to keep it. You have no rest days." |
| Coming back, begun | "2 more days in a row, and your 24 days come back." |
| Ended, can come back | "Play on 3 days in a row, and your 24 days come back." |
| Ended | "Play for a minute to start a streak." |

Below: "Best: 31 days. 140 days played in all." **How it works** opens the rules. **Hide streak** takes it off every page in this browser; one link brings it back.

### Above the songs
The line that is there gets the number in front: "12-day streak. You played 42 minutes in the last 7 days."

### In a song
The first time a day counts, and only once the music stops, a notice says "Day 12." On a milestone (7, 30, 50, 100, each further 100, each year) or when a streak has come back, it also has a **Share** button. It goes away when you play or close it. Nothing ever moves while you play.

### Sharing
A picture of 1080 × 1080, made in the browser: the number, the 7 marks, and since when. **Share** opens the phone's own menu, **Copy** and **Save** are there when that is not. Only what the browser can do is offered.

A link would be useless for most, because many of these servers run at home. And the picture sends nothing anywhere: no name, no song, no address of the server.

## API
`GET /api/practice?today=…` also answers `streak`:

`{ days, since, playedToday, restDays, comeback: { days, played } | null, best, total, rested }`

- `days` 0 and `since` null without a streak.
- `restDays`: what is left before today.
- `comeback.days`: the days that would come back. `played`: 0 to 2 of the 3.
- `rested`: rest days within the 28 days of the log.

## Parts
| File | Job |
| --- | --- |
| `packages/schema/src/practice.ts` | The rules as numbers, the contract |
| `apps/api/src/practice/{streak,days}.ts` | Pure: days played in, streak out |
| `apps/web/src/lib/practice/streak.ts` | Pure: words, milestones, the 7 marks, whether it is hidden |
| `apps/web/src/lib/practice/streak-card.ts` | Draws the picture |
| `apps/web/src/components/practice/{streak-panel,streak-marks,streak-notice,share-streak-dialog}.tsx` | The screens |

## When things go wrong
- **Offline:** the notice waits, the time is not lost. That is how reports work already.
- **Travelling:** a day that is skipped by flying west to east is a rest day. A day ahead of the server's is accepted, as before.
- **The picture cannot be made:** the dialog says so.
- **Sharing is cancelled:** nothing happens.

## Tests
- Unit: every rule, both edges of each number, months, leap days, a day ahead, words, milestones.
- API: only one's own days, a minute from two reports and two songs, deleted songs.
- Browser: each state, the notice after a minute, hiding, the picture, phone width.

## Left out
Reminders, goals, rewards, a ranking, and streaks with friends. Duolingo says that people with a friend streak are 22% more likely to do their lesson. That is worth a look later, but it shows friends when you practise, so it needs a decision of its own.
