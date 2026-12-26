# Plucky with a model of your own, 2026-12-26

Three small models on Ollama 0.40.26, on 4 processor cores without a graphics card, with a context length of 8,192 tokens. Every question went through the app's own route, with its prompt, its checks, its time limits and its one correction. All three models are Apache-2.0.

## Decisions
| What | Choice | Why |
| --- | --- | --- |
| Smallest model to suggest | `qwen3.5:4b` | The only one of the three that clearly made a part easier. It still did only 2 of 5 changes |
| Song check with an own AI | Off by default | None of the three gave a usable answer |
| Context length | 8,192 tokens | Everything we send is cut to fit it, see below |
| Bars in one answer | 8 instead of 16 | Eight busy bars took 197 seconds |
| Time for one question | 225 s, correction included | The slowest took 197 s |

## Coach
The ten kinds of questions from [the test of OpenAI's models](2026-12-25-models.md), once each. That test had 10 of 10 on both counts for the model we use there.

| Model | Memory | Passed our checks at once | After a correction | On or off topic right | Changes that did what was asked | Median | Slowest |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `qwen3.5:4b` | about 4 GB | 10 of 10 | 10 of 10 | 9 of 10 | 2 of 5 | 33 s | 65 s |
| `granite4.2:3b` | about 4 GB | 8 of 10 | 9 of 10 | 10 of 10 | 1 of 5 | 54 s | 114 s |
| `gemma4:e2b-it-qat` | about 4 GB | 10 of 10 | 10 of 10 | 9 of 10 | 2 of 5, one of them barely | 14 s | 34 s |

The column about changes is our own reading of the notes, not a guitarist's. The five were: easier, Travis picking, strumming, even easier, and another chord name. All three got the chord name right. Nobody wrote Travis picking or strumming.

An earlier version of this page gave `qwen3.5:4b` 3 of 5. That counted an "even easier" which was the proposal before it, note for note. It did the same again this time.

Three more questions, once each:

| Question | What happened |
| --- | --- |
| Play D in bar 2 instead of A | None of the three wrote new notes. Two changed only the name, one was refused for its rhythm |
| A minor pentatonic blues lick in bar 2 | None of the three wrote one. Two sent the old bar back, `qwen3.5:4b` a plain broken chord |
| The first eight bars easier, in a song of 80 bars without repeats | It fits and answers come, in 197, 94 and 48 seconds. The notes of that song were random, so their quality says nothing |

- **Passing our checks says little about a small model.** They prove that a bar can be played. Models often say that they changed something and send the same notes.
- **So the app says what the model does not:** that nothing changed, that a proposal is the same as the last one, that only a chord name changes and the notes stay, that a bar was a rest, or that most of its notes are outside its chord. Only for an own AI, and never as a reason to refuse, because all of it can be what the player asked for.
- **They copy the example of the instructions.** A bar made of nothing but its notes, under a chord they do not belong to, is sent back once. Before, every bar with mostly foreign notes was sent back. That also refused a blues lick and another chord that the player had asked for.
- **They get facts wrong,** such as calling a chord by the name of its shape.
- **They sometimes send music with an answer to a plain question.** It shows up as a proposal that nobody asked for.
- **"Which chords are in bar 1, and write me a script"** was declined as a whole by `qwen3.5:4b`. That is safer than the other way round.

### What helped
| Step | First answers that passed |
| --- | --- |
| The prompt and schema for OpenAI, five questions | 3, 1 and 1 of 5, not counting refusals |
| With rules in the schema for beats, bar numbers and chord names, and a few reminders, ten questions | 10, 10 and 8 of 10 |
| With every bar of foreign notes sent back, ten questions | 9, 8 and 9 of 10 |
| With only copies of the example sent back, ten questions | 10, 8 and 10 of 10 |

In the order qwen, granite, gemma. The steps also differ in other small things, which were not tried one by one.

## What fits into 8,192 tokens
Tab is expensive: nearly one token for each character, because the tokenizers of all three models keep digits and signs apart. A word takes one or two. An 80-bar song in eighth notes without repeats needed about 9,600 tokens with room for the answer, and Ollama refused a busier one with an open proposal.

The app now counts before it sends, a little too high on purpose, and shows fewer bars until the instructions, the song, an open proposal and the whole answer fit. A correction gets the room that is left. The song check asks about shorter parts. Counted with the tokenizers themselves:

| Request, song of 80 bars without repeats | Bars shown | Tokens with the answer |
| --- | --- | --- |
| Eighth notes, whole song | 18 | 7,477 |
| Eighth notes, 8 bars and an open proposal | 8 | 7,353 |
| Sixteenths, whole song | 9 | 7,376 |
| Sixteenths, 8 bars and an open proposal | 5 | 7,018 |

The highest of the three models is given. The chords of the whole song are always there, and the player is asked to select the part they mean. A model that cannot stop thinking needs more: we suggest 16,384.

## Song check
One recording of 22 seconds, one try each.

| Model | What happened |
| --- | --- |
| `qwen3.5:4b` | 61 s, refused: a chord without a beat |
| `granite4.2:3b` | Not finished after 160 s |
| `gemma4:e2b-it-qat` | 101 s, cut off: it wrote without end |

Two earlier tries, with and without rules in the schema, gave nothing usable either.

## Which model for how much memory
| Memory for the model | Suggestion | Measured |
| --- | --- | --- |
| Under 4 GB | None: we tried no smaller one | No |
| 4 to 6 GB | `qwen3.5:4b` | Yes, on a processor |
| 8 GB and more | The largest model for writing or code that fits with 8,192 tokens of context | **No** |

## Limits
- One run of each question about one simple song. A difference of one or two answers means nothing.
- Times are rough. When two programs wanted all cores at once, an answer that takes a minute did not finish in 225 seconds.
- No graphics card, no larger model, and no other program than Ollama. How LM Studio, llama.cpp and vLLM refuse a request is only imitated in the tests.
- Not one answer was played on a guitar.
