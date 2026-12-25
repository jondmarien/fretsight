import type { ArrangementId, CoachReply, CoachRequest } from "@fretsight/schema";
import { RequestError } from "../api/errors.ts";
import type { SavedSong } from "../edit/edit-queue.ts";
import { createStore, type ReadableStore, type Store } from "../store.ts";
import { proposeChange, spanOf } from "./proposal.ts";
import type { CoachScope } from "./scope.ts";

export type CoachProposal = NonNullable<CoachReply["proposal"]>;

export interface CoachQuestion {
  text: string;
  scope: CoachScope;
  arrangement: ArrangementId;
}

export interface CoachTurn {
  id: number;
  question: CoachQuestion;
  status: "thinking" | "answered" | "failed" | "stopped";
  reply: CoachReply | null;
  error: unknown;
  /** The saved song the answer is about. Null until the question has been sent. */
  asked: SavedSong | null;
  decision: "accepted" | "discarded" | null;
}

export interface CoachState {
  turns: readonly CoachTurn[];
  /** The question being worked on. One at a time: each answer builds on the last. */
  thinking: boolean;
}

export interface CoachDeps {
  ask(request: CoachRequest, signal: AbortSignal): Promise<CoachReply>;
  /** The song once every edit is saved, or null when saving failed. */
  savedSong(): Promise<SavedSong | null>;
  /** Fetches the newest song after the server said ours is old. */
  refresh(): Promise<void>;
}

/** Edits made just now could not be saved, so Astra would judge a tab nobody is looking at. */
export class UnsavedEditsError extends Error {
  override readonly name = "UnsavedEditsError";
}

const MAX_HISTORY = 8;
const MAX_HISTORY_TEXT = 3000;

/** One conversation about one song. It lives in this browser tab and nowhere else. */
export class CoachSession {
  readonly #deps: CoachDeps;
  readonly #store: Store<CoachState> = createStore<CoachState>({ turns: [], thinking: false });
  #running: AbortController | null = null;
  #lastId = 0;

  constructor(deps: CoachDeps) {
    this.#deps = deps;
  }

  get state(): ReadableStore<CoachState> {
    return this.#store;
  }

  /** Does nothing while another question is being answered. */
  async ask(question: CoachQuestion): Promise<void> {
    if (this.#running) return;
    const running = new AbortController();
    this.#running = running;
    const history = historyOf(this.#store.get().turns);
    const id = ++this.#lastId;
    this.#store.patch({
      thinking: true,
      turns: [
        ...this.#store.get().turns,
        {
          id,
          question,
          status: "thinking",
          reply: null,
          error: null,
          asked: null,
          decision: null,
        },
      ],
    });
    try {
      const asked = await this.#deps.savedSong();
      running.signal.throwIfAborted();
      if (!asked) throw new UnsavedEditsError();
      this.#change(id, { asked });
      const { text, scope, arrangement } = question;
      const range = scope.range && { ...scope.range };
      const request = { revision: asked.revision, arrangement, message: text, range, history };
      const reply = await this.#deps.ask(request, running.signal);
      running.signal.throwIfAborted();
      this.#change(id, { status: "answered", reply });
    } catch (error) {
      if (running.signal.aborted) return;
      this.#change(id, { status: "failed", error });
      if (error instanceof RequestError && error.code === "conflict") await this.#deps.refresh();
    } finally {
      if (this.#running === running) {
        this.#running = null;
        this.#store.patch({ thinking: false });
      }
    }
  }

  /** Asks the same thing again. A try that came to nothing makes room for the new one. */
  async askAgain(turnId: number): Promise<void> {
    const turn = this.#store.get().turns.find((t) => t.id === turnId);
    if (!turn || this.#running) return;
    if (turn.status !== "answered")
      this.#store.patch({ turns: this.#store.get().turns.filter((t) => t !== turn) });
    await this.ask(turn.question);
  }

  /** Stops waiting. The server may already have paid for the answer. */
  stop(): void {
    if (!this.#running) return;
    this.#running.abort();
    this.#running = null;
    const turn = this.#store.get().turns.at(-1);
    if (turn) this.#change(turn.id, { status: "stopped" });
    this.#store.patch({ thinking: false });
  }

  /** Null takes the decision back. */
  decide(turnId: number, decision: CoachTurn["decision"]): void {
    this.#change(turnId, { decision });
  }

  #change(id: number, fields: Partial<CoachTurn>): void {
    this.#store.patch({
      turns: this.#store
        .get()
        .turns.map((turn) => (turn.id === id ? { ...turn, ...fields } : turn)),
    });
  }
}

/** The latest full exchanges, oldest first. Questions without an answer would only confuse. */
export function historyOf(turns: readonly CoachTurn[]): CoachRequest["history"] {
  const latest = turns.findLast((turn) => turn.reply?.proposal);
  return turns
    .flatMap((turn): CoachRequest["history"] =>
      turn.reply
        ? [
            { role: "player", text: turn.question.text.slice(0, MAX_HISTORY_TEXT) },
            {
              role: "coach",
              text: turn.reply.text.slice(0, MAX_HISTORY_TEXT),
              ...proposalOf(turn, turn === latest),
            },
          ]
        : [],
    )
    .slice(-MAX_HISTORY);
}

/** So that "make that even easier" is about something the coach can find. */
function proposalOf(
  { question, reply, asked, decision }: CoachTurn,
  isLatest: boolean,
): Pick<CoachRequest["history"][number], "proposal"> {
  if (!asked || !reply?.proposal) return {};
  const change = proposeChange(asked.song, reply.proposal.edits, question.arrangement);
  const span = change && spanOf(change.bars);
  if (!span) return {};
  // The tab does not have an open proposal, and "keep that, but change the last note" is about it.
  const edits = isLatest && !decision ? { edits: reply.proposal.edits } : {};
  return { proposal: { ...span, decision: decision ?? "open", ...edits } };
}
