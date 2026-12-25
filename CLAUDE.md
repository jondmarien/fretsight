# Fretsight: notes for Claude

Read [HANDOFF.md](HANDOFF.md) first. It has the state of the app, the checks to run and what never to touch.

## Pull requests
- **Show proof in the description.** Whenever a change can be seen in the app, add screenshots, before and after where there was a before. Take them at a desktop and a phone width if both change.
- Look at every picture before it goes in. This repository is public, so show only the demo song and invented lyrics, never Jon's songs, account, keys or anybody's data.
- Keep pictures off `main`. Put them on the branch `pr-screenshots`, which is never merged, in a folder `pr-<number>`, and link them by commit: `https://raw.githubusercontent.com/jondmarien/fretsight/<commit>/pr-<number>/after.png`.
- When nothing can be seen, show other proof: the test that failed before and passes now, or the numbers measured before and after.
