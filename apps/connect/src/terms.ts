import type { Database } from "bun:sqlite";
import { ConnectPageLink, type ConnectTerms } from "@octant/contracts/octant-connect";
import { Schema } from "effect";
import { readDay } from "./allowances.ts";
import type { Clock } from "./limits.ts";

export const TERMS_TABLES = `
  CREATE TABLE IF NOT EXISTS accepted_terms (
    account_id TEXT PRIMARY KEY REFERENCES accounts(account_id) ON DELETE CASCADE,
    from_day TEXT NOT NULL, at INTEGER NOT NULL, way TEXT NOT NULL
  ) STRICT, WITHOUT ROWID;
`;

/** By completing a sign-in that named them, or by pressing Accept in Octant. */
export type AcceptedBy = "sign-in" | "octant";
export interface AcceptedTerms {
  /** The day those terms hold from, which is what a version of them is called. */
  readonly from: string;
  readonly at: number;
  readonly by: AcceptedBy;
}

const isPageLink = Schema.is(ConnectPageLink);

/** The address of a page as somebody typed it, or nothing when it cannot be one. */
function readPageLink(typed: string): string | undefined {
  try {
    const { href } = new URL(typed.trim());
    return isPageLink(href) ? href : undefined;
  } catch {
    return undefined;
  }
}

/** The three things as somebody typed them, or which of them is wrong. */
export function readTerms(typed: ConnectTerms): ConnectTerms | "link" | "day" {
  const terms = readPageLink(typed.terms);
  const privacy = readPageLink(typed.privacy);
  const from = readDay(typed.from);
  if (terms === undefined || privacy === undefined) return "link";
  return from === undefined ? "day" : { terms, privacy, from };
}

interface Kept extends ConnectTerms {
  readonly setAt: number;
}

/**
 * What whoever runs the service has people accept, and what each account
 * accepted last. There is nothing of it until they set it.
 */
export class Terms {
  readonly #db: Database;
  readonly #clock: Clock;

  constructor(db: Database, clock: Clock) {
    this.#db = db;
    this.#clock = clock;
  }

  #kept(): Kept | undefined {
    const row = this.#db
      .query<{ value: string }, []>("SELECT value FROM meta WHERE key = 'terms'")
      .get();
    return row === null ? undefined : (JSON.parse(row.value) as Kept);
  }

  current(): ConnectTerms | undefined {
    const kept = this.#kept();
    if (kept === undefined) return undefined;
    const { from, privacy, terms } = kept;
    return { terms, privacy, from };
  }

  /** When they were last changed. */
  setAt(): number {
    return this.#kept()?.setAt ?? 0;
  }

  set(terms: ConnectTerms | undefined): void {
    if (terms === undefined) {
      this.#db.query("DELETE FROM meta WHERE key = 'terms'").run();
      return;
    }
    const kept: Kept = { ...terms, setAt: this.#clock() };
    this.#db
      .query("INSERT OR REPLACE INTO meta (key, value) VALUES ('terms', ?)")
      .run(JSON.stringify(kept));
  }

  /** Accepting the same ones again changes nothing, and neither does a sign-in from before these. */
  accept(accountId: string, from: string, by: AcceptedBy): void {
    const held = this.accepted(accountId)?.from;
    if (held === from || (held !== undefined && held === this.current()?.from)) return;
    this.#db
      .query(
        "INSERT OR REPLACE INTO accepted_terms (account_id, from_day, at, way) VALUES (?, ?, ?, ?)",
      )
      .run(accountId, from, this.#clock(), by);
  }

  accepted(accountId: string): AcceptedTerms | undefined {
    const row = this.#db
      .query<{ from_day: string; at: number; way: string }, [string]>(
        "SELECT from_day, at, way FROM accepted_terms WHERE account_id = ?",
      )
      .get(accountId);
    return row === null ? undefined : { from: row.from_day, at: row.at, by: row.way as AcceptedBy };
  }

  /** How many accounts may sign in, and how many of those accepted that version. */
  progress(from: string): { readonly accounts: number; readonly accepted: number } {
    return (
      this.#db
        .query<{ accounts: number; accepted: number }, [string]>(
          `SELECT count(*) AS accounts, count(accepted_terms.at) AS accepted
           FROM accounts JOIN listed_addresses USING (email)
             LEFT JOIN accepted_terms
               ON accepted_terms.account_id = accounts.account_id AND from_day = ?`,
        )
        .get(from) ?? { accounts: 0, accepted: 0 }
    );
  }

  /** What is here stands before a backup's, and both are kept only for accounts that are here then. */
  setAside(): { readonly putBack: (backup: ReadonlySet<string>) => void } {
    this.#db.exec("CREATE TEMP TABLE kept_terms AS SELECT * FROM main.accepted_terms");
    return {
      putBack: (backup) => {
        for (const from of [
          "kept_terms",
          ...(backup.has("accepted_terms") ? ["backup.accepted_terms"] : []),
        ]) {
          this.#db.exec(
            `INSERT OR IGNORE INTO main.accepted_terms SELECT * FROM ${from}
             WHERE account_id IN (SELECT account_id FROM main.accounts)`,
          );
        }
        this.#db.exec("DROP TABLE kept_terms");
      },
    };
  }
}
