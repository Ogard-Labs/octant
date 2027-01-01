import { Schema } from "effect";

const label = Schema.NonEmptyString.check(Schema.isMaxLength(256));
const secret = Schema.NonEmptyString.check(Schema.isMaxLength(16_384));
const path = Schema.String.check(Schema.isMaxLength(2048));
const endpoint = Schema.NonEmptyString.check(
  Schema.isMaxLength(2048),
  Schema.isPattern(/^https:\/\//),
);
const oauth = { clientId: label, write: Schema.Boolean };

export const WebDavStorageSetup = Schema.Struct({
  provider: Schema.Literal("webdav"),
  remember: Schema.optional(Schema.Boolean),
  endpoint,
  username: label,
  password: secret,
  write: Schema.optional(Schema.Boolean),
});

export const S3StorageSetup = Schema.Struct({
  provider: Schema.Literal("s3"),
  remember: Schema.optional(Schema.Boolean),
  endpoint,
  region: label,
  bucket: label,
  prefix: path,
  accessKey: label,
  secretKey: secret,
});

export const DropboxStorageSetup = Schema.Struct({
  provider: Schema.Literal("dropbox"),
  remember: Schema.optional(Schema.Boolean),
  ...oauth,
  fullDropbox: Schema.optional(Schema.Boolean),
  audience: Schema.optional(Schema.Boolean),
});

// Setup requests are owner-only and ephemeral. Never use this schema for events.
export const StorageOnlineSetup = Schema.Union([
  Schema.Struct({
    provider: Schema.Literal("jottacloud"),
    remember: Schema.optional(Schema.Boolean),
    token: secret,
    mount: Schema.Literals(["Sync", "Archive"]),
    root: path,
  }),
  WebDavStorageSetup,
  S3StorageSetup,
  DropboxStorageSetup,
  Schema.Struct({
    provider: Schema.Literal("google-drive"),
    ...oauth,
    browse: Schema.optional(Schema.Boolean),
  }),
  Schema.Struct({
    provider: Schema.Literal("onedrive"),
    ...oauth,
    tenant: Schema.optional(label),
    libraryId: Schema.optional(label),
  }),
]);
export type StorageOnlineSetup = typeof StorageOnlineSetup.Type;
