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

/** Any text there counts, even one we cannot read: a damaged key must not turn into the server's. */
const hasOwnKey = (settings: Settings | undefined): boolean =>
  (settings?.sealedKey ?? null) !== null;

export interface UserAccount extends PaidAccount {
  userId: string;
  /** False once this key may no longer be used for the user: deleted, replaced or taken away. */
  isCurrent: () => boolean;
}
type Payment = Pick<PaidAccount, "payer" | "apiKey">;

interface AccountsDeps {
  db: Db;
  vault: KeyVault;
  ledger: Ledger;
  client: OpenAiClient;
  config: Pick<
    Config,
    "openaiApiKey" | "astraMonthlyBudgetUsd" | "astraSendAudio" | "mediaTtlHours"
  >;
  now: () => number;
}

/** Who may use Astra, and whose key pays for it. */
export class AstraAccounts {
  /** Per user, the latest key that is being checked. A newer key or a deletion makes it void. */
  readonly #checking = new Map<string, symbol>();

  constructor(private readonly deps: AccountsDeps) {}

  /**
   * The key that pays for this user, or why there is none. The user's own key always wins. If it does
   * not work we say so and never quietly spend the server's money instead.
   */
  resolve(userId: string): UserAccount | "astra_unavailable" | "astra_key_rejected" {
    const payment = this.#payment(userId);
    if (payment === "astra_key_rejected") this.#noteProblem(userId, "key_rejected");
    if (typeof payment === "string") return payment;
    const capOf = (): Nanos | null => this.#cap(userId, payment.payer);
    return {
      userId,
      ...payment,
      person: this.deps.vault.codeFor(userId),
      // Read again each time, so that a cap lowered during a call holds for its second try.
      get cap() {
        return capOf();
      },
      isCurrent: () => {
        const now = this.#payment(userId);
        return typeof now !== "string" && now.apiKey === payment.apiKey;
      },
    };
  }

  /** Whether there is a key that would pay for this user now. Notes nothing. */
  canPay(userId: string): boolean {
    return typeof this.#payment(userId) !== "string";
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
    const { ledger, config } = this.deps;
    const settings = this.#settings(userId);
    const own = hasOwnKey(settings);
    const server = config.openaiApiKey !== null && this.#mayShare(userId, settings);
    return {
      source: own ? "own" : server ? "server" : "none",
      keyHint: (own && settings?.keyHint) || null,
      spentUsd: toUsd(ledger.spentBy(userId)),
      capUsd: settings?.cap == null ? null : toUsd(settings.cap),
      problem: own || server ? this.#currentProblem(settings) : null,
      sendsAudio: config.astraSendAudio,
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

  setShared(userId: string, shared: boolean): UserView {
    const find = () => this.#userRows().where(eq(user.id, userId)).get();
    const row = find();
    if (!row) throw notFound();
    if (row.role === "admin" && !shared)
      throw new HttpError(400, "invalid_request", "The admin can always use the server's key.");
    this.#save(userId, { shared });
    return userView(find() ?? row);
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

  #payment(userId: string): Payment | "astra_unavailable" | "astra_key_rejected" {
    const { vault, config } = this.deps;
    const settings = this.#settings(userId);
    if (hasOwnKey(settings)) {
      const apiKey = vault.open(userId, settings?.sealedKey ?? "");
      return apiKey ? { payer: "own", apiKey } : "astra_key_rejected";
    }
    return config.openaiApiKey && this.#mayShare(userId, settings)
      ? { payer: "server", apiKey: config.openaiApiKey }
      : "astra_unavailable";
  }

  #cap(userId: string, payer: PaidAccount["payer"]): Nanos | null {
    return payer === "server"
      ? toNanos(this.deps.config.astraMonthlyBudgetUsd)
      : (this.#settings(userId)?.cap ?? null);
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
        shared: astraSettings.shared,
      })
      .from(user)
      .leftJoin(astraSettings, eq(astraSettings.userId, user.id));
  }

  #mayShare(userId: string, settings: Settings | undefined): boolean {
    if (settings?.shared) return true;
    const row = this.deps.db
      .select({ role: user.role })
      .from(user)
      .where(eq(user.id, userId))
      .get();
    return row?.role === "admin";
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
  shared: boolean | null;
}): UserView => ({
  id: row.id,
  name: row.name,
  email: row.email,
  admin: row.role === "admin",
  sharedAstra: row.role === "admin" || row.shared === true,
  keepAudio: row.role === "admin" || row.keepAudio,
});
