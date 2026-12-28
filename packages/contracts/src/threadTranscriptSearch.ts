import { THREAD_ROUTES, THREAD_ROUTE } from "./threadProtocol";
import { ThreadRoute } from "./threadRoute";
import { Schema } from "effect";
import { NonEmptyTrimmedString, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { ThreadId } from "./threadId";
import {
  FolderlessTranscriptSearchMatchRange,
  FolderlessTurnId,
  MAX_FOLDERLESS_TRANSCRIPT_SEARCH_HITS,
  MAX_FOLDERLESS_TRANSCRIPT_SEARCH_QUERY_LENGTH,
  MAX_FOLDERLESS_TRANSCRIPT_SEARCH_SNIPPET_LENGTH,
} from "./folderlessThreads";
import { CanvasId } from "./canvasIdentity";
import { CodeOperationId } from "./codeOperations";
import { ProjectId } from "./projects";
import { FolderTurnId } from "./folderTurns";

/**
 * Work and Code message search answer with the same bounds as Chat's, so one
 * Search overlay and one phone list read all three modes alike: the query,
 * the hit count, and the snippet are capped by the Chat constants.
 */
const TranscriptSearchHitFields = {
  title: NonEmptyTrimmedString,
  /**
   * Where the thread is listed: `archived` under Archived, `active` with the
   * live threads. A checkout thread that is waiting or interrupted is listed with
   * the live threads, so it reads `active`.
   */
  lifecycle: Schema.Literals(["active", "archived"]),
  projectId: ProjectId,
  snippet: Schema.String.check(Schema.isMaxLength(MAX_FOLDERLESS_TRANSCRIPT_SEARCH_SNIPPET_LENGTH)),
  matchRanges: Schema.optional(
    Schema.Array(FolderlessTranscriptSearchMatchRange).check(Schema.isMaxLength(8)),
  ),
};

/** One Work message match: the turn whose prompt or reply holds the text. */
export const FolderTranscriptSearchHit = Schema.Struct({
  threadId: ThreadId,
  turnId: FolderTurnId,
  ...TranscriptSearchHitFields,
});
export type FolderTranscriptSearchHit = typeof FolderTranscriptSearchHit.Type;

export const FolderTranscriptSearch = Schema.Struct({
  query: Schema.String.check(Schema.isMaxLength(MAX_FOLDERLESS_TRANSCRIPT_SEARCH_QUERY_LENGTH)),
  hits: Schema.Array(FolderTranscriptSearchHit).check(
    Schema.isMaxLength(MAX_FOLDERLESS_TRANSCRIPT_SEARCH_HITS),
  ),
  truncated: Schema.Boolean,
});
export type FolderTranscriptSearch = typeof FolderTranscriptSearch.Type;

/**
 * One Code message match: the provider turn, named by its operation, whose
 * prompt or reply holds the text.
 */
export const CheckoutTranscriptSearchHit = Schema.Struct({
  threadId: ThreadId,
  operationId: CodeOperationId,
  ...TranscriptSearchHitFields,
});
export type CheckoutTranscriptSearchHit = typeof CheckoutTranscriptSearchHit.Type;

export const CheckoutTranscriptSearch = Schema.Struct({
  query: Schema.String.check(Schema.isMaxLength(MAX_FOLDERLESS_TRANSCRIPT_SEARCH_QUERY_LENGTH)),
  hits: Schema.Array(CheckoutTranscriptSearchHit).check(
    Schema.isMaxLength(MAX_FOLDERLESS_TRANSCRIPT_SEARCH_HITS),
  ),
  truncated: Schema.Boolean,
});
export type CheckoutTranscriptSearch = typeof CheckoutTranscriptSearch.Type;

export const decodeFolderTranscriptSearch = Schema.decodeUnknownSync(
  FolderTranscriptSearch,
  STRICT_DECODE_OPTIONS,
);
export const decodeCheckoutTranscriptSearch = Schema.decodeUnknownSync(
  CheckoutTranscriptSearch,
  STRICT_DECODE_OPTIONS,
);

/**
 * One host read finds titles, messages and tool output across all threads,
 * including step summaries, written files and terminal output.
 */
export const THREAD_SEARCH_SCOPES = ["all", ...THREAD_ROUTES] as const;
export const ThreadSearchScope = Schema.Literals(THREAD_SEARCH_SCOPES);
export type ThreadSearchScope = typeof ThreadSearchScope.Type;

/**
 * How many Projects one search may be narrowed to with the repeatable
 * `project` key. A saved Project view rarely holds more; a client whose scope
 * does exceed it searches every Project and narrows the answer itself.
 */
export const MAX_THREAD_SEARCH_PROJECTS = 32;

/**
 * Where in the thread the text matched. A title names no turn. A Canvas
 * hit names its Canvas and, for a rendered visual, the turn showing it.
 * Every other field names the turn that holds it.
 */
export const ThreadSearchField = Schema.Literals(["title", "prompt", "reply", "tool", "canvas"]);
export type ThreadSearchField = typeof ThreadSearchField.Type;

const ThreadSearchHitFields = {
  ...TranscriptSearchHitFields,
  field: ThreadSearchField,
  /** The Canvas whose title or blocks matched, on a `canvas` hit. */
  canvasId: Schema.optional(CanvasId),
  /** That Canvas's own title, so a client can open it by name. */
  canvasTitle: Schema.optional(NonEmptyTrimmedString),
  /** When the thread last changed, so a client can order or label hits. */
  updatedAt: Schema.String,
  /**
   * The match is in the earlier conversation of a provider session the thread
   * was started from, imported when it was adopted, not in one of its turns.
   */
  imported: Schema.optional(Schema.Literal(true)),
};

export const FolderlessThreadSearchHit = Schema.Struct({
  mode: Schema.Literal(THREAD_ROUTE.text),
  threadId: ThreadId,
  turnId: Schema.optional(FolderlessTurnId),
  ...ThreadSearchHitFields,
  // A text thread may sit in no Project.
  projectId: Schema.optional(ProjectId),
});

export const FolderThreadSearchHit = Schema.Struct({
  mode: Schema.Literal(THREAD_ROUTE.folder),
  threadId: ThreadId,
  turnId: Schema.optional(FolderTurnId),
  ...ThreadSearchHitFields,
});

export const CheckoutThreadSearchHit = Schema.Struct({
  mode: Schema.Literal(THREAD_ROUTE.checkout),
  threadId: ThreadId,
  operationId: Schema.optional(CodeOperationId),
  ...ThreadSearchHitFields,
});

export const ThreadSearchHit = Schema.Union([
  FolderlessThreadSearchHit,
  FolderThreadSearchHit,
  CheckoutThreadSearchHit,
]);
export type ThreadSearchHit = typeof ThreadSearchHit.Type;

export const ThreadSearch = Schema.Struct({
  query: Schema.String.check(Schema.isMaxLength(MAX_FOLDERLESS_TRANSCRIPT_SEARCH_QUERY_LENGTH)),
  scope: ThreadSearchScope,
  hits: Schema.Array(ThreadSearchHit).check(
    Schema.isMaxLength(MAX_FOLDERLESS_TRANSCRIPT_SEARCH_HITS),
  ),
  truncated: Schema.Boolean,
  /** Modes the host could not search for this caller; their threads are not in `hits`. */
  unavailable: Schema.Array(ThreadRoute),
});
export type ThreadSearch = typeof ThreadSearch.Type;

export const decodeThreadSearch = Schema.decodeUnknownSync(ThreadSearch, STRICT_DECODE_OPTIONS);

/**
 * How many matches one in-thread Find reads from the host. A thread has one
 * match per turn, so this is far above the 50 a search across threads keeps.
 */
export const MAX_THREAD_FIND_MATCHES = 500;

/**
 * Search narrowed to one thread with `thread=<mode>:<id>`: the same hits as a
 * search across threads, up to `MAX_THREAD_FIND_MATCHES`, in the order the
 * host ranks them. Only a thread the caller lists is searched.
 */
export const ThreadFind = Schema.Struct({
  query: Schema.String.check(Schema.isMaxLength(MAX_FOLDERLESS_TRANSCRIPT_SEARCH_QUERY_LENGTH)),
  scope: ThreadSearchScope,
  hits: Schema.Array(ThreadSearchHit).check(Schema.isMaxLength(MAX_THREAD_FIND_MATCHES)),
  truncated: Schema.Boolean,
  unavailable: Schema.Array(ThreadRoute),
});
export type ThreadFind = typeof ThreadFind.Type;
export const decodeThreadFind = Schema.decodeUnknownSync(ThreadFind, STRICT_DECODE_OPTIONS);
