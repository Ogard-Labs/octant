import { Schema } from "effect";
import {
  CredentialRequestResolution,
  ManagedCredentialBindingChoice,
  type CredentialRequestReference,
  type ManagedCredentialReadRequest,
} from "@octant/contracts/credential-request";
import {
  decodeCommandCredentialHostRequest,
  decodeCommandCredentialHostResult,
  type CommandCredentialHostRequest,
  type CommandCredentialHostResult,
} from "@octant/contracts/command-credentials";
/**
 * The server's handle on the host credential broker's linked-secret-store
 * routes. Every call answers with a value: a broker that is down, refuses, or
 * answers in an unexpected shape is `broker-unavailable`, never an exception
 * and never a guess. Only the private request-card lookup and scoped cloud sessions carry transient credential material; they are never renderer responses.
 */

import {
  decodeGoogleCliAccountReference,
  decodeGoogleCliAccountIdentity,
  decodeSecretStoreBrowseResult,
  ManagedOnePasswordAccountSummary,
  ManagedOnePasswordBindingSummary,
  ManagedOnePasswordFailureReason,
  ManagedOnePasswordVaultItemSummary,
  type AwsCliKeyReference,
  type GoogleCliAccountReference,
  type ManagedOnePasswordAccountSummary as ManagedOnePasswordAccountSummaryType,
  type ManagedOnePasswordBindingSummary as ManagedOnePasswordBindingSummaryType,
  type ManagedOnePasswordFailureReason as ManagedOnePasswordFailureReasonType,
  type ManagedOnePasswordVaultItemSummary as ManagedOnePasswordVaultItemSummaryType,
  type SecretStoreBrowseResult,
  type SecretStoreBrowseStep,
  type SecretStoreKind,
  type SecretStoreToolState,
} from "@octant/contracts/secret-stores";
import { decodeUtcTimestamp, type UtcTimestamp } from "@octant/contracts";
import {
  decodeBrowserCredentialCandidateList,
  decodeBrowserCredentialMetadata,
  type BrowserCredentialCandidateList,
  type BrowserCredentialItem,
  type BrowserCredentialMetadata,
  decodeBrowserCredentialHostResult,
  type BrowserCredentialHostCommand,
  type BrowserCredentialHostResult,
} from "@octant/contracts/browser-credential-use";

export type BrowserMetadataAnswer =
  | { readonly status: "described"; readonly metadata: BrowserCredentialMetadata }
  | {
      readonly status:
        | "invalid-item"
        | "locked"
        | "missing"
        | "unavailable"
        | "not-linked"
        | "uncertain"
        | "changed";
    };

/** Saved logins for one page's site: names and ids, or why the store gave none. */
export type BrowserCandidatesAnswer =
  | ({ readonly status: "listed" } & BrowserCredentialCandidateList)
  | { readonly status: "locked" | "unavailable" | "not-linked" | "changed" };

const MAX_BROWSE_REPLY_BYTES = 2 * 1024 * 1024;

export type SecretStoreNamespace = "provider" | "mcp-server";
export type SecretStoreBrokerDown = { readonly status: "broker-unavailable" };

export type StoreCheckStatus =
  | "found"
  | "locked"
  | "missing"
  | "unavailable"
  | "not-linked"
  | "invalid-reference";

export interface BrokerStoreStatus {
  readonly kind: SecretStoreKind;
  readonly label: string;
  readonly linked: boolean;
  readonly linkedAt?: string;
  readonly tool: SecretStoreToolState;
}

export type PointStatus = Exclude<StoreCheckStatus, "found"> | "pointed" | "key-already-stored";

export type ReferenceAnswer =
  | { readonly status: "none" }
  | { readonly status: "linked"; readonly store: SecretStoreKind; readonly reference: string };

export type AwsCliReferenceAnswer =
  | { readonly status: "none" }
  | { readonly status: "linked"; readonly pointer: AwsCliKeyReference };

/**
 * A short-lived AWS session for one command, or why there is none. The
 * long-lived key pair never reaches the server; only this session does.
 */
export type AwsCliSessionAnswer =
  | {
      readonly status: "issued";
      readonly accessKeyId: string;
      readonly secretAccessKey: string;
      readonly sessionToken: string;
      readonly expiration: string;
    }
  | {
      readonly status:
        | "none"
        | "locked"
        | "missing"
        | "unavailable"
        | "not-linked"
        | "invalid-reference"
        | "refused";
    };

export type GoogleCliReferenceAnswer =
  | { readonly status: "none" }
  | {
      readonly status: "linked";
      readonly pointer: GoogleCliAccountReference;
      readonly sessionExpiresAt?: UtcTimestamp;
    };
export type GoogleCliPointStatus =
  | Exclude<StoreCheckStatus, "found">
  | "pointed"
  | "refused"
  | "superseded";
export type GoogleCliSessionAnswer =
  | {
      readonly status: "issued";
      readonly accessToken: string;
      readonly expiration: string;
      readonly serviceAccountEmail: string;
      readonly scopes: ReadonlyArray<string>;
    }
  | { readonly status: "none" | "refused" | Exclude<StoreCheckStatus, "found"> };
export type ManagedOnePasswordBrokerStatus =
  | {
      readonly status: "ok";
      readonly configured: boolean;
      readonly account?: ManagedOnePasswordAccountSummaryType;
      readonly bindings: ReadonlyArray<ManagedOnePasswordBindingSummaryType>;
      readonly pendingDeletion?: boolean;
    }
  | SecretStoreBrokerDown;

export type ManagedOnePasswordBrokerConfigure =
  | { readonly status: "configured"; readonly account: ManagedOnePasswordAccountSummaryType }
  | { readonly status: ManagedOnePasswordFailureReasonType }
  | SecretStoreBrokerDown;

export type ManagedOnePasswordBrokerRemove =
  | { readonly status: "removed"; readonly accountId?: string }
  | {
      readonly status: "host-unlock-required" | "unavailable";
      readonly accountId?: string;
      readonly pendingDeletion: true;
    }
  | SecretStoreBrokerDown;

export type ManagedOnePasswordBrokerListItems =
  | {
      readonly status: "listed";
      readonly items: ReadonlyArray<ManagedOnePasswordVaultItemSummaryType>;
      readonly truncated: boolean;
    }
  | { readonly status: ManagedOnePasswordFailureReasonType }
  | SecretStoreBrokerDown;

export type ManagedOnePasswordBrokerSaveBinding =
  | {
      readonly status: "saved";
      readonly binding: ManagedOnePasswordBindingSummaryType;
      readonly replaced: boolean;
    }
  | { readonly status: ManagedOnePasswordFailureReasonType }
  | SecretStoreBrokerDown;

export type ManagedOnePasswordBrokerRemoveBinding =
  | { readonly status: "removed" | "not-found" }
  | SecretStoreBrokerDown;

export interface SecretStoreBrokerClient {
  /** Transient lookup for an already claimed local credential card; never expose to a client. */
  readonly requestCardRead?: (
    reference: CredentialRequestReference,
    signal: AbortSignal,
  ) => Promise<CredentialRequestResolution>;
  /** Host-local managed 1Password Settings status (non-secret summaries only). */
  readonly managedOnePasswordStatus?: (
    signal?: AbortSignal,
  ) => Promise<ManagedOnePasswordBrokerStatus>;
  /** Host-local managed 1Password service-account setup; token stays inside the broker. */
  readonly managedOnePasswordConfigure?: (
    input: {
      readonly displayName: string;
      readonly token: string;
      readonly ownerConfirmedReadOnlyScope: true;
    },
    signal?: AbortSignal,
  ) => Promise<ManagedOnePasswordBrokerConfigure>;
  /** Host-local managed 1Password unlink/removal (or atomic cleanup of pending deletions only). */
  readonly managedOnePasswordRemove?: (
    input?: { readonly cleanupOnly?: boolean },
    signal?: AbortSignal,
  ) => Promise<ManagedOnePasswordBrokerRemove>;
  /** Host-local non-secret item/field overview from the dedicated read-only vault. */
  readonly managedOnePasswordListItems?: (
    signal?: AbortSignal,
  ) => Promise<ManagedOnePasswordBrokerListItems>;
  /** Host-local opaque binding creation or update. */
  readonly managedOnePasswordSaveBinding?: (
    input: {
      readonly bindingId?: string;
      readonly displayName: string;
      readonly itemId: string;
      readonly fieldId: string;
      readonly otp?: boolean;
      readonly allowedOperationIds: ReadonlyArray<string>;
    },
    signal?: AbortSignal,
  ) => Promise<ManagedOnePasswordBrokerSaveBinding>;
  /** Host-local opaque binding removal. */
  readonly managedOnePasswordRemoveBinding?: (
    bindingId: string,
    signal?: AbortSignal,
  ) => Promise<ManagedOnePasswordBrokerRemoveBinding>;
  /** Opaque managed 1Password bindings permitted for one operation; never vault paths or values. */
  readonly managedOnePasswordBindingsForOperation?: (
    operationId: string,
    signal?: AbortSignal,
  ) => Promise<ReadonlyArray<ManagedCredentialBindingChoice>>;
  /** Rechecks that a managed 1Password binding and revision still stand immediately before dispatch. */
  readonly managedOnePasswordVerifyBinding?: (
    request: ManagedCredentialReadRequest,
    signal?: AbortSignal,
  ) => Promise<boolean>;
  /** Transient managed 1Password read for an already claimed card; never expose to a client. */
  readonly managedOnePasswordReadOperation?: (
    request: ManagedCredentialReadRequest,
    signal: AbortSignal,
  ) => Promise<CredentialRequestResolution>;
  /** Names in a linked store, for a person picking an item on a card. */
  readonly browse?: (
    step: SecretStoreBrowseStep,
    signal: AbortSignal,
  ) => Promise<SecretStoreBrowseResult>;
  readonly googleCliReference?: (
    signal?: AbortSignal,
  ) => Promise<GoogleCliReferenceAnswer | SecretStoreBrokerDown>;
  readonly pointGoogleCli?: (
    pointer: GoogleCliAccountReference,
  ) => Promise<{ readonly status: GoogleCliPointStatus } | SecretStoreBrokerDown>;
  readonly restoreGoogleCli?: (
    pointer: GoogleCliAccountReference,
  ) => Promise<{ readonly status: GoogleCliPointStatus } | SecretStoreBrokerDown>;
  readonly clearGoogleCli?: () => Promise<
    | { readonly status: "none" }
    | { readonly status: "cleared"; readonly pointer: GoogleCliAccountReference }
    | SecretStoreBrokerDown
  >;
  readonly googleCliSession?: (
    signal?: AbortSignal,
  ) => Promise<GoogleCliSessionAnswer | SecretStoreBrokerDown>;
  readonly browserFill?: (
    command: BrowserCredentialHostCommand,
  ) => Promise<BrowserCredentialHostResult>;
  readonly browserMetadata?: (item: BrowserCredentialItem) => Promise<BrowserMetadataAnswer>;
  readonly browserCandidates?: (origin: string) => Promise<BrowserCandidatesAnswer>;
  readonly commandUse?: (
    request: CommandCredentialHostRequest,
  ) => Promise<CommandCredentialHostResult>;
  readonly awsCliReference: () => Promise<AwsCliReferenceAnswer | SecretStoreBrokerDown>;
  /** Points the AWS command line at two items, after the broker proved both resolve now. */
  readonly pointAwsCli: (
    pointer: AwsCliKeyReference,
  ) => Promise<
    { readonly status: Exclude<PointStatus, "key-already-stored"> } | SecretStoreBrokerDown
  >;
  /** Puts an earlier pointer back without reading its items, for undoing a change. */
  readonly restoreAwsCli: (
    pointer: AwsCliKeyReference,
  ) => Promise<
    { readonly status: "pointed" | "not-linked" | "invalid-reference" } | SecretStoreBrokerDown
  >;
  readonly clearAwsCli: () => Promise<
    | { readonly status: "cleared"; readonly pointer: AwsCliKeyReference }
    | { readonly status: "none" }
    | SecretStoreBrokerDown
  >;
  readonly awsCliSession: () => Promise<AwsCliSessionAnswer | SecretStoreBrokerDown>;
  readonly status: () => Promise<
    | { readonly status: "ok"; readonly stores: ReadonlyArray<BrokerStoreStatus> }
    | SecretStoreBrokerDown
  >;
  readonly link: (
    store: SecretStoreKind,
  ) => Promise<
    | { readonly status: "linked" | "locked" | "not-installed" | "unavailable" }
    | SecretStoreBrokerDown
  >;
  readonly unlink: (
    store: SecretStoreKind,
  ) => Promise<{ readonly status: "unlinked" } | SecretStoreBrokerDown>;
  readonly check: (
    store: SecretStoreKind,
    reference: string,
  ) => Promise<{ readonly status: StoreCheckStatus } | SecretStoreBrokerDown>;
  readonly point: (input: {
    readonly namespace: SecretStoreNamespace;
    readonly id: string;
    readonly store: SecretStoreKind;
    readonly reference: string;
  }) => Promise<{ readonly status: PointStatus } | SecretStoreBrokerDown>;
  /** Puts a pointer back without reading its item, for undoing a change. */
  readonly restore: (input: {
    readonly namespace: SecretStoreNamespace;
    readonly id: string;
    readonly store: SecretStoreKind;
    readonly reference: string;
  }) => Promise<{ readonly status: PointStatus } | SecretStoreBrokerDown>;
  readonly reference: (input: {
    readonly namespace: SecretStoreNamespace;
    readonly id: string;
  }) => Promise<ReferenceAnswer | SecretStoreBrokerDown>;
  /** Removes a pointer; answers what it pointed at so the change can be journaled. */
  readonly clear: (input: {
    readonly namespace: SecretStoreNamespace;
    readonly id: string;
  }) => Promise<
    | { readonly status: "cleared"; readonly store: SecretStoreKind; readonly reference: string }
    | { readonly status: "none" }
    | SecretStoreBrokerDown
  >;
}

export interface SecretStoreBrokerClientOptions {
  readonly url: string;
  readonly token: string;
  readonly fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
}

const DOWN: SecretStoreBrokerDown = { status: "broker-unavailable" };
const CHECK_STATUSES: ReadonlyArray<string> = [
  "found",
  "locked",
  "missing",
  "unavailable",
  "not-linked",
  "invalid-reference",
];
const TOOL_STATES: ReadonlyArray<string> = ["ready", "locked", "not-installed", "unavailable"];

export function makeSecretStoreBrokerClient(
  options: SecretStoreBrokerClientOptions,
): SecretStoreBrokerClient {
  const fetchPort = options.fetch ?? globalThis.fetch;
  const post = async (
    operation: string,
    body: object,
    signal?: AbortSignal,
    maxBytes?: number,
  ): Promise<Record<string, unknown> | undefined> => {
    try {
      const response = await fetchPort(
        new URL(
          operation.startsWith("/") ? operation : `/v1/secret-stores/${operation}`,
          options.url,
        ).toString(),
        {
          method: "POST",
          redirect: "error",
          ...(signal === undefined ? {} : { signal }),
          headers: {
            "content-type": "application/json",
            "x-octant-credential-broker-token": options.token,
          },
          body: JSON.stringify(body),
        },
      );
      if (!response.ok) return undefined;
      let parsed: unknown;
      if (maxBytes === undefined) parsed = await response.json();
      else {
        if (response.body === null) return undefined;
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let length = 0;
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          length += chunk.value.byteLength;
          if (length > maxBytes) {
            await reader.cancel();
            return undefined;
          }
          chunks.push(chunk.value);
        }
        parsed = JSON.parse(Buffer.concat(chunks, length).toString("utf8"));
      }
      return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : undefined;
    } catch {
      return undefined;
    }
  };
  const isKind = (value: unknown): value is SecretStoreKind => value === "onepassword";
  const awsPointerOf = (answer: Record<string, unknown>): AwsCliKeyReference | undefined =>
    isKind(answer.store) &&
    typeof answer.accessKeyIdReference === "string" &&
    typeof answer.secretAccessKeyReference === "string"
      ? {
          store: answer.store,
          accessKeyIdReference: answer.accessKeyIdReference,
          secretAccessKeyReference: answer.secretAccessKeyReference,
        }
      : undefined;
  const AWS = "/v1/cloud-cli/aws/";

  const GOOGLE = "/v1/cloud-cli/google/";
  const googlePointer = (
    answer: Record<string, unknown>,
  ): GoogleCliAccountReference | undefined => {
    try {
      return decodeGoogleCliAccountReference({
        store: answer.store,
        reference: answer.reference,
        serviceAccountEmail: answer.serviceAccountEmail,
        scopes: answer.scopes,
      });
    } catch {
      return undefined;
    }
  };
  const pointGoogle = async (
    operation: "point" | "restore",
    pointer: GoogleCliAccountReference,
  ): Promise<{ readonly status: GoogleCliPointStatus } | SecretStoreBrokerDown> => {
    const status = (await post(`${GOOGLE}${operation}`, pointer))?.status;
    if (
      status === "pointed" ||
      status === "refused" ||
      status === "superseded" ||
      status === "locked" ||
      status === "missing" ||
      status === "unavailable" ||
      status === "not-linked" ||
      status === "invalid-reference"
    )
      return { status };
    return DOWN;
  };
  return {
    requestCardRead: async (reference, signal) => {
      try {
        return Schema.decodeUnknownSync(CredentialRequestResolution)(
          await post("request-card-read", reference, signal, 32_768),
        );
      } catch {
        return { status: "unavailable" };
      }
    },
    browse: async (step, signal) => {
      try {
        return decodeSecretStoreBrowseResult(
          await post("browse", { store: "onepassword", step }, signal, MAX_BROWSE_REPLY_BYTES),
        );
      } catch {
        return { status: "unavailable" };
      }
    },
    googleCliReference: async (signal) => {
      const answer = await post(`${GOOGLE}reference`, {}, signal);
      if (answer?.status === "none") return { status: "none" };
      if (answer === undefined || answer.status !== "linked") return DOWN;
      const pointer = googlePointer(answer);
      if (pointer === undefined) return DOWN;
      let sessionExpiresAt: UtcTimestamp | undefined;
      try {
        if (answer.sessionExpiresAt !== undefined)
          sessionExpiresAt = decodeUtcTimestamp(answer.sessionExpiresAt);
      } catch {
        return DOWN;
      }
      return {
        status: "linked",
        pointer,
        ...(sessionExpiresAt === undefined ? {} : { sessionExpiresAt }),
      };
    },
    pointGoogleCli: (pointer) => pointGoogle("point", pointer),
    restoreGoogleCli: (pointer) => pointGoogle("restore", pointer),
    clearGoogleCli: async () => {
      const answer = await post(`${GOOGLE}clear`, {});
      if (answer?.status === "none") return { status: "none" };
      const pointer = answer?.status === "cleared" ? googlePointer(answer) : undefined;
      return pointer === undefined ? DOWN : { status: "cleared", pointer };
    },
    googleCliSession: async (signal) => {
      const answer = await post(`${GOOGLE}session`, {}, signal);
      if (answer === undefined) return DOWN;
      const status = answer.status;
      if (status === "issued") {
        try {
          const identity = decodeGoogleCliAccountIdentity({
            serviceAccountEmail: answer.serviceAccountEmail,
            scopes: answer.scopes,
          });
          const expiration = decodeUtcTimestamp(answer.expiration);
          if (
            typeof answer.accessToken !== "string" ||
            answer.accessToken.length === 0 ||
            answer.accessToken.length > 16384 ||
            !/^[A-Za-z0-9._~+/-]+=*$/.test(answer.accessToken)
          )
            return DOWN;
          return {
            status,
            accessToken: answer.accessToken,
            expiration,
            ...identity,
          };
        } catch {
          return DOWN;
        }
      }
      return status === "none" ||
        status === "refused" ||
        status === "locked" ||
        status === "missing" ||
        status === "unavailable" ||
        status === "not-linked" ||
        status === "invalid-reference"
        ? { status }
        : DOWN;
    },
    browserFill: async (command) => {
      const answer = await post("browser-fill", command, undefined, 32 * 1024);
      try {
        return decodeBrowserCredentialHostResult(answer);
      } catch {
        return { status: "refused", reason: "unavailable" };
      }
    },
    browserMetadata: async (item) => {
      const answer = await post("browser-metadata", item, undefined, 32 * 1024);
      if (answer?.status === "described") {
        try {
          const { status: _status, ...value } = answer;
          const metadata = decodeBrowserCredentialMetadata(value);
          if (
            metadata.item.accountId !== item.accountId ||
            metadata.item.vaultId !== item.vaultId ||
            metadata.item.itemId !== item.itemId
          )
            return { status: "uncertain" };
          return { status: "described", metadata };
        } catch {
          return { status: "uncertain" };
        }
      }
      const status = answer?.status;
      return status === "invalid-item" ||
        status === "locked" ||
        status === "missing" ||
        status === "not-linked" ||
        status === "uncertain" ||
        status === "changed"
        ? { status }
        : { status: "unavailable" };
    },
    browserCandidates: async (origin) => {
      const answer = await post(
        "browser-candidates",
        { store: "onepassword", origin },
        undefined,
        64 * 1024,
      );
      if (answer?.status === "listed") {
        try {
          const { status: _status, ...value } = answer;
          return { status: "listed", ...decodeBrowserCredentialCandidateList(value) };
        } catch {
          return { status: "unavailable" };
        }
      }
      const status = answer?.status;
      return status === "locked" || status === "not-linked" || status === "changed"
        ? { status }
        : { status: "unavailable" };
    },
    commandUse: async (request) => {
      try {
        const body = decodeCommandCredentialHostRequest(request);
        const response = await fetchPort(
          new URL("/v1/secret-stores/command-use", options.url).toString(),
          {
            method: "POST",
            redirect: "error",
            headers: {
              "content-type": "application/json",
              "x-octant-credential-broker-token": options.token,
            },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(10000),
          },
        );
        if (!response.ok || response.body === null) return { status: "unavailable" };
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let bytes = 0;
        try {
          while (true) {
            const part = await reader.read();
            if (part.done) break;
            bytes += part.value.byteLength;
            if (bytes > 4096) return { status: "unavailable" };
            chunks.push(part.value);
          }
          return decodeCommandCredentialHostResult(
            JSON.parse(Buffer.concat(chunks).toString("utf8")),
          );
        } finally {
          await reader.cancel().catch(() => undefined);
        }
      } catch {
        return { status: "unavailable" };
      }
    },
    awsCliReference: async () => {
      const answer = await post(`${AWS}reference`, {});
      if (answer?.status === "none") return { status: "none" };
      const pointer = answer?.status === "linked" ? awsPointerOf(answer) : undefined;
      return pointer === undefined ? DOWN : { status: "linked", pointer };
    },
    pointAwsCli: async (pointer) => {
      const status = (await post(`${AWS}point`, pointer))?.status;
      return typeof status === "string" &&
        (status === "pointed" || (CHECK_STATUSES.includes(status) && status !== "found"))
        ? { status: status as Exclude<PointStatus, "key-already-stored"> }
        : DOWN;
    },
    restoreAwsCli: async (pointer) => {
      const status = (await post(`${AWS}restore`, pointer))?.status;
      return status === "pointed" || status === "not-linked" || status === "invalid-reference"
        ? { status }
        : DOWN;
    },
    clearAwsCli: async () => {
      const answer = await post(`${AWS}clear`, {});
      if (answer?.status === "none") return { status: "none" };
      const pointer = answer?.status === "cleared" ? awsPointerOf(answer) : undefined;
      return pointer === undefined ? DOWN : { status: "cleared", pointer };
    },
    awsCliSession: async () => {
      const answer = await post(`${AWS}session`, {});
      const status = answer?.status;
      if (
        status === "issued" &&
        typeof answer?.accessKeyId === "string" &&
        typeof answer.secretAccessKey === "string" &&
        typeof answer.sessionToken === "string" &&
        typeof answer.expiration === "string"
      ) {
        return {
          status,
          accessKeyId: answer.accessKeyId,
          secretAccessKey: answer.secretAccessKey,
          sessionToken: answer.sessionToken,
          expiration: answer.expiration,
        };
      }
      return status === "none" ||
        status === "locked" ||
        status === "missing" ||
        status === "unavailable" ||
        status === "not-linked" ||
        status === "invalid-reference" ||
        status === "refused"
        ? { status }
        : DOWN;
    },
    status: async () => {
      const answer = await post("status", {});
      const stores = answer?.stores;
      if (!Array.isArray(stores)) return DOWN;
      const decoded: BrokerStoreStatus[] = [];
      for (const entry of stores as ReadonlyArray<Record<string, unknown>>) {
        if (
          !isKind(entry.kind) ||
          typeof entry.label !== "string" ||
          typeof entry.linked !== "boolean" ||
          typeof entry.tool !== "string" ||
          !TOOL_STATES.includes(entry.tool)
        ) {
          return DOWN;
        }
        decoded.push({
          kind: entry.kind,
          label: entry.label,
          linked: entry.linked,
          ...(typeof entry.linkedAt === "string" ? { linkedAt: entry.linkedAt } : {}),
          tool: entry.tool as SecretStoreToolState,
        });
      }
      return { status: "ok", stores: decoded };
    },
    link: async (store) => {
      const answer = await post("link", { store });
      const status = answer?.status;
      return status === "linked" ||
        status === "locked" ||
        status === "not-installed" ||
        status === "unavailable"
        ? { status }
        : DOWN;
    },
    unlink: async (store) =>
      (await post("unlink", { store }))?.status === "unlinked" ? { status: "unlinked" } : DOWN,
    check: async (store, reference) => {
      const status = (await post("check", { store, reference }))?.status;
      return typeof status === "string" && CHECK_STATUSES.includes(status)
        ? { status: status as StoreCheckStatus }
        : DOWN;
    },
    point: async ({ namespace, id, store, reference }) => {
      const status = (await post("point", { namespace, id, store, reference }))?.status;
      return typeof status === "string" &&
        (status === "pointed" ||
          status === "key-already-stored" ||
          (CHECK_STATUSES.includes(status) && status !== "found"))
        ? { status: status as PointStatus }
        : DOWN;
    },
    restore: async ({ namespace, id, store, reference }) => {
      const status = (await post("restore", { namespace, id, store, reference }))?.status;
      return status === "pointed" ||
        status === "key-already-stored" ||
        status === "not-linked" ||
        status === "invalid-reference"
        ? { status }
        : DOWN;
    },
    reference: async ({ namespace, id }) => {
      const answer = await post("reference", { namespace, id });
      if (answer?.status === "none") return { status: "none" };
      if (
        answer?.status === "linked" &&
        isKind(answer.store) &&
        typeof answer.reference === "string"
      ) {
        return { status: "linked", store: answer.store, reference: answer.reference };
      }
      return DOWN;
    },
    managedOnePasswordStatus: async (signal) => {
      const answer = await post("/v1/managed-onepassword/status", {}, signal);
      if (
        answer === undefined ||
        typeof answer.configured !== "boolean" ||
        !Array.isArray(answer.bindings)
      ) {
        return DOWN;
      }
      try {
        const account =
          answer.account === undefined
            ? undefined
            : Schema.decodeUnknownSync(ManagedOnePasswordAccountSummary, {
                onExcessProperty: "error",
              })(answer.account);
        const bindings = (answer.bindings as ReadonlyArray<unknown>).map((entry) =>
          Schema.decodeUnknownSync(ManagedOnePasswordBindingSummary, {
            onExcessProperty: "error",
          })(entry),
        );
        return {
          status: "ok",
          configured: answer.configured,
          ...(account === undefined ? {} : { account }),
          bindings,
          ...(answer.pendingDeletion === true ? { pendingDeletion: true } : {}),
        };
      } catch {
        return DOWN;
      }
    },
    managedOnePasswordConfigure: async (input, signal) => {
      const answer = await post("/v1/managed-onepassword/configure", input, signal);
      if (answer === undefined) return DOWN;
      if (answer.status === "configured") {
        try {
          const account = Schema.decodeUnknownSync(ManagedOnePasswordAccountSummary, {
            onExcessProperty: "error",
          })(answer.account);
          return { status: "configured", account };
        } catch {
          return DOWN;
        }
      }
      try {
        const reason = Schema.decodeUnknownSync(ManagedOnePasswordFailureReason)(answer.status);
        return { status: reason };
      } catch {
        return DOWN;
      }
    },
    managedOnePasswordRemove: async (input, signal) => {
      const answer = await post(
        "/v1/managed-onepassword/remove",
        input?.cleanupOnly === true ? { cleanupOnly: true } : {},
        signal,
      );
      if (answer === undefined) return DOWN;
      const accountId = typeof answer.accountId === "string" ? answer.accountId : undefined;
      if (answer.status === "removed") {
        return { status: "removed", ...(accountId === undefined ? {} : { accountId }) };
      }
      if (
        (answer.status === "host-unlock-required" || answer.status === "unavailable") &&
        answer.pendingDeletion === true
      ) {
        return {
          status: answer.status,
          ...(accountId === undefined ? {} : { accountId }),
          pendingDeletion: true,
        };
      }
      return DOWN;
    },
    managedOnePasswordListItems: async (signal) => {
      const answer = await post(
        "/v1/managed-onepassword/list-items",
        {},
        signal,
        MAX_BROWSE_REPLY_BYTES,
      );
      if (answer === undefined) return DOWN;
      if (answer.status === "listed" && Array.isArray(answer.items)) {
        try {
          const items = (answer.items as ReadonlyArray<unknown>).map((entry) => {
            const normalized =
              typeof entry === "object" && entry !== null && !Array.isArray(entry)
                ? normalizeManagedVaultItemEntry(entry as Record<string, unknown>)
                : entry;
            return Schema.decodeUnknownSync(ManagedOnePasswordVaultItemSummary, {
              onExcessProperty: "error",
            })(normalized);
          });
          return { status: "listed", items, truncated: answer.truncated === true };
        } catch {
          return DOWN;
        }
      }
      try {
        const reason = Schema.decodeUnknownSync(ManagedOnePasswordFailureReason)(answer.status);
        return { status: reason };
      } catch {
        return DOWN;
      }
    },
    managedOnePasswordSaveBinding: async (input, signal) => {
      const answer = await post("/v1/managed-onepassword/save-binding", input, signal);
      if (answer === undefined) return DOWN;
      if (answer.status === "saved") {
        try {
          const binding = Schema.decodeUnknownSync(ManagedOnePasswordBindingSummary, {
            onExcessProperty: "error",
          })(answer.binding);
          return { status: "saved", binding, replaced: answer.replaced === true };
        } catch {
          return DOWN;
        }
      }
      try {
        const reason = Schema.decodeUnknownSync(ManagedOnePasswordFailureReason)(answer.status);
        return { status: reason };
      } catch {
        return DOWN;
      }
    },
    managedOnePasswordRemoveBinding: async (bindingId, signal) => {
      const answer = await post("/v1/managed-onepassword/remove-binding", { bindingId }, signal);
      if (answer?.status === "removed" || answer?.status === "not-found") {
        return { status: answer.status };
      }
      return DOWN;
    },
    managedOnePasswordBindingsForOperation: async (operationId, signal) => {
      const answer = await post(
        "/v1/managed-onepassword/bindings-for-operation",
        { operationId },
        signal,
      );
      if (answer === undefined || !Array.isArray(answer.bindings)) return [];
      const choices: ManagedCredentialBindingChoice[] = [];
      for (const entry of answer.bindings as ReadonlyArray<unknown>) {
        try {
          choices.push(
            Schema.decodeUnknownSync(ManagedCredentialBindingChoice, {
              onExcessProperty: "error",
            })(entry),
          );
        } catch {
          return [];
        }
      }
      return choices;
    },
    managedOnePasswordVerifyBinding: async (request, signal) => {
      const answer = await post("/v1/managed-onepassword/verify-binding", request, signal);
      return answer?.current === true;
    },
    managedOnePasswordReadOperation: async (request, signal) => {
      const answer = await post("/v1/managed-onepassword/read-operation", request, signal);
      if (answer === undefined) return { status: "unavailable" };
      try {
        return Schema.decodeUnknownSync(CredentialRequestResolution, {
          onExcessProperty: "error",
        })(answer);
      } catch {
        return { status: "unavailable" };
      }
    },
    clear: async ({ namespace, id }) => {
      const answer = await post("clear", { namespace, id });
      if (answer?.status === "none") return { status: "none" };
      if (
        answer?.status === "cleared" &&
        isKind(answer.store) &&
        typeof answer.reference === "string"
      ) {
        return { status: "cleared", store: answer.store, reference: answer.reference };
      }
      return DOWN;
    },
  };
}

const MANAGED_ITEM_TITLE_MAX_LENGTH = 300;

function normalizeManagedVaultItemEntry(entry: Record<string, unknown>): Record<string, unknown> {
  const id = typeof entry.id === "string" ? entry.id : "";
  const rawTitle = typeof entry.title === "string" ? entry.title.trim() : "";
  const clamped =
    rawTitle.length > MANAGED_ITEM_TITLE_MAX_LENGTH
      ? rawTitle.slice(0, MANAGED_ITEM_TITLE_MAX_LENGTH).trim()
      : rawTitle;
  const title = clamped.length > 0 ? clamped : id;
  return { ...entry, title };
}
