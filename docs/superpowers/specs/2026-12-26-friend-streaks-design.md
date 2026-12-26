# Streaks with friends

**Dropped on 2026-12-26, never built.** Plucksight is for self-hosting only, so there are hardly any friends on one server. The [own streak](2026-12-26-streak-design.md) stays.

The plan as it was: Jon asked for it on 2026-12-26, after the [practice streak](2026-12-26-streak-design.md). It needs that streak, so [PR 29](https://github.com/jondmarien/fretsight/pull/29) comes first.

## Goal
Two people on the same server keep a streak together, without either of them having to explain a day off.

## What is known
| Source | Finding | What it means here |
| --- | --- | --- |
| [Duolingo 2024](https://blog.duolingo.com/friend-streak/) | People with a friend streak are 22% more likely to do their daily lesson | They chose to have one, so they may be the keener ones. It does not show that the feature causes it |
| [Biedermann et al. 2023](https://doi.org/10.4018/ijmbl.318223), 38 people, 3 weeks | An app with a "habit buddy" against the same app without: **no significant difference** | The only controlled test found. It is small. Do not promise an effect |
| [Franken et al. 2022](https://doi.org/10.3389/fspor.2022.643150), over 800 runners | More running partners went with more runs a week | Company may help, at least when people really meet |
| [Hristova et al. 2022](https://doi.org/10.1016/j.chbr.2022.100172), interviews with 25 pupils | When a shared streak was about to end, some flooded the other with messages and were annoyed | No nudges. A day off of one person must not cost the other |
| [Duolingo 2024](https://blog.duolingo.com/product-lessons-friend-streak/) | Sending the first invitation is the biggest hurdle. More than 5 friends was not worth it | One link, one press. At most 5 |

So the reason to build this is that it is fun with people you know. That is enough, but it is the reason.

## How it is today
- Members cannot see that anybody else has an account. Only the admin has a list.
- There are no friends, no messages and no notifications. Names are not unique.
- Accounts are for one server. Servers do not know each other.

## Three ways to find a friend
1. **A link (recommended).** You send it with whatever you already use to talk. Nobody can be looked up, and it works like invites do.
2. **A list of everybody on the server.** Fewer steps, but it tells every member who else has an account. That is private today.
3. **Search by email.** Tells anybody who tries whether an address has an account.

## Rules
1. **A friend is somebody you keep a streak with.** One thing, not two: no followers, no profiles.
2. **The number is the days on which you both played** for a minute, since you became friends.
3. **It lasts as long as both of your own streaks do.** So the rest days of each of you protect it too, and if an own streak comes back, this one comes back with it.
4. **Your own streak never depends on a friend.**
5. **At most 5 friends.**
6. **Either one can end it,** at once and for both. The other is not told; the friend is no longer in the list.

Rule 3 is the difference from Duolingo, where one missed day ends it for both. It also means that nothing about streaks has to be stored. With what the server already works out for each person:

```ts
const from = latest(mine.since, theirs.since, friendsSince);
const days = myDays.filter((day) => day >= from && theirDays.has(day)).length;
```

This was tried against the real `streakOf` on six cases: rest days on different days, one streak ending, a new one, one that comes back, and a friendship that began later.

### Time zones
Days are calendar days of each player. Tuesday counts when both played on their own Tuesday. A friend's day is only over when it is over everywhere on earth (UTC−12), because the server does not know where they are. So a streak that ended can stay visible for up to a day longer, and none ends too early.

## What a friend sees
| Sees | Never sees |
| --- | --- |
| Your name | Your songs |
| Whether you have played today | How long or at what time |
| The days you both played | Your own streak, best or total |
| | Your email |

Whoever knows their own days can work out who missed one. That cannot be avoided with two people. The page never says it.

**Hide streak** hides this too, but only for you. To stop sharing, remove the friend. The page says that.

## What the player sees
![Mockup of the three screens](https://raw.githubusercontent.com/jondmarien/fretsight/5b3e831f77a6a291959df67d0321c0b4c7318f4b/pr-31/mockup.png)

### Your practice
A part **With friends** under the streak. Each friend has the number, 7 marks and one line. A full mark means that both played, an outline that the streak was kept by a rest day.

| State | Line |
| --- | --- |
| Both played today | "You both played today." |
| Only you | "You have played today. Robin has not yet." |
| Only the friend | "Robin has played today. Play for a minute and it counts." |
| Nobody yet | "Nobody has played yet today." |
| No streak | "Play on the same day to start a streak." |

**Remove** asks once: "End your streak with Robin? It is gone for both of you."

### Add a friend
Makes a link that works once, for 7 days. A new one switches the old one off. **Switch off** ends it without a new one.

### Opening a link
Shows who it is from and what both will see, before anything is shared. **Start** makes you friends. Without an account it says that the admin has to invite you first.

### In a song
The notice of the own streak gets one more sentence when a friend has already played: "Day 12 of your streak. Day 9 with Sam."

## Safety
- The code has 256 bits, is stored only as a hash and stands after the `#`, so it is not in the logs of a server or proxy. All as with invites.
- **Signing in must not move it into the address.** Today the way to the sign-in page puts the whole address into `?next=`. So the page for links is outside the signed-in part, and keeps the code in `sessionStorage` until you are back.
- The code goes to the API in the body, not in the path.
- Whoever has the link can use it, also somebody it was passed on to. They then see what is in the table above, and you see their name and can remove them.
- A friendship has an id of its own. The API never gives out the id of an account.
- Every answer is limited to one's own friendships. Somebody else's answers 404.
- 20 tries a minute for each account.

## API
| Request | Answer |
| --- | --- |
| `GET /api/friends?today=…` | `{ friends: Friend[], link: { expiresAt } \| null }` |
| `POST /api/friends/link` | 201 `{ code, expiresAt }`, shown once |
| `DELETE /api/friends/link` | 204 |
| `POST /api/friends/link/open` `{ code }` | `{ name }`. Changes nothing |
| `POST /api/friends` `{ code, today }` | 201, the friend |
| `DELETE /api/friends/{id}` | 204 |

`Friend`: `{ id, name, days, playedToday: { you, friend }, week: [{ day, mark: "both" | "kept" | "none" | "open" }] }`

404: the link is used, old or wrong. 409: your own link, friends already, or one of you has 5.

## Tables
- `friend_link`: user (key), hash of the code (unique), expires.
- `friendship`: id, two users in a fixed order so that a pair exists once, since which day.

Both go away with an account. One migration.

## Good to know before building
- **A backup brings back old friendships.** Somebody you removed is there again after a restore, like stopped share links are today. The README has to say so.
- **It costs a little time.** Each friend's days are added up when the page opens. Ten years of daily practice took 49 ms for one person, so 5 such friends are about a quarter of a second. Normal use is far below that.

## Decisions for Jon
1. **Link or list?** Recommended: the link.
2. **Do rest days protect a shared streak?** Recommended: yes. The strict way, where one missed day ends it for both, is easier to explain and closer to Duolingo, but it is where the pressure comes from.
3. **Reminding a friend?** Recommended: not at first. Fretsight has no notifications, so a nudge would only be seen by somebody who has already opened the app. A "well played" that a friend finds the next time would fit better, as a later step.

## Left out
Nudges, messages, rankings, groups of three or more, friends on other servers, sharing songs, a picture for sharing with a friend's name in it, and invites that make you friends at once. The last one is the best next step, because a new person needs two links otherwise.
