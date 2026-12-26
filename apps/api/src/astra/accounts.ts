import type {
  AstraProvider,
  AstraStatus,
  EndpointTest,
  SaveEndpoint,
  TestEndpoint,
  UserView,
} from "@fretsight/schema";
import { isDeepStrictEqual } from "node:util";
import { asc, eq } from "drizzle-orm";
import type { SessionUser } from "../auth.ts";
import type { Config } from "../config.ts";
import { type Db, writeTransaction } from "../db/client.ts";
import { astraSettings, user } from "../db/schema.ts";
import { HttpError, notFound } from "../errors.ts";
import { setKeepAudio } from "../media/expiry.ts";
import type { EndpointAccess, EndpointClient } from "./endpoint/client.ts";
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
  provider: "openai";
  userId: string;
  /** False once this key may no longer be used: deleted, replaced, or given up for something else. */
  isCurrent: () => boolean;
}

/** An AI server of the user's own. What it costs is between them and it. */
export interface EndpointAccount extends EndpointAccess {
  provider: "endpoint";
  /** Whether it may go over the notes and chords of new songs. */
  checkSongs: boolean;
  /** False once the address, the model or the key has changed. */
  isCurrent: () => boolean;
}

/** Tied to the address, so a key can never be opened for another one. A user id has no line break. */
const endpointOwner = (userId: string, url: string): string => `${userId}\n${url}`;

interface AccountsDeps {
  db: Db;
  vault: KeyVault;
  ledger: Ledger;
  client: OpenAiClient;
  endpoints: EndpointClient;
  config: Pick<Config, "mediaTtlHours" | "publicServer">;
  now: () => number;
}

/** Who may use Astra: everybody with an OpenAI key of their own, which pays for it, or with their own AI. */
export class AstraAccounts {
  /** Per user, the latest key that is being checked. Every later decision of theirs makes it void. */
  readonly #checking = new Map<string, symbol>();

  constructor(private readonly deps: AccountsDeps) {}

  /**
   * What answers this user, or why nothing does. Nobody else's money is ever spent instead, and who
   * chose their own AI is never sent to OpenAI because of a problem with it.
   */
  resolve(userId: string): UserAccount | EndpointAccount | AstraErrorCode {
    const settings = this.#settings(userId);
    if (settings?.provider === "endpoint") return this.#endpointAccount(userId);
    if (!hasOwnKey(settings)) return "astra_unavailable";
    const apiKey = this.#openKey(userId);
    if (!apiKey) {
      this.#noteProblem(userId, "key_rejected");
      return "astra_key_rejected";
    }
    const capOf = (): Nanos | null => this.#settings(userId)?.cap ?? null;
    return {
      provider: "openai",
      userId,
      apiKey,
      person: this.deps.vault.codeFor(userId),
      // Read again each time, so that a cap lowered during a call holds for its second try.
      get cap() {
        return capOf();
      },
      isCurrent: () =>
        this.#settings(userId)?.provider === "openai" && this.#openKey(userId) === apiKey,
    };
  }

  #endpointAccount(userId: string): EndpointAccount | AstraErrorCode {
    const read = (): Omit<EndpointAccount, "provider" | "isCurrent"> | AstraErrorCode => {
      const settings = this.#endpointSettings(userId);
      if (!settings) return "astra_unavailable";
      const { url, model, sealedKey, checkSongs } = settings;
      if (sealedKey === null) return { url, model, apiKey: null, checkSongs };
      const apiKey = this.deps.vault.open(endpointOwner(userId, url), sealedKey);
      // Null when it was sealed with another secret.
      return apiKey === null ? "endpoint_key" : { url, model, apiKey, checkSongs };
    };
    const account = read();
    if (typeof account === "string") return account;
    return {
      provider: "endpoint",
      ...account,
      isCurrent: () =>
        this.#settings(userId)?.provider === "endpoint" && isDeepStrictEqual(read(), account),
    };
  }

  /** Null on a public server, whoever saved what before: there it could be used to look around inside. */
  #endpointSettings(userId: string) {
    const settings = this.#settings(userId);
    if (this.deps.config.publicServer || !settings?.endpointUrl || !settings.endpointModel)
      return null;
    return {
      url: settings.endpointUrl,
      model: settings.endpointModel,
      sealedKey: settings.endpointSealedKey,
      checkSongs: settings.endpointCheckSongs,
    };
  }

  #requireEndpoints(): void {
    if (this.deps.config.publicServer)
      throw new HttpError(403, "forbidden", "This server does not connect to other AI servers.");
  }

  /** Without a question to the server first, because that computer may just be switched off. */
  saveEndpoint(userId: string, { url, model, checkSongs, key }: SaveEndpoint): AstraStatus {
    this.#requireEndpoints();
    const saved = this.#endpointSettings(userId);
    const kept = saved?.url === url ? saved.sealedKey : null;
    this.#checking.delete(userId);
    this.#save(userId, {
      provider: "endpoint",
      endpointUrl: url,
      endpointModel: model,
      endpointCheckSongs: checkSongs,
      endpointSealedKey:
        key === undefined ? kept : key && this.deps.vault.seal(endpointOwner(userId, url), key),
    });
    return this.status(userId);
  }

  testEndpoint(
    userId: string,
    { url, model, key }: TestEndpoint,
    signal: AbortSignal,
  ): Promise<EndpointTest> {
    this.#requireEndpoints();
    const saved = this.#endpointSettings(userId);
    // For any other address this opens nothing.
    const kept = saved?.sealedKey
      ? this.deps.vault.open(endpointOwner(userId, url), saved.sealedKey)
      : null;
    return this.deps.endpoints.test({ url, model, apiKey: key === undefined ? kept : key, signal });
  }

  /** Changes nothing else, so whoever uses their OpenAI key goes on doing so. */
  deleteEndpointKey(userId: string): AstraStatus {
    if (this.#settings(userId)?.endpointSealedKey) this.#save(userId, { endpointSealedKey: null });
    return this.status(userId);
  }

  /** Goes back to the OpenAI key, if there is one. */
  deleteEndpoint(userId: string): AstraStatus {
    if (this.#settings(userId)?.endpointUrl)
      this.#save(userId, {
        provider: "openai",
        endpointUrl: null,
        endpointModel: null,
        endpointSealedKey: null,
        endpointCheckSongs: false,
      });
    return this.status(userId);
  }

  setProvider(userId: string, provider: AstraProvider): AstraStatus {
    if (provider === "endpoint") this.#requireEndpoints();
    const isSetUp =
      provider === "endpoint"
        ? this.#endpointSettings(userId) !== null
        : hasOwnKey(this.#settings(userId));
    if (!isSetUp) throw new HttpError(409, "conflict", "Set this up first.");
    this.#checking.delete(userId);
    this.#save(userId, { provider });
    return this.status(userId);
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
    const hasKey = hasOwnKey(settings);
    const own = hasKey && settings?.provider === "openai";
    const endpoint = this.#endpointSettings(userId);
    return {
      source: own ? "own" : endpoint && settings?.provider === "endpoint" ? "endpoint" : "none",
      keyHint: (hasKey && settings?.keyHint) || null,
      spentUsd: toUsd(this.deps.ledger.spentBy(userId)),
      capUsd: settings?.cap == null ? null : toUsd(settings.cap),
      problem: own ? this.#currentProblem(settings) : null,
      endpoint: endpoint && {
        url: endpoint.url,
        model: endpoint.model,
        checkSongs: endpoint.checkSongs,
        hasKey: endpoint.sealedKey !== null,
      },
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
      provider: "openai",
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
