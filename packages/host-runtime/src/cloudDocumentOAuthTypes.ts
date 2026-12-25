import { Schema } from "effect";

// Private wire between the credential broker and the host's document adapters.
// The renderer never receives these grants, candidate ids or bearer material.
const opaqueId = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/),
);
const field = Schema.NonEmptyString.check(Schema.isMaxLength(256));
const binding = {
  route: Schema.Literals(["personal", "microsoft"]),
  service: Schema.Literals(["drive", "docs", "sheets", "slides", "onedrive", "outlook"]),
  clientId: field,
  permission: Schema.Literals(["read-only", "read-write"]),
  picker: Schema.Boolean,
  offline: Schema.Boolean,
  tenant: Schema.optional(field),
};

export const CloudDocumentConnect = Schema.Struct({ ...binding, windowId: field });
export type CloudDocumentConnect = typeof CloudDocumentConnect.Type;

export const CloudDocumentCandidates = Schema.Array(
  Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,256}$/)),
).check(Schema.isMaxLength(100));
const grant = {
  candidates: Schema.optional(CloudDocumentCandidates),
  ...binding,
  account: field,
  connectionId: opaqueId,
  generation: Schema.Int.check(Schema.isGreaterThan(0)),
  scopes: Schema.Array(field).check(Schema.isMaxLength(3)),
};
export const CloudDocumentGrant = Schema.Struct(grant);
export type CloudDocumentGrant = typeof CloudDocumentGrant.Type;
export const CloudDocumentAuthorization = Schema.Struct({
  attemptId: opaqueId,
  authorizationUrl: Schema.NonEmptyString.check(Schema.isMaxLength(4096)),
});
export type CloudDocumentAuthorization = typeof CloudDocumentAuthorization.Type;
export const CloudDocumentStatus = Schema.Union([
  Schema.Struct({ status: Schema.Literals(["pending", "refused", "cancelled"]) }),
  Schema.Struct({
    status: Schema.Literal("connected"),
    grant: CloudDocumentGrant,
    candidates: CloudDocumentCandidates,
  }),
]);
export type CloudDocumentStatus = typeof CloudDocumentStatus.Type;

export const CloudDocumentBearer = Schema.Struct({
  ...grant,
  accessToken: Schema.String.check(Schema.isPattern(/^[!-~]{1,16384}$/)),
});
export type CloudDocumentBearer = typeof CloudDocumentBearer.Type;
