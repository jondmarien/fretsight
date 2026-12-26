import type { AstraStatus, UserView } from "@fretsight/schema";
import { asc, eq } from "drizzle-orm";
import type { SessionUser } from "../auth.ts";
import type { Config } from "../config.ts";
import { type Db, writeTransaction } from "../db/client.ts";
import { astraSettings, user } from "../db/schema.ts";
import { HttpError, notFound } from "../errors.ts";
import { setKeepAudio } from "../media/expiry.ts";
import { type AstraErrorCode, astraHttpError } from "./errors.ts";
import type { KeyVault } from "./key-vault.ts";
import { type Ledger, monthStart } from "./ledger.ts";
import type { OpenAiClient } from "./openai.ts";
import { type Nanos, toNanos, toUsd } from "./prices.ts";
import type { PaidAccount } from "./session.ts";

type Settings = typeof astraSettings.$inferSelect;
type Problem = NonNullable<AstraStatus["problem"]>;

const PROBLEMS: Partial<Record<AstraErrorCode, Problem>> = {
  astra_key_rejected: "key_rejected",
  astra_no_credit: "no_credit",
  astra_over_cap: "over_cap",
};
const NO_PROBLEM = { problem: null, problemAt: null } as const;

/** Any text there counts, even one we cannot read: a damaged key is a problem to show, not no key. */
const hasOwnKey = (settings: Settings | undefined): boolean =>
  (settings?.sealedKey ?? null) !== null;

export interface UserAccount extends PaidAccount {
  userId: string;
  /** False once this key may no longer be used: deleted or replaced. */
  isCurrent: () => boolean;
}

interface AccountsDeps {
  db: Db;
  vault: KeyVault;
  ledger: Ledger;
  client: OpenAiClient;
  config: Pick<Config, "mediaTtlHours">;
  now: () => number;
}

/** Who may use Astra: everybody with an OpenAI key of their own, which pays for it. */
export class AstraAccounts {
  /** Per user, the latest key that is being checked. A newer key or a deletion makes it void. */
  readonly #checking = new Map<string, symbol>();

  constructor(private readonly deps: AccountsDeps) {}

  /** The user's own key, or why there is none. Nobody else's money is ever spent instead. */
  resolve(userId: string): UserAccount | "astra_unavailable" | "astra_key_rejected" {
    if (!hasOwnKey(this.#settings(userId))) return "astra_unavailable";
    const apiKey = this.#openKey(userId);
    if (!apiKey) {
      this.#noteProblem(userId, "key_rejected");
      return "astra_key_rejected";
    }
    const capOf = (): Nanos | null => this.#settings(userId)?.cap ?? null;
    return {
      userId,
      apiKey,
      person: this.deps.vault.codeFor(userId),
      // Read again each time, so that a cap lowered during a call holds for its second try.
      get cap() {
        return capOf();
      },
      isCurrent: () => this.#openKey(userId) === apiKey,
    };
  }

  /**
   * Remembers a problem with the key for Settings, until a call works again (`null`). What happened to
   * a key that has been replaced meanwhile says nothing about the new one.
   */
  note({ userId, isCurrent }: UserAccount, code: AstraErrorCode | null): void {
    const problem = code && PROBLEMS[code];
    if ((code && !problem) || !isCurrent()) return;
    if (problem) this.#noteProblem(userId, problem);
    else if (this.#settings(userId)?.problem) this.#save(userId, NO_PROBLEM);
  }

  status(userId: string): AstraStatus {
    const settings = this.#settings(userId);
    const own = hasOwnKey(settings);
    return {
      source: own ? "own" : "none",
      keyHint: (own && settings?.keyHint) || null,
      spentUsd: toUsd(this.deps.ledger.spentBy(userId)),
      capUsd: settings?.cap == null ? null : toUsd(settings.cap),
      problem: own ? this.#currentProblem(settings) : null,
    };
  }

  async saveKey(userId: string, key: string): Promise<AstraStatus> {
    const check = Symbol("key check");
    this.#checking.set(userId, check);
    const result = await this.deps.client.checkKey(key);
    if (this.#checking.get(userId) !== check)
      throw new HttpError(409, "conflict", "Your key was changed or deleted in the meantime.");
    this.#checking.delete(userId);
    if (result === "rejected") throw astraHttpError("astra_key_rejected");
    if (result === "no_model")
      throw new HttpError(
        424,
        "astra_key_rejected",
        "This key works, but its OpenAI project may not use both GPT-6.3 Astra and GPT-6.2 Sol.",
      );
    if (result === "unreachable")
      throw new HttpError(
        503,
        "astra_failed",
        "OpenAI could not be reached to check the key, so it was not saved. Try again.",
      );
    this.#save(userId, {
      sealedKey: this.deps.vault.seal(userId, key),
      keyHint: key.slice(-4),
      ...NO_PROBLEM,
    });
    return this.status(userId);
  }

  deleteKey(userId: string): AstraStatus {
    this.#checking.delete(userId);
    if (hasOwnKey(this.#settings(userId)))
      this.#save(userId, { sealedKey: null, keyHint: null, ...NO_PROBLEM });
    return this.status(userId);
  }

  setCap(userId: string, capUsd: number | null): AstraStatus {
    const cleared = this.#settings(userId)?.problem === "over_cap" ? NO_PROBLEM : {};
    this.#save(userId, { cap: capUsd === null ? null : toNanos(capUsd), ...cleared });
    return this.status(userId);
  }

  users(): UserView[] {
    const rows = this.#userRows().orderBy(asc(user.createdAt), asc(user.id)).all();
    return rows.map(userView);
  }

  setKeepAudio(userId: string, keepAudio: boolean): UserView {
    const { db, config, now } = this.deps;
    const find = () => this.#userRows().where(eq(user.id, userId)).get();
    const row = find();
    if (!row) throw notFound();
    if (row.role === "admin" && !keepAudio)
      throw new HttpError(400, "invalid_request", "The admin's audio is always kept.");
    writeTransaction(db, (tx) => setKeepAudio(tx, userId, keepAudio, now(), config.mediaTtlHours));
    return userView(find() ?? row);
  }

  /** Null when there is no key, or none that we can read. */
  #openKey(userId: string): string | null {
    const sealed = this.#settings(userId)?.sealedKey;
    return sealed ? this.deps.vault.open(userId, sealed) : null;
  }

  #noteProblem(userId: string, problem: Problem): void {
    this.#save(userId, { problem, problemAt: this.deps.now() });
  }

  #settings(userId: string): Settings | undefined {
    return this.deps.db.select().from(astraSettings).where(eq(astraSettings.userId, userId)).get();
  }

  #save(userId: string, values: Partial<Settings>): void {
    this.deps.db
      .insert(astraSettings)
      .values({ userId, ...values })
      .onConflictDoUpdate({ target: astraSettings.userId, set: values })
      .run();
  }

  #userRows() {
    return this.deps.db
      .select({
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        keepAudio: user.keepAudio,
      })
      .from(user);
  }

  /** A spent cap is no longer a problem once a new month has begun. */
  #currentProblem(settings: Settings | undefined): Problem | null {
    if (!settings?.problem) return null;
    const old = (settings.problemAt ?? 0) < monthStart(this.deps.now());
    return settings.problem === "over_cap" && old ? null : settings.problem;
  }
}

const userView = (row: {
  id: string;
  name: string;
  email: string;
  role: SessionUser["role"];
  keepAudio: boolean;
}): UserView => ({
  id: row.id,
  name: row.name,
  email: row.email,
  admin: row.role === "admin",
  keepAudio: row.role === "admin" || row.keepAudio,
});
