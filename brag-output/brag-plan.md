# Fretsight: launch video plan

**One sentence:** Give it a song, and it works out the chords and the tab and plays along with you.
**For:** guitarists who learn songs by ear, or try to.
**Sets it apart:** the coach rewrites the tab itself, and the whole thing runs on your own computer.

## Angle

**The soundtrack is the tab on screen.** The built-in demo song, "Porch Light", is notation data:
96 BPM, capo 2, G D Em C. The guitar in this video is made from those exact strings and frets, so
every digit you see is a note you hear. When a button in the app changes the music, the music changes.

- **Hook:** six bare strings, plucked. "Hear a song." On the next downbeat the room turns to paper,
  and the same strings are a tab: "See how to play it."
- **Highlight 1:** play along. The chord now, the next one, the tab and the words, all in time.
- **Highlight 2:** press "Guitar removed" and the guitar really leaves the soundtrack. "Now you are the guitar."
- **Highlight 3:** ask the coach for an easier chorus. It rewrites the bars, and you hear the new ones.
- **Punchline:** the last chord is strummed over the logo, on the strings from the first second.

**Tone:** default. Punchy, warm, clean. **Format:** 1920x1080, 60 fps, 45 s.

## Look

The app's own: green-grey room, a lit sheet of paper, orange that only means "now", pencil blue that
only means "suggested by the coach". Besley for titles, Atkinson Hyperlegible Next for the rest.
The real app runs inside the video. Nothing in it is redrawn.

## Storyboard

96 BPM, 4/4. One bar is 2.5 s, one beat 0.625 s. 18 bars = 45 s. Every cut is on a beat.

| Bars | Time | Heard | Seen |
| --- | --- | --- | --- |
| 1 | 0.0 | G, guitar alone | Dark. Six strings swing as they are plucked. "Hear a song." |
| 2 | 2.5 | D, guitar alone | Paper. Each note lands as its fret number. "See how to play it." |
| 3 | 5.0 | Em, shaker joins | "Bring a song": link, file or microphone. A file is dropped in |
| 4 | 7.5 | C, build | The real progress page, one stage per beat |
| 5 | 10.0 | G, whole band | The app, full screen, playing |
| 6 | 12.5 | D | Close on the chords. "The chord now. The chord next." |
| 7-8 | 15.0 | Em C | Close on the tab. "Every note and every word." |
| 9 | 20.0 | G, **no guitar** | "Guitar removed" is pressed. "Take the guitar out." |
| 10 | 22.5 | D, no guitar | "Now you are the guitar." |
| 11 | 25.0 | Em, guitar back | "Too hard? Say so." The question is typed |
| 12 | 27.5 | C | "The coach rewrites the tab." The answer is opened in the tab |
| 13-14 | 30.0 | C G, **the easier chorus** | "Same chorus. Fewer notes." Hear it, then Accept |
| 15-16 | 35.0 | D Em | Four quick ones: shapes, tunings, tuner, phone |
| 17-18 | 40.0 | G, one strum | Logo on the strings. What it is, and where to get it |

## Kept honest

- The song and its lyrics are made up. No real song, person or account is shown.
- The coach's answer is one Astra really gave for this chorus, replayed from
  `docs/research/astra-experiment`. The wait before it is shortened, and so is the analysis. The page
  itself still says "This takes a few minutes".
- The guitar, bass, drums and keys are synthesised for this video.
- "Suggested tuning", never "detected", as the README asks.

## Making it again

Everything is in `work/`. `shim.js` gives the running app one clock that is moved by hand, `stage.js`
is the timeline, `render.mjs` photographs each frame, `audio.py` plays the tab, and `finish.sh` puts the two together. The app has to run
in fixture mode on port 8799 with a data folder of its own, never the real one.
