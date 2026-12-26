import { and, eq, gte, isNull, ne, sql } from "drizzle-orm";
import { type Db, type Tx, writeTransaction } from "../db/client.ts";
import { astraCall } from "../db/schema.ts";
import { AstraError } from "./errors.ts";
import type { Nanos } from "./prices.ts";

export type Purpose = "interpret" | "coach";

/** Whose money it is: everybody pays with a key of their own. */
export interface Account {
  /** Null only in scripts, which spend money without a user. */
  userId: string | null;
  /** For the current calendar month. Null = no limit. */
  cap: Nanos | null;
}

/** First moment of the calendar month in UTC, which is how caps and budgets are counted. */
export function monthStart(now: number): number {
  const date = new Date(now);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
}

/**
 * Until 2026-12-26 the server could pay with a key of its own. Those calls are still in the table, and
 * count for nobody.
 */
const ownKey = eq(astraCall.payer, "own");

/** What a call counts for: its real cost, or until that is known, the most it could cost. */
const counted = sql<number>`coalesce(sum(coalesce(${astraCall.cost}, ${astraCall.reserved})), 0)`;

/**
 * Every call is written down at its worst-case cost before it is made. If the server stops in the
 * middle, the row simply stays at that amount: the call may have been billed, and nobody can tell.
 */
export class Ledger {
  constructor(
    private readonly db: Db,
    private readonly now: () => number,
  ) {}

  /** Throws `astra_over_cap` when the account's month could end up above its cap. */
  reserve(account: Account, purpose: Purpose, worst: Nanos): Reservation {
    const id = crypto.randomUUID();
    const createdAt = this.now();
    writeTransaction(this.db, (tx) => {
      this.#assertFits(tx, account, { id, createdAt, amount: worst });
      tx.insert(astraCall)
        .values({
          id,
          userId: account.userId,
          payer: "own",
          purpose,
          reserved: worst,
          createdAt,
        })
        .run();
    });
    return new Reservation(worst, {
      grow: (total) =>
        writeTransaction(this.db, (tx) => {
          this.#assertFits(tx, account, { id, createdAt, amount: total });
          tx.update(astraCall).set({ reserved: total }).where(eq(astraCall.id, id)).run();
        }),
      settle: (cost) => {
        const settled = { cost, settledAt: this.now() };
        this.db.update(astraCall).set(settled).where(eq(astraCall.id, id)).run();
      },
    });
  }

  /** What one user spent this month. */
  spentBy(userId: string): Nanos {
    const mine = and(
      ownKey,
      eq(astraCall.userId, userId),
      gte(astraCall.createdAt, monthStart(this.now())),
    );
    return this.db.select({ total: counted }).from(astraCall).where(mine).get()?.total ?? 0;
  }

  /**
   * `id` is left out of the sum, because `amount` is its new total. What counts is the month the entry
   * is booked in, which has already ended when a call runs past midnight.
   */
  #assertFits(
    tx: Tx,
    { userId, cap }: Account,
    { id, createdAt, amount }: { id: string; createdAt: number; amount: Nanos },
  ): void {
    if (cap === null) return;
    const others = and(
      ownKey,
      userId === null ? isNull(astraCall.userId) : eq(astraCall.userId, userId),
      // No upper end: entries from the future mean that the clock was set back.
      gte(astraCall.createdAt, monthStart(createdAt)),
      ne(astraCall.id, id),
    );
    const spent = tx.select({ total: counted }).from(astraCall).where(others).get()?.total ?? 0;
    if (spent + amount > cap) throw new AstraError("astra_over_cap");
  }
}

interface Row {
  grow: (total: Nanos) => void;
  settle: (cost: Nanos) => void;
}

/** Money set aside for one piece of work, which may take several calls. */
export class Reservation {
  #spent: Nanos = 0;
  #held: Nanos;

  constructor(
    worst: Nanos,
    private readonly row: Row,
  ) {
    this.#held = worst;
  }

  get spent(): Nanos {
    return this.#spent;
  }

  /** What is left of the reserved amount. */
  get left(): Nanos {
    return Math.max(0, this.#held - this.#spent);
  }

  charge(cost: Nanos): void {
    this.#spent += cost;
  }

  /** Sets aside `extra` more, or throws `astra_over_cap` and changes nothing. */
  grow(extra: Nanos): void {
    this.row.grow(this.#held + extra);
    this.#held += extra;
  }

  /** Replaces the reserved amount with what was really spent. */
  settle(): void {
    this.row.settle(this.#spent);
  }
}
