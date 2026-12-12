import { useEffect, useMemo, useRef, useState } from "react";
import "./github-onboarding.css";
import { FolderOpen, X } from "../ui/icons";
import type { GithubClient } from "@octant/client-runtime/github-client";
import type { GithubCloneClient } from "@octant/client-runtime/github-clone-client";
import { MAX_GITHUB_CLONE_BATCH_ITEMS } from "@octant/contracts/github-clone";
import type {
  GithubCloneBatchItem,
  GithubCloneBindingReceipt,
  GithubCloneOperation,
  GithubCloneRefusalReason,
  GithubConnectedProfile,
  GithubProfileRef,
  GithubRepositoryRow,
} from "@octant/contracts";
import { decodeBindingReceiptId } from "@octant/contracts/projects";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantBadge } from "../ui/base/OctantBadge";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantInput } from "../ui/base/OctantInput";
import { GITHUB_VISIBILITY_LABELS, GitHubRepositoryPicker } from "./GitHubRepositoryPicker";
import {
  detectBatchFolderCollisions,
  isValidSubfolderName,
  profileKey,
  repoSelectionKey,
  resolveCollisionsWithOwnerPrefix,
  type GithubBatchQueueItem,
  type NamedDestinationFolder,
} from "./githubBatchCloneModel";

/**
 * The managed-clone flow that turns one or many GitHub repositories across all
 * signed-in `gh` profiles into verified host-owned checkouts, optionally bound
 * as Code Projects. Every effect is server-confirmed: this control requests,
 * confirms with server-issued digests, renders polled progress, and turns
 * returned one-time binding receipts into Code Projects when requested.
 */

export interface GithubCloneDestinationChoice {
  /** One host-issued parent-folder receipt from the native picker or folder browser. */
  readonly receiptId: string;
  readonly displayName: string;
}

export interface GitHubRepositoryOnboardingFlowProps {
  readonly client: GithubClient;
  readonly cloneClient: GithubCloneClient;
  /** Display name of the authoritative execution host shown in confirmations. */
  readonly hostName: string;
  /** Creates the ordinary Code Project from the one-time binding receipt. */
  readonly createProject: (name: string, receiptId: string) => Promise<string | undefined>;
  readonly onProjectCreated?: (
    projectId: string,
    name: string,
    options?: { readonly bulk?: boolean },
  ) => void;
  /**
   * When present, the person chooses one or more parent folders through a
   * host-issued receipt before requesting. Absent uses the host's managed
   * repository inventory.
   */
  readonly chooseDestination?: () => Promise<GithubCloneDestinationChoice | undefined>;
  /** Start directly in multi-repository bulk clone layout (e.g. from "Clone repositories"). */
  readonly initialMode?: "single" | "bulk";
  /**
   * Repository already picked by the caller (such as Home's Your repositories
   * widget). Starts directly on its destination or confirmation step while Back
   * returns to the picker.
   */
  readonly initialRepository?: GithubRepositoryRow;
  /** Allow switching into multi-repository bulk clone mode (default true). */
  readonly allowBulk?: boolean;
  /** Allow cloning to disk without creating a Code Project (default true). */
  readonly allowDiskOnly?: boolean;
  /** Notifies the hosting dialog whenever the wider bulk layout is active. */
  readonly onBulkActiveChange?: (active: boolean) => void;
  /** Done on the completed step; the owner closes whatever holds the flow. */
  readonly onDone: () => void;
  readonly pollIntervalMs?: number;
}

type BatchPreparedEntry =
  | {
      readonly kind: "ready";
      readonly item: GithubBatchQueueItem;
      readonly operation: GithubCloneOperation;
    }
  | {
      readonly kind: "refused";
      readonly item: GithubBatchQueueItem;
      readonly reason: GithubCloneRefusalReason;
      readonly remediation?: string;
    };

type BatchExecutionStatus =
  | { readonly kind: "queued" }
  | { readonly kind: "running"; readonly progressMessage?: string }
  | { readonly kind: "creating-project"; readonly receipt: GithubCloneBindingReceipt }
  | { readonly kind: "completed"; readonly projectName?: string }
  | { readonly kind: "project-failed"; readonly receipt: GithubCloneBindingReceipt }
  | { readonly kind: "failed"; readonly message: string; readonly code?: string }
  | { readonly kind: "cancelled" };

interface BatchExecutionEntry {
  readonly item: GithubBatchQueueItem;
  readonly operation: GithubCloneOperation;
  readonly status: BatchExecutionStatus;
}

type FlowPhase =
  | { readonly kind: "pick" }
  | { readonly kind: "destination"; readonly repository: GithubRepositoryRow }
  | { readonly kind: "requesting" }
  | { readonly kind: "confirm"; readonly operation: GithubCloneOperation }
  | {
      readonly kind: "running";
      readonly operation: GithubCloneOperation;
      readonly progressMessage?: string;
    }
  | {
      readonly kind: "refused";
      readonly reason: GithubCloneRefusalReason;
      readonly remediation?: string;
    }
  | { readonly kind: "failed"; readonly operation: GithubCloneOperation }
  | { readonly kind: "cancelled" }
  | {
      readonly kind: "creating-project";
      readonly receipt: GithubCloneBindingReceipt;
      readonly operation: GithubCloneOperation;
    }
  | {
      readonly kind: "project-failed";
      readonly receipt: GithubCloneBindingReceipt;
      readonly operation: GithubCloneOperation;
    }
  | { readonly kind: "completed"; readonly projectName: string; readonly addedProject: boolean }
  | { readonly kind: "batch-requesting"; readonly count: number }
  | { readonly kind: "batch-confirm"; readonly entries: ReadonlyArray<BatchPreparedEntry> }
  | { readonly kind: "batch-running"; readonly entries: ReadonlyArray<BatchExecutionEntry> };

const REFUSAL_FALLBACKS: Readonly<Record<GithubCloneRefusalReason, string>> = {
  unauthorized: "GitHub is not connected on this computer. Set it up in Settings.",
  "capability-unavailable": "The GitHub repository catalogue is unavailable on this computer.",
  "stale-read": "The repository facts were stale. Refresh the picker and try again.",
  "non-https-git-protocol":
    "This computer's gh Git protocol is not HTTPS. Reconfigure gh for HTTPS, then retry.",
  invalid: "The clone request was invalid.",
  conflict: "Another operation already owns this repository or destination.",
  "not-found": "The repository could not be resolved on GitHub.",
  collision: "The destination already contains something else. Resolve it on this computer.",
  unavailable: "The managed clone service is unavailable.",
};

const PROGRESS_PHASE_LABELS: Readonly<Record<string, string>> = {
  cloning: "Cloning",
  verifying: "Verifying",
  attaching: "Attaching",
};

const BATCH_CLONE_CONCURRENCY = 3;

export function GitHubRepositoryOnboardingFlow(props: GitHubRepositoryOnboardingFlowProps) {
  const { cloneClient, createProject, onProjectCreated, onBulkActiveChange } = props;
  const chooseDestination = props.chooseDestination;
  const pollIntervalMs = props.pollIntervalMs ?? 700;

  // Connected `gh` profiles discovered on this host (multi-account + Enterprise).
  const [profiles, setProfiles] = useState<ReadonlyArray<GithubConnectedProfile>>([]);
  const [profilesNote, setProfilesNote] = useState<string>();
  const [activeProfileFilter, setActiveProfileFilter] = useState<string>("__default__");

  // Single-repo state (preserved for 1-click flow).
  const [selection, setSelection] = useState<GithubRepositoryRow | undefined>(
    props.initialRepository,
  );
  const [destination, setDestination] = useState<GithubCloneDestinationChoice>();
  const [folderName, setFolderName] = useState(props.initialRepository?.name ?? "");

  // Shared setting: add cloned repos as Code Projects (checked by default).
  const [addAsCodeProjects, setAddAsCodeProjects] = useState(true);

  // Multi-repo bulk clone queue + target destination folders.
  const [queue, setQueue] = useState<ReadonlyArray<GithubBatchQueueItem>>([]);
  const [destinations, setDestinations] = useState<ReadonlyArray<NamedDestinationFolder>>([]);
  const [defaultDestinationId, setDefaultDestinationId] = useState<string>();
  const [useHostManagedFolder, setUseHostManagedFolder] = useState(chooseDestination === undefined);
  const [pickingFolderFor, setPickingFolderFor] = useState<string>();
  const [batchError, setBatchError] = useState<string>();

  const allowBulk = props.allowBulk ?? true;
  const allowDiskOnly = props.allowDiskOnly ?? true;
  const [phase, setPhase] = useState<FlowPhase>(() => {
    if (props.initialRepository === undefined) return { kind: "pick" };
    return chooseDestination === undefined
      ? { kind: "requesting" }
      : { kind: "destination", repository: props.initialRepository };
  });
  const cancelRemainingRef = useRef(false);
  const cancelledRequestIdsRef = useRef(new Set<string>());
  const awaitingConfirmationIdsRef = useRef(new Set<string>());
  const aliveRef = useRef(true);
  const initialRequestedRef = useRef<string | undefined>(undefined);

  const inSingleFlow =
    phase.kind !== "pick" &&
    phase.kind !== "batch-requesting" &&
    phase.kind !== "batch-confirm" &&
    phase.kind !== "batch-running";
  const bulkActive =
    allowBulk &&
    !inSingleFlow &&
    (props.initialMode === "bulk" ||
      queue.length > 0 ||
      phase.kind === "batch-requesting" ||
      phase.kind === "batch-confirm" ||
      phase.kind === "batch-running");

  useEffect(() => {
    const ids = new Set<string>();
    if (phase.kind === "confirm") {
      ids.add(phase.operation.requestId);
    } else if (phase.kind === "batch-confirm") {
      for (const entry of phase.entries) {
        if (entry.kind === "ready") ids.add(entry.operation.requestId);
      }
    }
    awaitingConfirmationIdsRef.current = ids;
  }, [phase]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      cancelRemainingRef.current = true;
      for (const requestId of awaitingConfirmationIdsRef.current) {
        void cloneClient.execute({ kind: "cancel-clone", requestId }).catch(() => undefined);
      }
      awaitingConfirmationIdsRef.current.clear();
    };
  }, [cloneClient]);

  useEffect(() => {
    onBulkActiveChange?.(bulkActive);
  }, [bulkActive, onBulkActiveChange]);

  // Discover all signed-in `gh` profiles on mount (optional on older mocks).
  useEffect(() => {
    const listProfiles = props.client.listProfiles;
    if (typeof listProfiles !== "function") return;
    let mounted = true;
    void listProfiles()
      .then((result) => {
        if (!mounted) return;
        if (result.status !== "ready") {
          setProfiles([]);
          if (result.remediation !== undefined) setProfilesNote(result.remediation);
          return;
        }
        setProfiles(result.profiles);
        setProfilesNote(undefined);
        const ready = result.profiles.filter((candidate) => candidate.state === "ready");
        if (ready.length > 1) {
          setActiveProfileFilter("__all__");
        } else if (ready.length === 1 && ready[0] !== undefined) {
          setActiveProfileFilter(profileKey(ready[0]));
        }
      })
      .catch(() => {
        // Profile listing is an enhancement over the active github.com account;
        // fallback cleanly to default active profile when unavailable.
      });
    return () => {
      mounted = false;
    };
  }, [props.client]);

  const readyProfiles = useMemo(
    () => profiles.filter((candidate) => candidate.state === "ready"),
    [profiles],
  );
  const blockedProfiles = useMemo(
    () => profiles.filter((candidate) => candidate.state !== "ready"),
    [profiles],
  );
  const showProfileBar =
    profiles.length > 1 ||
    profiles.some((candidate) => candidate.host !== "github.com") ||
    blockedProfiles.length > 0 ||
    profilesNote !== undefined;
  const allowedHosts = useMemo(() => {
    const hosts = new Set<string>(["github.com"]);
    for (const candidate of readyProfiles) hosts.add(candidate.host.toLowerCase());
    return [...hosts];
  }, [readyProfiles]);
  const selectedProfileRef: GithubProfileRef | undefined = useMemo(() => {
    if (activeProfileFilter === "__default__" || activeProfileFilter === "__all__") {
      return undefined;
    }
    const found = readyProfiles.find((candidate) => profileKey(candidate) === activeProfileFilter);
    return found === undefined ? undefined : { host: found.host, login: found.login };
  }, [activeProfileFilter, readyProfiles]);
  const allReadyProfileList: ReadonlyArray<GithubProfileRef> = useMemo(
    () => readyProfiles.map((candidate) => ({ host: candidate.host, login: candidate.login })),
    [readyProfiles],
  );
  const allReadyProfileRefs: ReadonlyArray<GithubProfileRef> | undefined = useMemo(() => {
    if (activeProfileFilter !== "__all__" || readyProfiles.length <= 1) return undefined;
    return allReadyProfileList;
  }, [activeProfileFilter, allReadyProfileList, readyProfiles.length]);

  const selectedKeys = useMemo(() => new Set(queue.map((item) => item.key)), [queue]);
  const effectiveDefaultDestId = useHostManagedFolder ? undefined : defaultDestinationId;
  const folderCollisions = useMemo(
    () => detectBatchFolderCollisions(queue, effectiveDefaultDestId),
    [effectiveDefaultDestId, queue],
  );

  // Poll bounded, redacted progress while a single confirmed clone runs.
  const runningRequestId = phase.kind === "running" ? phase.operation.requestId : undefined;
  useEffect(() => {
    if (runningRequestId === undefined) return;
    const interval = setInterval(() => {
      void cloneClient
        .listOperations()
        .then((list) => {
          const entry = list.operations.find(
            (candidate) => candidate.operation.requestId === runningRequestId,
          );
          if (entry === undefined) return;
          setPhase((current) => {
            if (current.kind !== "running") return current;
            const message = formatProgressMessage(entry.progress);
            return {
              kind: "running",
              operation: entry.operation,
              ...(message === undefined ? {} : { progressMessage: message }),
            };
          });
        })
        .catch(() => undefined);
    }, pollIntervalMs);
    return () => clearInterval(interval);
  }, [cloneClient, pollIntervalMs, runningRequestId]);

  // Poll bounded, redacted progress while any batch clone is actively running.
  const batchHasRunning =
    phase.kind === "batch-running" &&
    phase.entries.some((entry) => entry.status.kind === "running");
  useEffect(() => {
    if (!batchHasRunning) return;
    const interval = setInterval(() => {
      void cloneClient
        .listOperations()
        .then((list) => {
          const byId = new Map(list.operations.map((entry) => [entry.operation.requestId, entry]));
          setPhase((current) => {
            if (current.kind !== "batch-running") return current;
            let changed = false;
            const nextEntries = current.entries.map((entry) => {
              if (entry.status.kind !== "running") return entry;
              const live = byId.get(entry.operation.requestId);
              if (live === undefined) return entry;
              const message = formatProgressMessage(live.progress);
              if (message === entry.status.progressMessage) return entry;
              changed = true;
              return {
                ...entry,
                operation: live.operation,
                status: {
                  kind: "running" as const,
                  ...(message === undefined ? {} : { progressMessage: message }),
                },
              };
            });
            return changed ? { kind: "batch-running", entries: nextEntries } : current;
          });
        })
        .catch(() => undefined);
    }, pollIntervalMs);
    return () => clearInterval(interval);
  }, [batchHasRunning, cloneClient, pollIntervalMs]);

  // ── Queue mutation helpers ─────────────────────────────────────────────

  const toggleQueueRow = (row: GithubRepositoryRow) => {
    setBatchError(undefined);
    const key = repoSelectionKey(row);
    setQueue((current) => {
      if (current.some((item) => item.key === key)) {
        return current.filter((item) => item.key !== key);
      }
      if (current.length >= MAX_GITHUB_CLONE_BATCH_ITEMS) {
        setBatchError(
          `You can clone up to ${String(MAX_GITHUB_CLONE_BATCH_ITEMS)} repositories in one batch.`,
        );
        return current;
      }
      return [...current, { key, repository: row, folderName: row.name }];
    });
  };

  const selectManyRows = (rows: ReadonlyArray<GithubRepositoryRow>) => {
    setBatchError(undefined);
    setQueue((current) => {
      const next = [...current];
      const existing = new Set(current.map((item) => item.key));
      let hitLimit = false;
      for (const row of rows) {
        const key = repoSelectionKey(row);
        if (existing.has(key)) continue;
        if (next.length >= MAX_GITHUB_CLONE_BATCH_ITEMS) {
          hitLimit = true;
          break;
        }
        existing.add(key);
        next.push({ key, repository: row, folderName: row.name });
      }
      if (hitLimit) {
        setBatchError(
          `Selected up to the batch limit of ${String(MAX_GITHUB_CLONE_BATCH_ITEMS)} repositories.`,
        );
      }
      return next;
    });
  };

  const pickNamedFolder = async (target: "default" | string) => {
    if (chooseDestination === undefined || pickingFolderFor !== undefined) return;
    setPickingFolderFor(target);
    setBatchError(undefined);
    try {
      const choice = await chooseDestination();
      if (!aliveRef.current || choice === undefined) return;
      const id = crypto.randomUUID();
      const folder: NamedDestinationFolder = {
        id,
        receiptId: choice.receiptId,
        displayName: choice.displayName,
      };
      setDestinations((current) => {
        const stillReferenced = new Set<string>();
        if (target !== "default" && defaultDestinationId !== undefined) {
          stillReferenced.add(defaultDestinationId);
        }
        for (const item of queue) {
          if (item.key !== target && item.destinationId !== undefined) {
            stillReferenced.add(item.destinationId);
          }
        }
        return [
          ...current.filter((entry) => entry.spent !== true || stillReferenced.has(entry.id)),
          folder,
        ];
      });
      if (target === "default") {
        setDefaultDestinationId(id);
        setUseHostManagedFolder(false);
      } else {
        setQueue((current) =>
          current.map((item) => (item.key === target ? { ...item, destinationId: id } : item)),
        );
      }
    } catch {
      // Native picker or host folder browser cancelled or reported error in parent dialog.
    } finally {
      if (aliveRef.current) setPickingFolderFor(undefined);
    }
  };

  const applyDestinationToOwner = (owner: string, destinationId: string | undefined) => {
    setQueue((current) =>
      current.map((item) => {
        if (item.repository.owner !== owner) return item;
        if (destinationId === undefined) {
          const { destinationId: _removed, ...rest } = item;
          return rest;
        }
        return { ...item, destinationId };
      }),
    );
  };

  // ── Single-repository commands (preserved 1-click flow) ────────────────

  const requestClone = async (row: GithubRepositoryRow, chosen?: GithubCloneDestinationChoice) => {
    setPhase({ kind: "requesting" });
    const requestId = crypto.randomUUID();
    const rowProfile = profileOfRow(row);
    try {
      const response = await cloneClient.execute({
        kind: "request-clone",
        requestId,
        nodeId: row.nodeId,
        expectedOwner: row.owner,
        expectedName: row.name,
        ...(rowProfile === undefined ? {} : { profile: rowProfile }),
        ...(chosen === undefined
          ? {}
          : {
              destination: {
                parentReceiptId: decodeBindingReceiptId(chosen.receiptId),
                folderName: folderName.trim(),
              },
            }),
      });
      if (response.kind === "refused") {
        setPhase({
          kind: "refused",
          reason: response.reason,
          ...(response.remediation === undefined ? {} : { remediation: response.remediation }),
        });
        return;
      }
      if (response.kind !== "operation") {
        setPhase({ kind: "refused", reason: "unavailable" });
        return;
      }
      setPhase({ kind: "confirm", operation: response.operation });
    } catch (error) {
      setPhase({
        kind: "refused",
        reason: "unavailable",
        ...(error instanceof Error ? { remediation: error.message } : {}),
      });
    }
  };

  useEffect(() => {
    const initial = props.initialRepository;
    if (initial === undefined || chooseDestination !== undefined) return;
    const key = repoSelectionKey(initial);
    if (initialRequestedRef.current === key) return;
    initialRequestedRef.current = key;
    void requestClone(initial);
  }, [chooseDestination, props.initialRepository]);

  const runCreateProject = async (
    receipt: GithubCloneBindingReceipt,
    operation: GithubCloneOperation,
  ) => {
    setPhase({ kind: "creating-project", receipt, operation });
    try {
      const projectId = await createProject(operation.repository.name, receipt.receiptId);
      if (projectId === undefined) {
        setPhase({ kind: "project-failed", receipt, operation });
        return;
      }
      setPhase({ kind: "completed", projectName: operation.repository.name, addedProject: true });
      onProjectCreated?.(projectId, operation.repository.name);
    } catch {
      setPhase({ kind: "project-failed", receipt, operation });
    }
  };

  const confirm = async (operation: GithubCloneOperation) => {
    setPhase({ kind: "running", operation });
    try {
      const response = await cloneClient.execute(
        operation.mode === "clone"
          ? {
              kind: "confirm-clone",
              requestId: operation.requestId,
              nodeId: operation.repository.nodeId,
              confirmation: "confirm-github-managed-clone",
              destinationDigest: operation.destination.digest,
              ...(addAsCodeProjects ? {} : { issueBinding: false }),
            }
          : {
              kind: "attach-existing",
              requestId: operation.requestId,
              nodeId: operation.repository.nodeId,
              confirmation: "confirm-github-attach-existing",
              destinationDigest: operation.destination.digest,
              ...(addAsCodeProjects ? {} : { issueBinding: false }),
            },
      );
      if (response.kind === "refused") {
        setPhase({
          kind: "refused",
          reason: response.reason,
          ...(response.remediation === undefined ? {} : { remediation: response.remediation }),
        });
        return;
      }
      if (response.kind !== "operation") {
        setPhase({ kind: "refused", reason: "unavailable" });
        return;
      }
      const terminal = response.operation;
      if (terminal.state === "completed") {
        if (!addAsCodeProjects) {
          setPhase({
            kind: "completed",
            projectName: terminal.repository.name,
            addedProject: false,
          });
        } else if (response.binding !== undefined) {
          await runCreateProject(response.binding, terminal);
        } else {
          setPhase({ kind: "failed", operation: terminal });
        }
      } else if (terminal.state === "cancelled") {
        setPhase({ kind: "cancelled" });
      } else {
        setPhase({ kind: "failed", operation: terminal });
      }
    } catch (error) {
      setPhase({
        kind: "refused",
        reason: "unavailable",
        ...(error instanceof Error ? { remediation: error.message } : {}),
      });
    }
  };

  const cancel = async (operation: GithubCloneOperation) => {
    try {
      await cloneClient.execute({ kind: "cancel-clone", requestId: operation.requestId });
      setPhase({ kind: "cancelled" });
    } catch {
      // Leave running state honest until confirm resolves.
    }
  };

  const returnToDestination = () => {
    if (selection === undefined || chooseDestination === undefined) return;
    setDestination(undefined);
    setPhase({ kind: "destination", repository: selection });
  };

  const backFromConfirm = (operation: GithubCloneOperation) => {
    void cloneClient
      .execute({ kind: "cancel-clone", requestId: operation.requestId })
      .catch(() => undefined);
    if (chooseDestination === undefined) {
      setPhase({ kind: "pick" });
      return;
    }
    returnToDestination();
  };

  // ── Batch clone commands ───────────────────────────────────────────────

  const destinationsById = useMemo(
    () => new Map(destinations.map((folder) => [folder.id, folder])),
    [destinations],
  );

  const requestBatch = async () => {
    if (queue.length === 0) return;
    setBatchError(undefined);
    const items: Array<GithubCloneBatchItem> = [];
    const itemByRequestId = new Map<string, GithubBatchQueueItem>();
    const consumedIds = new Set<string>();

    for (const item of queue) {
      const requestId = crypto.randomUUID();
      const rowProfile = profileOfRow(item.repository);
      const effectiveDestId = item.destinationId ?? effectiveDefaultDestId;
      let destinationSpec: GithubCloneBatchItem["destination"];
      if (effectiveDestId !== undefined) {
        const folder = destinationsById.get(effectiveDestId);
        if (folder === undefined || folder.spent === true) {
          setBatchError(
            "One or more destination folders need to be chosen again before requesting the batch.",
          );
          return;
        }
        consumedIds.add(folder.id);
        destinationSpec = {
          parentReceiptId: decodeBindingReceiptId(folder.receiptId),
          folderName: item.folderName.trim(),
        };
      }
      itemByRequestId.set(requestId, item);
      items.push({
        requestId,
        nodeId: item.repository.nodeId,
        expectedOwner: item.repository.owner,
        expectedName: item.repository.name,
        ...(rowProfile === undefined ? {} : { profile: rowProfile }),
        ...(destinationSpec === undefined ? {} : { destination: destinationSpec }),
      });
    }

    setPhase({ kind: "batch-requesting", count: items.length });
    try {
      const response = await cloneClient.execute({
        kind: "request-clone-batch",
        items,
      });
      if (!aliveRef.current) return;
      if (response.kind === "refused") {
        setBatchError(response.remediation ?? REFUSAL_FALLBACKS[response.reason]);
        setPhase({ kind: "pick" });
        return;
      }
      if (response.kind !== "batch") {
        setBatchError("This computer returned an unexpected batch clone response.");
        setPhase({ kind: "pick" });
        return;
      }
      // Parent folder receipts are one-time use on the server; mark them spent
      // once a batch response returns so returning to edit asks for a fresh selection.
      if (consumedIds.size > 0) {
        setDestinations((current) =>
          current.map((folder) =>
            consumedIds.has(folder.id) ? { ...folder, spent: true } : folder,
          ),
        );
      }
      const entries: Array<BatchPreparedEntry> = [];
      for (const result of response.results) {
        const item = itemByRequestId.get(result.requestId);
        if (item === undefined) continue;
        if (result.outcome.kind === "operation") {
          entries.push({ kind: "ready", item, operation: result.outcome.operation });
        } else {
          entries.push({
            kind: "refused",
            item,
            reason: result.outcome.reason,
            ...(result.outcome.remediation === undefined
              ? {}
              : { remediation: result.outcome.remediation }),
          });
        }
      }
      setPhase({ kind: "batch-confirm", entries });
    } catch (error) {
      if (!aliveRef.current) return;
      setBatchError(
        error instanceof Error ? error.message : "Could not prepare the batch clone request.",
      );
      setPhase({ kind: "pick" });
    }
  };

  const backFromBatchConfirm = (entries: ReadonlyArray<BatchPreparedEntry>) => {
    for (const entry of entries) {
      if (entry.kind === "ready") {
        void cloneClient
          .execute({ kind: "cancel-clone", requestId: entry.operation.requestId })
          .catch(() => undefined);
      }
    }
    setPhase({ kind: "pick" });
  };

  const updateBatchEntry = (
    requestId: string,
    updater: (entry: BatchExecutionEntry) => BatchExecutionEntry,
  ) => {
    setPhase((current) => {
      if (current.kind !== "batch-running") return current;
      return {
        kind: "batch-running",
        entries: current.entries.map((entry) =>
          entry.operation.requestId === requestId ? updater(entry) : entry,
        ),
      };
    });
  };

  const bindBatchProject = async (
    requestId: string,
    projectName: string,
    receipt: GithubCloneBindingReceipt,
  ) => {
    updateBatchEntry(requestId, (entry) => ({
      ...entry,
      status: { kind: "creating-project", receipt },
    }));
    try {
      const projectId = await createProject(projectName, receipt.receiptId);
      if (!aliveRef.current) return;
      if (projectId === undefined) {
        updateBatchEntry(requestId, (entry) => ({
          ...entry,
          status: { kind: "project-failed", receipt },
        }));
        return;
      }
      updateBatchEntry(requestId, (entry) => ({
        ...entry,
        status: { kind: "completed", projectName },
      }));
      onProjectCreated?.(projectId, projectName, { bulk: true });
    } catch {
      if (!aliveRef.current) return;
      updateBatchEntry(requestId, (entry) => ({
        ...entry,
        status: { kind: "project-failed", receipt },
      }));
    }
  };

  const confirmBatch = async (prepared: ReadonlyArray<BatchPreparedEntry>) => {
    const readyEntries = prepared.filter(
      (entry): entry is Extract<BatchPreparedEntry, { kind: "ready" }> => entry.kind === "ready",
    );
    if (readyEntries.length === 0) return;
    cancelRemainingRef.current = false;
    cancelledRequestIdsRef.current.clear();

    const initialEntries: ReadonlyArray<BatchExecutionEntry> = readyEntries.map((entry) => ({
      item: entry.item,
      operation: entry.operation,
      status: { kind: "queued" },
    }));
    setPhase({ kind: "batch-running", entries: initialEntries });

    let nextIndex = 0;
    const workerCount = Math.min(BATCH_CLONE_CONCURRENCY, readyEntries.length);

    const runOne = async (entry: Extract<BatchPreparedEntry, { kind: "ready" }>) => {
      const requestId = entry.operation.requestId;
      if (
        !aliveRef.current ||
        cancelRemainingRef.current ||
        cancelledRequestIdsRef.current.has(requestId)
      ) {
        void cloneClient.execute({ kind: "cancel-clone", requestId }).catch(() => undefined);
        if (aliveRef.current) {
          updateBatchEntry(requestId, (current) => ({
            ...current,
            status: { kind: "cancelled" },
          }));
        }
        return;
      }
      updateBatchEntry(requestId, (current) => ({
        ...current,
        status: { kind: "running" },
      }));
      try {
        const response = await cloneClient.execute(
          entry.operation.mode === "clone"
            ? {
                kind: "confirm-clone",
                requestId,
                nodeId: entry.operation.repository.nodeId,
                confirmation: "confirm-github-managed-clone",
                destinationDigest: entry.operation.destination.digest,
                ...(addAsCodeProjects ? {} : { issueBinding: false }),
              }
            : {
                kind: "attach-existing",
                requestId,
                nodeId: entry.operation.repository.nodeId,
                confirmation: "confirm-github-attach-existing",
                destinationDigest: entry.operation.destination.digest,
                ...(addAsCodeProjects ? {} : { issueBinding: false }),
              },
        );
        if (!aliveRef.current) return;
        if (response.kind === "refused") {
          if (response.reason === "conflict" && cancelledRequestIdsRef.current.has(requestId)) {
            updateBatchEntry(requestId, (current) => ({
              ...current,
              status: { kind: "cancelled" },
            }));
            return;
          }
          updateBatchEntry(requestId, (current) => ({
            ...current,
            status: {
              kind: "failed",
              message: response.remediation ?? REFUSAL_FALLBACKS[response.reason],
            },
          }));
          return;
        }
        if (response.kind !== "operation") {
          updateBatchEntry(requestId, (current) => ({
            ...current,
            status: { kind: "failed", message: "Unexpected response from this computer." },
          }));
          return;
        }
        const terminal = response.operation;
        if (terminal.state === "cancelled") {
          updateBatchEntry(requestId, (current) => ({
            ...current,
            operation: terminal,
            status: { kind: "cancelled" },
          }));
          return;
        }
        if (terminal.state !== "completed") {
          updateBatchEntry(requestId, (current) => ({
            ...current,
            operation: terminal,
            status: {
              kind: "failed",
              message: terminal.failure?.remediation ?? "The managed clone did not complete.",
              ...(terminal.failure?.code === undefined ? {} : { code: terminal.failure.code }),
            },
          }));
          return;
        }
        if (!addAsCodeProjects) {
          updateBatchEntry(requestId, (current) => ({
            ...current,
            operation: terminal,
            status: { kind: "completed" },
          }));
          return;
        }
        if (response.binding === undefined) {
          updateBatchEntry(requestId, (current) => ({
            ...current,
            operation: terminal,
            status: {
              kind: "failed",
              message: "This computer did not issue a Project binding receipt.",
            },
          }));
          return;
        }
        const projectName = entry.item.folderName.trim() || terminal.repository.name;
        await bindBatchProject(requestId, projectName, response.binding);
      } catch (error) {
        if (!aliveRef.current) return;
        updateBatchEntry(requestId, (current) => ({
          ...current,
          status: {
            kind: "failed",
            message: error instanceof Error ? error.message : "The clone failed.",
          },
        }));
      }
    };

    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (true) {
          if (!aliveRef.current) return;
          const index = nextIndex;
          nextIndex += 1;
          const nextEntry = readyEntries[index];
          if (nextEntry === undefined) return;
          await runOne(nextEntry);
        }
      }),
    );
  };

  const cancelBatchItem = (requestId: string) => {
    cancelledRequestIdsRef.current.add(requestId);
    void cloneClient.execute({ kind: "cancel-clone", requestId }).catch(() => undefined);
    updateBatchEntry(requestId, (entry) =>
      entry.status.kind === "queued" ? { ...entry, status: { kind: "cancelled" } } : entry,
    );
  };

  const cancelRemainingBatch = (entries: ReadonlyArray<BatchExecutionEntry>) => {
    cancelRemainingRef.current = true;
    for (const entry of entries) {
      if (entry.status.kind === "queued" || entry.status.kind === "running") {
        cancelBatchItem(entry.operation.requestId);
      }
    }
  };

  // ── Render ─────────────────────────────────────────────────────────────

  const profileSwitcher = showProfileBar ? (
    <div className="github-profiles">
      {readyProfiles.length > 0 ? (
        <div aria-label="Connected Git profiles" className="github-profiles__list" role="group">
          {readyProfiles.length > 1 ? (
            <OctantButton
              aria-pressed={activeProfileFilter === "__all__"}
              className="github-profiles__pill"
              onClick={() => setActiveProfileFilter("__all__")}
              size="sm"
              type="button"
              variant={activeProfileFilter === "__all__" ? "secondary" : "ghost"}
            >
              All profiles ({String(readyProfiles.length)})
            </OctantButton>
          ) : null}
          {readyProfiles.map((candidate) => {
            const key = profileKey(candidate);
            const label =
              candidate.host === "github.com"
                ? candidate.login
                : `${candidate.login} · ${candidate.host}`;
            return (
              <OctantButton
                aria-pressed={activeProfileFilter === key}
                className="github-profiles__pill"
                key={key}
                onClick={() => setActiveProfileFilter(key)}
                size="sm"
                type="button"
                variant={activeProfileFilter === key ? "secondary" : "ghost"}
              >
                {label}
              </OctantButton>
            );
          })}
        </div>
      ) : null}
      {profilesNote === undefined ? null : <OctantAlert tone="warning">{profilesNote}</OctantAlert>}
      {blockedProfiles.length > 0 ? (
        <p className="github-onboarding__note">
          Unavailable profiles:{" "}
          {blockedProfiles
            .map((candidate) => {
              const name =
                candidate.host === "github.com"
                  ? candidate.login
                  : `${candidate.login} (${candidate.host})`;
              return `${name} — ${candidate.remediation ?? candidate.state}`;
            })
            .join("; ")}
        </p>
      ) : null}
    </div>
  ) : null;

  if (phase.kind === "pick") {
    const pickerElement = (
      <GitHubRepositoryPicker
        allowedHosts={allowedHosts}
        {...(allReadyProfileList.length > 0 ? { allProfiles: allReadyProfileList } : {})}
        client={props.client}
        multiSelect={bulkActive}
        onSelect={(row) => {
          setSelection(row);
          setDestination(undefined);
          if (chooseDestination === undefined) {
            void requestClone(row);
            return;
          }
          setFolderName(row.name);
          setPhase({ kind: "destination", repository: row });
        }}
        {...(allowBulk ? { onSelectMany: selectManyRows, onToggleSelect: toggleQueueRow } : {})}
        {...(allReadyProfileRefs === undefined ? {} : { profiles: allReadyProfileRefs })}
        {...(selectedProfileRef === undefined ? {} : { profile: selectedProfileRef })}
        {...(selection === undefined ? {} : { selectedNodeId: selection.nodeId })}
        selectedKeys={selectedKeys}
        showProfileMeta={activeProfileFilter === "__all__" || readyProfiles.length > 1}
      />
    );

    if (!bulkActive) {
      return (
        <div className="github-onboarding__body">
          <h2 className="github-onboarding__heading">Choose a GitHub repository</h2>
          {profileSwitcher}
          {pickerElement}
        </div>
      );
    }

    const defaultFolder =
      defaultDestinationId === undefined ? undefined : destinationsById.get(defaultDestinationId);
    const activeNamedFolders = destinations.filter((folder) => folder.spent !== true);
    const ownerCounts = new Map<string, number>();
    for (const item of queue) {
      ownerCounts.set(item.repository.owner, (ownerCounts.get(item.repository.owner) ?? 0) + 1);
    }

    const hasInvalidSubfolder = queue.some((item) => !isValidSubfolderName(item.folderName));
    const needsFolderChoice =
      chooseDestination !== undefined &&
      queue.some((item) => {
        if (item.destinationId !== undefined) {
          const overrideFolder = destinationsById.get(item.destinationId);
          return overrideFolder === undefined || overrideFolder.spent === true;
        }
        if (useHostManagedFolder) return false;
        if (defaultDestinationId === undefined) return true;
        const folder = destinationsById.get(defaultDestinationId);
        return folder === undefined || folder.spent === true;
      });
    const canReview =
      queue.length > 0 && folderCollisions.size === 0 && !hasInvalidSubfolder && !needsFolderChoice;

    return (
      <div className="github-onboarding__body github-bulk">
        {profileSwitcher}
        <div className="github-bulk__columns">
          <div className="github-bulk__picker">
            <h2 className="github-onboarding__heading">Select repositories</h2>
            {pickerElement}
          </div>
          <div className="github-bulk__queue">
            <div className="github-bulk__queue-head">
              <h2 className="github-onboarding__heading">Clone queue ({String(queue.length)})</h2>
              {queue.length === 0 ? null : (
                <OctantButton
                  onClick={() => {
                    setQueue([]);
                    setBatchError(undefined);
                  }}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  Clear
                </OctantButton>
              )}
            </div>

            {chooseDestination !== undefined ? (
              <div className="github-bulk__destination">
                <div className="github-bulk__destination-head">
                  <span className="project-dialog__field-label" id="github-bulk-parent-label">
                    Default destination folder
                  </span>
                  <OctantButton
                    onClick={() => setUseHostManagedFolder((value) => !value)}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    {useHostManagedFolder ? "Choose custom folder" : "Use default folder"}
                  </OctantButton>
                </div>
                {useHostManagedFolder ? (
                  <p className="github-onboarding__note">
                    Clones into {props.hostName}&apos;s default Repositories folder (
                    <code>&lt;host&gt;/&lt;owner&gt;/&lt;repo&gt;</code>). You can still assign a
                    custom folder per repository below.
                  </p>
                ) : (
                  <>
                    <OctantButton
                      aria-describedby="github-bulk-parent-label"
                      className="project-dialog__folder"
                      data-chosen={
                        defaultFolder === undefined || defaultFolder.spent === true
                          ? "false"
                          : "true"
                      }
                      disabled={pickingFolderFor !== undefined}
                      onClick={() => void pickNamedFolder("default")}
                      type="button"
                      variant="outline"
                    >
                      <FolderOpen aria-hidden="true" size={16} />
                      <span className="project-dialog__folder-name">
                        {defaultFolder !== undefined && defaultFolder.spent !== true
                          ? defaultFolder.displayName
                          : pickingFolderFor === "default"
                            ? "Waiting for the folder chooser…"
                            : "Choose a destination folder"}
                      </span>
                      {defaultFolder !== undefined && defaultFolder.spent !== true ? (
                        <span className="project-dialog__folder-change">Change</span>
                      ) : null}
                    </OctantButton>
                    {defaultFolder?.spent === true ? (
                      <p className="github-onboarding__note">
                        Previous folder selection was used. Choose the folder again to continue.
                      </p>
                    ) : null}
                  </>
                )}
              </div>
            ) : (
              <p className="github-onboarding__note">
                Each repository clones into its own subfolder under {props.hostName}&apos;s
                Repositories folder.
              </p>
            )}

            {batchError === undefined ? null : (
              <OctantAlert tone="warning">{batchError}</OctantAlert>
            )}

            {folderCollisions.size > 0 ? (
              <OctantAlert tone="warning">
                <div className="github-bulk__collision-alert">
                  <span>
                    Two or more selected repositories use the same subfolder name in the same
                    folder.
                  </span>
                  <OctantButton
                    onClick={() =>
                      setQueue((current) =>
                        resolveCollisionsWithOwnerPrefix(current, effectiveDefaultDestId),
                      )
                    }
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Use owner-name
                  </OctantButton>
                </div>
              </OctantAlert>
            ) : null}

            {queue.length === 0 ? (
              <p className="github-onboarding__note github-bulk__empty">
                Tick one or more repositories on the left. Each repository gets its own subfolder
                inside the chosen folder.
              </p>
            ) : (
              <ul aria-label="Selected repositories to clone" className="github-bulk__list">
                {queue.map((item) => {
                  const hasCollision = folderCollisions.has(item.key);
                  const invalidName = !isValidSubfolderName(item.folderName);
                  const itemDest =
                    item.destinationId === undefined
                      ? undefined
                      : destinationsById.get(item.destinationId);
                  const ownerGroupCount = ownerCounts.get(item.repository.owner) ?? 1;
                  const itemFolderSpent =
                    item.destinationId !== undefined &&
                    (itemDest === undefined || itemDest.spent === true);
                  const defaultFolderSpent =
                    item.destinationId === undefined &&
                    !useHostManagedFolder &&
                    defaultDestinationId !== undefined &&
                    (defaultFolder === undefined || defaultFolder.spent === true);
                  const targetLabel =
                    item.destinationId !== undefined
                      ? itemFolderSpent
                        ? "Choose folder again"
                        : (itemDest?.displayName ?? "Choose folder again")
                      : !useHostManagedFolder
                        ? defaultFolderSpent
                          ? "Choose default folder again"
                          : defaultFolder !== undefined
                            ? `Default (${defaultFolder.displayName})`
                            : "Choose folder"
                        : "Default Repositories folder";
                  return (
                    <li
                      className={
                        hasCollision || invalidName || itemFolderSpent || defaultFolderSpent
                          ? "github-bulk__item github-bulk__item--error"
                          : "github-bulk__item"
                      }
                      key={item.key}
                    >
                      <div className="github-bulk__item-head">
                        <span className="github-bulk__item-repo">
                          {item.repository.owner}/{item.repository.name}
                        </span>
                        {item.repository.host !== undefined &&
                        item.repository.host !== "github.com" ? (
                          <OctantBadge variant="secondary">{item.repository.host}</OctantBadge>
                        ) : null}
                        <OctantButton
                          aria-label={`Remove ${item.repository.owner}/${item.repository.name}`}
                          onClick={() =>
                            setQueue((current) =>
                              current.filter((candidate) => candidate.key !== item.key),
                            )
                          }
                          size="icon"
                          type="button"
                          variant="ghost"
                        >
                          <X aria-hidden="true" size={16} />
                        </OctantButton>
                      </div>
                      <div className="github-bulk__item-controls">
                        <OctantInput
                          aria-label={`Subfolder name for ${item.repository.owner}/${item.repository.name}`}
                          className="github-bulk__subfolder"
                          onChange={(event) => {
                            const nextName = event.target.value;
                            setQueue((current) =>
                              current.map((candidate) =>
                                candidate.key === item.key
                                  ? { ...candidate, folderName: nextName }
                                  : candidate,
                              ),
                            );
                          }}
                          placeholder={item.repository.name}
                          value={item.folderName}
                        />
                        {chooseDestination === undefined ? null : (
                          <div className="github-bulk__item-folders">
                            <OctantButton
                              disabled={pickingFolderFor !== undefined}
                              onClick={() => void pickNamedFolder(item.key)}
                              size="sm"
                              title={`Destination folder: ${targetLabel}`}
                              type="button"
                              variant="outline"
                            >
                              <FolderOpen aria-hidden="true" size={16} />
                              <span>{targetLabel}</span>
                            </OctantButton>
                            {activeNamedFolders
                              .filter(
                                (folder) =>
                                  folder.id !== item.destinationId &&
                                  folder.id !== defaultDestinationId,
                              )
                              .slice(0, 2)
                              .map((folder) => (
                                <OctantButton
                                  key={folder.id}
                                  onClick={() =>
                                    setQueue((current) =>
                                      current.map((candidate) =>
                                        candidate.key === item.key
                                          ? { ...candidate, destinationId: folder.id }
                                          : candidate,
                                      ),
                                    )
                                  }
                                  size="sm"
                                  type="button"
                                  variant="ghost"
                                >
                                  Use {folder.displayName}
                                </OctantButton>
                              ))}
                            {item.destinationId !== undefined ? (
                              <OctantButton
                                onClick={() =>
                                  setQueue((current) =>
                                    current.map((candidate) => {
                                      if (candidate.key !== item.key) return candidate;
                                      const { destinationId: _removed, ...rest } = candidate;
                                      return rest;
                                    }),
                                  )
                                }
                                size="sm"
                                type="button"
                                variant="ghost"
                              >
                                Reset
                              </OctantButton>
                            ) : null}
                            {item.destinationId !== undefined &&
                            itemDest !== undefined &&
                            itemDest.spent !== true &&
                            ownerGroupCount > 1 ? (
                              <OctantButton
                                onClick={() =>
                                  applyDestinationToOwner(item.repository.owner, item.destinationId)
                                }
                                size="sm"
                                type="button"
                                variant="ghost"
                              >
                                All {item.repository.owner} → {itemDest.displayName}
                              </OctantButton>
                            ) : null}
                          </div>
                        )}
                      </div>
                      {invalidName ? (
                        <p className="github-onboarding__note">
                          Use 1–100 letters, numbers, dots, underscores, or hyphens (no trailing dot
                          or .git).
                        </p>
                      ) : hasCollision ? (
                        <p className="github-onboarding__note">
                          Conflicts with another repository in the same destination folder.
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}

            <label className="project-dialog__git-init" htmlFor="github-bulk-add-projects">
              <OctantCheckbox
                checked={addAsCodeProjects}
                id="github-bulk-add-projects"
                onChange={(event) => setAddAsCodeProjects(event.target.checked)}
              />
              <span>Add cloned repositories as Code Projects</span>
            </label>

            <div className="github-onboarding__actions">
              <OctantButton
                disabled={!canReview}
                onClick={() => void requestBatch()}
                size="sm"
                type="button"
              >
                Review clone plan ({String(queue.length)})
              </OctantButton>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (phase.kind === "batch-requesting") {
    return (
      <div className="github-onboarding__body">
        <p role="status">
          Preparing {String(phase.count)} {phase.count === 1 ? "repository" : "repositories"} on{" "}
          {props.hostName}…
        </p>
      </div>
    );
  }

  if (phase.kind === "batch-confirm") {
    const readyEntries = phase.entries.filter((entry) => entry.kind === "ready");
    const refusedEntries = phase.entries.filter((entry) => entry.kind === "refused");
    const cloneCount = readyEntries.filter((entry) => entry.operation.mode === "clone").length;
    const attachCount = readyEntries.length - cloneCount;
    const primaryLabel =
      cloneCount > 0 && attachCount > 0
        ? `Clone ${String(cloneCount)} & attach ${String(attachCount)}`
        : attachCount > 0
          ? `Attach ${String(attachCount)} ${attachCount === 1 ? "checkout" : "checkouts"}`
          : `Clone ${String(cloneCount)} ${cloneCount === 1 ? "repository" : "repositories"}`;

    return (
      <div className="github-onboarding__body">
        <h2 className="github-onboarding__heading">
          Confirm cloning {String(readyEntries.length)}{" "}
          {readyEntries.length === 1 ? "repository" : "repositories"} on {props.hostName}
        </h2>
        <p className="github-onboarding__note">
          {addAsCodeProjects
            ? "Each verified repository will be added as an ordinary Code Project."
            : "Repositories will be cloned to disk only. No Code Projects will be created."}
        </p>
        {refusedEntries.length > 0 ? (
          <OctantAlert tone="warning">
            {String(refusedEntries.length)}{" "}
            {refusedEntries.length === 1 ? "repository cannot" : "repositories cannot"} be cloned
            and will be skipped.
          </OctantAlert>
        ) : null}
        <ul aria-label="Clone plan" className="github-bulk__plan">
          {phase.entries.map((entry) => (
            <li className="github-bulk__plan-row" key={entry.item.key}>
              <div className="github-bulk__plan-head">
                <span className="github-bulk__item-repo">
                  {entry.item.repository.owner}/{entry.item.repository.name}
                </span>
                {entry.kind === "ready" ? (
                  <OctantStatusChip tone="neutral">
                    {entry.operation.mode === "attach-existing" ? "Attach existing" : "Clone"}
                  </OctantStatusChip>
                ) : (
                  <OctantStatusChip tone="neutral">Skipped</OctantStatusChip>
                )}
              </div>
              {entry.kind === "ready" ? (
                <p className="github-bulk__plan-path">
                  {entry.operation.destination.destinationPath}
                </p>
              ) : (
                <p className="github-onboarding__note">
                  {entry.remediation ?? REFUSAL_FALLBACKS[entry.reason]}
                </p>
              )}
            </li>
          ))}
        </ul>
        <div className="github-onboarding__actions">
          <OctantButton
            disabled={readyEntries.length === 0}
            onClick={() => void confirmBatch(phase.entries)}
            size="sm"
            type="button"
          >
            {primaryLabel}
          </OctantButton>
          <OctantButton
            onClick={() => backFromBatchConfirm(phase.entries)}
            size="sm"
            type="button"
            variant="ghost"
          >
            Back
          </OctantButton>
        </div>
      </div>
    );
  }

  if (phase.kind === "batch-running") {
    const activeCount = phase.entries.filter(
      (entry) =>
        entry.status.kind === "queued" ||
        entry.status.kind === "running" ||
        entry.status.kind === "creating-project",
    ).length;
    const completedCount = phase.entries.filter(
      (entry) => entry.status.kind === "completed",
    ).length;
    const failedCount = phase.entries.filter(
      (entry) => entry.status.kind === "failed" || entry.status.kind === "project-failed",
    ).length;
    const cancelledCount = phase.entries.filter(
      (entry) => entry.status.kind === "cancelled",
    ).length;
    const settled = activeCount === 0;

    return (
      <div className="github-onboarding__body">
        <h2 className="github-onboarding__heading">
          {settled
            ? `Finished cloning (${String(completedCount)} of ${String(phase.entries.length)} succeeded)`
            : `Cloning ${String(phase.entries.length)} repositories…`}
        </h2>
        {settled ? (
          <p role="status">
            {completedCount > 0
              ? addAsCodeProjects
                ? `${String(completedCount)} ${completedCount === 1 ? "repository" : "repositories"} cloned and added as Code ${completedCount === 1 ? "Project" : "Projects"}.`
                : `${String(completedCount)} ${completedCount === 1 ? "repository" : "repositories"} cloned to disk.`
              : "No repositories were completed."}
            {failedCount > 0 ? ` ${String(failedCount)} failed.` : ""}
            {cancelledCount > 0 ? ` ${String(cancelledCount)} cancelled.` : ""}
          </p>
        ) : null}
        <ul aria-label="Clone progress" className="github-bulk__plan">
          {phase.entries.map((entry) => {
            const { status } = entry;
            const requestId = entry.operation.requestId;
            return (
              <li className="github-bulk__plan-row" key={requestId}>
                <div className="github-bulk__plan-head">
                  <span className="github-bulk__item-repo">
                    {entry.operation.repository.owner}/{entry.operation.repository.name}
                  </span>
                  <span className="github-bulk__status-text">
                    {describeBatchStatus(status, addAsCodeProjects)}
                  </span>
                </div>
                <p className="github-bulk__plan-path">
                  {entry.operation.destination.destinationPath}
                </p>
                {status.kind === "queued" || status.kind === "running" ? (
                  <div className="github-onboarding__actions">
                    <OctantButton
                      onClick={() => cancelBatchItem(requestId)}
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      Cancel
                    </OctantButton>
                  </div>
                ) : null}
                {status.kind === "project-failed" ? (
                  <div className="github-onboarding__actions">
                    <OctantButton
                      onClick={() =>
                        void bindBatchProject(
                          requestId,
                          entry.item.folderName.trim() || entry.operation.repository.name,
                          status.receipt,
                        )
                      }
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      Retry Project creation
                    </OctantButton>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
        <div className="github-onboarding__actions">
          {settled ? (
            <>
              <OctantButton onClick={props.onDone} size="sm" type="button">
                Done
              </OctantButton>
              <OctantButton
                onClick={() => {
                  setQueue([]);
                  setPhase({ kind: "pick" });
                }}
                size="sm"
                type="button"
                variant="secondary"
              >
                Clone more
              </OctantButton>
            </>
          ) : (
            <OctantButton
              onClick={() => cancelRemainingBatch(phase.entries)}
              size="sm"
              type="button"
              variant="secondary"
            >
              Cancel remaining
            </OctantButton>
          )}
        </div>
      </div>
    );
  }

  return (
    <SingleFlowBody
      addAsCodeProjects={allowDiskOnly ? addAsCodeProjects : true}
      allowDiskOnly={allowDiskOnly}
      hostName={props.hostName}
      phase={phase}
      destination={destination}
      folderName={folderName}
      {...(chooseDestination === undefined ? {} : { chooseDestination })}
      onAddAsCodeProjectsChange={setAddAsCodeProjects}
      onChooseDestination={(choice) => setDestination(choice)}
      onFolderNameChange={setFolderName}
      onContinueToRequest={() => {
        if (selection === undefined || destination === undefined) return;
        void requestClone(selection, destination);
      }}
      onConfirm={(operation) => void confirm(operation)}
      onCancelClone={(operation) => void cancel(operation)}
      onBackToPicker={() => setPhase({ kind: "pick" })}
      {...(chooseDestination !== undefined && selection !== undefined
        ? { onBackToDestination: returnToDestination }
        : {})}
      onBackFromConfirm={backFromConfirm}
      onRetryRequest={() => {
        if (selection !== undefined) void requestClone(selection);
      }}
      onRetryProjectCreation={(receipt, operation) => void runCreateProject(receipt, operation)}
      onDone={props.onDone}
    />
  );
}

interface SingleFlowBodyProps {
  readonly hostName: string;
  readonly phase: Exclude<
    FlowPhase,
    { kind: "pick" | "batch-requesting" | "batch-confirm" | "batch-running" }
  >;
  readonly destination: GithubCloneDestinationChoice | undefined;
  readonly folderName: string;
  readonly addAsCodeProjects: boolean;
  readonly allowDiskOnly: boolean;
  readonly chooseDestination?: () => Promise<GithubCloneDestinationChoice | undefined>;
  readonly onAddAsCodeProjectsChange: (value: boolean) => void;
  readonly onChooseDestination: (choice: GithubCloneDestinationChoice) => void;
  readonly onFolderNameChange: (name: string) => void;
  readonly onContinueToRequest: () => void;
  readonly onConfirm: (operation: GithubCloneOperation) => void;
  readonly onCancelClone: (operation: GithubCloneOperation) => void;
  readonly onBackToPicker: () => void;
  readonly onBackToDestination?: () => void;
  readonly onBackFromConfirm: (operation: GithubCloneOperation) => void;
  readonly onRetryRequest: () => void;
  readonly onRetryProjectCreation: (
    receipt: GithubCloneBindingReceipt,
    operation: GithubCloneOperation,
  ) => void;
  readonly onDone: () => void;
}

function SingleFlowBody(props: SingleFlowBodyProps) {
  const { phase } = props;
  switch (phase.kind) {
    case "destination":
      return props.chooseDestination === undefined ? null : (
        <DestinationStep
          chooseDestination={props.chooseDestination}
          destination={props.destination}
          folderName={props.folderName}
          hostName={props.hostName}
          onBack={props.onBackToPicker}
          onChoose={props.onChooseDestination}
          onContinue={props.onContinueToRequest}
          onFolderNameChange={props.onFolderNameChange}
          repository={phase.repository}
        />
      );
    case "requesting":
      return (
        <div className="github-onboarding__body">
          <p role="status">Preparing the managed clone…</p>
        </div>
      );
    case "confirm":
      return (
        <ConfirmationCard
          addAsCodeProjects={props.addAsCodeProjects}
          allowDiskOnly={props.allowDiskOnly}
          hostName={props.hostName}
          onAddAsCodeProjectsChange={props.onAddAsCodeProjectsChange}
          onBack={() => props.onBackFromConfirm(phase.operation)}
          onConfirm={() => props.onConfirm(phase.operation)}
          operation={phase.operation}
        />
      );
    case "running":
      return (
        <div className="github-onboarding__body">
          <p role="status">
            {phase.progressMessage ??
              `${PROGRESS_PHASE_LABELS[phase.operation.state] ?? "Working"}…`}
          </p>
          <div className="github-onboarding__actions">
            <OctantButton
              onClick={() => props.onCancelClone(phase.operation)}
              size="sm"
              type="button"
              variant="secondary"
            >
              Cancel clone
            </OctantButton>
          </div>
        </div>
      );
    case "refused":
      return (
        <div className="github-onboarding__body">
          <OctantAlert tone="warning">
            {phase.remediation ?? REFUSAL_FALLBACKS[phase.reason]}
          </OctantAlert>
          <div className="github-onboarding__actions">
            {props.onBackToDestination === undefined ? null : (
              <OctantButton
                onClick={props.onBackToDestination}
                size="sm"
                type="button"
                variant="secondary"
              >
                Change destination
              </OctantButton>
            )}
            <OctantButton
              onClick={props.onBackToPicker}
              size="sm"
              type="button"
              variant={props.onBackToDestination === undefined ? "secondary" : "ghost"}
            >
              Choose another repository
            </OctantButton>
          </div>
        </div>
      );
    case "failed":
      return (
        <div className="github-onboarding__body">
          <OctantAlert tone="warning">
            {phase.operation.failure?.remediation ?? "The managed clone did not complete."}
          </OctantAlert>
          <p className="github-onboarding__note">
            Failure code: {phase.operation.failure?.code ?? "unavailable"}. No partial checkout was
            attached; any staging remains quarantined on this computer.
          </p>
          <div className="github-onboarding__actions">
            {props.onBackToDestination === undefined ? (
              <OctantButton
                onClick={props.onRetryRequest}
                size="sm"
                type="button"
                variant="secondary"
              >
                Try again
              </OctantButton>
            ) : (
              <OctantButton
                onClick={props.onBackToDestination}
                size="sm"
                type="button"
                variant="secondary"
              >
                Change destination
              </OctantButton>
            )}
            <OctantButton onClick={props.onBackToPicker} size="sm" type="button" variant="ghost">
              Choose another repository
            </OctantButton>
          </div>
        </div>
      );
    case "cancelled":
      return (
        <div className="github-onboarding__body">
          <p role="status">The clone was cancelled. Nothing was attached.</p>
          <div className="github-onboarding__actions">
            {props.onBackToDestination === undefined ? (
              <OctantButton
                onClick={props.onRetryRequest}
                size="sm"
                type="button"
                variant="secondary"
              >
                Try again
              </OctantButton>
            ) : (
              <OctantButton
                onClick={props.onBackToDestination}
                size="sm"
                type="button"
                variant="secondary"
              >
                Change destination
              </OctantButton>
            )}
            <OctantButton onClick={props.onBackToPicker} size="sm" type="button" variant="ghost">
              Choose another repository
            </OctantButton>
          </div>
        </div>
      );
    case "creating-project":
      return (
        <div className="github-onboarding__body">
          <p role="status">Creating the Code Project…</p>
        </div>
      );
    case "project-failed":
      return (
        <div className="github-onboarding__body">
          <OctantAlert tone="warning">
            Project creation failed. The verified checkout remains on this computer and is never
            deleted; retry now or attach it again later.
          </OctantAlert>
          <div className="github-onboarding__actions">
            <OctantButton
              onClick={() => props.onRetryProjectCreation(phase.receipt, phase.operation)}
              size="sm"
              type="button"
              variant="secondary"
            >
              Retry Project creation
            </OctantButton>
          </div>
        </div>
      );
    case "completed":
      return (
        <div className="github-onboarding__body">
          <p role="status">
            {phase.addedProject
              ? `The Code Project is ready. “${phase.projectName}” is bound to the verified checkout.`
              : `“${phase.projectName}” was cloned to disk on ${props.hostName}.`}
          </p>
          <div className="github-onboarding__actions">
            <OctantButton onClick={props.onDone} size="sm" type="button" variant="secondary">
              Done
            </OctantButton>
          </div>
        </div>
      );
  }
}

function DestinationStep(props: {
  readonly hostName: string;
  readonly repository: GithubRepositoryRow;
  readonly destination: GithubCloneDestinationChoice | undefined;
  readonly folderName: string;
  readonly chooseDestination: () => Promise<GithubCloneDestinationChoice | undefined>;
  readonly onChoose: (choice: GithubCloneDestinationChoice) => void;
  readonly onFolderNameChange: (name: string) => void;
  readonly onContinue: () => void;
  readonly onBack: () => void;
}) {
  const [choosing, setChoosing] = useState(false);

  const choose = async () => {
    if (choosing) return;
    setChoosing(true);
    try {
      const choice = await props.chooseDestination();
      if (choice !== undefined) props.onChoose(choice);
    } catch {
      // Native picker dismissed or failed; keep the step idle.
    } finally {
      setChoosing(false);
    }
  };

  const valid = props.destination !== undefined && props.folderName.trim() !== "";
  return (
    <div className="github-onboarding__body">
      <h2 className="github-onboarding__heading">Where should it be cloned?</h2>
      <p className="github-onboarding__note">
        {props.repository.owner}/{props.repository.name} will be cloned into a folder you choose on{" "}
        {props.hostName}.
      </p>
      <p className="project-dialog__field-label" id="github-clone-parent-label">
        Clone into
      </p>
      <OctantButton
        aria-describedby="github-clone-parent-label"
        className="project-dialog__folder"
        data-chosen={props.destination === undefined ? "false" : "true"}
        disabled={choosing}
        onClick={() => void choose()}
        type="button"
        variant="outline"
      >
        <FolderOpen aria-hidden="true" size={16} />
        <span className="project-dialog__folder-name">
          {props.destination?.displayName ??
            (choosing ? "Waiting for the folder chooser…" : "Choose a folder")}
        </span>
        {props.destination === undefined ? null : (
          <span className="project-dialog__folder-change">Change</span>
        )}
      </OctantButton>
      <label className="project-dialog__field-label" htmlFor="github-clone-folder-name">
        Folder name
      </label>
      <OctantInput
        id="github-clone-folder-name"
        onChange={(event) => props.onFolderNameChange(event.target.value)}
        placeholder={props.repository.name}
        value={props.folderName}
      />
      <div className="github-onboarding__actions">
        <OctantButton disabled={!valid} onClick={props.onContinue} size="sm" type="button">
          Continue
        </OctantButton>
        <OctantButton onClick={props.onBack} size="sm" type="button" variant="ghost">
          Back
        </OctantButton>
      </div>
    </div>
  );
}

function ConfirmationCard(props: {
  readonly hostName: string;
  readonly operation: GithubCloneOperation;
  readonly addAsCodeProjects: boolean;
  readonly allowDiskOnly: boolean;
  readonly onAddAsCodeProjectsChange: (value: boolean) => void;
  readonly onConfirm: () => void;
  readonly onBack: () => void;
}) {
  const { operation } = props;
  const attach = operation.mode === "attach-existing";
  return (
    <div className="github-onboarding__body">
      <h2 className="github-onboarding__heading">
        {attach ? "Confirm attach" : "Confirm managed clone"}
      </h2>
      <dl className="github-onboarding__facts">
        <dt>Computer</dt>
        <dd>{props.hostName}</dd>
        <dt>Repository</dt>
        <dd>
          {operation.repository.owner}/{operation.repository.name}
        </dd>
        {operation.repository.host !== undefined && operation.repository.host !== "github.com" ? (
          <>
            <dt>GitHub domain</dt>
            <dd>{operation.repository.host}</dd>
          </>
        ) : null}
        <dt>Visibility</dt>
        <dd>{GITHUB_VISIBILITY_LABELS[operation.repository.visibility]}</dd>
        <dt>Default branch</dt>
        <dd>{operation.repository.defaultBranch ?? "Unknown"}</dd>
        <dt>Destination</dt>
        <dd>{operation.destination.destinationPath}</dd>
      </dl>
      <p className="github-onboarding__note">
        This operation requires the network, credential, and managed-repository-create approvals on{" "}
        {props.hostName}.
      </p>
      {attach ? (
        <p className="github-onboarding__note">
          A verified checkout of this repository already exists at the destination. Octant will
          attach it without cloning.
        </p>
      ) : (
        <p className="github-onboarding__note">
          Octant will create a managed folder at the destination. Nothing outside that folder is
          touched.
        </p>
      )}
      {props.allowDiskOnly ? (
        <label className="project-dialog__git-init" htmlFor="github-single-add-project">
          <OctantCheckbox
            checked={props.addAsCodeProjects}
            id="github-single-add-project"
            onChange={(event) => props.onAddAsCodeProjectsChange(event.target.checked)}
          />
          <span>Add as a Code Project</span>
        </label>
      ) : null}
      <div className="github-onboarding__actions">
        <OctantButton onClick={props.onConfirm} size="sm" type="button" variant="default">
          {attach ? "Attach existing checkout" : "Clone repository"}
        </OctantButton>
        <OctantButton onClick={props.onBack} size="sm" type="button" variant="ghost">
          Back
        </OctantButton>
      </div>
    </div>
  );
}

function profileOfRow(row: GithubRepositoryRow): GithubProfileRef | undefined {
  if (row.host === undefined || row.accountLogin === undefined) return undefined;
  return { host: row.host, login: row.accountLogin };
}

function formatProgressMessage(
  progress: { readonly phase: string; readonly message?: string | undefined } | undefined,
): string | undefined {
  if (progress === undefined) return undefined;
  const label = PROGRESS_PHASE_LABELS[progress.phase] ?? progress.phase;
  return `${label}…${progress.message === undefined ? "" : ` ${progress.message}`}`;
}

function describeBatchStatus(status: BatchExecutionStatus, addAsCodeProjects: boolean): string {
  switch (status.kind) {
    case "queued":
      return "Queued";
    case "running":
      return status.progressMessage ?? "Cloning…";
    case "creating-project":
      return "Adding Code Project…";
    case "completed":
      return addAsCodeProjects ? "Added as Code Project" : "Cloned to disk";
    case "project-failed":
      return "Cloned · Project failed";
    case "failed":
      return status.message;
    case "cancelled":
      return "Cancelled";
  }
}
