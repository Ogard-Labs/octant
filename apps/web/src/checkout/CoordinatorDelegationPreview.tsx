import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import {
  coordinatorProposalPlaceFacts,
  declineCoordinatorProposal,
  declineCoordinatorProposalBatch,
  editCoordinatorProposal,
  setCoordinatorProposalBatchHold,
  type CoordinatorProposalEntry,
  type CoordinatorProposalNotStartedWorker,
} from "@octant/client-runtime/coordinator-proposal-approval";
import type {
  CodePlannerWorkProposal,
  ProjectAccessLimit,
  ProjectSummary,
  ProviderExecutionPolicy,
  ProviderInstanceId,
  ProviderModelId,
  ThreadId,
  ThreadWithCheckout,
} from "@octant/contracts";
import type {
  CoordinatorAutomaticRoutingRecord,
  CoordinatorFallbackReview,
  CoordinatorRecordedSpend,
  CoordinatorWorkspaceGraphSnapshot,
} from "@octant/contracts/coordinator-delegation-graph";
import {
  accessLevelName,
  accessLevelReceiptName,
  formatUsdAmount,
  projectAccessLimitName,
  summarizeDelegationPlan,
  validateCoordinatorProposalConfig,
  WORKER_ROLE_NAMES,
  type PickerGroup,
} from "@octant/domain";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { coordinatorChoiceNote } from "../agents/coordinatorWorkers";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { OctantSelectField, type OctantSelectOption } from "../ui/base/OctantSelect";
import { useCoordinatorConversationNavigation } from "./coordinatorWorkersPanelStore";
import { approveAsProposed } from "./approveAsProposed";
import { readPlannerAttempt } from "./plannerProposalAttempt";
import { proposalDestination } from "./proposalDestination";

const MODEL_OPTION_DELIMITER = "::";

interface ModelCatalogOption {
  readonly key: string;
  readonly providerInstanceId: ProviderInstanceId;
  readonly providerKind: string;
  readonly providerLabel: string;
  readonly modelId: ProviderModelId;
  readonly modelName: string;
  readonly available: boolean;
  readonly unavailableReason?: string;
  readonly toolsVerified: boolean;
  readonly readsImages: boolean;
}

interface LocalDraftIssue {
  readonly accessValue?: string;
  readonly modelKey?: string;
  readonly message: string;
}

function modelChoiceKey(
  providerInstanceId: ProviderInstanceId | string,
  modelId: ProviderModelId | string,
): string {
  return `${String(providerInstanceId)}${MODEL_OPTION_DELIMITER}${String(modelId)}`;
}

function collectModelCatalog(
  groups: ReadonlyArray<PickerGroup>,
): ReadonlyArray<ModelCatalogOption> {
  const seen = new Set<string>();
  const items: ModelCatalogOption[] = [];
  for (const group of groups) {
    const providerLabel = group.instance.displayName || group.driverLabel;
    const providerAvailable = group.readiness === "ready" || group.readiness === "degraded";
    for (const section of group.sections) {
      for (const entry of section.models) {
        const key = modelChoiceKey(group.instance.id, entry.model.id);
        if (seen.has(key)) continue;
        seen.add(key);
        const unavailableReason =
          entry.unavailableReason ??
          (!providerAvailable
            ? (group.readinessReason ?? `${providerLabel} is unavailable.`)
            : undefined);
        items.push({
          key,
          providerInstanceId: group.instance.id,
          providerKind: group.instance.driverKind,
          providerLabel,
          modelId: entry.model.id,
          modelName: entry.model.displayName || String(entry.model.id),
          available: providerAvailable && entry.unavailableReason === undefined,
          ...(unavailableReason === undefined ? {} : { unavailableReason }),
          toolsVerified: entry.toolCapable,
          readsImages: entry.model.inputModalities?.includes("image") === true,
        });
      }
    }
  }
  return items;
}

/**
 * The access select chooses a level and nothing else. Strict is a separate
 * protection that a level never implies: a worker follows its own Project and
 * Settings for it, so a proposal carries none and a choice here sends none.
 */
function decodeAccessChoice(value: string): ProviderExecutionPolicy {
  return value === "auto-accept-edits" || value === "full-access" || value === "plan"
    ? value
    : "approval-gated";
}

function formatEarlierSpendLines(spend: CoordinatorRecordedSpend): ReadonlyArray<string> {
  const lines: string[] = [];
  if (spend.reportedUsd !== undefined && spend.reportedWorkerCount > 0) {
    lines.push(
      `Provider-reported: ${formatUsdAmount(spend.reportedUsd)} (${String(spend.reportedWorkerCount)} ${spend.reportedWorkerCount === 1 ? "worker" : "workers"})`,
    );
  }
  if (spend.apiEquivalentUsd !== undefined && spend.apiEquivalentWorkerCount > 0) {
    lines.push(
      `API-equivalent usage: ${formatUsdAmount(spend.apiEquivalentUsd)} (${String(spend.apiEquivalentWorkerCount)} ${spend.apiEquivalentWorkerCount === 1 ? "worker" : "workers"}${spend.pricingRevision === undefined ? "" : `, ${spend.pricingRevision}`})`,
    );
  }
  if (spend.unpricedWorkerCount > 0) {
    lines.push(
      `Unpriced earlier work: ${String(spend.unpricedWorkerCount)} ${spend.unpricedWorkerCount === 1 ? "worker" : "workers"} (unknown cost, not counted as $0)`,
    );
  }
  return lines;
}

function fixedLevelOf(
  options: CodePlannerWorkProposal["workerOptions"],
): Exclude<ProviderExecutionPolicy, "plan"> | undefined {
  if (options?.fixedWorkerLevel !== true) return undefined;
  const level = options.executionPolicy ?? "approval-gated";
  return level === "plan" ? undefined : level;
}

function accessSelectOptions(input: {
  readonly coordinatorLevel: ProviderExecutionPolicy;
  readonly fixedWorkerLevel?: Exclude<ProviderExecutionPolicy, "plan">;
  readonly projectAccessLimit?: ProjectAccessLimit;
  readonly originalProposedLevel?: ProviderExecutionPolicy;
}): ReadonlyArray<OctantSelectOption> {
  const options: OctantSelectOption[] = [
    { id: "approval-gated", label: accessLevelName("approval-gated") },
  ];
  const canAcceptEdits =
    input.fixedWorkerLevel === "auto-accept-edits" ||
    input.fixedWorkerLevel === "full-access" ||
    (input.coordinatorLevel !== "plan" &&
      input.coordinatorLevel !== "approval-gated" &&
      input.originalProposedLevel !== "plan" &&
      input.originalProposedLevel !== "approval-gated" &&
      input.projectAccessLimit !== "ask-first");
  if (canAcceptEdits) {
    options.push({ id: "auto-accept-edits", label: accessLevelName("auto-accept-edits") });
  }
  const canFullAccess =
    (input.fixedWorkerLevel === "full-access" ||
      (input.coordinatorLevel === "full-access" &&
        input.originalProposedLevel === "full-access")) &&
    input.projectAccessLimit === undefined;
  if (canFullAccess) {
    options.push({ id: "full-access", label: accessLevelName("full-access") });
  }
  if (input.fixedWorkerLevel === undefined) {
    // The read-only choice is the Plan level, under its own name.
    options.push({ id: "plan", label: accessLevelReceiptName("plan") });
  }
  return options;
}

function isSettledNodeStatus(
  status: CoordinatorWorkspaceGraphSnapshot["nodes"][number]["status"],
): boolean {
  return status === "settled";
}

export interface CoordinatorDelegationPreviewProps {
  readonly coordinatorThreadId: ThreadId;
  readonly coordinatorThread?: ThreadWithCheckout;
  readonly projectName: string;
  readonly projectRoot?: string;
  readonly projectAccessLimit?: ProjectAccessLimit;
  /** Every Project the window lists, to name where work for another one goes. */
  readonly projects?: ReadonlyArray<ProjectSummary>;
  readonly proposals: ReadonlyArray<CoordinatorProposalEntry>;
  /**
   * Approved proposals that wait in the queue. Their worker does not exist
   * yet, so a person can still decline them.
   */
  readonly queuedProposals?: ReadonlyArray<CoordinatorProposalEntry>;
  readonly providerGroups?: ReadonlyArray<PickerGroup>;
  readonly graphSnapshot?: CoordinatorWorkspaceGraphSnapshot;
  readonly threads?: ReadonlyArray<ThreadWithCheckout>;
  readonly disabled: boolean;
  readonly client: Pick<
    CheckoutThreadClient,
    | "execute"
    | "executePlannerProposal"
    | "putEvidence"
    | "executeOperation"
    | "executeCoordinatorFallback"
  >;
  readonly branchPrefix?: string;
  readonly onDecide: (
    action: () => Promise<{ readonly status: string; readonly message?: string }>,
  ) => void;
  readonly onBatchNotStarted: (workers: ReadonlyArray<CoordinatorProposalNotStartedWorker>) => void;
  readonly onReviewSingle?: (entry: CoordinatorProposalEntry) => void;
  readonly onOpenThread: (threadId: ThreadId) => void;
  readonly onRefreshGraph?: () => void;
  readonly defaultOpen?: boolean;
}

/**
 * Expandable Delegation preview for named coordinators and permanent Project
 * conversations. Inspecting or expanding this section is strictly read-only
 * and never launches a worker, creates a checkout, consumes a start, or calls
 * a model.
 */

export function CoordinatorDelegationPreview(props: CoordinatorDelegationPreviewProps) {
  const { proposals, graphSnapshot } = props;
  const blockReasonId = useId();
  const [draftIssues, setDraftIssues] = useState<Readonly<Record<string, LocalDraftIssue>>>({});
  const [fallbackBusyId, setFallbackBusyId] = useState<string>();
  const [fallbackNotice, setFallbackNotice] = useState<string>();
  // The worker to open where this window may not decide for its Project.
  const [decideInWorker, setDecideInWorker] = useState<ThreadId>();
  const [forcedOpen, setForcedOpen] = useState(false);
  const stackRef = useRef<HTMLDivElement>(null);
  const lastNavigationNonce = useRef(0);
  const navigation = useCoordinatorConversationNavigation(String(props.coordinatorThreadId));

  const catalog = useMemo(
    () => collectModelCatalog(props.providerGroups ?? []),
    [props.providerGroups],
  );
  const catalogByKey = useMemo(
    () => new Map(catalog.map((item) => [item.key, item] as const)),
    [catalog],
  );

  // Build title lookup and settled prerequisite set from recorded workers + sibling proposals.
  const { titleById, settledIds, completedEarlierCount } = useMemo(() => {
    const titles = new Map<string, string>();
    const settled = new Set<string>();
    let completed = 0;
    for (const thread of props.threads ?? []) {
      titles.set(String(thread.id), thread.title);
      if (thread.markedDoneAt !== undefined || thread.completedAt !== undefined) {
        settled.add(String(thread.id));
        if (String(thread.coordinatorThreadId) === String(props.coordinatorThreadId)) {
          completed += 1;
        }
      }
    }
    if (graphSnapshot !== undefined) {
      completed = 0;
      for (const node of graphSnapshot.nodes) {
        titles.set(node.assignmentId, node.title);
        if (node.threadId !== undefined) titles.set(String(node.threadId), node.title);
        if (node.proposalId !== undefined) titles.set(node.proposalId, node.title);
        if (isSettledNodeStatus(node.status)) {
          settled.add(node.assignmentId);
          if (node.threadId !== undefined) settled.add(String(node.threadId));
          if (node.proposalId !== undefined) settled.add(node.proposalId);
          completed += 1;
        } else if (node.status === "finished") {
          completed += 1;
        }
      }
    }
    for (const entry of proposals) {
      titles.set(String(entry.proposal.id), entry.proposal.title);
    }
    return { titleById: titles, settledIds: settled, completedEarlierCount: completed };
  }, [props.threads, props.coordinatorThreadId, graphSnapshot, proposals]);

  const pendingIdSet = useMemo(
    () => new Set(proposals.map((entry) => String(entry.proposal.id))),
    [proposals],
  );

  const coordinatorLevel = props.coordinatorThread?.executionPolicy ?? "approval-gated";
  const homeId = props.coordinatorThread?.projectId;
  const destinationOf = useCallback(
    (entry: CoordinatorProposalEntry) =>
      proposalDestination(
        entry,
        {
          projectId: homeId ?? entry.proposal.projectId,
          projectName: props.projectName,
          accessLimit: props.projectAccessLimit,
        },
        props.projects,
      ),
    [homeId, props.projectName, props.projectAccessLimit, props.projects],
  );
  const defaultBranchBase = props.coordinatorThread?.deliveryTarget.proposedBaseBranch;

  const analyzed = useMemo(() => {
    return proposals.map((entry) => {
      const id = String(entry.proposal.id);
      const options = entry.proposal.workerOptions;
      const destination = destinationOf(entry);
      const draftIssue = draftIssues[id];
      const providerInstanceId =
        options?.providerInstanceId ?? props.coordinatorThread?.providerInstanceId;
      const modelId = options?.modelId ?? props.coordinatorThread?.modelId;
      const currentModelKey =
        providerInstanceId !== undefined && modelId !== undefined
          ? modelChoiceKey(providerInstanceId, modelId)
          : undefined;
      const effectiveModelKey = draftIssue?.modelKey ?? currentModelKey;
      const catalogItem =
        effectiveModelKey === undefined ? undefined : catalogByKey.get(effectiveModelKey);
      const effectivePolicy = options?.executionPolicy ?? "approval-gated";
      const effectiveAccessValue: string = draftIssue?.accessValue ?? effectivePolicy;
      const chosenLevel = decodeAccessChoice(effectiveAccessValue);
      const fixedLevel = fixedLevelOf(options);

      const validation = validateCoordinatorProposalConfig({
        task: options?.task,
        executionPolicy: chosenLevel,
        coordinatorLevel,
        coordinatorMarked: false,
        fixedWorkerLevel: fixedLevel,
        projectAccessLimit: destination.accessLimit,
        ...(catalogItem === undefined
          ? {}
          : {
              candidate: {
                available: catalogItem.available,
                unavailableReason: catalogItem.unavailableReason,
                allowed: true,
                toolsVerified: catalogItem.toolsVerified,
                readsImages: catalogItem.readsImages,
                providerKind: catalogItem.providerKind,
              },
            }),
      });

      const blockedReason =
        entry.approvalBlocked ??
        draftIssue?.message ??
        (validation.valid ? undefined : validation.message);

      const afterIds = (options?.after ?? []).map(String);
      const hasUnsettledPrerequisites = afterIds.some(
        (depId) => pendingIdSet.has(depId) || !settledIds.has(depId),
      );

      return {
        entry,
        id,
        options,
        destination,
        fixedLevel,
        catalogItem,
        effectiveModelKey,
        effectiveAccessValue,
        chosenLevel,
        blockedReason,
        afterIds,
        hasUnsettledPrerequisites,
      };
    });
  }, [
    proposals,
    draftIssues,
    props.coordinatorThread,
    catalogByKey,
    coordinatorLevel,
    destinationOf,
    pendingIdSet,
    settledIds,
  ]);

  const planSummary = useMemo(
    () =>
      summarizeDelegationPlan(
        analyzed.map((item) => ({
          proposalId: item.id,
          held: item.entry.proposal.held !== undefined,
          hasUnsettledPrerequisites: item.hasUnsettledPrerequisites,
          ...(item.blockedReason === undefined ? {} : { blockedReason: item.blockedReason }),
        })),
      ),
    [analyzed],
  );

  const earlierSpendLines = useMemo(
    () => (graphSnapshot === undefined ? [] : formatEarlierSpendLines(graphSnapshot.earlierSpend)),
    [graphSnapshot],
  );

  const automaticRecords: ReadonlyArray<CoordinatorAutomaticRoutingRecord> =
    graphSnapshot?.automaticRecords ?? [];
  const fallbackReviews: ReadonlyArray<CoordinatorFallbackReview> =
    graphSnapshot?.fallbackReviews ?? [];
  const queuedOrBlockedNodes = useMemo(
    () =>
      (graphSnapshot?.nodes ?? []).filter(
        (node) => node.kind === "queued" && (node.status === "queued" || node.status === "blocked"),
      ),
    [graphSnapshot],
  );
  const queuedProposalById = useMemo(() => {
    const map = new Map<string, CoordinatorProposalEntry>();
    for (const entry of props.queuedProposals ?? []) map.set(String(entry.proposal.id), entry);
    return map;
  }, [props.queuedProposals]);
  const incomingPrereqsById = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const edge of graphSnapshot?.edges ?? []) {
      const list = map.get(edge.toId) ?? [];
      list.push(edge.fromId);
      map.set(edge.toId, list);
    }
    return map;
  }, [graphSnapshot]);
  const showPlanSection = proposals.length > 0 || queuedOrBlockedNodes.length > 0 || forcedOpen;

  useEffect(() => {
    const target = navigation.target;
    if (target === undefined || target.nonce === lastNavigationNonce.current) return;
    if ((target.kind === "plan" || target.kind === "proposal") && !forcedOpen) {
      setForcedOpen(true);
    }
    const root = stackRef.current;
    if (root === null) {
      // Wait for the next render once `forcedOpen` mounts the Delegation preview container.
      return;
    }
    const focusTarget = () => {
      if (target.kind === "plan" || target.kind === "proposal") {
        const details = root.querySelector<HTMLDetailsElement>(
          'section[aria-label="Delegation preview"] details',
        );
        if (details !== null) details.open = true;
      }
      let el: HTMLElement | null = null;
      if (target.kind === "proposal" && target.proposalId !== undefined) {
        el = root.querySelector<HTMLElement>(`[data-proposal-id="${target.proposalId}"]`);
      } else if (target.kind === "fallback") {
        el =
          root.querySelector<HTMLElement>(`[data-fallback-id="${target.fallbackId}"]`) ??
          root.querySelector<HTMLElement>('section[aria-label="Replacement model review"]');
      } else {
        el = root.querySelector<HTMLElement>('section[aria-label="Delegation preview"]');
      }
      if (
        el === null &&
        (target.kind === "plan" || target.kind === "proposal") &&
        !showPlanSection
      ) {
        return;
      }
      lastNavigationNonce.current = target.nonce;
      if (el !== null) {
        el.scrollIntoView?.({ block: "nearest" });
        el.focus?.({ preventScroll: true });
      }
      navigation.clear();
    };
    focusTarget();
  }, [
    navigation,
    forcedOpen,
    showPlanSection,
    proposals.length,
    queuedOrBlockedNodes.length,
    fallbackReviews.length,
  ]);

  if (!showPlanSection && automaticRecords.length === 0 && fallbackReviews.length === 0) {
    return null;
  }

  const batchEligible = proposals.filter((entry) => readPlannerAttempt(entry).status === "none");
  // A proposal that cannot be approved any more is only there to be declined.
  const holdable = batchEligible.filter((entry) => entry.approvalBlocked === undefined);
  const allHeld =
    holdable.length > 0 && holdable.every((entry) => entry.proposal.held !== undefined);
  const anyHeld = proposals.some((entry) => entry.proposal.held !== undefined);
  const canEdit = !props.disabled && props.client.executePlannerProposal !== undefined;

  const approveButtonLabel = (() => {
    const count = batchEligible.length;
    const noun = count === 1 ? "assignment" : "assignments";
    if (planSummary.startNowCount > 0 && planSummary.waitingOnPrerequisitesCount > 0) {
      return `Approve ${String(count)} ${noun} (${String(planSummary.startNowCount)} now, ${String(planSummary.waitingOnPrerequisitesCount)} queued)`;
    }
    return `Approve ${String(count)} ${noun}`;
  })();

  const approveDisabledReason = (() => {
    if (anyHeld) return "This plan is held for review. Resume the plan before approving.";
    if (planSummary.blockingReasons.length > 0) return planSummary.blockingReasons[0];
    if (props.coordinatorThread === undefined) return "Coordinator details are still loading.";
    return undefined;
  })();

  const readinessParts: string[] = [];
  if (planSummary.startNowCount > 0) {
    readinessParts.push(
      planSummary.startNowCount === 1
        ? "1 can start now"
        : `${String(planSummary.startNowCount)} can start in parallel now`,
    );
  }
  if (planSummary.waitingOnPrerequisitesCount > 0) {
    readinessParts.push(
      `${String(planSummary.waitingOnPrerequisitesCount)} ${planSummary.waitingOnPrerequisitesCount === 1 ? "waits" : "wait"} for prerequisites`,
    );
  }
  if (planSummary.heldCount > 0) {
    readinessParts.push(`${String(planSummary.heldCount)} held for review`);
  }
  if (planSummary.blockedCount > 0) {
    readinessParts.push(`${String(planSummary.blockedCount)} need attention before approval`);
  }

  function handleModelChange(entry: CoordinatorProposalEntry, nextKey: string): void {
    const id = String(entry.proposal.id);
    const chosen = catalogByKey.get(nextKey);
    if (chosen === undefined || props.client.executePlannerProposal === undefined) return;
    const executePlannerProposal = props.client.executePlannerProposal;
    props.onDecide(async () => {
      const result = await editCoordinatorProposal({
        port: { executePlannerProposal },
        entry,
        providerInstanceId: chosen.providerInstanceId,
        modelId: chosen.modelId,
      });
      if (result.status === "refused") {
        setDraftIssues((current) => ({
          ...current,
          [id]: {
            modelKey: nextKey,
            message: result.message,
          },
        }));
        return { status: "refused", message: result.message };
      }
      setDraftIssues((current) => {
        if (!(id in current)) return current;
        const { [id]: _removed, ...rest } = current;
        return rest;
      });
      props.onRefreshGraph?.();
      return { status: "confirmed", message: `Updated model to ${chosen.modelName}.` };
    });
  }

  function handleAccessChange(entry: CoordinatorProposalEntry, nextValue: string): void {
    const id = String(entry.proposal.id);
    const nextLevel = decodeAccessChoice(nextValue);
    const localValidation = validateCoordinatorProposalConfig({
      task: entry.proposal.workerOptions?.task,
      executionPolicy: nextLevel,
      coordinatorLevel,
      coordinatorMarked: false,
      fixedWorkerLevel: fixedLevelOf(entry.proposal.workerOptions),
      projectAccessLimit: destinationOf(entry).accessLimit,
    });
    if (!localValidation.valid) {
      setDraftIssues((current) => ({
        ...current,
        [id]: {
          accessValue: nextValue,
          message: localValidation.message,
        },
      }));
      if (props.client.executePlannerProposal !== undefined) {
        const executePlannerProposal = props.client.executePlannerProposal;
        props.onDecide(async () => {
          const result = await editCoordinatorProposal({
            port: { executePlannerProposal },
            entry,
            executionPolicy: nextLevel,
          });
          if (result.status === "refused") {
            setDraftIssues((current) => ({
              ...current,
              [id]: { accessValue: nextValue, message: result.message },
            }));
            return { status: "refused", message: result.message };
          }
          return { status: "refused", message: localValidation.message };
        });
      }
      return;
    }

    setDraftIssues((current) => {
      if (!(id in current)) return current;
      const { [id]: _removed, ...rest } = current;
      return rest;
    });
    if (props.client.executePlannerProposal === undefined) return;
    const executePlannerProposal = props.client.executePlannerProposal;
    props.onDecide(async () => {
      const result = await editCoordinatorProposal({
        port: { executePlannerProposal },
        entry,
        executionPolicy: nextLevel,
      });
      if (result.status === "refused") {
        setDraftIssues((current) => ({
          ...current,
          [id]: { accessValue: nextValue, message: result.message },
        }));
        return { status: "refused", message: result.message };
      }
      props.onRefreshGraph?.();
      return {
        status: "confirmed",
        message: `Updated access to ${accessLevelName(nextLevel)}.`,
      };
    });
  }

  function handleHoldToggle(): void {
    if (props.client.executePlannerProposal === undefined || holdable.length === 0) return;
    const executePlannerProposal = props.client.executePlannerProposal;
    const holdNext = !allHeld;
    // One already on hold keeps the reason it is held for.
    const changing = holdNext
      ? holdable.filter((entry) => entry.proposal.held === undefined)
      : holdable;
    props.onDecide(async () => {
      const outcome = await setCoordinatorProposalBatchHold({
        port: { executePlannerProposal },
        entries: changing,
        held: holdNext,
      });
      props.onRefreshGraph?.();
      if (outcome.failure !== undefined) {
        return {
          status: "refused",
          message: `${holdNext ? "Held" : "Resumed"} ${String(outcome.updated)} of ${String(changing.length)}: ${outcome.failure}`,
        };
      }
      return {
        status: "confirmed",
        message: holdNext
          ? "Plan held for review. No workers will start until you resume."
          : "Plan resumed and ready to approve.",
      };
    });
  }

  function handleApprovePlan(): void {
    if (
      props.client.executePlannerProposal === undefined ||
      props.coordinatorThread === undefined ||
      batchEligible.length === 0
    ) {
      return;
    }
    const coordinatorThread = props.coordinatorThread;
    props.onDecide(async () => {
      const { answer, notStarted } = await approveAsProposed({
        client: props.client,
        coordinator: coordinatorThread,
        entries: batchEligible,
        settledIds,
        branchPrefix: props.branchPrefix,
      });
      props.onBatchNotStarted(notStarted);
      props.onRefreshGraph?.();
      return answer;
    });
  }

  async function handleFallbackDecision(
    review: CoordinatorFallbackReview,
    decision: "approve" | "decline",
  ): Promise<void> {
    if (props.client.executeCoordinatorFallback === undefined) return;
    setFallbackBusyId(review.fallbackId);
    setFallbackNotice(undefined);
    setDecideInWorker(undefined);
    try {
      const outcome = await props.client.executeCoordinatorFallback(
        decision === "approve"
          ? {
              kind: "approve-first-turn-fallback",
              coordinatorThreadId: props.coordinatorThreadId,
              fallbackId: review.fallbackId,
              expectedVersion: review.version,
            }
          : {
              kind: "decline-first-turn-fallback",
              coordinatorThreadId: props.coordinatorThreadId,
              fallbackId: review.fallbackId,
              expectedVersion: review.version,
            },
      );
      if (outcome.status === "started") {
        setFallbackNotice(
          `Started replacement turn on ${outcome.review.proposedModelName} for ${outcome.review.workerTitle}.`,
        );
      } else if (outcome.status === "declined") {
        setFallbackNotice(`Declined replacement model for ${outcome.review.workerTitle}.`);
      } else {
        setFallbackNotice(outcome.message);
        if (outcome.status === "refused" && outcome.reason === "fallback-not-eligible") {
          setDecideInWorker(review.workerThreadId);
        }
      }
      props.onRefreshGraph?.();
    } catch (caught) {
      setFallbackNotice(
        caught instanceof Error ? caught.message : "Could not record replacement decision.",
      );
    } finally {
      setFallbackBusyId(undefined);
    }
  }

  const blockedQueuedCount = queuedOrBlockedNodes.filter(
    (node) => node.status === "blocked",
  ).length;
  const waitingQueuedCount = queuedOrBlockedNodes.length - blockedQueuedCount;
  const planTriggerTitle =
    proposals.length > 0
      ? `Delegation preview · ${String(proposals.length)} ${proposals.length === 1 ? "proposed assignment" : "proposed assignments"}`
      : queuedOrBlockedNodes.length > 0
        ? blockedQueuedCount > 0 && waitingQueuedCount > 0
          ? `Delegation preview · ${String(queuedOrBlockedNodes.length)} queued assignments (${String(blockedQueuedCount)} blocked)`
          : blockedQueuedCount > 0
            ? `Delegation preview · ${String(blockedQueuedCount)} blocked ${blockedQueuedCount === 1 ? "assignment" : "assignments"}`
            : `Delegation preview · ${String(queuedOrBlockedNodes.length)} queued ${queuedOrBlockedNodes.length === 1 ? "assignment" : "assignments"}`
        : "Delegation preview · Plan";
  const planTriggerMeta =
    proposals.length > 0
      ? readinessParts.join(" · ")
      : queuedOrBlockedNodes.length > 0
        ? blockedQueuedCount > 0
          ? "Queued plan needs prerequisite attention · 0 pending proposals"
          : "Queued plan waiting on prerequisites or worker capacity"
        : "No pending proposals or queued assignments";

  return (
    <div className="delegation-preview-stack" ref={stackRef}>
      {showPlanSection ? (
        <section
          aria-label="Delegation preview"
          className="delegation-preview"
          data-held={anyHeld ? "true" : undefined}
          tabIndex={-1}
        >
          <OctantCollapsible
            open={
              props.defaultOpen === true || forcedOpen || anyHeld || planSummary.blockedCount > 0
                ? true
                : undefined
            }
            summary={
              <span className="delegation-preview__summary">
                <span className="delegation-preview__title">{planTriggerTitle}</span>
                <span className="delegation-preview__summary-meta">{planTriggerMeta}</span>
              </span>
            }
            summaryClassName="delegation-preview__trigger"
          >
            <div className="delegation-preview__body">
              {completedEarlierCount > 0 || earlierSpendLines.length > 0 ? (
                <div aria-label="Earlier work and spend" className="delegation-preview__section">
                  <p className="delegation-preview__section-label">
                    {`Earlier work and spend${completedEarlierCount > 0 ? ` · ${String(completedEarlierCount)} completed ${completedEarlierCount === 1 ? "worker" : "workers"}` : ""}`}
                  </p>
                  {earlierSpendLines.length > 0 ? (
                    <p className="delegation-preview__meta">{earlierSpendLines.join(" · ")}</p>
                  ) : (
                    <p className="delegation-preview__meta">
                      Completed earlier work is tracked separately from the proposed assignments
                      below.
                    </p>
                  )}
                </div>
              ) : null}

              {proposals.length > 0 ? (
                <>
                  {anyHeld ? (
                    <OctantAlert layout="row" tone="neutral">
                      Plan held for review. No workers will start until you resume the plan.
                    </OctantAlert>
                  ) : null}

                  <ul aria-label="Proposed assignments" className="delegation-preview__list">
                    {analyzed.map((item) => {
                      const { entry, options } = item;
                      const attempt = readPlannerAttempt(entry);
                      const roleLabel =
                        options?.choice === undefined
                          ? undefined
                          : WORKER_ROLE_NAMES[options.choice.role];
                      const whyLabel =
                        options?.choice === undefined
                          ? undefined
                          : (options.choice.why ?? coordinatorChoiceNote(options.choice));
                      const branchBaseLabel =
                        options?.baseFromDependency === true
                          ? "Branches from prerequisite"
                          : `Base: ${options?.branchBase ?? defaultBranchBase ?? "default branch"}`;
                      const folderLabel = options?.destinationFolder ?? props.projectRoot;
                      const { destination } = item;
                      const prereqTitles = item.afterIds.map(
                        (depId) => titleById.get(depId) ?? depId,
                      );
                      const isHeld = entry.proposal.held !== undefined;
                      const stateLabel =
                        item.blockedReason !== undefined
                          ? "Blocked before approval"
                          : isHeld
                            ? "Held for review"
                            : item.hasUnsettledPrerequisites
                              ? "Waits for prerequisites"
                              : planSummary.startNowCount > 1
                                ? "Starts in parallel now"
                                : "Starts now";

                      const modelOptions: OctantSelectOption[] = catalog.map((candidate) => ({
                        id: candidate.key,
                        label: candidate.modelName,
                        group: candidate.providerLabel,
                        disabled: !candidate.available,
                        ...(candidate.unavailableReason === undefined
                          ? {}
                          : { disabledReason: candidate.unavailableReason }),
                      }));
                      if (
                        item.effectiveModelKey !== undefined &&
                        !modelOptions.some((opt) => opt.id === item.effectiveModelKey)
                      ) {
                        modelOptions.unshift({
                          id: item.effectiveModelKey,
                          label:
                            options?.modelName ??
                            (options?.modelId === undefined
                              ? "Selected model"
                              : String(options.modelId)),
                        });
                      }

                      const accessOptions = accessSelectOptions({
                        coordinatorLevel,
                        ...(item.fixedLevel === undefined
                          ? {}
                          : { fixedWorkerLevel: item.fixedLevel }),
                        ...(destination.accessLimit === undefined
                          ? {}
                          : { projectAccessLimit: destination.accessLimit }),
                        ...(options?.executionPolicy === undefined
                          ? {}
                          : { originalProposedLevel: options.executionPolicy }),
                      });

                      const rowEditable =
                        canEdit &&
                        attempt.status === "none" &&
                        !isHeld &&
                        entry.approvalBlocked === undefined;

                      return (
                        <li
                          className="delegation-preview__row"
                          data-blocked={item.blockedReason !== undefined ? "true" : undefined}
                          data-held={isHeld ? "true" : undefined}
                          data-proposal-id={item.id}
                          key={item.id}
                          tabIndex={-1}
                        >
                          <div className="delegation-preview__row-head">
                            <span className="delegation-preview__row-title">
                              {entry.proposal.title}
                            </span>
                            <span className="delegation-preview__row-state">
                              {[roleLabel, stateLabel].filter(Boolean).join(" · ")}
                            </span>
                          </div>

                          <p className="delegation-preview__meta">
                            {[
                              `Project: ${destination.name}`,
                              ...(destination.away
                                ? coordinatorProposalPlaceFacts(entry.proposal)
                                : [
                                    folderLabel === undefined
                                      ? undefined
                                      : `Folder: ${folderLabel}`,
                                    branchBaseLabel,
                                  ]),
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>

                          <p className="delegation-preview__meta">
                            {[
                              item.catalogItem !== undefined
                                ? `${item.catalogItem.providerLabel} · ${item.catalogItem.modelName}`
                                : (options?.modelName ??
                                  (options?.modelId === undefined
                                    ? "Coordinator default model"
                                    : String(options.modelId))),
                              whyLabel,
                              accessLevelName(item.chosenLevel),
                              item.fixedLevel === undefined
                                ? undefined
                                : `Fixed at ${accessLevelName(item.fixedLevel)}`,
                              destination.accessLimit === undefined
                                ? undefined
                                : `Project limit: ${projectAccessLimitName(destination.accessLimit)}`,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>

                          <p className="delegation-preview__meta">
                            {prereqTitles.length > 0
                              ? `Depends on: ${prereqTitles.join(", ")}`
                              : "No prerequisites"}
                          </p>

                          {rowEditable ? (
                            <div className="delegation-preview__editors">
                              {modelOptions.length > 0 ? (
                                <OctantSelectField
                                  aria-label={`Model for ${entry.proposal.title}`}
                                  disabled={!rowEditable}
                                  onValueChange={(next) => handleModelChange(entry, next)}
                                  options={modelOptions}
                                  value={item.effectiveModelKey ?? modelOptions[0]?.id ?? ""}
                                />
                              ) : null}
                              <OctantSelectField
                                aria-invalid={item.blockedReason !== undefined ? true : undefined}
                                aria-label={`Access for ${entry.proposal.title}`}
                                disabled={!rowEditable || item.fixedLevel !== undefined}
                                onValueChange={(next) => handleAccessChange(entry, next)}
                                options={accessOptions}
                                value={item.effectiveAccessValue}
                              />
                              {props.onReviewSingle === undefined ? null : (
                                <OctantButton
                                  disabled={props.disabled || attempt.status !== "none"}
                                  onClick={() => props.onReviewSingle?.(entry)}
                                  size="sm"
                                  type="button"
                                  variant="ghost"
                                >
                                  Review details
                                </OctantButton>
                              )}
                            </div>
                          ) : null}

                          {entry.proposal.held?.reason === undefined ? null : (
                            <p className="delegation-preview__meta">
                              {`On hold. ${entry.proposal.held.reason}`}
                            </p>
                          )}

                          {item.blockedReason === undefined ? null : (
                            <p className="delegation-preview__error" role="status">
                              {item.blockedReason}
                            </p>
                          )}
                        </li>
                      );
                    })}
                  </ul>

                  {approveDisabledReason === undefined ? null : (
                    <p className="delegation-preview__error" id={blockReasonId} role="status">
                      {approveDisabledReason}
                    </p>
                  )}

                  <div
                    aria-label="Delegation plan actions"
                    className="delegation-preview__actions"
                    role="group"
                  >
                    <OctantButton
                      aria-describedby={
                        approveDisabledReason === undefined ? undefined : blockReasonId
                      }
                      disabled={
                        props.disabled ||
                        !planSummary.canApproveAll ||
                        batchEligible.length === 0 ||
                        props.coordinatorThread === undefined ||
                        props.client.executePlannerProposal === undefined
                      }
                      focusableWhenDisabled
                      onClick={handleApprovePlan}
                      size="sm"
                      type="button"
                      variant="solid"
                    >
                      {approveButtonLabel}
                    </OctantButton>
                    <OctantButton
                      disabled={
                        props.disabled ||
                        holdable.length === 0 ||
                        props.client.executePlannerProposal === undefined
                      }
                      onClick={handleHoldToggle}
                      size="sm"
                      type="button"
                      variant="secondary"
                    >
                      {allHeld ? "Resume plan" : "Hold plan for review"}
                    </OctantButton>
                    {batchEligible.length >= 2 &&
                    props.client.executePlannerProposal !== undefined ? (
                      <OctantButton
                        disabled={props.disabled}
                        onClick={() => {
                          const executePlannerProposal = props.client.executePlannerProposal;
                          if (executePlannerProposal === undefined) return;
                          props.onDecide(async () => {
                            const outcome = await declineCoordinatorProposalBatch({
                              port: { executePlannerProposal },
                              entries: batchEligible,
                            });
                            props.onRefreshGraph?.();
                            return outcome.failure !== undefined
                              ? {
                                  status: "refused",
                                  message: `Declined ${String(outcome.declined)} of ${String(batchEligible.length)}: ${outcome.failure}`,
                                }
                              : { status: "declined" };
                          });
                        }}
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        Decline plan
                      </OctantButton>
                    ) : null}
                  </div>
                </>
              ) : null}

              {queuedOrBlockedNodes.length > 0 ? (
                <div className="delegation-preview__section">
                  <p className="delegation-preview__section-label">
                    {`Queued plan · ${String(queuedOrBlockedNodes.length)} ${queuedOrBlockedNodes.length === 1 ? "assignment" : "assignments"}`}
                  </p>
                  <ul
                    aria-label="Queued and blocked assignments"
                    className="delegation-preview__list"
                  >
                    {queuedOrBlockedNodes.map((node) => {
                      const restricted =
                        node.restricted === true || node.destination.restricted === true;
                      const prereqIds = Array.from(
                        new Set([
                          ...(node.waitingReason?.prerequisiteIds ?? []),
                          ...(incomingPrereqsById.get(node.assignmentId) ?? []),
                        ]),
                      );
                      const prereqTitles = prereqIds.map((depId) => titleById.get(depId) ?? depId);
                      const roleLabel =
                        node.role === undefined ? undefined : WORKER_ROLE_NAMES[node.role];
                      const stateLabel = node.status === "blocked" ? "Blocked" : "Queued";
                      const isArchivedPrereq = node.waitingReason?.kind === "prerequisite-archived";
                      const queuedEntry = queuedProposalById.get(
                        node.proposalId ?? node.assignmentId,
                      );
                      const executePlannerProposal = props.client.executePlannerProposal;
                      return (
                        <li
                          className="delegation-preview__row"
                          data-assignment-id={node.assignmentId}
                          data-blocked={node.status === "blocked" ? "true" : undefined}
                          key={node.assignmentId}
                          tabIndex={-1}
                        >
                          <div className="delegation-preview__row-head">
                            <span className="delegation-preview__row-title">{node.title}</span>
                            <span className="delegation-preview__row-state">
                              {[roleLabel, stateLabel].filter(Boolean).join(" · ")}
                            </span>
                          </div>
                          <p className="delegation-preview__meta">
                            {[
                              restricted
                                ? "Restricted destination"
                                : `Project: ${node.destination.projectName}`,
                              restricted || node.destination.branchBase === undefined
                                ? undefined
                                : `Base: ${node.destination.branchBase}`,
                              restricted
                                ? undefined
                                : [node.providerName, node.modelName].filter(Boolean).join(" · ") ||
                                  undefined,
                              restricted || node.accessLevel === undefined
                                ? undefined
                                : `${accessLevelName(node.accessLevel)}${node.strict === true ? " · Strict" : ""}`,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                          {prereqTitles.length > 0 ? (
                            <p className="delegation-preview__meta">
                              {isArchivedPrereq
                                ? `Archived prerequisite: ${prereqTitles.join(", ")}`
                                : `Prerequisites: ${prereqTitles.join(", ")}`}
                            </p>
                          ) : null}
                          {node.waitingReason === undefined ? null : (
                            <p
                              className={
                                node.status === "blocked"
                                  ? "delegation-preview__error"
                                  : "delegation-preview__meta"
                              }
                            >
                              {node.waitingReason.message}
                            </p>
                          )}
                          {isArchivedPrereq ? (
                            <p className="delegation-preview__meta">
                              Ask the coordinator in this conversation to revise dependencies or
                              replace this step.
                            </p>
                          ) : null}
                          {queuedEntry === undefined ||
                          executePlannerProposal === undefined ? null : (
                            <div className="delegation-preview__actions" role="group">
                              <OctantButton
                                aria-label={`Decline ${node.title}`}
                                disabled={props.disabled}
                                onClick={() => {
                                  props.onDecide(async () => {
                                    const outcome = await declineCoordinatorProposal({
                                      port: { executePlannerProposal },
                                      entry: queuedEntry,
                                    });
                                    props.onRefreshGraph?.();
                                    return outcome;
                                  });
                                }}
                                size="sm"
                                type="button"
                                variant="ghost"
                              >
                                Decline
                              </OctantButton>
                            </div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ) : null}

              {proposals.length === 0 && queuedOrBlockedNodes.length === 0 ? (
                <p className="delegation-preview__meta">
                  There are currently no pending proposals or queued assignments for this
                  coordinator.
                </p>
              ) : null}
            </div>
          </OctantCollapsible>
        </section>
      ) : null}

      {automaticRecords.length > 0 ? (
        <section
          aria-label="Automatic delegation record"
          className="delegation-preview"
          data-readonly="true"
        >
          <OctantCollapsible
            summary={
              <span className="delegation-preview__summary">
                <span className="delegation-preview__title">
                  {`Delegation record · ${String(automaticRecords.length)} started automatically`}
                </span>
                <span className="delegation-preview__summary-meta">
                  Read-only routing record · automatic starts continue without pausing
                </span>
              </span>
            }
            summaryClassName="delegation-preview__trigger"
          >
            <div className="delegation-preview__body">
              <ul aria-label="Recorded automatic starts" className="delegation-preview__list">
                {automaticRecords.map((record) => {
                  const prereqs = record.prerequisites.map(
                    (depId) => titleById.get(depId) ?? depId,
                  );
                  return (
                    <li className="delegation-preview__row" key={record.assignmentId}>
                      <div className="delegation-preview__row-head">
                        <span className="delegation-preview__row-title">{record.title}</span>
                        <span className="delegation-preview__row-state">
                          {[
                            record.role === undefined ? undefined : WORKER_ROLE_NAMES[record.role],
                            "Started automatically",
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </span>
                      </div>
                      <p className="delegation-preview__meta">
                        {[
                          record.restricted === true
                            ? "Restricted destination"
                            : `Project: ${record.destinationProjectName}`,
                          record.branchBase === undefined
                            ? undefined
                            : `Base: ${record.branchBase}`,
                          `${record.providerName} · ${record.modelName}`,
                          record.selectionReason,
                          `${accessLevelName(record.accessLevel)}${record.strict === true ? " · Strict" : ""}`,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      <p className="delegation-preview__meta">
                        {prereqs.length > 0
                          ? `Prerequisites: ${prereqs.join(", ")}`
                          : "Started without prerequisites"}
                      </p>
                      {record.restricted === true ? null : (
                        <div className="delegation-preview__actions">
                          <OctantButton
                            onClick={() => props.onOpenThread(record.workerThreadId)}
                            size="sm"
                            type="button"
                            variant="ghost"
                          >
                            Open worker
                          </OctantButton>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          </OctantCollapsible>
        </section>
      ) : null}

      {fallbackReviews.length > 0 ? (
        <section aria-label="Replacement model review" className="delegation-preview" tabIndex={-1}>
          <div className="delegation-preview__body">
            <p className="delegation-preview__section-label">First-turn replacement model review</p>
            {fallbackNotice === undefined ? null : (
              <p className="delegation-preview__meta" role="status">
                {fallbackNotice}
              </p>
            )}
            {decideInWorker === undefined ? null : (
              <div className="delegation-preview__actions">
                <OctantButton
                  onClick={() => props.onOpenThread(decideInWorker)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Open worker
                </OctantButton>
              </div>
            )}
            <ul aria-label="Replacement model proposals" className="delegation-preview__list">
              {fallbackReviews.map((review) => {
                const busy = fallbackBusyId === review.fallbackId;
                return (
                  <li
                    className="delegation-preview__row"
                    data-fallback-id={review.fallbackId}
                    key={review.fallbackId}
                    tabIndex={-1}
                  >
                    <div className="delegation-preview__row-head">
                      <span className="delegation-preview__row-title">{review.workerTitle}</span>
                      <span className="delegation-preview__row-state">
                        {review.status === "pending"
                          ? "Awaiting approval"
                          : review.status === "running"
                            ? "Fallback running"
                            : review.status === "completed"
                              ? "Fallback completed"
                              : review.status === "superseded"
                                ? "Ended"
                                : "Declined"}
                      </span>
                    </div>
                    <p className="delegation-preview__meta">
                      {`${review.failedModelName} unavailable → Proposed: ${review.proposedModelName}`}
                    </p>
                    <p className="delegation-preview__meta">{review.reasonForConsent}</p>
                    {/* What became of the offer: where the worker is now, or why
                        its turn did not run. A running one says so below. */}
                    {review.status === "running" || review.resultNote === undefined ? null : (
                      <p className="delegation-preview__meta">{review.resultNote}</p>
                    )}
                    {review.status === "pending" && review.requiresApproval ? (
                      <div className="delegation-preview__actions" role="group">
                        <OctantButton
                          disabled={busy || props.client.executeCoordinatorFallback === undefined}
                          onClick={() => void handleFallbackDecision(review, "approve")}
                          size="sm"
                          type="button"
                          variant="solid"
                        >
                          {`Approve ${review.proposedModelName}`}
                        </OctantButton>
                        <OctantButton
                          disabled={busy || props.client.executeCoordinatorFallback === undefined}
                          onClick={() => void handleFallbackDecision(review, "decline")}
                          size="sm"
                          type="button"
                          variant="ghost"
                        >
                          Decline
                        </OctantButton>
                      </div>
                    ) : review.status === "running" ? (
                      <div className="delegation-preview__actions">
                        <span className="delegation-preview__meta">
                          {`Replacement turn is already running on ${review.proposedModelName}.`}
                        </span>
                        <OctantButton
                          onClick={() => props.onOpenThread(review.workerThreadId)}
                          size="sm"
                          type="button"
                          variant="ghost"
                        >
                          Open worker
                        </OctantButton>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </div>
        </section>
      ) : null}
    </div>
  );
}

/** Whether any pending coordinator proposal is held or carries a choice the host would refuse. */
export function hasBlockedOrHeldProposal(
  proposals: ReadonlyArray<CoordinatorProposalEntry>,
  coordinatorLevel: ProviderExecutionPolicy,
  accessLimitOf: (entry: CoordinatorProposalEntry) => ProjectAccessLimit | undefined,
): boolean {
  return proposals.some((entry) => {
    if (entry.proposal.held !== undefined || entry.approvalBlocked !== undefined) return true;
    const options = entry.proposal.workerOptions;
    const validation = validateCoordinatorProposalConfig({
      task: options?.task,
      executionPolicy: options?.executionPolicy ?? "approval-gated",
      coordinatorLevel,
      coordinatorMarked: false,
      fixedWorkerLevel: fixedLevelOf(options),
      projectAccessLimit: accessLimitOf(entry),
    });
    return !validation.valid;
  });
}

export type { CodePlannerWorkProposal };
