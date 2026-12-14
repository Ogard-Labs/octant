import { AsyncLocalStorage } from "node:async_hooks";
import type { SqliteConnection, SqliteStatement } from "../persistence/sqlitePort";

/**
 * Counts what a host read asks of SQLite: one count per `run`, `get` or `all`.
 * Statements are prepared once and cached, so counting prepares would hide a
 * read that runs the same statement once per thread.
 *
 * Only statements issued from inside `measure` count. The host keeps its own
 * timers (activity sweeps, projections catching up) that read the store while a
 * request is in flight; counting those made one read measure 4,234 statements
 * on one run and 10,235 on the next.
 */
export interface StatementCounter {
  readonly wrap: (connection: SqliteConnection) => SqliteConnection;
  readonly measure: <A>(read: () => Promise<A>) => Promise<{
    readonly result: A;
    readonly statements: number;
    readonly sql: ReadonlySet<string>;
    /** How often each statement ran, for naming what a read repeats. */
    readonly runs: ReadonlyMap<string, number>;
  }>;
}

interface Tally {
  statements: number;
  readonly runs: Map<string, number>;
}

export function createStatementCounter(): StatementCounter {
  const current = new AsyncLocalStorage<Tally>();
  const countedStatement = (text: string, statement: SqliteStatement): SqliteStatement => {
    const counted =
      <Args extends ReadonlyArray<unknown>, Result>(call: (...args: Args) => Result) =>
      (...args: Args): Result => {
        const tally = current.getStore();
        if (tally !== undefined) {
          tally.statements += 1;
          tally.runs.set(text, (tally.runs.get(text) ?? 0) + 1);
        }
        return call(...args);
      };
    return {
      run: counted((...parameters) => statement.run(...parameters)),
      get: counted((...parameters) => statement.get(...parameters)),
      all: counted((...parameters) => statement.all(...parameters)),
    };
  };
  return {
    wrap: (connection) => ({
      exec: (text) => connection.exec(text),
      prepare: (text) => countedStatement(text, connection.prepare(text)),
      pragma: (source, options) => connection.pragma(source, options),
      transaction: (body) => connection.transaction(body),
      close: () => connection.close(),
    }),
    measure: async (read) => {
      const tally: Tally = { statements: 0, runs: new Map() };
      const result = await current.run(tally, read);
      return {
        result,
        statements: tally.statements,
        sql: new Set(tally.runs.keys()),
        runs: tally.runs,
      };
    },
  };
}
