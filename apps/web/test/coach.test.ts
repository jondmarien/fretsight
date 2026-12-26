import type {
  CoachReply,
  CoachRequest,
  Edit,
  ErrorCode,
  SongAnalysis,
  TabBar,
} from "@fretsight/schema";
import { applyEdits } from "@fretsight/score";
import { beforeEach, describe, expect, test } from "bun:test";
import { RequestError } from "../src/lib/api/errors.ts";
import { keyProblem, questionProblem } from "../src/lib/coach/problems.ts";
import { changedText, isOutdated, proposeChange, spanOf } from "../src/lib/coach/proposal.ts";
import { barsText, scopeChoices, WHOLE_SONG } from "../src/lib/coach/scope.ts";
import {
  type CoachQuestion,
  CoachSession,
  type CoachTurn,
  historyOf,
  UnsavedEditsError,
} from "../src/lib/coach/session.ts";
import { suggestedQuestions } from "../src/lib/coach/suggestions.ts";
import type { SavedSong } from "../src/lib/edit/edit-queue.ts";
import { demoSong } from "./demo-song.ts";
import { settle } from "./fake-media.ts";

const barsOf = (song: SongAnalysis): TabBar[] =>
  song.arrangements.find((a) => a.id === "original")?.bars ?? [];

/** Keeps only the first note of every beat, with fresh ids, the way a coach would thin a bar out. */
function thinned(song: SongAnalysis, startBar: number, endBar: number): Edit {
  const bars = barsOf(song)
    .slice(startBar, endBar)
    .map((bar) => ({
      ...bar,
      beats: bar.beats
        .filter((_, i) => i % 2 === 0)
        .map((beat) => ({
          ...beat,
          id: `new-${beat.id}`,
          notes: beat.notes.slice(0, 1).map((note) => ({ ...note, id: `new-${note.id}` })),
        })),
    }));
  return { type: "replaceBars", arrangement: "original", startBar, bars };
}

const reply = (text: string, proposal: CoachReply["proposal"] = null): CoachReply => ({
  text,
  proposal,
  costUsd: 0.004,
});

describe("what a question is about", () => {
  const { sections } = demoSong();
  const loop = { startBar: 1, endBar: 9 };

  test("prefers the selected bar, then the loop, then the whole song", () => {
    const first = (picked: typeof loop | null, looped: typeof loop | null) =>
      scopeChoices({ sections, picked, loop: looped, currentBar: 0 })[0];
    expect(first(null, null)).toEqual(WHOLE_SONG);
    expect(first(null, loop)).toMatchObject({ label: "Loop: bars 2 to 9", range: loop });
    expect(first({ startBar: 4, endBar: 5 }, loop)).toMatchObject({ label: "Selected: bar 5" });
  });

  test("counts bars the way people do", () => {
    expect(barsText({ startBar: 0, endBar: 1 })).toBe("bar 1");
    expect(barsText({ startBar: 9, endBar: 13 })).toBe("bars 10 to 13");
  });
});

describe("first questions", () => {
  test("name this song's own parts, and its chords as the player sees them", () => {
    const questions = suggestedQuestions(demoSong(), "original", null);
    expect(questions[0]).toBe("Make the chorus easier to play");
    expect(questions[1]).toBe("Turn the chorus into Travis picking");
    // F#m sounds, but with the capo on 2 the player holds and reads Em.
    expect(questions.join(" ")).toContain("Em");
    expect(questions.join(" ")).not.toContain("F#m");
  });

  test("follow the selected bars and the version on screen", () => {
    const questions = suggestedQuestions(demoSong(), "simple-strumming", {
      startBar: 2,
      endBar: 4,
    });
    expect(questions[0]).toBe("Make bars 3 to 4 easier to play");
    expect(questions[1]).toContain("strumming pattern");
    const verse = suggestedQuestions(demoSong(), "original", { startBar: 1, endBar: 9 });
    expect(verse[0]).toBe("Make the verse easier to play");
  });

  test("point at a chord from outside the key", () => {
    const song = demoSong();
    const chords = song.chords.map((c, i) => (i === 1 ? { ...c, symbol: "Bb" } : c));
    const questions = suggestedQuestions({ ...song, capo: 0, chords }, "original", {
      startBar: 1,
      endBar: 9,
    });
    expect(questions).toContain("Why does Bb work in the verse?");
  });

  test("still make sense without sections, chords or a key", () => {
    const bare = { ...demoSong(), sections: [], chords: [], key: null };
    const questions = suggestedQuestions(bare, "original", null);
    expect(questions).toHaveLength(4);
    expect(questions[0]).toBe("Make this song easier to play");
    expect(new Set(questions).size).toBe(4);
  });
});

describe("a proposal", () => {
  test("shows only the bars that really differ", () => {
    const song = demoSong();
    const edit = thinned(song, 2, 6);
    if (edit.type !== "replaceBars") throw new Error("unreachable");
    // Bar 4 comes back with new ids but the same music.
    const same = barsOf(song)[3];
    if (!same) throw new Error("the demo song has no bar 4");
    edit.bars[1] = {
      ...same,
      beats: same.beats.map((b) => ({ ...b, id: `again-${b.id}`, notes: [] })),
    };
    edit.bars[1].beats = same.beats.map((b) => ({
      ...b,
      id: `again-${b.id}`,
      notes: b.notes.map((n) => ({ ...n, id: `again-${n.id}` })),
    }));
    const change = proposeChange(song, [edit], "simple-picking");
    expect(change?.arrangement).toBe("original");
    expect(change?.bars).toEqual([
      { startBar: 2, endBar: 3 },
      { startBar: 4, endBar: 6 },
    ]);
    expect(spanOf(change?.bars ?? [])).toEqual({ startBar: 2, endBar: 6 });
    expect(changedText(change?.bars ?? [], barsText)).toBe("bar 3 and bars 5 to 6");
  });

  test("marks the bar of a new chord", () => {
    const song = demoSong();
    const chord = song.chords[3];
    if (!chord) throw new Error("the demo song has no fourth chord");
    const change = proposeChange(
      song,
      [{ type: "setChord", chordId: chord.id, symbol: "Dsus2" }],
      "simple-picking",
    );
    expect(change?.arrangement).toBe("simple-picking");
    expect(change?.bars).toEqual([{ startBar: chord.bar, endBar: chord.bar + 1 }]);
  });

  test("that does not fit the song is refused instead of breaking the page", () => {
    const edit: Edit = { type: "deleteNote", arrangement: "original", noteId: "gone" };
    expect(proposeChange(demoSong(), [edit], "original")).toBeNull();
  });

  test("is outdated once the same bars were edited, but not by edits elsewhere", () => {
    const asked = demoSong();
    const edits = [thinned(asked, 2, 4)];
    const noteIn = (bar: number) => barsOf(asked)[bar]?.beats[0]?.notes[0]?.id ?? "";
    const remove = (bar: number): Edit => ({
      type: "deleteNote",
      arrangement: "original",
      noteId: noteIn(bar),
    });
    // The server sends every song as a new copy.
    expect(isOutdated(asked, structuredClone(asked), edits)).toBe(false);
    expect(isOutdated(asked, applyEdits(asked, [remove(6)]), edits)).toBe(false);
    expect(isOutdated(asked, applyEdits(asked, [remove(3)]), edits)).toBe(true);
  });

  test("is outdated after a change of capo", () => {
    const asked = demoSong();
    expect(isOutdated(asked, { ...asked, capo: 3 }, [thinned(asked, 2, 4)])).toBe(true);
  });
});

describe("a conversation", () => {
  let saved: SavedSong | null;
  let requests: { request: CoachRequest; signal: AbortSignal }[];
  let answers: PromiseWithResolvers<CoachReply>[];
  let refreshed: number;
  let session: CoachSession;
  const turns = (): readonly CoachTurn[] => session.state.get().turns;
  const question = (text: string): CoachQuestion => ({
    text,
    scope: { id: "loop", label: "Loop", range: { startBar: 1, endBar: 3 } },
    arrangement: "original",
  });
  const answer = async (text: string): Promise<void> => {
    answers.at(-1)?.resolve(reply(text));
    await settle();
  };

  beforeEach(() => {
    saved = { song: demoSong(), revision: 7 };
    requests = [];
    answers = [];
    refreshed = 0;
    session = new CoachSession({
      ask: (request, signal) => {
        requests.push({ request, signal });
        const pending = Promise.withResolvers<CoachReply>();
        answers.push(pending);
        return pending.promise;
      },
      savedSong: () => Promise.resolve(saved),
      refresh: () => {
        refreshed++;
        return Promise.resolve();
      },
    });
  });

  test("sends the question with the revision and bars it is about", async () => {
    void session.ask(question("Make it easier"));
    expect(session.state.get().thinking).toBe(true);
    await settle();
    expect(requests[0]?.request).toEqual({
      revision: 7,
      arrangement: "original",
      message: "Make it easier",
      range: { startBar: 1, endBar: 3 },
      history: [],
    });
    await answer("Try this.");
    expect(session.state.get().thinking).toBe(false);
    expect(turns()[0]).toMatchObject({ status: "answered", reply: { text: "Try this." } });
  });

  test("takes one question at a time", async () => {
    void session.ask(question("One"));
    void session.ask(question("Two"));
    await settle();
    expect(requests).toHaveLength(1);
    expect(turns()).toHaveLength(1);
  });

  test("remembers the last four exchanges and skips questions without an answer", async () => {
    for (let i = 1; i <= 5; i++) {
      void session.ask(question(`Question ${i}`));
      await settle();
      await answer(`Answer ${i}`);
    }
    void session.ask(question("Fails"));
    await settle();
    answers.at(-1)?.reject(new RequestError("astra_failed", 502, "bad"));
    await settle();
    void session.ask(question("Last"));
    await settle();
    const { history } = requests.at(-1)?.request ?? { history: [] };
    expect(history).toHaveLength(8);
    expect(history[0]).toEqual({ role: "player", text: "Question 2" });
    expect(history.at(-1)).toEqual({ role: "coach", text: "Answer 5" });
  });

  test("history says which bars a proposal was about, and what the player decided", () => {
    const song = demoSong();
    const edits: Edit[] = [{ type: "setChord", chordId: song.chords[2]?.id ?? "", symbol: "Am" }];
    const proposal = { summary: "Darker", revision: 7, edits };
    const turn = {
      question: question("Q"),
      reply: { ...reply("A"), proposal },
      asked: { song, revision: 7 },
    } as CoachTurn;
    const bar = song.chords[2]?.bar ?? 0;
    const at = { startBar: bar, endBar: bar + 1 };
    const last = (decision?: "accepted" | "discarded") =>
      historyOf([{ ...turn, decision } as CoachTurn]).at(-1)?.proposal;
    // Only what is still open is not in the tab, so only that is sent along.
    expect(last()).toEqual({ ...at, decision: "open", edits });
    expect(historyOf([{ ...turn }, turn]).filter((entry) => entry.proposal?.edits)).toHaveLength(1);
    expect(last("accepted")).toEqual({ ...at, decision: "accepted" });
    expect(last("discarded")).toEqual({ ...at, decision: "discarded" });
  });

  test("history never passes the length the server accepts", () => {
    const long = { question: question("Q"), reply: reply("x".repeat(9000)) } as CoachTurn;
    expect(historyOf([long]).at(-1)?.text).toHaveLength(3000);
  });

  test("a song that changed elsewhere is fetched again, and the question can be repeated", async () => {
    void session.ask(question("Make it easier"));
    await settle();
    answers.at(-1)?.reject(new RequestError("conflict", 409, "stale"));
    await settle();
    expect(refreshed).toBe(1);
    const failed = turns()[0];
    expect(failed?.status).toBe("failed");
    saved = { song: demoSong(), revision: 9 };
    void session.askAgain(failed?.id ?? 0);
    await settle();
    expect(turns()).toHaveLength(1);
    expect(requests.at(-1)?.request).toMatchObject({ message: "Make it easier", revision: 9 });
  });

  test("does not ask about a tab with edits that could not be saved", async () => {
    saved = null;
    await session.ask(question("Make it easier"));
    expect(requests).toHaveLength(0);
    expect(turns()[0]?.error).toBeInstanceOf(UnsavedEditsError);
  });

  test("stopping cancels the request, and a late answer is ignored", async () => {
    void session.ask(question("Never mind"));
    await settle();
    session.stop();
    expect(requests[0]?.signal.aborted).toBe(true);
    expect(session.state.get().thinking).toBe(false);
    void session.ask(question("This instead"));
    await settle();
    answers[0]?.resolve(reply("Too late"));
    await settle();
    expect(turns().map((t) => t.status)).toEqual(["stopped", "thinking"]);
    await answer("Here");
    expect(turns()[1]).toMatchObject({ status: "answered", reply: { text: "Here" } });
  });
});

describe("when there is no answer", () => {
  const fail = (
    code: "astra_over_cap" | "astra_key_rejected" | "astra_no_credit" | "astra_failed",
  ) => new RequestError(code, 402, "");

  test("a limit that is reached can be raised in Settings", () => {
    const own = questionProblem(fail("astra_over_cap"), { capUsd: 5 });
    expect(own.message).toContain("$5.00");
    expect(own.next).toBe("settings");
  });

  test("a rejected key leads to Settings, a failed answer to another try", () => {
    const own = { capUsd: null };
    expect(questionProblem(fail("astra_key_rejected"), own).next).toBe("settings");
    expect(questionProblem(fail("astra_failed"), own).next).toBe("ask-again");
    expect(questionProblem(fail("astra_no_credit"), own).next).toBe("ask-again");
    expect(questionProblem(new UnsavedEditsError(), own).message).toContain("not saved");
  });

  test("an own AI that is set up wrong leads to Settings, one that is off to another try", () => {
    const next = (code: ErrorCode) => questionProblem(new RequestError(code, 424, ""), undefined);
    for (const code of ["endpoint_address", "endpoint_key", "endpoint_model"] as const)
      expect(next(code).next).toBe("settings");
    for (const code of [
      "endpoint_unreachable",
      "endpoint_context",
      "endpoint_slow",
      "endpoint_credit",
      "endpoint_refused",
    ] as const) {
      expect(next(code).next).toBe("ask-again");
      expect(next(code).message).not.toContain("OpenAI");
    }
  });

  test("the same words are used in Settings", () => {
    const own = { capUsd: null };
    expect(keyProblem("key_rejected", own)).toEqual(
      questionProblem(fail("astra_key_rejected"), own),
    );
  });
});
