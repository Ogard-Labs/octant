import type { Database } from "bun:sqlite";
import type { Clock } from "./limits.ts";

export const ALLOWANCE_TABLES = `
  CREATE TABLE IF NOT EXISTS allowances (
    account_id TEXT NOT NULL REFERENCES accounts(account_id) ON DELETE CASCADE,
    number TEXT NOT NULL, most INTEGER, last_day TEXT,
    PRIMARY KEY (account_id, number)
  ) STRICT, WITHOUT ROWID;
`;

/** As Octant counts them wherever a person reads how much room there is. */
export const MB = 1024 * 1024;
export const GB = 1024 * MB;

/** What an account has a number for, by the word that whoever runs the service types. */
export const ALLOWANCE_NUMBERS = ["room", "links", "link-days"] as const;
export type AllowanceNumber = (typeof ALLOWANCE_NUMBERS)[number];
/** Bytes of room, public links that are live at once, and days that one may last. Infinity is no limit. */
export type Allowance = Readonly<Record<AllowanceNumber, number>>;

/** A number that one account has instead of the standard, through its last day where it has one. */
export interface OwnNumber {
  readonly most: number;
  readonly lastDay: string | undefined;
}

const STANDARD: Allowance = { room: GB, links: 100, "link-days": Infinity };

/** Infinity has no form of its own in the database or in JSON. */
const kept = (most: number): number | null => (Number.isFinite(most) ? most : null);
const held = (most: number | null): number => most ?? Infinity;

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

/** A day that is in the calendar, as it is typed and kept. */
export function readDay(typed: string): string | undefined {
  const text = typed.trim();
  const at = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T00:00:00.000Z`) : undefined;
  const isDay = at !== undefined && !Number.isNaN(at.getTime()) && dayOf(at.getTime()) === text;
  return isDay ? text : undefined;
}
const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10);

/**
 * How much each account may keep and share. The standard holds for all of
 * them, and one account can have numbers of its own. It is asked where
 * something is added and nowhere else, so nothing goes when a number does.
 */
export class Allowances {
  readonly #db: Database;
  readonly #clock: Clock;

  constructor(db: Database, clock: Clock) {
    this.#db = db;
    this.#clock = clock;
  }

  #meta<A>(key: string): Partial<A> {
    const row = this.#db
      .query<{ value: string }, [string]>("SELECT value FROM meta WHERE key = ?")
      .get(key);
    return row === null ? {} : (JSON.parse(row.value) as Partial<A>);
  }

  standard(): Allowance {
    // A service from before had its one number among the rules of the library.
    const { eachBytes } = this.#meta<{ eachBytes: number }>("library");
    const set = Object.entries(this.#meta<Record<AllowanceNumber, number | null>>("allowance"));
    return {
      ...STANDARD,
      ...(eachBytes === undefined ? {} : { room: readKept(eachBytes) }),
      ...Object.fromEntries(set.map(([name, most]) => [name, held(most)])),
    };
  }

  setStandard(change: Partial<Allowance>): void {
    const news = Object.entries(change).map(([name, most]) => [name, kept(most)]);
    const all = { ...this.#meta("allowance"), ...Object.fromEntries(news) };
    this.#db
      .query("INSERT OR REPLACE INTO meta (key, value) VALUES ('allowance', ?)")
      .run(JSON.stringify(all));
  }

  /** What holds for an account today. */
  of(accountId: string): Allowance {
    const own = [...this.own(accountId)].map(([number, { most }]) => [number, most]);
    return { ...this.standard(), ...Object.fromEntries(own) };
  }

  /** Its own numbers that hold today, without those whose last day has gone by. */
  own(accountId: string): ReadonlyMap<AllowanceNumber, OwnNumber> {
    return this.ownOfAll([accountId]).get(accountId) ?? new Map();
  }

  /** The same for each of these that has any. */
  ownOfAll(
    accountIds: ReadonlyArray<string>,
  ): ReadonlyMap<string, ReadonlyMap<AllowanceNumber, OwnNumber>> {
    type Row = {
      readonly number: string;
      readonly most: number | null;
      readonly last_day: string | null;
    };
    const today = dayOf(this.#clock());
    const one = this.#db.query<Row, [string, string]>(
      `SELECT number, most, last_day FROM allowances
       WHERE account_id = ? AND (last_day IS NULL OR last_day >= ?)`,
    );
    const all = new Map<string, ReadonlyMap<AllowanceNumber, OwnNumber>>();
    for (const accountId of accountIds) {
      const rows = one.all(accountId, today);
      if (rows.length === 0) continue;
      const named = new Map(rows.map((row) => [row.number, row]));
      const own = ALLOWANCE_NUMBERS.flatMap((number) => {
        const row = named.get(number);
        if (row === undefined) return [];
        return [[number, { most: held(row.most), lastDay: row.last_day ?? undefined }] as const];
      });
      all.set(accountId, new Map(own));
    }
    return all;
  }

  /** Without one the standard holds for it again. */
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
    return lastDay < dayOf(this.#clock());
  }
}
