import type { ThreadId } from "@octant/contracts";

export const FOLDERLESS_PROJECTION_SCHEMA_VERSION = 1;
export const FOLDERLESS_SETTINGS_KEY = "text-settings";

export type FolderlessContentRole = "user" | "assistant" | "research" | "snippet" | "move-note";
export type FolderlessPurgeState = "pending" | "completed";

export interface FolderlessSettingsProjectionRow {
  readonly projection_key: string;
  readonly schema_version: number;
  readonly settings_json: string;
  readonly aggregate_version: number;
}

export interface FolderlessThreadProjectionRow {
  readonly thread_id: string;
  readonly project_id: string | null;
  readonly lifecycle: "active" | "archived" | "deleting" | "deleted";
  readonly schema_version: number;
  readonly thread_json: string;
  readonly aggregate_version: number;
  readonly updated_at: string;
  readonly last_sequence: number;
}

export interface FolderlessTurnProjectionRow {
  readonly turn_id: string;
  readonly thread_id: string;
  readonly sequence: number;
  readonly schema_version: number;
  readonly turn_json: string;
  readonly aggregate_version: number;
  readonly created_at: string;
  readonly last_sequence: number;
}

export interface FolderlessAttemptProjectionRow {
  readonly attempt_id: string;
  readonly turn_id: string;
  readonly thread_id: string;
  readonly schema_version: number;
  readonly attempt_json: string;
  readonly aggregate_version: number;
  readonly last_sequence: number;
}

export interface FolderlessTurnRouteProjectionRow {
  readonly turn_id: string;
  readonly thread_id: string;
  readonly schema_version: number;
  readonly decision_json: string;
  readonly aggregate_version: number;
  readonly decided_at: string;
  readonly last_sequence: number;
}

export interface FolderlessContentStoreRow {
  readonly content_id: string;
  readonly thread_id: string;
  readonly content_role: FolderlessContentRole;
  readonly body_text: string;
  readonly digest: string;
  readonly byte_length: number;
}

export interface FolderlessAttachmentProjectionRow {
  readonly attachment_id: string;
  readonly thread_id: string;
  readonly turn_id: string | null;
  readonly schema_version: number;
  readonly attachment_json: string;
  readonly aggregate_version: number;
  readonly last_sequence: number;
}

export interface FolderlessCitationProjectionRow {
  readonly citation_id: string;
  readonly thread_id: string;
  readonly turn_id: string;
  readonly attempt_id: string;
  readonly schema_version: number;
  readonly citation_json: string;
  readonly aggregate_version: number;
  readonly last_sequence: number;
}

export interface FolderlessSearchProjectionRow {
  readonly thread_id: string;
  readonly schema_version: number;
  readonly search_text: string;
  readonly updated_at: string;
  readonly last_sequence: number;
}

/**
 * Per-content (message body) search row. Turn identity stays with the row so
 * a hit can deep-link without stuffing every body into the title search_text.
 */
export interface FolderlessTranscriptSearchProjectionRow {
  readonly content_id: string;
  readonly turn_id: string;
  readonly thread_id: string;
  readonly content_role: FolderlessContentRole;
  readonly schema_version: number;
  readonly search_text: string;
  readonly updated_at: string;
  readonly last_sequence: number;
}

export interface ThreadWorkItemProjectionRow {
  readonly thread_id: string;
  readonly item_id: string;
  readonly schema_version: number;
  readonly work_item_json: string;
  readonly aggregate_version: number;
  readonly last_sequence: number;
}

export interface ThreadFollowUpProjectionRow {
  readonly thread_id: string;
  readonly schema_version: number;
  readonly follow_up_json: string;
  readonly state: "open" | "completed";
  readonly aggregate_version: number;
  readonly last_sequence: number;
}

export interface FolderlessPurgeProjectionRow {
  readonly thread_id: string;
  readonly state: FolderlessPurgeState;
  readonly requested_at: string;
  readonly completed_at: string | null;
  readonly last_sequence: number;
}

export interface ProjectedFolderlessContent {
  readonly contentId: string;
  readonly threadId: ThreadId;
  readonly role: FolderlessContentRole;
  readonly body: string;
  readonly digest: string;
  readonly byteLength: number;
}

export interface PendingFolderlessPurge {
  readonly threadId: ThreadId;
  readonly requestedAt: string;
  readonly lastSequence: number;
}

export function assertFolderlessThreadProjectionSchema(schemaVersion: number): void {
  if (schemaVersion !== FOLDERLESS_PROJECTION_SCHEMA_VERSION) {
    throw new Error("unsupported Chat projection schema version");
  }
}
