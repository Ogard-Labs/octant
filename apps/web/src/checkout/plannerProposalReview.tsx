import type {
  CodePlannerView,
  PermissionMode,
  ProjectId,
  ProviderExecutionPolicy,
} from "@octant/contracts";
import { plannerDecisionRefusal } from "@octant/client-runtime/planner-decision-refusal";
import { useEffect, useRef, useState } from "react";
import { ACCESS_POSTURE_RANK } from "@octant/domain/checkout-thread-policy";
import { resolveWorktreeSettingsForProject } from "@octant/domain/code-worktree-cleanup-policy";
import {
  defaultPermissionModeFor,
  permissionModeOf,
  threadAccessOf,
} from "@octant/domain/guardrail-policy";
import { accessLevelName, isDraftSelectionSelectable } from "@octant/domain";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantDialog } from "../ui/base/OctantDialog";
import { PERMISSION_MODE_OPTIONS } from "./PermissionModePicker";
import { NewTaskDraftScopeContext } from "../composer/useNewTaskPrompt";
import type { CodeOverviewProps } from "./CodeOverview";
import { CheckoutComposerAdapter } from "./composer/CheckoutComposerAdapter";
import { useWorktreeRemoteFacts } from "./composer/useWorktreeRemoteFacts";
import { plannerReply, type PlannerProposalReview } from "./plannerProposalCreation";
import { AwayProposalReviewDialog } from "./AwayProposalReviewDialog";
import { readPlannerAttempt, settlePlannerAttempt } from "./plannerProposalAttempt";
import { proposalDestination } from "./proposalDestination";

/** The Project-scoped props a planner review needs, as the Project overview receives them. */
export type PlannerReviewProps = Extract<CodeOverviewProps, { readonly projectId: ProjectId }>;

/**
 * One Project's planner state as a window holds it: the last host read, kept
 * current by a poll, and the guard that lets one decision run at a time. The
 * Project overview's planner section and a coordinator thread's proposal
 * cards share it, so both keep the same stale, disconnected, and
 * uncertain-outcome rules.
 */
export interface PlannerState {
  readonly supported: boolean;
  readonly ready: boolean;
  readonly view: CodePlannerView | undefined;
  /** A view read from this host that no failure or reconnect has made stale. */
  readonly current: boolean;
  readonly failure: string | undefined;
  readonly busy: boolean;
  readonly notice: string | undefined;
  readonly refresh: () => void;
  /**
   * Sends one designation or decline through the versioned planner routes. The
   * notice says the reply's own message, or that the decision was recorded.
   */
  readonly mutate: (
    action: () => Promise<{ readonly status: string; readonly message?: string }>,
  ) => Promise<void>;
  /**
   * Runs one approval alone, then re-reads the host's planner state. Refuses
   * while another decision is in flight.
   */
  readonly exclusive: <T>(
    run: () => Promise<T>,
  ) => Promise<{ readonly status: "ran"; readonly value: T } | { readonly status: "refused" }>;
}

export function usePlannerState(props: {
  readonly controller: PlannerReviewProps["controller"];
  readonly projectId: ProjectId;
}): PlannerState {
  const { client } = props.controller;
  const ready = props.controller.status === "ready";
  const [state, setState] = useState<{
    readonly projectId: ProjectId;
    readonly client: typeof client;
    readonly view?: CodePlannerView;
    readonly failure?: string;
  }>();
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [notice, setNotice] = useState<{
    readonly text: string;
    /** For a recorded decision, the proposals that were open when it was made. */
    readonly decidedAmong?: ReadonlySet<string>;
  }>();
  const view =
    state?.client === client && String(state.projectId) === String(props.projectId)
      ? state.view
      : undefined;
  // A proposal that arrives later has no decision yet, so the word about an
  // earlier one does not stand above it.
  const decidedAmong = notice?.decidedAmong;
  const noticeStands =
    decidedAmong === undefined ||
    openProposalIds(view).every((proposalId) => decidedAmong.has(proposalId));
  const refresh = () => setRevision((value) => value + 1);

  useEffect(() => {
    if (!ready) {
      setState((previous) =>
        previous === undefined
          ? previous
          : {
              ...previous,
              failure: "Reconnect and refresh proposals before making a decision.",
            },
      );
      return;
    }
    if (client.readPlanner === undefined) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async () => {
      try {
        const pending = client.readPlanner?.(props.projectId);
        const next = pending === undefined ? undefined : await plannerReply(pending);
        if (!disposed && next !== undefined)
          for (const entry of next.proposals) settlePlannerAttempt(entry);
        if (!disposed)
          setState({
            projectId: props.projectId,
            client,
            ...(next === undefined ? {} : { view: next }),
          });
      } catch (error) {
        if (!disposed)
          setState((previous) => ({
            projectId: props.projectId,
            client,
            ...(previous?.client === client &&
            String(previous.projectId) === String(props.projectId) &&
            previous.view !== undefined
              ? { view: previous.view }
              : {}),
            failure:
              error instanceof Error
                ? error.message
                : "Proposals are unavailable. Refresh before making a decision.",
          }));
      }
      if (!disposed) timer = setTimeout(() => void read(), 5_000);
    };
    void read();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [client, props.projectId, ready, revision]);

  const markChecking = () =>
    setState((previous) =>
      previous === undefined
        ? previous
        : { ...previous, failure: "Checking the board survey and proposals…" },
    );

  return {
    supported: client.readPlanner !== undefined,
    ready,
    view,
    current: ready && view !== undefined && state?.failure === undefined,
    failure: state?.failure,
    busy,
    notice: noticeStands ? notice?.text : undefined,
    refresh,
    mutate: async (action) => {
      if (!(ready && view !== undefined && state?.failure === undefined) || inFlight.current)
        return;
      inFlight.current = true;
      setBusy(true);
      setNotice(undefined);
      try {
        const result = await plannerReply(action());
        setNotice(
          result.status === "refused"
            ? { text: result.message ?? "The decision was refused." }
            : {
                text: result.message ?? "Decision recorded.",
                decidedAmong: new Set(openProposalIds(view)),
              },
        );
      } catch (error) {
        setNotice({
          text:
            plannerDecisionRefusal(error) ??
            "The decision reply was lost. Refresh and inspect current proposals before trying again; nothing is retried automatically.",
        });
      } finally {
        inFlight.current = false;
        setBusy(false);
        markChecking();
        refresh();
      }
    },
    exclusive: async (run) => {
      if (inFlight.current) return { status: "refused" };
      inFlight.current = true;
      setBusy(true);
      try {
        return { status: "ran", value: await run() };
      } finally {
        inFlight.current = false;
        setBusy(false);
        refresh();
      }
    },
  };
}

function openProposalIds(view: CodePlannerView | undefined): ReadonlyArray<string> {
  return (view?.proposals ?? [])
    .filter((entry) => entry.proposal.status === "pending")
    .map((entry) => String(entry.proposal.id));
}

interface PlannerReviewDialogProps extends PlannerReviewProps {
  readonly planner: PlannerState;
  readonly review: PlannerProposalReview;
  readonly heading: string;
  readonly onClose: () => void;
  /** Approves work for another Project as the coordinator proposed it. */
  readonly onApproveAsProposed: (entry: PlannerProposalReview) => void;
}

/** The review of one proposal, in the coordinator's own Project or for another one. */
export function PlannerProposalReviewDialog(props: PlannerReviewDialogProps) {
  const { planner, review } = props;
  const { asProposed, name } = proposalDestination(review, props, props.projects);
  if (!asProposed) return <HomeProposalReviewDialog {...props} />;
  const entry = planner.view?.proposals.find(
    ({ proposal }) =>
      String(proposal.id) === String(review.proposal.id) && proposal.status === "pending",
  );
  return (
    <AwayProposalReviewDialog
      coordinator={props.controller.bootstrap?.threads.find(
        ({ id }) => String(id) === String(review.proposal.plannerThreadId),
      )}
      waitingFor={
        !planner.current
          ? "Refresh the proposals first. This window's list may be out of date."
          : planner.busy || props.creating === true
            ? "Another decision is being recorded. Wait for it to finish."
            : undefined
      }
      entry={entry}
      heading={props.heading}
      onApprove={props.onApproveAsProposed}
      onClose={props.onClose}
      projectName={name}
      providerGroups={props.providerGroups}
      reviewed={review}
      unresolved={readPlannerAttempt(entry ?? review).status !== "none"}
    />
  );
}

/**
 * The ordinary Code creation review for one planner proposal, with the
 * proposal's intent and Project fixed. Approving sends the proposal through
 * the window's creation path, which confirms it on the versioned planner
 * proposal route.
 */
function HomeProposalReviewDialog(props: PlannerReviewDialogProps) {
  const { planner, review } = props;
  const ready = props.controller.status === "ready";
  const { remoteFacts } = useWorktreeRemoteFacts({
    execute: props.controller.execute,
    projectId: props.projectId,
    enabled: ready,
  });
  const requested = review.proposal.workerOptions;
  const providerGroups = props.providerGroups ?? [];
  // A coordinator's proposal names the provider and model it asked for:
  // choose them once when the review opens, if this window can select them.
  // The person can still choose another before approving.
  const preselected = useRef<string>(undefined);
  const onSelectProvider = props.onSelectProvider;
  useEffect(() => {
    const proposalId = String(review.proposal.id);
    if (preselected.current === proposalId) return;
    if (requested?.providerInstanceId === undefined || requested.modelId === undefined) return;
    const selection = {
      providerInstanceId: requested.providerInstanceId,
      modelId: requested.modelId,
    };
    if (!isDraftSelectionSelectable(providerGroups, selection)) return;
    preselected.current = proposalId;
    onSelectProvider?.(selection);
  }, [review.proposal.id, requested, providerGroups, onSelectProvider]);
  const bootstrap = props.controller.bootstrap;
  if (bootstrap === undefined) return null;
  const current = planner.current;
  const projectWorktrees = resolveWorktreeSettingsForProject(
    bootstrap.settings.worktrees,
    props.projectId,
  );
  const disabled = !current || planner.busy || props.creating === true;
  const providerSelection =
    props.selectedProviderInstanceId !== undefined && props.selectedModelId !== undefined
      ? { providerInstanceId: props.selectedProviderInstanceId, modelId: props.selectedModelId }
      : undefined;
  const providerGroup = providerGroups.find(
    (group) => String(group.instance.id) === String(providerSelection?.providerInstanceId),
  );
  const providerReady =
    providerSelection !== undefined &&
    (providerGroup?.readiness === "ready" || providerGroup?.readiness === "degraded") &&
    isDraftSelectionSelectable(providerGroups, providerSelection);
  const reviewCurrent =
    planner.view?.proposals.some(
      (entry) =>
        String(entry.proposal.id) === String(review.proposal.id) &&
        entry.proposal.status === "pending" &&
        entry.proposalVersion === review.proposalVersion,
    ) === true;
  const reviewAttempt = readPlannerAttempt(
    planner.view?.proposals.find(
      (entry) => String(entry.proposal.id) === String(review.proposal.id),
    ) ?? review,
  );
  return (
    <OctantDialog
      label="Approve coordinator proposal"
      open
      onClose={() => {
        if (!planner.busy && !props.creating) props.onClose();
      }}
      className="code-project-planner__review"
    >
      <NewTaskDraftScopeContext.Provider value={`planner-proposal:${String(review.proposal.id)}`}>
        <CheckoutComposerAdapter
          projectId={props.projectId}
          projectAvailable={current && reviewCurrent}
          heading={
            <>
              <h2>{props.heading}</h2>
              <h3>{review.proposal.title}</h3>
              {review.proposal.workerOptions === undefined ? null : (
                <p className="code-project-planner__requested">
                  {requestedWorkerOptions(review.proposal.workerOptions)}
                </p>
              )}
            </>
          }
          fixedPrompt={review.proposal.intent}
          createLabel="Approve and start described thread"
          providerGroups={providerGroups}
          {...(!current || !reviewCurrent
            ? {
                createDisabledReason:
                  "Refresh the changed proposal and current state before approving.",
              }
            : reviewAttempt.status !== "none"
              ? {
                  createDisabledReason:
                    "The prior approval outcome is unresolved. Inspect its submitted thread; no replacement approval can be sent.",
                }
              : providerReady
                ? {}
                : {
                    createDisabledReason:
                      "Choose an available provider and model before approving this thread.",
                  })}
          {...(props.projectName === undefined ? {} : { projectName: props.projectName })}
          {...(props.projectRoot === undefined ? {} : { projectRoot: props.projectRoot })}
          {...(props.baseRepository === undefined ? {} : { baseRepository: props.baseRepository })}
          {...(props.hosts === undefined ? {} : { hosts: props.hosts })}
          {...(props.newThreadWorkspace === undefined
            ? {}
            : { newThreadWorkspace: props.newThreadWorkspace })}
          {...(remoteFacts === undefined ? {} : { worktreeRemoteFacts: remoteFacts })}
          {...(requested === undefined
            ? {
                defaultPermissionMode: defaultPermissionModeFor({
                  project: props.projectAccess,
                  settings: bootstrap.settings,
                }),
              }
            : {
                // The host refuses an approval above the requested level
                // (creation-above-proposed-level), so higher modes are not offered.
                defaultPermissionMode: permissionModeOf({
                  executionPolicy: requested.executionPolicy,
                }),
                permissionModes: permissionModesAtOrBelow(requested.executionPolicy),
              })}
          defaultPermissionPersistence={bootstrap.settings.defaultPermissionPersistence}
          {...(props.selectedProviderInstanceId === undefined
            ? {}
            : { selectedProviderInstanceId: props.selectedProviderInstanceId })}
          {...(props.selectedModelId === undefined
            ? {}
            : { selectedModelId: props.selectedModelId })}
          onSelectProvider={props.onSelectProvider ?? (() => {})}
          creating={disabled}
          {...(props.errorMessage === undefined ? {} : { errorMessage: props.errorMessage })}
          {...(props.pendingMessage === undefined ? {} : { pendingMessage: props.pendingMessage })}
          execute={props.controller.execute}
          // The prefix and start-from-remote follow the Project's worktree
          // settings; the words are the coordinator's, so the name keeps its id.
          worktreeSettings={{
            ...(projectWorktrees.branchPrefix === undefined
              ? {}
              : { branchPrefix: projectWorktrees.branchPrefix }),
            ...(projectWorktrees.startFromOrigin === undefined
              ? {}
              : { startFromOrigin: projectWorktrees.startFromOrigin }),
          }}
          onCancel={props.onClose}
          onCreateThread={async (input) => {
            if (!current || !reviewCurrent || reviewAttempt.status !== "none" || !providerReady)
              return false;
            const created = await planner.exclusive(
              async () =>
                await props.onCreateThread?.(
                  { ...input, prompt: review.proposal.intent },
                  props.projectId,
                  review,
                ),
            );
            return created.status === "ran" ? created.value : false;
          }}
        />
      </NewTaskDraftScopeContext.Provider>
      <p className="oct-row-detail">
        Approve and start creates this described thread in {props.projectName ?? "this Project"} and
        sends its exact proposal as the first message, using the provider, checkout and access you
        choose above.
      </p>
      {!current || !reviewCurrent ? (
        <OctantAlert tone="warning">
          The proposal or current state changed. Close this review and refresh before deciding.
        </OctantAlert>
      ) : null}
    </OctantDialog>
  );
}

/** The picker's modes whose stored level is at or below a requested level, in picker order. */
export function permissionModesAtOrBelow(
  level: ProviderExecutionPolicy,
): ReadonlyArray<PermissionMode> {
  return PERMISSION_MODE_OPTIONS.map((option) => option.id).filter(
    (mode) =>
      ACCESS_POSTURE_RANK[threadAccessOf(mode).executionPolicy] <= ACCESS_POSTURE_RANK[level],
  );
}

/**
 * What a coordinator's start asked for, shown in its review so the person can
 * match it. The host refuses an approval above the requested level.
 */
export function requestedWorkerOptions(options: {
  readonly modelId?: string | undefined;
  readonly executionPolicy: ProviderExecutionPolicy;
}): string {
  const level = accessLevelName(options.executionPolicy);
  const model = options.modelId === undefined ? "" : ` on ${options.modelId}`;
  return `The coordinator asked for this worker${model} at ${level} or lower.`;
}
