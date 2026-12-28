import { Schema } from "effect";
import { NonEmptyTrimmedString, NonNegativeInt, STRICT_DECODE_OPTIONS } from "./schemaPrimitives";
import { ThreadId } from "./threadId";
import {
  CodeCheckoutId,
  CodeFileId,
  CodeRelativePath,
  CodeProjectFilePath,
} from "./checkoutThreads";
import { UtcTimestamp } from "./events";

/**
 * Bound on one listing response. The file explorer renders a bounded window
 * and says so in words when the tree is incomplete, so an unbounded walk of a
 * large monorepo would only cost memory without ever reaching the user.
 */
export const MAX_CODE_FILE_LISTING_ENTRIES = 1_000;

/** Bound on how deep a single listing walk descends below the requested directory. */
export const MAX_CODE_FILE_LISTING_DEPTH = 12;

/**
 * Server-decided openability for one listed file. The renderer never derives
 * this: the host knows the editable byte budget and whether the entry resolved
 * to a regular file inside the bound checkout, and says so.
 */
export const CodeFileListingAvailability = Schema.Union([
  Schema.Struct({ status: Schema.Literal("available") }),
  Schema.Struct({
    status: Schema.Literal("read-only"),
    reason: Schema.Literal("oversized"),
  }),
  Schema.Struct({
    status: Schema.Literal("unavailable"),
    reason: NonEmptyTrimmedString,
  }),
]);
export type CodeFileListingAvailability = typeof CodeFileListingAvailability.Type;

/**
 * One listed entry. `path` is always relative to the thread's bound checkout
 * root — the host absolute path is never part of this contract, so a renderer
 * or remote client cannot learn where the repository lives on the host.
 */
export const CodeFileListingEntry = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("directory"),
    path: CodeRelativePath,
  }),
  Schema.Struct({
    kind: Schema.Literal("file"),
    fileId: CodeFileId,
    path: CodeRelativePath,
    byteLength: NonNegativeInt,
    availability: CodeFileListingAvailability,
  }),
]);
export type CodeFileListingEntry = typeof CodeFileListingEntry.Type;

/**
 * One bounded, ephemeral listing of the checkout bound to a checkout thread.
 * `truncated` is authoritative: the renderer must tell the user the tree is
 * incomplete rather than presenting a partial walk as the whole repository.
 */
export const CodeFileListing = Schema.Struct({
  kind: Schema.Literal("code-file-listing"),
  threadId: ThreadId,
  checkoutId: CodeCheckoutId,
  /** Absent when the listing starts at the checkout root. */
  directory: Schema.optional(CodeRelativePath),
  entries: Schema.Array(CodeFileListingEntry),
  truncated: Schema.Boolean,
  observedAt: UtcTimestamp,
});
export type CodeFileListing = typeof CodeFileListing.Type;

export const CodeFileListingFailure = Schema.Struct({
  category: Schema.Literals(["invalid", "unauthorized", "unavailable", "not-found"]),
  message: NonEmptyTrimmedString,
});
export type CodeFileListingFailure = typeof CodeFileListingFailure.Type;

export const CodeFileListingResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("listed"),
    listing: CodeFileListing,
  }),
  Schema.Struct({
    status: Schema.Literal("failed"),
    failure: CodeFileListingFailure,
  }),
]);
export type CodeFileListingResult = typeof CodeFileListingResult.Type;

/**
 * Bound on how many changed paths one notice names. Past this the notice says
 * `truncated` and the renderer refetches the listing, which is cheaper and
 * more honest than streaming every path of a branch switch one at a time.
 */
export const MAX_CODE_FILE_CHANGE_PATHS = 64;

/**
 * One coalesced observation that files under a thread's checkout changed.
 *
 * The notice carries identity, never content: paths are relative to the
 * checkout root and nothing here says what changed or what the file now
 * contains. A renderer acts on it by refetching through the listing and open
 * routes, which apply the same confinement and authority they always did, so a
 * notice can never widen what a client may read.
 */
export const CodeFileChangeNotice = Schema.Struct({
  kind: Schema.Literal("code-file-change"),
  threadId: ThreadId,
  checkoutId: CodeCheckoutId,
  /** Present for an extra folder; paths stay relative to this approved root. */
  folder: Schema.optional(CodeProjectFilePath),
  paths: Schema.Array(CodeRelativePath).check(Schema.isMaxLength(MAX_CODE_FILE_CHANGE_PATHS)),
  /**
   * True when more changed than the notice can name, including a host that
   * reported a change without naming a file. `paths` is then a hint and the
   * whole surface has to be refreshed.
   */
  truncated: Schema.Boolean,
  observedAt: UtcTimestamp,
});
export type CodeFileChangeNotice = typeof CodeFileChangeNotice.Type;

export const decodeCodeFileChangeNotice = Schema.decodeUnknownSync(
  CodeFileChangeNotice,
  STRICT_DECODE_OPTIONS,
);

export const decodeCodeFileListingEntry = Schema.decodeUnknownSync(
  CodeFileListingEntry,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeFileListing = Schema.decodeUnknownSync(
  CodeFileListing,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeFileListingFailure = Schema.decodeUnknownSync(
  CodeFileListingFailure,
  STRICT_DECODE_OPTIONS,
);
export const decodeCodeFileListingResult = Schema.decodeUnknownSync(
  CodeFileListingResult,
  STRICT_DECODE_OPTIONS,
);
