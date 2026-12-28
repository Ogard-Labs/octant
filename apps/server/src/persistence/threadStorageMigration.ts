// Frozen SQL for migration 150. These constants describe the formats on
// disk at this boundary and must not change with the live contracts.
const oldStreams = "('chat-thread', 'work-thread', 'code-thread')";
const streams = "('thread.text', 'thread.folder', 'thread.checkout')";

function streamOf(column: string): string {
  return `CASE ${column}
    WHEN 'chat-thread' THEN 'thread.text'
    WHEN 'work-thread' THEN 'thread.folder'
    WHEN 'code-thread' THEN 'thread.checkout'
    WHEN 'code-thread-follow-up' THEN 'checkout-follow-up'
    WHEN 'code-thread-repositories' THEN 'checkout-repositories'
    ELSE ${column} END`;
}

// Keep the original UNIQUE index and its stream/version ordering. Two old
// streams may have the same UUID and version. A virtual type exposes a
// single aggregate without copying the journal or rebuilding its indexes.
function migrateStream(table: string): string {
  return `
    ALTER TABLE ${table} RENAME COLUMN aggregate_type TO stream;
    ALTER TABLE ${table} ADD COLUMN aggregate_type TEXT GENERATED ALWAYS AS (
      CASE WHEN stream IN ${streams} THEN 'thread' ELSE stream END
    ) VIRTUAL;
    UPDATE ${table} SET stream = ${streamOf("stream")}
      WHERE stream IN ${oldStreams} OR stream IN ('code-thread-follow-up', 'code-thread-repositories');
  `;
}

function subjectColumn(table: string): string {
  return `UPDATE ${table} SET subject_type = ${streamOf("subject_type")}
            WHERE subject_type IN ${oldStreams};`;
}

// Only update contracted fields on their owning records. In particular,
// do not replace strings in messages, tool arguments, signed receipts,
// imported files or arbitrary provider data.
function subjectField(table: string, column: string, path: string, where = "1"): string {
  const value = `json_extract(${column}, '${path}')`;
  return `UPDATE ${table} SET ${column} = json_replace(${column}, '${path}', ${streamOf(value)})
            WHERE ${where} AND ${value} IN ${oldStreams};`;
}

function eventField(names: ReadonlyArray<string>, path: string): string {
  const filter = `event_name IN (${names.map((name) => `'${name}'`).join(", ")})`;
  return subjectField("event_journal", "payload_json", path, filter);
}

// SQLite's -> retains JSON booleans. Using json_extract here would
// turn a hidden list into the number 0 and fail strict settings replay.
function visibility(table: string, column: string, prefix: string, where: string): string {
  return `UPDATE ${table} SET ${column} = json_remove(json_insert(${column},
      '${prefix}.textThreadsEnabled', ${column} -> '${prefix}.chatEnabled',
      '${prefix}.folderThreadsEnabled', ${column} -> '${prefix}.workEnabled'),
      '${prefix}.chatEnabled', '${prefix}.workEnabled')
    WHERE ${where} AND json_type(${column}, '${prefix}.chatEnabled') IN ('true', 'false')
      AND json_type(${column}, '${prefix}.workEnabled') IN ('true', 'false');`;
}

// A saved layout can contain a split tree, a stowed layout and older
// tab groups. Apply the edits in document order, once per tab. Only a
// matching route can become a thread pane. A stale mismatched surface
// remains unavailable under the workspace decoder.
function workspaceTabs(table: string, column: string, where: string): string {
  return `
    WITH RECURSIVE
    edits AS MATERIALIZED (
      SELECT w.rowid AS id, tab.fullkey AS path,
        row_number() OVER (PARTITION BY w.rowid ORDER BY tab.id) AS step,
        count(*) OVER (PARTITION BY w.rowid) AS total,
        CASE WHEN tab.value ->> '$.kind' = 'preview' THEN
          json_remove(json_insert(tab.value, '$.checkoutThreadId',
            tab.value ->> '$.boundCodeThreadId'), '$.boundCodeThreadId')
        ELSE json_replace(tab.value, '$.kind', 'thread') END AS replacement
      FROM ${table} w, json_tree(w.${column}) tab
      WHERE ${where}
        AND tab.type = 'object' AND (tab.key = 'surface' OR tab.path LIKE '%.tabs')
        AND (
          (tab.value ->> '$.kind' = 'chat-thread' AND tab.value ->> '$.mode' = 'chat')
          OR (tab.value ->> '$.kind' = 'work-thread' AND tab.value ->> '$.mode' = 'work')
          OR (tab.value ->> '$.kind' = 'code-overview' AND tab.value ->> '$.mode' = 'code')
          OR (tab.value ->> '$.kind' = 'preview'
              AND json_type(tab.value, '$.boundCodeThreadId') = 'text'
              AND json_type(tab.value, '$.checkoutThreadId') IS NULL)
        )
    ),
    documents(id, step, total, value) AS (
      SELECT w.rowid, 0, 0, w.${column} FROM ${table} w
        WHERE w.rowid IN (SELECT id FROM edits)
      UNION ALL
      SELECT d.id, e.step, e.total, json_replace(d.value, e.path, json(e.replacement))
      FROM documents d JOIN edits e ON e.id = d.id AND e.step = d.step + 1
    )
    UPDATE ${table} SET ${column} = d.value FROM documents d
      WHERE ${table}.rowid = d.id AND d.step = d.total AND d.step > 0;
  `;
}

export const THREAD_STORAGE_MIGRATION_SQL = `
  DROP VIEW chat_thread_projection;
  DROP VIEW code_thread_projection;
  DROP TRIGGER transcript_owner_insert;
  DROP TRIGGER transcript_owner_delete;
  ALTER TABLE thread_projection RENAME TO old_thread_projection;
  CREATE TABLE thread_projection (
    thread_id TEXT NOT NULL CHECK(length(trim(thread_id)) > 0),
    stream TEXT NOT NULL CHECK(stream IN ${streams}),
    project_id TEXT CHECK(project_id IS NULL OR length(trim(project_id)) > 0),
    checkout_id TEXT CHECK(checkout_id IS NULL OR length(trim(checkout_id)) > 0),
    lifecycle TEXT NOT NULL CHECK(lifecycle IN ('active', 'archived', 'deleting', 'deleted', 'waiting', 'interrupted')),
    schema_version INTEGER NOT NULL CHECK(schema_version > 0),
    thread_json TEXT NOT NULL CHECK(json_valid(thread_json)),
    aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
    updated_at TEXT NOT NULL,
    last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
    PRIMARY KEY (thread_id, stream),
    CHECK(stream = 'thread.text' OR project_id IS NOT NULL),
    CHECK((stream = 'thread.checkout') = (checkout_id IS NOT NULL)),
    CHECK(CASE WHEN checkout_id IS NULL THEN lifecycle NOT IN ('waiting', 'interrupted')
               ELSE lifecycle NOT IN ('deleting', 'deleted') END)
  ) STRICT;
  INSERT INTO thread_projection
    SELECT thread_id, ${streamOf("aggregate_type")}, project_id, checkout_id, lifecycle, schema_version,
           thread_json, aggregate_version, updated_at, last_sequence FROM old_thread_projection;
  DROP TABLE old_thread_projection;
  CREATE INDEX thread_by_project ON thread_projection(project_id, stream);
  CREATE INDEX thread_by_activity ON thread_projection(stream, lifecycle, updated_at DESC);
  CREATE TRIGGER transcript_owner_insert AFTER INSERT ON thread_projection
    WHEN new.stream = 'thread.text' BEGIN
      INSERT INTO thread_transcript_owner(thread_id) VALUES (new.thread_id);
    END;
  CREATE TRIGGER transcript_owner_delete AFTER DELETE ON thread_projection
    WHEN old.stream = 'thread.text' BEGIN
      DELETE FROM thread_transcript_owner WHERE thread_id = old.thread_id;
    END;

  ALTER TABLE code_thread_activity_projection RENAME TO checkout_activity_projection;
  ALTER TABLE code_thread_follow_up_projection RENAME TO checkout_follow_up_projection;
  DROP INDEX code_thread_follow_up_open_idx;
  CREATE INDEX checkout_follow_up_open_idx ON checkout_follow_up_projection(state) WHERE state = 'open';

  -- migration-progress
  ${migrateStream("event_journal")}
  -- migration-progress
  ${migrateStream("aggregate_heads")}
  ${migrateStream("usage_resume_projection")}

  -- Avoid re-scanning every message and provider payload for each event family.
  CREATE INDEX thread_upgrade_events ON event_journal(event_name);
  -- migration-progress
  -- A legacy event tied to a different binding is corrupt. Let the
  -- NOT NULL constraint abort the upgrade instead of reinterpreting it.
  WITH names(previous, canonical, source) AS (VALUES
    ('chat.thread-created@1', 'thread.created@1', 'thread.text'),
    ('work.thread-created@1', 'thread.created@1', 'thread.folder'),
    ('code.thread-created@1', 'thread.created@1', 'thread.checkout'),
    ('chat.thread-updated@1', 'thread.updated@1', 'thread.text'),
    ('work.thread-updated@1', 'thread.updated@1', 'thread.folder'),
    ('code.thread-updated@1', 'thread.updated@1', 'thread.checkout'),
    ('work.thread-completion-confirmed@1', 'thread.completion-confirmed@1', 'thread.folder'),
    ('chat.thread-rewound@1', 'thread.transcript-rewound@1', 'thread.text'),
    ('work.thread-rewound@1', 'thread.folder-rewound@1', 'work-turn'),
    ('code.thread-repositories-selected@1', 'thread.repositories-selected@1', 'checkout-repositories'),
    ('code.thread-moved-to-worktree@1', 'thread.moved-to-worktree@1', 'thread.checkout')
  )
  UPDATE event_journal AS j SET event_name = CASE WHEN j.stream = names.source THEN names.canonical END
    FROM names WHERE j.event_name = names.previous;

  -- migration-progress
  -- Materialize only the defaults the original, scope-specific readers
  -- applied. An absent binding on any other record must not gain access.
  UPDATE event_journal SET payload_json = json_insert(payload_json, '$.thread.access', 'ask-first')
    WHERE stream = 'thread.folder' AND event_name IN ('thread.created@1','thread.updated@1','thread.completion-confirmed@1')
      AND json_type(payload_json, '$.thread') = 'object' AND json_type(payload_json, '$.thread.access') IS NULL;
  UPDATE event_journal SET payload_json = json_insert(payload_json, '$.thread.deliveryTarget.outcomeKind', 'local-implementation')
    WHERE stream = 'thread.checkout' AND event_name IN ('thread.created@1','thread.updated@1')
      AND json_type(payload_json, '$.thread.deliveryTarget') = 'object'
      AND json_type(payload_json, '$.thread.deliveryTarget.outcomeKind') IS NULL;
  UPDATE thread_projection SET thread_json = json_insert(thread_json, '$.access', 'ask-first')
    WHERE stream = 'thread.folder' AND json_type(thread_json, '$.access') IS NULL;
  UPDATE thread_projection SET thread_json = json_insert(thread_json, '$.deliveryTarget.outcomeKind', 'local-implementation')
    WHERE stream = 'thread.checkout' AND json_type(thread_json, '$.deliveryTarget') = 'object'
      AND json_type(thread_json, '$.deliveryTarget.outcomeKind') IS NULL;

  -- migration-progress
  ${visibility("shell_settings_projection", "settings_json", "$", "1")}
  ${visibility("event_journal", "payload_json", "$.settings", "event_name = 'shell.settings-replaced'")}
  ${workspaceTabs("window_workspace_projection", "workspace_json", "1")}
  ${workspaceTabs("event_journal", "payload_json", "w.event_name = 'workspace.layout-replaced'")}
  -- migration-progress
  UPDATE event_journal SET payload_json = json_remove(json_insert(payload_json,
      '$.action.folderThreadId', json_extract(payload_json, '$.action.workThreadId')), '$.action.workThreadId')
    WHERE event_name = 'code.project-terminal-started@1' AND json_type(payload_json, '$.action.workThreadId') = 'text'
      AND json_type(payload_json, '$.action.folderThreadId') IS NULL;
  UPDATE event_journal SET payload_json = json_remove(json_insert(payload_json,
      '$.linkedCheckoutThreadId', json_extract(payload_json, '$.linkedCodeThreadId'),
      '$.proposal.linkedCheckoutThreadId', json_extract(payload_json, '$.proposal.linkedCodeThreadId')),
      '$.linkedCodeThreadId', '$.proposal.linkedCodeThreadId')
    WHERE event_name = 'work.promotion-recorded@1' AND json_extract(payload_json, '$.kind') = 'approved';
  UPDATE event_journal SET payload_json = json_remove(json_insert(payload_json,
      '$.checkoutThreadIds', json_extract(payload_json, '$.codeThreadIds')), '$.codeThreadIds')
    WHERE event_name = 'data.octant-import-recorded@1' AND json_type(payload_json, '$.codeThreadIds') = 'array';

  -- A later import must still recognize every stream skipped by an
  -- earlier import, even if it has no matching head in this store.
  UPDATE event_journal AS j SET payload_json = json_replace(payload_json, '$.heldBack', json((
    SELECT json_group_array(json_replace(item.value, '$.aggregateType',
      ${streamOf("item.value ->> '$.aggregateType'")}))
    FROM json_each(j.payload_json, '$.heldBack') item
  ))) WHERE event_name = 'data.octant-import-recorded@1'
    AND json_type(payload_json, '$.heldBack') = 'array';

  -- migration-progress
  ${eventField(["context.manifest-created@1"], "$.manifest.subject.aggregateType")}
  ${eventField(["context.capacity-reservation-updated@1"], "$.reservation.subject.aggregateType")}
  ${eventField(["context.compaction-requested@1", "context.compaction-failed@1"], "$.subject.aggregateType")}
  ${eventField(["context.compaction-completed@1"], "$.receipt.subject.aggregateType")}
  ${eventField(["image.job-queued@1", "video.job-queued@1"], "$.job.threadKind")}
  ${eventField(["spend.turn-recorded@1"], "$.threadType")}
  ${eventField(["spend.ceiling-set@1", "spend.ceiling-raised@1"], "$.ceiling.scope.threadType")}
  ${eventField(["spend.ceiling-cleared@1", "spend.overrun-recorded@1"], "$.scope.threadType")}

  DROP INDEX thread_upgrade_events;

  -- migration-progress
  ${subjectColumn("context_manifest_projection")}
  ${subjectColumn("context_capacity_projection")}
  ${subjectColumn("context_summary_content_store")}
  ${subjectColumn("usage_record_projection")}
  ${subjectColumn("agent_run_content_store")}
  ${subjectField("context_manifest_projection", "manifest_json", "$.subject.aggregateType")}
  ${subjectField("context_capacity_projection", "reservation_json", "$.subject.aggregateType")}

  -- migration-progress
  ALTER TABLE spend_ceiling_projection RENAME TO old_ceiling;
  CREATE TABLE spend_ceiling_projection (
    scope_kind TEXT NOT NULL CHECK(scope_kind IN ('project', 'thread')),
    scope_key TEXT NOT NULL CHECK(length(trim(scope_key)) > 0),
    thread_type TEXT CHECK(thread_type IS NULL OR thread_type IN ${streams}),
    window_json TEXT NOT NULL CHECK(json_valid(window_json)),
    policy_json TEXT NOT NULL CHECK(json_valid(policy_json)),
    overrun_json TEXT CHECK(overrun_json IS NULL OR json_valid(overrun_json)),
    set_at TEXT NOT NULL,
    set_by_json TEXT NOT NULL CHECK(json_valid(set_by_json)),
    aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
    last_sequence INTEGER NOT NULL CHECK(last_sequence > 0),
    PRIMARY KEY (scope_kind, scope_key)
  ) STRICT;
  INSERT INTO spend_ceiling_projection
    SELECT scope_kind, scope_key, ${streamOf("thread_type")}, window_json, policy_json, overrun_json,
           set_at, set_by_json, aggregate_version, last_sequence FROM old_ceiling;
  DROP TABLE old_ceiling;
  CREATE INDEX spend_ceiling_scope_idx ON spend_ceiling_projection (scope_kind, scope_key);

  ALTER TABLE spend_turn_projection RENAME TO old_spend_turn;
  CREATE TABLE spend_turn_projection (
    reservation_id TEXT PRIMARY KEY NOT NULL,
    thread_type TEXT NOT NULL CHECK(thread_type IN ${streams}),
    thread_id TEXT NOT NULL,
    project_id TEXT,
    started_at TEXT NOT NULL,
    settled_at TEXT NOT NULL,
    run_time_ms INTEGER NOT NULL CHECK(run_time_ms >= 0),
    last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
  ) STRICT;
  INSERT INTO spend_turn_projection
    SELECT reservation_id, ${streamOf("thread_type")}, thread_id, project_id,
           started_at, settled_at, run_time_ms, last_sequence FROM old_spend_turn;
  DROP TABLE old_spend_turn;
  CREATE INDEX spend_turn_thread_idx ON spend_turn_projection (thread_id, settled_at);
  CREATE INDEX spend_turn_project_idx ON spend_turn_projection (project_id, settled_at);
`;
