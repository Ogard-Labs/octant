import { Schema } from "effect";
import { FolderSelectionRequest } from "./folderBrowse";
import {
  GuidString as Id,
  NonNegativeInt as Count,
  STRICT_DECODE_OPTIONS,
} from "./schemaPrimitives";
import { StorageOnlineSetup } from "./storageOnline";

const Label = Schema.NonEmptyString.check(Schema.isMaxLength(1024));
const Text = Schema.String.check(Schema.isMaxLength(512 * 1024));
const Thread = { threadId: Id };
const Link = { ...Thread, linkId: Id };
const Version = Schema.Union([Id, Schema.Literal("current")]);
const Location = { profileId: Id, folderRef: Schema.optional(Id) };
const Bytes = Schema.String.check(
  Schema.isMaxLength(11184812),
  Schema.isPattern(/^[a-zA-Z0-9+/]*={0,2}$/),
  Schema.makeFilter((value) => {
    if (value.length % 4 !== 0) return false;
    if (value.endsWith("==")) return /[AQgw]==$/.test(value);
    if (value.endsWith("=")) return /[AEIMQUYcgkosw048]=$/.test(value);
    return value.length < 11184812;
  }),
);

export const StorageRecipient = Schema.Struct({
  threadId: Schema.optional(Id),
  projectId: Schema.optional(Id),
  provider: Id,
  model: Label,
});
export type StorageRecipient = typeof StorageRecipient.Type;
export const StorageCommand = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("profiles") }),
  Schema.Struct({
    kind: Schema.Literal("add-folder"),
    candidate: FolderSelectionRequest,
    label: Label,
    writable: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("add-picked-folder"),
    receiptId: Id,
    label: Label,
    writable: Schema.Boolean,
  }),
  // OAuth connections return 'authorizing'. Poll finish until connected, or cancel.
  Schema.Struct({
    kind: Schema.Literal("connect"),
    setup: StorageOnlineSetup,
    remember: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({ kind: Schema.Literals(["finish", "cancel"]), attemptId: Id }),
  Schema.Struct({ kind: Schema.Literal("disconnect"), profileId: Id }),
  Schema.Struct({
    kind: Schema.Literal("list"),
    ...Location,
    query: Schema.optional(Schema.String.check(Schema.isMaxLength(256))),
    cursor: Schema.optional(Id),
  }),
  Schema.Struct({
    kind: Schema.Literal("preview"),
    profileId: Id,
    ref: Id,
    target: Schema.optional(StorageRecipient),
  }),
  Schema.Struct({ kind: Schema.Literal("save-copy"), ...Location, name: Label, base64: Bytes }),
  // A preview returns a short-lived choiceId. Attach a copy via the existing File path.
  // For original, link only after admission to a single personal thread.
  Schema.Struct({
    kind: Schema.Literal("link"),
    ...Thread,
    choiceId: Id,
    attachmentId: Schema.optional(Label),
  }),
  Schema.Struct({ kind: Schema.Literal("cancel-choice"), choiceId: Id }),
  Schema.Struct({ kind: Schema.Literal("state"), ...Thread }),
  Schema.Struct({
    kind: Schema.Literals(["open", "unlink", "revoke", "check"]),
    ...Link,
  }),
  Schema.Struct({
    kind: Schema.Literal("refresh"),
    ...Link,
    expectedRevision: Label,
    recoveryId: Schema.optional(Id),
  }),
  Schema.Struct({
    kind: Schema.Literal("save"),
    ...Link,
    proposalId: Id,
    remember: Schema.Boolean,
  }),
  Schema.Struct({ kind: Schema.Literals(["dismiss", "proposal-copy"]), ...Link, proposalId: Id }),
  Schema.Struct({ kind: Schema.Literal("history-policy"), ...Thread, enabled: Schema.Boolean }),
  Schema.Struct({ kind: Schema.Literal("clear-history"), ...Thread }),
  Schema.Struct({ kind: Schema.Literal("history"), ...Link }),
  Schema.Struct({ kind: Schema.Literal("compare"), ...Link, from: Version, to: Version }),
  // Only comparison to current returns a one-use restoreId.
  Schema.Struct({ kind: Schema.Literal("restore"), ...Link, restoreId: Id }),
]);
export type StorageCommand = typeof StorageCommand.Type;
export const decodeStorageCommand = Schema.decodeUnknownSync(StorageCommand, STRICT_DECODE_OPTIONS);

const Profile = Schema.Struct({
  id: Id,
  provider: Label,
  name: Label,
  writable: Schema.Boolean,
  online: Schema.Boolean,
});
const Item = Schema.Struct({
  ref: Id,
  name: Label,
  folder: Schema.Boolean,
  canEdit: Schema.Boolean,
});
const Comparison = { before: Text, after: Text };
const Status = Schema.Literals([
  "linked",
  "saved-locally",
  "saved-to-provider",
  "conflict",
  "unconfirmed",
  "unavailable",
]);
const Linked = Schema.Struct({
  ...Link,
  attachmentId: Schema.optional(Label),
  revision: Schema.optional(Label),
  scope: Schema.optional(Schema.Literals(["file", "selection"])),
  name: Label,
  profile: Label,
  provider: Label,
  status: Status,
  remembered: Schema.Boolean,
  needsReview: Schema.optional(Schema.Boolean),
  canRemember: Schema.Boolean,
  proposal: Schema.optional(Schema.Struct({ proposalId: Id, ...Comparison })),
});
const Entry = Schema.Struct({
  id: Id,
  first: Schema.optional(Schema.Boolean),
  createdAt: Count,
  expiresAt: Count,
  size: Count,
  actor: Schema.Literals(["person", "agent"]),
  turnId: Schema.optional(Schema.String),
  restoredFrom: Schema.optional(Id),
});
export type StorageProfile = typeof Profile.Type;
export type StorageItem = typeof Item.Type;
export type StorageLink = typeof Linked.Type;
export type StorageHistoryEntry = typeof Entry.Type;
export const StorageResult = Schema.Union([
  Schema.Struct({ outcome: Schema.Literal("profiles"), profiles: Schema.Array(Profile) }),
  Schema.Struct({
    outcome: Schema.Literal("authorizing"),
    attemptId: Id,
    authorizationUrl: Schema.String,
  }),
  Schema.Struct({
    outcome: Schema.Literal("list"),
    items: Schema.Array(Item),
    cursor: Schema.optional(Id),
  }),
  Schema.Struct({
    outcome: Schema.Literal("preview"),
    name: Label,
    base64: Bytes,
    mimeType: Schema.optional(Label),
    revision: Schema.optional(Label),
    text: Schema.optional(Text),
    canEdit: Schema.Boolean,
    choiceId: Schema.optional(Id),
    choiceExpiresAt: Schema.optional(Schema.Int),
    recoveryId: Schema.optional(Id),
    reason: Schema.optional(Label),
  }),
  Schema.Struct({
    outcome: Schema.Literal("state"),
    links: Schema.Array(Linked),
    historyEnabled: Schema.Boolean,
  }),
  Schema.Struct({ outcome: Schema.Literal("history"), entries: Schema.Array(Entry) }),
  Schema.Struct({
    outcome: Schema.Literal("compare"),
    ...Comparison,
    restoreId: Schema.optional(Id),
  }),
  Schema.Struct({
    outcome: Schema.Literals([
      "ok",
      "pending",
      "saved-locally",
      "saved-to-provider",
      "unconfirmed",
      "conflict",
      "refused",
      "expired",
      "unavailable",
      "too-large",
    ]),
  }),
]);
export type StorageResult = typeof StorageResult.Type;
export const decodeStorageResult = Schema.decodeUnknownSync(StorageResult, STRICT_DECODE_OPTIONS);
