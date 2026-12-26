import type { AstraRun, Interpretation, InterpretRequest } from "@fretsight/schema";
import type { JobService, LeaseCredentials } from "../../jobs/service.ts";
import { errorFields } from "../../log.ts";
import { sha256 } from "../../security.ts";
import type { AstraAccounts } from "../accounts.ts";
import type { EndpointDeps } from "../endpoint/run.ts";
import type { AstraDeps } from "../session.ts";
import { runInterpretation, runOwnAiInterpretation } from "./run.ts";

interface InterpreterDeps extends AstraDeps, EndpointDeps {
  jobs: JobService;
  accounts: AstraAccounts;
}

const failed: AstraRun = { outcome: "failed", costUsd: 0, tips: [] };

/** The interpretation step of an analysis. The song remembers how it went and what it cost. */
export class Interpreter {
  constructor(private readonly deps: InterpreterDeps) {}

  /**
   * Null when there is nothing to use, for whatever reason: the worker then goes on without. Only a
   * lost lease is an error.
   */
  async interpret(
    lease: LeaseCredentials,
    evidence: InterpretRequest,
  ): Promise<Interpretation | null> {
    const { jobs } = this.deps;
    const evidenceHash = sha256(JSON.stringify(evidence));
    const song = jobs.beginInterpretation(lease, evidenceHash);
    if (song?.known) return song.known;
    if (!song || !isWorthAsking(evidence)) return null;
    const { run, interpretation } = await this.#ask(song, evidence, () => jobs.isLeased(lease));
    jobs.finishInterpretation(lease, song.songId, run, { evidenceHash, interpretation });
    return interpretation;
  }

  async #ask(
    song: { ownerId: string; title: string; artist: string | null },
    evidence: InterpretRequest,
    isWanted: () => boolean,
  ): Promise<{ run: AstraRun | null; interpretation: Interpretation | null }> {
    const { accounts, log } = this.deps;
    try {
      const account = accounts.resolve(song.ownerId);
      if (account === "astra_unavailable") return { run: null, interpretation: null };
      if (typeof account === "string") return { run: failed, interpretation: null };
      if (account.provider === "endpoint" && !account.checkSongs)
        return { run: null, interpretation: null };
      const mayContinue = (): boolean => isWanted() && account.isCurrent();
      const task = { evidence, song };
      const outcome =
        account.provider === "endpoint"
          ? await runOwnAiInterpretation(this.deps, account, task, mayContinue)
          : await runInterpretation(this.deps, account, task, mayContinue);
      const { costUsd } = outcome;
      if (account.provider === "openai") accounts.note(account, outcome.ok ? null : outcome.code);
      if (outcome.ok) {
        const { interpretation, tips } = outcome.value;
        return { run: { outcome: "used", costUsd, tips }, interpretation };
      }
      const what = outcome.code === "astra_over_cap" ? "over_cap" : "failed";
      return { run: { outcome: what, costUsd, tips: [] }, interpretation: null };
    } catch (error) {
      log.error("interpretation broke", errorFields(error));
      return { run: failed, interpretation: null };
    }
  }
}

const isWorthAsking = ({ beatsMs, notes, chords }: InterpretRequest): boolean =>
  beatsMs.length >= 2 && notes.length + chords.length > 0;

/** What the schema cannot say about the measurements. Null = fine. */
export function evidenceProblem({ beatsMs, downbeats }: InterpretRequest): string | null {
  if (beatsMs.some((ms, i) => i > 0 && ms <= (beatsMs[i - 1] ?? 0))) return "beatsMs must rise";
  if (downbeats.some((beat) => beat >= beatsMs.length)) return "downbeats must point at beats";
  return null;
}
