# Invite links for a public server

**Dropped on 2026-12-26, never built.** Plucksight is for self-hosting only, so there is no public server. What follows is the plan as it was.

Decided with Jon on 2026-12-26. It comes after everything in [the list for a public server](../../legal/README.md#before-a-public-server-opens), and right before the first post.

## Why
Today the admin makes an invite, and it makes one account. To post on a site, one link has to work for many people, but not for everybody.

**A link in a public post is not really "invite only".** Anybody can use it until it is full, bots too. So the server counts as public, with all the duties that brings.

## What it does
- **A link has a name, a number of accounts, an end date and an off switch.** The admin makes it on the Invite page.
- **The page shows how many joined through each link.** That says which site brings people, without any tracking.
- **The whole server has a limit too.** When it is reached, no link works, whatever its own number says.
- **A full, ended or switched-off link says so,** and points to hosting it yourself. There is no waiting list: it would mean keeping the email addresses of people who have no account.
- **An invite for one person stays as it is.** It is a link with room for one.
- **Only the admin can invite.** Friends inviting friends may come with the shared streaks.

## The numbers for Jon's server
| | |
| --- | --- |
| X, Reddit, LinkedIn | 30 accounts each, so 90 |
| People Jon invites himself | 10 |
| **The whole server** | **100** |
| **New songs for each person** | **3 a day** |

**Why 3 a day.** The server works on one song at a time. A 4-minute song takes up to about 4 minutes on 4 cores, so a day has room for about 360 songs. If all 100 people use all 3, that is 300. So even the worst day fits. Their audio, kept for 7 days at about 25 MB a song, takes about 53 GB of the 160 GB disk. All of this is estimated, and has to be measured on the real server first.

**What it does not solve:** if everybody joins in the same hour and adds one song, the last one waits up to about 7 hours. So:
- **The queue is fair.** Everybody's first song comes before anybody's second.
- **The song page says how many songs are ahead.**
- **One site at a time.** Post on the next one when the queue is short again.

What counts as a new song: adding one, or adding new audio to one. A song that failed because of the server does not count. Editing, practising and the coach are not limited by this.

## Settings
Both are empty for somebody who hosts for themselves, and empty means no limit.

| Setting | Jon's server |
| --- | --- |
| `MAX_ACCOUNTS` | 100, without the admin |
| `MAX_SONGS_PER_DAY` | 3, not for the admin |

If the limits are not enough for somebody, the answer is always the same: it is free to self-host, source on GitHub, and there are no limits there.

## How it is built
- `invite` gets `name`, `max_uses` (1 for the old ones) and `disabled_at`. The unique index on `user.invite_id` has to go, because it is what makes an invite work once.
- **Counting and creating the account happen in one transaction.** Two people who take the last place at the same moment must not both get in. The same goes for the limit of the server.
- Only the hash of a code is stored, as now. A link is shown once.
- Sign-up is already limited to 10 tries a minute for each address. Whether bots need more than that shows after the first post. Confirming the email address, which comes earlier in the order, stops the simplest ones.

## Order
1. Pull requests 33 and 34
2. The new names, Plucksight and Plucky
3. The rest of the list for a public server: the promise at every upload, complaints, email, deleting an account
4. This
5. The first post, on one site

## Tests
- The last place goes to one of two people who sign up at the same moment.
- A full, ended, switched-off or made-up link lets nobody in, and none of them says which accounts exist.
- The limit of the server holds across several links.
- Invites from before the change still work once.
- The fourth song of a day is refused with the time when the next one is possible. A failed one does not count. The admin has no limit.
- With three people and nine songs, each person's first song is done before anybody's second.
