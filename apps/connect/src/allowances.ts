import type { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import type { Clock } from "./limits.ts";

export const ALLOWANCE_TABLES = `
  CREATE TABLE IF NOT EXISTS allowances (
    account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    number TEXT NOT NULL, most INTEGER, last_day TEXT,
    PRIMARY KEY (account_id, number)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS plans (
    plan_id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, numbers TEXT NOT NULL,
    made_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE IF NOT EXISTS account_plans (
    account_id TEXT PRIMARY KEY REFERENCES accounts(account_id) ON DELETE CASCADE,
    plan_id TEXT NOT NULL REFERENCES plans(plan_id) ON DELETE CASCADE,
    last_day TEXT
  ) STRICT, WITHOUT ROWID;
`;

/** As Octant counts them wherever a person reads how much room there is. */
export const MB = 1024 * 1024;
export const GB = 1024 * MB;

/** What an account has a number for, by the word that whoever runs the service types. */
export const ALLOWANCE_NUMBERS = ["room", "people", "links", "link-days"] as const;
export type AllowanceNumber = (typeof ALLOWANCE_NUMBERS)[number];
/**
 * Bytes of room, others that it shares with at once, public links that are live
 * at once, and days that one may last. Infinity is no limit.
 */
export type Allowance = Readonly<Record<AllowanceNumber, number>>;

/** A number that one account has instead of its plan's, through its last day where it has one. */
export interface OwnNumber {
  readonly most: number;
  readonly lastDay: string | undefined;
}

/** What whoever runs the service made up a name for, such as Free or Plus. */
export interface Plan {
  readonly planId: string;
  readonly name: string;
  /** One that it leaves out is the standard's. */
  readonly numbers: Partial<Allowance>;
}
/** The plan that one account has, through its last day where it has one. */
export interface HeldPlan {
  readonly planId: string;
  readonly lastDay: string | undefined;
}
/** The plan of everybody who was given no other. It has every number, and is always there. */
export const STANDARD_PLAN = "standard";
/** What the command does with a plan, which none can be called. */
export const PLAN_ACTS = ["add", "remove", "rename"] as const;
const PLAN_NAME_MOST = 40;

/** Numbers to change, where one without a number is the standard's again. */
export type AllowanceChange = ReadonlyMap<AllowanceNumber, number | undefined>;

const STANDARD: Allowance = { room: GB, people: Infinity, links: 100, "link-days": Infinity };

/** Infinity has no form of its own in the database or in JSON. */
const kept = (most: number): number | null => (Number.isFinite(most) ? most : null);
const held = (most: number | null): number => most ?? Infinity;
type KeptNumbers = Partial<Record<AllowanceNumber, number | null>>;
const heldNumbers = (numbers: KeptNumbers): Partial<Allowance> =>
  Object.fromEntries(Object.entries(numbers).map(([name, most]) => [name, held(most)]));
const changed = (numbers: KeptNumbers, change: AllowanceChange): KeptNumbers => {
  const all = new Map(Object.entries(numbers));
  for (const [number, most] of change) {
    if (most === undefined) all.delete(number);
    else all.set(number, kept(most));
  }
  return Object.fromEntries(all);
};
/** Two names that differ in this only are the same to whoever reads them. */
const nameKey = (name: string): string => name.toLowerCase();

/** What somebody typed as the most there may be of one of these, or nothing when it is none. */
export function readMost(number: AllowanceNumber, typed: string): number | undefined {
  const text = typed.trim().toLowerCase();
  if (text === "none") return Infinity;
  if (number !== "room") return /^[1-9]\d{0,5}$/.test(text) ? Number(text) : undefined;
  const [, amount = "", unit] = /^(\d{1,5}(?:\.\d{1,3})?) ?(mb|gb)?$/.exec(text) ?? [];
  const bytes = Math.round(Number(amount) * (unit === "mb" ? MB : GB));
  return bytes > 0 ? bytes : undefined;
}

/** The same as somebody would type it. */
export function typeMost(number: AllowanceNumber, most: number): string {
  if (!Number.isFinite(most)) return "none";
  if (number !== "room") return String(most);
  const [unit, name] = most >= GB ? [GB, "GB"] : [MB, "MB"];
  return `${String(Math.round((most * 1_000) / unit) / 1_000)} ${name}`;
}

/**
 * A service from before counted a gigabyte as 1,000,000,000 bytes, and took
 * tenths of one. What it kept is read as the same number of gigabytes, in
 * whole bytes, so that somebody who typed 5 then still has 5.
 */
export function readKept(bytes: number): number {
  const tenths = Math.round(bytes) / 100_000_000;
  return Math.round(Number.isInteger(tenths) ? (tenths * GB) / 10 : bytes);
}

/** A plan's name as somebody typed it, or nothing when it cannot be one. */
export function readPlanName(typed: string): string | undefined {
  const name = typed.normalize("NFC").trim().replaceAll(/\s+/gu, " ");
  // An address is told from a plan by its @, wherever either of them can be typed.
  const isName =
    /^[^@\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+$/u.test(name) && [...name].length <= PLAN_NAME_MOST;
  return isName && !PLAN_ACTS.some((act) => act === nameKey(name)) ? name : undefined;
}

/** A day that is in the calendar, as it is typed and kept. */
export function readDay(typed: string): string | undefined {
  const text = typed.trim();
  const at = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T00:00:00.000Z`) : undefined;
  const isDay = at !== undefined && !Number.isNaN(at.getTime()) && dayOf(at.getTime()) === text;
  return isDay ? text : undefined;
}
/** The day it is then, in UTC. */
export const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10);

/**
 * How much each account may keep and share. The standard holds for all of
 * them, a plan for those it was given to, and one account can have numbers of
 * its own. It is asked where something is added and nowhere else, so nothing
 * goes when a number does.
 */
export class Allowances {
  readonly #db: Database;
  readonly #clock: Clock;

  constructor(db: Database, clock: Clock) {
    this.#db = db;
    this.#clock = clock;
  }

  #meta<A>(key: string): A | undefined {
    const row = this.#db
      .query<{ value: string }, [string]>("SELECT value FROM meta WHERE key = ?")
      .get(key);
    return row === null ? undefined : (JSON.parse(row.value) as A);
  }

  #setMeta(key: string, value: unknown): void {
    this.#db
      .query("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)")
      .run(key, JSON.stringify(value));
  }

  #today(): string {
    return dayOf(this.#clock());
  }

  // The standard, which is the first of the plans.

  standard(): Allowance {
    // A service from before had its one number among the rules of the library.
    const eachBytes = this.#meta<{ eachBytes?: number }>("library")?.eachBytes;
    return {
      ...STANDARD,
      ...(eachBytes === undefined ? {} : { room: readKept(eachBytes) }),
      ...heldNumbers(this.#meta<KeptNumbers>("allowance") ?? {}),
    };
  }

  setStandard(change: Partial<Allowance>): void {
    const news = Object.entries(change).map(([name, most]) => [name, kept(most)]);
    this.#setMeta("allowance", {
      ...this.#meta<KeptNumbers>("allowance"),
      ...Object.fromEntries(news),
    });
  }

  #standardPlan(): Plan {
    const name = this.#meta<string>("standard-name") ?? "Standard";
    return { planId: STANDARD_PLAN, name, numbers: this.standard() };
  }

  // The plans.

  /** Each of them, the standard first and the others in the order they were made. */
  plans(): ReadonlyArray<Plan> {
    const made = this.#db
      .query<{ plan_id: string; name: string; numbers: string }, []>(
        "SELECT plan_id, name, numbers FROM plans ORDER BY made_at, rowid",
      )
      .all()
      .map((row) => ({
        planId: row.plan_id,
        name: row.name,
        numbers: heldNumbers(JSON.parse(row.numbers) as KeptNumbers),
      }));
    return [this.#standardPlan(), ...made];
  }

  plan(planId: string): Plan | undefined {
    return this.plans().find((each) => each.planId === planId);
  }

  /** By its name in whichever case, and the standard also by that word. */
  planNamed(name: string): Plan | undefined {
    const key = nameKey(name);
    const plans = this.plans();
    return (
      plans.find((each) => nameKey(each.name) === key) ??
      (key === STANDARD_PLAN ? plans[0] : undefined)
    );
  }

  /** Undefined when another has that name. */
  makePlan(name: string, numbers: AllowanceChange = new Map()): Plan | undefined {
    return this.#db.transaction(() => {
      if (this.planNamed(name) !== undefined) return undefined;
      const planId = randomUUID();
      this.#putPlan(planId, name, changed({}, numbers));
      return this.plan(planId);
    })();
  }

  #putPlan(planId: string, name: string, numbers: KeptNumbers): void {
    this.#db
      .query("INSERT INTO plans (plan_id, name, numbers, made_at) VALUES (?, ?, ?, ?)")
      .run(planId, name, JSON.stringify(numbers), this.#clock());
  }

  /** Whoever is on it has what it gives now. The standard always has every number. */
  changePlan(
    planId: string,
    change: { readonly name?: string; readonly numbers?: AllowanceChange },
  ): "changed" | "not-found" | "name-taken" {
    const { name, numbers = new Map<never, never>() } = change;
    return this.#db.transaction(() => {
      if (this.plan(planId) === undefined) return "not-found";
      const named = name === undefined ? undefined : this.planNamed(name);
      if (named !== undefined && named.planId !== planId) return "name-taken";
      if (planId === STANDARD_PLAN) {
        if (name !== undefined) this.#setMeta("standard-name", name);
        const set = [...numbers].filter(([, most]) => most !== undefined);
        this.setStandard(Object.fromEntries(set));
        return "changed";
      }
      if (name !== undefined) {
        this.#db.query("UPDATE plans SET name = ? WHERE plan_id = ?").run(name, planId);
      }
      const row = this.#db
        .query<{ numbers: string }, [string]>("SELECT numbers FROM plans WHERE plan_id = ?")
        .get(planId);
      const all = changed(JSON.parse(row?.numbers ?? "{}") as KeptNumbers, numbers);
      this.#db
        .query("UPDATE plans SET numbers = ? WHERE plan_id = ?")
        .run(JSON.stringify(all), planId);
      return "changed";
    })();
  }

  /** Whoever had it goes by the standard, and these are their accounts. Undefined when there is none. */
  removePlan(planId: string): ReadonlyArray<string> | undefined {
    return this.#db.transaction(() => {
      const had = this.#db
        .query<{ account_id: string }, [string, string]>(
          `SELECT account_id FROM account_plans
           WHERE plan_id = ? AND (last_day IS NULL OR last_day >= ?)`,
        )
        .all(planId, this.#today())
        .map((row) => row.account_id);
      const { changes } = this.#db.query("DELETE FROM plans WHERE plan_id = ?").run(planId);
      return changes === 0 ? undefined : had;
    })();
  }

  /** The standard takes back what it was given. */
  givePlan(accountId: string, { lastDay, planId }: HeldPlan): void {
    if (planId === STANDARD_PLAN) {
      this.#db.query("DELETE FROM account_plans WHERE account_id = ?").run(accountId);
      return;
    }
    this.#db
      .query(
        "INSERT OR REPLACE INTO account_plans (account_id, plan_id, last_day) VALUES (?, ?, ?)",
      )
      .run(accountId, planId, lastDay ?? null);
  }

  /** What it was given that holds today, which is nothing for whoever has the standard. */
  heldPlan(accountId: string): HeldPlan | undefined {
    const row = this.#db
      .query<{ plan_id: string; last_day: string | null }, [string, string]>(
        `SELECT plan_id, last_day FROM account_plans
         WHERE account_id = ? AND (last_day IS NULL OR last_day >= ?)`,
      )
      .get(accountId, this.#today());
    return row === null ? undefined : { planId: row.plan_id, lastDay: row.last_day ?? undefined };
  }

  /** How many accounts have each of them today. */
  accountsByPlan(): ReadonlyMap<string, number> {
    const counted = this.#db
      .query<{ plan_id: string; count: number }, [string]>(
        `SELECT plan_id, count(*) AS count FROM account_plans
         WHERE last_day IS NULL OR last_day >= ? GROUP BY plan_id`,
      )
      .all(this.#today());
    const all = this.#db
      .query<{ count: number }, []>("SELECT count(*) AS count FROM accounts")
      .get();
    const given = counted.reduce((sum, { count }) => sum + count, 0);
    return new Map([
      [STANDARD_PLAN, (all?.count ?? 0) - given],
      ...counted.map(({ count, plan_id: planId }) => [planId, count] as const),
    ]);
  }

  /**
   * Gives an account that comes back with a backup the plan it had there: the
   * one that is here, or one that is called the same here, or the backup's own.
   */
  bringPlan(
    accountId: string,
    had: {
      readonly planId: string;
      readonly name: string;
      readonly numbers: string;
      readonly lastDay: string | null;
    },
  ): void {
    const here = this.plan(had.planId) ?? this.planNamed(had.name);
    if (here === undefined) {
      this.#putPlan(had.planId, had.name, JSON.parse(had.numbers) as KeptNumbers);
    }
    this.givePlan(accountId, {
      planId: here?.planId ?? had.planId,
      lastDay: had.lastDay ?? undefined,
    });
  }

  // One account.

  /** What holds for an account today. */
  of(accountId: string): Allowance {
    const { planId } = this.heldPlan(accountId) ?? { planId: STANDARD_PLAN };
    const own = [...this.own(accountId)].map(([number, { most }]) => [number, most]);
    return { ...this.standard(), ...this.plan(planId)?.numbers, ...Object.fromEntries(own) };
  }

  /** Its own numbers that hold today, without those whose last day has gone by. */
  own(accountId: string): ReadonlyMap<AllowanceNumber, OwnNumber> {
    type Row = {
      readonly number: string;
      readonly most: number | null;
      readonly last_day: string | null;
    };
    const rows = this.#db
      .query<Row, [string, string]>(
        `SELECT number, most, last_day FROM allowances
         WHERE account_id = ? AND (last_day IS NULL OR last_day >= ?)`,
      )
      .all(accountId, this.#today());
    const named = new Map(rows.map((row) => [row.number, row]));
    return new Map(
      ALLOWANCE_NUMBERS.flatMap((number) => {
        const row = named.get(number);
        if (row === undefined) return [];
        return [[number, { most: held(row.most), lastDay: row.last_day ?? undefined }] as const];
      }),
    );
  }

  /** Without one its plan holds for it again. */
  setOwn(accountId: string, number: AllowanceNumber, own: OwnNumber | undefined): void {
    if (own === undefined) {
      this.#db
        .query("DELETE FROM allowances WHERE account_id = ? AND number = ?")
        .run(accountId, number);
      return;
    }
    this.#db
      .query(
        `INSERT OR REPLACE INTO allowances (account_id, number, most, last_day)
         VALUES (?, ?, ?, ?)`,
      )
      .run(accountId, number, kept(own.most), own.lastDay ?? null);
  }

  /** A last day that is over by now, or that no day has. */
  isOver(lastDay: string): boolean {
    return lastDay < this.#today();
  }
}
