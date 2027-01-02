import type { ThreadWithCheckout } from "@octant/contracts";
import { OCTANT_CREDENTIAL_TOOL } from "@octant/contracts/credential-request";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { isToolAllowedByAllowlist } from "@octant/domain";
import type { CredentialOperation } from "@octant/plugin-host/ports/credential-request";
import type { CredentialToolSource } from "./credentialTool";
import type { CredentialRequests } from "./credentialRequests";

/** What `list` shows of a registered operation: never its destination request. */
export interface RegisteredCredentialOperationEntry {
  readonly id: string;
  readonly label: string;
  readonly reason: string;
}

/**
 * Thread-binding-agnostic authority input for registered credential operations.
 * Preserves each binding's real boundaries without inventing a checkout:
 * - `text` (Chat, with or without Project memory): admits ONLY registered
 *   operations declaring `readOnly: true`, refuses Tools off and Side Chat.
 * - `folder` (Work): admits active threads outside Plan while their folder
 *   binding, provider, model and tool allowlist stand.
 * - `checkout` (Code): preserves existing checkout, binding, provider, model,
 *   Plan and tool-allowlist checks.
 */
export type RegisteredCredentialThreadAuthority =
  | {
      readonly mode: typeof THREAD_ROUTE.text;
      readonly threadId: string;
      readonly projectId?: string | undefined;
      readonly providerInstanceId: string;
      readonly modelId: string;
      readonly sideChat?: boolean | undefined;
      readonly readThread: () =>
        | {
            readonly lifecycle: string;
            readonly toolsOff?: boolean | undefined;
            readonly projectId?: string | undefined;
            readonly providerInstanceId: string;
            readonly modelId: string;
          }
        | undefined;
    }
  | {
      readonly mode: typeof THREAD_ROUTE.folder;
      readonly threadId: string;
      readonly projectId: string;
      readonly bindingRevisionId?: string | undefined;
      readonly providerInstanceId: string;
      readonly modelId: string;
      readonly readThread: () =>
        | {
            readonly lifecycle: string;
            readonly projectId: string;
            readonly bindingRevisionId?: string | undefined;
            readonly providerInstanceId: string;
            readonly modelId: string;
            readonly executionPolicy: string;
            readonly toolConstraints?: ReadonlyArray<string> | undefined;
          }
        | undefined;
    }
  | {
      readonly mode: typeof THREAD_ROUTE.checkout;
      readonly thread: ThreadWithCheckout;
      readonly readThread: () => ThreadWithCheckout | undefined;
    };

type LegacyCheckoutOptions = {
  readonly service: CredentialRequests;
  readonly windowId: string;
  readonly thread: ThreadWithCheckout;
  readonly readThread: () => ThreadWithCheckout | undefined;
  readonly operations: () => ReadonlyArray<CredentialOperation>;
  readonly windowCurrent: () => boolean;
  readonly ownerVisible?: boolean;
};

type GeneralizedOptions = {
  readonly service: CredentialRequests;
  readonly windowId: string;
  readonly authority: RegisteredCredentialThreadAuthority;
  readonly operations: () => ReadonlyArray<CredentialOperation>;
  readonly windowCurrent: () => boolean;
  readonly ownerVisible?: boolean;
};

export type RegisteredCredentialOperationsOptions = LegacyCheckoutOptions | GeneralizedOptions;

function normalizeAuthority(
  options: RegisteredCredentialOperationsOptions,
): RegisteredCredentialThreadAuthority {
  if ("authority" in options) return options.authority;
  return {
    mode: THREAD_ROUTE.checkout,
    thread: options.thread,
    readThread: options.readThread,
  };
}

function threadIdOf(authority: RegisteredCredentialThreadAuthority): string {
  return authority.mode === THREAD_ROUTE.checkout
    ? String(authority.thread.id)
    : authority.threadId;
}

function isAuthorityCurrent(authority: RegisteredCredentialThreadAuthority): boolean {
  if (authority.mode === THREAD_ROUTE.text) {
    if (authority.sideChat === true) return false;
    const thread = authority.readThread();
    return (
      thread !== undefined &&
      thread.lifecycle === "active" &&
      thread.toolsOff !== true &&
      (thread.projectId === undefined ? undefined : String(thread.projectId)) ===
        (authority.projectId === undefined ? undefined : String(authority.projectId)) &&
      String(thread.providerInstanceId) === String(authority.providerInstanceId) &&
      thread.modelId === authority.modelId
    );
  }
  if (authority.mode === THREAD_ROUTE.folder) {
    const thread = authority.readThread();
    return (
      thread !== undefined &&
      thread.lifecycle === "active" &&
      thread.executionPolicy !== "plan" &&
      String(thread.projectId) === String(authority.projectId) &&
      (thread.bindingRevisionId === undefined ? undefined : String(thread.bindingRevisionId)) ===
        (authority.bindingRevisionId === undefined
          ? undefined
          : String(authority.bindingRevisionId)) &&
      String(thread.providerInstanceId) === String(authority.providerInstanceId) &&
      thread.modelId === authority.modelId &&
      isToolAllowedByAllowlist(thread.toolConstraints ?? [], OCTANT_CREDENTIAL_TOOL.name)
    );
  }
  const thread = authority.readThread();
  return (
    thread !== undefined &&
    thread.lifecycle === "active" &&
    thread.executionPolicy !== "plan" &&
    String(thread.projectId) === String(authority.thread.projectId) &&
    String(thread.providerInstanceId) === String(authority.thread.providerInstanceId) &&
    thread.modelId === authority.thread.modelId &&
    String(thread.checkoutId) === String(authority.thread.checkoutId) &&
    String(thread.bindingRevisionId) === String(authority.thread.bindingRevisionId) &&
    isToolAllowedByAllowlist(thread.toolConstraints ?? [], OCTANT_CREDENTIAL_TOOL.name)
  );
}

function permittedOperations(
  mode: ThreadRoute,
  operations: ReadonlyArray<CredentialOperation>,
): ReadonlyArray<CredentialOperation> {
  if (mode === THREAD_ROUTE.text) {
    return operations.filter((operation) => operation.readOnly === true);
  }
  return operations;
}

/**
 * The `request` side of the credential tool: a one-use card for an operation
 * an admitted integration registered. Works across text (Chat), folder (Work),
 * and checkout (Code) bindings while preserving each binding's boundaries.
 */
export function registeredCredentialOperations(
  options: RegisteredCredentialOperationsOptions,
): CredentialToolSource<RegisteredCredentialOperationEntry> {
  const authority = normalizeAuthority(options);
  const lifetime = new AbortController();
  const threadId = threadIdOf(authority);
  const current = () => {
    try {
      return !lifetime.signal.aborted && options.windowCurrent() && isAuthorityCurrent(authority);
    } catch {
      return false;
    }
  };
  const availableOperations = () => permittedOperations(authority.mode, options.operations());
  return {
    offered: current() && availableOperations().length > 0,
    list: () =>
      current()
        ? availableOperations().map(({ id, label, reason }) => ({ id, label, reason }))
        : undefined,
    close: async () => {
      lifetime.abort();
    },
    use: async (id, signal) => {
      if (!current()) return { result: { status: "refused" }, isError: true };
      const operation = availableOperations().find((candidate) => candidate.id === id);
      if (operation === undefined)
        return { result: { status: "unsupported-operation" }, isError: true };
      const result = await options.service.request({
        windowId: options.windowId,
        threadId,
        threadRoute: authority.mode,
        ownerVisible: options.ownerVisible ?? true,
        current: () => current() && availableOperations().includes(operation),
        operation,
        signal: signal === undefined ? lifetime.signal : AbortSignal.any([signal, lifetime.signal]),
      });
      return { result, isError: result.status !== "used" };
    },
  };
}
