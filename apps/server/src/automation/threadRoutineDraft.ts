// Builds the routine a thread set up: one a person confirmed from the agent's
// proposal, one the agent created at once, or one a person created there. The
// agent named only the name, prompt, schedule, and missed-run policy;
// everything that carries authority is read from the host's own records: the
// thread's Project, its binding, its checkout, its provider and model, an
// approval-gated profile, and, for a Work or Code routine an agent set up, the
// level of the turn that asked, which the host read when the call was made
// (maintainer decision, 2026-12-07). Nothing is ever wider than the thread:
// Work and Code get the shell and Git the thread has, a Chat routine keeps
// Chat's authority (no folder, shell, or Git) and no level, network and
// subagents stay off, and a session-only permission stays session-only.

import { createHash } from "node:crypto";
import {
  decodeAutomationThreadDefinitionDraft,
  decodeBindingReceiptId,
  type AgentRunAuthority,
  type AutomationThreadDefinitionDraft,
  type AutomationIntegrationEventTrigger,
  type AutomationMode,
  type AutomationMissedRunPolicy,
  type AutomationRunLevel,
  type AutomationSessionPolicy,
  type AutomationScheduledTrigger,
  type AutomationThreadTargetPolicy,
  type AutomationThreadFinishedTrigger,
  type AutomationThreadId,
  type PermissionPersistence,
  type ProjectId,
} from "@octant/contracts";
import type { AgentProfile } from "@octant/contracts/agent-profile";

/** What the host knows of the proposing thread right now. */
export interface RoutineSourceThread {
  readonly projectId: string;
  readonly active: boolean;
  readonly providerInstanceId: string;
  readonly modelId: string;
  /** Code only. */
  readonly permissionPersistence?: PermissionPersistence;
  readonly profileId?: string;
  readonly checkout?: { readonly repositoryId: string; readonly checkoutId: string };
}

export interface RoutineSourceProject {
  readonly name: string;
  readonly mode: AutomationMode;
  readonly active: boolean;
  readonly version: number;
  readonly bindingRevisionId: string | undefined;
}

export interface ThreadRoutineDraftDependencies {
  readonly hostId: string;
  /** The person on this host, who confirms the delivery target by confirming the proposal. */
  readonly actorId: string;
  readonly readThread: (mode: AutomationMode, threadId: string) => RoutineSourceThread | undefined;
  readonly readProject: (projectId: string) => RoutineSourceProject | undefined;
  readonly checkoutAvailable: (checkoutId: string, repositoryId: string) => boolean;
  readonly profiles: () => ReadonlyArray<AgentProfile>;
  /** Whether this Code thread coordinates now and its Project keeps this playbook. */
  readonly coordinatorKeepsPlaybook?: (
    threadId: string,
    projectId: string,
    name: string,
  ) => boolean;
  readonly uuid: () => string;
  readonly clock: () => string;
}

export type ThreadRoutineDraftResult =
  | { readonly status: "ready"; readonly draft: AutomationThreadDefinitionDraft }
  | { readonly status: "refused"; readonly message: string };

export interface ThreadRoutineDraftInput {
  readonly threadId: AutomationThreadId;
  readonly mode: AutomationMode;
  readonly projectId: ProjectId;
  readonly displayName: string;
  readonly taskPrompt: string;
  readonly trigger:
    | AutomationScheduledTrigger
    | AutomationThreadFinishedTrigger
    | AutomationIntegrationEventTrigger;
  readonly missedRunPolicy: AutomationMissedRunPolicy;
  readonly targetPolicy?: AutomationThreadTargetPolicy | undefined;
  /** The level of the agent's turn that set it up, read by the host; Work and Code only. */
  readonly runLevel?: AutomationRunLevel | undefined;
  /** A clean provider session for each run of a routine that runs in this thread. */
  readonly sessionPolicy?: AutomationSessionPolicy | undefined;
  readonly quietWhenNothingToDo?: true;
  /** A playbook each run starts first; a Code routine in its coordinator thread only. */
  readonly playbookName?: string | undefined;
}

export function buildThreadRoutineDraft(
  deps: ThreadRoutineDraftDependencies,
  proposal: ThreadRoutineDraftInput,
): ThreadRoutineDraftResult {
  const mode = proposal.mode;
  const inThisThread = proposal.targetPolicy === "same-thread";
  const followUp =
    inThisThread &&
    (proposal.trigger.kind === "once" || proposal.trigger.kind === "thread-finished");
  // A Chat routine from the thread runs in it; a Chat routine that starts a
  // new thread per run is made in Automation Center.
  if (mode === "chat" && !inThisThread) {
    return refused("A Chat thread can only set up an automation that runs in it here.");
  }
  if (
    proposal.playbookName !== undefined &&
    (mode !== "code" ||
      !inThisThread ||
      deps.coordinatorKeepsPlaybook?.(
        String(proposal.threadId),
        String(proposal.projectId),
        proposal.playbookName,
      ) !== true)
  ) {
    return refused(
      "Only a coordinator thread whose Project keeps that playbook can run it from an automation.",
    );
  }
  const thread = deps.readThread(mode, String(proposal.threadId));
  if (
    thread === undefined ||
    !thread.active ||
    String(thread.projectId) !== String(proposal.projectId)
  ) {
    return refused("The thread is no longer active in this Project.");
  }
  const project = deps.readProject(String(proposal.projectId));
  // A Chat Project holds no folder, so it has no binding revision to name.
  const bindingRevisionId = project?.bindingRevisionId;
  if (
    project === undefined ||
    !project.active ||
    project.mode !== mode ||
    (mode !== "chat" && bindingRevisionId === undefined)
  ) {
    return refused("The Project is no longer active.");
  }
  // A thread in Plan does not refuse here: a proposal from Plan is the
  // person's routine once they confirm it, and the level it carries is the
  // one the host read from the turn, never the profile's.
  if (mode === "code") {
    if (
      thread.checkout === undefined ||
      !deps.checkoutAvailable(thread.checkout.checkoutId, thread.checkout.repositoryId)
    ) {
      return refused("The thread's checkout is not available.");
    }
  }
  const profile = chooseProfile(deps.profiles(), mode, thread);
  if (profile === undefined) {
    return refused(
      "No profile that asks before effects fits this thread's model. Create the automation in Automation Center instead.",
    );
  }
  const sessionOnly =
    profile.defaultPermissionPersistence === "current-session" ||
    thread.permissionPersistence === "current-session";
  const holdsFolder = mode !== "chat";
  const authority: AgentRunAuthority = {
    filesystem: holdsFolder,
    shell: holdsFolder,
    git: holdsFolder,
    network: false,
    tools: true,
    subagents: false,
    executionPolicy: "approval-gated",
    permissionPersistence: sessionOnly ? "current-session" : "project-default",
  };
  const now = deps.clock();
  const projectId = String(proposal.projectId);
  const binding =
    mode === "chat" || bindingRevisionId === undefined
      ? { kind: "chat", hostId: deps.hostId, projectId, projectVersion: project.version }
      : mode === "work" || thread.checkout === undefined
        ? {
            kind: "work",
            hostId: deps.hostId,
            projectId,
            projectVersion: project.version,
            bindingRevisionId,
            bindingReceiptId: workBindingReceiptId(projectId, bindingRevisionId),
          }
        : {
            kind: "code",
            hostId: deps.hostId,
            projectId,
            projectVersion: project.version,
            bindingRevisionId,
            repositoryId: thread.checkout.repositoryId,
            checkoutId: thread.checkout.checkoutId,
            worktreeReceiptId: codeWorktreeReceiptId({
              projectId,
              bindingRevisionId,
              ...thread.checkout,
            }),
          };
  try {
    return {
      status: "ready",
      draft: decodeAutomationThreadDefinitionDraft({
        displayName: proposal.displayName,
        taskPrompt: proposal.taskPrompt,
        hostId: deps.hostId,
        mode,
        projectId,
        projectVersion: project.version,
        binding,
        executionProfile: {
          profileId: profile.id,
          profileVersion: profile.version,
          hostId: deps.hostId,
          mode,
          projectId,
          providerInstanceId: thread.providerInstanceId,
          modelId: thread.modelId,
          executionPolicy: profile.defaultExecutionPolicy,
          // Each run's thread takes its persistence from here, so a
          // session-only thread's narrower answer must reach it too.
          permissionPersistence: authority.permissionPersistence,
        },
        authorityProfile: {
          profileId: profile.id,
          profileVersion: profile.version,
          requested: authority,
          effective: authority,
          effectiveAuthorityDigest: createHash("sha256")
            .update(JSON.stringify(authority))
            .digest("hex"),
        },
        deliveryTarget: {
          revisionId: deps.uuid(),
          revision: 1,
          mode,
          summary: followUp
            ? `One follow-up turn in the ${modeName(mode)} thread it was set up from, in ${project.name}.`
            : inThisThread
              ? `A new turn in the ${modeName(mode)} thread it was set up in, in ${project.name}, for each run.`
              : `A new ${modeName(mode)} thread in ${project.name} for each run, from an automation proposed in one of its threads.`,
          confirmed: true,
          confirmedBy: deps.actorId,
          confirmedAt: now,
        },
        trigger: proposal.trigger,
        missedRunPolicy: proposal.missedRunPolicy,
        targetPolicy: inThisThread ? "same-thread" : "new-thread",
        ...(mode === "chat" || proposal.runLevel === undefined
          ? {}
          : { runLevel: proposal.runLevel }),
        ...(proposal.quietWhenNothingToDo === true ? { quietWhenNothingToDo: true as const } : {}),
        ...(proposal.sessionPolicy === undefined ? {} : { sessionPolicy: proposal.sessionPolicy }),
        ...(proposal.playbookName === undefined ? {} : { playbookName: proposal.playbookName }),
      }),
    };
  } catch {
    return refused("The automation did not pass the host's automation rules.");
  }
}

/**
 * The thread's own profile when it qualifies, else the first approval-gated
 * profile for this mode that allows the thread's model: the same rule a
 * window's routine editor applies to the profiles it offers.
 */
function chooseProfile(
  profiles: ReadonlyArray<AgentProfile>,
  mode: AutomationMode,
  thread: RoutineSourceThread,
): AgentProfile | undefined {
  const fits = (profile: AgentProfile) =>
    profile.defaultExecutionPolicy === "approval-gated" &&
    profile.compatibleModes.includes(mode) &&
    (profile.modelConstraints.length === 0 ||
      profile.modelConstraints.map(String).includes(thread.modelId));
  const own = profiles.find((profile) => String(profile.id) === thread.profileId);
  return own !== undefined && fits(own) ? own : profiles.find(fits);
}

function modeName(mode: AutomationMode): string {
  return mode === "chat" ? "Chat" : mode === "work" ? "Work" : "Code";
}

function refused(message: string): ThreadRoutineDraftResult {
  return { status: "refused", message };
}

/** The receipt a window's routine editor derives for the same Work binding. */
export function workBindingReceiptId(projectId: string, bindingRevisionId: string) {
  return decodeBindingReceiptId(
    createHash("sha256")
      .update(`octant.automation-work-binding-receipt.v1\0${projectId}\0${bindingRevisionId}`)
      .digest("base64url"),
  );
}

/** The receipt a window's routine editor derives for the same Code checkout. */
export function codeWorktreeReceiptId(input: {
  readonly projectId: string;
  readonly bindingRevisionId: string;
  readonly repositoryId: string;
  readonly checkoutId: string;
}): string {
  const digest = createHash("sha256")
    .update(
      `octant.automation-code-worktree-receipt.v1\0${input.projectId}\0${input.bindingRevisionId}\0${input.repositoryId}\0${input.checkoutId}`,
    )
    .digest("hex")
    .slice(0, 32);
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20)}`;
}
