import { THREAD_RECORD_MIGRATION_SQL } from "./threadRecordMigration";
import { THREAD_MESSAGE_QUEUE_SQL } from "../messageQueue/threadMessageQueuePersistence";
import { createHash } from "node:crypto";
import {
  DatabaseVersionTooNew,
  MigrationChecksumMismatch,
  MigrationFailed,
  MigrationHistoryMismatch,
} from "./migrationErrors";
import type { SqliteConnection } from "./sqlitePort";
import { THREAD_STORAGE_MIGRATION_SQL } from "./threadStorageMigration";

export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
}

export interface MigrationStatus {
  readonly currentVersion: number;
  readonly appliedVersions: ReadonlyArray<number>;
}

const INITIAL_EVENT_STORE_SQL = `
CREATE TABLE event_journal (
  global_sequence INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL UNIQUE CHECK(length(trim(event_id)) > 0),
  aggregate_type TEXT NOT NULL CHECK(length(trim(aggregate_type)) > 0),
  aggregate_id TEXT NOT NULL CHECK(length(trim(aggregate_id)) > 0),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  event_name TEXT NOT NULL CHECK(length(trim(event_name)) > 0),
  event_version INTEGER NOT NULL CHECK(event_version > 0),
  correlation_id TEXT NOT NULL CHECK(length(trim(correlation_id)) > 0),
  causation_id TEXT CHECK(causation_id IS NULL OR length(trim(causation_id)) > 0),
  actor_kind TEXT NOT NULL CHECK(length(trim(actor_kind)) > 0),
  actor_id TEXT NOT NULL CHECK(length(trim(actor_id)) > 0),
  occurred_at TEXT NOT NULL,
  payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
  UNIQUE (aggregate_type, aggregate_id, aggregate_version)
) STRICT;

CREATE TABLE aggregate_heads (
  aggregate_type TEXT NOT NULL CHECK(length(trim(aggregate_type)) > 0),
  aggregate_id TEXT NOT NULL CHECK(length(trim(aggregate_id)) > 0),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  last_sequence INTEGER NOT NULL,
  PRIMARY KEY (aggregate_type, aggregate_id),
  FOREIGN KEY (last_sequence) REFERENCES event_journal(global_sequence)
) STRICT;

CREATE TABLE projection_checkpoints (
  projection_name TEXT PRIMARY KEY CHECK(length(trim(projection_name)) > 0),
  last_sequence INTEGER NOT NULL CHECK(last_sequence >= 0),
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE event_quarantine (
  projection_name TEXT NOT NULL CHECK(length(trim(projection_name)) > 0),
  global_sequence INTEGER NOT NULL,
  event_id TEXT NOT NULL CHECK(length(trim(event_id)) > 0),
  reason TEXT NOT NULL CHECK(length(trim(reason)) > 0),
  observed_at TEXT NOT NULL,
  PRIMARY KEY (projection_name, global_sequence),
  FOREIGN KEY (global_sequence) REFERENCES event_journal(global_sequence)
) STRICT;
`;

const SHELL_PROJECTIONS_SQL = `
CREATE TABLE shell_settings_projection (
  projection_key TEXT PRIMARY KEY CHECK(projection_key = 'shell-settings'),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  settings_json TEXT NOT NULL CHECK(json_valid(settings_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0)
) STRICT;

CREATE TABLE window_workspace_projection (
  window_id TEXT PRIMARY KEY CHECK(length(trim(window_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  workspace_json TEXT NOT NULL CHECK(json_valid(workspace_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0)
) STRICT;
`;

const THEME_PROJECTIONS_SQL = `
CREATE TABLE theme_settings_projection (
  projection_key TEXT PRIMARY KEY CHECK(projection_key = 'theme-settings'),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  settings_json TEXT NOT NULL CHECK(json_valid(settings_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0)
) STRICT;
`;

const PROJECT_PROJECTIONS_SQL = `
CREATE TABLE project_projection (
  project_id TEXT PRIMARY KEY CHECK(length(trim(project_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  project_type TEXT NOT NULL CHECK(project_type IN ('chat', 'work', 'code')),
  lifecycle TEXT NOT NULL CHECK(lifecycle IN ('active', 'archived')),
  pinned INTEGER NOT NULL CHECK(pinned IN (0, 1)),
  project_json TEXT NOT NULL CHECK(json_valid(project_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0)
) STRICT;

CREATE INDEX project_projection_mode_idx
  ON project_projection(project_type);
CREATE INDEX project_projection_lifecycle_idx
  ON project_projection(lifecycle);
CREATE INDEX project_projection_pin_idx
  ON project_projection(pinned);

CREATE TABLE project_memory_projection (
  project_id TEXT NOT NULL CHECK(length(trim(project_id)) > 0),
  entry_id TEXT NOT NULL CHECK(length(trim(entry_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  status TEXT NOT NULL CHECK(status IN ('active', 'superseded', 'retracted')),
  memory_kind TEXT NOT NULL CHECK(memory_kind IN ('decision', 'fact', 'preference', 'summary', 'outcome')),
  entry_json TEXT NOT NULL CHECK(json_valid(entry_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  PRIMARY KEY (project_id, entry_id)
) STRICT;
`;

const PROVIDER_PROJECTIONS_SQL = `
CREATE TABLE provider_instance_projection (
  instance_id TEXT PRIMARY KEY CHECK(length(trim(instance_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  driver_kind TEXT NOT NULL CHECK(driver_kind IN (
    'codex', 'claude', 'cursor', 'opencode', 'kilo', 'pi', 'devin',
    'mistral-vibe', 'ollama', 'openai-compatible'
  )),
  enabled INTEGER NOT NULL CHECK(enabled IN (0, 1)),
  instance_json TEXT NOT NULL CHECK(json_valid(instance_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0)
) STRICT;

CREATE INDEX provider_instance_projection_driver_idx
  ON provider_instance_projection(driver_kind);
CREATE INDEX provider_instance_projection_enabled_idx
  ON provider_instance_projection(enabled);

CREATE TABLE provider_defaults_projection (
  projection_key TEXT PRIMARY KEY CHECK(projection_key = 'provider-defaults'),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  defaults_json TEXT NOT NULL CHECK(json_valid(defaults_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0)
) STRICT;
`;

const ADD_KIMI_PROVIDER_PROJECTION_SQL = `
DROP INDEX provider_instance_projection_driver_idx;
DROP INDEX provider_instance_projection_enabled_idx;

ALTER TABLE provider_instance_projection RENAME TO provider_instance_projection_v4;

CREATE TABLE provider_instance_projection (
  instance_id TEXT PRIMARY KEY CHECK(length(trim(instance_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  driver_kind TEXT NOT NULL CHECK(driver_kind IN (
    'codex', 'claude', 'cursor', 'opencode', 'kilo', 'pi', 'devin',
    'mistral-vibe', 'ollama', 'openai-compatible', 'kimi-code'
  )),
  enabled INTEGER NOT NULL CHECK(enabled IN (0, 1)),
  instance_json TEXT NOT NULL CHECK(json_valid(instance_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0)
) STRICT;

INSERT INTO provider_instance_projection (
  instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
)
SELECT instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
FROM provider_instance_projection_v4;

DROP TABLE provider_instance_projection_v4;

CREATE INDEX provider_instance_projection_driver_idx
  ON provider_instance_projection(driver_kind);
CREATE INDEX provider_instance_projection_enabled_idx
  ON provider_instance_projection(enabled);
`;

const ADD_ANTHROPIC_PROVIDER_PROJECTION_SQL = `
DROP INDEX provider_instance_projection_driver_idx;
DROP INDEX provider_instance_projection_enabled_idx;

ALTER TABLE provider_instance_projection RENAME TO provider_instance_projection_v10;

CREATE TABLE provider_instance_projection (
  instance_id TEXT PRIMARY KEY CHECK(length(trim(instance_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  driver_kind TEXT NOT NULL CHECK(driver_kind IN (
    'codex', 'claude', 'cursor', 'opencode', 'kilo', 'pi', 'devin',
    'mistral-vibe', 'ollama', 'openai-compatible', 'kimi-code', 'anthropic-compatible'
  )),
  enabled INTEGER NOT NULL CHECK(enabled IN (0, 1)),
  instance_json TEXT NOT NULL CHECK(json_valid(instance_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0)
) STRICT;

INSERT INTO provider_instance_projection (
  instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
)
SELECT instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
FROM provider_instance_projection_v10;

DROP TABLE provider_instance_projection_v10;

CREATE INDEX provider_instance_projection_driver_idx
  ON provider_instance_projection(driver_kind);
CREATE INDEX provider_instance_projection_enabled_idx
  ON provider_instance_projection(enabled);
`;

const ADD_AZURE_FOUNDRY_PROVIDER_PROJECTION_SQL = `
DROP INDEX provider_instance_projection_driver_idx;
DROP INDEX provider_instance_projection_enabled_idx;

ALTER TABLE provider_instance_projection RENAME TO provider_instance_projection_v11;

CREATE TABLE provider_instance_projection (
  instance_id TEXT PRIMARY KEY CHECK(length(trim(instance_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  driver_kind TEXT NOT NULL CHECK(driver_kind IN (
    'codex', 'claude', 'cursor', 'opencode', 'kilo', 'pi', 'devin',
    'mistral-vibe', 'ollama', 'openai-compatible', 'kimi-code', 'anthropic-compatible',
    'azure-foundry'
  )),
  enabled INTEGER NOT NULL CHECK(enabled IN (0, 1)),
  instance_json TEXT NOT NULL CHECK(json_valid(instance_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0)
) STRICT;

INSERT INTO provider_instance_projection (
  instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
)
SELECT instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
FROM provider_instance_projection_v11;

DROP TABLE provider_instance_projection_v11;

CREATE INDEX provider_instance_projection_driver_idx
  ON provider_instance_projection(driver_kind);
CREATE INDEX provider_instance_projection_enabled_idx
  ON provider_instance_projection(enabled);
`;

const ADD_OH_MY_PI_PROVIDER_PROJECTION_SQL = `
DROP INDEX provider_instance_projection_driver_idx;
DROP INDEX provider_instance_projection_enabled_idx;

ALTER TABLE provider_instance_projection RENAME TO provider_instance_projection_v30;

CREATE TABLE provider_instance_projection (
  instance_id TEXT PRIMARY KEY CHECK(length(trim(instance_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  driver_kind TEXT NOT NULL CHECK(driver_kind IN (
    'codex', 'claude', 'cursor', 'opencode', 'kilo', 'pi', 'oh-my-pi', 'devin',
    'mistral-vibe', 'ollama', 'openai-compatible', 'kimi-code', 'anthropic-compatible',
    'azure-foundry'
  )),
  enabled INTEGER NOT NULL CHECK(enabled IN (0, 1)),
  instance_json TEXT NOT NULL CHECK(json_valid(instance_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0)
) STRICT;

INSERT INTO provider_instance_projection (
  instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
)
SELECT instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
FROM provider_instance_projection_v30;

DROP TABLE provider_instance_projection_v30;

CREATE INDEX provider_instance_projection_driver_idx
  ON provider_instance_projection(driver_kind);
CREATE INDEX provider_instance_projection_enabled_idx
  ON provider_instance_projection(enabled);
`;

const ADD_GROK_PROVIDER_PROJECTION_SQL = `
DROP INDEX provider_instance_projection_driver_idx;
DROP INDEX provider_instance_projection_enabled_idx;

ALTER TABLE provider_instance_projection RENAME TO provider_instance_projection_v44;

CREATE TABLE provider_instance_projection (
  instance_id TEXT PRIMARY KEY CHECK(length(trim(instance_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  driver_kind TEXT NOT NULL CHECK(driver_kind IN (
    'codex', 'claude', 'cursor', 'opencode', 'kilo', 'pi', 'oh-my-pi', 'devin',
    'mistral-vibe', 'ollama', 'openai-compatible', 'kimi-code', 'anthropic-compatible',
    'azure-foundry', 'grok'
  )),
  enabled INTEGER NOT NULL CHECK(enabled IN (0, 1)),
  instance_json TEXT NOT NULL CHECK(json_valid(instance_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0)
) STRICT;

INSERT INTO provider_instance_projection (
  instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
)
SELECT instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
FROM provider_instance_projection_v44;

DROP TABLE provider_instance_projection_v44;

CREATE INDEX provider_instance_projection_driver_idx
  ON provider_instance_projection(driver_kind);
CREATE INDEX provider_instance_projection_enabled_idx
  ON provider_instance_projection(enabled);
`;

const ADD_GOOSE_GLM_PROVIDER_PROJECTION_SQL = `
DROP INDEX provider_instance_projection_driver_idx;
DROP INDEX provider_instance_projection_enabled_idx;

ALTER TABLE provider_instance_projection RENAME TO provider_instance_projection_v55;

CREATE TABLE provider_instance_projection (
  instance_id TEXT PRIMARY KEY CHECK(length(trim(instance_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  driver_kind TEXT NOT NULL CHECK(driver_kind IN (
    'codex', 'claude', 'cursor', 'opencode', 'kilo', 'pi', 'oh-my-pi', 'devin',
    'mistral-vibe', 'ollama', 'openai-compatible', 'kimi-code', 'anthropic-compatible',
    'azure-foundry', 'grok', 'goose', 'glm'
  )),
  enabled INTEGER NOT NULL CHECK(enabled IN (0, 1)),
  instance_json TEXT NOT NULL CHECK(json_valid(instance_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0)
) STRICT;

INSERT INTO provider_instance_projection (
  instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
)
SELECT instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
FROM provider_instance_projection_v55;

DROP TABLE provider_instance_projection_v55;

CREATE INDEX provider_instance_projection_driver_idx
  ON provider_instance_projection(driver_kind);
CREATE INDEX provider_instance_projection_enabled_idx
  ON provider_instance_projection(enabled);
`;

const ADD_GEMINI_COPILOT_CLINE_QWEN_PROVIDER_PROJECTION_SQL = `
DROP INDEX provider_instance_projection_driver_idx;
DROP INDEX provider_instance_projection_enabled_idx;

ALTER TABLE provider_instance_projection RENAME TO provider_instance_projection_v56;

CREATE TABLE provider_instance_projection (
  instance_id TEXT PRIMARY KEY CHECK(length(trim(instance_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  driver_kind TEXT NOT NULL CHECK(driver_kind IN (
    'codex', 'claude', 'cursor', 'opencode', 'kilo', 'pi', 'oh-my-pi', 'devin',
    'mistral-vibe', 'ollama', 'openai-compatible', 'kimi-code', 'anthropic-compatible',
    'azure-foundry', 'grok', 'goose', 'glm', 'gemini', 'copilot', 'cline', 'qwen'
  )),
  enabled INTEGER NOT NULL CHECK(enabled IN (0, 1)),
  instance_json TEXT NOT NULL CHECK(json_valid(instance_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0)
) STRICT;

INSERT INTO provider_instance_projection (
  instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
)
SELECT instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
FROM provider_instance_projection_v56;

DROP TABLE provider_instance_projection_v56;

CREATE INDEX provider_instance_projection_driver_idx
  ON provider_instance_projection(driver_kind);
CREATE INDEX provider_instance_projection_enabled_idx
  ON provider_instance_projection(enabled);
`;

const ZEN_PROJECTION_SQL = `
CREATE TABLE zen_space_projection (
  space_id TEXT PRIMARY KEY CHECK(length(trim(space_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  space_json TEXT NOT NULL CHECK(json_valid(space_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;
`;

const THREAD_CHECKPOINT_PROJECTION_SQL = `
CREATE TABLE thread_checkpoint_projection (
  checkpoint_id TEXT PRIMARY KEY CHECK(length(trim(checkpoint_id)) > 0),
  thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
  mode TEXT NOT NULL CHECK(mode IN ('chat', 'code')),
  lifecycle TEXT NOT NULL CHECK(lifecycle IN ('marked', 'forgotten')),
  checkpoint_json TEXT NOT NULL CHECK(json_valid(checkpoint_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;
CREATE INDEX thread_checkpoint_thread_idx
  ON thread_checkpoint_projection (thread_id, last_sequence);
`;

const PROJECT_TERMINAL_PROJECTION_SQL = `
CREATE TABLE project_terminal_projection (
  terminal_id TEXT PRIMARY KEY CHECK(length(trim(terminal_id)) > 0),
  project_id TEXT NOT NULL CHECK(length(trim(project_id)) > 0),
  state TEXT NOT NULL CHECK(state IN ('running', 'ended')),
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;
`;

const BROWSER_PAGE_PROJECTION_SQL = `
CREATE TABLE browser_page_projection (
  page_id TEXT PRIMARY KEY CHECK(length(trim(page_id)) > 0),
  thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
  window_id TEXT NOT NULL CHECK(length(trim(window_id)) > 0),
  mode TEXT NOT NULL CHECK(mode IN ('work', 'code')),
  profile_kind TEXT NOT NULL CHECK(profile_kind IN ('private', 'project', 'personal', 'account')),
  account_id TEXT,
  project_id TEXT NOT NULL CHECK(length(trim(project_id)) > 0),
  opened_at TEXT NOT NULL,
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;
CREATE INDEX browser_page_thread_idx ON browser_page_projection (thread_id);
`;

const REMOTE_SERVER_GRANT_PROJECTION_SQL = `
CREATE TABLE remote_server_grant_projection (
  grant_id TEXT PRIMARY KEY CHECK(length(grant_id) = 68),
  aggregate_id TEXT NOT NULL CHECK(length(trim(aggregate_id)) > 0),
  device_id TEXT NOT NULL CHECK(length(trim(device_id)) > 0),
  thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
  port INTEGER NOT NULL CHECK(port > 0 AND port <= 65535),
  state TEXT NOT NULL CHECK(state IN ('open', 'closed')),
  close_reason TEXT CHECK(close_reason IS NULL OR length(trim(close_reason)) > 0),
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;
CREATE INDEX remote_server_grant_open_idx
  ON remote_server_grant_projection(state, last_sequence);
`;

const SPEND_CEILING_PROJECTION_SQL = `
CREATE TABLE spend_ceiling_projection (
  scope_kind TEXT NOT NULL CHECK(scope_kind IN ('project', 'thread')),
  scope_key TEXT NOT NULL CHECK(length(trim(scope_key)) > 0),
  thread_type TEXT CHECK(thread_type IS NULL OR thread_type IN ('chat-thread', 'work-thread', 'code-thread')),
  window_json TEXT NOT NULL CHECK(json_valid(window_json)),
  policy_json TEXT NOT NULL CHECK(json_valid(policy_json)),
  overrun_json TEXT CHECK(overrun_json IS NULL OR json_valid(overrun_json)),
  set_at TEXT NOT NULL,
  set_by_json TEXT NOT NULL CHECK(json_valid(set_by_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
  PRIMARY KEY (scope_kind, scope_key)
) STRICT;
CREATE INDEX spend_ceiling_scope_idx
  ON spend_ceiling_projection (scope_kind, scope_key);
`;

const HOST_MEMORY_LIMITS_PROJECTION_SQL = `
CREATE TABLE host_memory_limits_projection (
  singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
  limits_json TEXT NOT NULL CHECK(json_valid(limits_json)),
  changed_at TEXT NOT NULL,
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;
`;

const THREAD_RETENTION_PROJECTION_SQL = `
CREATE TABLE thread_retention_projection (
  scope_kind TEXT NOT NULL CHECK(scope_kind IN ('host', 'project', 'thread')),
  scope_key TEXT NOT NULL CHECK(length(trim(scope_key)) > 0),
  window_json TEXT NOT NULL CHECK(json_valid(window_json)),
  updated_at TEXT NOT NULL,
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
  PRIMARY KEY (scope_kind, scope_key)
) STRICT;

CREATE TABLE thread_purge_tombstone (
  mode TEXT NOT NULL CHECK(mode IN ('chat', 'work', 'code')),
  thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
  project_id TEXT CHECK(project_id IS NULL OR length(trim(project_id)) > 0),
  purged_at TEXT NOT NULL,
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
  PRIMARY KEY (mode, thread_id)
) STRICT;
`;

const PRODUCT_FEEDBACK_PROJECTION_SQL = `
CREATE TABLE product_feedback_projection (
  note_id TEXT PRIMARY KEY CHECK(length(trim(note_id)) > 0),
  thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
  lifecycle TEXT NOT NULL CHECK(lifecycle IN ('pending', 'delivered', 'discarded')),
  note_json TEXT NOT NULL CHECK(json_valid(note_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;
CREATE INDEX product_feedback_thread_idx
  ON product_feedback_projection (thread_id, lifecycle, last_sequence);
`;

const THREAD_EXTERNAL_CONTENT_TAINT_PROJECTION_SQL = `
CREATE TABLE thread_external_content_taint_projection (
  thread_id TEXT PRIMARY KEY CHECK(length(trim(thread_id)) > 0),
  external_content_ingested INTEGER NOT NULL CHECK(external_content_ingested IN (0, 1)),
  ingested_sources_json TEXT NOT NULL CHECK(json_valid(ingested_sources_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;

CREATE TABLE thread_external_content_ingestion_projection (
  thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
  content_reference TEXT NOT NULL CHECK(length(trim(content_reference)) > 0),
  source_label TEXT NOT NULL CHECK(length(trim(source_label)) > 0),
  origin TEXT NOT NULL CHECK(origin IN ('tool-result', 'external-content', 'user', 'provider-text')),
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
  PRIMARY KEY (thread_id, content_reference)
) STRICT;
`;

const USAGE_PROJECTION_SQL = `
CREATE TABLE usage_record_projection (
  reconciliation_id TEXT PRIMARY KEY CHECK(length(trim(reconciliation_id)) > 0),
  subject_type TEXT NOT NULL CHECK(length(trim(subject_type)) > 0),
  subject_id TEXT NOT NULL CHECK(length(trim(subject_id)) > 0),
  provider_instance_id TEXT NOT NULL CHECK(length(trim(provider_instance_id)) > 0),
  model_id TEXT NOT NULL CHECK(length(trim(model_id)) > 0),
  request_shape TEXT NOT NULL CHECK(length(trim(request_shape)) > 0),
  quality TEXT NOT NULL CHECK(quality IN ('exact', 'estimated', 'reconciled', 'stale', 'unavailable')),
  input_tokens INTEGER NOT NULL CHECK(input_tokens >= 0),
  output_tokens INTEGER NOT NULL CHECK(output_tokens >= 0),
  planned_input_tokens INTEGER NOT NULL CHECK(planned_input_tokens >= 0),
  variance_tokens INTEGER NOT NULL,
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  attribution_json TEXT NOT NULL CHECK(json_valid(attribution_json)),
  observed_at TEXT NOT NULL CHECK(length(trim(observed_at)) > 0),
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;
CREATE INDEX idx_usage_record_provider ON usage_record_projection(provider_instance_id);
CREATE INDEX idx_usage_record_model ON usage_record_projection(model_id);
CREATE INDEX idx_usage_record_subject ON usage_record_projection(subject_type, subject_id);
CREATE INDEX idx_usage_record_observed ON usage_record_projection(observed_at);
CREATE INDEX idx_usage_record_quality ON usage_record_projection(quality);
`;

const PROVIDER_CATALOG_PROJECTION_SQL = `
CREATE TABLE provider_catalog_projection (
  instance_id TEXT PRIMARY KEY CHECK(length(trim(instance_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  catalog_json TEXT NOT NULL CHECK(json_valid(catalog_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0)
) STRICT;
`;

const ENVIRONMENT_PRESENTATION_PROJECTION_SQL = `
CREATE TABLE environment_presentation_projection (
  window_id TEXT PRIMARY KEY CHECK(length(trim(window_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  presentation_json TEXT NOT NULL CHECK(json_valid(presentation_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0)
) STRICT;
`;

const CONTEXT_PROJECTIONS_SQL = `
CREATE TABLE context_manifest_projection (
  manifest_id TEXT PRIMARY KEY CHECK(length(trim(manifest_id)) > 0),
  subject_type TEXT NOT NULL CHECK(length(trim(subject_type)) > 0),
  subject_id TEXT NOT NULL CHECK(length(trim(subject_id)) > 0),
  provider_instance_id TEXT NOT NULL CHECK(length(trim(provider_instance_id)) > 0),
  model_id TEXT NOT NULL CHECK(length(trim(model_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  manifest_json TEXT NOT NULL CHECK(json_valid(manifest_json)),
  created_at TEXT NOT NULL,
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;

CREATE INDEX context_manifest_subject_created_idx
  ON context_manifest_projection(subject_type, subject_id, created_at);

CREATE TABLE context_override_projection (
  manifest_id TEXT PRIMARY KEY CHECK(length(trim(manifest_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  overrides_json TEXT NOT NULL CHECK(json_valid(overrides_json)),
  occurred_at TEXT NOT NULL,
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;

CREATE TABLE context_plan_projection (
  plan_id TEXT PRIMARY KEY CHECK(length(trim(plan_id)) > 0),
  manifest_id TEXT NOT NULL CHECK(length(trim(manifest_id)) > 0),
  health TEXT NOT NULL CHECK(health IN (
    'healthy', 'watch', 'optimizing', 'action-needed', 'blocked', 'rate-limited'
  )),
  blocked INTEGER NOT NULL CHECK(blocked IN (0, 1)),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  plan_json TEXT NOT NULL CHECK(json_valid(plan_json)),
  created_at TEXT NOT NULL,
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;

CREATE INDEX context_plan_manifest_created_idx
  ON context_plan_projection(manifest_id, created_at);

CREATE TABLE context_summary_projection (
  summary_id TEXT PRIMARY KEY CHECK(length(trim(summary_id)) > 0),
  provider_instance_id TEXT NOT NULL CHECK(length(trim(provider_instance_id)) > 0),
  model_id TEXT NOT NULL CHECK(length(trim(model_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  summary_json TEXT NOT NULL CHECK(json_valid(summary_json)),
  created_at TEXT NOT NULL,
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;

CREATE TABLE context_usage_projection (
  reconciliation_id TEXT PRIMARY KEY CHECK(length(trim(reconciliation_id)) > 0),
  plan_id TEXT NOT NULL CHECK(length(trim(plan_id)) > 0),
  provider_instance_id TEXT NOT NULL CHECK(length(trim(provider_instance_id)) > 0),
  model_id TEXT NOT NULL CHECK(length(trim(model_id)) > 0),
  request_shape TEXT NOT NULL CHECK(length(trim(request_shape)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  reconciliation_json TEXT NOT NULL CHECK(json_valid(reconciliation_json)),
  observed_at TEXT NOT NULL,
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;

CREATE INDEX context_usage_plan_observed_idx
  ON context_usage_projection(plan_id, observed_at);
CREATE INDEX context_usage_provider_observed_idx
  ON context_usage_projection(provider_instance_id, observed_at);

CREATE TABLE context_capacity_projection (
  reservation_id TEXT PRIMARY KEY CHECK(length(trim(reservation_id)) > 0),
  subject_type TEXT NOT NULL CHECK(length(trim(subject_type)) > 0),
  subject_id TEXT NOT NULL CHECK(length(trim(subject_id)) > 0),
  provider_instance_id TEXT NOT NULL CHECK(length(trim(provider_instance_id)) > 0),
  model_id TEXT NOT NULL CHECK(length(trim(model_id)) > 0),
  state TEXT NOT NULL CHECK(state IN (
    'requested', 'reserved', 'running', 'reconciled', 'released', 'ambiguous'
  )),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  reservation_json TEXT NOT NULL CHECK(json_valid(reservation_json)),
  updated_at TEXT NOT NULL,
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;

CREATE INDEX context_capacity_provider_state_idx
  ON context_capacity_projection(provider_instance_id, state);
CREATE INDEX context_capacity_subject_idx
  ON context_capacity_projection(subject_type, subject_id);
`;

const FOLDERLESS_PROJECTIONS_SQL = `
CREATE TABLE chat_settings_projection (
  projection_key TEXT PRIMARY KEY CHECK(projection_key = 'chat-settings'),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  settings_json TEXT NOT NULL CHECK(json_valid(settings_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0)
) STRICT;

CREATE TABLE chat_thread_projection (
  thread_id TEXT PRIMARY KEY CHECK(length(trim(thread_id)) > 0),
  project_id TEXT CHECK(project_id IS NULL OR length(trim(project_id)) > 0),
  lifecycle TEXT NOT NULL CHECK(lifecycle IN ('active', 'archived', 'deleting', 'deleted')),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  thread_json TEXT NOT NULL CHECK(json_valid(thread_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  updated_at TEXT NOT NULL,
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;

CREATE INDEX chat_thread_lifecycle_updated_idx
  ON chat_thread_projection(lifecycle, updated_at DESC);
CREATE INDEX chat_thread_project_idx
  ON chat_thread_projection(project_id);

CREATE TABLE chat_turn_projection (
  turn_id TEXT PRIMARY KEY CHECK(length(trim(turn_id)) > 0),
  thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
  sequence INTEGER NOT NULL CHECK(sequence > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  turn_json TEXT NOT NULL CHECK(json_valid(turn_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  created_at TEXT NOT NULL,
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
  UNIQUE (thread_id, sequence),
  FOREIGN KEY (thread_id) REFERENCES chat_thread_projection(thread_id)
) STRICT;

CREATE INDEX chat_turn_thread_sequence_idx
  ON chat_turn_projection(thread_id, sequence);

CREATE TABLE chat_attempt_projection (
  attempt_id TEXT PRIMARY KEY CHECK(length(trim(attempt_id)) > 0),
  turn_id TEXT NOT NULL CHECK(length(trim(turn_id)) > 0),
  thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  attempt_json TEXT NOT NULL CHECK(json_valid(attempt_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
  FOREIGN KEY (turn_id) REFERENCES chat_turn_projection(turn_id),
  FOREIGN KEY (thread_id) REFERENCES chat_thread_projection(thread_id)
) STRICT;

CREATE INDEX chat_attempt_thread_idx
  ON chat_attempt_projection(thread_id);

CREATE TABLE chat_content_store (
  content_id TEXT PRIMARY KEY CHECK(length(trim(content_id)) > 0),
  thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
  content_role TEXT NOT NULL CHECK(content_role IN ('user', 'assistant', 'research', 'snippet')),
  body_text TEXT NOT NULL,
  digest TEXT NOT NULL CHECK(length(digest) = 64),
  byte_length INTEGER NOT NULL CHECK(byte_length >= 0)
) STRICT;

CREATE INDEX chat_content_thread_idx
  ON chat_content_store(thread_id);

CREATE TABLE chat_attachment_projection (
  attachment_id TEXT PRIMARY KEY CHECK(length(trim(attachment_id)) > 0),
  thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
  turn_id TEXT CHECK(turn_id IS NULL OR length(trim(turn_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  attachment_json TEXT NOT NULL CHECK(json_valid(attachment_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
  FOREIGN KEY (thread_id) REFERENCES chat_thread_projection(thread_id)
) STRICT;

CREATE INDEX chat_attachment_thread_idx
  ON chat_attachment_projection(thread_id);

CREATE TABLE chat_citation_projection (
  citation_id TEXT PRIMARY KEY CHECK(length(trim(citation_id)) > 0),
  thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
  turn_id TEXT NOT NULL CHECK(length(trim(turn_id)) > 0),
  attempt_id TEXT NOT NULL CHECK(length(trim(attempt_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  citation_json TEXT NOT NULL CHECK(json_valid(citation_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
  FOREIGN KEY (thread_id) REFERENCES chat_thread_projection(thread_id)
) STRICT;

CREATE INDEX chat_citation_thread_idx
  ON chat_citation_projection(thread_id);

CREATE TABLE chat_search_projection (
  thread_id TEXT PRIMARY KEY CHECK(length(trim(thread_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  search_text TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
  FOREIGN KEY (thread_id) REFERENCES chat_thread_projection(thread_id)
) STRICT;

CREATE TABLE thread_work_item_projection (
  thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
  item_id TEXT NOT NULL CHECK(length(trim(item_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  work_item_json TEXT NOT NULL CHECK(json_valid(work_item_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
  PRIMARY KEY (thread_id, item_id),
  FOREIGN KEY (thread_id) REFERENCES chat_thread_projection(thread_id)
) STRICT;

CREATE INDEX thread_work_item_thread_idx
  ON thread_work_item_projection(thread_id);

CREATE TABLE thread_follow_up_projection (
  thread_id TEXT PRIMARY KEY CHECK(length(trim(thread_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  follow_up_json TEXT NOT NULL CHECK(json_valid(follow_up_json)),
  state TEXT NOT NULL CHECK(state IN ('open', 'completed')),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
  FOREIGN KEY (thread_id) REFERENCES chat_thread_projection(thread_id)
) STRICT;

CREATE INDEX thread_follow_up_open_idx
  ON thread_follow_up_projection(state)
  WHERE state = 'open';

CREATE TABLE chat_purge_projection (
  thread_id TEXT PRIMARY KEY CHECK(length(trim(thread_id)) > 0),
  state TEXT NOT NULL CHECK(state IN ('pending', 'completed')),
  requested_at TEXT NOT NULL,
  completed_at TEXT,
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
  FOREIGN KEY (thread_id) REFERENCES chat_thread_projection(thread_id)
) STRICT;

CREATE INDEX chat_purge_pending_idx
  ON chat_purge_projection(state)
  WHERE state = 'pending';
`;

const CHECKOUT_PROJECTIONS_SQL = `
CREATE TABLE code_settings_projection (
  projection_key TEXT PRIMARY KEY CHECK(projection_key = 'code-settings'),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  settings_json TEXT NOT NULL CHECK(json_valid(settings_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;

CREATE TABLE code_thread_projection (
  thread_id TEXT PRIMARY KEY CHECK(length(trim(thread_id)) > 0),
  project_id TEXT NOT NULL CHECK(length(trim(project_id)) > 0),
  checkout_id TEXT NOT NULL CHECK(length(trim(checkout_id)) > 0),
  lifecycle TEXT NOT NULL CHECK(lifecycle IN ('active', 'archived', 'waiting', 'interrupted')),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  thread_json TEXT NOT NULL CHECK(json_valid(thread_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  updated_at TEXT NOT NULL,
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;

CREATE INDEX code_thread_project_idx ON code_thread_projection(project_id);
CREATE INDEX code_thread_lifecycle_updated_idx
  ON code_thread_projection(lifecycle, updated_at DESC);

CREATE TABLE code_checkout_projection (
  checkout_id TEXT PRIMARY KEY CHECK(length(trim(checkout_id)) > 0),
  repository_id TEXT NOT NULL CHECK(
    length(repository_id) = 69 AND
    substr(repository_id, 1, 5) = 'repo_' AND
    substr(repository_id, 6) NOT GLOB '*[^a-f0-9]*'
  ),
  availability TEXT NOT NULL CHECK(availability IN ('available', 'unavailable', 'waiting')),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  checkout_json TEXT NOT NULL CHECK(json_valid(checkout_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  observed_at TEXT NOT NULL,
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;

CREATE INDEX code_checkout_repository_idx ON code_checkout_projection(repository_id);
CREATE INDEX code_checkout_availability_idx ON code_checkout_projection(availability);

CREATE TABLE code_file_projection (
  file_id TEXT PRIMARY KEY CHECK(length(trim(file_id)) > 0),
  thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
  checkout_id TEXT NOT NULL CHECK(length(trim(checkout_id)) > 0),
  content_id TEXT CHECK(content_id IS NULL OR length(trim(content_id)) > 0),
  digest TEXT NOT NULL CHECK(length(digest) = 64 AND digest NOT GLOB '*[^a-f0-9]*'),
  byte_length INTEGER NOT NULL CHECK(byte_length >= 0),
  state TEXT NOT NULL CHECK(state IN (
    'available', 'read-only', 'saving', 'completed', 'conflict',
    'interrupted', 'failed', 'deleted', 'rescan-required'
  )),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  file_json TEXT NOT NULL CHECK(json_valid(file_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  updated_at TEXT NOT NULL,
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;

CREATE INDEX code_file_thread_state_idx ON code_file_projection(thread_id, state);
CREATE INDEX code_file_checkout_idx ON code_file_projection(checkout_id);

CREATE TABLE code_runtime_projection (
  runtime_work_id TEXT PRIMARY KEY CHECK(length(trim(runtime_work_id)) > 0),
  thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
  work_kind TEXT NOT NULL CHECK(work_kind IN (
    'provider-turn', 'file', 'terminal', 'test', 'git', 'delivery', 'review'
  )),
  state TEXT NOT NULL CHECK(state IN (
    'running', 'ambiguous', 'waiting', 'interrupted', 'completed', 'failed'
  )),
  evidence_content_id TEXT CHECK(
    evidence_content_id IS NULL OR length(trim(evidence_content_id)) > 0
  ),
  digest TEXT CHECK(
    digest IS NULL OR (length(digest) = 64 AND digest NOT GLOB '*[^a-f0-9]*')
  ),
  byte_length INTEGER CHECK(byte_length IS NULL OR byte_length >= 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  work_json TEXT NOT NULL CHECK(json_valid(work_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  updated_at TEXT NOT NULL,
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
  CHECK((digest IS NULL) = (byte_length IS NULL))
) STRICT;

CREATE INDEX code_runtime_thread_state_idx ON code_runtime_projection(thread_id, state);
`;

const CODE_REVIEW_PROJECTION_SQL = `
CREATE TABLE code_review_projection (
  finding_id TEXT PRIMARY KEY CHECK(length(trim(finding_id)) > 0),
  thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
  checkout_id TEXT NOT NULL CHECK(length(trim(checkout_id)) > 0),
  file_id TEXT NOT NULL CHECK(length(trim(file_id)) > 0),
  severity TEXT NOT NULL CHECK(severity IN ('note', 'warning', 'error')),
  state TEXT NOT NULL CHECK(state IN ('open', 'resolved', 'dismissed')),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  finding_json TEXT NOT NULL CHECK(json_valid(finding_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  updated_at TEXT NOT NULL,
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;

CREATE INDEX code_review_thread_state_idx
  ON code_review_projection(thread_id, state, updated_at DESC);
CREATE INDEX code_review_file_idx
  ON code_review_projection(file_id);
`;

const CODE_FOLLOW_UP_PROJECTION_SQL = `
CREATE TABLE code_thread_follow_up_projection (
  thread_id TEXT PRIMARY KEY CHECK(length(trim(thread_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  follow_up_json TEXT NOT NULL CHECK(json_valid(follow_up_json)),
  state TEXT NOT NULL CHECK(state IN ('open', 'completed')),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;

CREATE INDEX code_thread_follow_up_open_idx
  ON code_thread_follow_up_projection(state)
  WHERE state = 'open';
`;

const CHECKOUT_THREAD_ACTIVITY_PROJECTION_SQL = `
CREATE TABLE code_thread_activity_projection (
  thread_id TEXT PRIMARY KEY CHECK(length(trim(thread_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;

-- An upgraded database has a Code checkpoint sitting at the journal head, so
-- catch-up would never replay the operation events this new table is derived
-- from, and every thread that already exists would report no activity at all.
-- Rewinding the checkpoint replays them. The projection's writes are idempotent
-- and its other tables are guarded by aggregate version, so the replay fills
-- this table without disturbing what they already hold.
DELETE FROM projection_checkpoints WHERE projection_name = 'code';
`;

const CODE_PLANNER_PROJECTIONS_SQL = `
CREATE TABLE code_planner_projection (
  project_id TEXT PRIMARY KEY CHECK(length(trim(project_id)) > 0),
  planner_thread_id TEXT CHECK(planner_thread_id IS NULL OR length(trim(planner_thread_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  designation_json TEXT NOT NULL CHECK(json_valid(designation_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;

CREATE TABLE code_planner_proposal_projection (
  proposal_id TEXT PRIMARY KEY CHECK(length(trim(proposal_id)) > 0),
  project_id TEXT NOT NULL CHECK(length(trim(project_id)) > 0),
  status TEXT NOT NULL CHECK(status IN ('pending', 'confirmed', 'declined')),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  proposal_json TEXT NOT NULL CHECK(json_valid(proposal_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;

CREATE INDEX code_planner_proposal_project_status_idx
  ON code_planner_proposal_projection(project_id, status);
`;

const ADD_EVENT_JOURNAL_HOST_ID_SQL = `
ALTER TABLE event_journal
  ADD COLUMN host_id TEXT NOT NULL DEFAULT 'local'
  CHECK(length(trim(host_id)) > 0);
`;

const ADD_USAGE_RECORD_HOST_ID_SQL = `
ALTER TABLE usage_record_projection
  ADD COLUMN host_id TEXT NOT NULL DEFAULT 'local'
  CHECK(length(trim(host_id)) > 0);
CREATE INDEX idx_usage_record_host ON usage_record_projection(host_id);
CREATE INDEX idx_usage_record_request_shape ON usage_record_projection(request_shape);
`;

const DELINK_USAGE_SUBJECT_SQL = `
ALTER TABLE usage_record_projection
  RENAME TO usage_record_projection_pre_delink;
CREATE TABLE usage_record_projection (
  reconciliation_id TEXT PRIMARY KEY CHECK(length(trim(reconciliation_id)) > 0),
  subject_type TEXT NOT NULL CHECK(length(trim(subject_type)) > 0),
  subject_id TEXT CHECK(subject_id IS NULL OR length(trim(subject_id)) > 0),
  provider_instance_id TEXT NOT NULL CHECK(length(trim(provider_instance_id)) > 0),
  model_id TEXT NOT NULL CHECK(length(trim(model_id)) > 0),
  request_shape TEXT NOT NULL CHECK(length(trim(request_shape)) > 0),
  quality TEXT NOT NULL CHECK(quality IN ('exact', 'estimated', 'reconciled', 'stale', 'unavailable')),
  input_tokens INTEGER NOT NULL CHECK(input_tokens >= 0),
  output_tokens INTEGER NOT NULL CHECK(output_tokens >= 0),
  reasoning_tokens INTEGER CHECK(reasoning_tokens IS NULL OR reasoning_tokens >= 0),
  cache_read_input_tokens INTEGER CHECK(cache_read_input_tokens IS NULL OR cache_read_input_tokens >= 0),
  cache_write_input_tokens INTEGER CHECK(cache_write_input_tokens IS NULL OR cache_write_input_tokens >= 0),
  provider_execution_duration_ms INTEGER CHECK(provider_execution_duration_ms IS NULL OR provider_execution_duration_ms >= 0),
  planned_input_tokens INTEGER NOT NULL CHECK(planned_input_tokens >= 0),
  variance_tokens INTEGER NOT NULL,
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  attribution_json TEXT NOT NULL CHECK(json_valid(attribution_json)),
  observed_at TEXT NOT NULL CHECK(length(trim(observed_at)) > 0),
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
  host_id TEXT NOT NULL DEFAULT 'local' CHECK(length(trim(host_id)) > 0),
  planning_available INTEGER NOT NULL DEFAULT 1 CHECK(planning_available IN (0, 1))
) STRICT;
INSERT INTO usage_record_projection (
  reconciliation_id, subject_type, subject_id, provider_instance_id, model_id,
  request_shape, quality, input_tokens, output_tokens, reasoning_tokens,
  cache_read_input_tokens, cache_write_input_tokens, provider_execution_duration_ms,
  planned_input_tokens, variance_tokens, schema_version, attribution_json,
  observed_at, last_sequence, host_id, planning_available
)
SELECT
  reconciliation_id, subject_type, subject_id, provider_instance_id, model_id,
  request_shape, quality, input_tokens, output_tokens, reasoning_tokens,
  cache_read_input_tokens, cache_write_input_tokens, provider_execution_duration_ms,
  planned_input_tokens, variance_tokens, schema_version, attribution_json,
  observed_at, last_sequence, host_id, planning_available
FROM usage_record_projection_pre_delink;
DROP TABLE usage_record_projection_pre_delink;
CREATE INDEX idx_usage_record_provider ON usage_record_projection(provider_instance_id);
CREATE INDEX idx_usage_record_model ON usage_record_projection(model_id);
CREATE INDEX idx_usage_record_subject ON usage_record_projection(subject_type, subject_id);
CREATE INDEX idx_usage_record_observed ON usage_record_projection(observed_at);
CREATE INDEX idx_usage_record_quality ON usage_record_projection(quality);
CREATE INDEX idx_usage_record_host ON usage_record_projection(host_id);
CREATE INDEX idx_usage_record_request_shape ON usage_record_projection(request_shape);
CREATE INDEX idx_usage_record_execution_duration
  ON usage_record_projection(provider_execution_duration_ms);
`;

const USAGE_AUDIT_LOG_SQL = `
CREATE TABLE usage_audit_log (
  audit_id INTEGER PRIMARY KEY AUTOINCREMENT,
  action TEXT NOT NULL CHECK(action IN ('reset', 'purge', 'export')),
  purged_count INTEGER NOT NULL CHECK(purged_count >= 0),
  details_json TEXT NOT NULL CHECK(json_valid(details_json)),
  occurred_at TEXT NOT NULL
) STRICT;
`;

const ADD_USAGE_ADVANCED_DIMENSIONS_SQL = `
ALTER TABLE usage_record_projection
  ADD COLUMN reasoning_tokens INTEGER
    CHECK(reasoning_tokens IS NULL OR reasoning_tokens >= 0);
ALTER TABLE usage_record_projection
  ADD COLUMN cache_read_input_tokens INTEGER
    CHECK(cache_read_input_tokens IS NULL OR cache_read_input_tokens >= 0);
ALTER TABLE usage_record_projection
  ADD COLUMN cache_write_input_tokens INTEGER
    CHECK(cache_write_input_tokens IS NULL OR cache_write_input_tokens >= 0);
ALTER TABLE usage_record_projection
  ADD COLUMN provider_execution_duration_ms INTEGER
    CHECK(provider_execution_duration_ms IS NULL OR provider_execution_duration_ms >= 0);
UPDATE usage_record_projection SET schema_version = 2;
CREATE INDEX idx_usage_record_execution_duration
  ON usage_record_projection(provider_execution_duration_ms);
`;

const ADD_VALIDATION_PLAN_SEQUENCE_SQL = `
ALTER TABLE validation_evidence_projection
  ADD COLUMN plan_sequence INTEGER NOT NULL DEFAULT 0
  CHECK(plan_sequence >= 0);

DELETE FROM validation_evidence_projection;
DELETE FROM projection_checkpoints WHERE projection_name = 'validation-evidence';
`;

const VALIDATION_EVIDENCE_PROJECTION_SQL = `
CREATE TABLE validation_evidence_projection (
  plan_id TEXT PRIMARY KEY CHECK(length(trim(plan_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  host_id TEXT NOT NULL CHECK(length(trim(host_id)) > 0),
  mode TEXT NOT NULL CHECK(mode IN ('chat', 'work', 'code')),
  project_id TEXT NOT NULL CHECK(length(trim(project_id)) > 0),
  root_id TEXT CHECK(root_id IS NULL OR length(trim(root_id)) > 0),
  worktree_id TEXT CHECK(worktree_id IS NULL OR length(trim(worktree_id)) > 0),
  provider_instance_id TEXT NOT NULL CHECK(length(trim(provider_instance_id)) > 0),
  extension_kind TEXT NOT NULL CHECK(extension_kind IN ('core', 'trusted-extension')),
  extension_id TEXT CHECK(extension_id IS NULL OR length(trim(extension_id)) > 0),
  plan_json TEXT CHECK(plan_json IS NULL OR json_valid(plan_json)),
  timeline_json TEXT NOT NULL CHECK(json_valid(timeline_json)),
  steps_json TEXT NOT NULL CHECK(json_valid(steps_json)),
  overall_outcome TEXT NOT NULL CHECK(overall_outcome IN (
    'passed', 'failed', 'inconclusive', 'unavailable', 'interrupted', 'skipped'
  )),
  report_json TEXT CHECK(report_json IS NULL OR json_valid(report_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;

CREATE INDEX validation_evidence_authority_idx
  ON validation_evidence_projection(
    host_id, mode, project_id, root_id, worktree_id, provider_instance_id,
    extension_kind, extension_id
  );
`;

const AGENT_PROFILE_PROJECTION_SQL = `
CREATE TABLE agent_profile_projection (
  profile_id TEXT PRIMARY KEY CHECK(length(trim(profile_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  scope_kind TEXT NOT NULL CHECK(scope_kind IN ('user', 'mode', 'project', 'one-off')),
  scope_ref TEXT NOT NULL CHECK(length(trim(scope_ref)) > 0),
  profile_json TEXT NOT NULL CHECK(json_valid(profile_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0)
) STRICT;

CREATE INDEX agent_profile_projection_scope_idx
  ON agent_profile_projection(scope_kind, scope_ref);
`;

const ROOTLESS_PROJECTIONS_SQL = `
CREATE TABLE rootless_thread_projection (
  thread_id TEXT PRIMARY KEY CHECK(length(trim(thread_id)) > 0),
  mode TEXT NOT NULL CHECK(mode IN ('work', 'code')),
  host_id TEXT NOT NULL CHECK(length(trim(host_id)) > 0),
  workspace_kind TEXT NOT NULL CHECK(workspace_kind IN ('rootless', 'project-backed')),
  project_id TEXT CHECK(project_id IS NULL OR length(trim(project_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  thread_json TEXT NOT NULL CHECK(json_valid(thread_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;

CREATE INDEX rootless_thread_mode_idx ON rootless_thread_projection(mode);
CREATE INDEX rootless_thread_workspace_idx ON rootless_thread_projection(workspace_kind);
CREATE INDEX rootless_thread_project_idx ON rootless_thread_projection(project_id);

CREATE TABLE binding_receipt_store (
  receipt_id TEXT PRIMARY KEY CHECK(length(trim(receipt_id)) > 0),
  window_id TEXT NOT NULL CHECK(length(trim(window_id)) > 0),
  project_type TEXT NOT NULL CHECK(project_type IN ('work', 'code')),
  canonical_root TEXT NOT NULL CHECK(length(trim(canonical_root)) > 0),
  expires_at INTEGER NOT NULL CHECK(expires_at >= 0),
  consumed INTEGER NOT NULL CHECK(consumed IN (0, 1))
) STRICT;

CREATE INDEX binding_receipt_store_expires_idx
  ON binding_receipt_store(expires_at)
  WHERE consumed = 0;
`;

const ROOTLESS_TURN_REQUEST_PROJECTION_SQL = `
CREATE TABLE rootless_turn_request_projection (
  request_id TEXT PRIMARY KEY CHECK(length(trim(request_id)) > 0),
  thread_id TEXT NOT NULL UNIQUE CHECK(length(trim(thread_id)) > 0),
  accepted_event_id TEXT NOT NULL UNIQUE CHECK(length(trim(accepted_event_id)) > 0),
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;

INSERT INTO rootless_turn_request_projection (
  request_id, thread_id, accepted_event_id, last_sequence
)
SELECT
  json_extract(thread_json, '$.initialTurn.requestId'),
  thread_id,
  json_extract(thread_json, '$.initialTurnAcceptedEventId'),
  last_sequence
FROM rootless_thread_projection
WHERE json_type(thread_json, '$.initialTurn.requestId') = 'text'
  AND json_type(thread_json, '$.initialTurnAcceptedEventId') = 'text';
`;

/*
 * Rootless threads were retired. The tables the two
 * migrations above created are dropped rather than left behind: no projector
 * writes them and no read path queries them, so a stale copy could only ever
 * be mistaken for live state. The journal keeps the events themselves.
 */
const DROP_ROOTLESS_PROJECTIONS_SQL = `
DROP TABLE IF EXISTS rootless_turn_request_projection;
DROP TABLE IF EXISTS rootless_thread_projection;
DELETE FROM projection_checkpoints WHERE projection_name = 'rootless';
`;

const EXTENSION_PROJECTION_SQL = `
CREATE TABLE extension_package_projection (
  extension_id TEXT PRIMARY KEY CHECK(length(trim(extension_id)) > 0),
  package_id TEXT NOT NULL CHECK(length(trim(package_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version = 1),
  lifecycle_state TEXT NOT NULL CHECK(lifecycle_state IN (
    'prepared', 'installed', 'disabled', 'draining', 'waiting',
    'interrupted', 'quarantined', 'broken', 'unavailable', 'uninstalled'
  )),
  installed INTEGER NOT NULL CHECK(installed IN (0, 1)),
  trusted INTEGER NOT NULL CHECK(trusted IN (0, 1)),
  plugin_desired INTEGER NOT NULL CHECK(plugin_desired IN (0, 1)),
  quarantined INTEGER NOT NULL CHECK(quarantined IN (0, 1)),
  broken INTEGER NOT NULL CHECK(broken IN (0, 1)),
  waiting INTEGER NOT NULL CHECK(waiting IN (0, 1)),
  record_json TEXT NOT NULL CHECK(json_valid(record_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;

CREATE INDEX extension_package_projection_package_idx
  ON extension_package_projection(package_id);
CREATE INDEX extension_package_projection_lifecycle_idx
  ON extension_package_projection(lifecycle_state);
CREATE INDEX extension_package_projection_effective_dimensions_idx
  ON extension_package_projection(
    installed, trusted, plugin_desired, quarantined, broken, waiting
  );
`;

const REMOTE_ACCESS_PROJECTIONS_SQL = `
CREATE TABLE host_identity_projection (
  identity_key TEXT PRIMARY KEY CHECK(identity_key = 'host'),
  host_id TEXT NOT NULL CHECK(length(trim(host_id)) > 0),
  display_name TEXT NOT NULL CHECK(length(trim(display_name)) > 0),
  key_fingerprint TEXT NOT NULL CHECK(length(key_fingerprint) = 64),
  key_generation INTEGER NOT NULL CHECK(key_generation > 0),
  created_at TEXT NOT NULL,
  rotated_at TEXT
) STRICT;

CREATE TABLE remote_device_projection (
  device_id TEXT PRIMARY KEY CHECK(length(trim(device_id)) > 0),
  host_id TEXT NOT NULL CHECK(length(trim(host_id)) > 0),
  device_key_fingerprint TEXT NOT NULL CHECK(length(device_key_fingerprint) = 64),
  device_public_key TEXT NOT NULL CHECK(length(trim(device_public_key)) > 0),
  device_label TEXT NOT NULL CHECK(length(trim(device_label)) > 0),
  origin TEXT NOT NULL CHECK(length(trim(origin)) > 0),
  protocol_floor INTEGER NOT NULL CHECK(protocol_floor > 0),
  credential_generation INTEGER NOT NULL CHECK(credential_generation > 0),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('active', 'revoked', 'expired')),
  revoked_at TEXT,
  revoked_reason TEXT
) STRICT;

CREATE INDEX remote_device_host_idx ON remote_device_projection(host_id);
CREATE INDEX remote_device_state_idx ON remote_device_projection(state);

CREATE TABLE remote_security_audit_projection (
  audit_id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_kind TEXT NOT NULL CHECK(length(trim(event_kind)) > 0),
  host_id TEXT NOT NULL CHECK(length(trim(host_id)) > 0),
  device_id TEXT,
  protocol_version INTEGER NOT NULL CHECK(protocol_version > 0),
  credential_generation INTEGER NOT NULL CHECK(credential_generation > 0),
  source_class TEXT NOT NULL CHECK(source_class IN ('loopback', 'lan-private', 'tailscale', 'unknown')),
  result_category TEXT NOT NULL CHECK(length(trim(result_category)) > 0),
  reason_code TEXT NOT NULL CHECK(length(trim(reason_code)) > 0),
  correlation_id TEXT NOT NULL CHECK(length(trim(correlation_id)) > 0),
  occurred_at TEXT NOT NULL
) STRICT;

CREATE INDEX remote_security_audit_host_idx ON remote_security_audit_projection(host_id, occurred_at);

CREATE TABLE remote_command_receipt_projection (
  command_id TEXT PRIMARY KEY CHECK(length(trim(command_id)) > 0),
  host_id TEXT NOT NULL CHECK(length(trim(host_id)) > 0),
  device_id TEXT,
  result_category TEXT NOT NULL CHECK(length(trim(result_category)) > 0),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
) STRICT;
`;

const REMOTE_CREDENTIAL_LIFECYCLE_SQL = `
CREATE TABLE remote_session_invalidation_projection (
  session_id_digest TEXT PRIMARY KEY CHECK(length(session_id_digest) = 64),
  host_id TEXT NOT NULL CHECK(length(trim(host_id)) > 0),
  device_id TEXT NOT NULL CHECK(length(trim(device_id)) > 0),
  credential_generation INTEGER NOT NULL CHECK(credential_generation > 0),
  state TEXT NOT NULL CHECK(state = 'invalidated'),
  invalidated_at TEXT NOT NULL,
  reason_code TEXT NOT NULL CHECK(length(trim(reason_code)) > 0),
  receipt_id TEXT NOT NULL CHECK(length(trim(receipt_id)) > 0)
) STRICT;

CREATE INDEX remote_session_invalidation_device_idx
  ON remote_session_invalidation_projection(host_id, device_id, credential_generation);
`;

const REMOTE_CREDENTIAL_RECEIPT_BINDING_SQL = `
ALTER TABLE remote_command_receipt_projection
  ADD COLUMN operation_kind TEXT NOT NULL DEFAULT 'legacy'
    CHECK(length(trim(operation_kind)) > 0 AND length(operation_kind) <= 128);
ALTER TABLE remote_command_receipt_projection
  ADD COLUMN operation_digest TEXT NOT NULL DEFAULT '${"0".repeat(64)}'
    CHECK(length(operation_digest) = 64);
`;

const REMOTE_REQUEST_PROOF_SQL = `
CREATE TABLE remote_auth_challenge_store (
  challenge_id_digest TEXT PRIMARY KEY CHECK(length(challenge_id_digest) = 64),
  host_id TEXT NOT NULL CHECK(length(trim(host_id)) > 0),
  device_id TEXT NOT NULL CHECK(length(trim(device_id)) > 0),
  credential_generation INTEGER NOT NULL CHECK(credential_generation > 0),
  nonce_digest TEXT NOT NULL CHECK(length(nonce_digest) = 64),
  issued_at INTEGER NOT NULL CHECK(issued_at >= 0),
  expires_at INTEGER NOT NULL CHECK(expires_at > issued_at),
  consumed INTEGER NOT NULL CHECK(consumed IN (0, 1))
) STRICT;

CREATE INDEX remote_auth_challenge_expiry_idx
  ON remote_auth_challenge_store(expires_at)
  WHERE consumed = 0;

CREATE TABLE remote_session_store (
  session_id_digest TEXT PRIMARY KEY CHECK(length(session_id_digest) = 64),
  host_id TEXT NOT NULL CHECK(length(trim(host_id)) > 0),
  device_id TEXT NOT NULL CHECK(length(trim(device_id)) > 0),
  credential_generation INTEGER NOT NULL CHECK(credential_generation > 0),
  origin TEXT NOT NULL CHECK(length(trim(origin)) > 0),
  protocol_version INTEGER NOT NULL CHECK(protocol_version > 0),
  capability_digest TEXT NOT NULL CHECK(length(capability_digest) = 64),
  issued_at INTEGER NOT NULL CHECK(issued_at >= 0),
  last_seen_at INTEGER NOT NULL CHECK(last_seen_at >= issued_at),
  idle_expires_at INTEGER NOT NULL CHECK(idle_expires_at > issued_at),
  absolute_expires_at INTEGER NOT NULL CHECK(absolute_expires_at > issued_at),
  csrf_digest TEXT NOT NULL CHECK(length(csrf_digest) = 64),
  state TEXT NOT NULL CHECK(state IN ('active', 'expired', 'revoked'))
) STRICT;

CREATE INDEX remote_session_device_idx
  ON remote_session_store(host_id, device_id, credential_generation);
CREATE INDEX remote_session_expiry_idx
  ON remote_session_store(idle_expires_at, absolute_expires_at)
  WHERE state = 'active';

CREATE TABLE remote_request_nonce_store (
  session_id_digest TEXT NOT NULL,
  nonce_digest TEXT NOT NULL CHECK(length(nonce_digest) = 64),
  expires_at INTEGER NOT NULL CHECK(expires_at > 0),
  PRIMARY KEY(session_id_digest, nonce_digest),
  FOREIGN KEY(session_id_digest) REFERENCES remote_session_store(session_id_digest)
) STRICT;

CREATE INDEX remote_request_nonce_expiry_idx
  ON remote_request_nonce_store(expires_at);
`;

const REMOTE_CLOCK_GUARD_SQL = `
CREATE TABLE remote_clock_guard (
  host_id TEXT PRIMARY KEY CHECK(length(trim(host_id)) > 0),
  high_water_mark_ms INTEGER NOT NULL CHECK(high_water_mark_ms >= 0),
  observed_at TEXT NOT NULL,
  posture TEXT NOT NULL CHECK(posture IN ('ok', 'recovery-required'))
) STRICT;
`;

const LOCAL_AUTHORITY_CLOCK_GUARD_SQL = `
CREATE TABLE local_authority_clock_guard (
  guard_id TEXT PRIMARY KEY CHECK(guard_id = 'local-authority'),
  high_water_mark_ms INTEGER NOT NULL CHECK(high_water_mark_ms >= 0),
  observed_at TEXT NOT NULL,
  posture TEXT NOT NULL CHECK(posture IN ('ok', 'recovery-required'))
) STRICT;
`;

const CODE_EVIDENCE_CONTENT_STORE_SQL = `
CREATE TABLE code_evidence_content_store (
  content_id TEXT PRIMARY KEY CHECK(length(trim(content_id)) > 0),
  body_text TEXT NOT NULL,
  digest TEXT NOT NULL CHECK(length(digest) = 64),
  byte_length INTEGER NOT NULL CHECK(byte_length >= 0 AND byte_length <= 8388608),
  created_at TEXT NOT NULL
) STRICT;
`;

const CONTEXT_SUMMARY_CONTENT_STORE_SQL = `
CREATE TABLE context_summary_content_store (
  summary_id TEXT PRIMARY KEY CHECK(length(trim(summary_id)) > 0),
  subject_type TEXT NOT NULL CHECK(length(trim(subject_type)) > 0),
  subject_id TEXT NOT NULL CHECK(length(trim(subject_id)) > 0),
  body_text TEXT NOT NULL CHECK(length(body_text) > 0 AND length(body_text) <= 20000),
  created_at TEXT NOT NULL
) STRICT;

CREATE INDEX context_summary_content_subject_idx
  ON context_summary_content_store(subject_type, subject_id);

ALTER TABLE context_summary_projection DROP COLUMN summary_content;
`;

const AGENT_RUN_CONTENT_STORE_SQL = `
CREATE TABLE agent_run_content_store (
  content_id TEXT PRIMARY KEY CHECK(length(trim(content_id)) > 0),
  run_id TEXT NOT NULL CHECK(length(trim(run_id)) > 0),
  subject_type TEXT NOT NULL CHECK(length(trim(subject_type)) > 0),
  subject_id TEXT NOT NULL CHECK(length(trim(subject_id)) > 0),
  content_kind TEXT NOT NULL CHECK(content_kind IN ('admitted-context', 'result')),
  body_text TEXT NOT NULL CHECK(length(body_text) > 0 AND length(body_text) <= 131072),
  created_at TEXT NOT NULL
) STRICT;

CREATE INDEX agent_run_content_subject_idx
  ON agent_run_content_store(subject_type, subject_id);
`;

const FOLDERLESS_TURN_ROUTE_PROJECTIONS_SQL = `
CREATE TABLE chat_turn_route_projection (
  turn_id TEXT PRIMARY KEY CHECK(length(trim(turn_id)) > 0),
  thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  decision_json TEXT NOT NULL CHECK(json_valid(decision_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  decided_at TEXT NOT NULL,
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
  FOREIGN KEY (thread_id) REFERENCES chat_thread_projection(thread_id)
) STRICT;

CREATE INDEX chat_turn_route_thread_idx
  ON chat_turn_route_projection(thread_id);
`;

/**
 * Per-content Chat transcript search rows. Bodies live in chat_content_store;
 * this projection keeps a normalized search_text plus the turn id that owns
 * the content so a hit can deep-link. Rebuildable from journal turn/attempt
 * events once content rows exist (written in the same append beforeEvents).
 */
const FOLDERLESS_TRANSCRIPT_SEARCH_PROJECTION_SQL = `
CREATE TABLE chat_transcript_search_projection (
  content_id TEXT PRIMARY KEY CHECK(length(trim(content_id)) > 0),
  turn_id TEXT NOT NULL CHECK(length(trim(turn_id)) > 0),
  thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
  content_role TEXT NOT NULL CHECK(content_role IN ('user', 'assistant', 'research', 'snippet')),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  search_text TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
  FOREIGN KEY (thread_id) REFERENCES chat_thread_projection(thread_id)
) STRICT;

CREATE INDEX chat_transcript_search_thread_idx
  ON chat_transcript_search_projection(thread_id);

CREATE INDEX chat_transcript_search_turn_idx
  ON chat_transcript_search_projection(turn_id);

INSERT INTO chat_transcript_search_projection (
  content_id, turn_id, thread_id, content_role, schema_version,
  search_text, updated_at, last_sequence
)
SELECT
  json_extract(turn.turn_json, '$.userMessageRef.contentId'),
  turn.turn_id,
  turn.thread_id,
  content.content_role,
  1,
  lower(trim(content.body_text)),
  thread.updated_at,
  turn.last_sequence
FROM chat_turn_projection AS turn
INNER JOIN chat_thread_projection AS thread
  ON thread.thread_id = turn.thread_id
INNER JOIN chat_content_store AS content
  ON content.content_id = json_extract(turn.turn_json, '$.userMessageRef.contentId')
WHERE length(trim(content.body_text)) > 0;

INSERT INTO chat_transcript_search_projection (
  content_id, turn_id, thread_id, content_role, schema_version,
  search_text, updated_at, last_sequence
)
SELECT
  json_extract(ref.value, '$.contentId'),
  turn.turn_id,
  turn.thread_id,
  content.content_role,
  1,
  lower(trim(content.body_text)),
  thread.updated_at,
  turn.last_sequence
FROM chat_turn_projection AS turn
INNER JOIN chat_thread_projection AS thread
  ON thread.thread_id = turn.thread_id,
json_each(turn.turn_json, '$.attempts') AS attempt,
json_each(attempt.value, '$.responseRefs') AS ref
INNER JOIN chat_content_store AS content
  ON content.content_id = json_extract(ref.value, '$.contentId')
WHERE json_extract(ref.value, '$.contentId') IS NOT NULL
  AND length(trim(content.body_text)) > 0
ON CONFLICT (content_id) DO NOTHING;

INSERT INTO chat_transcript_search_projection (
  content_id, turn_id, thread_id, content_role, schema_version,
  search_text, updated_at, last_sequence
)
SELECT
  json_extract(attempt.value, '$.researchRef.contentId'),
  turn.turn_id,
  turn.thread_id,
  content.content_role,
  1,
  lower(trim(content.body_text)),
  thread.updated_at,
  turn.last_sequence
FROM chat_turn_projection AS turn
INNER JOIN chat_thread_projection AS thread
  ON thread.thread_id = turn.thread_id,
json_each(turn.turn_json, '$.attempts') AS attempt
INNER JOIN chat_content_store AS content
  ON content.content_id = json_extract(attempt.value, '$.researchRef.contentId')
WHERE json_extract(attempt.value, '$.researchRef.contentId') IS NOT NULL
  AND length(trim(content.body_text)) > 0
ON CONFLICT (content_id) DO NOTHING;
`;

/**
 * Bounded receipt state for one authenticated diagnostics export.
 * Only identifiers, the closed redaction-tag set, and a content digest are
 * ever written here — no summary, recovery text, correlation, or version
 * fact column exists, so raw secrets or private content can never land in
 * this table even by accident.
 */
const DIAGNOSTICS_EXPORT_RECEIPT_PROJECTION_SQL = `
CREATE TABLE diagnostics_export_receipt_projection (
  packet_id TEXT PRIMARY KEY CHECK(length(trim(packet_id)) > 0),
  domain TEXT NOT NULL CHECK(length(trim(domain)) > 0),
  failure_code TEXT NOT NULL CHECK(length(trim(failure_code)) > 0),
  redactions_json TEXT NOT NULL CHECK(json_valid(redactions_json)),
  content_digest TEXT NOT NULL CHECK(length(content_digest) = 64),
  generated_at TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;

CREATE INDEX diagnostics_export_receipt_created_idx
  ON diagnostics_export_receipt_projection(created_at);
`;

/**
 * Indexes bounded, journal-recorded failure anchors. Export must resolve this
 * projection before constructing a packet, so a caller-supplied UUID can never
 * invent a failure, timestamp, or domain.
 */
const DIAGNOSTICS_FAILURE_INCIDENT_PROJECTION_SQL = `
CREATE TABLE diagnostics_failure_incident_projection (
  correlation_id TEXT PRIMARY KEY CHECK(length(trim(correlation_id)) > 0),
  domain TEXT NOT NULL CHECK(length(trim(domain)) > 0),
  outcome TEXT NOT NULL CHECK(outcome = 'failed'),
  observed_at TEXT NOT NULL,
  last_sequence INTEGER NOT NULL,
  FOREIGN KEY (last_sequence) REFERENCES event_journal(global_sequence)
) STRICT;
`;

const ADD_DIAGNOSTICS_FAILURE_INCIDENT_CODE_SQL = `
ALTER TABLE diagnostics_failure_incident_projection
  ADD COLUMN failure_code TEXT NOT NULL DEFAULT 'legacy-unknown'
  CHECK(length(trim(failure_code)) > 0);
`;

const REPAIR_AGENT_PROFILE_SCOPES_SQL = `
-- Editing a profile used to journal it as user-scoped no matter what scope it
-- was created with, so an upgraded database can hold a Project, mode, or
-- one-off profile that the projection reports as reaching every thread. Thread
-- binding now reads that scope as authority, so the widened rows have to be
-- put back before it does. The creation event is the record of what the scope
-- actually was.
UPDATE agent_profile_projection
SET
  scope_kind = (
    SELECT json_extract(event_journal.payload_json, '$.scope.scopeKind')
    FROM event_journal
    WHERE event_journal.aggregate_type = 'agent-profile'
      AND event_journal.aggregate_id = agent_profile_projection.profile_id
      AND event_journal.event_name = 'agent.profile-created@1'
  ),
  scope_ref = (
    SELECT json_extract(event_journal.payload_json, '$.scope.scopeRef')
    FROM event_journal
    WHERE event_journal.aggregate_type = 'agent-profile'
      AND event_journal.aggregate_id = agent_profile_projection.profile_id
      AND event_journal.event_name = 'agent.profile-created@1'
  )
WHERE EXISTS (
  SELECT 1
  FROM event_journal
  WHERE event_journal.aggregate_type = 'agent-profile'
    AND event_journal.aggregate_id = agent_profile_projection.profile_id
    AND event_journal.event_name = 'agent.profile-created@1'
    AND json_extract(event_journal.payload_json, '$.scope.scopeKind') IS NOT NULL
);
`;

const ADD_FX_PROVIDER_PROJECTION_SQL = `
DROP INDEX provider_instance_projection_driver_idx;
DROP INDEX provider_instance_projection_enabled_idx;

ALTER TABLE provider_instance_projection RENAME TO provider_instance_projection_v59;

CREATE TABLE provider_instance_projection (
  instance_id TEXT PRIMARY KEY CHECK(length(trim(instance_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  driver_kind TEXT NOT NULL CHECK(driver_kind IN (
    'codex', 'claude', 'cursor', 'opencode', 'kilo', 'pi', 'oh-my-pi', 'devin',
    'mistral-vibe', 'ollama', 'openai-compatible', 'kimi-code', 'anthropic-compatible',
    'azure-foundry', 'grok', 'goose', 'glm', 'gemini', 'copilot', 'cline', 'qwen', 'fx'
  )),
  enabled INTEGER NOT NULL CHECK(enabled IN (0, 1)),
  instance_json TEXT NOT NULL CHECK(json_valid(instance_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0)
) STRICT;

INSERT INTO provider_instance_projection (
  instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
)
SELECT instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
FROM provider_instance_projection_v59;

DROP TABLE provider_instance_projection_v59;

CREATE INDEX provider_instance_projection_driver_idx
  ON provider_instance_projection(driver_kind);
CREATE INDEX provider_instance_projection_enabled_idx
  ON provider_instance_projection(enabled);
`;

const ADD_IMAGE_PROVIDER_PROJECTION_SQL = `
DROP INDEX provider_instance_projection_driver_idx;
DROP INDEX provider_instance_projection_enabled_idx;

ALTER TABLE provider_instance_projection RENAME TO provider_instance_projection_v63;

CREATE TABLE provider_instance_projection (
  instance_id TEXT PRIMARY KEY CHECK(length(trim(instance_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  driver_kind TEXT NOT NULL CHECK(driver_kind IN (
    'codex', 'claude', 'cursor', 'opencode', 'kilo', 'pi', 'oh-my-pi', 'devin',
    'mistral-vibe', 'ollama', 'openai-compatible', 'kimi-code', 'anthropic-compatible',
    'azure-foundry', 'grok', 'goose', 'glm', 'gemini', 'copilot', 'cline', 'qwen', 'fx',
    'openai-image', 'gemini-native-image', 'bfl-image', 'ideogram-image'
  )),
  enabled INTEGER NOT NULL CHECK(enabled IN (0, 1)),
  instance_json TEXT NOT NULL CHECK(json_valid(instance_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0)
) STRICT;

INSERT INTO provider_instance_projection (
  instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
)
SELECT instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
FROM provider_instance_projection_v63;

DROP TABLE provider_instance_projection_v63;

CREATE INDEX provider_instance_projection_driver_idx
  ON provider_instance_projection(driver_kind);
CREATE INDEX provider_instance_projection_enabled_idx
  ON provider_instance_projection(enabled);
`;

/**
 * The projection's closed driver vocabulary had to be rebuilt for every new
 * driver kind (eight times through version 64). The `ProviderInstance` schema
 * already owns that vocabulary: an instance is decoded before the projection
 * writes it, and every read decodes the row again and refuses one whose
 * `driver_kind` disagrees with it. The column keeps only a non-empty check.
 */
const OPEN_PROVIDER_DRIVER_KIND_SQL = `
DROP INDEX provider_instance_projection_driver_idx;
DROP INDEX provider_instance_projection_enabled_idx;

ALTER TABLE provider_instance_projection RENAME TO provider_instance_projection_v84;

CREATE TABLE provider_instance_projection (
  instance_id TEXT PRIMARY KEY CHECK(length(trim(instance_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  driver_kind TEXT NOT NULL CHECK(length(trim(driver_kind)) > 0),
  enabled INTEGER NOT NULL CHECK(enabled IN (0, 1)),
  instance_json TEXT NOT NULL CHECK(json_valid(instance_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0)
) STRICT;

INSERT INTO provider_instance_projection (
  instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
)
SELECT instance_id, schema_version, driver_kind, enabled, instance_json, aggregate_version
FROM provider_instance_projection_v84;

DROP TABLE provider_instance_projection_v84;

CREATE INDEX provider_instance_projection_driver_idx
  ON provider_instance_projection(driver_kind);
CREATE INDEX provider_instance_projection_enabled_idx
  ON provider_instance_projection(enabled);
`;

const SPEND_TURN_PROJECTION_SQL = `
CREATE TABLE spend_turn_projection (
  reservation_id TEXT PRIMARY KEY NOT NULL,
  thread_type TEXT NOT NULL CHECK(thread_type IN ('chat-thread', 'work-thread', 'code-thread')),
  thread_id TEXT NOT NULL,
  project_id TEXT,
  started_at TEXT NOT NULL,
  settled_at TEXT NOT NULL,
  run_time_ms INTEGER NOT NULL CHECK(run_time_ms >= 0),
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
) STRICT;
CREATE INDEX spend_turn_thread_idx ON spend_turn_projection (thread_id, settled_at);
CREATE INDEX spend_turn_project_idx ON spend_turn_projection (project_id, settled_at);
`;

export const MIGRATIONS: ReadonlyArray<Migration> = [
  {
    version: 1,
    name: "create_event_store",
    sql: INITIAL_EVENT_STORE_SQL,
  },
  {
    version: 2,
    name: "create_shell_projections",
    sql: SHELL_PROJECTIONS_SQL,
  },
  {
    version: 3,
    name: "create_project_projections",
    sql: PROJECT_PROJECTIONS_SQL,
  },
  {
    version: 4,
    name: "create_provider_projections",
    sql: PROVIDER_PROJECTIONS_SQL,
  },
  {
    version: 5,
    name: "add_kimi_provider_projection",
    sql: ADD_KIMI_PROVIDER_PROJECTION_SQL,
  },
  {
    version: 6,
    name: "create_context_projections",
    sql: CONTEXT_PROJECTIONS_SQL,
  },
  {
    version: 7,
    name: "create_chat_projections",
    sql: FOLDERLESS_PROJECTIONS_SQL,
  },
  {
    version: 8,
    name: "create_code_projections",
    sql: CHECKOUT_PROJECTIONS_SQL,
  },
  {
    version: 9,
    name: "create_code_review_projection",
    sql: CODE_REVIEW_PROJECTION_SQL,
  },
  {
    version: 10,
    name: "create_provider_catalog_projection",
    sql: PROVIDER_CATALOG_PROJECTION_SQL,
  },
  {
    version: 11,
    name: "add_anthropic_provider_projection",
    sql: ADD_ANTHROPIC_PROVIDER_PROJECTION_SQL,
  },
  {
    version: 12,
    name: "create_environment_presentation_projection",
    sql: ENVIRONMENT_PRESENTATION_PROJECTION_SQL,
  },
  {
    version: 13,
    name: "add_azure_foundry_provider_projection",
    sql: ADD_AZURE_FOUNDRY_PROVIDER_PROJECTION_SQL,
  },
  {
    version: 14,
    name: "create_zen_projection",
    sql: ZEN_PROJECTION_SQL,
  },
  {
    version: 15,
    name: "add_event_journal_host_id",
    sql: ADD_EVENT_JOURNAL_HOST_ID_SQL,
  },
  {
    version: 16,
    name: "create_usage_record_projection",
    sql: USAGE_PROJECTION_SQL,
  },
  {
    version: 17,
    name: "create_rootless_projections",
    sql: ROOTLESS_PROJECTIONS_SQL,
  },
  {
    version: 18,
    name: "create_agent_profile_projection",
    sql: AGENT_PROFILE_PROJECTION_SQL,
  },
  {
    version: 19,
    name: "create_validation_evidence_projection",
    sql: VALIDATION_EVIDENCE_PROJECTION_SQL,
  },
  {
    version: 20,
    name: "add_usage_record_host_id_and_audit_log",
    sql: `${ADD_USAGE_RECORD_HOST_ID_SQL}\n${USAGE_AUDIT_LOG_SQL}`,
  },
  {
    version: 21,
    name: "add_validation_plan_sequence",
    sql: ADD_VALIDATION_PLAN_SEQUENCE_SQL,
  },
  {
    version: 22,
    name: "create_theme_projection",
    sql: THEME_PROJECTIONS_SQL,
  },
  {
    version: 23,
    name: "add_usage_advanced_dimensions",
    sql: ADD_USAGE_ADVANCED_DIMENSIONS_SQL,
  },
  {
    version: 24,
    name: "create_extension_package_projection",
    sql: EXTENSION_PROJECTION_SQL,
  },
  {
    version: 25,
    name: "create_remote_access_foundation_projections",
    sql: REMOTE_ACCESS_PROJECTIONS_SQL,
  },
  {
    version: 26,
    name: "create_rootless_turn_request_projection",
    sql: ROOTLESS_TURN_REQUEST_PROJECTION_SQL,
  },
  {
    version: 27,
    name: "create_remote_request_proof_store",
    sql: REMOTE_REQUEST_PROOF_SQL,
  },
  {
    version: 28,
    name: "bind_remote_command_receipts_to_inputs",
    sql: `${REMOTE_CREDENTIAL_LIFECYCLE_SQL}\n${REMOTE_CREDENTIAL_RECEIPT_BINDING_SQL}`,
  },
  {
    version: 29,
    name: "create_remote_clock_guard",
    sql: REMOTE_CLOCK_GUARD_SQL,
  },
  {
    version: 30,
    name: "create_code_thread_follow_up_projection",
    sql: CODE_FOLLOW_UP_PROJECTION_SQL,
  },
  {
    version: 31,
    name: "add_oh_my_pi_provider_projection",
    sql: ADD_OH_MY_PI_PROVIDER_PROJECTION_SQL,
  },
  {
    version: 32,
    name: "create_code_evidence_content_store",
    sql: CODE_EVIDENCE_CONTENT_STORE_SQL,
  },
  {
    version: 33,
    name: "index_code_evidence_content_digest",
    sql: "CREATE INDEX code_evidence_content_digest_idx ON code_evidence_content_store(digest);",
  },
  {
    version: 34,
    name: "create_chat_turn_route_projection",
    sql: FOLDERLESS_TURN_ROUTE_PROJECTIONS_SQL,
  },
  {
    version: 35,
    name: "create_diagnostics_export_receipt_projection",
    sql: DIAGNOSTICS_EXPORT_RECEIPT_PROJECTION_SQL,
  },
  {
    version: 36,
    name: "create_diagnostics_failure_incident_projection",
    sql: DIAGNOSTICS_FAILURE_INCIDENT_PROJECTION_SQL,
  },
  {
    version: 37,
    name: "add_diagnostics_failure_incident_code",
    sql: ADD_DIAGNOSTICS_FAILURE_INCIDENT_CODE_SQL,
  },
  {
    version: 38,
    name: "create_local_authority_clock_guard",
    sql: LOCAL_AUTHORITY_CLOCK_GUARD_SQL,
  },
  {
    version: 39,
    name: "record_local_authority_clock_recovery_reason",
    sql: `
ALTER TABLE local_authority_clock_guard
  ADD COLUMN recovery_reason TEXT
    CHECK(recovery_reason IS NULL OR recovery_reason IN ('clock-rollback', 'malformed-clock', 'forward-jump'));
`,
  },
  {
    version: 40,
    name: "record_local_authority_clock_elapsed_checkpoint",
    sql: `
ALTER TABLE local_authority_clock_guard
  ADD COLUMN elapsed_checkpoint_ms REAL
    CHECK(elapsed_checkpoint_ms IS NULL OR elapsed_checkpoint_ms >= 0);
`,
  },
  {
    version: 41,
    name: "add_event_journal_actor_json",
    sql: `
ALTER TABLE event_journal
  ADD COLUMN actor_json TEXT
    CHECK(actor_json IS NULL OR json_valid(actor_json));
`,
  },
  {
    version: 42,
    name: "store_context_summary_content",
    sql: `
ALTER TABLE context_summary_projection
  ADD COLUMN summary_content TEXT NOT NULL DEFAULT ''
    CHECK(length(summary_content) <= 20000);
`,
  },
  {
    version: 43,
    name: "move_context_summary_content_to_subject_store",
    sql: CONTEXT_SUMMARY_CONTENT_STORE_SQL,
  },
  {
    version: 44,
    name: "move_agent_run_text_to_subject_store",
    sql: AGENT_RUN_CONTENT_STORE_SQL,
  },
  {
    version: 45,
    name: "record_code_runtime_first_sequence",
    sql: `
ALTER TABLE code_runtime_projection
  ADD COLUMN first_sequence INTEGER
    CHECK(first_sequence IS NULL OR first_sequence > 0);
`,
  },
  {
    version: 46,
    name: "create_code_thread_activity_projection",
    sql: CHECKOUT_THREAD_ACTIVITY_PROJECTION_SQL,
  },
  {
    version: 47,
    name: "add_grok_provider_projection",
    sql: ADD_GROK_PROVIDER_PROJECTION_SQL,
  },
  {
    version: 48,
    name: "create_thread_checkpoint_projection",
    sql: THREAD_CHECKPOINT_PROJECTION_SQL,
  },
  {
    version: 49,
    name: "create_product_feedback_projection",
    sql: PRODUCT_FEEDBACK_PROJECTION_SQL,
  },
  {
    version: 50,
    name: "drop_rootless_projections",
    sql: DROP_ROOTLESS_PROJECTIONS_SQL,
  },
  {
    version: 51,
    name: "create_thread_retention_projection",
    sql: THREAD_RETENTION_PROJECTION_SQL,
  },
  {
    version: 52,
    name: "repair_agent_profile_scopes",
    sql: REPAIR_AGENT_PROFILE_SCOPES_SQL,
  },
  {
    version: 53,
    name: "create_thread_external_content_taint_projection",
    sql: THREAD_EXTERNAL_CONTENT_TAINT_PROJECTION_SQL,
  },
  {
    version: 54,
    name: "create_code_planner_projections",
    sql: CODE_PLANNER_PROJECTIONS_SQL,
  },
  {
    version: 55,
    name: "create_chat_transcript_search_projection",
    sql: FOLDERLESS_TRANSCRIPT_SEARCH_PROJECTION_SQL,
  },
  {
    version: 56,
    name: "add_goose_glm_provider_projection",
    sql: ADD_GOOSE_GLM_PROVIDER_PROJECTION_SQL,
  },
  {
    version: 57,
    name: "add_gemini_copilot_cline_qwen_provider_projection",
    sql: ADD_GEMINI_COPILOT_CLINE_QWEN_PROVIDER_PROJECTION_SQL,
  },
  {
    version: 58,
    name: "create_spend_ceiling_projection",
    sql: SPEND_CEILING_PROJECTION_SQL,
  },
  {
    version: 59,
    name: "record_usage_planning_availability",
    sql: "ALTER TABLE usage_record_projection ADD COLUMN planning_available INTEGER NOT NULL DEFAULT 1 CHECK(planning_available IN (0, 1));",
  },
  {
    version: 60,
    name: "add_fx_provider_projection",
    sql: ADD_FX_PROVIDER_PROJECTION_SQL,
  },
  {
    version: 61,
    name: "index_thread_event_kind",
    sql: `CREATE INDEX event_journal_thread_kind_sequence ON event_journal (
      aggregate_type, CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.threadId') END,
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.event.kind') END, global_sequence DESC
    );`,
  },
  {
    version: 62,
    name: "create_project_terminal_projection",
    sql: PROJECT_TERMINAL_PROJECTION_SQL,
  },
  {
    // The Code conversation reads a thread's operation results of one kind.
    // Without this, finding them meant parsing every result row of the thread,
    // and a thread flooded with terminal attaches is almost all result rows.
    version: 63,
    name: "index_thread_event_result_kind",
    sql: `CREATE INDEX event_journal_thread_result_kind_sequence ON event_journal (
      aggregate_type, CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.threadId') END,
      CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.event.result.kind') END, global_sequence DESC
    );`,
  },
  {
    version: 64,
    name: "add_image_provider_projection",
    sql: ADD_IMAGE_PROVIDER_PROJECTION_SQL,
  },
  {
    version: 65,
    name: "create_usage_resume_projection",
    sql: `CREATE TABLE IF NOT EXISTS usage_resume_projection (
      aggregate_type TEXT NOT NULL,
      aggregate_id TEXT NOT NULL,
      resume_json TEXT NOT NULL,
      status TEXT NOT NULL,
      detail TEXT,
      last_sequence INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (aggregate_type, aggregate_id)
    );`,
  },
  {
    version: 66,
    name: "create_spend_turn_projection",
    sql: SPEND_TURN_PROJECTION_SQL,
  },
  { version: 67, name: "create_thread_message_queue", sql: THREAD_MESSAGE_QUEUE_SQL },
  { version: 68, name: "delink_usage_subject", sql: DELINK_USAGE_SUBJECT_SQL },
  {
    version: 69,
    name: "preserve_managed_child_sessions",
    sql: `
      ALTER TABLE agent_run_content_store RENAME TO agent_run_content_before_sessions;
      DROP INDEX agent_run_content_subject_idx;
      CREATE TABLE agent_run_content_store (
        content_id TEXT PRIMARY KEY CHECK(length(trim(content_id)) > 0),
        run_id TEXT NOT NULL CHECK(length(trim(run_id)) > 0),
        subject_type TEXT NOT NULL CHECK(length(trim(subject_type)) > 0),
        subject_id TEXT NOT NULL CHECK(length(trim(subject_id)) > 0),
        content_kind TEXT NOT NULL CHECK(content_kind IN ('admitted-context', 'result', 'managed-session', 'managed-conversation')),
        body_text TEXT NOT NULL CHECK(length(body_text) > 0 AND length(body_text) <= 131072),
        created_at TEXT NOT NULL
      ) STRICT;
      INSERT INTO agent_run_content_store SELECT * FROM agent_run_content_before_sessions;
      DROP TABLE agent_run_content_before_sessions;
      CREATE INDEX agent_run_content_subject_idx ON agent_run_content_store(subject_type, subject_id);
    `,
  },
  {
    version: 70,
    name: "preserve_managed_child_provider_identities",
    sql: `
      ALTER TABLE agent_run_content_store RENAME TO agent_run_content_before_identities;
      DROP INDEX agent_run_content_subject_idx;
      CREATE TABLE agent_run_content_store (
        content_id TEXT PRIMARY KEY CHECK(length(trim(content_id)) > 0),
        run_id TEXT NOT NULL CHECK(length(trim(run_id)) > 0),
        subject_type TEXT NOT NULL CHECK(length(trim(subject_type)) > 0),
        subject_id TEXT NOT NULL CHECK(length(trim(subject_id)) > 0),
        content_kind TEXT NOT NULL CHECK(content_kind IN ('admitted-context', 'result', 'managed-session', 'managed-conversation', 'managed-provider-identity')),
        body_text TEXT NOT NULL CHECK(length(body_text) > 0 AND length(body_text) <= 131072),
        created_at TEXT NOT NULL
      ) STRICT;
      INSERT INTO agent_run_content_store SELECT * FROM agent_run_content_before_identities;
      DROP TABLE agent_run_content_before_identities;
      CREATE INDEX agent_run_content_subject_idx
        ON agent_run_content_store(subject_type, subject_id);
    `,
  },
  {
    version: 71,
    name: "preserve_child_result_evidence",
    sql: `
      ALTER TABLE agent_run_content_store RENAME TO agent_run_content_before_evidence;
      DROP INDEX agent_run_content_subject_idx;
      CREATE TABLE agent_run_content_store (
        content_id TEXT PRIMARY KEY CHECK(length(trim(content_id)) > 0),
        run_id TEXT NOT NULL CHECK(length(trim(run_id)) > 0),
        subject_type TEXT NOT NULL CHECK(length(trim(subject_type)) > 0),
        subject_id TEXT NOT NULL CHECK(length(trim(subject_id)) > 0),
        content_kind TEXT NOT NULL CHECK(content_kind IN ('admitted-context', 'result', 'managed-session', 'managed-conversation', 'managed-provider-identity', 'result-evidence')),
        body_text TEXT NOT NULL CHECK(length(body_text) > 0 AND length(body_text) <= 131072),
        created_at TEXT NOT NULL
      ) STRICT;
      INSERT INTO agent_run_content_store SELECT * FROM agent_run_content_before_evidence;
      DROP TABLE agent_run_content_before_evidence;
      CREATE INDEX agent_run_content_subject_idx
        ON agent_run_content_store(subject_type, subject_id);
    `,
  },
  {
    version: 72,
    name: "preserve_child_generation_reviews",
    sql: `
      ALTER TABLE agent_run_content_store RENAME TO agent_run_content_before_reviews;
      DROP INDEX agent_run_content_subject_idx;
      CREATE TABLE agent_run_content_store (
        content_id TEXT PRIMARY KEY CHECK(length(trim(content_id)) > 0),
        run_id TEXT NOT NULL CHECK(length(trim(run_id)) > 0),
        subject_type TEXT NOT NULL CHECK(length(trim(subject_type)) > 0),
        subject_id TEXT NOT NULL CHECK(length(trim(subject_id)) > 0),
        content_kind TEXT NOT NULL CHECK(content_kind IN ('admitted-context', 'result', 'managed-session', 'managed-conversation', 'managed-provider-identity', 'result-evidence', 'result-review')),
        body_text TEXT NOT NULL CHECK(length(body_text) > 0 AND length(body_text) <= 131072),
        created_at TEXT NOT NULL
      ) STRICT;
      INSERT INTO agent_run_content_store SELECT * FROM agent_run_content_before_reviews;
      DROP TABLE agent_run_content_before_reviews;
      CREATE INDEX agent_run_content_subject_idx
        ON agent_run_content_store(subject_type, subject_id);
    `,
  },
  {
    version: 73,
    name: "record_usage_cost",
    sql: `ALTER TABLE usage_record_projection
      ADD COLUMN cost_usd_micros INTEGER CHECK(cost_usd_micros IS NULL OR cost_usd_micros >= 0);
      ALTER TABLE usage_record_projection
      ADD COLUMN cost_kind TEXT CHECK(cost_kind IS NULL OR cost_kind IN ('provider-recorded', 'api-estimate'));`,
  },
  {
    version: 74,
    name: "create_extension_tool_grant_projection",
    sql: `
      CREATE TABLE extension_tool_grant_projection (
        grant_id TEXT PRIMARY KEY CHECK(length(trim(grant_id)) > 0),
        project_id TEXT NOT NULL CHECK(length(trim(project_id)) > 0),
        extension_id TEXT NOT NULL CHECK(length(trim(extension_id)) > 0),
        package_id TEXT NOT NULL CHECK(length(trim(package_id)) > 0),
        component_id TEXT NOT NULL CHECK(length(trim(component_id)) > 0),
        mcp_tool_name TEXT NOT NULL CHECK(length(trim(mcp_tool_name)) > 0),
        package_version TEXT NOT NULL CHECK(length(trim(package_version)) > 0),
        package_digest TEXT NOT NULL CHECK(length(trim(package_digest)) > 0),
        definition_digest TEXT NOT NULL CHECK(length(trim(definition_digest)) > 0),
        revocation_reason TEXT CHECK(revocation_reason IS NULL OR revocation_reason IN ('person', 'plugin-uninstalled', 'trust-revoked', 'rolled-back')),
        granted_at TEXT NOT NULL CHECK(length(trim(granted_at)) > 0),
        aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
        last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
      ) STRICT;
      CREATE INDEX extension_tool_grant_extension_idx
        ON extension_tool_grant_projection(extension_id);
    `,
  },
  {
    version: 75,
    name: "record_external_content_ingestion_time",
    // Nullable on purpose: a row projected before this migration keeps no
    // time until the projection is rebuilt, and the read reports it without
    // one. The taint rows gate approvals, so nothing here resets them.
    sql: `ALTER TABLE thread_external_content_ingestion_projection
      ADD COLUMN ingested_at TEXT CHECK(ingested_at IS NULL OR length(trim(ingested_at)) > 0);`,
  },
  {
    version: 76,
    name: "record_extension_grant_end",
    // The package projection now notes the latest uninstall, rollback, or
    // trust withdrawal so a grant journaled before it stops standing. An
    // upgraded database has its checkpoint at the journal head and the
    // projection ignores events at or below a row's version, so the rows are
    // cleared along with the checkpoint to replay that history into them.
    sql: `
      DELETE FROM extension_package_projection;
      DELETE FROM projection_checkpoints WHERE projection_name = 'extensions';
    `,
  },
  {
    version: 77,
    name: "drop_superseded_chat_turns_from_transcript_search",
    // Search used to index every turn, so an edited message stayed findable by
    // its old text and the hit could never be revealed. An edit supersedes the
    // revised turn and every turn after it, up to the edit itself. The chat
    // service only edits an active turn, so that range is exactly the turns
    // the thread no longer shows. New edits drop their rows as they are projected.
    sql: `
      DELETE FROM chat_transcript_search_projection
      WHERE EXISTS (
        SELECT 1
        FROM chat_turn_projection AS indexed
        INNER JOIN chat_turn_projection AS edit
          ON edit.thread_id = indexed.thread_id
        INNER JOIN chat_turn_projection AS revised
          ON revised.thread_id = edit.thread_id
          AND revised.turn_id = json_extract(edit.turn_json, '$.supersedes')
        WHERE indexed.turn_id = chat_transcript_search_projection.turn_id
          AND revised.sequence <= indexed.sequence
          AND indexed.sequence < edit.sequence
      );
    `,
  },
  {
    version: 78,
    name: "create_remote_server_grant_projection",
    sql: REMOTE_SERVER_GRANT_PROJECTION_SQL,
  },
  {
    version: 79,
    name: "index_event_journal_type_sequence",
    // Startup rebuilds each in-memory store from its own aggregate type in
    // journal order. The other indexes that lead with the type are not in
    // sequence order, so every batch read and sorted all of the type's rows
    // after the cursor: about 1.3 s per 1,000-row batch on a 500,000-row type,
    // which made rebuilding a large type quadratic.
    //
    // The condition is always true (the column's CHECK) and is there so only a
    // query that repeats it can use the index. Without it the planner chose
    // this index for the thread reads too, trading their thread-and-kind
    // lookups for a walk over every row of the type after the cursor.
    sql: `CREATE INDEX event_journal_type_sequence ON event_journal (aggregate_type, global_sequence)
      WHERE aggregate_version > 0;`,
  },
  {
    version: 80,
    name: "index_event_journal_thread_sequence",
    // A thread's whole history is read in journal order, 1,000 rows a batch.
    // The thread indexes put the event or result kind before the sequence, so
    // every batch walked all of the thread's rows and sorted them to find the
    // ones after the cursor: about 1.6 s per read of a 2,000-turn Code thread
    // (28,000 rows) on a loaded machine, and a window's board and sidebar
    // read every thread's history every few seconds.
    sql: `CREATE INDEX event_journal_thread_sequence ON event_journal (
      aggregate_type, CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.threadId') END,
      global_sequence
    );`,
  },
  {
    version: 81,
    name: "index_event_journal_occurred_at",
    // The diagnostics export and Settings count the last 14 days of events per
    // aggregate kind. Without a time index that is a scan of every journal row;
    // this covering index answers it from the newest entries alone.
    sql: `CREATE INDEX event_journal_occurred_at ON event_journal (occurred_at, aggregate_type);`,
  },
  {
    version: 82,
    name: "allow_projectless_chat_validation_evidence",
    sql: `
CREATE TABLE validation_evidence_projection_next (
  plan_id TEXT PRIMARY KEY CHECK(length(trim(plan_id)) > 0),
  schema_version INTEGER NOT NULL CHECK(schema_version > 0),
  host_id TEXT NOT NULL CHECK(length(trim(host_id)) > 0),
  mode TEXT NOT NULL CHECK(mode IN ('chat', 'work', 'code')),
  project_id TEXT CHECK(project_id IS NULL OR length(trim(project_id)) > 0)
    CHECK(mode = 'chat' OR project_id IS NOT NULL),
  root_id TEXT CHECK(root_id IS NULL OR length(trim(root_id)) > 0),
  worktree_id TEXT CHECK(worktree_id IS NULL OR length(trim(worktree_id)) > 0),
  provider_instance_id TEXT NOT NULL CHECK(length(trim(provider_instance_id)) > 0),
  extension_kind TEXT NOT NULL CHECK(extension_kind IN ('core', 'trusted-extension')),
  extension_id TEXT CHECK(extension_id IS NULL OR length(trim(extension_id)) > 0),
  plan_json TEXT CHECK(plan_json IS NULL OR json_valid(plan_json)),
  timeline_json TEXT NOT NULL CHECK(json_valid(timeline_json)),
  steps_json TEXT NOT NULL CHECK(json_valid(steps_json)),
  overall_outcome TEXT NOT NULL CHECK(overall_outcome IN (
    'passed', 'failed', 'inconclusive', 'unavailable', 'interrupted', 'skipped'
  )),
  report_json TEXT CHECK(report_json IS NULL OR json_valid(report_json)),
  aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
  last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
  plan_sequence INTEGER NOT NULL DEFAULT 0 CHECK(plan_sequence >= 0)
) STRICT;

INSERT INTO validation_evidence_projection_next (plan_id, schema_version, host_id, mode, project_id, root_id, worktree_id, provider_instance_id, extension_kind, extension_id, plan_json, timeline_json, steps_json, overall_outcome, report_json, aggregate_version, last_sequence, plan_sequence)
SELECT plan_id, schema_version, host_id, mode, project_id, root_id, worktree_id, provider_instance_id, extension_kind, extension_id, plan_json, timeline_json, steps_json, overall_outcome, report_json, aggregate_version, last_sequence, plan_sequence FROM validation_evidence_projection;
DROP TABLE validation_evidence_projection;
ALTER TABLE validation_evidence_projection_next RENAME TO validation_evidence_projection;
CREATE INDEX validation_evidence_authority_idx
  ON validation_evidence_projection(
    host_id, mode, project_id, root_id, worktree_id, provider_instance_id,
    extension_kind, extension_id
  );
`,
  },
  {
    version: 83,
    name: "create_extension_project_pin_projection",
    sql: `
      CREATE TABLE extension_project_pin_projection (
        project_id TEXT NOT NULL CHECK(length(trim(project_id)) > 0),
        extension_id TEXT NOT NULL CHECK(length(trim(extension_id)) > 0),
        pinned INTEGER NOT NULL CHECK(pinned IN (0, 1)),
        aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
        last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
        PRIMARY KEY (project_id, extension_id)
      ) STRICT;
      CREATE INDEX extension_project_pin_extension_idx
        ON extension_project_pin_projection(extension_id);
    `,
  },
  {
    version: 84,
    name: "queue_unrecorded_session_sweep",
    // Single-use sessions once journaled a Claude resume identity and an
    // Octant Harness transcript under a random id no thread records, so no
    // purge reaches them. The sweep needs a scan SQL cannot express, so this
    // only queues it; startup runs it once and clears the row in the same
    // transaction as its erasure.
    sql: `
      CREATE TABLE pending_session_sweep (
        sweep TEXT PRIMARY KEY CHECK(sweep = 'unrecorded-sessions')
      ) STRICT;
      INSERT INTO pending_session_sweep (sweep) VALUES ('unrecorded-sessions');
    `,
  },
  {
    version: 85,
    name: "open_provider_driver_kind",
    sql: OPEN_PROVIDER_DRIVER_KIND_SQL,
  },
  {
    version: 86,
    name: "create_ssh_target_projection",
    sql: `
      CREATE TABLE ssh_target_projection (
        target_id TEXT PRIMARY KEY CHECK(length(trim(target_id)) > 0),
        target_json TEXT NOT NULL CHECK(json_valid(target_json)),
        registered_at TEXT NOT NULL CHECK(length(trim(registered_at)) > 0),
        attestation_json TEXT CHECK(attestation_json IS NULL OR json_valid(attestation_json)),
        attested_at TEXT,
        aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
        last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
      ) STRICT;
      CREATE TABLE ssh_remote_project_projection (
        project_id TEXT PRIMARY KEY CHECK(length(trim(project_id)) > 0),
        target_id TEXT NOT NULL CHECK(length(trim(target_id)) > 0),
        project_json TEXT NOT NULL CHECK(json_valid(project_json)),
        aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
        last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
      ) STRICT;
      CREATE INDEX ssh_remote_project_target_idx ON ssh_remote_project_projection(target_id);
    `,
  },
  {
    version: 87,
    name: "create_ssh_remote_worktree_and_terminal_projection",
    sql: `
      CREATE TABLE ssh_remote_worktree_projection (
        worktree_id TEXT PRIMARY KEY CHECK(length(trim(worktree_id)) > 0),
        project_id TEXT NOT NULL CHECK(length(trim(project_id)) > 0),
        worktree_json TEXT NOT NULL CHECK(json_valid(worktree_json)),
        aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
        last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
      ) STRICT;
      CREATE INDEX ssh_remote_worktree_project_idx ON ssh_remote_worktree_projection(project_id);
      CREATE TABLE ssh_remote_terminal_projection (
        terminal_id TEXT PRIMARY KEY CHECK(length(trim(terminal_id)) > 0),
        project_id TEXT NOT NULL CHECK(length(trim(project_id)) > 0),
        state TEXT NOT NULL CHECK(state IN ('running', 'ended')),
        aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
        last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
      ) STRICT;
    `,
  },
  {
    version: 88,
    name: "create_ssh_target_runtime_binary_projection",
    sql: `
      CREATE TABLE ssh_target_runtime_binary_projection (
        target_id TEXT NOT NULL CHECK(length(trim(target_id)) > 0),
        provider_instance_id TEXT NOT NULL CHECK(length(trim(provider_instance_id)) > 0),
        path TEXT NOT NULL CHECK(length(trim(path)) > 0),
        aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
        last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
        PRIMARY KEY (target_id, provider_instance_id)
      ) STRICT;
    `,
  },
  {
    version: 89,
    name: "index_event_journal_aggregate_sequence",
    // A held chat event stream wakes on every machine change, and its frames
    // journal on several aggregates — the thread's own events, its work-list
    // and follow-up entries, its context ledger — all keyed by the thread id
    // in aggregate_id. The payload threadId index serves Code operations, but
    // chat payloads carry the thread inside their objects, so a chat stream
    // replayed the whole journal to find its own rows, decoding every other
    // thread's deltas on each wake. This index answers each wake from the
    // thread's own rows alone.
    sql: `CREATE INDEX event_journal_aggregate_sequence ON event_journal (
      aggregate_type, aggregate_id, global_sequence
    );`,
  },
  {
    version: 90,
    name: "drop_ssh_target_projections",
    // Remote SSH environments are gone and no projection fills these tables.
    // Their events stay in the journal as retired names, so a rebuild needs
    // nothing from them. Migrations 86 to 88 stay as they were written.
    sql: `
      DROP INDEX ssh_remote_project_target_idx;
      DROP INDEX ssh_remote_worktree_project_idx;
      DROP TABLE ssh_target_runtime_binary_projection;
      DROP TABLE ssh_remote_terminal_projection;
      DROP TABLE ssh_remote_worktree_projection;
      DROP TABLE ssh_remote_project_projection;
      DROP TABLE ssh_target_projection;
    `,
  },
  {
    version: 91,
    name: "create_host_memory_limits_projection",
    sql: HOST_MEMORY_LIMITS_PROJECTION_SQL,
  },
  {
    version: 92,
    name: "create_thread_native_setup_projection",
    sql: `
      CREATE TABLE thread_native_setup_projection (
        thread_id TEXT PRIMARY KEY CHECK(length(trim(thread_id)) > 0),
        choice TEXT NOT NULL CHECK(choice IN ('on', 'off', 'inherit')),
        aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
        last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
      ) STRICT;
    `,
  },
  {
    version: 93,
    name: "create_bundled_plugin_switch_projection",
    sql: `
      CREATE TABLE bundled_plugin_switch_projection (
        extension_id TEXT PRIMARY KEY CHECK(length(trim(extension_id)) > 0),
        desired INTEGER NOT NULL CHECK(desired IN (0, 1)),
        aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
        last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
      ) STRICT;
    `,
  },
  {
    version: 94,
    name: "create_coordinator_count_store",
    // A coordinator's hourly start and wake bounds and its hop count were
    // held in memory, so a restart let a chain of wake turns start counting
    // again from zero. These are host-local counters, not journaled facts:
    // nothing replays them, and a row older than an hour bounds nothing.
    sql: `
      CREATE TABLE coordinator_count_store (
        thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
        kind TEXT NOT NULL CHECK(kind IN ('start', 'wake')),
        at INTEGER NOT NULL CHECK(at >= 0)
      ) STRICT;
      CREATE INDEX coordinator_count_store_thread_idx
        ON coordinator_count_store(thread_id, kind, at);
      CREATE TABLE coordinator_host_turn_store (
        thread_id TEXT PRIMARY KEY CHECK(length(trim(thread_id)) > 0),
        operation_id TEXT NOT NULL CHECK(length(trim(operation_id)) > 0),
        hop INTEGER NOT NULL CHECK(hop >= 0)
      ) STRICT;
    `,
  },
  {
    version: 95,
    name: "create_agent_access",
    // Agent grants and the threads each agent started are journaled facts with
    // rebuildable rows. A grant's bearer key hash and its last use are host
    // state, not facts: they never enter the journal, and a reset forgets them
    // the way the remote session store forgets sessions.
    sql: `
      CREATE TABLE agent_access_grant_projection (
        grant_id TEXT PRIMARY KEY CHECK(length(grant_id) = 36),
        scope_id TEXT NOT NULL UNIQUE CHECK(length(scope_id) = 36),
        state TEXT NOT NULL CHECK(state IN ('active', 'revoked')),
        grant_json TEXT NOT NULL CHECK(json_valid(grant_json)),
        aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
        last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
      ) STRICT;
      CREATE TABLE agent_access_thread_projection (
        thread_id TEXT PRIMARY KEY CHECK(length(trim(thread_id)) > 0),
        grant_id TEXT NOT NULL CHECK(length(grant_id) = 36),
        mode TEXT NOT NULL CHECK(mode IN ('chat', 'work', 'code')),
        project_id TEXT CHECK(project_id IS NULL OR length(trim(project_id)) > 0),
        started_at TEXT NOT NULL CHECK(length(trim(started_at)) > 0),
        last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
      ) STRICT;
      CREATE INDEX agent_access_thread_grant_idx
        ON agent_access_thread_projection(grant_id, last_sequence);
      CREATE TABLE agent_access_credential_store (
        grant_id TEXT PRIMARY KEY CHECK(length(grant_id) = 36),
        salt TEXT CHECK(salt IS NULL OR length(salt) = 32),
        hash TEXT CHECK(hash IS NULL OR length(hash) = 64),
        last_used_at TEXT,
        last_source_class TEXT CHECK(
          last_source_class IS NULL OR last_source_class IN ('lan-private', 'tailscale')
        )
      ) STRICT;
    `,
  },
  {
    version: 96,
    name: "create_journal_verification_watermark",
    // The sequence startup last verified the journal through, so the next
    // start decodes only the rows after it. Disposable: deleting the row only
    // makes the next start slower. Any rewrite or delete of a journal row
    // clears it in the same transaction, whichever code path made the change.
    sql: `
      CREATE TABLE journal_verification_watermark (
        singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
        verified_through INTEGER NOT NULL CHECK(verified_through >= 0),
        fingerprint TEXT NOT NULL CHECK(length(fingerprint) > 0),
        verified_at TEXT NOT NULL
      ) STRICT;
      CREATE TRIGGER event_journal_update_clears_verification_watermark
        AFTER UPDATE ON event_journal
        BEGIN DELETE FROM journal_verification_watermark; END;
      CREATE TRIGGER event_journal_delete_clears_verification_watermark
        AFTER DELETE ON event_journal
        BEGIN DELETE FROM journal_verification_watermark; END;
    `,
  },
  {
    version: 97,
    name: "create_agent_access_turns",
    // The turns an outside agent sent, keyed by the id each turn record keeps
    // (a Code operation id, a Chat submission id, a Work turn id), so a
    // transcript can name the agent as a turn's sender. Rebuilt from the
    // agent-access journal events like the other agent-access rows.
    sql: `
      CREATE TABLE agent_access_turn_projection (
        thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
        turn_key TEXT NOT NULL CHECK(length(turn_key) = 36),
        grant_id TEXT NOT NULL CHECK(length(grant_id) = 36),
        mode TEXT NOT NULL CHECK(mode IN ('chat', 'work', 'code')),
        sent_at TEXT NOT NULL CHECK(length(trim(sent_at)) > 0),
        last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
        PRIMARY KEY (thread_id, turn_key)
      ) STRICT;
      CREATE INDEX agent_access_turn_sequence_idx
        ON agent_access_turn_projection(last_sequence);
    `,
  },
  {
    version: 99,
    name: "create_chat_streamed_response_refs",
    // A streamed delta's reference, one row per delta, so applying a delta
    // costs the same however long the reply already is. Reads fold these
    // rows onto the attempt; the next whole attempt event carries them and
    // removes them. Rebuilt from the Chat journal like the attempt rows.
    sql: `
      CREATE TABLE chat_streamed_response_projection (
        attempt_id TEXT NOT NULL CHECK(length(attempt_id) = 36),
        thread_id TEXT NOT NULL CHECK(length(thread_id) = 36),
        content_id TEXT NOT NULL CHECK(length(content_id) = 36),
        response_ref_json TEXT NOT NULL CHECK(json_valid(response_ref_json)),
        updated_at TEXT NOT NULL CHECK(length(trim(updated_at)) > 0),
        last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
        PRIMARY KEY (attempt_id, last_sequence)
      ) STRICT;
      CREATE INDEX chat_streamed_response_thread_idx
        ON chat_streamed_response_projection(thread_id);
    `,
  },
  {
    version: 100,
    name: "create_code_restart_continuation_store",
    // The crash-loop guard for continuing a Code turn a restart cut off: the
    // continuation the host last started on each thread and how many of its
    // chain a restart has cut off. Host-local, not a journaled fact: it must
    // survive exactly the restart it counts, and nothing replays it.
    sql: `
      CREATE TABLE code_restart_continuation_store (
        thread_id TEXT PRIMARY KEY CHECK(length(trim(thread_id)) > 0),
        operation_id TEXT NOT NULL CHECK(length(trim(operation_id)) > 0),
        attempts INTEGER NOT NULL CHECK(attempts > 0)
      ) STRICT;
    `,
  },
  {
    version: 101,
    name: "widen_extension_tool_grants_to_servers_and_the_account",
    // A grant may now be for the account (no Project) or for every tool of a
    // server (no tool name and no listing digest), and SQLite cannot drop NOT
    // NULL in place. The rows are rebuildable, so the table is recreated and
    // its checkpoint cleared to replay the grant events into it.
    sql: `
      DROP TABLE extension_tool_grant_projection;
      CREATE TABLE extension_tool_grant_projection (
        grant_id TEXT PRIMARY KEY CHECK(length(trim(grant_id)) > 0),
        project_id TEXT CHECK(project_id IS NULL OR length(trim(project_id)) > 0),
        extension_id TEXT NOT NULL CHECK(length(trim(extension_id)) > 0),
        package_id TEXT NOT NULL CHECK(length(trim(package_id)) > 0),
        component_id TEXT NOT NULL CHECK(length(trim(component_id)) > 0),
        mcp_tool_name TEXT CHECK(mcp_tool_name IS NULL OR length(trim(mcp_tool_name)) > 0),
        package_version TEXT NOT NULL CHECK(length(trim(package_version)) > 0),
        package_digest TEXT NOT NULL CHECK(length(trim(package_digest)) > 0),
        definition_digest TEXT CHECK(definition_digest IS NULL OR length(trim(definition_digest)) > 0),
        revocation_reason TEXT CHECK(revocation_reason IS NULL OR revocation_reason IN ('person', 'plugin-uninstalled', 'trust-revoked', 'rolled-back')),
        granted_at TEXT NOT NULL CHECK(length(trim(granted_at)) > 0),
        aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
        last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
        CHECK((mcp_tool_name IS NULL) = (definition_digest IS NULL))
      ) STRICT;
      CREATE INDEX extension_tool_grant_extension_idx
        ON extension_tool_grant_projection(extension_id);
      DELETE FROM projection_checkpoints WHERE projection_name = 'extension-tool-grants';
    `,
  },
  {
    version: 102,
    name: "record_extension_tool_answer_thread",
    // The answer a person gives a server on a thread that has read outside
    // content is now journaled beside the grants, for that thread alone.
    // Every row journaled before this names no thread, so none is replayed.
    sql: `
      ALTER TABLE extension_tool_grant_projection
        ADD COLUMN thread_id TEXT CHECK(thread_id IS NULL OR length(trim(thread_id)) > 0);
    `,
  },
  {
    version: 103,
    name: "create_thread_tool_call_records",
    // What Chat and Work tool calls were given and returned. A store, not a
    // projection: no event carries the text, so nothing rebuilds it and a
    // thread purge removes it for good. `thread_id` puts it in the purge's
    // sweep of thread-keyed rows.
    sql: `
      CREATE TABLE thread_tool_call_record_store (
        mode TEXT NOT NULL CHECK(mode IN ('chat', 'work')),
        thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
        turn_id TEXT NOT NULL CHECK(length(trim(turn_id)) > 0),
        tool_call_id TEXT NOT NULL CHECK(length(trim(tool_call_id)) > 0),
        tool_name TEXT NOT NULL CHECK(length(trim(tool_name)) > 0),
        input_text TEXT,
        input_truncated INTEGER NOT NULL CHECK(input_truncated IN (0, 1)),
        output_text TEXT,
        output_truncated INTEGER NOT NULL CHECK(output_truncated IN (0, 1)),
        output_withheld INTEGER NOT NULL CHECK(output_withheld IN (0, 1)),
        stored_bytes INTEGER NOT NULL CHECK(stored_bytes >= 0),
        recorded_at TEXT NOT NULL CHECK(length(trim(recorded_at)) > 0),
        PRIMARY KEY (mode, thread_id, turn_id, tool_call_id)
      ) STRICT;
    `,
  },
  {
    version: 104,
    name: "index_code_file_content_id",
    sql: `
      CREATE INDEX IF NOT EXISTS code_file_content_idx
        ON code_file_projection(content_id);
    `,
  },
  {
    version: 105,
    name: "record_agent_access_loopback_use",
    // An agent grant's key may now be used by an MCP client on this computer
    // over loopback, so its last use may come from there. A store, not a
    // projection: the bearer hashes are in no event, so the rows are copied.
    sql: `
      ALTER TABLE agent_access_credential_store RENAME TO agent_access_credential_before_loopback;
      CREATE TABLE agent_access_credential_store (
        grant_id TEXT PRIMARY KEY CHECK(length(grant_id) = 36),
        salt TEXT CHECK(salt IS NULL OR length(salt) = 32),
        hash TEXT CHECK(hash IS NULL OR length(hash) = 64),
        last_used_at TEXT,
        last_source_class TEXT CHECK(
          last_source_class IS NULL OR
          last_source_class IN ('loopback', 'lan-private', 'tailscale')
        )
      ) STRICT;
      INSERT INTO agent_access_credential_store
        (grant_id, salt, hash, last_used_at, last_source_class)
        SELECT grant_id, salt, hash, last_used_at, last_source_class
        FROM agent_access_credential_before_loopback;
      DROP TABLE agent_access_credential_before_loopback;
    `,
  },
  {
    version: 106,
    name: "create_code_transcript_search_projection",
    // Code message search. A projection under a new name, so it has no
    // checkpoint and the first start after this migration replays the whole
    // journal into it; no backfill is written here. `thread_id` puts its rows
    // in a thread purge's sweep.
    sql: `
      CREATE TABLE code_transcript_search_projection (
        operation_id TEXT NOT NULL CHECK(length(trim(operation_id)) > 0),
        content_role TEXT NOT NULL CHECK(content_role IN ('user', 'assistant')),
        thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
        start_sequence INTEGER NOT NULL CHECK(start_sequence > 0),
        part_count INTEGER NOT NULL CHECK(part_count >= 0),
        rewound INTEGER NOT NULL CHECK(rewound IN (0, 1)),
        body_text TEXT NOT NULL,
        search_text TEXT NOT NULL,
        last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
        PRIMARY KEY (operation_id, content_role)
      ) STRICT;
      CREATE INDEX code_transcript_search_thread_idx
        ON code_transcript_search_projection(thread_id, start_sequence);
    `,
  },
  {
    version: 107,
    name: "create_web_search_settings_projection",
    sql: `
      CREATE TABLE web_search_settings_projection (
        singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
        settings_json TEXT NOT NULL CHECK(json_valid(settings_json)),
        changed_at TEXT NOT NULL,
        aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
        last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
      ) STRICT;
    `,
  },
  {
    version: 108,
    name: "create_thread_search_index",
    // Search across Chat, Work and Code. A projection under a new name, so the
    // first start after this migration replays the journal into it. A document
    // is a thread's title, a turn's prompt or tool steps (joined from replaced
    // parts), or one streamed piece of a reply or terminal (a stream: rows
    // sharing `stream_key`, each written once). The trigram full-text index
    // matches any run of three or more characters, as the earlier LIKE search
    // did, without reading every row on each query. `thread_id` on both tables
    // puts them in a thread purge's sweep, and the triggers keep the index in
    // step with every delete, the sweep's included.
    sql: `
      CREATE TABLE thread_search_document (
        doc_id INTEGER PRIMARY KEY,
        doc_key TEXT NOT NULL UNIQUE CHECK(length(trim(doc_key)) > 0),
        mode TEXT NOT NULL CHECK(mode IN ('chat', 'work', 'code')),
        thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
        turn_key TEXT NOT NULL,
        anchor_id TEXT NOT NULL,
        field TEXT NOT NULL CHECK(field IN ('title', 'prompt', 'reply', 'tool', 'canvas')),
        stream_key TEXT NOT NULL,
        start_sequence INTEGER NOT NULL CHECK(start_sequence > 0),
        body TEXT NOT NULL
      ) STRICT;
      CREATE INDEX thread_search_document_thread_idx
        ON thread_search_document(mode, thread_id, turn_key, start_sequence);
      CREATE INDEX thread_search_document_stream_idx
        ON thread_search_document(stream_key, start_sequence);
      CREATE TABLE thread_search_part (
        part_key TEXT PRIMARY KEY CHECK(length(trim(part_key)) > 0),
        doc_key TEXT NOT NULL,
        thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
        position INTEGER NOT NULL,
        body TEXT NOT NULL
      ) STRICT;
      CREATE INDEX thread_search_part_doc_idx ON thread_search_part(doc_key, position);
      CREATE VIRTUAL TABLE thread_search_fts USING fts5(
        body,
        content = 'thread_search_document',
        content_rowid = 'doc_id',
        tokenize = 'trigram'
      );
      CREATE TRIGGER thread_search_document_ai AFTER INSERT ON thread_search_document BEGIN
        INSERT INTO thread_search_fts(rowid, body) VALUES (new.doc_id, new.body);
      END;
      CREATE TRIGGER thread_search_document_ad AFTER DELETE ON thread_search_document BEGIN
        INSERT INTO thread_search_fts(thread_search_fts, rowid, body)
          VALUES ('delete', old.doc_id, old.body);
      END;
      CREATE TRIGGER thread_search_document_au AFTER UPDATE OF body ON thread_search_document BEGIN
        INSERT INTO thread_search_fts(thread_search_fts, rowid, body)
          VALUES ('delete', old.doc_id, old.body);
        INSERT INTO thread_search_fts(rowid, body) VALUES (new.doc_id, new.body);
      END;
    `,
  },
  {
    version: 109,
    name: "record_code_turn_full_access_on_usage",
    // Whether a Code turn ran at Full access, so a spend ceiling reads an
    // unreported turn by the usage capability of the level it ran at: an ACP
    // release newer than the reviewed one measures usage at Full access only.
    // NULL means not recorded and reads as before. The boundary keeps every
    // turn already journaled when this build first ran on NULL, on rebuild
    // too: those Full access turns ran before the driver measured them, so
    // reading them as measured would make a lifetime ceiling refuse forever.
    sql: `
      ALTER TABLE usage_record_projection
        ADD COLUMN ran_at_full_access INTEGER CHECK(ran_at_full_access IN (0, 1));
      CREATE TABLE usage_turn_level_boundary (
        singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
        global_sequence INTEGER NOT NULL CHECK(global_sequence >= 0)
      ) STRICT;
      INSERT INTO usage_turn_level_boundary (singleton, global_sequence)
        SELECT 1, COALESCE(MAX(global_sequence), 0) FROM event_journal;
    `,
  },
  {
    version: 110,
    name: "create_code_home_activity_projection",
    // Code Home activity history. A projection under a new name, so the first
    // start after this migration replays the journal into it; no backfill is
    // written here. `code_home_activity_fact` holds one durable row per
    // delivery witness or settled run, keyed so repeated legitimate issue
    // closure dates and distinct Project/thread witnesses keep their own
    // rows. `code_home_activity_run` retains each run's current execution and
    // first recorded terminal so a rerun can clear and restatements cannot
    // move its finish time. `code_home_activity_thread` maps each mode's
    // thread to its Project for facts whose events do not carry it.
    sql: `
      CREATE TABLE code_home_activity_fact (
        kind TEXT NOT NULL CHECK(kind IN ('prs-merged', 'issues-closed', 'releases-published', 'runs')),
        identity TEXT NOT NULL CHECK(length(trim(identity)) > 0),
        occurred_at TEXT NOT NULL,
        thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
        project_id TEXT CHECK(project_id IS NULL OR length(project_id) = 36),
        metadata_json TEXT NOT NULL CHECK(json_valid(metadata_json)),
        PRIMARY KEY (kind, identity, occurred_at, thread_id)
      ) STRICT;
      CREATE INDEX code_home_activity_fact_kind_time_idx
        ON code_home_activity_fact(kind, occurred_at);
      CREATE TABLE code_home_activity_run (
        source TEXT NOT NULL CHECK(source IN ('code', 'chat', 'work', 'agent-run')),
        run_id TEXT NOT NULL CHECK(length(trim(run_id)) > 0),
        execution TEXT NOT NULL,
        thread_id TEXT,
        project_id TEXT CHECK(project_id IS NULL OR length(project_id) = 36),
        mode TEXT CHECK(mode IS NULL OR mode IN ('chat', 'work', 'code')),
        terminal_finish TEXT CHECK(terminal_finish IS NULL OR
          terminal_finish IN ('successful', 'failed', 'canceled')),
        terminal_at TEXT,
        stop_requested INTEGER NOT NULL DEFAULT 0 CHECK(stop_requested IN (0, 1)),
        PRIMARY KEY (source, run_id)
      ) STRICT;
      CREATE TABLE code_home_activity_thread (
        mode TEXT NOT NULL CHECK(mode IN ('chat', 'work', 'code')),
        thread_id TEXT NOT NULL,
        project_id TEXT CHECK(project_id IS NULL OR length(project_id) = 36),
        PRIMARY KEY (mode, thread_id)
      ) STRICT;
    `,
  },
  {
    version: 111,
    name: "drop_code_turn_full_access_from_usage",
    // The spend ceiling no longer reads an unreported Code turn by the level
    // it ran at, so nothing reads the column or the boundary version 109 added
    // for it. The column's only constraint is its own CHECK and no index,
    // view, or trigger names it, so SQLite drops it in place; every other
    // column of a projected row is kept, and a rebuild writes the same rows.
    // Before it goes, the unreported turns it read below Full access (a NULL
    // level read so too) are kept by id: the earlier rule left those turns
    // out on an ACP release whose usage was then read at Full access only,
    // and that release now reports usage at every level. Reading them as
    // measured would make a lifetime ceiling refuse forever over spend no
    // report can recover. A Code turn still open at the upgrade has no row
    // yet; restart recovery settles it afterwards, so its id is kept too when
    // its latest start read below Full access as the projection read it (a
    // start at or before the boundary recorded no level). An id that never
    // gets a row, or gets a reported one, changes nothing. The tables are not
    // projections, so a rebuild, which writes the same ids, keeps them.
    //
    // OpenCode reported reasoning apart from output, and the ceiling now sums
    // input and output only, reasoning being part of output for every runtime
    // (the OpenCode mapper adds it in from this build on). The rows its
    // instances wrote before, a removed instance's included, are kept by id
    // so the ceiling still adds their reasoning; a rebuild writes them from
    // the same journaled reports.
    sql: `
      CREATE TABLE usage_unreported_guarded_turn (
        reconciliation_id TEXT PRIMARY KEY
      ) STRICT;
      INSERT INTO usage_unreported_guarded_turn (reconciliation_id)
        SELECT reconciliation_id FROM usage_record_projection
        WHERE quality = 'unavailable' AND COALESCE(ran_at_full_access, 0) = 0;
      INSERT OR IGNORE INTO usage_unreported_guarded_turn (reconciliation_id)
        SELECT aggregate_id FROM event_journal
        WHERE aggregate_type = 'code-operation'
          AND event_name = 'code.operation-event-recorded@1'
          AND json_extract(payload_json, '$.event.kind') = 'conversation-turn-started'
          AND aggregate_id NOT IN (SELECT reconciliation_id FROM usage_record_projection)
        GROUP BY aggregate_id
        HAVING MAX(global_sequence) = MAX(CASE WHEN COALESCE(
          global_sequence > (SELECT global_sequence FROM usage_turn_level_boundary)
            AND json_extract(payload_json, '$.event.executionPolicy') = 'full-access',
          0) THEN NULL ELSE global_sequence END);
      CREATE TABLE usage_reasoning_outside_output (
        reconciliation_id TEXT PRIMARY KEY
      ) STRICT;
      INSERT INTO usage_reasoning_outside_output (reconciliation_id)
        SELECT reconciliation_id FROM usage_record_projection
        WHERE COALESCE(reasoning_tokens, 0) > 0
          AND provider_instance_id IN (
            SELECT instance_id FROM provider_instance_projection WHERE driver_kind = 'opencode'
            UNION
            SELECT aggregate_id FROM event_journal
            WHERE aggregate_type = 'provider-instance'
              AND event_name = 'provider.instance-created@1'
              AND json_extract(payload_json, '$.instance.driverKind') = 'opencode'
          );
      ALTER TABLE usage_record_projection DROP COLUMN ran_at_full_access;
      DROP TABLE usage_turn_level_boundary;
    `,
  },
  {
    version: 112,
    name: "create_remote_device_access_projection",
    // A paired device's access level and the host's remote access pause, both
    // kept by the remote-access projection. No journal written before this
    // migration holds either fact, and a device with no row reads as Full and
    // a host with no row as not paused, so nothing is backfilled.
    sql: `
      CREATE TABLE remote_device_access_level_projection (
        device_id TEXT PRIMARY KEY CHECK(length(trim(device_id)) > 0),
        host_id TEXT NOT NULL CHECK(length(trim(host_id)) > 0),
        access_level TEXT NOT NULL CHECK(access_level IN ('full', 'approve-and-steer', 'read-only')),
        changed_at TEXT NOT NULL
      ) STRICT;
      CREATE TABLE remote_access_pause_projection (
        pause_key TEXT PRIMARY KEY CHECK(pause_key = 'host'),
        host_id TEXT NOT NULL CHECK(length(trim(host_id)) > 0),
        paused INTEGER NOT NULL CHECK(paused IN (0, 1)),
        changed_at TEXT NOT NULL
      ) STRICT;
    `,
  },
  {
    // The pages of a thread's Browser pane a restart can offer back. No journal
    // written before this migration holds either event, so nothing is backfilled.
    version: 113,
    name: "create_browser_page_projection",
    sql: BROWSER_PAGE_PROJECTION_SQL,
  },
  {
    version: 114,
    name: "index_compaction_events_for_person_memory",
    // A thread's person-memory block is cut at its newest compaction, found on
    // every turn. A thread's context ledger and a harness session's transcript
    // hold every context event or message of the thread, so finding the one
    // compaction filtered the whole aggregate. These indexes hold only the
    // compaction rows, so the lookup reads one row whatever the thread's length.
    sql: `
      CREATE INDEX event_journal_context_compaction ON event_journal (aggregate_id, global_sequence)
        WHERE aggregate_type = 'context-ledger' AND event_name = 'context.compaction-completed@1';
      CREATE INDEX event_journal_harness_compaction ON event_journal (aggregate_id, global_sequence)
        WHERE aggregate_type = 'native-harness-transcript'
          AND event_name = 'native-harness-transcript-compacted@1';
    `,
  },
  {
    version: 115,
    name: "index_code_project_report_receipts",
    sql: `CREATE INDEX event_journal_code_project_report_receipt ON event_journal (
      json_extract(payload_json, '$.projectId'), aggregate_id,
      json_extract(payload_json, '$.turnId'), global_sequence
    ) WHERE aggregate_type = 'thread-finished-receipt'
      AND event_name = 'thread.finished-receipt-recorded@1'
      AND json_extract(payload_json, '$.mode') = 'code';`,
  },
  {
    version: 116,
    name: "add_automation_thread_finished_trigger",
    sql: `CREATE INDEX event_journal_automation_finish_wait ON event_journal (
      aggregate_id, global_sequence
    ) WHERE aggregate_type = 'automation-definition'
      AND event_name = 'automation-finish-wait-changed@1';`,
  },
  {
    version: 117,
    name: "create_push_delivery_recent_projection",
    sql: `
      CREATE TABLE push_delivery_recent (
        event_id TEXT PRIMARY KEY CHECK(length(trim(event_id)) > 0),
        host_id TEXT NOT NULL CHECK(length(trim(host_id)) > 0),
        device_id TEXT NOT NULL CHECK(length(trim(device_id)) > 0),
        thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
        kind TEXT NOT NULL CHECK(kind IN ('completion', 'waiting', 'failure', 'approval-needed')),
        outcome TEXT NOT NULL CHECK(outcome IN ('delivered', 'failed', 'rate-limited')),
        recorded_at TEXT NOT NULL CHECK(length(trim(recorded_at)) > 0),
        last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
      ) STRICT;
      CREATE INDEX push_delivery_recent_device_idx
        ON push_delivery_recent(host_id, device_id, recorded_at DESC, last_sequence DESC);
      CREATE INDEX push_delivery_recent_thread_idx
        ON push_delivery_recent(thread_id);
    `,
  },
  {
    version: 118,
    name: "index_cross_host_thread_reads",
    sql: `CREATE INDEX event_journal_hub_threads_read ON event_journal (
      aggregate_id, global_sequence
    ) WHERE aggregate_type = 'hub-threads-read'
      AND event_name = 'hub-and-spokes.threads-read@1';`,
  },
  {
    version: 119,
    name: "index_chat_attachments_and_citations_by_thread_turn",
    sql: `
      CREATE INDEX IF NOT EXISTS chat_attachment_projection_thread_turn_idx
        ON chat_attachment_projection(thread_id, turn_id);
      CREATE INDEX IF NOT EXISTS chat_citation_projection_thread_turn_idx
        ON chat_citation_projection(thread_id, turn_id);
    `,
  },
  {
    version: 120,
    name: "create_thread_background_task_store",
    // The background tasks each Work or Code thread's kept session runs, so
    // the thread's next turn after a restart hears which ones it cut off.
    // Host-local, not a journaled fact: a crash must leave it as it was, and
    // a lost row only loses the note.
    sql: `
      CREATE TABLE thread_background_task_store (
        mode TEXT NOT NULL CHECK(mode IN ('work', 'code')),
        thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
        tasks_json TEXT NOT NULL CHECK(json_valid(tasks_json)),
        recorded_at TEXT NOT NULL CHECK(length(trim(recorded_at)) > 0),
        cut_off INTEGER NOT NULL CHECK(cut_off IN (0, 1)),
        PRIMARY KEY (mode, thread_id)
      ) STRICT;
    `,
  },
  {
    version: 121,
    name: "create_usage_limit_default_store",
    // The stops the usage-limit defaults already armed, so a default the
    // person cancelled stays cancelled across a restart. Ids only, host-local,
    // not journaled; a lost row only means a stop may be armed once more.
    sql: `
      CREATE TABLE usage_limit_default_store (
        key TEXT PRIMARY KEY CHECK(length(trim(key)) > 0),
        thread_id TEXT CHECK(thread_id IS NULL OR length(trim(thread_id)) > 0),
        recorded_at TEXT NOT NULL CHECK(length(trim(recorded_at)) > 0)
      ) STRICT;
    `,
  },
  {
    version: 122,
    name: "accept_recurring_routines_in_their_thread",
    // Changes no table. Routines may now run every occurrence in their
    // origin thread, which an older build's decoder refuses; advancing the
    // version makes that build refuse the store instead of failing to read
    // the journal.
    sql: "SELECT 1;",
  },
  {
    version: 123,
    name: "create_thread_connector_app_store",
    // The interactive app a connector's tool named, kept beside its call. A
    // store, not a projection: the journal carries only the page digest, so
    // nothing rebuilds these rows and a thread purge removes them for good.
    // A page is kept once per thread however many calls draw it. Both tables
    // carry `thread_id`, which puts them in the purge's sweep.
    sql: `
      CREATE TABLE thread_connector_app_page_store (
        mode TEXT NOT NULL CHECK(mode IN ('chat', 'work', 'code')),
        thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
        page_digest TEXT NOT NULL CHECK(length(page_digest) = 64),
        page_html TEXT NOT NULL,
        page_bytes INTEGER NOT NULL CHECK(page_bytes >= 0),
        PRIMARY KEY (mode, thread_id, page_digest)
      ) STRICT;
      CREATE TABLE thread_connector_app_store (
        mode TEXT NOT NULL CHECK(mode IN ('chat', 'work', 'code')),
        thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
        turn_id TEXT NOT NULL CHECK(length(trim(turn_id)) > 0),
        tool_call_id TEXT NOT NULL CHECK(length(trim(tool_call_id)) > 0),
        page_digest TEXT NOT NULL CHECK(length(page_digest) = 64),
        input_json TEXT,
        result_json TEXT,
        left_out_json TEXT NOT NULL,
        extension_id TEXT NOT NULL,
        component_id TEXT NOT NULL,
        package_version TEXT NOT NULL,
        server_name TEXT NOT NULL,
        tool_name TEXT NOT NULL,
        resource_uri TEXT NOT NULL,
        domains_json TEXT NOT NULL,
        permissions_json TEXT NOT NULL,
        stored_bytes INTEGER NOT NULL CHECK(stored_bytes >= 0),
        recorded_at TEXT NOT NULL CHECK(length(trim(recorded_at)) > 0),
        PRIMARY KEY (mode, thread_id, turn_id, tool_call_id)
      ) STRICT;
    `,
  },
  {
    version: 124,
    name: "add_thread_connector_app_package_digest",
    // The package digest a connector call ran under, so an app's own tool
    // calls reach only a session of that exact package. An app kept before
    // this has none and asks for no call.
    sql: "ALTER TABLE thread_connector_app_store ADD COLUMN package_digest TEXT;",
  },
  {
    version: 125,
    name: "create_thread_connector_app_note_store",
    // The note a connector app left for the model, one per app call. A store,
    // not a projection: the journal never carries the note, so nothing
    // rebuilds these rows and a thread purge removes them for good. The
    // table carries `thread_id`, which puts it in the purge's sweep. Each
    // note names the connection its app came from, so a connection turned
    // Off, disabled or uninstalled sends the model none of its apps' notes.
    sql: `
      CREATE TABLE thread_connector_app_note_store (
        mode TEXT NOT NULL CHECK(mode IN ('chat', 'work', 'code')),
        thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
        turn_id TEXT NOT NULL CHECK(length(trim(turn_id)) > 0),
        tool_call_id TEXT NOT NULL CHECK(length(trim(tool_call_id)) > 0),
        server_name TEXT NOT NULL,
        note_text TEXT NOT NULL,
        recorded_at TEXT NOT NULL CHECK(length(trim(recorded_at)) > 0),
        extension_id TEXT NOT NULL,
        component_id TEXT NOT NULL,
        PRIMARY KEY (mode, thread_id, turn_id, tool_call_id)
      ) STRICT;
    `,
  },
  {
    version: 126,
    name: "index_context_summary_and_search_hot_paths",
    sql: `
      CREATE INDEX IF NOT EXISTS context_summary_provider_model_seq_idx
        ON context_summary_projection (provider_instance_id, model_id, last_sequence DESC, summary_id DESC);
      CREATE INDEX IF NOT EXISTS thread_search_document_mode_field_turn_idx
        ON thread_search_document (mode, field, turn_key);
      CREATE INDEX IF NOT EXISTS thread_search_document_field_turn_idx
        ON thread_search_document (field, turn_key);
    `,
  },
  {
    version: 127,
    name: "create_thread_folder_projection",
    sql: `
      CREATE TABLE thread_folder_projection (
        mode TEXT PRIMARY KEY CHECK(mode IN ('chat', 'work', 'code')),
        schema_version INTEGER NOT NULL CHECK(schema_version >= 1),
        state_json TEXT NOT NULL CHECK(json_valid(state_json)),
        aggregate_version INTEGER NOT NULL CHECK(aggregate_version >= 0)
      ) STRICT;
    `,
  },
  {
    version: 128,
    name: "keep_push_failure_category_in_recent_deliveries",
    // The receipt already carried why a notification failed; the projection
    // dropped it. Rows made before this are rebuilt from the journal.
    sql: `
      ALTER TABLE push_delivery_recent ADD COLUMN failure_category TEXT
        CHECK(failure_category IS NULL OR length(trim(failure_category)) > 0);
      DELETE FROM projection_checkpoints WHERE projection_name = 'push-delivery-recent';
    `,
  },
  {
    version: 129,
    name: "keep_last_push_delivery_without_a_thread",
    // A test notification and the held-back summary name no thread, so the
    // phone's Inbox never lists them, but they are a device's last result on
    // the desktop: without them a phone tested after registering read "No
    // notification sent yet". One row per device; rebuilt from the journal.
    sql: `
      CREATE TABLE push_delivery_last_without_thread (
        host_id TEXT NOT NULL CHECK(length(trim(host_id)) > 0),
        device_id TEXT NOT NULL CHECK(length(trim(device_id)) > 0),
        outcome TEXT NOT NULL CHECK(outcome IN ('delivered', 'failed', 'rate-limited')),
        failure_category TEXT CHECK(failure_category IS NULL OR length(trim(failure_category)) > 0),
        recorded_at TEXT NOT NULL CHECK(length(trim(recorded_at)) > 0),
        last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
        PRIMARY KEY (host_id, device_id)
      ) STRICT;
      DELETE FROM projection_checkpoints WHERE projection_name = 'push-delivery-recent';
    `,
  },
  {
    version: 130,
    name: "keep_direct_wake_reports",
    sql: `
      CREATE TABLE direct_wake_report (
        peer_id TEXT PRIMARY KEY,
        link_version INTEGER NOT NULL CHECK(link_version > 0),
        ticket TEXT NOT NULL,
        report_json TEXT NOT NULL CHECK(json_valid(report_json)),
        last_packet_at INTEGER
      ) STRICT;
    `,
  },
  {
    version: 131,
    name: "create_thread_read_position_projection",
    sql: `
      CREATE TABLE thread_read_position_projection (
        thread_id TEXT PRIMARY KEY CHECK(length(trim(thread_id)) > 0),
        mode TEXT NOT NULL CHECK(mode IN ('chat', 'work', 'code')),
        read_through INTEGER NOT NULL CHECK(read_through >= 0),
        marked_unread INTEGER NOT NULL CHECK(marked_unread IN (0, 1)),
        aggregate_version INTEGER NOT NULL CHECK(aggregate_version >= 1)
      ) STRICT;
      CREATE INDEX thread_read_position_projection_mode_idx
        ON thread_read_position_projection (mode);
    `,
  },
  {
    version: 133,
    name: "create_extension_new_thread_offer_projection",
    sql: `
      CREATE TABLE extension_new_thread_offer_projection (
        extension_id TEXT PRIMARY KEY CHECK(length(trim(extension_id)) > 0),
        offered INTEGER NOT NULL CHECK(offered IN (0, 1)),
        aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
        last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
      ) STRICT;
    `,
  },
  {
    version: 134,
    name: "create_agent_access_oauth_connection_store",
    // Apps signed in to an agent grant with OAuth, beside the direct keys'
    // hashes. A store, not a projection: the token hashes are in no event.
    // The registration (name and return addresses) is kept with the sign-in
    // that used it, so the app need not register again while signed in.
    sql: `
      CREATE TABLE agent_access_oauth_connection_store (
        connection_id TEXT PRIMARY KEY CHECK(length(connection_id) = 32),
        grant_id TEXT NOT NULL CHECK(length(grant_id) = 36),
        generation INTEGER NOT NULL CHECK(generation >= 1),
        client_id TEXT NOT NULL CHECK(length(client_id) = 32),
        client_name TEXT NOT NULL CHECK(length(client_name) BETWEEN 1 AND 80),
        redirect_uris_json TEXT NOT NULL CHECK(json_valid(redirect_uris_json)),
        return_address TEXT NOT NULL CHECK(length(return_address) > 0),
        origin TEXT NOT NULL CHECK(length(origin) > 0),
        origin_kind TEXT NOT NULL CHECK(origin_kind IN ('this-computer', 'tailscale')),
        salt TEXT NOT NULL CHECK(length(salt) = 32),
        hash TEXT NOT NULL CHECK(length(hash) = 64),
        signed_in_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        last_used_at TEXT,
        last_source_class TEXT CHECK(
          last_source_class IS NULL OR
          last_source_class IN ('loopback', 'lan-private', 'tailscale')
        )
      ) STRICT;
      CREATE INDEX agent_access_oauth_connection_grant_idx
        ON agent_access_oauth_connection_store(grant_id);
      CREATE INDEX agent_access_oauth_connection_client_idx
        ON agent_access_oauth_connection_store(client_id);
    `,
  },
  {
    version: 135,
    name: "record_why_a_work_turn_failed",
    // Changes no table. A Work turn a restart cut off, or whose host caller
    // withdrew it before its provider request, now records why in its
    // failure (`cause`), which an older build's decoder refuses; advancing
    // the version makes that build refuse the store instead of failing to
    // read the journal.
    sql: "SELECT 1;",
  },
  {
    version: 136,
    name: "accept_scripted_workflow_settings",
    // Changes no table. The shell settings gain the workflow switch and its
    // limits, and an older build's settings decoder refuses unknown fields;
    // advancing the version makes that build refuse the store instead of
    // failing to read the saved settings.
    sql: "SELECT 1;",
  },
  {
    version: 137,
    name: "create_work_turn_projection_snapshot",
    // The in-memory Work turn projection as it stood at a journal sequence, so
    // a start replays only the Work rows after it. Disposable: deleting the row
    // only makes the next start rebuild in full. Rewriting or deleting a row
    // the projection is built from clears it in the same transaction, whichever
    // code path made the change.
    sql: `
      CREATE TABLE work_turn_projection_snapshot (
        singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
        fingerprint TEXT NOT NULL CHECK(length(fingerprint) > 0),
        through_sequence INTEGER NOT NULL CHECK(through_sequence >= 0),
        schema_version INTEGER NOT NULL,
        state_json TEXT NOT NULL CHECK(json_valid(state_json)),
        written_at TEXT NOT NULL
      ) STRICT;
      CREATE TRIGGER event_journal_update_clears_work_turn_snapshot
        AFTER UPDATE ON event_journal
        WHEN OLD.aggregate_type IN (
          'work-turn', 'thread-message-steering', 'agent-result-steering', 'helper-question-steering'
        ) OR NEW.aggregate_type IN (
          'work-turn', 'thread-message-steering', 'agent-result-steering', 'helper-question-steering'
        )
        BEGIN DELETE FROM work_turn_projection_snapshot; END;
      CREATE TRIGGER event_journal_delete_clears_work_turn_snapshot
        AFTER DELETE ON event_journal
        WHEN OLD.aggregate_type IN (
          'work-turn', 'thread-message-steering', 'agent-result-steering', 'helper-question-steering'
        )
        BEGIN DELETE FROM work_turn_projection_snapshot; END;
    `,
  },
  {
    version: 138,
    name: "keep_code_reply_bursts_as_rows",
    // A streamed Code reply kept its text joined in one row per turn, so every
    // burst rewrote the whole reply: WAL written per burst grew from about
    // 160 KB to 494 KB by the 256th part. Each burst is now a row of its own,
    // joined on read. The view is replayed from the journal into the new shape
    // rather than converted here, so rebuild and replay keep the same rows.
    sql: `
      CREATE TABLE code_transcript_reply_part_projection (
        operation_id TEXT NOT NULL CHECK(length(trim(operation_id)) > 0),
        sequence INTEGER NOT NULL CHECK(sequence > 0),
        thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
        body_text TEXT NOT NULL,
        search_text TEXT NOT NULL,
        PRIMARY KEY (operation_id, sequence)
      ) STRICT;
      DELETE FROM code_transcript_search_projection;
      DELETE FROM projection_checkpoints WHERE projection_name = 'code-transcript-search';
    `,
  },
  {
    version: 139,
    name: "accept_scripted_workflow_commands",
    // A previous host cannot distinguish a command awaiting approval from
    // one that already ran. Refuse an older reader before journal replay.
    sql: "SELECT 1;",
  },
  {
    version: 140,
    name: "accept_automation_workflow_handoffs",
    // Only the journal payloads change. Older hosts must refuse the store
    // before replay rather than losing the evidence of a committed handoff.
    sql: "SELECT 1;",
  },
  {
    version: 141,
    name: "accept_workflow_pull_request_waits",
    // Older readers cannot fold the new wait events.
    sql: "SELECT 1;",
  },
  {
    version: 142,
    name: "record_code_thread_last_turn",
    // When a Code thread's last turn moved, beside the sequence of its latest
    // operation event of any kind. That sequence also moves when a window only
    // reads the thread's checkout, so a thread nobody had worked in read as
    // active. The projection keeps the column from here on. The threads that
    // already exist are filled here, from the journal through its thread and
    // kind indexes (migrations 61 and 63), with the kinds that count as a turn
    // as they stood when this was written. Rewinding the Code projection's
    // checkpoint would fill the column as well, but it replays every Code
    // event into the projection all of Code reads from.
    sql: `
      ALTER TABLE code_thread_activity_projection
        ADD COLUMN last_turn_at TEXT
          CHECK(last_turn_at IS NULL OR length(trim(last_turn_at)) > 0);

      UPDATE code_thread_activity_projection
         SET last_turn_at = (
           SELECT json_extract(turn.payload_json, '$.occurredAt')
             FROM event_journal AS turn
            WHERE turn.global_sequence = (
              SELECT max(latest.global_sequence) FROM (
                SELECT max(global_sequence) AS global_sequence
                  FROM event_journal
                 WHERE aggregate_type = 'code-operation'
                   AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.threadId') END
                       = code_thread_activity_projection.thread_id
                   AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.event.kind') END IN (
                     'conversation-turn-started', 'runtime-turn-started', 'provider-content',
                     'tool-activity', 'task-progress', 'task-list', 'child-activity',
                     'approval-requested', 'approval-reviewed', 'approval-answered',
                     'owner-approval-settled', 'input-requested',
                     'conversation-turn-stop-requested'
                   )
                UNION ALL
                SELECT max(global_sequence) AS global_sequence
                  FROM event_journal
                 WHERE aggregate_type = 'code-operation'
                   AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.threadId') END
                       = code_thread_activity_projection.thread_id
                   AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.event.kind') END
                       = 'input-settled'
                   AND json_extract(payload_json, '$.event.resolution') = 'answered'
                UNION ALL
                SELECT max(global_sequence) AS global_sequence
                  FROM event_journal
                 WHERE aggregate_type = 'code-operation'
                   AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.threadId') END
                       = code_thread_activity_projection.thread_id
                   AND CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.event.result.kind') END
                       = 'provider-turn-state'
                   AND coalesce(json_extract(payload_json, '$.event.result.failure.cause'), '') <> 'restart'
              ) AS latest
            )
         );
    `,
  },
  {
    version: 143,
    name: "accept_browser_page_tools_and_cloud_provisioning_settings",
    // Older hosts reject the two new shell settings during replay.
    sql: "SELECT 1;",
  },
  {
    version: 144,
    name: "accept_experimental_bot_identity_and_assignments",
    // Older readers reject the host switch and cannot replay bot records.
    sql: "SELECT 1;",
  },
  {
    version: 145,
    name: "accept_decision_resolutions",
    // Older readers cannot replay decision.resolved@1.
    sql: "SELECT 1;",
  },
  {
    version: 146,
    name: "store_personal_move_notes",
    sql: `
      CREATE TABLE updated_chat_content_store (
        content_id TEXT PRIMARY KEY CHECK(length(trim(content_id)) > 0),
        thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
        content_role TEXT NOT NULL CHECK(content_role IN ('user', 'assistant', 'research', 'snippet', 'move-note')),
        body_text TEXT NOT NULL,
        digest TEXT NOT NULL CHECK(length(digest) = 64),
        byte_length INTEGER NOT NULL CHECK(byte_length >= 0)
      ) STRICT;
      INSERT INTO updated_chat_content_store SELECT * FROM chat_content_store;
      DROP TABLE chat_content_store;
      ALTER TABLE updated_chat_content_store RENAME TO chat_content_store;
      CREATE INDEX chat_content_thread_idx ON chat_content_store(thread_id);
    `,
  },
  {
    version: 147,
    name: "retain_visual_origin_in_thread_search",
    // Old visuals have no reliable turn identity. Leave those rows intact as
    // standalone Canvases. The journal only starts naming turns on new writes.
    sql: "ALTER TABLE thread_search_document ADD COLUMN visual_turn_id TEXT;",
  },
  {
    version: 148,
    name: "accept_message_senders",
    // Older readers refuse a turn that names who sent its message, and the
    // receipts of messages an agent sent to another thread.
    sql: "SELECT 1;",
  },
  {
    version: 149,
    name: "project_threads_together",
    // The journal stream is a compatibility key. Very old hosts allowed the
    // same UUID in two streams. Keep both, including their distinct versions.
    // Existing transcript FKs follow the rename. Keep just the parent key,
    // never a second copy of a thread. The remaining folder snapshots are
    // projected from the journal on the first catch-up and every rebuild.
    sql: `
      CREATE TABLE thread_projection (
        thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
        aggregate_type TEXT NOT NULL CHECK(aggregate_type IN ('chat-thread', 'work-thread', 'code-thread')),
        project_id TEXT CHECK(project_id IS NULL OR length(trim(project_id)) > 0),
        checkout_id TEXT CHECK(checkout_id IS NULL OR length(trim(checkout_id)) > 0),
        lifecycle TEXT NOT NULL CHECK(lifecycle IN ('active', 'archived', 'deleting', 'deleted', 'waiting', 'interrupted')),
        schema_version INTEGER NOT NULL CHECK(schema_version > 0),
        thread_json TEXT NOT NULL CHECK(json_valid(thread_json)),
        aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
        updated_at TEXT NOT NULL,
        last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
        PRIMARY KEY (thread_id, aggregate_type),
        CHECK(aggregate_type = 'chat-thread' OR project_id IS NOT NULL),
        CHECK((aggregate_type = 'code-thread') = (checkout_id IS NOT NULL)),
        CHECK(CASE WHEN checkout_id IS NULL THEN lifecycle NOT IN ('waiting', 'interrupted')
                   ELSE lifecycle NOT IN ('deleting', 'deleted') END)
      ) STRICT;

      INSERT INTO thread_projection
        SELECT thread_id, 'chat-thread', project_id, NULL, lifecycle, schema_version,
               thread_json, aggregate_version, updated_at, last_sequence FROM chat_thread_projection;
      INSERT INTO thread_projection
        SELECT thread_id, 'code-thread', project_id, checkout_id, lifecycle, schema_version,
               thread_json, aggregate_version, updated_at, last_sequence FROM code_thread_projection;
      CREATE INDEX thread_by_project ON thread_projection(project_id, aggregate_type);
      CREATE INDEX thread_by_activity ON thread_projection(aggregate_type, lifecycle, updated_at DESC);

      DROP TABLE code_thread_projection;
      DROP INDEX chat_thread_lifecycle_updated_idx;
      DROP INDEX chat_thread_project_idx;
      ALTER TABLE chat_thread_projection RENAME TO thread_transcript_owner;
      -- Rebuild the key-only parent once. Defer the existing transcript
      -- references to the end of this migration transaction, when every
      -- copied key must be present again. No transcript child is replaced.
      PRAGMA defer_foreign_keys = ON;
      DROP TABLE thread_transcript_owner;
      CREATE TABLE thread_transcript_owner (
        thread_id TEXT PRIMARY KEY CHECK(length(trim(thread_id)) > 0)
      ) STRICT;
      INSERT INTO thread_transcript_owner(thread_id)
        SELECT thread_id FROM thread_projection WHERE aggregate_type = 'chat-thread';
      CREATE TRIGGER transcript_owner_insert AFTER INSERT ON thread_projection
        WHEN new.aggregate_type = 'chat-thread' BEGIN
          INSERT INTO thread_transcript_owner(thread_id) VALUES (new.thread_id);
        END;
      CREATE TRIGGER transcript_owner_delete AFTER DELETE ON thread_projection
        WHEN old.aggregate_type = 'chat-thread' BEGIN
          DELETE FROM thread_transcript_owner WHERE thread_id = old.thread_id;
        END;

      CREATE VIEW chat_thread_projection AS
        SELECT thread_id, project_id, lifecycle, schema_version, thread_json,
               aggregate_version, updated_at, last_sequence
        FROM thread_projection WHERE aggregate_type = 'chat-thread';
      CREATE VIEW code_thread_projection AS
        SELECT thread_id, project_id, checkout_id, lifecycle, schema_version, thread_json,
               aggregate_version, updated_at, last_sequence
        FROM thread_projection WHERE aggregate_type = 'code-thread';
    `,
  },
  {
    version: 150,
    name: "upgrade_saved_threads",
    sql: THREAD_STORAGE_MIGRATION_SQL,
  },
  {
    version: 151,
    name: "name_thread_records_by_binding",
    sql: THREAD_RECORD_MIGRATION_SQL,
  },
  {
    version: 152,
    name: "accept_the_worker_that_woke_its_coordinator",
    // Older readers refuse a wake whose sender names a worker.
    sql: "SELECT 1;",
  },
  {
    version: 153,
    name: "accept_remembered_backgrounds_and_hidden_row_displays",
    // Changes no table. The theme's application background gains `remembered`
    // and a sidebar thread row layout gains `hiddenDisplays`. An older build
    // refuses unknown fields; advancing the version makes that build refuse the
    // store instead of calling it damaged.
    sql: "SELECT 1;",
  },
  {
    version: 154,
    name: "create_agent_mutation_receipts",
    // Rebuildable SQLite projection for durable caller retry keys (`idempotencyKey`)
    // on `start_work` and `send_message`, projected from `agent-mutation-receipt`
    // journal events (`agent-access.mutation-claimed@1` and `mutation-settled@1`).
    // Stores digests, correlation IDs, and closed-enum refusal codes only — never
    // raw prompts, file paths, credentials, or provider payloads.
    sql: `
      CREATE TABLE agent_mutation_receipts (
        caller_id TEXT NOT NULL CHECK(length(trim(caller_id)) > 0),
        tool_name TEXT NOT NULL CHECK(tool_name IN ('start_work', 'send_message')),
        key_digest TEXT NOT NULL CHECK(length(key_digest) = 64),
        payload_digest TEXT NOT NULL CHECK(length(payload_digest) = 64),
        outcome TEXT NOT NULL CHECK(outcome IN ('pending', 'accepted', 'rejected', 'unconfirmed')),
        thread_id TEXT NOT NULL CHECK(length(thread_id) = 36),
        planned_turn_id TEXT NOT NULL CHECK(length(planned_turn_id) = 36),
        turn_id TEXT CHECK(turn_id IS NULL OR length(turn_id) = 36),
        mode TEXT NOT NULL CHECK(mode IN ('chat', 'work', 'code')),
        project_id TEXT CHECK(project_id IS NULL OR length(trim(project_id)) > 0),
        canonical_folder_root_digest TEXT CHECK(
          canonical_folder_root_digest IS NULL OR length(canonical_folder_root_digest) = 64
        ),
        planned_project_id TEXT CHECK(
          planned_project_id IS NULL OR length(trim(planned_project_id)) > 0
        ),
        created_project_id TEXT CHECK(
          created_project_id IS NULL OR length(trim(created_project_id)) > 0
        ),
        error_category TEXT CHECK(
          error_category IS NULL OR error_category IN (
            'invalid-argument', 'forbidden', 'not-found', 'conflict',
            'rate-limited', 'unconfirmed', 'unavailable', 'failed'
          )
        ),
        refusal_code TEXT CHECK(refusal_code IS NULL OR length(trim(refusal_code)) > 0),
        budget_charged_day TEXT CHECK(
          budget_charged_day IS NULL OR length(budget_charged_day) = 10
        ),
        budget_refunded INTEGER NOT NULL DEFAULT 0 CHECK(budget_refunded IN (0, 1)),
        claimed_at TEXT NOT NULL CHECK(length(trim(claimed_at)) > 0),
        expires_at TEXT NOT NULL CHECK(length(trim(expires_at)) > 0),
        tombstone_expires_at TEXT NOT NULL CHECK(length(trim(tombstone_expires_at)) > 0),
        settled_at TEXT CHECK(settled_at IS NULL OR length(trim(settled_at)) > 0),
        last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
        PRIMARY KEY (caller_id, tool_name, key_digest)
      ) STRICT;
      CREATE INDEX agent_mutation_receipts_caller_outcome_expires_idx
        ON agent_mutation_receipts(caller_id, outcome, expires_at);
      CREATE INDEX agent_mutation_receipts_caller_budget_idx
        ON agent_mutation_receipts(caller_id, budget_charged_day, budget_refunded);
    `,
  },
  {
    version: 155,
    name: "allow_queued_checkout_planner_proposals",
    // Extends checkout_planner_proposal_projection.status to permit 'queued'
    // for prerequisite-gated coordinator proposals approved without creating a
    // worker thread yet, and advances the store version for coordinatorAfter
    // and proposal edit/hold metadata.
    sql: `
      CREATE TABLE checkout_planner_proposal_projection_v155 (
        proposal_id TEXT PRIMARY KEY CHECK(length(trim(proposal_id)) > 0),
        project_id TEXT NOT NULL CHECK(length(trim(project_id)) > 0),
        status TEXT NOT NULL CHECK(status IN ('pending', 'confirmed', 'queued', 'declined')),
        schema_version INTEGER NOT NULL CHECK(schema_version > 0),
        proposal_json TEXT NOT NULL CHECK(json_valid(proposal_json)),
        aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
        last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
      ) STRICT;
      INSERT INTO checkout_planner_proposal_projection_v155 (
        proposal_id,
        project_id,
        status,
        schema_version,
        proposal_json,
        aggregate_version,
        last_sequence
      )
      SELECT
        proposal_id,
        project_id,
        status,
        schema_version,
        proposal_json,
        aggregate_version,
        last_sequence
      FROM checkout_planner_proposal_projection;
      DROP TABLE checkout_planner_proposal_projection;
      ALTER TABLE checkout_planner_proposal_projection_v155
        RENAME TO checkout_planner_proposal_projection;
      CREATE INDEX code_planner_proposal_project_status_idx
        ON checkout_planner_proposal_projection(project_id, status);
    `,
  },
  {
    version: 156,
    name: "add_extension_project_offer_mode",
    // The extension package projection now tracks monotonic `installGeneration`,
    // `installedAt`/`installedSequence`, and `reinstalledAt`/`reinstalledSequence`
    // from the authoritative journal. An upgraded database has its checkpoint
    // at the journal head and `ExtensionProjection` ignores events at or below
    // an existing row's `aggregate_version`, so clearing the projection rows
    // and checkpoint ensures startup catch-up replays lifecycle history and
    // produces the exact same reinstall metadata as a full rebuild (including
    // when trust revocation overwrote `grantsEnded`).
    sql: `
      ALTER TABLE extension_project_pin_projection
        ADD COLUMN mode TEXT NOT NULL DEFAULT 'inherit'
        CHECK(mode IN ('inherit', 'pin', 'suppress'));
      UPDATE extension_project_pin_projection
        SET mode = CASE WHEN pinned = 1 THEN 'pin' ELSE 'inherit' END;
      DELETE FROM extension_package_projection;
      DELETE FROM projection_checkpoints WHERE projection_name = 'extensions';
    `,
  },
  {
    version: 157,
    name: "accept_signal_background",
    // Changes no table. The application's background, and a Zen space's own, may
    // name the Signal picture, which an older build's decoder refuses; advancing
    // the version makes that build refuse the store instead of failing to read
    // the saved settings.
    sql: "SELECT 1;",
  },
  {
    version: 158,
    name: "accept_landscape_backgrounds",
    // Changes no table. The theme's application background gains three scenes
    // and `strength`. An older build refuses both; advancing the version makes
    // that build refuse the store instead of calling it damaged.
    sql: "SELECT 1;",
  },
  {
    version: 159,
    name: "accept_sea_landscapes",
    // Changes no table. The theme's application background gains two scenes, the
    // lighthouse and under the sea, that an older build refuses as it did the
    // three before them.
    sql: "SELECT 1;",
  },
  {
    version: 160,
    name: "accept_linked_pull_requests",
    // Changes no table. A thread's record gains the pull requests a person
    // linked to it by hand, which an older build's decoder refuses; advancing
    // the version makes that build refuse the store instead of losing the thread.
    sql: "SELECT 1;",
  },
  {
    version: 161,
    name: "accept_saved_notes",
    // Changes no table. The person's notes and prompts are events an older build
    // does not know; advancing the version makes that build refuse the store
    // instead of failing to read its journal.
    sql: "SELECT 1;",
  },
  {
    version: 162,
    name: "add_checkout_evidence_threads",
    // The threads a Code text was sent for. No event names a typed answer, or a
    // message that was reworded or refused before its turn, so a purge could
    // not tell whose they were.
    sql: `
      CREATE TABLE checkout_evidence_thread_store (
        thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
        content_id TEXT NOT NULL CHECK(length(trim(content_id)) > 0),
        PRIMARY KEY (thread_id, content_id)
      ) STRICT, WITHOUT ROWID;
      CREATE INDEX checkout_evidence_thread_content_idx
        ON checkout_evidence_thread_store(content_id);
    `,
  },
  {
    version: 163,
    name: "accept_voice_transcription_languages",
    // Changes no table. Voice settings gain `languages` when a person chooses
    // more than one dictation language, which an older build's decoder refuses;
    // advancing the version makes that build refuse the store instead of
    // calling it damaged.
    sql: "SELECT 1;",
  },
  {
    version: 164,
    name: "queue_purge_leftover_sweep",
    // Purges once left a thread's review comments, notes, goal, plan, to-dos
    // and requests, and its Code text. Finding them needs a scan SQL cannot
    // express, so this only queues it; startup runs it once and clears the row
    // in the same transaction as its erasure. A sweep still queued stays queued.
    sql: `
      CREATE TABLE pending_session_sweep_next (
        sweep TEXT PRIMARY KEY CHECK(sweep IN ('unrecorded-sessions', 'purge-leftovers'))
      ) STRICT;
      INSERT INTO pending_session_sweep_next (sweep) SELECT sweep FROM pending_session_sweep;
      INSERT INTO pending_session_sweep_next (sweep) VALUES ('purge-leftovers');
      DROP TABLE pending_session_sweep;
      ALTER TABLE pending_session_sweep_next RENAME TO pending_session_sweep;
    `,
  },
  {
    version: 165,
    name: "accept_managed_onepassword_journal_records",
    // Changes no table. Managed 1Password configuration, binding, and redacted
    // operation receipt records join `secret-store.recorded@1`, which an older
    // build's decoder refuses; advancing the version makes that build refuse
    // the store instead of failing to replay its journal.
    sql: "SELECT 1;",
  },
  {
    version: 166,
    name: "accept_signal_landscape",
    // Changes no table. The theme's application background gains one more scene,
    // Signal as a landscape, that an older build refuses as it did the ones
    // before it.
    sql: "SELECT 1;",
  },
  {
    version: 167,
    name: "accept_more_backgrounds",
    // Changes no table. The theme's application background gains five scenes and
    // five pictures, and a Zen space those and a ground that is drawn. An older
    // build refuses them as it did the ones before them.
    sql: "SELECT 1;",
  },
  {
    version: 168,
    name: "accept_octant_harness_settings",
    // Changes no table. The host's settings gain Octant Harness's switch and
    // limits, a model a price the person typed, blocked tools the harness's
    // own, and the journal the instructions for the harness alone. An older
    // build refuses each of them when it replays.
    sql: "SELECT 1;",
  },
  {
    version: 169,
    name: "index_open_checkout_planner_proposers",
    // Every thread list names the threads that left proposals open, in any
    // Project. This index holds open proposals only and answers from itself,
    // so the read never opens the proposals decided before.
    sql: `
      CREATE INDEX checkout_planner_proposal_open_proposer_idx
        ON checkout_planner_proposal_projection(
          status,
          json_extract(proposal_json, '$.fromCoordinator'),
          json_extract(proposal_json, '$.plannerThreadId')
        )
        WHERE status IN ('pending', 'queued');
    `,
  },
  {
    version: 170,
    name: "queue_unnamed_checkout_text_sweep",
    // Most of the checkout text an earlier purge left is named by no record. Like
    // the sweeps above it needs a scan SQL cannot express, so this only queues
    // it, and sweeps still queued stay queued.
    sql: `
      CREATE TABLE pending_session_sweep_next (
        sweep TEXT PRIMARY KEY
          CHECK(sweep IN ('unrecorded-sessions', 'purge-leftovers', 'unnamed-checkout-text'))
      ) STRICT;
      INSERT INTO pending_session_sweep_next (sweep) SELECT sweep FROM pending_session_sweep;
      INSERT INTO pending_session_sweep_next (sweep) VALUES ('unnamed-checkout-text');
      DROP TABLE pending_session_sweep;
      ALTER TABLE pending_session_sweep_next RENAME TO pending_session_sweep;
    `,
  },
];

interface AppliedMigrationRow {
  readonly version: number;
  readonly name: string;
  readonly checksum: string;
}

function checksum(sql: string): string {
  return createHash("sha256").update(sql).digest("hex");
}

function ensureMigrationHistoryTable(connection: SqliteConnection): void {
  connection.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL CHECK(length(trim(name)) > 0),
      checksum TEXT NOT NULL,
      applied_at TEXT NOT NULL
    ) STRICT;
  `);
}

/**
 * Validates that the recorded migration history is compatible with the known
 * migration set without applying anything. Fails closed for a downgraded store,
 * an unrecognized applied migration, or a changed checksum. Only creates the
 * (idempotent) history table, so a refused store is left otherwise untouched.
 */
export function assertMigrationsApplicable(
  connection: SqliteConnection,
  migrations: ReadonlyArray<Migration>,
): void {
  ensureMigrationHistoryTable(connection);
  const orderedMigrations = [...migrations].sort((left, right) => left.version - right.version);
  const appliedRows = connection
    .prepare("SELECT version, name, checksum FROM schema_migrations ORDER BY version")
    .all() as ReadonlyArray<AppliedMigrationRow>;
  const latestKnownVersion = orderedMigrations.at(-1)?.version ?? 0;
  const databaseVersion = appliedRows.at(-1)?.version ?? 0;

  if (databaseVersion > latestKnownVersion) {
    throw new DatabaseVersionTooNew({ databaseVersion, latestKnownVersion });
  }

  const migrationsByVersion = new Map(
    orderedMigrations.map((migration) => [migration.version, migration]),
  );
  for (const applied of appliedRows) {
    const migration = migrationsByVersion.get(applied.version);
    if (migration === undefined || migration.name !== applied.name) {
      throw new MigrationHistoryMismatch({
        version: applied.version,
        name: applied.name,
      });
    }
    if (applied.checksum !== checksum(migration.sql)) {
      throw new MigrationChecksumMismatch({
        version: migration.version,
        name: migration.name,
      });
    }
  }
}

export function applyMigrations(
  connection: SqliteConnection,
  migrations: ReadonlyArray<Migration>,
  clock: () => string,
  onProgress?: (applied: number, pending: number) => void,
): MigrationStatus {
  assertMigrationsApplicable(connection, migrations);

  const orderedMigrations = [...migrations].sort((left, right) => left.version - right.version);
  const appliedRows = connection
    .prepare("SELECT version, name, checksum FROM schema_migrations ORDER BY version")
    .all() as ReadonlyArray<AppliedMigrationRow>;
  const databaseVersion = appliedRows.at(-1)?.version ?? 0;
  const appliedByVersion = new Map(appliedRows.map((row) => [row.version, row]));
  const appliedVersions: Array<number> = [];
  const insertHistory = connection.prepare(`
    INSERT INTO schema_migrations (version, name, checksum, applied_at)
    VALUES (?, ?, ?, ?)
  `);
  const pending = orderedMigrations.filter((migration) => !appliedByVersion.has(migration.version));

  for (const migration of orderedMigrations) {
    if (appliedByVersion.has(migration.version)) {
      continue;
    }

    try {
      connection.transaction(() => {
        // Long migrations mark complete SQL batches so startup can report
        // progress even while the event loop is blocked. One transaction and
        // one checksum cover every batch. Only the commit advances the count.
        const batches = migration.sql.split(/^ *-- migration-progress$/m);
        for (const [index, sql] of batches.entries()) {
          if (index > 0) onProgress?.(appliedVersions.length, pending.length);
          connection.exec(sql);
        }
        insertHistory.run(migration.version, migration.name, checksum(migration.sql), clock());
      })();
    } catch {
      throw new MigrationFailed({ version: migration.version, name: migration.name });
    }

    appliedVersions.push(migration.version);
    onProgress?.(appliedVersions.length, pending.length);
  }

  return {
    currentVersion: orderedMigrations.at(-1)?.version ?? databaseVersion,
    appliedVersions,
  };
}
