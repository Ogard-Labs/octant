import type { ProjectId } from "@octant/contracts/projects";
import type { CredentialOperation } from "./credentialRequest";
import type { ForgeAdapter } from "./forge";
import type {
  IntegrationCommand,
  IntegrationCredentialRequestResult,
  IntegrationObservation,
  IntegrationPullRequestMergeFact,
} from "@octant/contracts/integration";
import type { ActivityKind, ActivityRecord } from "@octant/contracts/code-home-activity";

/**
 * Typed server port for the Integration plugin kind.
 *
 * Integration plugins run inside the host process and receive only the host
 * ports their declared capabilities allow. These types are the wire contract
 * between a plugin's runtime and the host.
 */
export * from "@octant/contracts/integration";

/** Read-only contributed sources. Discovery and event data never grant execution authority. */
export interface IntegrationEventSourceProvider {
  readonly choices: () => Promise<
    ReadonlyArray<import("@octant/contracts").AutomationEventSourceChoice>
  >;
  readonly bind: (
    selection: import("@octant/contracts").AutomationIntegrationEventTrigger,
    signal: AbortSignal,
  ) => Promise<IntegrationEventSource | undefined>;
}

export interface IntegrationEventSource {
  readonly identity: string;
  readonly label: string;
  /** Assignment sets detect absent-to-present transitions; append sources retain seen event ids. */
  readonly semantics: "assignment-set" | "append";
  /**
   * True for a source whose events are kept for the host while it is away (a
   * queue the sender's side holds), so a restart or a long sleep leaves no gap
   * to skip or squash: every event is still there to read.
   */
  readonly heldWhileAway?: boolean;
  /**
   * True for a source whose rules a person can edit without a re-arm (its
   * identity does not cover them), so a waiting event its window still covers
   * but it no longer offers was left out under the edited rules and starts no
   * run. Without it, every waiting event stays until it runs or leaves.
   */
  readonly judgesWaitingAgain?: boolean;
  /**
   * True for an append source that reads back, page by page, until it reaches
   * `previousWindow`, so a burst between two looks leaves no gap. Its events
   * may wait with no cap unless the routine sets `pendingLimit`, and its seen
   * ids are only those still in its window or waiting, so it must never offer
   * a row older than the previous window again. It reports `atLimit`
   * only when it stopped before reaching the previous window.
   */
  readonly readsBack?: boolean;
  readonly current: () => boolean;
  readonly read: (
    signal: AbortSignal,
    /** The ids of the previous complete look's window, when there was one. */
    context?: { readonly previousWindow?: ReadonlyArray<string> },
  ) => Promise<
    | {
        readonly kind: "complete";
        readonly events: ReadonlyArray<import("@octant/contracts").AutomationIntegrationEvent>;
        /** The complete bounded observation before event filters are applied. */
        readonly window?: import("@octant/contracts").AutomationEventSourceWindow;
        /**
         * Ids the source holds back for now and offers later (a burst it folds
         * into its latest event), in neither `events` nor `window`. A routine's
         * first look counts them as already there, so they never start its run.
         */
        readonly held?: ReadonlyArray<string>;
      }
    | {
        readonly kind: "unavailable";
        readonly reason: "source-unavailable" | "source-limit";
        readonly retryAfterSeconds?: number;
      }
  >;
  /**
   * Optional shared capacity key when two routines with different source
   * identities (for example, before and after rotating a webhook endpoint)
   * share one bounded unread queue. Defaults to `identity` when omitted; return
   * `undefined` if the underlying target is unavailable so capacity is not
   * released blindly.
   */
  readonly capacityKey?: () => string | undefined;
  /**
   * Reports event ids every enabled routine on this source finished with
   * (baselined, claimed for a run, or dropped under a missed-run policy) after
   * committing its observation. The scheduler may replay already-completed ids
   * across later polls so a failed capacity-release write or crash recovery
   * never strands unread slots; implementations must be idempotent.
   */
  readonly acknowledge?: (eventIds: ReadonlyArray<string>) => Promise<void> | void;
}

/**
 * Request header a plugin uses to ask the host fetch interceptor to attach
 * the named credential reference as an Authorization bearer token. The header
 * is stripped before the request leaves the host; its value is an opaque
 * reference, never raw token material.
 */
export const INTEGRATION_CREDENTIAL_REF_HEADER = "x-octant-credential-ref";

/**
 * Host-owned PKCE authorization request. The plugin names the external
 * endpoints and public client id; the host generates the verifier, stores it,
 * and never returns token material.
 */
export interface IntegrationPkceAuthorizationRequest {
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly scopes: ReadonlyArray<string>;
  readonly extraParams?: Readonly<Record<string, string>>;
}

export type IntegrationPkceBeginResult =
  | { readonly kind: "redirect"; readonly authorizationUrl: string }
  | { readonly kind: "refused"; readonly reason: string };

export type IntegrationPkceRefreshResult =
  | { readonly kind: "ready" }
  | { readonly kind: "invalid_grant" }
  | { readonly kind: "failed"; readonly reason: string };

export type IntegrationRevokeResult = { readonly kind: "revoked" } | { readonly kind: "cleared" };

/** The delivery cards a repository activity source answers; runs stay journal-local. */
export type IntegrationActivityCard = Exclude<ActivityKind, "runs">;

/**
 * How a repository activity source reports its account: the connection it
 * reads as, a labeled non-connection, or an honest refusal. A source never
 * answers account availability it has not itself observed.
 */
export type IntegrationActivityAccount =
  | { readonly status: "connected"; readonly account: string }
  | { readonly status: "disconnected" | "insecure-storage" }
  | {
      readonly status: "unavailable";
      readonly reason: "not-connected" | "not-checked" | "rate-limited" | "read-failed";
    };

/**
 * One repository's activity for one card and range: validated records for the
 * signed-in person's own deliveries, an access loss that invalidates earlier
 * reads of that repository, or an honest refusal.
 */
export type IntegrationActivityObservation =
  | {
      readonly status: "ready";
      readonly records: ReadonlyArray<Exclude<ActivityRecord, { kind: "runs" }>>;
    }
  | {
      readonly status: "partial";
      readonly reason: "incomplete" | "read-failed";
      readonly records: ReadonlyArray<Exclude<ActivityRecord, { kind: "runs" }>>;
    }
  | { readonly status: "repository-missing" }
  | {
      readonly status: "unavailable";
      readonly reason: "rate-limited" | "read-failed" | "not-checked" | "not-connected";
    };

/**
 * A read-only repository history contribution. It holds no credential, shell,
 * or filesystem handle: the host asks for account availability, then for one
 * repository's records inside an established range as the already-reported
 * account.
 */
export interface IntegrationActivitySource {
  readonly account: (
    card: IntegrationActivityCard,
    signal: AbortSignal,
  ) => Promise<IntegrationActivityAccount>;
  /**
   * The normalized login the source is signed in as on a forge host other
   * than github.com, or undefined when it has no sign-in there. A host that
   * reads other hosts reports each one, so a sign-in change on any of them
   * ends the rows read under the previous one. A source without it reads
   * github.com alone.
   */
  readonly hostAccount?: (host: string, signal: AbortSignal) => Promise<string | undefined>;
  readonly readRepository: (input: {
    /**
     * The forge host the repository lives on, such as an Enterprise host.
     * Absent for a repository on github.com, so a source written before hosts
     * were passed keeps reading the same repositories. On another host
     * `account` is the login `hostAccount` reported for that host; the source
     * reads, and counts the deliveries of, the account it is signed in as
     * there.
     */
    readonly host?: string;
    readonly owner: string;
    readonly name: string;
    readonly card: IntegrationActivityCard;
    readonly since: string | undefined;
    readonly until: string | undefined;
    readonly account: string;
    readonly signal: AbortSignal;
  }) => Promise<IntegrationActivityObservation>;
}

/** Reads merge facts for the single repository and pull request admitted by the host. */
export interface IntegrationPullRequestMergeSource {
  readonly read: (input: {
    /** The host-authorized Project when a read uses its own login. */
    readonly projectId?: ProjectId;
    /**
     * The forge host the repository lives on, such as an Enterprise host.
     * Absent for a repository on github.com, so a source written before hosts
     * were passed keeps reading the same repositories.
     */
    readonly host?: string;
    readonly owner: string;
    readonly name: string;
    readonly number: number;
    readonly signal: AbortSignal;
  }) => Promise<IntegrationPullRequestMergeFact>;
}

export type IntegrationSourceRegistration =
  | { readonly kind: "registered"; readonly release: () => void }
  | { readonly kind: "refused" };

/**
 * The host port passed to an Integration plugin. It exposes only the narrow
 * capabilities the plugin declared: outbound network requests as a configured
 * fetch, opaque credential references through the host's credential broker, and
 * host-owned PKCE authorization that never returns raw tokens. Raw tokens,
 * filesystem handles, and shell access are never handed over.
 */
export interface IntegrationHostPort {
  /** Register a fixed one-use operation. Availability never grants consent. */
  readonly registerCredentialOperation?: (
    operation: CredentialOperation,
  ) => { readonly kind: "registered"; readonly release: () => void } | { readonly kind: "refused" };
  /** Register the integration's one read-only repository activity source. */
  readonly registerActivitySource?: (
    source: IntegrationActivitySource,
  ) => IntegrationSourceRegistration;
  /** Register a read-only pull request observation, without thread, credential or command authority. */
  readonly registerPullRequestMergeSource?: (
    source: IntegrationPullRequestMergeSource,
  ) => IntegrationSourceRegistration;
  /**
   * Register the integration's forge adapter. Refused when it declares a
   * capability without its method, names a malformed forge, or holds paths
   * outside 2 to 22 segments. Registering grants no authority: the host still
   * withholds the adapter while the plugin is not installed, trusted and
   * enabled, and when another adapter names the same forge.
   */
  readonly registerForgeAdapter?: (adapter: ForgeAdapter) => IntegrationSourceRegistration;
  readonly fetch: (input: Request) => Promise<Response>;
  readonly requestCredential: (scope: string) => Promise<IntegrationCredentialRequestResult>;
  readonly beginPkceAuthorization: (
    request: IntegrationPkceAuthorizationRequest,
  ) => Promise<IntegrationPkceBeginResult>;
  readonly refreshPkceAuthorization: (request: {
    readonly scope: string;
    readonly tokenEndpoint: string;
    readonly clientId: string;
  }) => Promise<IntegrationPkceRefreshResult>;
  readonly revokeCredential: (request: {
    readonly scope: string;
    readonly revokeEndpoint: string;
  }) => Promise<IntegrationRevokeResult>;
}

/**
 * Runtime an Integration plugin returns after being constructed with a host
 * port. The host routes authentication and operation commands here and receives
 * observations in return.
 */
export interface IntegrationRuntime {
  readonly observe: (
    command: IntegrationCommand,
    signal?: AbortSignal,
  ) => Promise<IntegrationObservation>;
  readonly execute: (
    command: IntegrationCommand,
    signal?: AbortSignal,
  ) => Promise<IntegrationObservation>;
  readonly close: () => Promise<void>;
}
