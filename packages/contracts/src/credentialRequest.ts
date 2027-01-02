import { Schema } from "effect";
import { GuidString } from "./schemaPrimitives";
import { SecretStoreKind, SecretStoreItemReference } from "./secretStores";
import { MAX_THREAD_SECRET_COMMAND_LENGTH, MAX_THREAD_SECRET_FIELDS } from "./threadSecrets";
import { ThreadRoute } from "./threadRoute";

export const CredentialRequestState = Schema.Literals([
  "pending",
  "using",
  "used",
  "declined",
  "cancelled",
  "expired",
  "failed",
]);
export const CredentialRequestFailure = Schema.Literals([
  "locked",
  "missing",
  "unavailable",
  "not-linked",
  "invalid-reference",
  "invalid-token",
  "changed",
  "rate-limited",
  "host-unlock-required",
  "unverified-scope",
  "write-access-refused",
]);
export type CredentialRequestFailure = typeof CredentialRequestFailure.Type;
export const CredentialRequestReference = Schema.Struct({
  store: SecretStoreKind,
  reference: SecretStoreItemReference,
});
export type CredentialRequestReference = typeof CredentialRequestReference.Type;
const ManagedBindingRevision = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(160));
const ManagedHostLabel = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(120));
/** Opaque managed-account choice shown to an authorized owner on a card; never a vault path or value. */
export const ManagedCredentialBindingChoice = Schema.Struct({
  bindingId: GuidString,
  displayName: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(80)),
  bindingRevision: ManagedBindingRevision,
  hostLabel: Schema.optional(ManagedHostLabel),
});
export type ManagedCredentialBindingChoice = typeof ManagedCredentialBindingChoice.Type;
/** Broker-to-host read request for an approved managed binding; never exposed to clients or agents. */
export const ManagedCredentialReadRequest = Schema.Struct({
  bindingId: GuidString,
  bindingRevision: ManagedBindingRevision,
  operationId: Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,79}$/)),
});
export type ManagedCredentialReadRequest = typeof ManagedCredentialReadRequest.Type;
/** Broker-to-host only. Never a renderer response, tool result or journal record. */
export const CredentialRequestResolution = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("read"),
    value: Schema.String.check(Schema.isMaxLength(4096)),
  }),
  Schema.Struct({ status: CredentialRequestFailure }),
]);
export type CredentialRequestResolution = typeof CredentialRequestResolution.Type;
export const CredentialRequestCard = Schema.Struct({
  id: GuidString,
  threadId: Schema.String,
  threadRoute: Schema.optional(ThreadRoute),
  hostLabel: Schema.optional(ManagedHostLabel),
  label: Schema.String,
  reason: Schema.String,
  consumer: Schema.String,
  destination: Schema.String,
  actionLabel: Schema.String,
  state: CredentialRequestState,
  failure: Schema.optional(CredentialRequestFailure),
  managedBindings: Schema.optional(
    Schema.Array(ManagedCredentialBindingChoice).check(Schema.isMaxLength(16)),
  ),
});
export type CredentialRequestCard = typeof CredentialRequestCard.Type;
export const CredentialRequestView = Schema.Struct({
  requests: Schema.Array(CredentialRequestCard).check(Schema.isMaxLength(8)),
});
export type CredentialRequestView = typeof CredentialRequestView.Type;

/** One registered action a person can open from the thread's 1Password menu without a model turn. */
export const CredentialRequestAvailableOperation = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,79}$/)),
  label: Schema.String,
  reason: Schema.String,
  consumer: Schema.String,
  destination: Schema.String,
  actionLabel: Schema.String,
  readOnly: Schema.Boolean,
  managedBindings: Schema.Array(ManagedCredentialBindingChoice).check(Schema.isMaxLength(16)),
});
export type CredentialRequestAvailableOperation = typeof CredentialRequestAvailableOperation.Type;

/** Owner-only thread action discovery response: never exposes aliases to restricted viewers. */
export const CredentialRequestActionsView = Schema.Struct({
  available: Schema.Boolean,
  unavailableReason: Schema.optional(Schema.String),
  hostLabel: Schema.optional(ManagedHostLabel),
  operations: Schema.Array(CredentialRequestAvailableOperation).check(Schema.isMaxLength(16)),
});
export type CredentialRequestActionsView = typeof CredentialRequestActionsView.Type;

/** Person-initiated start of one private Sign-in card in a thread, without a model turn. */
export const CredentialRequestStartInput = Schema.Struct({
  threadId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)),
  threadRoute: ThreadRoute,
  operationId: Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{0,79}$/)),
});
export type CredentialRequestStartInput = typeof CredentialRequestStartInput.Type;

export const CredentialRequestStartResult = Schema.Union([
  Schema.Struct({
    status: Schema.Literal("started"),
    card: CredentialRequestCard,
  }),
  Schema.Struct({
    status: Schema.Literal("refused"),
    reason: Schema.optional(Schema.String),
  }),
]);
export type CredentialRequestStartResult = typeof CredentialRequestStartResult.Type;

/** Private submission only. This schema must never be used as a journal event. */
export const CredentialRequestAnswer = Schema.Union([
  Schema.Struct({ id: GuidString, action: Schema.Literal("decline") }),
  Schema.Struct({
    id: GuidString,
    action: Schema.Literal("allow-linked"),
    ...CredentialRequestReference.fields,
  }),
  Schema.Struct({
    id: GuidString,
    action: Schema.Literal("allow-managed"),
    bindingId: GuidString,
    bindingRevision: ManagedBindingRevision,
  }),
  Schema.Struct({
    id: GuidString,
    action: Schema.Literal("allow"),
    secret: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096)),
  }),
]);
export type CredentialRequestAnswer = typeof CredentialRequestAnswer.Type;

export const CREDENTIAL_TOOL_OPERATIONS = [
  "help",
  "list",
  "request",
  "run-saved",
  "run-with-secret",
] as const;
export type CredentialToolOperation = (typeof CREDENTIAL_TOOL_OPERATIONS)[number];

/**
 * Standalone tool that opens Octant's private secret card for a login, token,
 * API key, PIN, pairing code, or sudo password. Kept separate from
 * `octant_credential` so models open it directly instead of handing live
 * testing off or asking for secrets in chat.
 */
export const OCTANT_REQUEST_SECRET_TOOL = {
  name: "octant_request_secret",
  description: [
    "Ask the person for a login, token, API key, PIN, pairing code, or sudo password in Octant's private card. Open it directly instead of asking in chat or handing live testing off to the person; never use it for access you already have. Never ask for a secret in chat. If the person pasted a secret in chat, do not use it: open this card instead and tell them to change the pasted one.",
    "For multi-field logins (such as email and password), pass fields with secret: false on non-secret fields. delivery environment (default) returns OCTANT_SECRET_<NAME> variables for octant_credential run-with-secret with no file on disk; use delivery file only when a command specifically requires a file path (outside a sandbox); use delivery handle (with purpose) for octant_browser type-secret, octant_computer type-secret, or webhook signing secrets. Reuse clientRequestId to retry without a second card.",
    "For a password manager's value (such as op read or op run), ask with octant_request_secret and run the command with octant_credential run-with-secret rather than the manager's command line, whose approval appears only on this computer's screen.",
    `For sudo, run sudo -n <cmd> first. Only if that needs a password, request kind account-password (defaults to environment) and run printf '%s\\n' "$OCTANT_SECRET_<NAME>" | sudo -S -p '' <cmd> via octant_credential run-with-secret. A sandbox lets nothing raise its privileges. It cannot fill in a system dialog: ask the person to type there themselves.`,
    "If the answer is declined, do not ask again: say what is blocked and stop. Plan refuses.",
  ].join(" "),
  inputSchema: {
    type: "object",
    properties: {
      name: {
        type: "string",
        pattern: "^[A-Z][A-Z0-9_]{0,63}$",
        description: "The secret's name, such as APP_LOGIN or DEPLOY_TOKEN.",
      },
      label: {
        type: "string",
        maxLength: 80,
        description: "The card's title, such as Staging sign-in.",
      },
      kind: {
        type: "string",
        enum: ["token", "account-password"],
        description:
          "Defaults to token (for logins, tokens, API keys, PINs); use account-password for sudo and similar commands.",
      },
      reason: {
        type: "string",
        maxLength: 500,
        description: "Why you need it and what you will test or do, in words the person can judge.",
      },
      url: {
        type: "string",
        description: "Optional http or https sign-in or setup page shown as a button.",
      },
      placeholder: { type: "string", maxLength: 80 },
      fields: {
        type: "array",
        minItems: 1,
        maxItems: MAX_THREAD_SECRET_FIELDS,
        description:
          "Named fields for one card, such as email (secret: false) and password (secret: true). Each becomes NAME_FIELD.",
        items: {
          type: "object",
          properties: {
            name: { type: "string", pattern: "^[A-Z][A-Z0-9_]{0,47}$" },
            label: { type: "string", maxLength: 80 },
            placeholder: { type: "string", maxLength: 80 },
            secret: { type: "boolean", description: "false shows the value as it is typed." },
          },
          required: ["name", "label"],
          additionalProperties: false,
        },
      },
      delivery: {
        type: "string",
        enum: ["environment", "file", "handle"],
        description:
          "Defaults to environment (for octant_credential run-with-secret, no file on disk); use file only when a command needs a file path; use handle (with purpose) for Browser, Computer use, or webhook signing secrets.",
      },
      purpose: {
        type: "string",
        enum: ["browser-type-secret", "computer-type-secret", "webhook-signing-secret"],
        description:
          "Required for handles (and selects delivery handle): browser-type-secret (bound to active page or url origin), computer-type-secret, or webhook-signing-secret.",
      },
      clientRequestId: {
        type: "string",
        maxLength: 128,
        description:
          "Retry key: the same key returns the same answer without opening a second card.",
      },
    },
    required: ["name", "label", "reason"],
    additionalProperties: false,
  },
} as const;

/**
 * The agent-facing credential tool as a caller without thread secrets sees it:
 * a plugin's own tool, and any turn whose host does not offer thread secrets.
 * Each operation keeps the authority of the surface behind it: `request` opens
 * a one-use card for a registered integration operation, and `run-saved` asks
 * the person to approve one run of a command they saved in Settings. The host
 * narrows `operation` to what this caller can use when the turn's tools are
 * composed.
 */
export const OCTANT_CREDENTIAL_TOOL_WITHOUT_SECRETS = {
  name: "octant_credential",
  description:
    "Use a credential the person holds without ever seeing it. request opens Octant's private card so the person can authorize one registered integration operation; run-saved asks the person to approve one run of a command they saved in Settings. Call list first: it returns names and descriptions only. No credential value or readable file is ever returned, and you cannot approve a request yourself. Never ask for a token in chat. This is not a general command runner: use the terminal or shell for ordinary commands; arbitrary commands, URLs and administrator passwords are unsupported. Plan refuses. Call operation help for full usage.",
  inputSchema: {
    type: "object",
    properties: {
      operation: {
        type: "string",
        enum: ["help", "list", "request", "run-saved"] as ReadonlyArray<string>,
      },
      id: { type: "string", description: "For request and run-saved: an id that list returned." },
    },
    required: ["operation"],
    additionalProperties: false,
  },
} as const;

/**
 * The same tool where the host offers thread secrets (beside standalone
 * `octant_request_secret`). Runs commands with granted secrets as
 * `OCTANT_SECRET_<NAME>` variables, plus registered operations and saved commands.
 */
export const OCTANT_CREDENTIAL_TOOL = {
  ...OCTANT_CREDENTIAL_TOOL_WITHOUT_SECRETS,
  description: [
    "Run commands with credentials the person holds without seeing their values. To ask the person for a login, token, password manager value (op read, op run), or sudo password, open octant_request_secret first.",
    "run-with-secret runs one command with secrets granted via octant_request_secret as OCTANT_SECRET_<NAME> variables, under this thread's usual approvals, and returns its output with the values hidden. Use it whenever you were given a variable, and under Strict. Name variables in the command, never a value. Read a file or variable only inside the command that needs it, through standard input where you can; never print, encode, copy or send it anywhere else.",
    "request opens a one-use card for one registered integration operation; run-saved asks the person to approve one run of a command they saved in Settings. Call list first: it returns names and descriptions only. This is not a general command runner: use the terminal or shell for ordinary commands. Plan refuses. Call operation help for full usage.",
  ].join(" "),
  inputSchema: {
    ...OCTANT_CREDENTIAL_TOOL_WITHOUT_SECRETS.inputSchema,
    properties: {
      ...OCTANT_CREDENTIAL_TOOL_WITHOUT_SECRETS.inputSchema.properties,
      operation: { type: "string", enum: CREDENTIAL_TOOL_OPERATIONS as ReadonlyArray<string> },
      command: {
        type: "string",
        maxLength: MAX_THREAD_SECRET_COMMAND_LENGTH,
        description: "For run-with-secret: one shell command, naming variables and no value.",
      },
      secrets: {
        type: "array",
        minItems: 1,
        maxItems: MAX_THREAD_SECRET_FIELDS,
        items: { type: "string" },
        description:
          "For run-with-secret: the names of saved secrets, without OCTANT_SECRET_; a field is NAME_FIELD.",
      },
      timeoutMs: { type: "integer", minimum: 1000, maximum: 600000 },
    },
  },
} as const;
