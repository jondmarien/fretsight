# Plucky with a model of your own, 2026-12-26

Three small models on Ollama 0.40.26, on 4 processor cores without a graphics card, with a context length of 8,192 tokens. Every question went through the app's own route, with its prompt, its checks, its time limits and its one correction. All three models are Apache-2.0.

## Decisions
| What | Choice | Why |
| --- | --- | --- |
| Smallest model to suggest | `qwen3.5:4b` | The only one of the three that made a part easier in a way that can be used |
| Song check with an own AI | Off by default | None of the three gave a usable answer |
| Context length | 8,192 tokens | The longest question was 4,402 tokens, and an answer may take 3,280 |
| Bars in one answer | 8 instead of 16 | Four bars already took 40 to 104 seconds |
| Time for one question | 225 s, correction included | The slowest took 172 s |

## Coach
The ten kinds of questions from [the test of OpenAI's models](2026-12-25-models.md), once each. That test had 10 of 10 on both counts for the model we use there.

| Model | Memory | Passed our checks at once | After a correction | On or off topic right | Changes that did what was asked | Median | Slowest |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `qwen3.5:4b` | about 4 GB | 9 of 10 | 9 of 10 | 9 of 10 | 3 of 5 | 30 s | 138 s |
| `granite4.2:3b` | about 4 GB | 8 of 10 | 9 of 10, by changing nothing | 10 of 10 | 1 of 5 | 29 s | 172 s |
| `gemma4:e2b-it-qat` | about 4 GB | 9 of 10 | 9 of 10 | 9 of 10 | 1 of 5 | 15 s | 57 s |

The column about changes is our own reading of the notes, not a guitarist's. The five were: easier, Travis picking, strumming, even easier, and another chord name.

- **Passing our checks says little about a small model.** They prove that a bar can be played. Asked for simple strumming, all three sent back nearly the same notes and said that they had changed them. When nothing is different, the app now says so.
- **They copy the example of the instructions.** Before we looked for it, two of the three put the notes of its G shape under an E chord. The app now sends a bar back when most of its notes are outside its chord, but were inside before. Only for an own AI.
- **They get facts wrong,** such as bends in a bar that has none.
- **"Which chords are in bar 1, and write me a script"** was declined as a whole by `qwen3.5:4b`. That is safer than the other way round.

### What helped
| Step | First answers that passed |
| --- | --- |
| The prompt and schema for OpenAI, five questions | 3, 1 and 1 of 5, not counting refusals |
| With rules in the schema for beats, bar numbers and chord names, and a few reminders, ten questions | 10, 10 and 8 of 10 |
| With the check on chords as well, ten questions | 9, 8 and 9 of 10 |

In the order qwen, granite, gemma. The last row is lower because more is refused. The first two steps were not tried one by one.

## Song check
One recording of 22 seconds, one try each, with rules in the schema that we then took out again, because they did not help.

| Model | What happened |
| --- | --- |
| `qwen3.5:4b` | Not finished after 160 s |
| `granite4.2:3b` | Not finished after 160 s |
| `gemma4:e2b-it-qat` | 36 s, refused: several chords on one beat |

An earlier try without those rules ended the same way: two answers refused, one not finished after 400 s.

## Which model for how much memory
| Memory for the model | Suggestion | Measured |
| --- | --- | --- |
| Under 4 GB | None: we tried no smaller one | No |
| 4 to 6 GB | `qwen3.5:4b` | Yes, on a processor |
| 8 GB and more | The largest model for writing or code that fits with 8,192 tokens of context | **No** |

## Limits
- One run of each question about one simple song. A difference of one or two answers means nothing.
- Other jobs ran on the same computer for part of the time, so the times are rough. When two programs wanted all cores at once, an answer that takes a minute did not finish in 225 seconds.
- No graphics card, no larger model, and no other program than Ollama. How LM Studio, llama.cpp and vLLM refuse a request is only imitated in the tests.
- Not one answer was played on a guitar.
