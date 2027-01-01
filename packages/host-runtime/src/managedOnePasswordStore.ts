import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type {
  CredentialRequestResolution,
  ManagedCredentialBindingChoice,
} from "@octant/contracts/credential-request";
import type {
  ManagedOnePasswordAccountSummary,
  ManagedOnePasswordBindingSummary,
  ManagedOnePasswordFailureReason,
} from "@octant/contracts/secret-stores";
import { CredentialStoreFailure, type CredentialStore } from "./credentialStore";
import {
  createWarmOnePasswordHelperBackend,
  type ManagedOnePasswordBackend,
} from "./managedOnePasswordHelperClient";
import {
  isManagedOnePasswordFieldId,
  isManagedOnePasswordId,
  MANAGED_ONEPASSWORD_MAX_BINDINGS,
  MANAGED_ONEPASSWORD_MAX_VALUE_BYTES,
  validateManagedOnePasswordToken,
  verifyManagedVaultScope,
  type ManagedHelperItemOverview,
} from "./managedOnePasswordProtocol";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPERATION_ID_PATTERN = /^[a-z][a-z0-9-]{0,79}$/;
const STATE_VERSION = 1;

interface StoredManagedAccount {
  readonly accountId: string;
  readonly displayName: string;
  readonly vaultId: string;
  readonly vaultTitle: string;
  readonly activeItemCount: number;
  readonly signInHost: string;
  readonly configuredAt: string;
  readonly ownerConfirmedReadOnlyScope: true;
  readonly revision: string;
}

interface StoredManagedBinding {
  readonly bindingId: string;
  readonly accountId: string;
  readonly displayName: string;
  readonly vaultId: string;
  readonly itemId: string;
  readonly fieldId: string;
  readonly otp: boolean;
  readonly allowedOperationIds: ReadonlyArray<string>;
  readonly revision: string;
  readonly updatedAt: string;
}

interface PersistedManagedState {
  readonly version: typeof STATE_VERSION;
  readonly account?: StoredManagedAccount;
  readonly bindings: ReadonlyArray<StoredManagedBinding>;
}

export interface ManagedOnePasswordStatus {
  readonly configured: boolean;
  readonly account?: ManagedOnePasswordAccountSummary;
  readonly bindings: ReadonlyArray<ManagedOnePasswordBindingSummary>;
}

export type ManagedOnePasswordConfigureResult =
  | { readonly status: "configured"; readonly account: ManagedOnePasswordAccountSummary }
  | { readonly status: ManagedOnePasswordFailureReason };

export type ManagedOnePasswordRemoveResult = {
  readonly status: "removed";
  readonly accountId?: string;
};

export type ManagedOnePasswordListItemsResult =
  | {
      readonly status: "listed";
      readonly items: ReadonlyArray<ManagedHelperItemOverview>;
      readonly truncated: boolean;
    }
  | { readonly status: ManagedOnePasswordFailureReason };

export type ManagedOnePasswordSaveBindingResult =
  | {
      readonly status: "saved";
      readonly binding: ManagedOnePasswordBindingSummary;
      readonly replaced: boolean;
    }
  | { readonly status: ManagedOnePasswordFailureReason };

export type ManagedOnePasswordRemoveBindingResult =
  | { readonly status: "removed" }
  | { readonly status: "not-found" };

export interface ManagedOnePasswordStore {
  readonly status: () => Promise<ManagedOnePasswordStatus>;
  readonly configure: (input: {
    readonly displayName: string;
    readonly token: string;
    readonly ownerConfirmedReadOnlyScope: boolean;
  }) => Promise<ManagedOnePasswordConfigureResult>;
  readonly remove: () => Promise<ManagedOnePasswordRemoveResult>;
  readonly listItems: (signal?: AbortSignal) => Promise<ManagedOnePasswordListItemsResult>;
  readonly saveBinding: (input: {
    readonly bindingId?: string;
    readonly displayName: string;
    readonly itemId: string;
    readonly fieldId: string;
    readonly otp?: boolean;
    readonly allowedOperationIds: ReadonlyArray<string>;
  }) => Promise<ManagedOnePasswordSaveBindingResult>;
  readonly removeBinding: (bindingId: string) => Promise<ManagedOnePasswordRemoveBindingResult>;
  /** Opaque choices for an authorized owner card; never exposes vault addresses or tokens. */
  readonly bindingsForOperation: (
    operationId: string,
  ) => Promise<ReadonlyArray<ManagedCredentialBindingChoice>>;
  /**
   * Resolves one approved binding for a specific registered operation.
   * Rechecks binding revision and unlink state both before and after the
   * helper read so an unlink or edit mid-read discards the value. Never falls
   * back to the interactive `op` CLI and never retries on HTTP 429.
   */
  readonly readForOperation: (
    input: {
      readonly bindingId: string;
      readonly bindingRevision: string;
      readonly operationId: string;
    },
    signal?: AbortSignal,
  ) => Promise<CredentialRequestResolution>;
  readonly verifyBindingCurrent: (input: {
    readonly bindingId: string;
    readonly bindingRevision: string;
    readonly operationId: string;
  }) => Promise<boolean>;
  readonly close: () => void;
}

export interface ManagedOnePasswordStoreOptions {
  readonly statePath: string;
  /** Dedicated broker-only OS credential store (`onepassword-service-account`). */
  readonly tokenStore: CredentialStore;
  readonly backend?: ManagedOnePasswordBackend;
  readonly now?: () => string;
  readonly uuid?: () => string;
}

export function managedOnePasswordStatePath(dataDirectory: string): string {
  return join(dataDirectory, "secret-stores", "managed-onepassword.json");
}

function normalizeDisplayName(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 80) return undefined;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return undefined;
  return trimmed;
}

function normalizeOperationIds(raw: ReadonlyArray<string>): ReadonlyArray<string> | undefined {
  if (raw.length === 0 || raw.length > 16) return undefined;
  const unique = new Set<string>();
  for (const id of raw) {
    if (typeof id !== "string" || !OPERATION_ID_PATTERN.test(id)) return undefined;
    unique.add(id);
  }
  return [...unique];
}

function toAccountSummary(account: StoredManagedAccount): ManagedOnePasswordAccountSummary {
  return {
    accountId: account.accountId,
    displayName: account.displayName,
    vaultId: account.vaultId,
    vaultTitle: account.vaultTitle,
    activeItemCount: account.activeItemCount,
    signInHost: account.signInHost,
    configuredAt: account.configuredAt as ManagedOnePasswordAccountSummary["configuredAt"],
    ownerConfirmedReadOnlyScope: true,
    revision: account.revision,
  };
}

function toBindingSummary(binding: StoredManagedBinding): ManagedOnePasswordBindingSummary {
  return {
    bindingId: binding.bindingId,
    accountId: binding.accountId,
    displayName: binding.displayName,
    allowedOperationIds: [...binding.allowedOperationIds],
    revision: binding.revision,
    updatedAt: binding.updatedAt as ManagedOnePasswordBindingSummary["updatedAt"],
  };
}

function mapTokenStoreReadError(
  error: unknown,
): "host-unlock-required" | "not-linked" | "unavailable" {
  if (error instanceof CredentialStoreFailure) {
    if (error.category === "missing") return "not-linked";
    if (error.category === "unavailable") return "host-unlock-required";
  }
  return "unavailable";
}

function mapTokenStoreWriteError(error: unknown): ManagedOnePasswordFailureReason {
  if (error instanceof CredentialStoreFailure) {
    if (error.category === "unavailable") return "host-unlock-required";
    if (error.category === "invalid") return "invalid-token";
  }
  return "unavailable";
}

/**
 * Separate managed 1Password read-only account & opaque binding store.
 * Never touches `linked-secret-stores.json` and never invokes interactive `op`.
 */
export function makeManagedOnePasswordStore(
  options: ManagedOnePasswordStoreOptions,
): ManagedOnePasswordStore {
  const backend = options.backend ?? createWarmOnePasswordHelperBackend();
  const now = options.now ?? (() => new Date().toISOString());
  const uuid = options.uuid ?? randomUUID;
  const sessionToken = uuid();
  let generation = 0;

  const load = async (): Promise<PersistedManagedState> => {
    try {
      const text = await readFile(options.statePath, "utf8");
      if (Buffer.byteLength(text, "utf8") > 256 * 1_024) {
        return { version: STATE_VERSION, bindings: [] };
      }
      const parsed: unknown = JSON.parse(text);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        return { version: STATE_VERSION, bindings: [] };
      }
      const record = parsed as Record<string, unknown>;
      if (record["version"] !== STATE_VERSION) {
        return { version: STATE_VERSION, bindings: [] };
      }
      const account = parseStoredAccount(record["account"]);
      const bindings = parseStoredBindings(record["bindings"], account?.accountId);
      return {
        version: STATE_VERSION,
        ...(account === undefined ? {} : { account }),
        bindings,
      };
    } catch {
      return { version: STATE_VERSION, bindings: [] };
    }
  };

  let writes: Promise<unknown> = Promise.resolve();
  const update = <T>(
    change: (
      state: PersistedManagedState,
    ) =>
      | Promise<{ state: PersistedManagedState; value: T }>
      | { state: PersistedManagedState; value: T },
  ): Promise<T> => {
    const run = writes.then(async () => {
      const current = await load();
      const next = await change(current);
      await mkdir(dirname(options.statePath), { recursive: true, mode: 0o700 });
      const staging = `${options.statePath}.${process.pid}.${uuid()}.tmp`;
      await writeFile(staging, `${JSON.stringify(next.state)}\n`, { mode: 0o600 });
      await rename(staging, options.statePath);
      return next.value;
    });
    writes = run.catch(() => undefined);
    return run;
  };

  const sessionKeyFor = (account: StoredManagedAccount): string =>
    `${sessionToken}:${generation}:${account.accountId}:${account.revision}`;

  return {
    status: async () => {
      const state = await load();
      return {
        configured: state.account !== undefined,
        ...(state.account === undefined ? {} : { account: toAccountSummary(state.account) }),
        bindings: state.bindings.map(toBindingSummary),
      };
    },

    configure: async (input) => {
      const displayName = normalizeDisplayName(input.displayName);
      if (displayName === undefined) return { status: "invalid-token" };
      const validated = validateManagedOnePasswordToken(input.token);
      if (!validated.ok) return { status: "invalid-token" };
      if (!input.ownerConfirmedReadOnlyScope) return { status: "unverified-scope" };

      const probeKey = `${sessionToken}:probe:${uuid()}`;
      const inspected = await backend.inspectVaults({ key: probeKey, token: input.token });
      if (inspected.status !== "ok") {
        backend.dispose();
        return { status: inspected.status };
      }
      const verified = verifyManagedVaultScope({
        inspection: inspected.inspection,
        ownerConfirmedReadOnlyScope: input.ownerConfirmedReadOnlyScope,
      });
      if (!verified.ok) {
        backend.dispose();
        return { status: verified.reason };
      }

      const accountId = uuid();
      const revision = `${sessionToken}:${uuid()}`;
      const configuredAt = now();
      try {
        await options.tokenStore.set(accountId, input.token);
      } catch (error) {
        backend.dispose();
        return { status: mapTokenStoreWriteError(error) };
      }

      const nextAccount: StoredManagedAccount = {
        accountId,
        displayName,
        vaultId: verified.vault.id,
        vaultTitle: verified.vault.title,
        activeItemCount: verified.vault.activeItemCount,
        signInHost: validated.signInHost,
        configuredAt,
        ownerConfirmedReadOnlyScope: true,
        revision,
      };

      let previousAccountId: string | undefined;
      try {
        await update((current) => {
          previousAccountId = current.account?.accountId;
          generation += 1;
          // Replacing the managed account drops old bindings tied to the prior account.
          return {
            state: {
              version: STATE_VERSION,
              account: nextAccount,
              bindings: [],
            },
            value: undefined,
          };
        });
      } catch {
        await options.tokenStore.delete(accountId).catch(() => undefined);
        backend.dispose();
        return { status: "unavailable" };
      }

      // Immediately kill the probe helper so warm reuse keys cleanly to the persisted account.
      backend.dispose();
      if (previousAccountId !== undefined && previousAccountId !== accountId) {
        await options.tokenStore.delete(previousAccountId).catch(() => undefined);
      }
      return { status: "configured", account: toAccountSummary(nextAccount) };
    },

    remove: async () => {
      generation += 1;
      backend.dispose();
      const removedAccountId = await update((current) => ({
        state: { version: STATE_VERSION, bindings: [] },
        value: current.account?.accountId,
      }));
      if (removedAccountId !== undefined) {
        await options.tokenStore.delete(removedAccountId).catch(() => undefined);
      }
      return {
        status: "removed",
        ...(removedAccountId === undefined ? {} : { accountId: removedAccountId }),
      };
    },

    listItems: async (signal) => {
      const startGeneration = generation;
      const state = await load();
      const account = state.account;
      if (account === undefined) return { status: "not-configured" };
      let token: string;
      try {
        token = await options.tokenStore.resolve(account.accountId);
      } catch (error) {
        const mapped = mapTokenStoreReadError(error);
        return { status: mapped === "not-linked" ? "not-configured" : mapped };
      }
      if (generation !== startGeneration) return { status: "changed" };
      const listed = await backend.listItems(
        { key: sessionKeyFor(account), token },
        account.vaultId,
        signal,
      );
      if (generation !== startGeneration) return { status: "changed" };
      if (listed.status !== "ok") return { status: listed.status };
      return { status: "listed", items: listed.items, truncated: listed.truncated };
    },

    saveBinding: async (input) => {
      const displayName = normalizeDisplayName(input.displayName);
      const allowedOperationIds = normalizeOperationIds(input.allowedOperationIds);
      if (
        displayName === undefined ||
        allowedOperationIds === undefined ||
        !isManagedOnePasswordId(input.itemId) ||
        !isManagedOnePasswordFieldId(input.fieldId) ||
        (input.bindingId !== undefined && !UUID_PATTERN.test(input.bindingId))
      ) {
        return { status: "missing" };
      }
      const startGeneration = generation;
      const before = await load();
      const account = before.account;
      if (account === undefined) return { status: "not-configured" };
      if (
        input.bindingId === undefined &&
        before.bindings.length >= MANAGED_ONEPASSWORD_MAX_BINDINGS
      ) {
        return { status: "unavailable" };
      }
      let token: string;
      try {
        token = await options.tokenStore.resolve(account.accountId);
      } catch (error) {
        const mapped = mapTokenStoreReadError(error);
        return { status: mapped === "not-linked" ? "not-configured" : mapped };
      }
      if (generation !== startGeneration) return { status: "changed" };
      // Verify the referenced field resolves right now without exposing its value.
      const check = await backend.readField(
        { key: sessionKeyFor(account), token },
        {
          vaultId: account.vaultId,
          itemId: input.itemId,
          fieldId: input.fieldId,
          ...(input.otp === true ? { otp: true } : {}),
        },
      );
      if (check.status !== "read") return { status: check.status };
      if (generation !== startGeneration) return { status: "changed" };

      const bindingId = input.bindingId ?? uuid();
      const nextBinding: StoredManagedBinding = {
        bindingId,
        accountId: account.accountId,
        displayName,
        vaultId: account.vaultId,
        itemId: input.itemId,
        fieldId: input.fieldId,
        otp: input.otp === true,
        allowedOperationIds,
        revision: `${sessionToken}:${uuid()}`,
        updatedAt: now(),
      };
      type SaveOutcome =
        | { readonly kind: "changed" }
        | { readonly kind: "full" }
        | { readonly kind: "saved"; readonly replaced: boolean };
      const outcome = await update<SaveOutcome>((current) => {
        if (current.account === undefined || current.account.accountId !== account.accountId) {
          return { state: current, value: { kind: "changed" } };
        }
        const existingIndex = current.bindings.findIndex(
          (candidate) => candidate.bindingId === bindingId,
        );
        const replaced = existingIndex !== -1;
        if (!replaced && current.bindings.length >= MANAGED_ONEPASSWORD_MAX_BINDINGS) {
          return { state: current, value: { kind: "full" } };
        }
        generation += 1;
        const nextBindings = replaced
          ? current.bindings.map((candidate, index) =>
              index === existingIndex ? nextBinding : candidate,
            )
          : [...current.bindings, nextBinding];
        return {
          state: { ...current, bindings: nextBindings },
          value: { kind: "saved", replaced },
        };
      });
      if (outcome.kind === "changed") return { status: "changed" };
      if (outcome.kind === "full") return { status: "unavailable" };
      return {
        status: "saved",
        binding: toBindingSummary(nextBinding),
        replaced: outcome.replaced,
      };
    },

    removeBinding: async (bindingId) => {
      if (!UUID_PATTERN.test(bindingId)) return { status: "not-found" };
      return update<ManagedOnePasswordRemoveBindingResult>((current) => {
        const nextBindings = current.bindings.filter(
          (candidate) => candidate.bindingId !== bindingId,
        );
        if (nextBindings.length === current.bindings.length) {
          return { state: current, value: { status: "not-found" } };
        }
        generation += 1;
        return {
          state: { ...current, bindings: nextBindings },
          value: { status: "removed" },
        };
      });
    },

    bindingsForOperation: async (operationId) => {
      if (!OPERATION_ID_PATTERN.test(operationId)) return [];
      const state = await load();
      if (state.account === undefined) return [];
      return state.bindings
        .filter((binding) => binding.allowedOperationIds.includes(operationId))
        .map((binding) => ({
          bindingId: binding.bindingId,
          displayName: binding.displayName,
          bindingRevision: binding.revision,
        }));
    },

    verifyBindingCurrent: async (input) => {
      if (!UUID_PATTERN.test(input.bindingId) || !OPERATION_ID_PATTERN.test(input.operationId)) {
        return false;
      }
      const state = await load();
      if (state.account === undefined) return false;
      const binding = state.bindings.find((candidate) => candidate.bindingId === input.bindingId);
      return (
        binding !== undefined &&
        binding.accountId === state.account.accountId &&
        binding.revision === input.bindingRevision &&
        binding.allowedOperationIds.includes(input.operationId)
      );
    },

    readForOperation: async (input, signal) => {
      if (!UUID_PATTERN.test(input.bindingId) || !OPERATION_ID_PATTERN.test(input.operationId)) {
        return { status: "invalid-reference" };
      }
      const startGeneration = generation;
      const before = await load();
      const account = before.account;
      if (account === undefined) return { status: "not-linked" };
      const binding = before.bindings.find((candidate) => candidate.bindingId === input.bindingId);
      if (binding === undefined || binding.accountId !== account.accountId) {
        return { status: "missing" };
      }
      if (binding.revision !== input.bindingRevision) {
        return { status: "changed" };
      }
      if (!binding.allowedOperationIds.includes(input.operationId)) {
        return { status: "invalid-reference" };
      }

      const isAborted = (): boolean => signal?.aborted === true;
      let token: string;
      try {
        token = await options.tokenStore.resolve(account.accountId);
      } catch (error) {
        return { status: mapTokenStoreReadError(error) };
      }
      if (isAborted() || generation !== startGeneration) {
        return { status: "changed" };
      }

      const result = await backend.readField(
        { key: sessionKeyFor(account), token },
        {
          vaultId: binding.vaultId,
          itemId: binding.itemId,
          fieldId: binding.fieldId,
          ...(binding.otp ? { otp: true } : {}),
        },
        signal,
      );

      // Post-lookup recheck: an unlink, account replacement, or binding edit
      // during the helper read MUST discard the resolved value.
      if (isAborted() || generation !== startGeneration) {
        return { status: "changed" };
      }
      const after = await load();
      const currentBinding = after.bindings.find(
        (candidate) => candidate.bindingId === input.bindingId,
      );
      if (
        after.account === undefined ||
        after.account.accountId !== account.accountId ||
        after.account.revision !== account.revision ||
        currentBinding === undefined ||
        currentBinding.revision !== input.bindingRevision ||
        !currentBinding.allowedOperationIds.includes(input.operationId)
      ) {
        return { status: "changed" };
      }

      if (result.status !== "read") {
        if (result.status === "rate-limited") return { status: "rate-limited" };
        if (result.status === "invalid-token") return { status: "locked" };
        if (result.status === "missing") return { status: "missing" };
        return { status: "unavailable" };
      }
      if (
        result.value.length === 0 ||
        Buffer.byteLength(result.value, "utf8") > MANAGED_ONEPASSWORD_MAX_VALUE_BYTES
      ) {
        return { status: "invalid-reference" };
      }
      return { status: "read", value: result.value };
    },

    close: () => {
      generation += 1;
      backend.dispose();
    },
  };
}

function parseStoredAccount(raw: unknown): StoredManagedAccount | undefined {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  const accountId = record["accountId"];
  const displayName = record["displayName"];
  const vaultId = record["vaultId"];
  const vaultTitle = record["vaultTitle"];
  const activeItemCount = record["activeItemCount"];
  const signInHost = record["signInHost"];
  const configuredAt = record["configuredAt"];
  const ownerConfirmedReadOnlyScope = record["ownerConfirmedReadOnlyScope"];
  const revision = record["revision"];
  if (
    typeof accountId !== "string" ||
    !UUID_PATTERN.test(accountId) ||
    typeof displayName !== "string" ||
    normalizeDisplayName(displayName) === undefined ||
    typeof vaultId !== "string" ||
    !isManagedOnePasswordId(vaultId) ||
    typeof vaultTitle !== "string" ||
    vaultTitle.trim().length === 0 ||
    typeof activeItemCount !== "number" ||
    !Number.isInteger(activeItemCount) ||
    activeItemCount < 0 ||
    typeof signInHost !== "string" ||
    signInHost.length === 0 ||
    typeof configuredAt !== "string" ||
    ownerConfirmedReadOnlyScope !== true ||
    typeof revision !== "string" ||
    revision.length === 0
  ) {
    return undefined;
  }
  return {
    accountId,
    displayName,
    vaultId,
    vaultTitle,
    activeItemCount,
    signInHost,
    configuredAt,
    ownerConfirmedReadOnlyScope: true,
    revision,
  };
}

function parseStoredBindings(
  raw: unknown,
  accountId: string | undefined,
): ReadonlyArray<StoredManagedBinding> {
  if (!Array.isArray(raw) || accountId === undefined) return [];
  const result: StoredManagedBinding[] = [];
  for (const entry of raw.slice(0, MANAGED_ONEPASSWORD_MAX_BINDINGS)) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const bindingId = record["bindingId"];
    const entryAccountId = record["accountId"];
    const displayName = record["displayName"];
    const vaultId = record["vaultId"];
    const itemId = record["itemId"];
    const fieldId = record["fieldId"];
    const otp = record["otp"];
    const allowedOperationIds = record["allowedOperationIds"];
    const revision = record["revision"];
    const updatedAt = record["updatedAt"];
    const normalizedOps = Array.isArray(allowedOperationIds)
      ? normalizeOperationIds(
          allowedOperationIds.filter((value): value is string => typeof value === "string"),
        )
      : undefined;
    if (
      typeof bindingId !== "string" ||
      !UUID_PATTERN.test(bindingId) ||
      entryAccountId !== accountId ||
      typeof displayName !== "string" ||
      normalizeDisplayName(displayName) === undefined ||
      typeof vaultId !== "string" ||
      !isManagedOnePasswordId(vaultId) ||
      typeof itemId !== "string" ||
      !isManagedOnePasswordId(itemId) ||
      typeof fieldId !== "string" ||
      !isManagedOnePasswordFieldId(fieldId) ||
      typeof otp !== "boolean" ||
      normalizedOps === undefined ||
      typeof revision !== "string" ||
      revision.length === 0 ||
      typeof updatedAt !== "string"
    ) {
      continue;
    }
    result.push({
      bindingId,
      accountId: entryAccountId,
      displayName,
      vaultId,
      itemId,
      fieldId,
      otp,
      allowedOperationIds: normalizedOps,
      revision,
      updatedAt,
    });
  }
  return result;
}
