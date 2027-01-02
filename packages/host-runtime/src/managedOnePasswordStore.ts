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
  MANAGED_ONEPASSWORD_MAX_ITEMS,
  MANAGED_ONEPASSWORD_MAX_VALUE_BYTES,
  normalizeManagedItemTitle,
  validateManagedOnePasswordToken,
  verifyManagedVaultScope,
  type ManagedHelperItemOverview,
} from "./managedOnePasswordProtocol";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OPERATION_ID_PATTERN = /^[a-z][a-z0-9-]{0,79}$/;
const STATE_VERSION = 1;
/**
 * Maximum number of uncleaned OS token IDs retained in `managed-onepassword.json`.
 * `configure()` reserves one slot so `remove()` can always record the active
 * account without truncating or stranding any credential.
 */
const MAX_PENDING_DELETE_ACCOUNT_IDS = 16;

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
  readonly pendingDeleteAccountIds?: ReadonlyArray<string>;
}

export interface ManagedOnePasswordStatus {
  readonly configured: boolean;
  readonly account?: ManagedOnePasswordAccountSummary;
  readonly bindings: ReadonlyArray<ManagedOnePasswordBindingSummary>;
  readonly pendingDeletion?: boolean;
}

export type ManagedOnePasswordConfigureResult =
  | { readonly status: "configured"; readonly account: ManagedOnePasswordAccountSummary }
  | { readonly status: ManagedOnePasswordFailureReason };

export type ManagedOnePasswordRemoveResult =
  | { readonly status: "removed"; readonly accountId?: string }
  | {
      readonly status: "host-unlock-required" | "unavailable";
      readonly accountId?: string;
      readonly pendingDeletion: true;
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
  readonly configure: (
    input: {
      readonly displayName: string;
      readonly token: string;
      readonly ownerConfirmedReadOnlyScope: boolean;
    },
    signal?: AbortSignal,
  ) => Promise<ManagedOnePasswordConfigureResult>;
  readonly remove: (input?: {
    readonly cleanupOnly?: boolean;
  }) => Promise<ManagedOnePasswordRemoveResult>;
  readonly listItems: (signal?: AbortSignal) => Promise<ManagedOnePasswordListItemsResult>;
  readonly saveBinding: (
    input: {
      readonly bindingId?: string;
      readonly displayName: string;
      readonly itemId: string;
      readonly fieldId: string;
      readonly otp?: boolean;
      readonly allowedOperationIds: ReadonlyArray<string>;
    },
    signal?: AbortSignal,
  ) => Promise<ManagedOnePasswordSaveBindingResult>;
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
  for (let index = 0; index < trimmed.length; index += 1) {
    const code = trimmed.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return undefined;
  }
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
  let closed = false;
  const isClosed = (): boolean => closed;
  const isSignalAborted = (signal?: AbortSignal): boolean => signal?.aborted === true;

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
      const pendingDeleteAccountIds = parsePendingDeleteAccountIds(
        record["pendingDeleteAccountIds"],
      );
      return {
        version: STATE_VERSION,
        ...(account === undefined ? {} : { account }),
        bindings,
        ...(pendingDeleteAccountIds.length === 0 ? {} : { pendingDeleteAccountIds }),
      };
    } catch {
      return { version: STATE_VERSION, bindings: [] };
    }
  };

  let writes: Promise<unknown> = Promise.resolve();
  const update = <T>(
    change: (state: PersistedManagedState) =>
      | Promise<{
          state: PersistedManagedState;
          value: T;
          bumpGeneration?: boolean;
          disposeAfterWrite?: boolean;
        }>
      | {
          state: PersistedManagedState;
          value: T;
          bumpGeneration?: boolean;
          disposeAfterWrite?: boolean;
        },
  ): Promise<T> => {
    const run = writes.then(async () => {
      const current = await load();
      const next = await change(current);
      await mkdir(dirname(options.statePath), { recursive: true, mode: 0o700 });
      const staging = `${options.statePath}.${process.pid}.${uuid()}.tmp`;
      await writeFile(staging, `${JSON.stringify(next.state)}\n`, { mode: 0o600 });
      await rename(staging, options.statePath);
      // Bump generation and dispose synchronously right after the atomic rename
      // so no concurrent read that saw the pre-rename state file can proceed to
      // spawn a warm helper with the removed or replaced token.
      if (next.bumpGeneration === true) {
        generation += 1;
      }
      if (next.disposeAfterWrite === true) {
        backend.dispose();
      }
      return next.value;
    });
    writes = run.catch(() => undefined);
    return run;
  };

  const tryDeleteToken = async (
    accountId: string,
  ): Promise<"deleted" | "host-unlock-required" | "unavailable"> => {
    try {
      await options.tokenStore.delete(accountId);
      return "deleted";
    } catch (error) {
      if (error instanceof CredentialStoreFailure && error.category === "missing") {
        return "deleted";
      }
      return mapTokenStoreReadError(error) === "host-unlock-required"
        ? "host-unlock-required"
        : "unavailable";
    }
  };

  const drainPendingDeletes = async (
    candidateIds: ReadonlyArray<string>,
  ): Promise<{
    readonly deletedIds: ReadonlySet<string>;
    readonly remainingIds: ReadonlyArray<string>;
    readonly failure: "host-unlock-required" | "unavailable" | undefined;
  }> => {
    const deletedIds = new Set<string>();
    const remainingIds: string[] = [];
    let failure: "host-unlock-required" | "unavailable" | undefined;
    for (const id of new Set(candidateIds)) {
      const outcome = await tryDeleteToken(id);
      if (outcome === "deleted") {
        deletedIds.add(id);
      } else {
        remainingIds.push(id);
        failure ??= outcome;
      }
    }
    return { deletedIds, remainingIds, failure };
  };

  const pruneDeletedPendingIds = async (deletedIds: ReadonlySet<string>): Promise<void> => {
    if (deletedIds.size === 0) return;
    await update((current) => {
      const nextPending = (current.pendingDeleteAccountIds ?? []).filter(
        (id) => !deletedIds.has(id),
      );
      return {
        state: {
          version: STATE_VERSION,
          ...(current.account === undefined ? {} : { account: current.account }),
          bindings: current.bindings,
          ...(nextPending.length === 0 ? {} : { pendingDeleteAccountIds: nextPending }),
        },
        value: undefined,
      };
    });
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
        ...((state.pendingDeleteAccountIds?.length ?? 0) > 0 ? { pendingDeletion: true } : {}),
      };
    },

    configure: async (input, signal) => {
      if (isClosed() || isSignalAborted(signal)) return { status: "unavailable" };
      const displayName = normalizeDisplayName(input.displayName);
      if (displayName === undefined) return { status: "invalid-token" };
      const validated = validateManagedOnePasswordToken(input.token);
      if (!validated.ok) return { status: "invalid-token" };
      if (!input.ownerConfirmedReadOnlyScope) return { status: "unverified-scope" };

      const probeKey = `${sessionToken}:probe:${uuid()}`;
      const inspected = await backend.inspectVaults({ key: probeKey, token: input.token }, signal);
      if (isClosed() || isSignalAborted(signal)) {
        backend.dispose();
        return { status: "unavailable" };
      }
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

      // Drain any previously failed OS token deletions before storing a new
      // token. If too many deletions remain blocked, refuse rather than
      // accumulating untracked tokens or later dropping the active account ID.
      const beforeConfigure = await load();
      const existingPending = beforeConfigure.pendingDeleteAccountIds ?? [];
      if (existingPending.length > 0) {
        const drainedBefore = await drainPendingDeletes(existingPending);
        await pruneDeletedPendingIds(drainedBefore.deletedIds).catch(() => undefined);
        const projectedPending =
          drainedBefore.remainingIds.length + (beforeConfigure.account === undefined ? 0 : 1);
        if (projectedPending >= MAX_PENDING_DELETE_ACCOUNT_IDS) {
          backend.dispose();
          return { status: drainedBefore.failure ?? "unavailable" };
        }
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
      if (isClosed()) {
        const deleted = await tryDeleteToken(accountId);
        if (deleted !== "deleted") {
          await update((current) => ({
            state: {
              version: STATE_VERSION,
              ...(current.account === undefined ? {} : { account: current.account }),
              bindings: current.bindings,
              pendingDeleteAccountIds: mergePendingDeleteIds(current.pendingDeleteAccountIds, [
                accountId,
              ]),
            },
            value: undefined,
          })).catch(() => undefined);
        }
        backend.dispose();
        return {
          status: deleted === "host-unlock-required" ? "host-unlock-required" : "unavailable",
        };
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

      type ConfigureUpdateOutcome =
        | { readonly kind: "saved"; readonly pending: ReadonlyArray<string> }
        | { readonly kind: "pending-full" };
      let updateOutcome: ConfigureUpdateOutcome;
      try {
        updateOutcome = await update<ConfigureUpdateOutcome>((current) => {
          const previousAccountId = current.account?.accountId;
          const pending = mergePendingDeleteIds(
            current.pendingDeleteAccountIds,
            previousAccountId !== undefined && previousAccountId !== accountId
              ? [previousAccountId]
              : [],
          ).filter((id) => id !== accountId);
          if (pending.length >= MAX_PENDING_DELETE_ACCOUNT_IDS) {
            // Durably record the unactivated token ID so if immediate deletion
            // fails (e.g. locked store during concurrent replaces), remove()
            // will still find and delete it rather than stranding a secret.
            return {
              state: {
                version: STATE_VERSION,
                ...(current.account === undefined ? {} : { account: current.account }),
                bindings: current.bindings,
                pendingDeleteAccountIds: mergePendingDeleteIds(current.pendingDeleteAccountIds, [
                  accountId,
                ]),
              },
              value: { kind: "pending-full" },
            };
          }
          generation += 1;
          // Replacing the managed account drops old bindings tied to the prior account.
          return {
            state: {
              version: STATE_VERSION,
              account: nextAccount,
              bindings: [],
              ...(pending.length === 0 ? {} : { pendingDeleteAccountIds: pending }),
            },
            value: { kind: "saved", pending },
            bumpGeneration: true,
            disposeAfterWrite: true,
          };
        });
      } catch {
        await options.tokenStore.delete(accountId).catch(() => undefined);
        backend.dispose();
        return { status: "unavailable" };
      }
      if (updateOutcome.kind === "pending-full") {
        const deleted = await tryDeleteToken(accountId);
        if (deleted === "deleted") {
          await pruneDeletedPendingIds(new Set([accountId])).catch(() => undefined);
        }
        backend.dispose();
        return {
          status: deleted === "host-unlock-required" ? "host-unlock-required" : "unavailable",
        };
      }
      const idsToDelete = updateOutcome.pending;

      // Immediately kill the probe helper and advance generation again after
      // rename so warm reuse keys cleanly to the persisted account.
      generation += 1;
      backend.dispose();
      if (idsToDelete.length > 0) {
        const drained = await drainPendingDeletes(idsToDelete);
        await pruneDeletedPendingIds(drained.deletedIds).catch(() => undefined);
      }
      return { status: "configured", account: toAccountSummary(nextAccount) };
    },

    remove: async (removeInput) => {
      if (removeInput?.cleanupOnly === true) {
        if (isClosed()) return { status: "unavailable", pendingDeletion: true };
        const state = await load();
        const activeId = state.account?.accountId;
        const pending = (state.pendingDeleteAccountIds ?? []).filter((id) => id !== activeId);
        if (pending.length === 0) {
          return { status: "removed" };
        }
        const drained = await drainPendingDeletes(pending);
        await pruneDeletedPendingIds(drained.deletedIds);
        if (drained.remainingIds.length > 0) {
          return {
            status: drained.failure ?? "unavailable",
            pendingDeletion: true,
          };
        }
        return { status: "removed" };
      }
      generation += 1;
      backend.dispose();
      const recorded = await update((current) => {
        const removedAccountId = current.account?.accountId;
        const pending = mergePendingDeleteIds(
          current.pendingDeleteAccountIds,
          removedAccountId === undefined ? [] : [removedAccountId],
        );
        generation += 1;
        return {
          state: {
            version: STATE_VERSION,
            bindings: [],
            ...(pending.length === 0 ? {} : { pendingDeleteAccountIds: pending }),
          },
          value: { removedAccountId, pending },
          bumpGeneration: true,
          disposeAfterWrite: true,
        };
      });
      // Advance generation and dispose again after state persistence so any
      // read that started before the atomic rename cannot spawn a warm helper.
      generation += 1;
      backend.dispose();
      if (recorded.pending.length === 0) {
        return {
          status: "removed",
          ...(recorded.removedAccountId === undefined
            ? {}
            : { accountId: recorded.removedAccountId }),
        };
      }
      const drained = await drainPendingDeletes(recorded.pending);
      await pruneDeletedPendingIds(drained.deletedIds);
      if (drained.remainingIds.length > 0) {
        return {
          status: drained.failure ?? "unavailable",
          ...(recorded.removedAccountId === undefined
            ? {}
            : { accountId: recorded.removedAccountId }),
          pendingDeletion: true,
        };
      }
      return {
        status: "removed",
        ...(recorded.removedAccountId === undefined
          ? {}
          : { accountId: recorded.removedAccountId }),
      };
    },

    listItems: async (signal) => {
      if (isClosed() || isSignalAborted(signal)) return { status: "unavailable" };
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
      if (isClosed() || generation !== startGeneration) return { status: "changed" };
      const listed = await backend.listItems(
        { key: sessionKeyFor(account), token },
        account.vaultId,
        signal,
      );
      if (isClosed() || generation !== startGeneration) return { status: "changed" };
      const after = await load();
      if (
        after.account === undefined ||
        after.account.accountId !== account.accountId ||
        after.account.revision !== account.revision
      ) {
        return { status: "changed" };
      }
      if (listed.status !== "ok") return { status: listed.status };
      const items = listed.items
        .slice(0, MANAGED_ONEPASSWORD_MAX_ITEMS)
        .filter((item) => isManagedOnePasswordId(item.id))
        .map((item) => ({
          id: item.id,
          title: normalizeManagedItemTitle(item.title, item.id),
        }));
      return {
        status: "listed",
        items,
        truncated: listed.truncated || listed.items.length > MANAGED_ONEPASSWORD_MAX_ITEMS,
      };
    },

    saveBinding: async (input, signal) => {
      if (isClosed() || isSignalAborted(signal)) return { status: "unavailable" };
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
      if (isClosed() || generation !== startGeneration) return { status: "changed" };
      // Verify the referenced field resolves right now without exposing its value.
      const check = await backend.readField(
        { key: sessionKeyFor(account), token },
        {
          vaultId: account.vaultId,
          itemId: input.itemId,
          fieldId: input.fieldId,
          ...(input.otp === true ? { otp: true } : {}),
        },
        signal,
      );
      if (check.status !== "read") return { status: check.status };
      if (isClosed() || generation !== startGeneration) return { status: "changed" };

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
          bumpGeneration: true,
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
          bumpGeneration: true,
        };
      });
    },

    bindingsForOperation: async (operationId) => {
      if (!OPERATION_ID_PATTERN.test(operationId)) return [];
      const state = await load();
      if (state.account === undefined) return [];
      return state.bindings
        .filter((binding) => binding.allowedOperationIds.includes(operationId))
        .slice(0, MANAGED_ONEPASSWORD_MAX_BINDINGS)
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
      if (isClosed()) return { status: "unavailable" };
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

      const isAborted = (): boolean => isSignalAborted(signal);
      let token: string;
      try {
        token = await options.tokenStore.resolve(account.accountId);
      } catch (error) {
        return { status: mapTokenStoreReadError(error) };
      }
      if (isClosed() || isAborted() || generation !== startGeneration) {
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
      if (isClosed() || isAborted() || generation !== startGeneration) {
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
        if (result.status === "invalid-token") return { status: "invalid-token" };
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
      closed = true;
      generation += 1;
      backend.close?.();
      backend.dispose();
    },
  };
}

function mergePendingDeleteIds(
  existing: ReadonlyArray<string> | undefined,
  added: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const unique = new Set<string>();
  for (const id of existing ?? []) {
    if (UUID_PATTERN.test(id)) unique.add(id);
  }
  for (const id of added) {
    if (UUID_PATTERN.test(id)) unique.add(id);
  }
  return [...unique];
}

function parsePendingDeleteAccountIds(raw: unknown): ReadonlyArray<string> {
  if (!Array.isArray(raw)) return [];
  const unique = new Set<string>();
  for (const entry of raw) {
    if (typeof entry === "string" && UUID_PATTERN.test(entry)) {
      unique.add(entry);
    }
  }
  return [...unique];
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
