// Migration 151 is deliberately independent of the current event registry.
// Only released names are eligible. Unknown names are left for journal
// verification, and arbitrary payloads never pass through a text replacement.
export const THREAD_RECORD_EVENT_NAMES = {
  "chat.attachment-updated@1": "thread.text.attachment-updated@1",
  "chat.attempt-response-appended@1": "thread.text.attempt-response-appended@1",
  "chat.attempt-tool-step@1": "thread.text.attempt-tool-step@1",
  "chat.attempt-updated@1": "thread.text.attempt-updated@1",
  "chat.citation-recorded@1": "thread.text.citation-recorded@1",
  "chat.deleted@1": "thread.text.deleted@1",
  "chat.deletion-requested@1": "thread.text.deletion-requested@1",
  "chat.settings-updated@1": "text.settings-updated@1",
  "chat.turn-created@1": "thread.text.turn-created@1",
  "chat.turn-loop-noticed@1": "thread.text.turn-loop-noticed@1",
  "chat.turn-loop-stopped@1": "thread.text.turn-loop-stopped@1",
  "chat.turn-route-decided@1": "thread.text.turn-route-decided@1",
  "chat.turn-stall-noticed@1": "thread.text.turn-stall-noticed@1",
  "code.check-wait-recorded@1": "thread.checkout.check-wait-recorded@1",
  "code.checkout-observed@1": "checkout.observed@1",
  "code.checkout-removed@1": "checkout.removed@1",
  "code.child-worktree-seed-updated@1": "checkout.child-worktree-seed-updated@1",
  "code.child-worktree-source-updated@1": "checkout.child-worktree-source-updated@1",
  "code.debug-configuration-approved@1": "checkout.debug-configuration-approved@1",
  "code.debug-egress-decisions-recorded@1": "checkout.debug-egress-decisions-recorded@1",
  "code.debug-egress-launch-started@1": "checkout.debug-egress-launch-started@1",
  "code.debug-egress-launch-summarized@1": "checkout.debug-egress-launch-summarized@1",
  "code.debug-session-ended@1": "checkout.debug-session-ended@1",
  "code.debug-session-started@1": "checkout.debug-session-started@1",
  "code.file-reference-updated@1": "thread.checkout.file-reference-updated@1",
  "code.follow-up-updated@1": "thread.checkout.follow-up-updated@1",
  "code.home-delivery-observed@1": "checkout.home-delivery-observed@1",
  "code.language-server-approval-granted@1": "checkout.language-server-approval-granted@1",
  "code.language-server-egress-decisions-recorded@1":
    "checkout.language-server-egress-decisions-recorded@1",
  "code.language-server-egress-launch-started@1":
    "checkout.language-server-egress-launch-started@1",
  "code.language-server-egress-launch-summarized@1":
    "checkout.language-server-egress-launch-summarized@1",
  "code.operation-event-recorded@1": "thread.checkout.operation-event-recorded@1",
  "code.planner-designation-updated@1": "checkout.planner-designation-updated@1",
  "code.planner-proposal-updated@1": "checkout.planner-proposal-updated@1",
  "code.project-conversation-bound@1": "checkout.project-conversation-bound@1",
  "code.project-pull-request-action-recorded@1": "checkout.project-pull-request-action-recorded@1",
  "code.project-pull-request-action-recorded@2": "checkout.project-pull-request-action-recorded@2",
  "code.project-pull-request-auto-fix-recorded@1":
    "checkout.project-pull-request-auto-fix-recorded@1",
  "code.project-pull-request-auto-fix-recorded@2":
    "checkout.project-pull-request-auto-fix-recorded@2",
  "code.project-pull-request-merge-recorded@1": "checkout.project-pull-request-merge-recorded@1",
  "code.project-pull-request-merge-recorded@2": "checkout.project-pull-request-merge-recorded@2",
  "code.project-pull-request-merge-when-ready-recorded@1":
    "checkout.project-pull-request-merge-when-ready-recorded@1",
  "code.project-pull-request-merge-when-ready-recorded@2":
    "checkout.project-pull-request-merge-when-ready-recorded@2",
  "code.project-pull-request-stack-rebase-recorded@1":
    "checkout.project-pull-request-stack-rebase-recorded@1",
  "code.project-pull-request-stack-rebase-recorded@2":
    "checkout.project-pull-request-stack-rebase-recorded@2",
  "code.project-pull-request-watch-recorded@1": "checkout.project-pull-request-watch-recorded@1",
  "code.project-pull-request-watch-recorded@2": "checkout.project-pull-request-watch-recorded@2",
  "code.project-terminal-ended@1": "checkout.project-terminal-ended@1",
  "code.project-terminal-started@1": "checkout.project-terminal-started@1",
  "code.pull-request-link-created@1": "checkout.pull-request-link-created@1",
  "code.pull-request-link-created@2": "checkout.pull-request-link-created@2",
  "code.pull-request-link-display-updated@1": "checkout.pull-request-link-display-updated@1",
  "code.pull-request-link-display-updated@2": "checkout.pull-request-link-display-updated@2",
  "code.pull-request-link-forge-ids-backfilled@1":
    "checkout.pull-request-link-forge-ids-backfilled@1",
  "code.pull-request-link-merged-into@1": "checkout.pull-request-link-merged-into@1",
  "code.pull-request-link-thread-attached@1": "checkout.pull-request-link-thread-attached@1",
  "code.review-finding-updated@1": "thread.checkout.review-finding-updated@1",
  "code.runtime-work-updated@1": "thread.checkout.runtime-work-updated@1",
  "code.settings-updated@1": "checkout.settings-updated@1",
  "code.terminal-browser-grant-issued@1": "checkout.terminal-browser-grant-issued@1",
  "code.terminal-browser-grant-revoked@1": "checkout.terminal-browser-grant-revoked@1",
  "code.worktree-preparation-updated@1": "checkout.worktree-preparation-updated@1",
  "work.artifact-mutation-recorded@1": "folder.artifact-mutation-recorded@1",
  "work.coordinator-designation-updated@1": "folder.coordinator-designation-updated@1",
  "work.coordinator-proposal-updated@1": "folder.coordinator-proposal-updated@1",
  "work.project-conversation-bound@1": "folder.project-conversation-bound@1",
  "work.promotion-recorded@1": "folder.promotion-recorded@1",
  "work.request-recorded@1": "thread.folder.request-recorded@1",
  "work.research-recorded@1": "folder.research-recorded@1",
  "work.settings-updated@1": "folder.settings-updated@1",
  "work.turn-accepted@1": "thread.folder.turn-accepted@1",
  "work.turn-loop-noticed@1": "thread.folder.turn-loop-noticed@1",
  "work.turn-loop-stopped@1": "thread.folder.turn-loop-stopped@1",
  "work.turn-stall-noticed@1": "thread.folder.turn-stall-noticed@1",
  "work.turn-updated@1": "thread.folder.turn-updated@1",
  "work.workflow-recorded@1": "folder.workflow-recorded@1",
} as const;

const streamNames = {
  "chat-settings": "text-settings",
  "work-settings": "folder-settings",
  "code-settings": "checkout-settings",
  "chat-turn-route": "text-turn-route",
} as const;

function rewrite(column: string, names: Readonly<Record<string, string>>): string {
  const cases = Object.entries(names)
    .map(([old, current]) => `WHEN '${old}' THEN '${current}'`)
    .join(" ");
  return `CASE ${column} ${cases} ELSE ${column} END`;
}

function previous(names: Readonly<Record<string, string>>): string {
  return Object.keys(names)
    .map((name) => `'${name}'`)
    .join(", ");
}

export const THREAD_RECORD_MIGRATION_SQL = `
  -- Walk the journal once for the name changes. Older imports can refer
  -- to absent streams in heldBack, independently of the local heads.
  UPDATE event_journal
    SET event_name = ${rewrite("event_name", THREAD_RECORD_EVENT_NAMES)},
        stream = ${rewrite("stream", streamNames)},
        payload_json = CASE
          WHEN event_name = 'data.octant-import-recorded@1' AND json_type(payload_json, '$.heldBack') = 'array'
          THEN json_replace(payload_json, '$.heldBack', json((
            SELECT json_group_array(json_replace(item.value, '$.aggregateType',
              ${rewrite("item.value ->> '$.aggregateType'", streamNames)}))
            FROM json_each(event_journal.payload_json, '$.heldBack') item
          )))
          ELSE payload_json END
    WHERE event_name IN (${previous(THREAD_RECORD_EVENT_NAMES)}, 'data.octant-import-recorded@1')
       OR stream IN (${previous(streamNames)});
  UPDATE aggregate_heads SET stream = ${rewrite("stream", streamNames)}
    WHERE stream IN (${previous(streamNames)});
  UPDATE usage_resume_projection SET stream = ${rewrite("stream", streamNames)}
    WHERE stream IN (${previous(streamNames)});

  -- migration-progress
  -- Settings are singletons. Their original CHECK constraints pin the
  -- key, so copy just those rows into tables with the new constraints.
  CREATE TABLE text_settings_projection (
    projection_key TEXT PRIMARY KEY CHECK(projection_key = 'text-settings'),
    schema_version INTEGER NOT NULL CHECK(schema_version > 0),
    settings_json TEXT NOT NULL CHECK(json_valid(settings_json)),
    aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0)
  ) STRICT;
  INSERT INTO text_settings_projection
    SELECT 'text-settings', schema_version, settings_json, aggregate_version
      FROM chat_settings_projection;
  DROP TABLE chat_settings_projection;
  CREATE TABLE checkout_settings_projection (
    projection_key TEXT PRIMARY KEY CHECK(projection_key = 'checkout-settings'),
    schema_version INTEGER NOT NULL CHECK(schema_version > 0),
    settings_json TEXT NOT NULL CHECK(json_valid(settings_json)),
    aggregate_version INTEGER NOT NULL CHECK(aggregate_version > 0),
    last_sequence INTEGER NOT NULL CHECK(last_sequence > 0)
  ) STRICT;
  INSERT INTO checkout_settings_projection
    SELECT 'checkout-settings', schema_version, settings_json, aggregate_version, last_sequence
      FROM code_settings_projection;
  DROP TABLE code_settings_projection;

  -- Preserve rowids, foreign keys and existing indexes in
  -- place. In particular, do not copy transcript bodies or evidence.
  ALTER TABLE chat_attachment_projection RENAME TO text_attachment_projection;
  ALTER TABLE chat_attempt_projection RENAME TO text_attempt_projection;
  ALTER TABLE chat_citation_projection RENAME TO text_citation_projection;
  ALTER TABLE chat_content_store RENAME TO text_content_store;
  ALTER TABLE chat_purge_projection RENAME TO text_purge_projection;
  ALTER TABLE chat_search_projection RENAME TO text_search_projection;
  ALTER TABLE chat_streamed_response_projection RENAME TO text_streamed_response_projection;
  ALTER TABLE chat_transcript_search_projection RENAME TO text_transcript_search_projection;
  ALTER TABLE chat_turn_projection RENAME TO text_turn_projection;
  ALTER TABLE chat_turn_route_projection RENAME TO text_turn_route_projection;

  -- migration-progress
  ALTER TABLE code_checkout_projection RENAME TO checkout_projection;
  ALTER TABLE code_evidence_content_store RENAME TO checkout_evidence_content_store;
  ALTER TABLE code_file_projection RENAME TO checkout_file_projection;
  ALTER TABLE code_home_activity_fact RENAME TO checkout_home_activity_fact;
  ALTER TABLE code_home_activity_run RENAME TO checkout_home_activity_run;
  ALTER TABLE code_home_activity_thread RENAME TO checkout_home_activity_thread;
  ALTER TABLE code_planner_projection RENAME TO checkout_planner_projection;
  ALTER TABLE code_planner_proposal_projection RENAME TO checkout_planner_proposal_projection;
  ALTER TABLE code_restart_continuation_store RENAME TO checkout_restart_continuation_store;
  ALTER TABLE code_review_projection RENAME TO checkout_review_projection;
  ALTER TABLE code_runtime_projection RENAME TO checkout_runtime_projection;
  ALTER TABLE code_transcript_reply_part_projection RENAME TO checkout_transcript_reply_part_projection;
  ALTER TABLE code_transcript_search_projection RENAME TO checkout_transcript_search_projection;

  -- Retarget both invalidation triggers explicitly, including on hosts
  -- where ALTER TABLE leaves references inside trigger bodies unchanged.
  DROP TRIGGER event_journal_update_clears_work_turn_snapshot;
  DROP TRIGGER event_journal_delete_clears_work_turn_snapshot;
  ALTER TABLE work_turn_projection_snapshot RENAME TO folder_turn_projection_snapshot;
  CREATE TRIGGER event_journal_update_clears_folder_turn_snapshot
    AFTER UPDATE ON event_journal
    WHEN OLD.stream IN (
      'work-turn', 'thread-message-steering', 'agent-result-steering', 'helper-question-steering'
    ) OR NEW.stream IN (
      'work-turn', 'thread-message-steering', 'agent-result-steering', 'helper-question-steering'
    )
    BEGIN DELETE FROM folder_turn_projection_snapshot; END;
  CREATE TRIGGER event_journal_delete_clears_folder_turn_snapshot
    AFTER DELETE ON event_journal
    WHEN OLD.stream IN (
      'work-turn', 'thread-message-steering', 'agent-result-steering', 'helper-question-steering'
    )
    BEGIN DELETE FROM folder_turn_projection_snapshot; END;
`;
