import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeProjectId,
  decodeThreadWithCheckout,
  decodeThreadWithFolderGrant,
  decodeThreadWithoutFolder,
  decodeWindowId,
  EventActor,
} from "@octant/contracts";
import {
  EXTENSION_NEW_THREAD_OFFER_AGGREGATE,
  EXTENSION_NEW_THREAD_OFFER_EVENT_NAMES,
  EXTENSION_PROJECT_PIN_AGGREGATE,
  EXTENSION_PROJECT_PIN_EVENT_NAMES,
} from "@octant/contracts/extension-events";
import { ExtensionProviderFamily } from "@octant/contracts/extensions";
import { Effect, Result, Schema } from "effect";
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
  readExtensionSnapshot,
  readThreadCreatedSequence,
} from "./extensionProjection";
import { Journal } from "./journal";
import { makePersistenceLive, Persistence, type PersistenceService } from "./persistenceService";
import { catchUpProjection, rebuildProjection } from "./projection";
import { rebuildAll } from "./recovery";
import { createPhase1RuntimeRegistries } from "./runtimeRegistry";
import {
  createLocalExtensionActivationPolicy,
  ExtensionActivationService,
} from "../extensions/extensionActivationService";
import { ExtensionNewThreadOfferStore } from "../extensions/extensionNewThreadOfferStore";
import { ExtensionProjectPinStore } from "../extensions/extensionProjectPinStore";
import { createFolderlessExtensionResolver } from "../extensions/folderlessExtensionResolver";
import { createSelectedExtensionResolver } from "../extensions/selectedExtensions";
import { createThreadMcpDiagnosticsReader } from "../extensions/threadMcpDiagnostics";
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
        currentVersion: 170,
        appliedVersions: [
          24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45,
          46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67,
          68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89,
          90, 91, 92, 93, 94, 95, 96, 97, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110,
          111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128,
          129, 130, 131, 133, 134, 135, 136, 137, 138, 139, 140, 141, 142, 143, 144, 145, 146, 147,
          148, 149, 150, 151, 152, 153, 154, 155, 156, 157, 158, 159, 160, 161, 162, 163, 164, 165,
          166, 167, 168, 169, 170,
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

  it("queues the later sweeps beside an earlier sweep that has not run", () => {
    const older = MIGRATIONS.filter((migration) => migration.version <= 163);
    const queued = (connection: SqliteConnection) =>
      connection.prepare("SELECT sweep FROM pending_session_sweep ORDER BY sweep").all();
    for (const ran of [false, true]) {
      const connection = openTemporaryDatabase();
      try {
        applyMigrations(connection, older, clock);
        if (ran) connection.exec("DELETE FROM pending_session_sweep");
        applyMigrations(connection, MIGRATIONS, clock);
        expect(queued(connection)).toEqual([
          { sweep: "purge-leftovers" },
          { sweep: "unnamed-checkout-text" },
          ...(ran ? [] : [{ sweep: "unrecorded-sessions" }]),
        ]);
      } finally {
        connection.close();
      }
    }
  });

  it("queues the unnamed text sweep in a store whose leftover sweep already ran", () => {
    const connection = openTemporaryDatabase();
    try {
      applyMigrations(
        connection,
        MIGRATIONS.filter((migration) => migration.version <= 169),
        clock,
      );
      connection.exec("DELETE FROM pending_session_sweep");
      applyMigrations(connection, MIGRATIONS, clock);
      expect(connection.prepare("SELECT sweep FROM pending_session_sweep").all()).toEqual([
        { sweep: "unnamed-checkout-text" },
      ]);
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
        currentVersion: 170,
        appliedVersions: [
          1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25,
          26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47,
          48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69,
          70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91,
          92, 93, 94, 95, 96, 97, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111,
          112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128, 129,
          130, 131, 133, 134, 135, 136, 137, 138, 139, 140, 141, 142, 143, 144, 145, 146, 147, 148,
          149, 150, 151, 152, 153, 154, 155, 156, 157, 158, 159, 160, 161, 162, 163, 164, 165, 166,
          167, 168, 169, 170,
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
        "checkout_evidence_thread_store",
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
        currentVersion: 170,
        appliedVersions: [
          5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28,
          29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50,
          51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72,
          73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94,
          95, 96, 97, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114,
          115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128, 129, 130, 131, 133,
          134, 135, 136, 137, 138, 139, 140, 141, 142, 143, 144, 145, 146, 147, 148, 149, 150, 151,
          152, 153, 154, 155, 156, 157, 158, 159, 160, 161, 162, 163, 164, 165, 166, 167, 168, 169,
          170,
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
        currentVersion: 170,
        appliedVersions: [
          11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32,
          33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54,
          55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76,
          77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 99,
          100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117,
          118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128, 129, 130, 131, 133, 134, 135, 136,
          137, 138, 139, 140, 141, 142, 143, 144, 145, 146, 147, 148, 149, 150, 151, 152, 153, 154,
          155, 156, 157, 158, 159, 160, 161, 162, 163, 164, 165, 166, 167, 168, 169, 170,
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
        currentVersion: 170,
        appliedVersions: [
          13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34,
          35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56,
          57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78,
          79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 99, 100, 101,
          102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119,
          120, 121, 122, 123, 124, 125, 126, 127, 128, 129, 130, 131, 133, 134, 135, 136, 137, 138,
          139, 140, 141, 142, 143, 144, 145, 146, 147, 148, 149, 150, 151, 152, 153, 154, 155, 156,
          157, 158, 159, 160, 161, 162, 163, 164, 165, 166, 167, 168, 169, 170,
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
        currentVersion: 170,
        appliedVersions: [
          45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66,
          67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88,
          89, 90, 91, 92, 93, 94, 95, 96, 97, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109,
          110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127,
          128, 129, 130, 131, 133, 134, 135, 136, 137, 138, 139, 140, 141, 142, 143, 144, 145, 146,
          147, 148, 149, 150, 151, 152, 153, 154, 155, 156, 157, 158, 159, 160, 161, 162, 163, 164,
          165, 166, 167, 168, 169, 170,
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
        currentVersion: 170,
        appliedVersions: [
          56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77,
          78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 99, 100,
          101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118,
          119, 120, 121, 122, 123, 124, 125, 126, 127, 128, 129, 130, 131, 133, 134, 135, 136, 137,
          138, 139, 140, 141, 142, 143, 144, 145, 146, 147, 148, 149, 150, 151, 152, 153, 154, 155,
          156, 157, 158, 159, 160, 161, 162, 163, 164, 165, 166, 167, 168, 169, 170,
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
        currentVersion: 170,
        appliedVersions: [
          57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78,
          79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 99, 100, 101,
          102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119,
          120, 121, 122, 123, 124, 125, 126, 127, 128, 129, 130, 131, 133, 134, 135, 136, 137, 138,
          139, 140, 141, 142, 143, 144, 145, 146, 147, 148, 149, 150, 151, 152, 153, 154, 155, 156,
          157, 158, 159, 160, 161, 162, 163, 164, 165, 166, 167, 168, 169, 170,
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
        currentVersion: 170,
        appliedVersions: [
          58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79,
          80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 99, 100, 101, 102,
          103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120,
          121, 122, 123, 124, 125, 126, 127, 128, 129, 130, 131, 133, 134, 135, 136, 137, 138, 139,
          140, 141, 142, 143, 144, 145, 146, 147, 148, 149, 150, 151, 152, 153, 154, 155, 156, 157,
          158, 159, 160, 161, 162, 163, 164, 165, 166, 167, 168, 169, 170,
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
        currentVersion: 170,
        appliedVersions: [
          64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85,
          86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 99, 100, 101, 102, 103, 104, 105, 106,
          107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124,
          125, 126, 127, 128, 129, 130, 131, 133, 134, 135, 136, 137, 138, 139, 140, 141, 142, 143,
          144, 145, 146, 147, 148, 149, 150, 151, 152, 153, 154, 155, 156, 157, 158, 159, 160, 161,
          162, 163, 164, 165, 166, 167, 168, 169, 170,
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
        currentVersion: 170,
        appliedVersions: [
          6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28,
          29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50,
          51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72,
          73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94,
          95, 96, 97, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114,
          115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128, 129, 130, 131, 133,
          134, 135, 136, 137, 138, 139, 140, 141, 142, 143, 144, 145, 146, 147, 148, 149, 150, 151,
          152, 153, 154, 155, 156, 157, 158, 159, 160, 161, 162, 163, 164, 165, 166, 167, 168, 169,
          170,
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
        currentVersion: 170,
        appliedVersions: [
          85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 99, 100, 101, 102, 103, 104, 105, 106,
          107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124,
          125, 126, 127, 128, 129, 130, 131, 133, 134, 135, 136, 137, 138, 139, 140, 141, 142, 143,
          144, 145, 146, 147, 148, 149, 150, 151, 152, 153, 154, 155, 156, 157, 158, 159, 160, 161,
          162, 163, 164, 165, 166, 167, 168, 169, 170,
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
        currentVersion: 170,
        appliedVersions: [
          90, 91, 92, 93, 94, 95, 96, 97, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110,
          111, 112, 113, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128,
          129, 130, 131, 133, 134, 135, 136, 137, 138, 139, 140, 141, 142, 143, 144, 145, 146, 147,
          148, 149, 150, 151, 152, 153, 154, 155, 156, 157, 158, 159, 160, 161, 162, 163, 164, 165,
          166, 167, 168, 169, 170,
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

  it("refuses a build that does not know the Signal background", () => {
    const connection = openTemporaryDatabase();
    try {
      const accepting = MIGRATIONS.find(({ name }) => name === "accept_signal_background");
      if (accepting === undefined) throw new Error("missing Signal background migration");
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

  it("refuses a build that does not know Signal as a landscape", () => {
    const connection = openTemporaryDatabase();
    try {
      const accepting = MIGRATIONS.find(({ name }) => name === "accept_signal_landscape");
      if (accepting === undefined) throw new Error("missing Signal landscape migration");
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

  it("refuses a build that does not know the backgrounds the theme and Zen gained after it", () => {
    const connection = openTemporaryDatabase();
    try {
      const accepting = MIGRATIONS.find(({ name }) => name === "accept_more_backgrounds");
      if (accepting === undefined) throw new Error("missing later backgrounds migration");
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

  it("refuses a build that does not know notes and prompts", () => {
    const connection = openTemporaryDatabase();
    try {
      const accepting = MIGRATIONS.find(({ name }) => name === "accept_saved_notes");
      if (accepting === undefined) throw new Error("missing notes and prompts migration");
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

  it("refuses a build that does not know multiple dictation languages", () => {
    const connection = openTemporaryDatabase();
    try {
      const accepting = MIGRATIONS.find(
        ({ name }) => name === "accept_voice_transcription_languages",
      );
      if (accepting === undefined) throw new Error("missing dictation languages migration");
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

  it("refuses a build that does not know Octant Harness's settings", () => {
    const connection = openTemporaryDatabase();
    try {
      const accepting = MIGRATIONS.find(({ name }) => name === "accept_octant_harness_settings");
      if (accepting === undefined) throw new Error("missing Octant Harness settings migration");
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
        146, 147, 148, 149, 150, 151, 152, 153, 154, 155, 156, 157, 158, 159, 160, 161, 162, 163,
        164, 165, 166, 167, 168, 169, 170,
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
        147, 148, 149, 150, 151, 152, 153, 154, 155, 156, 157, 158, 159, 160, 161, 162, 163, 164,
        165, 166, 167, 168, 169, 170,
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

  it("gives a store that stopped at version 168 only the open proposers index and keeps its proposals", () => {
    const db = openTemporaryDatabase();
    try {
      applyMigrations(
        db,
        MIGRATIONS.filter(({ version }) => version <= 168),
        clock,
      );
      const insert = db.prepare(`
        INSERT INTO checkout_planner_proposal_projection (
          proposal_id, project_id, status, schema_version, proposal_json, aggregate_version,
          last_sequence
        ) VALUES (?, 'project', ?, 1, ?, 1, 1)
      `);
      insert.run("open", "pending", '{"fromCoordinator":true,"plannerThreadId":"lead"}');
      insert.run("decided", "confirmed", '{"fromCoordinator":true,"plannerThreadId":"lead"}');
      const proposals = () =>
        db.prepare("SELECT * FROM checkout_planner_proposal_projection ORDER BY proposal_id").all();
      const history = () =>
        db.prepare("SELECT * FROM schema_migrations WHERE version <= 168 ORDER BY version").all();
      const proposalsBefore = proposals();
      const historyBefore = history();

      expect(applyMigrations(db, MIGRATIONS, clock)).toEqual({
        currentVersion: 170,
        appliedVersions: [169, 170],
      });
      expect(proposals()).toEqual(proposalsBefore);
      expect(history()).toEqual(historyBefore);
      expect(
        db
          .prepare(`
            SELECT json_extract(proposal_json, '$.plannerThreadId') AS lead
            FROM checkout_planner_proposal_projection
              INDEXED BY checkout_planner_proposal_open_proposer_idx
            WHERE status IN ('pending', 'queued')
          `)
          .all(),
      ).toEqual([{ lead: "lead" }]);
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
        currentVersion: 170,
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
        currentVersion: 170,
        appliedVersions: [
          8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30,
          31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52,
          53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74,
          75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 94, 95, 96,
          97, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115,
          116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128, 129, 130, 131, 133, 134,
          135, 136, 137, 138, 139, 140, 141, 142, 143, 144, 145, 146, 147, 148, 149, 150, 151, 152,
          153, 154, 155, 156, 157, 158, 159, 160, 161, 162, 163, 164, 165, 166, 167, 168, 169, 170,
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
      currentVersion: 170,
      appliedVersions: [
        71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 83, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93,
        94, 95, 96, 97, 99, 100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113,
        114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 128, 129, 130, 131,
        133, 134, 135, 136, 137, 138, 139, 140, 141, 142, 143, 144, 145, 146, 147, 148, 149, 150,
        151, 152, 153, 154, 155, 156, 157, 158, 159, 160, 161, 162, 163, 164, 165, 166, 167, 168,
        169, 170,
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

it("rewinds the extension projection in Migration 156 so historical reinstall + trust revocation matches a full journal rebuild", () => {
  const connection = openTemporaryDatabase();
  try {
    const before156 = MIGRATIONS.filter((migration) => migration.version < 156);
    applyMigrations(connection, before156, clock);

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

    // Seed the pre-156 projected row (no installGeneration/reinstalledSequence, and
    // grantsEnded overwritten by trust-revoked at sequence 4) with checkpoint at head (5).
    const pre156Record = {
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
      .run(extId, extId, JSON.stringify(pre156Record));
    connection
      .prepare(`
        INSERT INTO projection_checkpoints (projection_name, last_sequence, updated_at)
        VALUES ('extensions', 5, ?)
      `)
      .run(clock());

    // Apply Migration 156 and run startup catch-up replay.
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

it("expires pre-156 legacy Project pins and new-thread marks across real persistence startup and full rebuild after uninstall, reinstall, and trust revocation", async () => {
  const decodeActor = Schema.decodeUnknownSync(EventActor);
  const actor = decodeActor({ kind: "local-user", actorId: validEventValues.actorId });
  const extId = "77000000-0000-4000-8000-000000000001";
  const projectId = decodeProjectId("77000000-0000-4000-8000-00000000000a");
  const providerInstanceId = "77000000-0000-4000-8000-00000000000b";
  const windowId = decodeWindowId("77000000-0000-4000-8000-00000000000c");
  const digest = `sha256:${"d".repeat(64)}`;
  const manifest = {
    manifestVersion: 1,
    extensionId: extId,
    packageId: extId,
    slug: "connector-legacy",
    displayName: "Legacy Connector",
    version: "1.0.0",
    digest,
    source: { kind: "user-added", sourceRef: "user-added:legacy" },
    provenance: {
      canonicalUrl: "https://example.test/legacy",
      publisher: "Test",
      reviewed: true,
    },
    license: { kind: "spdx", identifier: "MIT" },
    compatibility: {
      platforms: ["macos", "linux", "windows"],
      modes: ["chat", "work", "code"],
      providerFamilies: [],
    },
    declaredCapabilities: ["mcp"],
    primaryComponentId: "mcp",
    components: [
      {
        id: "mcp",
        kind: "mcp-server",
        displayName: "Legacy Connector",
        declaredCapabilities: ["mcp"],
        entryPoint: "mcp.json",
      },
    ],
  };

  // 1. Seed a pre-156 database with the exact historical lifecycle:
  //    install (gen 1) -> legacy Project pin + legacy new-thread mark ->
  //    uninstall (tombstone, no forgetExtension) -> reinstall (gen 2) ->
  //    revoke trust -> restore trust -> enable gen 2.
  const seedDir = mkdtempSync(join(tmpdir(), "octant-m156-seed-"));
  const startupDir = mkdtempSync(join(tmpdir(), "octant-m156-startup-"));
  const rebuildDir = mkdtempSync(join(tmpdir(), "octant-m156-rebuild-"));
  temporaryDirectories.push(seedDir, startupDir, rebuildDir);
  const seedPath = join(seedDir, "octant.sqlite3");

  const seed = openSqlite(seedPath);
  try {
    const before156 = MIGRATIONS.filter((migration) => migration.version < 156);
    applyMigrations(seed, before156, clock);

    const insertJournalRow = (row: {
      readonly seq: number;
      readonly stream: string;
      readonly aggregateId: string;
      readonly aggregateVersion: number;
      readonly eventName: string;
      readonly occurredAt: string;
      readonly payload: unknown;
    }) => {
      const eventId = `77000000-0000-4000-8000-${String(row.seq).padStart(12, "0")}`;
      seed
        .prepare(`
          INSERT INTO event_journal (
            event_id, stream, aggregate_id, aggregate_version, event_name,
            event_version, correlation_id, causation_id, actor_kind, actor_id,
            occurred_at, payload_json
          ) VALUES (?, ?, ?, ?, ?, 1, ?, NULL, 'local-user', ?, ?, ?)
        `)
        .run(
          eventId,
          row.stream,
          row.aggregateId,
          row.aggregateVersion,
          row.eventName,
          eventId,
          validEventValues.actorId,
          row.occurredAt,
          JSON.stringify(row.payload),
        );
    };

    // Seq 1: install gen 1
    insertJournalRow({
      seq: 1,
      stream: EXTENSION_AGGREGATE_TYPE,
      aggregateId: extId,
      aggregateVersion: 1,
      eventName: EXTENSION_LIFECYCLE_EVENT,
      occurredAt: "2026-10-01T10:00:00.000Z",
      payload: {
        eventVersion: 1,
        extensionId: extId,
        payload: {
          kind: "install-committed",
          transactionId: "77000000-0000-4000-8000-000000000101",
          packageId: extId,
          version: "1.0.0",
          digest,
          manifest,
        },
      },
    });
    // Seq 2: legacy Project pin (pinned: true)
    insertJournalRow({
      seq: 2,
      stream: EXTENSION_PROJECT_PIN_AGGREGATE,
      aggregateId: String(projectId),
      aggregateVersion: 1,
      eventName: EXTENSION_PROJECT_PIN_EVENT_NAMES.changed,
      occurredAt: "2026-10-01T10:05:00.000Z",
      payload: { projectId: String(projectId), extensionId: extId, pinned: true },
    });
    // Seq 3: legacy new-thread offer mark (offered: true)
    insertJournalRow({
      seq: 3,
      stream: EXTENSION_NEW_THREAD_OFFER_AGGREGATE,
      aggregateId: extId,
      aggregateVersion: 1,
      eventName: EXTENSION_NEW_THREAD_OFFER_EVENT_NAMES.changed,
      occurredAt: "2026-10-01T10:06:00.000Z",
      payload: { extensionId: extId, offered: true },
    });
    // Seq 4: uninstall (pre-156 left tombstone and never called forgetExtension)
    insertJournalRow({
      seq: 4,
      stream: EXTENSION_AGGREGATE_TYPE,
      aggregateId: extId,
      aggregateVersion: 2,
      eventName: EXTENSION_LIFECYCLE_EVENT,
      occurredAt: "2026-10-02T10:00:00.000Z",
      payload: {
        eventVersion: 1,
        extensionId: extId,
        payload: { kind: "package-uninstalled", packageId: extId },
      },
    });
    // Seq 5: reinstall (generation 2)
    insertJournalRow({
      seq: 5,
      stream: EXTENSION_AGGREGATE_TYPE,
      aggregateId: extId,
      aggregateVersion: 3,
      eventName: EXTENSION_LIFECYCLE_EVENT,
      occurredAt: "2026-10-03T10:00:00.000Z",
      payload: {
        eventVersion: 1,
        extensionId: extId,
        payload: {
          kind: "install-committed",
          transactionId: "77000000-0000-4000-8000-000000000102",
          packageId: extId,
          version: "1.0.0",
          digest,
          manifest,
        },
      },
    });
    // Seq 6: revoke trust (overwrites grantsEnded)
    insertJournalRow({
      seq: 6,
      stream: EXTENSION_AGGREGATE_TYPE,
      aggregateId: extId,
      aggregateVersion: 4,
      eventName: EXTENSION_LIFECYCLE_EVENT,
      occurredAt: "2026-10-04T10:00:00.000Z",
      payload: {
        eventVersion: 1,
        extensionId: extId,
        payload: { kind: "source-trust-changed", trusted: false },
      },
    });
    // Seq 7: restore trust
    insertJournalRow({
      seq: 7,
      stream: EXTENSION_AGGREGATE_TYPE,
      aggregateId: extId,
      aggregateVersion: 5,
      eventName: EXTENSION_LIFECYCLE_EVENT,
      occurredAt: "2026-10-05T10:00:00.000Z",
      payload: {
        eventVersion: 1,
        extensionId: extId,
        payload: { kind: "source-trust-changed", trusted: true },
      },
    });
    // Seq 8 & 9: enable plugin & MCP component on gen 2 so resolvers would attach if offered
    insertJournalRow({
      seq: 8,
      stream: EXTENSION_AGGREGATE_TYPE,
      aggregateId: extId,
      aggregateVersion: 6,
      eventName: EXTENSION_LIFECYCLE_EVENT,
      occurredAt: "2026-10-05T10:01:00.000Z",
      payload: {
        eventVersion: 1,
        extensionId: extId,
        payload: { kind: "plugin-desired-state-changed", desired: true },
      },
    });
    insertJournalRow({
      seq: 9,
      stream: EXTENSION_AGGREGATE_TYPE,
      aggregateId: extId,
      aggregateVersion: 7,
      eventName: EXTENSION_LIFECYCLE_EVENT,
      occurredAt: "2026-10-05T10:02:00.000Z",
      payload: {
        eventVersion: 1,
        extensionId: extId,
        payload: { kind: "component-desired-state-changed", componentId: "mcp", desired: true },
      },
    });

    // Seed pre-156 aggregate_heads and projection tables at journal head (seq 9).
    seed
      .prepare(`
        INSERT INTO aggregate_heads (stream, aggregate_id, aggregate_version, last_sequence)
        VALUES (?, ?, 7, 9), (?, ?, 1, 2), (?, ?, 1, 3)
      `)
      .run(
        EXTENSION_AGGREGATE_TYPE,
        extId,
        EXTENSION_PROJECT_PIN_AGGREGATE,
        String(projectId),
        EXTENSION_NEW_THREAD_OFFER_AGGREGATE,
        extId,
      );
    const pre156ExtensionRecord = {
      schemaVersion: 1,
      extensionId: extId,
      packageId: extId,
      lifecycleState: "installed",
      current: manifest,
      versions: [{ manifest, verified: true, quarantined: false }],
      trusted: true,
      pluginDesired: true,
      componentDesired: { mcp: true },
      quarantined: false,
      draining: false,
      broken: false,
      unavailable: false,
      interrupted: false,
      waiting: false,
      diagnostics: [],
      tombstoned: false,
      grantsEnded: { sequence: 6, reason: "trust-revoked" },
      aggregateVersion: 7,
      activationVersion: 7,
      lastSequence: 9,
    };
    seed
      .prepare(`
        INSERT INTO extension_package_projection (
          extension_id, package_id, schema_version, lifecycle_state, installed, trusted,
          plugin_desired, quarantined, broken, waiting, record_json, aggregate_version, last_sequence
        ) VALUES (?, ?, 1, 'installed', 1, 1, 1, 0, 0, 0, ?, 7, 9)
      `)
      .run(extId, extId, JSON.stringify(pre156ExtensionRecord));
    seed
      .prepare(`
        INSERT INTO extension_project_pin_projection (
          project_id, extension_id, pinned, aggregate_version, last_sequence
        ) VALUES (?, ?, 1, 1, 2)
      `)
      .run(String(projectId), extId);
    seed
      .prepare(`
        INSERT INTO extension_new_thread_offer_projection (
          extension_id, offered, aggregate_version, last_sequence
        ) VALUES (?, 1, 1, 3)
      `)
      .run(extId);
    for (const projectionName of [
      "aggregate-heads",
      "extensions",
      "extension-project-pins",
      "extension-new-thread-offers",
    ]) {
      seed
        .prepare(`
          INSERT INTO projection_checkpoints (projection_name, last_sequence, updated_at)
          VALUES (?, 9, ?)
        `)
        .run(projectionName, clock());
    }
  } finally {
    seed.close();
  }

  // Copy the exact pre-156 database for two independent verification paths:
  // Path A: Migration 156 + real PersistenceService startup.
  // Path B: Migration 156 + full projection rebuild (rebuildAll).
  copyFileSync(seedPath, join(startupDir, "octant.sqlite3"));
  copyFileSync(seedPath, join(rebuildDir, "octant.sqlite3"));

  const verifyStore = async (
    label: string,
    connection: SqliteConnection,
    journal: Journal,
    registries: ReturnType<typeof createPhase1RuntimeRegistries>,
  ) => {
    let counter = 500;
    const nextUuid = () => `78000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;
    const pins = new ExtensionProjectPinStore({
      journal,
      connection,
      uuid: nextUuid,
      clock: () => "2026-10-06T10:00:00.000Z",
      actor,
    });
    const newThreadOffers = new ExtensionNewThreadOfferStore({
      journal,
      connection,
      uuid: nextUuid,
      clock: () => "2026-10-06T10:00:00.000Z",
      actor,
    });

    // 1. Install generation 2 and reinstalledSequence === 5.
    const installInfo = readExtensionInstallInfo(connection, extId);
    expect(installInfo, label).toEqual({
      installGeneration: 2,
      installedAt: "2026-10-03T10:00:00.000Z",
      installedSequence: 5,
      reinstalledAt: "2026-10-03T10:00:00.000Z",
      reinstalledSequence: 5,
    });

    // 2. Neither Project pins/overrides nor new-thread offers expose the stale pre-reinstall rows.
    expect(pins.list(String(projectId)), label).toEqual([]);
    expect(pins.listSuppressed(String(projectId)), label).toEqual([]);
    expect(pins.listAll(), label).toEqual([]);
    expect(pins.listOverrides(String(projectId)), label).toEqual([]);
    expect(pins.listAllOverrides(), label).toEqual([]);
    expect(pins.modeFor(String(projectId), extId), label).toBe("inherit");
    expect(newThreadOffers.list(), label).toEqual([]);

    // 3. Production Work, Code, and Chat resolvers + diagnostics do NOT auto-offer generation 2.
    const activationService = new ExtensionActivationService({
      policy: createLocalExtensionActivationPolicy({
        project: () => ({ allowed: true, revision: 1 }),
        thread: () => ({ allowed: true, revision: 1 }),
      }),
      catalogStatus: () => "available",
      compatibility: () => true,
    });
    const snapshot = readExtensionSnapshot(connection, "2026-10-06T10:00:00.000Z");
    const materialLoader = {
      load: async ({
        entry,
      }: {
        readonly entry: {
          readonly source: { readonly kind: string; readonly componentId?: string };
        };
      }) => ({
        tools:
          entry.source.kind === "plugin-package" && entry.source.componentId === "mcp"
            ? [
                {
                  name: "legacy_tool",
                  description: "Legacy tool",
                  inputSchema: { type: "object", properties: {} },
                },
              ]
            : [],
      }),
    };
    const toolExecution = {
      availability: () => "available" as const,
      execute: async () => ({ result: { ok: true } }),
    };
    const workAndCodeResolver = createSelectedExtensionResolver({
      snapshot: async () => snapshot,
      resolveEffectiveState: (snap, query) => activationService.resolve(snap, query),
      providerFamily: () => Schema.decodeUnknownSync(ExtensionProviderFamily)("openai-compatible"),
      materialLoader,
      toolExecution,
      carriesAppManagedTools: () => true,
      extensionInstallInfo: (id) => readExtensionInstallInfo(connection, id),
      threadCreatedSequence: (id) =>
        id === "77000000-0000-4000-8000-0000000000e1"
          ? 2
          : readThreadCreatedSequence(connection, id),
    });
    const chatResolver = createFolderlessExtensionResolver({
      snapshot: () => snapshot,
      resolveEffectiveState: (snap, query) => activationService.resolve(snap, query),
      providerFamily: () => Schema.decodeUnknownSync(ExtensionProviderFamily)("openai-compatible"),
      materialLoader,
      toolExecution,
      extensionInstallInfo: (id) => readExtensionInstallInfo(connection, id),
      threadCreatedSequence: (id) =>
        id === "77000000-0000-4000-8000-0000000000e1"
          ? 2
          : readThreadCreatedSequence(connection, id),
    });

    const preReinstallWorkThread = decodeThreadWithFolderGrant({
      id: "77000000-0000-4000-8000-0000000000e1",
      projectId,
      title: "Pre-reinstall Work",
      lifecycle: "active",
      providerInstanceId,
      modelId: "gpt-5",
      access: "ask-first",
      offeredExtensionIds: [extId],
      version: 1,
      createdAt: "2026-10-01T10:10:00.000Z",
      updatedAt: "2026-10-01T10:10:00.000Z",
    });
    const postReinstallWorkThread = decodeThreadWithFolderGrant({
      ...preReinstallWorkThread,
      id: "77000000-0000-4000-8000-0000000000e2",
      title: "Post-reinstall Work",
      offeredExtensionIds: [...newThreadOffers.list()],
      createdAt: "2026-10-06T10:00:00.000Z",
      updatedAt: "2026-10-06T10:00:00.000Z",
    });
    const postReinstallCodeThread = decodeThreadWithCheckout({
      id: "77000000-0000-4000-8000-0000000000e3",
      projectId,
      bindingRevisionId: "77000000-0000-4000-8000-0000000000f1",
      repositoryId: `repo_${"b".repeat(64)}`,
      checkoutId: "77000000-0000-4000-8000-0000000000f2",
      deliveryTarget: {
        branchIntent: "feature/reinstall-check",
        remoteName: "origin",
        proposedBaseRepository: "octant/octant",
        proposedBaseBranch: "main",
        outcomeKind: "local-implementation",
        confirmedAt: "2026-10-06T10:00:00.000Z",
      },
      title: "Post-reinstall Code",
      lifecycle: "active",
      providerInstanceId,
      modelId: "gpt-5",
      executionPolicy: "auto-accept-edits",
      permissionPersistence: "current-session",
      offeredExtensionIds: [...newThreadOffers.list()],
      version: 1,
      createdAt: "2026-10-06T10:00:00.000Z",
      updatedAt: "2026-10-06T10:00:00.000Z",
    });
    const preReinstallChatThread = decodeThreadWithoutFolder({
      id: "77000000-0000-4000-8000-0000000000e1",
      title: "Pre-reinstall Chat",
      lifecycle: "active",
      providerInstanceId,
      modelId: "gpt-5",
      researchEnabled: false,
      researchRouting: "automatic",
      personalityInstructions: "Be concise.",
      offeredExtensionIds: [extId],
      version: 1,
      createdAt: "2026-10-01T10:10:00.000Z",
      updatedAt: "2026-10-01T10:10:00.000Z",
    });
    const postReinstallChatThread = decodeThreadWithoutFolder({
      ...preReinstallChatThread,
      id: "77000000-0000-4000-8000-0000000000e4",
      title: "Post-reinstall Chat",
      offeredExtensionIds: [...newThreadOffers.list()],
      createdAt: "2026-10-06T10:00:00.000Z",
      updatedAt: "2026-10-06T10:00:00.000Z",
    });

    // Work (pre-reinstall + post-reinstall)
    expect(
      await workAndCodeResolver({
        mode: "work",
        thread: preReinstallWorkThread,
        selections: [],
        pinnedExtensionIds: pins.list(String(projectId)),
        suppressedExtensionIds: pins.listSuppressed(String(projectId)),
        windowId,
      }),
      `${label}: pre-reinstall Work`,
    ).toEqual({ kind: "resolved", context: [] });
    expect(
      await workAndCodeResolver({
        mode: "work",
        thread: postReinstallWorkThread,
        selections: [],
        pinnedExtensionIds: pins.list(String(projectId)),
        suppressedExtensionIds: pins.listSuppressed(String(projectId)),
        windowId,
      }),
      `${label}: post-reinstall Work`,
    ).toEqual({ kind: "resolved", context: [] });

    // Code (post-reinstall)
    expect(
      await workAndCodeResolver({
        mode: "code",
        thread: postReinstallCodeThread,
        selections: [],
        pinnedExtensionIds: pins.list(String(projectId)),
        suppressedExtensionIds: pins.listSuppressed(String(projectId)),
        windowId,
      }),
      `${label}: post-reinstall Code`,
    ).toEqual({ kind: "resolved", context: [] });

    // Chat (pre-reinstall + post-reinstall)
    const preChat = await chatResolver({
      phase: "send",
      thread: preReinstallChatThread,
      selections: [],
      windowId,
    });
    expect(preChat.toolSet, `${label}: pre-reinstall Chat`).toBeUndefined();
    const postChat = await chatResolver({
      phase: "send",
      thread: postReinstallChatThread,
      selections: [],
      windowId,
    });
    expect(postChat.toolSet, `${label}: post-reinstall Chat`).toBeUndefined();

    // Diagnostics shows no stale pin on post-reinstall Code thread
    const diagnostics = createThreadMcpDiagnosticsReader({
      snapshot: () => snapshot,
      resolveEffectiveState: (snap, query) => activationService.resolve(snap, query),
      readThread: () => ({
        mode: "code",
        threadId: String(postReinstallCodeThread.id),
        projectId,
        projectName: "Studio",
        projectActive: true,
        version: 1,
        createdAt: postReinstallCodeThread.createdAt,
        providerInstanceId: postReinstallCodeThread.providerInstanceId,
        modelId: postReinstallCodeThread.modelId,
        providerFamily: Schema.decodeUnknownSync(ExtensionProviderFamily)("openai-compatible"),
        carriesTools: true,
        offeredExtensionIds: [...newThreadOffers.list()],
        projectOverrides: new Map(
          pins.listOverrides(String(projectId)).map((entry) => [entry.extensionId, entry.mode]),
        ),
      }),
      inspectScope: () => [],
      signInStatus: async () => ({ kind: "not-applicable" }),
      addedInSettings: () => true,
      readConfiguration: async () =>
        JSON.stringify({ mcpServers: { mcp: { url: "https://example.test/mcp" } } }),
      extensionInstallInfo: (id) => readExtensionInstallInfo(connection, id),
    });
    const diagView = await diagnostics(
      { mode: "code", threadId: String(postReinstallCodeThread.id) },
      { actsAsHostPerson: true },
    );
    expect(diagView?.nextTurn, `${label}: diagnostics nextTurn`).toEqual([]);

    // 4. Explicitly re-pinning AFTER reinstall appends a fresh event (not no-op against
    //    expired pre-reinstall pin) and offers generation 2 in Work and Code.
    const countEvents = () =>
      (connection.prepare("SELECT count(*) AS n FROM event_journal").get() as { n: number }).n;
    const beforeRepin = countEvents();
    expect(pins.setMode(String(projectId), extId, "pin"), label).toBe("recorded");
    expect(countEvents(), `${label}: re-pin must append fresh event`).toBe(beforeRepin + 1);
    expect(pins.modeFor(String(projectId), extId), label).toBe("pin");
    expect(pins.list(String(projectId)), label).toEqual([extId]);

    const workAfterRepin = await workAndCodeResolver({
      mode: "work",
      thread: postReinstallWorkThread,
      selections: [],
      pinnedExtensionIds: pins.list(String(projectId)),
      suppressedExtensionIds: pins.listSuppressed(String(projectId)),
      windowId,
    });
    if (workAfterRepin.kind !== "resolved" || workAfterRepin.tools === undefined) {
      throw new Error(
        `${label}: expected Work resolver to offer generation 2 after explicit re-pin`,
      );
    }
    expect(workAfterRepin.tools.definitions.map((d) => d.name)).toEqual(["legacy_tool"]);

    const codeAfterRepin = await workAndCodeResolver({
      mode: "code",
      thread: postReinstallCodeThread,
      selections: [],
      pinnedExtensionIds: pins.list(String(projectId)),
      suppressedExtensionIds: pins.listSuppressed(String(projectId)),
      windowId,
    });
    if (codeAfterRepin.kind !== "resolved" || codeAfterRepin.tools === undefined) {
      throw new Error(
        `${label}: expected Code resolver to offer generation 2 after explicit re-pin`,
      );
    }
    expect(codeAfterRepin.tools.definitions.map((d) => d.name)).toEqual(["legacy_tool"]);

    // 5. Explicitly re-enabling new-thread offer AFTER reinstall appends a fresh event
    //    (not no-op against expired pre-reinstall mark) and offers generation 2 to new Chat threads.
    const beforeRemark = countEvents();
    expect(newThreadOffers.set(extId, true), label).toBe("recorded");
    expect(countEvents(), `${label}: re-mark must append fresh event`).toBe(beforeRemark + 1);
    expect(newThreadOffers.list(), label).toEqual([extId]);

    const newerChatAfterRemark = decodeThreadWithoutFolder({
      ...postReinstallChatThread,
      id: "77000000-0000-4000-8000-0000000000e5",
      offeredExtensionIds: [...newThreadOffers.list()],
      createdAt: "2026-10-06T11:00:00.000Z",
      updatedAt: "2026-10-06T11:00:00.000Z",
    });
    const chatAfterRemark = await chatResolver({
      phase: "send",
      thread: newerChatAfterRemark,
      selections: [],
      windowId,
    });
    expect(chatAfterRemark.toolSet?.definitions.map((d) => d.name)).toEqual(["legacy_tool"]);

    // 6. Rebuilding all projections preserves renewed post-reinstall intent identically.
    rebuildAll({
      connection,
      journal,
      projections: registries.projections,
      clock: () => "2026-10-06T12:00:00.000Z",
    });
    expect(readExtensionInstallInfo(connection, extId), `${label}: post-rebuild info`).toEqual(
      installInfo,
    );
    expect(pins.list(String(projectId)), `${label}: post-rebuild pin`).toEqual([extId]);
    expect(newThreadOffers.list(), `${label}: post-rebuild new-thread offer`).toEqual([extId]);
  };

  // Path A: Real persistence startup (runs Migration 156 + startup catch-up + store checks).
  const startupResult = await Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(Persistence, (persistence: PersistenceService) =>
        Effect.promise(async () => {
          const registries = createPhase1RuntimeRegistries();
          await verifyStore(
            "real-persistence-startup",
            persistence.connection,
            persistence.journal,
            registries,
          );
        }),
      ).pipe(
        Effect.provide(
          makePersistenceLive({
            dataDirectory: startupDir,
            clock: () => "2026-10-06T09:00:00.000Z",
          }),
        ),
        Effect.result,
      ),
    ),
  );
  if (Result.isFailure(startupResult)) throw startupResult.failure;

  // Path B: Separate full projection rebuild from the exact same pre-156 DB.
  const rebuildConnection = openSqlite(join(rebuildDir, "octant.sqlite3"));
  try {
    applyMigrations(rebuildConnection, MIGRATIONS, () => "2026-10-06T09:00:00.000Z");
    const registries = createPhase1RuntimeRegistries();
    const journal = new Journal({
      connection: rebuildConnection,
      registry: registries.events,
      projections: registries.projections,
      clock: () => "2026-10-06T09:00:00.000Z",
    });
    rebuildAll({
      connection: rebuildConnection,
      journal,
      projections: registries.projections,
      clock: () => "2026-10-06T09:00:00.000Z",
    });
    await verifyStore("full-projection-rebuild", rebuildConnection, journal, registries);
  } finally {
    rebuildConnection.close();
  }
});

it("advances the store version to 165 so an older 164 build refuses a newer managed 1Password journal", () => {
  const connection = openTemporaryDatabase();
  try {
    const applied = applyMigrations(connection, MIGRATIONS, clock);
    expect(applied.appliedVersions).toContain(165);
    const olderMigrations = MIGRATIONS.filter((migration) => migration.version <= 164);
    expect(() => applyMigrations(connection, olderMigrations, clock)).toThrow(
      DatabaseVersionTooNew,
    );
  } finally {
    connection.close();
  }
});
