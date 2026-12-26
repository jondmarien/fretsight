# Practice tools

Jon asked for these on 2026-12-25 and was asleep while they were designed, so an independent review stood in for the approval of each section. Everything here can still be changed.

## Goal
Somebody who learns a hard part comes back to it for days. Today Fretsight forgets the loop, the speed and the place each time. Four things fix that:

1. **Saved loops:** keep the bars you work on, with a name.
2. **Speed trainer:** the loop changes its own speed while your hands stay on the guitar.
3. **Resume:** a song opens where you stopped.
4. **Practice log:** how long you played, on which days and songs.

## What others do, and what is known
| Source | What we take from it |
| --- | --- |
| [Soundslice, speed training](https://www.soundslice.com/help/en/player/basic/286/speed-training/) | Start, end, step, and rounds for each speed. Pausing keeps your place. Setting a speed by hand ends it. The count-in uses the new tempo |
| [Anytune, loop trainer](https://anytune.zendesk.com/hc/en-us/articles/360025666651-Step-It-Up-Loop-Trainer) | At the end it can keep looping, which is what we do. Loops can be saved |
| [Guitar Pro 8](https://www.guitar-pro.com/docs/gp8/audio/playback/speed) | The same ramp, in percent |
| [Henley 2001](https://doi.org/10.2307/3345868), 60 wind players | Steady increase, full speed and alternating tempos: **no significant difference** |
| [Allingham and Wöllner 2022](https://journals.sagepub.com/doi/full/10.1177/03057356211073481) | Musicians use the gradual increase most, then alternating |
| [Simmons 2012](https://journals.sagepub.com/doi/10.1177/0022429411424798), 29 musicians | Accuracy improved in the second session only when a night lay between |

So: offer both ways and claim that neither is better. Show days in the log, because coming back tomorrow has better evidence behind it than any tempo plan. No goals or badges: nothing we read supports them. Streaks were left out here too, and [came a day later](2026-12-26-streak-design.md) with rest days.

## Three ways to store it
1. **In the browser.** Least work, but lost with the browser and not on the phone. Own chord shapes do this and have that problem.
2. **On the server (chosen).** Follows you between devices and is in the backup by itself.
3. **Inside the song document.** Would raise the song's revision each time and clash with edits.

## What the player sees
### Loop bar
It shows while a loop is on, as today. New in it:

- The list of parts has two groups, **Sections** and **Your loops**.
- **Save loop** asks for a name, with "Bars 9 to 12" filled in. On a saved loop the button is **Edit loop**, to rename or delete it. Up to 50 for each song.
- **Speed trainer** opens a dialog. While it runs, the bar shows only "Round 3 of 18 at 65%, then 70%" and a Stop button, so that a phone has room for the tab.

### Speed trainer
| | Speed up | Slow and fast |
| --- | --- | --- |
| Settings | From 60%, to 100%, step 5%, 2 rounds at each speed | Slow 60%, fast 100%, 2 rounds each |
| End | Stays at the last speed and keeps looping | Goes on until you stop it |

- Every percentage is also shown in BPM.
- Starting it goes to the start of the loop, so that round 1 is a whole one.
- A round counts once when the loop is played to its end, also when that is the end of the recording. Pausing keeps the round. Jumping back by hand does not count.
- Changing the speed by hand, or switching the loop off, ends the trainer. Another range starts it at round 1.
- Stopping it keeps the speed that is playing.
- With **Count-in** on, there is one bar of clicks at the new tempo whenever the speed changes.
- YouTube only has a few speeds, so there it takes the nearest one. The dialog says so, and the bar shows the speed that is really playing and the next one that differs. The count-in also waits for a real change.
- Another source keeps the round. New audio files, such as stems that are finished, end the trainer.
- The last settings are remembered in this browser.

### Resume
A song opens at the bar where you stopped, with that loop and speed, but silent. A notice says so: "You are back where you stopped: bar 12 at 75%." **Start over** goes to the start, at full speed, without a loop. The notice goes away with a press on its cross or when you play.

- A place is saved only after 5 seconds of playing since this song was opened. Just looking at a song changes nothing.
- It is sent only when something was played or moved since the last time. So an old tab that is closed later does not win over the phone.
- New audio files keep the place, the loop and the speed.
- Stopping within the first bar at full speed without a loop is the same as the start, so there is no notice. Stopping at the end means the start.
- If you played, jumped, or set a loop or a speed before the answer is there, you stay where you are.

### Practice log
Page `/practice`, linked from the song list once there is something to show: "42 minutes in the last 7 days".

- Minutes of each of the last 28 days, as bars and as a table for screen readers.
- Time for each song over the same 28 days, longest first. A deleted song keeps its time as "Deleted songs".
- It counts while the recording moves or a count-in plays, not while a recording loads, by the clock, not by the length of the music. A computer that slept adds a minute at most. Days are those of the player's own time zone.

## API
| Request | Answer |
| --- | --- |
| `GET /api/songs/{id}/practice` | `{ loops, place }`, `place` null when never played |
| `POST /api/songs/{id}/practice` `{ place, played: { id, day, ms } }`, `played` null when only the place moved | 204 |
| `POST /api/songs/{id}/practice/loops` `{ name, startBar, endBar }` | 201, the loop |
| `PATCH /api/songs/{id}/practice/loops/{loopId}` `{ name }` | the loop |
| `DELETE /api/songs/{id}/practice/loops/{loopId}` | 204 |
| `GET /api/practice?today=2026-12-25` | `{ days: [{ day, ms }], songs: [{ songId, title, ms }] }` |

- Somebody else's song answers 404, like everywhere.
- `day` may be at most one day from the server's date (UTC), and one report at most 10 minutes. A day holds at most 24 hours.
- Nothing of this is in shared songs.

## Tables
- `practice_loop`: id, song (deleted with it), name, start bar, end bar, created.
- `practice_place`: song (key, deleted with it), position, speed, loop start, loop end, updated. A song has one owner, so this is one for each person.
- `practice_time`: the id of the report, user, day, song (set to null when it is deleted), milliseconds. One row for each report, about two a minute.

## Parts
| File | Job |
| --- | --- |
| `packages/schema/src/practice.ts` | The contract |
| `apps/api/src/practice/{service,routes}.ts` | Storage, ownership, limits |
| `apps/web/src/lib/player/trainer.ts` | Pure: which speed in which round |
| `apps/web/src/lib/player/player.ts` | Counts rounds, changes speed |
| `apps/web/src/lib/practice/session.ts` | One for each opened song, above the player: counts time, sends reports, goes back to the place |
| `apps/web/src/lib/practice/place.ts` | Pure: which place is worth going back to, and in which words |
| `apps/web/src/components/practice/*` | Dialogs, notice, page |

## When things go wrong
- **A report does not arrive:** its time waits for the next one, day by day and in pieces the server accepts. Each has an id and never changes, so one that arrived without us knowing counts once. What the server refuses for good is dropped, so that it cannot block the rest. Nothing is shown, because nobody practises to look at that.
- **You leave the song:** the last report goes out before the player is taken down.
- **The page closes:** a last report goes out with `keepalive`. A crash loses at most 30 seconds.
- **Saving a loop fails:** the dialog stays open with the reason.
- **The song has fewer bars than before:** loops that no longer fit are not offered, and resume goes to the start.
- **Two tabs or devices play at once:** both times count, and the last place wins.

## Tests
- Unit: the speeds of each round, rounds in the player (also pause, seek, manual speed, YouTube speeds, count-in), playing time over pauses, failures and midnight, ownership and limits in the API, deleted songs, backup and restore.
- Browser: save, pick, rename and delete a loop; a trainer that speeds up; resume after a reload and start over; the log after playing; phone width.

## Same bars twice
A saved loop can have the same bars as a section. The list then shows the saved loop, or it could not be renamed.

## Left out
Goals and reminders. Several loops in a row. Tempo above 125%, the limit of the player. Trainer settings for each loop.
