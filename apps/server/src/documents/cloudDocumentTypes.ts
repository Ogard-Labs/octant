import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import type {
  CloudDocumentDestination,
  CloudDocumentEntry,
  CloudDocumentPassage,
  CloudDocumentResult,
  CloudDocumentEdit as WireEdit,
} from "@octant/contracts/cloud-documents";

export type { CloudDocumentDestination, CloudDocumentEntry, CloudDocumentResult };

/** Host-only caller identity. bindingId identifies the active checkout or Work folder binding. */
export interface CloudDocumentScope {
  readonly mode: FolderBoundRoute;
  readonly principalId: string;
  readonly projectId: string;
  readonly threadId: string;
  readonly bindingId: string;
  readonly actor: "person" | "agent";
  readonly turnId?: string;
}

export type CloudDocumentKind = CloudDocumentEntry["kind"];

/** Normalized stable identity. The host retains all of these fields. */
export interface CloudDocumentSource {
  readonly route: "personal" | "experiment" | "composio" | "microsoft";
  readonly service: "drive" | "docs" | "sheets" | "slides" | "onedrive" | "outlook";
  readonly account: string;
  readonly tenant?: string;
  readonly drive?: string;
  readonly mailbox?: "Outlook.com" | "Exchange Online";
  readonly message?: string;
  readonly item: string;
  readonly kind: CloudDocumentKind;
}

export interface CloudDocumentAccess {
  readonly source: CloudDocumentSource;
  readonly connectionId: string;
  readonly generation: number;
  /** Stable host-only registration and consent route, never authority on its own. */
  readonly registration?: string;
  readonly plan: boolean;
  readonly permission: "read-only" | "read-write";
  readonly condition: "none" | "session-start" | "final-etag" | "required-revision";
  readonly exclusiveCreate: boolean;
  readonly sharePointHost?: string;
}

export type CloudDocumentEdit =
  | Exclude<WireEdit, { readonly kind: "bytes" }>
  | { readonly kind: "bytes"; readonly bytes: Uint8Array };

export type CloudDocumentContent =
  | CloudDocumentEdit
  | { readonly kind: "message"; readonly text: string };

export interface CloudDocumentSave {
  readonly operationId: string;
  readonly opaqueRef: string;
  readonly revision: string;
  readonly edit: CloudDocumentEdit;
}

export interface CloudDocumentBrowse {
  readonly opaqueRef: string;
  readonly query?: string;
  readonly cursor?: string;
}

export interface CloudDocumentChild {
  readonly source: CloudDocumentSource;
  readonly title: string;
  readonly canWrite: boolean;
  readonly condition: CloudDocumentAccess["condition"];
  readonly exclusiveCreate: boolean;
}

export interface CloudDocumentSnapshot {
  readonly canSave?: boolean;
  readonly canCopy?: boolean;
  readonly source: CloudDocumentSource;
  readonly version: string;
  readonly content:
    | CloudDocumentEdit
    | { readonly kind: "message"; readonly text: string; readonly html?: boolean };
  /** Verified Office type, never inferred from a filename. */
  readonly copyFormat?: "docx" | "xlsx" | "pptx";
  /** The text around the selection, from the same provider read. */
  readonly passages?: ReadonlyArray<CloudDocumentPassage>;
}

export type CloudDocumentMutation = {
  readonly operationId: string;
  readonly edit: CloudDocumentEdit;
  /** Recheck after any provider wait and immediately before the actual commit. */
  readonly authorized: () => boolean;
  /** Register a live dispatch check only if abort prevents any later send. */
  readonly observeDispatch?: (hasDispatched: () => boolean) => void;
} & (
  | {
      readonly kind: "replace";
      readonly target: CloudDocumentAccess;
      readonly expectedVersion: string;
    }
  | {
      readonly kind: "copy";
      readonly target: CloudDocumentAccess;
      readonly original: CloudDocumentAccess;
      readonly expectedVersion: string;
      readonly name: string;
      readonly format: CloudDocumentDestination["format"];
    }
  | {
      readonly kind: "create";
      readonly target: CloudDocumentAccess;
      readonly name: string;
      readonly format: CloudDocumentDestination["format"];
    }
);

export type CloudDocumentReceipt =
  | {
      readonly outcome: "committed";
      readonly source: CloudDocumentSource;
      readonly version: string;
      readonly created?: CloudDocumentChild;
      readonly parentItem?: string;
    }
  | { readonly outcome: "conflict" | "refused" | "unconfirmed" };

export interface CloudDocumentAdapter {
  readonly read: (
    access: CloudDocumentAccess,
    anchor: string | undefined,
    signal: AbortSignal,
    /** A baseline or verification read also depends on the other side of a copy. */
    authorized?: () => boolean,
  ) => Promise<CloudDocumentSnapshot | undefined>;
  readonly write: (
    request: CloudDocumentMutation,
    signal: AbortSignal,
  ) => Promise<CloudDocumentReceipt>;
  readonly evidence?: (
    access: CloudDocumentAccess,
    operationId: string,
    signal: AbortSignal,
  ) => Promise<CloudDocumentReceipt>;
  readonly openLink?: (
    access: CloudDocumentAccess,
    link: string,
    signal: AbortSignal,
  ) => Promise<CloudDocumentChild | undefined>;
  readonly browse?: (
    access: CloudDocumentAccess,
    query: string,
    continuation: string | undefined,
    signal: AbortSignal,
  ) => Promise<
    | {
        readonly source: CloudDocumentSource;
        readonly items: ReadonlyArray<CloudDocumentChild>;
        readonly continuation?: string;
      }
    | undefined
  >;
}

export interface CloudDocumentBindings {
  readonly bindingDigest: string;
  readonly originalBindingDigest?: string;
}

type RecordedOutcome =
  | { readonly outcome: "refused" }
  | { readonly outcome: "unconfirmed" }
  | { readonly outcome: "saved"; readonly verifiedRevision: string };

type RecordedOperation =
  | { readonly kind: "create"; readonly outcome: "conflict" }
  | ({ readonly kind: "create" | "replace" } & RecordedOutcome)
  | ({ readonly kind: "copy"; readonly peerBindingDigest: string } & (
      | RecordedOutcome
      | { readonly outcome: "conflict" }
    ));

/** Atomic claim rejects duplicate operation IDs and outstanding dispatches for the source. */
export interface CloudDocumentJournal {
  readonly claim: (input: {
    readonly operationId: string;
    readonly actor: CloudDocumentScope["actor"];
    readonly sourceKey: string;
    readonly scopeDigest: string;
    readonly bindingDigest: string;
    readonly originalKey?: string;
    readonly originalBindingDigest?: string;
    readonly expectedRevision?: string;
    readonly kind: CloudDocumentMutation["kind"];
  }) => boolean;
  readonly pending: (
    sourceKey: string,
    scopeDigest?: string,
    target?: { readonly bindingDigest: string; readonly kind?: CloudDocumentMutation["kind"] },
  ) => string | undefined;
  /** Include the source to recover a dispatch that never recorded a receipt. */
  readonly recorded?: (
    operationId: string,
    scopeDigest: string,
    bindingDigest: string,
    sourceKey?: string,
  ) => RecordedOperation | undefined;
  readonly finish: (
    sourceKey: string,
    operationId: string,
    outcome: CloudDocumentResult["outcome"],
    verifiedRevision?: string,
    verifiedBindings?: CloudDocumentBindings,
  ) => void;
}

export interface CloudDocumentOptions {
  /** Return access only for this live scope, selected item, operation and agent approval. */
  readonly authorize: (
    scope: CloudDocumentScope,
    opaqueRef: string,
    action: "browse" | "read" | "replace" | "copy" | "create",
  ) => CloudDocumentAccess | undefined;
  /** Host-only check after the journal claim and before handing a mutation to the adapter. */
  readonly authorizeDispatch?: (operationId: string) => Promise<boolean>;
  readonly issueRef?: (
    scope: CloudDocumentScope,
    parentRef: string,
    child: CloudDocumentChild,
  ) => string | undefined;
  /** In-memory selections and drafts are private to the window that opened them. */
  readonly owner?: () => string | undefined;
  /** Candidates only. Both references still require live, operation-specific authority. */
  readonly copyRefs?: () => Iterable<readonly [string, CloudDocumentAccess]>;
  readonly adapter: CloudDocumentAdapter;
  readonly journal: CloudDocumentJournal;
}

export interface CloudDocumentDraft extends Omit<CloudDocumentSave, "opaqueRef"> {
  readonly outcome: "unconfirmed" | "conflict" | "refused" | "copy-only";
  readonly sourceChanged?: boolean;
}
export type CloudDocumentOpenResult =
  | { readonly outcome: "refused" }
  | {
      readonly outcome: "opened";
      readonly content: CloudDocumentContent;
      readonly revision: string;
      readonly canCopy: boolean;
      readonly canSave: boolean;
      readonly copyFormat?: CloudDocumentDestination["format"];
      /** For the person's own window. An agent gets its granted selection only. */
      readonly passages?: ReadonlyArray<CloudDocumentPassage>;
      readonly draft?: CloudDocumentDraft;
      readonly pendingOperationId?: string;
    };
