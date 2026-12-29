import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openSqlite } from "./sqlitePort";
import type { SqliteConnection } from "./sqlitePort";
import { MIGRATIONS, applyMigrations, type Migration } from "./migrations";
import {
  DatabaseVersionTooNew,
  MigrationChecksumMismatch,
  MigrationFailed,
} from "./migrationErrors";
import {
  EXTENSION_AGGREGATE_TYPE,
  EXTENSION_LIFECYCLE_EVENT,
  ExtensionProjection,
  readExtensionInstallInfo,
} from "./extensionProjection";
import { Journal } from "./journal";
import { catchUpProjection, rebuildProjection } from "./projection";
import { createPhase1RuntimeRegistries } from "./runtimeRegistry";
import { isInheritedOfferInvalidatedByReinstall } from "../extensions/threadMcpOfferPlanner";

const temporaryDirectories: Array<string> = [];

function openTemporaryDatabase() {
  const directory = mkdtempSync(join(tmpdir(), "octant-migrations-"));
  temporaryDirectories.push(directory);
  return openSqlite(join(directory, "octant.sqlite"));
}

const clock = () => "2026-07-13T12:00:00.000Z";

interface EventValues {
  readonly eventId: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly correlationId: string;
  readonly causationId: string | null;
  readonly actorKind: string;
  readonly actorId: string;
}

const validEventValues: EventValues = {
  eventId: "11111111-1111-4111-8111-111111111111",
  aggregateType: "fixture",
  aggregateId: "22222222-2222-4222-8222-222222222222",
  correlationId: "33333333-3333-4333-8333-333333333333",
  causationId: null,
  actorKind: "system",
  actorId: "44444444-4444-4444-8444-444444444444",
};

function insertEvent(connection: SqliteConnection, values: EventValues): void {
  const streamColumn = connection
    .prepare("SELECT 1 FROM pragma_table_info('event_journal') WHERE name = 'stream'")
    .get()
    ? "stream"
    : "aggregate_type";
  connection
    .prepare(`
      INSERT INTO event_journal (
        event_id, ${streamColumn}, aggregate_id, aggregate_version, event_name,
        event_version, correlation_id, causation_id, actor_kind, actor_id,
        occurred_at, payload_json
      ) VALUES (?, ?, ?, 1, 'FixtureCreated', 1, ?, ?, ?, ?, ?, '{}')
    `)
    .run(
      values.eventId,
      values.aggregateType,
      values.aggregateId,
      values.correlationId,
      values.causationId,
      values.actorKind,
      values.actorId,
      clock(),
    );
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

describe("applyMigrations", () => {
  it("adds the extension projection to a version 23 store without rewriting journal history", () => {
    const connection = openTemporaryDatabase();
    try {
      applyMigrations(connection, MIGRATIONS.slice(0, 23), clock);
      insertEvent(connection, validEventValues);
      const before = connection.prepare("SELECT * FROM event_journal").all();

      expect(applyMigrations(connection, MIGRATIONS, clock)).toEqual({
        currentVersion: 155,
        appliedVersions: [
          24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45,
          46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67,
          68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89,
          90, 91, 92, 93, 94, 95, 96, 97, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110,
          111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128,
          129, 130, 131, 133, 134, 135, 136, 137, 138, 139, 140, 141, 142, 143, 144, 145, 146, 147,
          148, 149, 150, 151, 152, 153, 154, 155,
        ],
      });
      expect(connection.prepare("SELECT * FROM event_journal").all()).toEqual(
        (before as ReadonlyArray<Record<string, unknown>>).map((row) => ({
          ...row,
          stream: "fixture",
          actor_json: null,
        })),
      );
      expect(
        connection
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'extension_package_projection'",
          )
          .get(),
      ).toEqual({ name: "extension_package_projection" });
    } finally {
      connection.close();
    }
  });

  it("rewinds the Code checkpoint so an upgraded store replays thread activity", () => {
    const connection = openTemporaryDatabase();
    try {
      applyMigrations(connection, MIGRATIONS.slice(0, 44), clock);
      // An upgraded store carries a Code checkpoint already at the journal head.
      // Left there, catch-up replays nothing and the new activity table stays
      // empty for every thread that already exists.
      connection
        .prepare(
          `INSERT INTO projection_checkpoints (projection_name, last_sequence, updated_at)
           VALUES ('code', 42, ?)`,
        )
        .run(clock());
      connection
        .prepare(
          `INSERT INTO projection_checkpoints (projection_name, last_sequence, updated_at)
           VALUES ('chat', 42, ?)`,
        )
        .run(clock());

      applyMigrations(connection, MIGRATIONS, clock);

      expect(
        connection
          .prepare("SELECT projection_name FROM projection_checkpoints ORDER BY projection_name")
          .all(),
      ).toEqual([{ projection_name: "chat" }]);
    } finally {
      connection.close();
    }
  });

  it("rewinds the extension projection so an upgraded store replays the commits that end a grant", () => {
    const connection = openTemporaryDatabase();
    try {
      applyMigrations(connection, MIGRATIONS.slice(0, 75), clock);
      connection
        .prepare(
          `INSERT INTO extension_package_projection (
             extension_id, package_id, schema_version, lifecycle_state, installed, trusted,
             plugin_desired, quarantined, broken, waiting, record_json, aggregate_version,
             last_sequence
           ) VALUES ('ext', 'pkg', 1, 'uninstalled', 0, 0, 0, 0, 0, 0, '{}', 3, 9)`,
        )
        .run();
      for (const name of ["extensions", "chat"]) {
        connection
          .prepare(
            `INSERT INTO projection_checkpoints (projection_name, last_sequence, updated_at)
             VALUES (?, 9, ?)`,
          )
          .run(name, clock());
      }

      applyMigrations(connection, MIGRATIONS, clock);

      expect(connection.prepare("SELECT * FROM extension_package_projection").all()).toEqual([]);
      expect(
        connection
          .prepare("SELECT projection_name FROM projection_checkpoints ORDER BY projection_name")
          .all(),
      ).toEqual([{ projection_name: "chat" }]);
    } finally {
      connection.close();
    }
  });

  it("creates the event store and strict shell, Project, provider, and context projection tables on a fresh database", () => {
    const connection = openTemporaryDatabase();

    try {
      expect(applyMigrations(connection, MIGRATIONS, clock)).toEqual({
        currentVersion: 155,
        appliedVersions: [
          1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25,
          26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47,
          48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69,
          70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91,
          92, 93, 94, 95, 96, 97, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111,
          112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128, 129,
          130, 131, 133, 134, 135, 136, 137, 138, 139, 140, 141, 142, 143, 144, 145, 146, 147, 148,
          149, 150, 151, 152, 153, 154, 155,
        ],
      });

      const rows = connection
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .all() as ReadonlyArray<{ readonly name: string }>;

      expect(rows.map(({ name }) => name)).toEqual([
        "agent_access_credential_store",
        "agent_access_grant_projection",
        "agent_access_oauth_connection_store",
        "agent_access_thread_projection",
        "agent_access_turn_projection",
        "agent_mutation_receipts",
        "agent_profile_projection",
        "agent_run_content_store",
        "aggregate_heads",
        "binding_receipt_store",
        "browser_page_projection",
        "bundled_plugin_switch_projection",
        "checkout_activity_projection",
        "checkout_evidence_content_store",
        "checkout_file_projection",
        "checkout_follow_up_projection",
        "checkout_home_activity_fact",
        "checkout_home_activity_run",
        "checkout_home_activity_thread",
        "checkout_planner_projection",
        "checkout_planner_proposal_projection",
        "checkout_projection",
        "checkout_restart_continuation_store",
        "checkout_review_projection",
        "checkout_runtime_projection",
        "checkout_settings_projection",
        "checkout_transcript_reply_part_projection",
        "checkout_transcript_search_projection",
        "context_capacity_projection",
        "context_manifest_projection",
        "context_override_projection",
        "context_plan_projection",
        "context_summary_content_store",
        "context_summary_projection",
        "context_usage_projection",
        "coordinator_count_store",
        "coordinator_host_turn_store",
        "diagnostics_export_receipt_projection",
        "diagnostics_failure_incident_projection",
        "direct_wake_report",
        "environment_presentation_projection",
        "event_journal",
        "event_quarantine",
        "extension_new_thread_offer_projection",
        "extension_package_projection",
        "extension_project_pin_projection",
        "extension_tool_grant_projection",
        "folder_turn_projection_snapshot",
        "host_identity_projection",
        "host_memory_limits_projection",
        "journal_verification_watermark",
        "local_authority_clock_guard",
        "pending_session_sweep",
        "product_feedback_projection",
        "project_memory_projection",
        "project_projection",
        "project_terminal_projection",
        "projection_checkpoints",
        "provider_catalog_projection",
        "provider_defaults_projection",
        "provider_instance_projection",
        "push_delivery_last_without_thread",
        "push_delivery_recent",
        "remote_access_pause_projection",
        "remote_auth_challenge_store",
        "remote_clock_guard",
        "remote_command_receipt_projection",
        "remote_device_access_level_projection",
        "remote_device_projection",
        "remote_request_nonce_store",
        "remote_security_audit_projection",
        "remote_server_grant_projection",
        "remote_session_invalidation_projection",
        "remote_session_store",
        "schema_migrations",
        "shell_settings_projection",
        "spend_ceiling_projection",
        "spend_turn_projection",
        "text_attachment_projection",
        "text_attempt_projection",
        "text_citation_projection",
        "text_content_store",
        "text_purge_projection",
        "text_search_projection",
        "text_settings_projection",
        "text_streamed_response_projection",
        "text_transcript_search_projection",
        "text_turn_projection",
        "text_turn_route_projection",
        "theme_settings_projection",
        "thread_background_task_store",
        "thread_checkpoint_projection",
        "thread_connector_app_note_store",
        "thread_connector_app_page_store",
        "thread_connector_app_store",
        "thread_external_content_ingestion_projection",
        "thread_external_content_taint_projection",
        "thread_folder_projection",
        "thread_follow_up_projection",
        "thread_message_queue_content",
        "thread_message_queue_deleted",
        "thread_message_queue_identity",
        "thread_message_queue_projection",
        "thread_message_queue_receipt",
        "thread_native_setup_projection",
        "thread_projection",
        "thread_purge_tombstone",
        "thread_read_position_projection",
        "thread_retention_projection",
        "thread_search_document",
        "thread_search_fts",
        "thread_search_fts_config",
        "thread_search_fts_data",
        "thread_search_fts_docsize",
        "thread_search_fts_idx",
        "thread_search_part",
        "thread_tool_call_record_store",
        "thread_transcript_owner",
        "thread_work_item_projection",
        "usage_audit_log",
        "usage_limit_default_store",
        "usage_reasoning_outside_output",
        "usage_record_projection",
        "usage_resume_projection",
        "usage_unreported_guarded_turn",
        "validation_evidence_projection",
        "web_search_settings_projection",
        "window_workspace_projection",
        "zen_space_projection",
      ]);

      const projectionTables = connection
        .prepare(
          "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name IN (?, ?, ?, ?, ?, ?, ?, ?, ?) ORDER BY name",
        )
        .all(
          "project_memory_projection",
          "project_projection",
          "provider_catalog_projection",
          "provider_defaults_projection",
          "provider_instance_projection",
          "shell_settings_projection",
          "window_workspace_projection",
          "agent_profile_projection",
          "validation_evidence_projection",
        ) as ReadonlyArray<{
        readonly name: string;
        readonly sql: string;
      }>;
      expect(projectionTables).toHaveLength(9);
      expect(projectionTables.every(({ sql }) => sql.endsWith(") STRICT"))).toBe(true);

      const projectIndexes = connection
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'project_projection_%' ORDER BY name",
        )
        .all() as ReadonlyArray<{ readonly name: string }>;
      expect(projectIndexes.map(({ name }) => name)).toEqual([
        "project_projection_lifecycle_idx",
        "project_projection_mode_idx",
        "project_projection_pin_idx",
      ]);

      const providerIndexes = connection
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'provider_instance_projection_%' ORDER BY name",
        )
        .all() as ReadonlyArray<{ readonly name: string }>;
      expect(providerIndexes.map(({ name }) => name)).toEqual([
        "provider_instance_projection_driver_idx",
        "provider_instance_projection_enabled_idx",
      ]);

      const contextTables = connection
        .prepare(
          "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name LIKE 'context_%_projection' ORDER BY name",
        )
        .all() as ReadonlyArray<{ readonly name: string; readonly sql: string }>;
      expect(contextTables).toHaveLength(6);
      expect(contextTables.every(({ sql }) => sql.endsWith(") STRICT"))).toBe(true);

      const contextIndexes = connection
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'context_%_idx' ORDER BY name",
        )
        .all() as ReadonlyArray<{ readonly name: string }>;
      expect(contextIndexes.map(({ name }) => name)).toEqual([
        "context_capacity_provider_state_idx",
        "context_capacity_subject_idx",
        "context_manifest_subject_created_idx",
        "context_plan_manifest_created_idx",
        "context_summary_content_subject_idx",
        "context_summary_provider_model_seq_idx",
        "context_usage_plan_observed_idx",
        "context_usage_provider_observed_idx",
      ]);

      const textTables = connection
        .prepare(
          "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name LIKE 'text_%' ORDER BY name",
        )
        .all() as ReadonlyArray<{ readonly name: string; readonly sql: string }>;
      expect(textTables.length).toBeGreaterThanOrEqual(9);
      expect(textTables.every(({ sql }) => sql.endsWith(") STRICT"))).toBe(true);

      const textIndexes = connection
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND (name LIKE 'chat_%' OR name LIKE 'thread_%') ORDER BY name",
        )
        .all() as ReadonlyArray<{ readonly name: string }>;
      expect(textIndexes.map(({ name }) => name)).toEqual([
        "chat_attachment_projection_thread_turn_idx",
        "chat_attachment_thread_idx",
        "chat_attempt_thread_idx",
        "chat_citation_projection_thread_turn_idx",
        "chat_citation_thread_idx",
        "chat_content_thread_idx",
        "chat_purge_pending_idx",
        "chat_streamed_response_thread_idx",
        "chat_transcript_search_thread_idx",
        "chat_transcript_search_turn_idx",
        "chat_turn_route_thread_idx",
        "chat_turn_thread_sequence_idx",
        "thread_by_activity",
        "thread_by_project",
        "thread_checkpoint_thread_idx",
        "thread_follow_up_open_idx",
        "thread_message_queue_content_scope",
        "thread_read_position_projection_mode_idx",
        "thread_search_document_field_turn_idx",
        "thread_search_document_mode_field_turn_idx",
        "thread_search_document_stream_idx",
        "thread_search_document_thread_idx",
        "thread_search_part_doc_idx",
        "thread_work_item_thread_idx",
      ]);

      const journalForeignKeys = connection
        .prepare("PRAGMA foreign_key_list(event_journal)")
        .all() as ReadonlyArray<unknown>;
      expect(journalForeignKeys).toEqual([]);
      expect(connection.prepare("PRAGMA foreign_key_list(text_content_store)").all()).toEqual([]);
      for (const table of [
        "checkout_activity_projection",
        "checkout_follow_up_projection",
        "checkout_projection",
        "checkout_file_projection",
        "checkout_runtime_projection",
        "checkout_review_projection",
        "checkout_settings_projection",
        "thread_projection",
        "checkout_transcript_search_projection",
      ]) {
        expect(connection.prepare(`PRAGMA foreign_key_list(${table})`).all()).toEqual([]);
      }
    } finally {
      connection.close();
    }
  });

  it.each(["eventId", "aggregateId", "correlationId", "actorKind", "actorId"] as const)(
    "rejects empty and whitespace-only %s values",
    (field) => {
      for (const invalidValue of ["", "   "]) {
        const connection = openTemporaryDatabase();

        try {
          applyMigrations(connection, MIGRATIONS, clock);
          expect(() =>
            insertEvent(connection, { ...validEventValues, [field]: invalidValue }),
          ).toThrow();
        } finally {
          connection.close();
        }
      }
    },
  );

  it("accepts a null causation identity but rejects empty and whitespace-only values", () => {
    const connection = openTemporaryDatabase();

    try {
      applyMigrations(connection, MIGRATIONS, clock);
      expect(() => insertEvent(connection, validEventValues)).not.toThrow();

      for (const causationId of ["", "   "]) {
        expect(() =>
          insertEvent(connection, {
            ...validEventValues,
            eventId: `${causationId.length}-55555555-5555-4555-8555-555555555555`,
            aggregateId: `${causationId.length}-66666666-6666-4666-8666-666666666666`,
            causationId,
          }),
        ).toThrow();
      }
    } finally {
      connection.close();
    }
  });

  it("puts back a profile scope that an edit had widened to the whole user", () => {
    const connection = openTemporaryDatabase();
    const profileId = "55555555-5555-4555-8555-555555555555";
    const projectId = "66666666-6666-4666-8666-666666666666";

    try {
      applyMigrations(connection, MIGRATIONS.slice(0, 51), clock);
      connection
        .prepare(`
          INSERT INTO event_journal (
            event_id, aggregate_type, aggregate_id, aggregate_version, event_name,
            event_version, correlation_id, causation_id, actor_kind, actor_id,
            occurred_at, payload_json
          ) VALUES (?, 'agent-profile', ?, 1, 'agent.profile-created@1', 1, ?, NULL,
            'system', ?, ?, ?)
        `)
        .run(
          "77777777-7777-4777-8777-777777777777",
          profileId,
          validEventValues.correlationId,
          validEventValues.actorId,
          clock(),
          JSON.stringify({ scope: { scopeKind: "project", scopeRef: projectId } }),
        );
      // What an edit left behind before the scope was carried forward.
      connection
        .prepare(`
          INSERT INTO agent_profile_projection (
            profile_id, schema_version, scope_kind, scope_ref, profile_json, aggregate_version
          ) VALUES (?, 1, 'user', '00000000-0000-0000-0000-000000000010', '{}', 2)
        `)
        .run(profileId);

      applyMigrations(connection, MIGRATIONS, clock);

      expect(
        connection
          .prepare(
            `SELECT scope_kind, scope_ref FROM agent_profile_projection WHERE profile_id = ?`,
          )
          .get(profileId),
      ).toEqual({ scope_kind: "project", scope_ref: projectId });
    } finally {
      connection.close();
    }
  });

  it("adds Kimi Code to provider projections without rewriting existing rows", () => {
    const connection = openTemporaryDatabase();

    try {
      applyMigrations(connection, MIGRATIONS.slice(0, 4), clock);
      connection
        .prepare(`
          INSERT INTO provider_instance_projection (
            instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
          ) VALUES (?, 1, 'codex', 1, '{}', 1)
        `)
        .run("existing-provider");

      expect(applyMigrations(connection, MIGRATIONS, clock)).toEqual({
        currentVersion: 155,
        appliedVersions: [
          5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28,
          29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50,
          51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72,
          73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94,
          95, 96, 97, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114,
          115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128, 129, 130, 131, 133,
          134, 135, 136, 137, 138, 139, 140, 141, 142, 143, 144, 145, 146, 147, 148, 149, 150, 151,
          152, 153, 154, 155,
        ],
      });
      expect(
        connection
          .prepare(
            "SELECT instance_id, driver_kind FROM provider_instance_projection ORDER BY instance_id",
          )
          .all(),
      ).toEqual([{ instance_id: "existing-provider", driver_kind: "codex" }]);
      expect(() =>
        connection
          .prepare(`
            INSERT INTO provider_instance_projection (
              instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
            ) VALUES (?, 1, 'kimi-code', 1, '{}', 1)
          `)
          .run("kimi-provider"),
      ).not.toThrow();
    } finally {
      connection.close();
    }
  });

  it("adds Anthropic-compatible to provider projections without rewriting existing rows", () => {
    const connection = openTemporaryDatabase();

    try {
      applyMigrations(connection, MIGRATIONS.slice(0, 10), clock);
      connection
        .prepare(`
          INSERT INTO provider_instance_projection (
            instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
          ) VALUES (?, 1, 'kimi-code', 1, '{}', 1)
        `)
        .run("kimi-provider");

      expect(applyMigrations(connection, MIGRATIONS, clock)).toEqual({
        currentVersion: 155,
        appliedVersions: [
          11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32,
          33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54,
          55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76,
          77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 99,
          100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117,
          118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128, 129, 130, 131, 133, 134, 135, 136,
          137, 138, 139, 140, 141, 142, 143, 144, 145, 146, 147, 148, 149, 150, 151, 152, 153, 154,
          155,
        ],
      });
      expect(
        connection
          .prepare(
            "SELECT instance_id, driver_kind FROM provider_instance_projection ORDER BY instance_id",
          )
          .all(),
      ).toEqual([{ instance_id: "kimi-provider", driver_kind: "kimi-code" }]);
      expect(() =>
        connection
          .prepare(`
            INSERT INTO provider_instance_projection (
              instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
            ) VALUES (?, 1, 'anthropic-compatible', 1, '{}', 1)
          `)
          .run("anthropic-provider"),
      ).not.toThrow();
      expect(() =>
        connection
          .prepare(`
            INSERT INTO provider_instance_projection (
              instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
            ) VALUES (?, 1, 'azure-foundry', 1, '{}', 1)
          `)
          .run("foundry-provider"),
      ).not.toThrow();
    } finally {
      connection.close();
    }
  });

  it("adds Azure Foundry to provider projections without rewriting existing rows", () => {
    const connection = openTemporaryDatabase();

    try {
      applyMigrations(connection, MIGRATIONS.slice(0, 12), clock);
      connection
        .prepare(`
          INSERT INTO provider_instance_projection (
            instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
          ) VALUES (?, 1, 'anthropic-compatible', 1, '{}', 1)
        `)
        .run("anthropic-provider");

      expect(applyMigrations(connection, MIGRATIONS, clock)).toEqual({
        currentVersion: 155,
        appliedVersions: [
          13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34,
          35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56,
          57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78,
          79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 99, 100, 101,
          102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119,
          120, 121, 122, 123, 124, 125, 126, 127, 128, 129, 130, 131, 133, 134, 135, 136, 137, 138,
          139, 140, 141, 142, 143, 144, 145, 146, 147, 148, 149, 150, 151, 152, 153, 154, 155,
        ],
      });
      expect(
        connection
          .prepare(
            "SELECT instance_id, driver_kind FROM provider_instance_projection ORDER BY instance_id",
          )
          .all(),
      ).toEqual([{ instance_id: "anthropic-provider", driver_kind: "anthropic-compatible" }]);
      expect(() =>
        connection
          .prepare(`
            INSERT INTO provider_instance_projection (
              instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
            ) VALUES (?, 1, 'azure-foundry', 1, '{}', 1)
          `)
          .run("foundry-provider"),
      ).not.toThrow();
    } finally {
      connection.close();
    }
  });

  it("adds Grok to provider projections without rewriting existing rows", () => {
    const connection = openTemporaryDatabase();

    try {
      applyMigrations(connection, MIGRATIONS.slice(0, 44), clock);
      connection
        .prepare(`
          INSERT INTO provider_instance_projection (
            instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
          ) VALUES (?, 1, 'azure-foundry', 1, '{}', 1)
        `)
        .run("foundry-provider");

      expect(applyMigrations(connection, MIGRATIONS, clock)).toEqual({
        currentVersion: 155,
        appliedVersions: [
          45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66,
          67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88,
          89, 90, 91, 92, 93, 94, 95, 96, 97, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109,
          110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127,
          128, 129, 130, 131, 133, 134, 135, 136, 137, 138, 139, 140, 141, 142, 143, 144, 145, 146,
          147, 148, 149, 150, 151, 152, 153, 154, 155,
        ],
      });
      expect(
        connection
          .prepare(
            "SELECT instance_id, driver_kind FROM provider_instance_projection ORDER BY instance_id",
          )
          .all(),
      ).toEqual([{ instance_id: "foundry-provider", driver_kind: "azure-foundry" }]);
      expect(() =>
        connection
          .prepare(`
            INSERT INTO provider_instance_projection (
              instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
            ) VALUES (?, 1, 'grok', 1, '{}', 1)
          `)
          .run("grok-provider"),
      ).not.toThrow();
    } finally {
      connection.close();
    }
  });

  it("adds Goose and GLM to provider projections without rewriting existing rows", () => {
    const connection = openTemporaryDatabase();

    try {
      applyMigrations(connection, MIGRATIONS.slice(0, 55), clock);
      connection
        .prepare(`
          INSERT INTO provider_instance_projection (
            instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
          ) VALUES (?, 1, 'grok', 1, '{}', 1)
        `)
        .run("grok-provider");

      expect(applyMigrations(connection, MIGRATIONS, clock)).toEqual({
        currentVersion: 155,
        appliedVersions: [
          56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77,
          78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 99, 100,
          101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118,
          119, 120, 121, 122, 123, 124, 125, 126, 127, 128, 129, 130, 131, 133, 134, 135, 136, 137,
          138, 139, 140, 141, 142, 143, 144, 145, 146, 147, 148, 149, 150, 151, 152, 153, 154, 155,
        ],
      });
      expect(() =>
        connection
          .prepare(`
            INSERT INTO provider_instance_projection (
              instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
            ) VALUES (?, 1, 'goose', 1, '{}', 1)
          `)
          .run("goose-provider"),
      ).not.toThrow();
      expect(() =>
        connection
          .prepare(`
            INSERT INTO provider_instance_projection (
              instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
            ) VALUES (?, 1, 'glm', 1, '{}', 1)
          `)
          .run("glm-provider"),
      ).not.toThrow();
    } finally {
      connection.close();
    }
  });

  it("adds Gemini, Copilot, Cline, and Qwen to provider projections without rewriting existing rows", () => {
    const connection = openTemporaryDatabase();

    try {
      applyMigrations(connection, MIGRATIONS.slice(0, 56), clock);
      connection
        .prepare(`
          INSERT INTO provider_instance_projection (
            instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
          ) VALUES (?, 1, 'glm', 1, '{}', 1)
        `)
        .run("glm-provider");

      expect(applyMigrations(connection, MIGRATIONS, clock)).toEqual({
        currentVersion: 155,
        appliedVersions: [
          57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78,
          79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 99, 100, 101,
          102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119,
          120, 121, 122, 123, 124, 125, 126, 127, 128, 129, 130, 131, 133, 134, 135, 136, 137, 138,
          139, 140, 141, 142, 143, 144, 145, 146, 147, 148, 149, 150, 151, 152, 153, 154, 155,
        ],
      });
      expect(() =>
        connection
          .prepare(`
            INSERT INTO provider_instance_projection (
              instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
            ) VALUES (?, 1, 'gemini', 1, '{}', 1)
          `)
          .run("gemini-provider"),
      ).not.toThrow();
      expect(() =>
        connection
          .prepare(`
            INSERT INTO provider_instance_projection (
              instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
            ) VALUES (?, 1, 'copilot', 1, '{}', 1)
          `)
          .run("copilot-provider"),
      ).not.toThrow();
      expect(() =>
        connection
          .prepare(`
            INSERT INTO provider_instance_projection (
              instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
            ) VALUES (?, 1, 'cline', 1, '{}', 1)
          `)
          .run("cline-provider"),
      ).not.toThrow();
      expect(() =>
        connection
          .prepare(`
            INSERT INTO provider_instance_projection (
              instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
            ) VALUES (?, 1, 'qwen', 1, '{}', 1)
          `)
          .run("qwen-provider"),
      ).not.toThrow();
    } finally {
      connection.close();
    }
  });

  it("adds the spend ceiling projection to a version 57 store without rewriting journal history", () => {
    const connection = openTemporaryDatabase();
    try {
      applyMigrations(connection, MIGRATIONS.slice(0, 57), clock);
      insertEvent(connection, validEventValues);
      const before = connection.prepare("SELECT * FROM event_journal").all();

      expect(applyMigrations(connection, MIGRATIONS, clock)).toEqual({
        currentVersion: 155,
        appliedVersions: [
          58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79,
          80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 99, 100, 101, 102,
          103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120,
          121, 122, 123, 124, 125, 126, 127, 128, 129, 130, 131, 133, 134, 135, 136, 137, 138, 139,
          140, 141, 142, 143, 144, 145, 146, 147, 148, 149, 150, 151, 152, 153, 154, 155,
        ],
      });
      expect(connection.prepare("SELECT * FROM event_journal").all()).toEqual(
        before.map((row) => ({ ...(row as object), stream: "fixture" })),
      );
      expect(
        connection
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'spend_ceiling_projection'",
          )
          .get(),
      ).toEqual({ name: "spend_ceiling_projection" });
    } finally {
      connection.close();
    }
  });

  it("accepts Oh My Pi provider projections", () => {
    const connection = openTemporaryDatabase();

    try {
      applyMigrations(connection, MIGRATIONS, clock);
      expect(() =>
        connection
          .prepare(`
            INSERT INTO provider_instance_projection (
              instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
            ) VALUES (?, 1, 'oh-my-pi', 0, '{}', 1)
          `)
          .run("oh-my-pi-provider"),
      ).not.toThrow();
    } finally {
      connection.close();
    }
  });

  it("lets image provider kinds land in the projection the constraint used to refuse", () => {
    const connection = openTemporaryDatabase();

    try {
      applyMigrations(
        connection,
        MIGRATIONS.filter((migration) => migration.version < 64),
        clock,
      );
      connection
        .prepare(`
          INSERT INTO provider_instance_projection (
            instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
          ) VALUES (?, 1, 'codex', 1, '{}', 1)
        `)
        .run("existing-provider");
      const insertImage = connection.prepare(`
        INSERT INTO provider_instance_projection (
          instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
        ) VALUES (?, 1, ?, 1, '{}', 1)
      `);
      expect(() => insertImage.run("openai-image-provider", "openai-image")).toThrow();

      expect(applyMigrations(connection, MIGRATIONS, clock)).toEqual({
        currentVersion: 155,
        appliedVersions: [
          64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85,
          86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 99, 100, 101, 102, 103, 104, 105, 106,
          107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124,
          125, 126, 127, 128, 129, 130, 131, 133, 134, 135, 136, 137, 138, 139, 140, 141, 142, 143,
          144, 145, 146, 147, 148, 149, 150, 151, 152, 153, 154, 155,
        ],
      });
      const insertImageAfter = connection.prepare(`
        INSERT INTO provider_instance_projection (
          instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
        ) VALUES (?, 1, ?, 1, '{}', 1)
      `);
      expect(() => insertImageAfter.run("openai-image-provider", "openai-image")).not.toThrow();
      expect(() =>
        insertImageAfter.run("gemini-image-provider", "gemini-native-image"),
      ).not.toThrow();
      expect(() => insertImageAfter.run("bfl-image-provider", "bfl-image")).not.toThrow();
      expect(() => insertImageAfter.run("ideogram-image-provider", "ideogram-image")).not.toThrow();
      expect(
        connection
          .prepare(
            "SELECT instance_id, driver_kind FROM provider_instance_projection ORDER BY instance_id",
          )
          .all(),
      ).toEqual([
        { instance_id: "bfl-image-provider", driver_kind: "bfl-image" },
        { instance_id: "existing-provider", driver_kind: "codex" },
        { instance_id: "gemini-image-provider", driver_kind: "gemini-native-image" },
        { instance_id: "ideogram-image-provider", driver_kind: "ideogram-image" },
        { instance_id: "openai-image-provider", driver_kind: "openai-image" },
      ]);
    } finally {
      connection.close();
    }
  });

  it("lets an outside driver instance land in the provider projection the constraint used to refuse", () => {
    const connection = openTemporaryDatabase();

    try {
      applyMigrations(
        connection,
        MIGRATIONS.filter((migration) => migration.version < 85),
        clock,
      );
      const insert = (instanceId: string, driverKind: string) =>
        connection
          .prepare(`
            INSERT INTO provider_instance_projection (
              instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
            ) VALUES (?, 1, ?, 1, '{}', 1)
          `)
          .run(instanceId, driverKind);
      insert("existing-provider", "codex");
      insert("existing-image-provider", "openai-image");
      expect(() => insert("outside-provider", "outside-harness-endpoint")).toThrow();

      expect(
        applyMigrations(
          connection,
          MIGRATIONS.filter((migration) => migration.version <= 85),
          clock,
        ),
      ).toEqual({
        currentVersion: 85,
        appliedVersions: [85],
      });
      expect(() => insert("outside-provider", "outside-harness-endpoint")).not.toThrow();
      expect(
        connection
          .prepare(
            "SELECT instance_id, driver_kind FROM provider_instance_projection ORDER BY instance_id",
          )
          .all(),
      ).toEqual([
        { instance_id: "existing-image-provider", driver_kind: "openai-image" },
        { instance_id: "existing-provider", driver_kind: "codex" },
        { instance_id: "outside-provider", driver_kind: "outside-harness-endpoint" },
      ]);
    } finally {
      connection.close();
    }
  });

  it("adds context projections to a version 5 store without rewriting existing journal or provider rows", () => {
    const connection = openTemporaryDatabase();

    try {
      applyMigrations(connection, MIGRATIONS.slice(0, 5), clock);
      insertEvent(connection, validEventValues);
      connection
        .prepare(`
          INSERT INTO provider_instance_projection (
            instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
          ) VALUES (?, 1, 'codex', 1, '{}', 1)
        `)
        .run("existing-provider");
      const journalBefore = connection
        .prepare("SELECT * FROM event_journal")
        .all() as ReadonlyArray<Record<string, unknown>>;
      const providerBefore = connection.prepare("SELECT * FROM provider_instance_projection").all();

      expect(applyMigrations(connection, MIGRATIONS, clock)).toEqual({
        currentVersion: 155,
        appliedVersions: [
          6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28,
          29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50,
          51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72,
          73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94,
          95, 96, 97, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114,
          115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128, 129, 130, 131, 133,
          134, 135, 136, 137, 138, 139, 140, 141, 142, 143, 144, 145, 146, 147, 148, 149, 150, 151,
          152, 153, 154, 155,
        ],
      });
      expect(connection.prepare("SELECT * FROM event_journal").all()).toEqual(
        journalBefore.map((row) => ({
          ...row,
          stream: "fixture",
          host_id: "local",
          actor_json: null,
        })),
      );
      expect(connection.prepare("SELECT * FROM provider_instance_projection").all()).toEqual(
        providerBefore,
      );
    } finally {
      connection.close();
    }
  });

  it("leaves the provider driver vocabulary to the instance schema", () => {
    const connection = openTemporaryDatabase();

    try {
      applyMigrations(connection, MIGRATIONS.slice(0, 84), clock);
      const insertDriver = (instanceId: string, driverKind: string) =>
        connection
          .prepare(`
            INSERT INTO provider_instance_projection (
              instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
            ) VALUES (?, 1, ?, 1, '{}', 1)
          `)
          .run(instanceId, driverKind);
      insertDriver("fx-provider", "fx");
      expect(() => insertDriver("probe-provider", "probe-agent")).toThrow();

      expect(applyMigrations(connection, MIGRATIONS, clock)).toEqual({
        currentVersion: 155,
        appliedVersions: [
          85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 99, 100, 101, 102, 103, 104, 105, 106,
          107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124,
          125, 126, 127, 128, 129, 130, 131, 133, 134, 135, 136, 137, 138, 139, 140, 141, 142, 143,
          144, 145, 146, 147, 148, 149, 150, 151, 152, 153, 154, 155,
        ],
      });
      expect(
        connection
          .prepare(
            "SELECT instance_id, driver_kind FROM provider_instance_projection ORDER BY instance_id",
          )
          .all(),
      ).toEqual([{ instance_id: "fx-provider", driver_kind: "fx" }]);
      expect(() => insertDriver("probe-provider", "probe-agent")).not.toThrow();
      expect(() => insertDriver("blank-provider", "  ")).toThrow();
    } finally {
      connection.close();
    }
  });

  it("drops the SSH target projections from a database that already holds their rows", () => {
    const connection = openTemporaryDatabase();

    try {
      applyMigrations(connection, MIGRATIONS.slice(0, 89), clock);
      connection
        .prepare(`
          INSERT INTO ssh_target_projection (
            target_id, target_json, registered_at, aggregate_version, last_sequence
          ) VALUES ('target-1', '{}', '2026-10-01T00:00:00.000Z', 1, 1)
        `)
        .run();
      connection
        .prepare(`
          INSERT INTO ssh_remote_project_projection (
            project_id, target_id, project_json, aggregate_version, last_sequence
          ) VALUES ('project-1', 'target-1', '{}', 1, 2)
        `)
        .run();

      expect(applyMigrations(connection, MIGRATIONS, clock)).toEqual({
        currentVersion: 155,
        appliedVersions: [
          90, 91, 92, 93, 94, 95, 96, 97, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110,
          111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128,
          129, 130, 131, 133, 134, 135, 136, 137, 138, 139, 140, 141, 142, 143, 144, 145, 146, 147,
          148, 149, 150, 151, 152, 153, 154, 155,
        ],
      });
      expect(
        connection
          .prepare(
            "SELECT name FROM sqlite_master WHERE name LIKE 'ssh\\_%' ESCAPE '\\' ORDER BY name",
          )
          .all(),
      ).toEqual([]);
    } finally {
      connection.close();
    }
  });

  it("upgrades experimental settings and bots in order before protecting decision resolutions", () => {
    const connection = openTemporaryDatabase();
    try {
      const settings = MIGRATIONS.filter((migration) => migration.version <= 143);
      const bots = MIGRATIONS.filter((migration) => migration.version <= 144);
      const decisions = MIGRATIONS.filter((migration) => migration.version <= 145);
      expect(settings.at(-1)?.name).toBe(
        "accept_browser_page_tools_and_cloud_provisioning_settings",
      );
      expect(bots.at(-1)?.name).toBe("accept_experimental_bot_identity_and_assignments");
      expect(decisions.at(-1)?.name).toBe("accept_decision_resolutions");
      applyMigrations(connection, settings, clock);
      expect(applyMigrations(connection, bots, clock)).toEqual({
        currentVersion: 144,
        appliedVersions: [144],
      });
      expect(applyMigrations(connection, decisions, clock)).toEqual({
        currentVersion: 145,
        appliedVersions: [145],
      });
      expect(() => applyMigrations(connection, bots, clock)).toThrow(DatabaseVersionTooNew);
    } finally {
      connection.close();
    }
  });

  it("refuses a build that cannot read message senders before it replays them", () => {
    const connection = openTemporaryDatabase();
    try {
      const older = MIGRATIONS.filter((migration) => migration.version <= 147);
      const senders = MIGRATIONS.filter((migration) => migration.version <= 148);
      expect(senders.at(-1)?.name).toBe("accept_message_senders");
      applyMigrations(connection, older, clock);
      expect(applyMigrations(connection, senders, clock)).toEqual({
        currentVersion: 148,
        appliedVersions: [148],
      });
      expect(() => applyMigrations(connection, older, clock)).toThrow(DatabaseVersionTooNew);
    } finally {
      connection.close();
    }
  });

  it("refuses a build that cannot read which worker a wake is for", () => {
    const connection = openTemporaryDatabase();
    try {
      const older = MIGRATIONS.filter((migration) => migration.version <= 151);
      const workers = MIGRATIONS.filter((migration) => migration.version <= 152);
      expect(workers.at(-1)?.name).toBe("accept_the_worker_that_woke_its_coordinator");
      applyMigrations(connection, older, clock);
      expect(applyMigrations(connection, workers, clock).appliedVersions).toEqual([152]);
      expect(() => applyMigrations(connection, older, clock)).toThrow(DatabaseVersionTooNew);
    } finally {
      connection.close();
    }
  });

  it("refuses a build that cannot read what a left background or a hidden row fact keeps", () => {
    const connection = openTemporaryDatabase();
    try {
      const accepting = MIGRATIONS.find(
        ({ name }) => name === "accept_remembered_backgrounds_and_hidden_row_displays",
      );
      if (accepting === undefined) throw new Error("missing remembered background migration");
      const older = MIGRATIONS.filter(({ version }) => version < accepting.version);
      applyMigrations(connection, older, clock);
      expect(applyMigrations(connection, MIGRATIONS, clock).appliedVersions[0]).toBe(
        accepting.version,
      );
      expect(() => applyMigrations(connection, older, clock)).toThrow(DatabaseVersionTooNew);
    } finally {
      connection.close();
    }
  });

  it("keeps earlier content and its index when enabling the dedicated move note role", () => {
    const db = openTemporaryDatabase();
    try {
      applyMigrations(
        db,
        MIGRATIONS.filter(({ version }) => version <= 145),
        clock,
      );
      const insert = (
        role: string,
        table: "chat_content_store" | "text_content_store" = "chat_content_store",
      ) =>
        db
          .prepare(`INSERT INTO ${table} VALUES (?, 'thread', ?, 'text', ?, 4)`)
          .run(role, role, "a".repeat(64));
      insert("user");
      expect(() => insert("move-note")).toThrow();
      expect(applyMigrations(db, MIGRATIONS, clock).appliedVersions).toEqual([
        146, 147, 148, 149, 150, 151, 152, 153, 154, 155,
      ]);
      insert("move-note", "text_content_store");
      expect(
        db
          .prepare(
            "SELECT content_role FROM text_content_store INDEXED BY chat_content_thread_idx WHERE thread_id = 'thread' ORDER BY content_role",
          )
          .all(),
      ).toEqual([{ content_role: "move-note" }, { content_role: "user" }]);
      expect(() => insert("other")).toThrow();
    } finally {
      db.close();
    }
  });

  it("keeps older visual documents searchable without inventing a turn or replaying the index", () => {
    const db = openTemporaryDatabase();
    try {
      applyMigrations(
        db,
        MIGRATIONS.filter(({ version }) => version <= 146),
        clock,
      );
      db.exec(`
        INSERT INTO thread_search_document (
          doc_key, mode, thread_id, turn_key, anchor_id, field, stream_key, start_sequence, body
        ) VALUES ('card', 'code', 'thread', 'canvas:one', 'one', 'canvas', 'card', 2, 'Forecast')
      `);
      expect(applyMigrations(db, MIGRATIONS, clock).appliedVersions).toEqual([
        147, 148, 149, 150, 151, 152, 153, 154, 155,
      ]);
      expect(
        db
          .prepare(`
            SELECT document.anchor_id, document.visual_turn_id
            FROM thread_search_document AS document
            JOIN thread_search_fts ON thread_search_fts.rowid = document.doc_id
            WHERE thread_search_fts MATCH 'Forecast'
          `)
          .all(),
      ).toEqual([{ anchor_id: "one", visual_turn_id: null }]);
    } finally {
      db.close();
    }
  });

  it("does not rewrite migration history on repeated startup", () => {
    const connection = openTemporaryDatabase();

    try {
      applyMigrations(connection, MIGRATIONS, clock);
      const before = connection.prepare("SELECT * FROM schema_migrations").all();

      expect(applyMigrations(connection, MIGRATIONS, () => "2099-01-01T00:00:00.000Z")).toEqual({
        currentVersion: 155,
        appliedVersions: [],
      });
      expect(connection.prepare("SELECT * FROM schema_migrations").all()).toEqual(before);
    } finally {
      connection.close();
    }
  });

  it("applies the activity projection migration after version 109 without rewriting it", () => {
    const connection = openTemporaryDatabase();

    try {
      applyMigrations(
        connection,
        MIGRATIONS.filter((migration) => migration.version <= 109),
        clock,
      );
      const throughActivity = MIGRATIONS.filter((migration) => migration.version <= 110);
      const before = connection
        .prepare("SELECT * FROM schema_migrations WHERE version = 109")
        .all();
      expect(applyMigrations(connection, throughActivity, clock)).toEqual({
        currentVersion: 110,
        appliedVersions: [110],
      });
      expect(
        connection.prepare("SELECT * FROM schema_migrations WHERE version = 109").all(),
      ).toEqual(before);
      const tables = connection
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as ReadonlyArray<{ readonly name: string }>;
      expect(tables.map((row) => row.name)).toContain("code_home_activity_fact");
      expect(applyMigrations(connection, throughActivity, clock)).toEqual({
        currentVersion: 110,
        appliedVersions: [],
      });
    } finally {
      connection.close();
    }
  });

  it("adds host identity to an existing version 14 journal without rewriting events", () => {
    const connection = openTemporaryDatabase();

    try {
      applyMigrations(connection, MIGRATIONS.slice(0, 14), clock);
      insertEvent(connection, validEventValues);
      const eventBefore = connection
        .prepare("SELECT event_id, aggregate_id, payload_json FROM event_journal")
        .get() as Record<string, unknown>;

      expect(applyMigrations(connection, MIGRATIONS.slice(0, 15), clock)).toEqual({
        currentVersion: 15,
        appliedVersions: [15],
      });
      expect(
        connection
          .prepare("SELECT event_id, aggregate_id, payload_json, host_id FROM event_journal")
          .get(),
      ).toEqual({ ...eventBefore, host_id: "local" });
    } finally {
      connection.close();
    }
  });

  it("adds Code metadata projections to a version 7 store without rewriting journal or Project rows", () => {
    const connection = openTemporaryDatabase();

    try {
      applyMigrations(connection, MIGRATIONS.slice(0, 7), clock);
      insertEvent(connection, validEventValues);
      connection
        .prepare(`
          INSERT INTO project_projection (
            project_id, schema_version, project_type, lifecycle, pinned,
            project_json, aggregate_version
          ) VALUES (?, 1, 'code', 'active', 0, '{}', 1)
        `)
        .run("existing-project");
      const journalBefore = connection
        .prepare("SELECT * FROM event_journal")
        .all() as ReadonlyArray<Record<string, unknown>>;
      const projectBefore = connection.prepare("SELECT * FROM project_projection").all();

      expect(applyMigrations(connection, MIGRATIONS, clock)).toEqual({
        currentVersion: 155,
        appliedVersions: [
          8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30,
          31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52,
          53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74,
          75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96,
          97, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115,
          116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128, 129, 130, 131, 133, 134,
          135, 136, 137, 138, 139, 140, 141, 142, 143, 144, 145, 146, 147, 148, 149, 150, 151, 152,
          153, 154, 155,
        ],
      });
      expect(connection.prepare("SELECT * FROM event_journal").all()).toEqual(
        journalBefore.map((row) => ({
          ...row,
          stream: "fixture",
          host_id: "local",
          actor_json: null,
        })),
      );
      expect(connection.prepare("SELECT * FROM project_projection").all()).toEqual(projectBefore);
      expect(
        connection
          .prepare(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND (name = 'checkout_projection' OR name LIKE 'checkout_%_projection') ORDER BY name",
          )
          .all(),
      ).toEqual([
        { name: "checkout_activity_projection" },
        { name: "checkout_file_projection" },
        { name: "checkout_follow_up_projection" },
        { name: "checkout_planner_projection" },
        { name: "checkout_planner_proposal_projection" },
        { name: "checkout_projection" },
        { name: "checkout_review_projection" },
        { name: "checkout_runtime_projection" },
        { name: "checkout_settings_projection" },
        { name: "checkout_transcript_reply_part_projection" },
        { name: "checkout_transcript_search_projection" },
      ]);
    } finally {
      connection.close();
    }
  });

  it("applies pending migrations in version order", () => {
    const connection = openTemporaryDatabase();
    const migrations: ReadonlyArray<Migration> = [
      { version: 2, name: "second", sql: "CREATE TABLE second (id INTEGER) STRICT;" },
      { version: 1, name: "first", sql: "CREATE TABLE first (id INTEGER) STRICT;" },
    ];

    try {
      expect(applyMigrations(connection, migrations, clock)).toEqual({
        currentVersion: 2,
        appliedVersions: [1, 2],
      });
      expect(
        connection.prepare("SELECT version FROM schema_migrations ORDER BY version").all(),
      ).toEqual([{ version: 1 }, { version: 2 }]);
    } finally {
      connection.close();
    }
  });

  it("rejects a changed checksum for an applied migration", () => {
    const connection = openTemporaryDatabase();
    const original: Migration = {
      version: 1,
      name: "original",
      sql: "CREATE TABLE original (id INTEGER) STRICT;",
    };

    try {
      applyMigrations(connection, [original], clock);

      expect(() =>
        applyMigrations(
          connection,
          [{ ...original, sql: "CREATE TABLE changed (id INTEGER) STRICT;" }],
          clock,
        ),
      ).toThrow(MigrationChecksumMismatch);
    } finally {
      connection.close();
    }
  });

  it("rejects applied history missing from the registry before applying later migrations", () => {
    const connection = openTemporaryDatabase();
    const first: Migration = {
      version: 1,
      name: "first",
      sql: "CREATE TABLE first (id INTEGER) STRICT;",
    };
    const second: Migration = {
      version: 2,
      name: "second",
      sql: "CREATE TABLE second (id INTEGER) STRICT;",
    };
    const third: Migration = {
      version: 3,
      name: "third",
      sql: "CREATE TABLE third (id INTEGER) STRICT;",
    };

    try {
      applyMigrations(connection, [first, second], clock);

      let observedError: unknown;
      try {
        applyMigrations(connection, [first, third], clock);
      } catch (error) {
        observedError = error;
      }

      expect(observedError).toMatchObject({
        _tag: "MigrationHistoryMismatch",
        version: 2,
        name: "second",
      });
      expect(
        connection
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'third'")
          .get(),
      ).toBeUndefined();
      expect(
        connection.prepare("SELECT version FROM schema_migrations ORDER BY version").all(),
      ).toEqual([{ version: 1 }, { version: 2 }]);
    } finally {
      connection.close();
    }
  });

  it("rejects a changed applied migration name even when its checksum matches", () => {
    const connection = openTemporaryDatabase();
    const migration: Migration = {
      version: 1,
      name: "stable_name",
      sql: "CREATE TABLE named_migration (id INTEGER) STRICT;",
    };

    try {
      applyMigrations(connection, [migration], clock);

      let observedError: unknown;
      try {
        applyMigrations(connection, [{ ...migration, name: "replacement_name" }], clock);
      } catch (error) {
        observedError = error;
      }

      expect(observedError).toMatchObject({
        _tag: "MigrationHistoryMismatch",
        version: 1,
        name: "stable_name",
      });
    } finally {
      connection.close();
    }
  });

  it("refuses to open a store migrated by a newer build", () => {
    // A store whose routines a newer build may have written in shapes this
    // build cannot decode: that migration changes no table, so only the
    // version tells an older build to stay out.
    const connection = openTemporaryDatabase();
    try {
      applyMigrations(connection, MIGRATIONS, clock);
      const routines = MIGRATIONS.find(
        (migration) => migration.name === "accept_recurring_routines_in_their_thread",
      );
      expect(routines?.sql.trim()).toBe("SELECT 1;");
      // The workflow settings fields change no table either; the store
      // advances to 136 so a build that refuses them refuses the store.
      const workflowSettings = MIGRATIONS.find((migration) => migration.version === 136);
      expect(workflowSettings?.name).toBe("accept_scripted_workflow_settings");
      expect(workflowSettings?.sql.trim()).toBe("SELECT 1;");
      expect(() => applyMigrations(connection, MIGRATIONS.slice(0, -1), clock)).toThrow(
        DatabaseVersionTooNew,
      );
    } finally {
      connection.close();
    }
  });

  it("rejects a database with a newer migration version", () => {
    const connection = openTemporaryDatabase();
    const migrations: ReadonlyArray<Migration> = [
      { version: 1, name: "first", sql: "CREATE TABLE first (id INTEGER) STRICT;" },
      { version: 2, name: "second", sql: "CREATE TABLE second (id INTEGER) STRICT;" },
    ];

    try {
      applyMigrations(connection, migrations, clock);

      expect(() => applyMigrations(connection, migrations.slice(0, 1), clock)).toThrow(
        DatabaseVersionTooNew,
      );
    } finally {
      connection.close();
    }
  });

  it("rolls back every statement when a migration fails", () => {
    const connection = openTemporaryDatabase();
    const broken: Migration = {
      version: 1,
      name: "broken",
      sql: `
        CREATE TABLE should_not_exist (id INTEGER) STRICT;
        INSERT INTO missing_table (id) VALUES (1);
      `,
    };

    try {
      expect(() => applyMigrations(connection, [broken], clock)).toThrow(MigrationFailed);
      expect(
        connection
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
          .get("should_not_exist"),
      ).toBeUndefined();
      expect(connection.prepare("SELECT version FROM schema_migrations").all()).toEqual([]);
    } finally {
      connection.close();
    }
  });

  it("keeps every agent key's hash and last use when last use may also come from this computer", () => {
    const connection = openTemporaryDatabase();
    const grantId = "40000000-0000-4000-8000-000000000001";
    try {
      applyMigrations(
        connection,
        MIGRATIONS.filter((migration) => migration.version < 105),
        clock,
      );
      connection
        .prepare(
          `INSERT INTO agent_access_credential_store
             (grant_id, salt, hash, last_used_at, last_source_class) VALUES (?, ?, ?, ?, ?)`,
        )
        .run(grantId, "s".repeat(32), "h".repeat(64), "2026-11-13T10:00:00.000Z", "tailscale");

      applyMigrations(connection, MIGRATIONS, clock);

      expect(connection.prepare("SELECT * FROM agent_access_credential_store").all()).toEqual([
        {
          grant_id: grantId,
          salt: "s".repeat(32),
          hash: "h".repeat(64),
          last_used_at: "2026-11-13T10:00:00.000Z",
          last_source_class: "tailscale",
        },
      ]);
      connection
        .prepare("UPDATE agent_access_credential_store SET last_source_class = 'loopback'")
        .run();
      expect(() =>
        connection
          .prepare("UPDATE agent_access_credential_store SET last_source_class = 'unknown'")
          .run(),
      ).toThrow();
    } finally {
      connection.close();
    }
  });
});

it("preserves admitted context and results while adding purgeable child sessions", () => {
  const connection = openTemporaryDatabase();
  try {
    applyMigrations(connection, MIGRATIONS.slice(0, 68), clock);
    connection
      .prepare("INSERT INTO agent_run_content_store VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run("result", "run", "code-thread", "parent", "result", "Existing reply", clock());
    const previous = connection.prepare("SELECT * FROM agent_run_content_store").all();
    expect(applyMigrations(connection, MIGRATIONS.slice(0, 69), clock)).toEqual({
      currentVersion: 69,
      appliedVersions: [69],
    });
    expect(connection.prepare("SELECT * FROM agent_run_content_store").all()).toEqual(previous);
    for (const kind of ["managed-session", "managed-conversation"]) {
      expect(() =>
        connection
          .prepare("INSERT INTO agent_run_content_store VALUES (?, ?, ?, ?, ?, ?, ?)")
          .run(kind, "run", "code-thread", "parent", kind, "{}", clock()),
      ).not.toThrow();
    }
  } finally {
    connection.close();
  }
});

it("preserves child content while admitting private provider identities", () => {
  const connection = openTemporaryDatabase();
  try {
    applyMigrations(connection, MIGRATIONS.slice(0, 69), clock);
    for (const kind of ["admitted-context", "result", "managed-session", "managed-conversation"]) {
      connection
        .prepare("INSERT INTO agent_run_content_store VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(kind, "run", "code-thread", "parent", kind, "{}", clock());
    }
    const previous = connection
      .prepare("SELECT * FROM agent_run_content_store ORDER BY content_id")
      .all();
    applyMigrations(connection, MIGRATIONS, clock);
    expect(
      connection.prepare("SELECT * FROM agent_run_content_store ORDER BY content_id").all(),
    ).toEqual(previous.map((row) => ({ ...(row as object), subject_type: "thread.checkout" })));
    expect(() =>
      connection
        .prepare("INSERT INTO agent_run_content_store VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(
          "identity",
          "run",
          "thread.checkout",
          "parent",
          "managed-provider-identity",
          "{}",
          clock(),
        ),
    ).not.toThrow();
    expect(
      connection
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'agent_run_content_subject_idx'",
        )
        .get(),
    ).toBeDefined();
    expect(applyMigrations(connection, MIGRATIONS, clock).appliedVersions).toEqual([]);
  } finally {
    connection.close();
  }
});

it("preserves child content and its purge index when adding generation evidence", () => {
  const connection = openTemporaryDatabase();
  try {
    applyMigrations(connection, MIGRATIONS.slice(0, 70), clock);
    for (const kind of [
      "admitted-context",
      "result",
      "managed-session",
      "managed-conversation",
      "managed-provider-identity",
    ]) {
      connection
        .prepare("INSERT INTO agent_run_content_store VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(kind, "run", "code-thread", "parent", kind, "{}", clock());
    }
    const previous = connection
      .prepare("SELECT * FROM agent_run_content_store ORDER BY content_id")
      .all();
    expect(applyMigrations(connection, MIGRATIONS, clock)).toEqual({
      currentVersion: 155,
      appliedVersions: [
        71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93,
        94, 95, 96, 97, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113,
        114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128, 129, 130, 131,
        133, 134, 135, 136, 137, 138, 139, 140, 141, 142, 143, 144, 145, 146, 147, 148, 149, 150,
        151, 152, 153, 154, 155,
      ],
    });
    expect(
      connection.prepare("SELECT * FROM agent_run_content_store ORDER BY content_id").all(),
    ).toEqual(previous.map((row) => ({ ...(row as object), subject_type: "thread.checkout" })));
    connection
      .prepare("INSERT INTO agent_run_content_store VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run("evidence", "run", "thread.checkout", "parent", "result-evidence", "{}", clock());
    connection
      .prepare("INSERT INTO agent_run_content_store VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run("review", "run", "thread.checkout", "parent", "result-review", "{}", clock());
    connection
      .prepare("DELETE FROM agent_run_content_store WHERE subject_type = ? AND subject_id = ?")
      .run("thread.checkout", "parent");
    expect(connection.prepare("SELECT * FROM agent_run_content_store").all()).toEqual([]);
    expect(
      connection
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'agent_run_content_subject_idx'",
        )
        .get(),
    ).toBeDefined();
    expect(applyMigrations(connection, MIGRATIONS, clock).appliedVersions).toEqual([]);
  } finally {
    connection.close();
  }
});

it("drops transcript search rows for turns an edit superseded", () => {
  const connection = openTemporaryDatabase();
  try {
    applyMigrations(connection, MIGRATIONS.slice(0, 76), clock);
    connection
      .prepare("INSERT INTO chat_thread_projection VALUES (?, NULL, 'active', 1, '{}', 1, ?, 1)")
      .run("thread", clock());
    // Turns 1 and 2 were followed by an edit of turn 1 (turn 3), then turn 4.
    const turns: ReadonlyArray<readonly [string, number, object]> = [
      ["turn-1", 1, {}],
      ["turn-2", 2, {}],
      ["turn-3", 3, { supersedes: "turn-1" }],
      ["turn-4", 4, {}],
    ];
    for (const [id, sequence, body] of turns) {
      connection
        .prepare("INSERT INTO chat_turn_projection VALUES (?, 'thread', ?, 1, ?, 1, ?, 1)")
        .run(id, sequence, JSON.stringify(body), clock());
      connection
        .prepare(
          "INSERT INTO chat_transcript_search_projection VALUES (?, ?, 'thread', 'user', 1, ?, ?, 1)",
        )
        .run(`content-${id}`, id, id, clock());
    }
    applyMigrations(connection, MIGRATIONS, clock);
    expect(
      connection
        .prepare("SELECT turn_id FROM text_transcript_search_projection ORDER BY turn_id")
        .all(),
    ).toEqual([{ turn_id: "turn-3" }, { turn_id: "turn-4" }]);
    expect(
      connection
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'code_file_content_idx'",
        )
        .get(),
    ).toEqual({ name: "code_file_content_idx" });
    expect(
      connection
        .prepare(
          `SELECT name FROM sqlite_master WHERE type = 'index' AND name IN (
            'context_summary_provider_model_seq_idx',
            'thread_search_document_mode_field_turn_idx',
            'thread_search_document_field_turn_idx'
          ) ORDER BY name`,
        )
        .all(),
    ).toEqual([
      { name: "context_summary_provider_model_seq_idx" },
      { name: "thread_search_document_field_turn_idx" },
      { name: "thread_search_document_mode_field_turn_idx" },
    ]);
  } finally {
    connection.close();
  }
});

it("rewinds the extension projection in Migration 155 so historical reinstall + trust revocation matches a full journal rebuild", () => {
  const connection = openTemporaryDatabase();
  try {
    const before155 = MIGRATIONS.filter((migration) => migration.version < 155);
    applyMigrations(connection, before155, clock);

    const extId = "76000000-0000-4000-8000-000000000001";
    const digest = `sha256:${"c".repeat(64)}`;
    const manifest = {
      manifestVersion: 1,
      extensionId: extId,
      packageId: extId,
      slug: "connector-reinstall",
      displayName: "Reinstall Connector",
      version: "1.0.0",
      digest,
      source: { kind: "user-added", sourceRef: "user-added:reinstall" },
      provenance: {
        canonicalUrl: "https://example.test/reinstall",
        publisher: "Test",
        reviewed: true,
      },
      license: { kind: "spdx", identifier: "MIT" },
      compatibility: {
        platforms: ["macos"],
        modes: ["chat", "work", "code"],
        providerFamilies: [],
      },
      declaredCapabilities: ["mcp"],
      primaryComponentId: "mcp",
      components: [
        {
          id: "mcp",
          kind: "mcp-server",
          displayName: "Reinstall Connector",
          declaredCapabilities: ["mcp"],
          entryPoint: "mcp.json",
        },
      ],
    };

    // Record historical install -> uninstall -> reinstall -> revoke trust -> restore trust in the journal.
    const events: ReadonlyArray<readonly [number, string, unknown]> = [
      [
        1,
        "2026-10-01T10:00:00.000Z",
        {
          kind: "install-committed",
          transactionId: "76000000-0000-4000-8000-000000000101",
          packageId: extId,
          version: "1.0.0",
          digest,
          manifest,
        },
      ],
      [2, "2026-10-02T10:00:00.000Z", { kind: "package-uninstalled", packageId: extId }],
      [
        3,
        "2026-10-03T10:00:00.000Z",
        {
          kind: "install-committed",
          transactionId: "76000000-0000-4000-8000-000000000102",
          packageId: extId,
          version: "1.0.0",
          digest,
          manifest,
        },
      ],
      [4, "2026-10-04T10:00:00.000Z", { kind: "source-trust-changed", trusted: false }],
      [5, "2026-10-05T10:00:00.000Z", { kind: "source-trust-changed", trusted: true }],
    ];
    for (const [version, occurredAt, payload] of events) {
      connection
        .prepare(`
          INSERT INTO event_journal (
            event_id, stream, aggregate_id, aggregate_version, event_name,
            event_version, correlation_id, causation_id, actor_kind, actor_id,
            occurred_at, payload_json
          ) VALUES (?, ?, ?, ?, ?, 1, ?, NULL, 'local-user', ?, ?, ?)
        `)
        .run(
          `76000000-0000-4000-8000-${String(version).padStart(12, "0")}`,
          EXTENSION_AGGREGATE_TYPE,
          extId,
          version,
          EXTENSION_LIFECYCLE_EVENT,
          `76000000-0000-4000-8000-${String(version).padStart(12, "0")}`,
          validEventValues.actorId,
          occurredAt,
          JSON.stringify({ eventVersion: 1, extensionId: extId, payload }),
        );
    }

    // Seed the pre-155 projected row (no installGeneration/reinstalledSequence, and
    // grantsEnded overwritten by trust-revoked at sequence 4) with checkpoint at head (5).
    const pre155Record = {
      schemaVersion: 1,
      extensionId: extId,
      packageId: extId,
      lifecycleState: "installed",
      current: manifest,
      versions: [{ manifest, verified: true, quarantined: false }],
      trusted: true,
      pluginDesired: false,
      componentDesired: {},
      quarantined: false,
      draining: false,
      broken: false,
      unavailable: false,
      interrupted: false,
      waiting: false,
      diagnostics: [],
      tombstoned: false,
      grantsEnded: { sequence: 4, reason: "trust-revoked" },
      aggregateVersion: 5,
      activationVersion: 5,
      lastSequence: 5,
    };
    connection
      .prepare(`
        INSERT INTO extension_package_projection (
          extension_id, package_id, schema_version, lifecycle_state, installed, trusted,
          plugin_desired, quarantined, broken, waiting, record_json, aggregate_version, last_sequence
        ) VALUES (?, ?, 1, 'installed', 1, 1, 0, 0, 0, 0, ?, 5, 5)
      `)
      .run(extId, extId, JSON.stringify(pre155Record));
    connection
      .prepare(`
        INSERT INTO projection_checkpoints (projection_name, last_sequence, updated_at)
        VALUES ('extensions', 5, ?)
      `)
      .run(clock());

    // Apply Migration 155 and run startup catch-up replay.
    applyMigrations(connection, MIGRATIONS, clock);
    const registries = createPhase1RuntimeRegistries();
    const journal = new Journal({
      connection,
      registry: registries.events,
      projections: registries.projections,
      clock,
    });
    catchUpProjection({
      connection,
      journal,
      projection: new ExtensionProjection(),
      clock,
    });

    const upgradedInfo = readExtensionInstallInfo(connection, extId);
    expect(upgradedInfo).toEqual({
      installGeneration: 2,
      installedAt: "2026-10-03T10:00:00.000Z",
      installedSequence: 3,
      reinstalledAt: "2026-10-03T10:00:00.000Z",
      reinstalledSequence: 3,
    });
    expect(
      isInheritedOfferInvalidatedByReinstall({
        info: upgradedInfo,
        threadCreatedAt: "2026-10-01T12:00:00.000Z",
        threadCreatedSequence: 1,
      }),
    ).toBe(true);

    // Full rebuild must produce the exact same install metadata as the upgraded store.
    rebuildProjection({
      connection,
      journal,
      projection: new ExtensionProjection(),
      clock,
    });
    const rebuiltInfo = readExtensionInstallInfo(connection, extId);
    expect(upgradedInfo).toEqual(rebuiltInfo);
  } finally {
    connection.close();
  }
});
