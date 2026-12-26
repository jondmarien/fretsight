# A clearer model than Demucs, and a rented graphics card, 2026-12-26

Two questions that belong together: can we replace `htdemucs_6s`, whose licence its own author calls "not clear", and can Modal or Google Colab run the replacement for nothing?

## The model
| | Licence of the weights | Guitar on MoisesDB | Processor only |
|---|---|---|---|
| `htdemucs_6s`, used now | "not clear", likely CC BY-NC | 4.05 dB ([source A](https://huggingface.co/sevagh/gaborformer)) | 50 s for a 4-minute song |
| **DeFormer-S (Meta)** | **CC BY-NC 4.0** | acoustic 4.10, electric 4.07 dB ([source B](https://huggingface.co/facebook/DeFormer)) | not usable, see below |
| DeFormer-M (Meta) | CC BY-NC 4.0 | acoustic 4.45, electric 4.94 dB (source B) | not tried |
| Gaborformer | non-commercial | 6.84 to 6.92 dB (source A) | not tried |
| BS-RoFormer SW | none stated, origin unknown | 7.57 dB (source A) | not tried |

**Do not compare the numbers of A and B.** They use different songs, different formulas, and B splits the guitar in two, which is harder. Only a test on the same songs can say which one gives better tabs.

**Measured here,** DeFormer-S on 4 cores of a 2.1 GHz Xeon with AMX and 15 GB RAM: 12 to 15 s for each of the first three of its six main layers, for 4 s of music, with a peak of 9.6 GB, although only one stem was to be decoded. At that speed a 4-minute song takes well over an hour. So it needs a graphics card, and whoever has none keeps Demucs.

## The graphics card
| | Modal | Google Colab, free |
|---|---|---|
| Free | [$30 of computing every month](https://modal.com/pricing), not only the first | Some GPU time, no fixed amount |
| For the public server | Allowed | **Not allowed:** [no "web service offerings"](https://research.google.com/colaboratory/faq.html), and free notebooks are for people who sit in front of them |
| Good for | Separating songs | Comparing the models once, by hand |

- **What $30 buys.** About 1,300 songs a month with the 90 s for each song that we assumed on 2026-12-24 (an L4, $0.000250 a second with processor and memory). The time was never measured on Modal. 100 people with 3 songs a day could ask for 9,000, so the limit for each person matters.
- **It cannot cost money by surprise,** if the [workspace budget](https://modal.com/docs/guide/budgets) is set to $30: it counts use before credits. A payment card is needed anyway.
- **Recordings leave the server.** Modal keeps what a function gets and returns [for up to 7 days](https://modal.com/docs/guide/security). A Modal Server keeps nothing, but our adapter uses a function. Change that first, and name Modal in the privacy policy.
- **They are routed through the United States** by default. Computing in Canada costs 1.75 times as much.
- **The rules forbid content that breaks copyright,** so the promise at every upload covers this too.
- When Modal fails or the budget is gone, the worker already separates the song itself with Demucs.

## On the graphics card of the person who uses it
A browser can do this with WebGPU, so nothing would have to leave the computer.

- **Demucs works that way.** Others measured about 20 s for a 5-minute song on a [laptop RTX 4080](https://github.com/HRSadeghi/demucs-onnx/blob/main/js/README.md), and 2.4 to 2.8 s for each 7.8 s on [Intel Iris Xe](https://huggingface.co/kreiners/htdemucs-fp16-web-onnx).
- **DeFormer does not fit.** Counted here: DeFormer-S needs 44 trillion operations for each 4 s of music, and DeFormer-M 156. Its largest attention table would be 14 GB in half precision if it is not cut up. We estimate many minutes for a song on a fast gaming card, and hours on a common laptop.

## Decided
Jon, on 2026-12-26: **keep Demucs, on the server's processor.** No Modal, no Colab, no DeFormer. Whether DeFormer finds more notes was not measured. The question of the licence stays as it was: the weights are probably only for uses without money, and this app is always free.

If the server becomes too slow, Demucs in the browser is the next thing to look at. Phones and browsers without WebGPU would still need the server.
