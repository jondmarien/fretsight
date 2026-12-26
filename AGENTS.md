# Plucksight: notes for coding agents

Read [HANDOFF.md](HANDOFF.md) first. It has the state of the app, the checks to run and what never to touch.

## Rules of the project
Jon set these on 2026-12-26. They come before any feature. If a task would break one, stop and say so.

**Plucksight is for self-hosting only.** We run no server for other people. What is online from us is the source, and a demo with the demo song that takes no uploads and has no accounts. So do not build what only a service for strangers needs, such as complaint forms, email, invite links for many people, or friends.

1. **Always free.** No prices, paid plans, subscriptions or ads, and nothing that somebody only gets for money. Some models may only be used without making money, and the licence of this project says the same for everybody else.
2. **Tabs are private, always.** No public library, no feed, no search over other people's songs, no public links to a tab.
3. **Somebody's own server asks for no promise about rights.** With `PUBLIC_SERVER=true` it does, before every song, and it refuses to start with YouTube downloads or lyrics. That switch is a safety net for people who open a server anyway. The text is `UPLOAD_PROMISE` in `packages/schema/src/promise.ts`.
4. **Complaints about the project get an answer.** The address is copyright@plucksight.app.
5. **Never advertise with "any song", real song titles or real artists.** This goes for the README, pictures, videos, demos and posts. Show the demo song and invented lyrics.
6. **Never use OpenAI's name or logo to advertise.** Saying plainly which service gets somebody's data is not advertising, and has to stay.
7. **YouTube downloads stay off** unless the person who runs the server switches them on, and never run on anything of ours. So is the sign-in with Firefox that goes with them. The embedded YouTube player may stay.
8. **Do not call the project "open source".** Its licence forbids commercial use, so it is not. The words are **"free to self-host, source on GitHub"**, everywhere: in the app, the docs, pull requests, videos and social posts.
9. **Check the licence before adding anything:** a package, model, font, sound, picture or data set. Then run `bun run gen:notices`. What is not a package goes into the credits in `scripts/notices.ts`.

## Pull requests
- **Show proof in the description.** Whenever a change can be seen in the app, add screenshots, before and after where there was a before. Take them at a desktop and a phone width if both change.
- Look at every picture before it goes in. This repository is public, so show only the demo song and invented lyrics, never Jon's songs, account, keys or anybody's data.
- Keep pictures off `main`. Put them on the branch `pr-screenshots`, which is never merged, in a folder `pr-<number>`, and link them by commit: `https://raw.githubusercontent.com/jondmarien/fretsight/<commit>/pr-<number>/after.png`.
- When nothing can be seen, show other proof: the test that failed before and passes now, or the numbers measured before and after.
