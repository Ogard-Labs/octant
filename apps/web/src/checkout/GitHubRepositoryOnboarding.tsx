import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import "../styles/project-folder-fields.css";
import "./github-onboarding.css";
import { FolderOpen, X } from "../ui/icons";
import type { GithubClient } from "@octant/client-runtime/github-client";
import type { GithubCloneClient } from "@octant/client-runtime/github-clone-client";
import { MAX_GITHUB_CLONE_BATCH_ITEMS } from "@octant/contracts/github-clone";
import type {
  GithubCloneBatchItem,
  GithubCloneBindingReceipt,
  GithubCloneOperation,
  GithubCloneProgress,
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
import { OctantDialogFooter } from "../ui/base/OctantDialogParts";
import { OctantFieldError } from "../ui/base/OctantField";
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
 * as checkout Projects. Every effect is server-confirmed: this control requests,
 * confirms with server-issued digests, renders polled progress, and turns
 * returned one-time binding receipts into checkout Projects when requested.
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
  /** Creates the ordinary checkout Project from the one-time binding receipt. */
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
  /** Allow cloning to disk without creating a checkout Project (default true). */
  readonly allowDiskOnly?: boolean;
  /** Notifies the hosting dialog whenever the wider bulk layout is active. */
  readonly onBulkActiveChange?: (active: boolean) => void;
  /**
   * Notifies the hosting dialog whether the step in view has a way back or
   * out among its own answers (the picker's Cancel, a step's Back), so the
   * dialog draws no close mark beside them.
   */
  readonly onPickingChange?: (picking: boolean) => void;
  /** Puts the keyboard in the repository search when the picker shows. */
  readonly focusSearch?: boolean;
  /** The repository search, for a dialog that gives it the first focus. */
  readonly searchRef?: RefObject<HTMLInputElement | null>;
  /** Opens GitHub's Settings page from the notice that GitHub is not connected. */
  readonly onOpenSettings?: () => void;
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
  | { readonly kind: "completed"; readonly addedProject: boolean }
  | { readonly kind: "cloned-without-project" }
  | { readonly kind: "failed"; readonly message: string; readonly code?: string }
  | { readonly kind: "cancelled" };

/** One repository of a batch the host runs, as this window last read it. */
interface BatchExecutionEntry {
  readonly operation: GithubCloneOperation;
  /** The Project name this window asked for; absent for a clone it found already running. */
  readonly projectName?: string;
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

const ACTIVE_BATCH_STATES: ReadonlySet<GithubCloneOperation["state"]> = new Set([
  "queued",
  "reserved",
  "cloning",
  "verifying",
  "attaching",
]);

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

  // Shared setting: add cloned repos as checkout Projects (checked by default).
  const [addAsCodeProjects, setAddAsCodeProjects] = useState(true);

  // Multi-repo bulk clone queue + target destination folders.
  const [queue, setQueue] = useState<ReadonlyArray<GithubBatchQueueItem>>([]);
  // The queue cards whose folder name the person has left: a name that only
  // stops short (a trailing dot) is said wrong once they leave it.
  const [leftNames, setLeftNames] = useState<ReadonlySet<string>>(() => new Set());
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
  const awaitingConfirmationIdsRef = useRef(new Set<string>());
  const aliveRef = useRef(true);
  const initialRequestedRef = useRef<string | undefined>(undefined);
  const reportedProjectIdsRef = useRef(new Set<string>());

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
      // Only repositories still waiting for the person's confirmation are
      // released. A confirmed batch belongs to the host now and keeps going.
      for (const requestId of awaitingConfirmationIdsRef.current) {
        void cloneClient.execute({ kind: "cancel-clone", requestId }).catch(() => undefined);
      }
      awaitingConfirmationIdsRef.current.clear();
    };
  }, [cloneClient]);

  useEffect(() => {
    onBulkActiveChange?.(bulkActive);
  }, [bulkActive, onBulkActiveChange]);

  const onPickingChange = props.onPickingChange;
  const picking =
    phase.kind === "pick" ||
    phase.kind === "destination" ||
    phase.kind === "confirm" ||
    phase.kind === "batch-confirm";
  useEffect(() => {
    onPickingChange?.(picking);
  }, [picking, onPickingChange]);

  // A queue card's folder-name error comes into view with it, under the field
  // being typed in, rather than standing below the queue's fold.
  useEffect(() => {
    const field = document.activeElement;
    if (!(field instanceof HTMLInputElement) || field.getAttribute("aria-invalid") !== "true") {
      return;
    }
    const error = document.getElementById(field.getAttribute("aria-describedby") ?? "");
    if (error !== null && typeof error.scrollIntoView === "function") {
      error.scrollIntoView({ block: "nearest" });
    }
  });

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
  // "This computer" opens a line; inside one it is written small.
  const hostInSentence = props.hostName === "This computer" ? "this computer" : props.hostName;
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

  // The host runs the batch; this window only reads where each repository is.
  const batchHasPending =
    phase.kind === "batch-running" &&
    phase.entries.some(
      (entry) => entry.status.kind === "queued" || entry.status.kind === "running",
    );
  useEffect(() => {
    if (!batchHasPending) return;
    const interval = setInterval(() => {
      void cloneClient
        .listOperations()
        .then((list) => {
          if (!aliveRef.current) return;
          const byId = new Map(list.operations.map((entry) => [entry.operation.requestId, entry]));
          setPhase((current) => {
            if (current.kind !== "batch-running") return current;
            let changed = false;
            const nextEntries = current.entries.map((entry) => {
              if (entry.status.kind !== "queued" && entry.status.kind !== "running") return entry;
              const live = byId.get(entry.operation.requestId);
              if (live === undefined) return entry;
              const status = batchStatusOf(live.operation, live.progress);
              if (
                live.operation.version === entry.operation.version &&
                sameBatchStatus(status, entry.status)
              ) {
                return entry;
              }
              changed = true;
              return { ...entry, operation: live.operation, status };
            });
            return changed ? { kind: "batch-running", entries: nextEntries } : current;
          });
        })
        .catch(() => undefined);
    }, pollIntervalMs);
    return () => clearInterval(interval);
  }, [batchHasPending, cloneClient, pollIntervalMs]);

  // A Project the host made is reported once, as the window used to report
  // the Projects it bound itself.
  useEffect(() => {
    if (phase.kind !== "batch-running") return;
    for (const entry of phase.entries) {
      const projectId = entry.operation.projectId;
      if (projectId === undefined || reportedProjectIdsRef.current.has(String(projectId))) continue;
      reportedProjectIdsRef.current.add(String(projectId));
      onProjectCreated?.(String(projectId), entry.projectName ?? entry.operation.repository.name, {
        bulk: true,
      });
    }
  }, [onProjectCreated, phase]);

  // Reopening Clone repositories while the host still works through an
  // earlier batch shows that batch instead of an empty picker.
  const reattachedRef = useRef(false);
  useEffect(() => {
    if (reattachedRef.current) return;
    reattachedRef.current = true;
    if (props.initialMode !== "bulk" || props.initialRepository !== undefined) return;
    void cloneClient
      .listOperations()
      .then((list) => {
        if (!aliveRef.current) return;
        const active = list.operations.filter((entry) =>
          ACTIVE_BATCH_STATES.has(entry.operation.state),
        );
        if (active.length === 0) return;
        setPhase((current) =>
          current.kind !== "pick"
            ? current
            : {
                kind: "batch-running",
                entries: active.map((entry) => ({
                  operation: entry.operation,
                  status: batchStatusOf(entry.operation, entry.progress),
                })),
              },
        );
      })
      .catch(() => undefined);
  }, [cloneClient, props.initialMode, props.initialRepository]);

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

  /**
   * A confirm that comes back refused, unreadable, or not at all may still
   * have queued part of the batch: the host starts what it queued before a
   * journal write failed, and a lost answer hides a batch it took whole. So
   * the window asks the host where each repository stands before calling any
   * of them failed. It follows the ones the host took, and releases the ones
   * still waiting for confirmation so they stop holding their repositories.
   */
  const settleUnansweredBatch = async (requestIds: ReadonlyArray<string>, message: string) => {
    const onHost = await cloneClient.listOperations().then(
      (list) => new Map(list.operations.map((entry) => [entry.operation.requestId, entry])),
      () => undefined,
    );
    if (!aliveRef.current) return;
    for (const requestId of requestIds) {
      if (onHost?.get(requestId)?.operation.state !== "awaiting-confirmation") continue;
      void cloneClient.execute({ kind: "cancel-clone", requestId }).catch(() => undefined);
    }
    setPhase((current) =>
      current.kind !== "batch-running"
        ? current
        : {
            kind: "batch-running",
            entries: current.entries.map((entry) => {
              if (entry.status.kind !== "queued") return entry;
              const taken = onHost?.get(entry.operation.requestId);
              return taken === undefined || taken.operation.state === "awaiting-confirmation"
                ? { ...entry, status: { kind: "failed", message } }
                : {
                    ...entry,
                    operation: taken.operation,
                    status: batchStatusOf(taken.operation, taken.progress),
                  };
            }),
          },
    );
  };

  /**
   * Hands the whole confirmed batch to the host in one command. The host
   * queues it, clones a few at a time, and makes each checkout a Code
   * Project itself; this window only follows along.
   */
  const confirmBatch = async (prepared: ReadonlyArray<BatchPreparedEntry>) => {
    const readyEntries = prepared.filter(
      (entry): entry is Extract<BatchPreparedEntry, { kind: "ready" }> => entry.kind === "ready",
    );
    if (readyEntries.length === 0) return;
    const items = readyEntries.map((entry) => ({
      requestId: entry.operation.requestId,
      nodeId: entry.operation.repository.nodeId,
      destinationDigest: entry.operation.destination.digest,
      mode: entry.operation.mode,
      projectName: entry.item.folderName.trim() || entry.operation.repository.name,
    }));
    setPhase({
      kind: "batch-running",
      entries: readyEntries.map((entry, index) => ({
        operation: entry.operation,
        projectName: items[index]?.projectName ?? entry.operation.repository.name,
        status: { kind: "queued" },
      })),
    });
    const requestIds = items.map((item) => item.requestId);
    try {
      const response = await cloneClient.execute({
        kind: "confirm-clone-batch",
        confirmation: "confirm-github-managed-clone-batch",
        items,
        ...(addAsCodeProjects ? {} : { addAsCodeProjects: false }),
      });
      if (!aliveRef.current) return;
      if (response.kind === "refused") {
        await settleUnansweredBatch(
          requestIds,
          response.remediation ?? REFUSAL_FALLBACKS[response.reason],
        );
        return;
      }
      if (response.kind !== "batch") {
        await settleUnansweredBatch(requestIds, "Unexpected response from this computer.");
        return;
      }
      for (const result of response.results) {
        const outcome = result.outcome;
        updateBatchEntry(result.requestId, (entry) =>
          outcome.kind === "operation"
            ? {
                ...entry,
                operation: outcome.operation,
                status: batchStatusOf(outcome.operation, undefined),
              }
            : {
                ...entry,
                status: {
                  kind: "failed",
                  message: outcome.remediation ?? REFUSAL_FALLBACKS[outcome.reason],
                },
              },
        );
      }
    } catch (error) {
      if (!aliveRef.current) return;
      await settleUnansweredBatch(
        requestIds,
        error instanceof Error ? error.message : "The clone failed.",
      );
    }
  };

  const cancelBatchItem = (requestId: string) => {
    void cloneClient
      .execute({ kind: "cancel-clone", requestId })
      .then((response) => {
        if (!aliveRef.current || response.kind !== "operation") return;
        const operation = response.operation;
        updateBatchEntry(requestId, (entry) => ({
          ...entry,
          operation,
          status: batchStatusOf(operation, response.progress),
        }));
      })
      .catch(() => undefined);
  };

  const cancelRemainingBatch = (entries: ReadonlyArray<BatchExecutionEntry>) => {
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
        {...(props.focusSearch === true ? { autoFocus: true } : {})}
        {...(props.searchRef === undefined ? {} : { searchRef: props.searchRef })}
        client={props.client}
        framedSearch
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
        // Picking one repository is rows that select one: the checkboxes and
        // Select visible belong to cloning several (Clone repositories).
        {...(bulkActive ? { onSelectMany: selectManyRows, onToggleSelect: toggleQueueRow } : {})}
        {...(allReadyProfileRefs === undefined ? {} : { profiles: allReadyProfileRefs })}
        {...(selectedProfileRef === undefined ? {} : { profile: selectedProfileRef })}
        {...(selection === undefined ? {} : { selectedNodeId: selection.nodeId })}
        selectedKeys={selectedKeys}
        showProfileMeta={activeProfileFilter === "__all__" || readyProfiles.length > 1}
        {...(props.onOpenSettings === undefined ? {} : { onOpenSettings: props.onOpenSettings })}
      />
    );

    if (!bulkActive) {
      // The same footer as the Folder side and Clone repositories: Cancel,
      // then Add Project, held until a repository is chosen. Choosing one
      // goes on to where it is cloned.
      return (
        <div className="github-onboarding__body">
          <h2 className="github-onboarding__heading">Choose a GitHub repository</h2>
          {profileSwitcher}
          {pickerElement}
          <OctantDialogFooter
            reason="Choose a repository first."
            reasonId="github-single-pick-reason"
          >
            <OctantButton onClick={props.onDone} type="button" variant="secondary">
              Cancel
            </OctantButton>
            <OctantButton aria-describedby="github-single-pick-reason" disabled type="button">
              Add Project
            </OctantButton>
          </OctantDialogFooter>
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
    // A name that is wrong comes before anything still missing: the footer
    // said "Choose a destination folder" while the card's name was the fault.
    const wrongName = queue.find(
      (item) => item.folderName.trim() !== "" && !isValidSubfolderName(item.folderName),
    );
    const unnamed = queue.find((item) => item.folderName.trim() === "");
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
    const reviewHeldReason = canReview
      ? undefined
      : queue.length === 0
        ? "Tick the repositories to clone."
        : wrongName !== undefined
          ? `Fix the folder name of ${wrongName.repository.owner}/${wrongName.repository.name}.`
          : folderCollisions.size > 0
            ? "Give each repository its own folder name to continue."
            : needsFolderChoice
              ? "Choose a destination folder to continue."
              : unnamed !== undefined
                ? `Give ${unnamed.repository.owner}/${unnamed.repository.name} a folder name.`
                : "Give each repository its own folder name to continue.";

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
                    type="button"
                    variant="secondary"
                  >
                    {useHostManagedFolder ? "Choose custom folder" : "Use default folder"}
                  </OctantButton>
                </div>
                {useHostManagedFolder ? (
                  <p className="github-onboarding__note">
                    Repositories go in the Repositories folder on {hostInSentence}, in one folder
                    for each owner. You can choose another folder for a repository below.
                  </p>
                ) : (
                  <>
                    <OctantButton
                      aria-describedby="github-bulk-parent-label"
                      className="project-dialog__folder oct-field rounded-lg"
                      data-chosen={
                        defaultFolder === undefined || defaultFolder.spent === true
                          ? "false"
                          : "true"
                      }
                      disabled={pickingFolderFor !== undefined}
                      onClick={() => void pickNamedFolder("default")}
                      type="button"
                      // Drawn as the shared field, not a button: it holds a value.
                      variant="bare"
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
                Repositories go in the Repositories folder on {hostInSentence}, in one folder for
                each owner.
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
                Nothing in the queue yet. Each repository gets its own subfolder inside the chosen
                folder.
              </p>
            ) : (
              <ul aria-label="Selected repositories to clone" className="github-bulk__list">
                {queue.map((item) => {
                  const hasCollision = folderCollisions.has(item.key);
                  // Said at once for a character a folder name can never hold,
                  // else once the person leaves the field; an empty name is
                  // missing, not wrong, and the footer asks for it.
                  const invalidName =
                    item.folderName.trim() !== "" &&
                    !isValidSubfolderName(item.folderName) &&
                    (leftNames.has(item.key) || /[^A-Za-z0-9_.-]/.test(item.folderName.trim()));
                  const nameErrorId = `github-bulk-name-error-${item.key}`;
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
                  const targetChosen =
                    item.destinationId !== undefined
                      ? !itemFolderSpent
                      : useHostManagedFolder ||
                        (defaultFolder !== undefined && !defaultFolderSpent);
                  return (
                    <li
                      className={
                        itemFolderSpent || defaultFolderSpent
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
                          aria-describedby={invalidName || hasCollision ? nameErrorId : undefined}
                          aria-invalid={invalidName || hasCollision ? true : undefined}
                          aria-label={`Subfolder name for ${item.repository.owner}/${item.repository.name}`}
                          className="github-bulk__subfolder"
                          onBlur={() => setLeftNames((current) => new Set(current).add(item.key))}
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
                        {invalidName ? (
                          <OctantFieldError id={nameErrorId}>
                            Use 1–100 letters, numbers, dots, underscores, or hyphens (no trailing
                            dot or .git).
                          </OctantFieldError>
                        ) : hasCollision ? (
                          <OctantFieldError id={nameErrorId}>
                            Another repository uses this name in the same folder.
                          </OctantFieldError>
                        ) : null}
                        {chooseDestination === undefined ? null : (
                          <div className="github-bulk__item-folders">
                            <OctantButton
                              className="project-dialog__folder github-bulk__item-folder oct-field rounded-lg"
                              data-chosen={targetChosen ? "true" : "false"}
                              disabled={pickingFolderFor !== undefined}
                              onClick={() => void pickNamedFolder(item.key)}
                              title={`Destination folder: ${targetLabel}`}
                              type="button"
                              // The same field as the default destination above:
                              // both choose a folder, so they share one look.
                              variant="bare"
                            >
                              <FolderOpen aria-hidden="true" size={16} />
                              <span className="project-dialog__folder-name">{targetLabel}</span>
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
              <span>Add cloned repositories as Projects</span>
            </label>
          </div>
        </div>
        {/* The dialog's way out stands in its footer, before the step, across
            both columns: under the queue alone it read as the queue's own.
            Why the step waits is said once, at the footer's leading edge. */}
        <OctantDialogFooter reason={reviewHeldReason} reasonId="github-bulk-review-hint">
          <OctantButton onClick={props.onDone} type="button" variant="secondary">
            Cancel
          </OctantButton>
          <OctantButton
            {...(reviewHeldReason === undefined
              ? {}
              : { "aria-describedby": "github-bulk-review-hint" })}
            disabled={!canReview}
            onClick={() => void requestBatch()}
            type="button"
          >
            Review clone plan ({String(queue.length)})
          </OctantButton>
        </OctantDialogFooter>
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
            ? "Each verified repository will be added as a Project."
            : "Repositories will be cloned to disk only. No Projects will be created."}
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
        <OctantDialogFooter
          reason={readyEntries.length === 0 ? "None of these can be cloned." : undefined}
          reasonId="github-batch-confirm-reason"
        >
          <OctantButton
            onClick={() => backFromBatchConfirm(phase.entries)}
            type="button"
            variant="secondary"
          >
            Back
          </OctantButton>
          <OctantButton
            aria-describedby={readyEntries.length === 0 ? "github-batch-confirm-reason" : undefined}
            disabled={readyEntries.length === 0}
            onClick={() => void confirmBatch(phase.entries)}
            type="button"
          >
            {primaryLabel}
          </OctantButton>
        </OctantDialogFooter>
      </div>
    );
  }

  if (phase.kind === "batch-running") {
    const activeCount = phase.entries.filter(
      (entry) => entry.status.kind === "queued" || entry.status.kind === "running",
    ).length;
    const completedCount = phase.entries.filter(
      (entry) =>
        entry.status.kind === "completed" || entry.status.kind === "cloned-without-project",
    ).length;
    const projectCount = phase.entries.filter(
      (entry) => entry.status.kind === "completed" && entry.status.addedProject,
    ).length;
    const withoutProjectCount = phase.entries.filter(
      (entry) => entry.status.kind === "cloned-without-project",
    ).length;
    const failedCount = phase.entries.filter((entry) => entry.status.kind === "failed").length;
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
              ? projectCount > 0
                ? `${String(completedCount)} ${completedCount === 1 ? "repository" : "repositories"} cloned, ${String(projectCount)} added as ${projectCount === 1 ? "Project" : "Projects"}.`
                : `${String(completedCount)} ${completedCount === 1 ? "repository" : "repositories"} cloned to disk.`
              : "No repositories were completed."}
            {withoutProjectCount > 0 && projectCount > 0
              ? ` ${String(withoutProjectCount)} could not be added as a Project; add its folder with Add Project.`
              : ""}
            {failedCount > 0 ? ` ${String(failedCount)} failed.` : ""}
            {cancelledCount > 0 ? ` ${String(cancelledCount)} cancelled.` : ""}
          </p>
        ) : (
          <p className="github-onboarding__hint">
            {props.hostName} keeps cloning if you close this. Open Clone repositories again to
            follow it.
          </p>
        )}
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
                  <span className="github-bulk__status-text">{describeBatchStatus(status)}</span>
                </div>
                <p className="github-bulk__plan-path">
                  {entry.operation.destination.destinationPath}
                </p>
                {status.kind === "queued" || status.kind === "running" ? (
                  <div className="github-onboarding__actions">
                    <OctantButton
                      onClick={() => cancelBatchItem(requestId)}
                      type="button"
                      variant="ghost"
                    >
                      Cancel
                    </OctantButton>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
        <OctantDialogFooter>
          {settled ? (
            <>
              <OctantButton
                onClick={() => {
                  setQueue([]);
                  setPhase({ kind: "pick" });
                }}
                type="button"
                variant="secondary"
              >
                Clone more
              </OctantButton>
              <OctantButton onClick={props.onDone} type="button">
                Done
              </OctantButton>
            </>
          ) : (
            <OctantButton
              onClick={() => cancelRemainingBatch(phase.entries)}
              type="button"
              variant="secondary"
            >
              Cancel remaining
            </OctantButton>
          )}
        </OctantDialogFooter>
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
          <OctantDialogFooter>
            <OctantButton
              onClick={() => props.onCancelClone(phase.operation)}
              type="button"
              variant="secondary"
            >
              Cancel clone
            </OctantButton>
          </OctantDialogFooter>
        </div>
      );
    case "refused":
      return (
        <div className="github-onboarding__body">
          <OctantAlert tone="warning">
            {phase.remediation ?? REFUSAL_FALLBACKS[phase.reason]}
          </OctantAlert>
          <OctantDialogFooter>
            <OctantButton
              onClick={props.onBackToPicker}
              type="button"
              variant={props.onBackToDestination === undefined ? "default" : "secondary"}
            >
              Choose another repository
            </OctantButton>
            {props.onBackToDestination === undefined ? null : (
              <OctantButton onClick={props.onBackToDestination} type="button">
                Change destination
              </OctantButton>
            )}
          </OctantDialogFooter>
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
          <OctantDialogFooter>
            <OctantButton onClick={props.onBackToPicker} type="button" variant="secondary">
              Choose another repository
            </OctantButton>
            {props.onBackToDestination === undefined ? (
              <OctantButton onClick={props.onRetryRequest} type="button">
                Try again
              </OctantButton>
            ) : (
              <OctantButton onClick={props.onBackToDestination} type="button">
                Change destination
              </OctantButton>
            )}
          </OctantDialogFooter>
        </div>
      );
    case "cancelled":
      return (
        <div className="github-onboarding__body">
          <p role="status">The clone was cancelled. Nothing was attached.</p>
          <OctantDialogFooter>
            <OctantButton onClick={props.onBackToPicker} type="button" variant="secondary">
              Choose another repository
            </OctantButton>
            {props.onBackToDestination === undefined ? (
              <OctantButton onClick={props.onRetryRequest} type="button">
                Try again
              </OctantButton>
            ) : (
              <OctantButton onClick={props.onBackToDestination} type="button">
                Change destination
              </OctantButton>
            )}
          </OctantDialogFooter>
        </div>
      );
    case "creating-project":
      return (
        <div className="github-onboarding__body">
          <p role="status">Creating the Project…</p>
        </div>
      );
    case "project-failed":
      return (
        <div className="github-onboarding__body">
          <OctantAlert tone="warning">
            Project creation failed. The verified checkout remains on this computer and is never
            deleted; retry now or attach it again later.
          </OctantAlert>
          <OctantDialogFooter>
            <OctantButton
              onClick={() => props.onRetryProjectCreation(phase.receipt, phase.operation)}
              type="button"
            >
              Retry Project creation
            </OctantButton>
          </OctantDialogFooter>
        </div>
      );
    case "completed":
      return (
        <div className="github-onboarding__body">
          <p role="status">
            {phase.addedProject
              ? `The Project is ready. “${phase.projectName}” is bound to the verified checkout.`
              : `“${phase.projectName}” was cloned to disk on ${props.hostName}.`}
          </p>
          <OctantDialogFooter>
            <OctantButton onClick={props.onDone} type="button">
              Done
            </OctantButton>
          </OctantDialogFooter>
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
  const heldReason =
    props.destination === undefined
      ? "Choose a folder to clone into."
      : props.folderName.trim() === ""
        ? "Give the new folder a name."
        : undefined;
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
        className="project-dialog__folder oct-field rounded-lg"
        data-chosen={props.destination === undefined ? "false" : "true"}
        disabled={choosing}
        onClick={() => void choose()}
        type="button"
        // Drawn as the shared field, not a button: it holds a value.
        variant="bare"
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
      <OctantDialogFooter reason={heldReason} reasonId="github-clone-destination-reason">
        <OctantButton onClick={props.onBack} type="button" variant="secondary">
          Back
        </OctantButton>
        <OctantButton
          {...(heldReason === undefined
            ? {}
            : { "aria-describedby": "github-clone-destination-reason" })}
          disabled={!valid}
          onClick={props.onContinue}
          type="button"
        >
          Continue
        </OctantButton>
      </OctantDialogFooter>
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
          <span>Add as a Project</span>
        </label>
      ) : null}
      <OctantDialogFooter>
        <OctantButton onClick={props.onBack} type="button" variant="secondary">
          Back
        </OctantButton>
        <OctantButton onClick={props.onConfirm} type="button">
          {attach ? "Attach existing checkout" : "Clone repository"}
        </OctantButton>
      </OctantDialogFooter>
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

function describeBatchStatus(status: BatchExecutionStatus): string {
  switch (status.kind) {
    case "queued":
      return "Queued";
    case "running":
      return status.progressMessage ?? "Cloning…";
    case "completed":
      return status.addedProject ? "Added as Project" : "Cloned to disk";
    case "cloned-without-project":
      return "Cloned · not added as a Project";
    case "failed":
      return status.message;
    case "cancelled":
      return "Cancelled";
  }
}

/** Where one repository of a host-run batch stands, from the host's own record. */
function batchStatusOf(
  operation: GithubCloneOperation,
  progress: GithubCloneProgress | undefined,
): BatchExecutionStatus {
  switch (operation.state) {
    case "awaiting-confirmation":
    case "queued":
      return { kind: "queued" };
    case "reserved":
    case "cloning":
    case "verifying":
    case "attaching": {
      const message = formatProgressMessage(progress);
      return { kind: "running", ...(message === undefined ? {} : { progressMessage: message }) };
    }
    case "completed":
      if (operation.projectId !== undefined) return { kind: "completed", addedProject: true };
      return operation.bindingIssued === true
        ? { kind: "cloned-without-project" }
        : { kind: "completed", addedProject: false };
    case "cancelled":
      return { kind: "cancelled" };
    case "failed":
      return {
        kind: "failed",
        message: operation.failure?.remediation ?? "The managed clone did not complete.",
        ...(operation.failure?.code === undefined ? {} : { code: operation.failure.code }),
      };
    case "recovery-required":
      return {
        kind: "failed",
        message: "This clone needs attention on that computer before it can be used.",
        code: "recovery-required",
      };
  }
}

function sameBatchStatus(left: BatchExecutionStatus, right: BatchExecutionStatus): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}
