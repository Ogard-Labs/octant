/**
 * What a backup verification reads from a snapshot, gathered the same way on
 * the host thread and on the store worker, which imports this file by its
 * `.ts` name: it must stay free of syntax a runtime cannot strip and of
 * imports without an extension. `judgeBackupFacts` in `storeBackup.ts` decides
 * from these facts.
 */
import type { SqliteConnection } from "./sqlitePort.ts";

export interface BackupFacts {
  readonly integrity: "ok" | "failed";
  readonly tables: ReadonlyArray<string>;
  readonly appliedMigrationCount: number;
  readonly migrationVersion: number;
  readonly journalHead: number;
}

/** `full` runs `integrity_check`; `quick` runs `quick_check`. */
export function readBackupFacts(
  connection: Pick<SqliteConnection, "pragma" | "prepare">,
  check: "full" | "quick",
): BackupFacts {
  const integrity =
    connection.pragma(check === "quick" ? "quick_check" : "integrity_check", { simple: true }) ===
    "ok"
      ? "ok"
      : "failed";
  if (integrity !== "ok") {
    return { integrity, tables: [], appliedMigrationCount: 0, migrationVersion: 0, journalHead: 0 };
  }
  const tables = (
    connection
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all() as ReadonlyArray<{ readonly name: string }>
  ).map((row) => row.name);
  const value = (sql: string) => {
    const row = connection.prepare(sql).get() as { readonly value: unknown } | undefined;
    return typeof row?.value === "number" ? row.value : 0;
  };
  const hasMigrations = tables.includes("schema_migrations");
  return {
    integrity,
    tables,
    appliedMigrationCount: hasMigrations
      ? value("SELECT count(*) AS value FROM schema_migrations")
      : 0,
    migrationVersion: hasMigrations
      ? value("SELECT coalesce(max(version), 0) AS value FROM schema_migrations")
      : 0,
    journalHead: tables.includes("event_journal")
      ? value("SELECT coalesce(max(global_sequence), 0) AS value FROM event_journal")
      : 0,
  };
}
