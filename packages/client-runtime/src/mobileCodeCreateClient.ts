import { postWithTypedClaim } from "./typedClaim";
import {
  decodeCodeDeliveryTarget,
  decodeCodeThread,
  MAX_CODE_OPERATION_TEXT_BYTES,
  type CodeDeliveryOutcomeKind,
  type CodeDeliveryTarget,
  type CodeCheckoutIdentity,
  type CodeNewThreadWorkspace,
  CodeOperationResult,
  type CodeThread,
  type ProjectSummary,
  type ProviderModelOptionValues,
  CodeBootstrap,
  CodeCommandResult,
  CodeEvidenceReference,
  CodeOperationEvent,
  CodeOperationEventFrame,
  CodeThreadView,
  ProjectBootstrap,
  decodeProjectId,
  decodeHostAnswer,
} from "@octant/contracts";
import {
  deriveDeliveryBranch,
  resolveCodeNewThreadWorkspace,
  suggestCodeDeliveryOutcome,
} from "@octant/domain";
import { SchemaAST } from "effect";
import { takenBranchNames } from "./takenBranchNames";
import {
  MobileInboxFailure,
  type MobileInboxRow,
  type MobileRemoteTransport,
} from "./mobileInboxClient";

export interface MobileCodeProjectOption {
  readonly projectId: string;
  readonly name: string;
  readonly root: string;
  /**
   * The Project's remembered habit. Absent means the owner never chose;
   * readers apply the current-checkout default rather than inventing a worktree.
   */
  readonly newThreadWorkspace?: CodeNewThreadWorkspace;
  /** The GitHub repository the Project is connected to, as `owner/repository`. */
  readonly connectedRepository?: string;
}

/** Where a new Code thread starts when its Project never chose. */
export function mobileCodeProjectWorkspace(
  project: MobileCodeProjectOption,
): CodeNewThreadWorkspace {
  return resolveMobileNewThreadWorkspace(project);
}

export interface MobileCodeDeliveryTargetProposal {
  readonly branchIntent: string;
  readonly remoteName: string;
  readonly proposedBaseRepository: string;
  readonly proposedBaseBranch: string;
  readonly suggestedOutcomeKind: CodeDeliveryOutcomeKind;
  /** Which checkout the new thread will bind, before anything is created. */
  readonly workspace: CodeNewThreadWorkspace;
  /** The Project root that checkout is resolved from. */
  readonly boundRoot: string;
}

export interface MobileCodeCreationRetry {
  readonly threadId: string;
  readonly deliveryTarget: CodeDeliveryTarget;
  readonly operationId?: string;
  readonly sessionId?: string;
}

export class MobileCodeCreationFailure extends MobileInboxFailure {
  readonly retry: MobileCodeCreationRetry;

  constructor(
    category: MobileInboxFailure["category"],
    message: string,
    retry: MobileCodeCreationRetry,
  ) {
    super(category, message);
    this.name = "MobileCodeCreationFailure";
    this.retry = retry;
  }
}

function titleFromPrompt(prompt: string): string {
  const line = prompt.replace(/\s+/g, " ").trim();
  if (line.length <= 72) return line;
  return `${line.slice(0, 71).trimEnd()}…`;
}

function codeRow(hostId: string, thread: CodeThread): MobileInboxRow {
  return {
    hostId,
    mode: "code",
    threadId: String(thread.id),
    title: thread.title,
    status: thread.lifecycle,
    freshness: thread.updatedAt,
    projectId: String(thread.projectId),
  };
}

async function requireJson<T>(
  response: Response,
  decode: (value: unknown) => T,
  message: string,
): Promise<T> {
  if (!response.ok) {
    throw new MobileInboxFailure(response.status === 403 ? "rejected" : "unavailable", message);
  }
  try {
    return decode(await response.json());
  } catch {
    throw new MobileInboxFailure("unavailable", `${message} The host returned invalid data.`);
  }
}

export function listMobileCodeProjects(
  projects: ReadonlyArray<ProjectSummary>,
): ReadonlyArray<MobileCodeProjectOption> {
  return projects
    .filter(
      (project): project is Extract<ProjectSummary, { readonly type: "code" }> =>
        project.type === "code" && project.lifecycle === "active",
    )
    .map((project) => ({
      projectId: String(project.id),
      name: project.name,
      root: project.binding.canonicalRoot,
      ...(project.newThreadWorkspace === undefined
        ? {}
        : { newThreadWorkspace: project.newThreadWorkspace }),
      ...(project.connectedRepository === undefined
        ? {}
        : {
            connectedRepository: `${project.connectedRepository.owner}/${project.connectedRepository.repository}`,
          }),
    }));
}

export async function fetchMobileCodeProjects(
  transport: MobileRemoteTransport,
): Promise<ReadonlyArray<MobileCodeProjectOption>> {
  const bootstrap = await requireJson(
    await transport.authenticatedFetch({ method: "GET", path: "/api/projects/bootstrap" }),
    decodeHostAnswer(ProjectBootstrap),
    "Could not load Code projects from the host.",
  );
  const unavailable = new Set(
    bootstrap.availability
      .filter((entry) => entry.status === "unavailable")
      .map((entry) => String(entry.projectId)),
  );
  return listMobileCodeProjects(bootstrap.active).filter(
    (project) => !unavailable.has(project.projectId),
  );
}

async function executeCodeCommand(
  transport: MobileRemoteTransport,
  command: Record<string, unknown>,
) {
  return requireJson(
    await transport.authenticatedFetch({
      method: "POST",
      path: "/api/code/commands",
      body: JSON.stringify(command),
    }),
    decodeHostAnswer(CodeCommandResult),
    "Could not create the Code task on the host.",
  );
}

function requireBranchCheckout(checkout: CodeCheckoutIdentity): string {
  if (checkout.head.kind !== "branch") {
    throw new MobileInboxFailure(
      "unavailable",
      "Select a repository branch on the host before starting a Code task.",
    );
  }
  return checkout.head.name;
}

function resolveMobileNewThreadWorkspace(project: MobileCodeProjectOption): CodeNewThreadWorkspace {
  return resolveCodeNewThreadWorkspace({
    type: "code",
    ...(project.newThreadWorkspace === undefined
      ? {}
      : { newThreadWorkspace: project.newThreadWorkspace }),
  });
}

async function resolveRemoteName(input: {
  readonly transport: MobileRemoteTransport;
  readonly projectId: string;
  readonly required: boolean;
}): Promise<string | undefined> {
  let remoteFacts;
  try {
    remoteFacts = await executeCodeCommand(input.transport, {
      kind: "get-worktree-remote-facts",
      projectId: input.projectId,
    });
  } catch (cause) {
    if (input.required) throw cause;
    return undefined;
  }
  if (remoteFacts.kind !== "worktree-remote-facts-retrieved") {
    if (input.required) {
      throw new MobileInboxFailure("unavailable", "The host did not provide repository remotes.");
    }
    return undefined;
  }
  return (
    remoteFacts.facts.defaultRemote ??
    remoteFacts.facts.upstreamRemote ??
    remoteFacts.facts.remotes[0]
  );
}

async function findCodeThreadForRetry(
  transport: MobileRemoteTransport,
  threadId: string,
): Promise<{ readonly thread: CodeThread; readonly checkout: CodeCheckoutIdentity } | undefined> {
  try {
    return await requireJson(
      await transport.authenticatedFetch({
        method: "GET",
        path: `/api/code/threads/${encodeURIComponent(threadId)}`,
      }),
      decodeHostAnswer(CodeThreadView),
      "Could not reconcile the existing Code task.",
    );
  } catch (cause) {
    if (cause instanceof MobileInboxFailure && cause.category === "unavailable") return undefined;
    throw cause;
  }
}

async function findCodeOperationResultForRetry(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  readonly operationId: string;
}): Promise<{ readonly result?: CodeOperationResult; readonly started: boolean }> {
  const response = await input.transport.authenticatedFetch({
    method: "GET",
    path: `/api/code/threads/${encodeURIComponent(input.threadId)}/operations/${encodeURIComponent(input.operationId)}/events?afterCursor=0`,
  });
  if (!response.ok) {
    if (response.status === 404) return { started: false };
    throw new MobileInboxFailure(
      response.status === 403 ? "rejected" : "unavailable",
      "Could not reconcile the existing Code operation.",
    );
  }
  const body = await response.text();
  let started = false;
  let result: CodeOperationResult | undefined;
  for (const line of body.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    let frame;
    try {
      frame = decodeOperationEvidenceLine(JSON.parse(trimmed));
    } catch {
      throw new MobileInboxFailure(
        "unavailable",
        "The host returned invalid Code operation evidence.",
      );
    }
    if (frame === undefined) continue;
    if (frame.threadId !== input.threadId || frame.operationId !== input.operationId) {
      throw new MobileInboxFailure(
        "unavailable",
        "The host returned mismatched Code operation evidence.",
      );
    }
    if (frame.event.kind === "conversation-turn-started") started = true;
    if (frame.event.kind === "operation-state" && frame.event.state !== "completed") {
      started = true;
    }
    if (frame.event.kind === "operation-result") result = frame.event.result;
  }
  return result === undefined ? { started } : { result, started };
}

// Read on first use, so a bundle that never reconciles a retry carries no work.
let knownOperationEventKinds: ReadonlySet<string> | undefined;

function literalKinds(ast: SchemaAST.AST): ReadonlyArray<string> {
  if (SchemaAST.isUnion(ast)) return ast.types.flatMap(literalKinds);
  if (!SchemaAST.isObjects(ast)) return [];
  const kind = ast.propertySignatures.find((property) => property.name === "kind")?.type;
  return kind !== undefined && SchemaAST.isLiteral(kind) && typeof kind.literal === "string"
    ? [kind.literal]
    : [];
}

function eventKindOf(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("event" in value)) return undefined;
  const event = value.event;
  return typeof event === "object" && event !== null && "kind" in event ? event.kind : undefined;
}

/**
 * One line of a Code operation's evidence, or undefined for a frame whose
 * event kind this build does not know: a newer host journals kinds an older
 * app predates, and an app that refused the whole read on one could never
 * reconcile a create retry. A kind this build knows is still decoded strictly.
 */
export function decodeOperationEvidenceLine(line: unknown): CodeOperationEventFrame | undefined {
  try {
    return decodeHostAnswer(CodeOperationEventFrame)(line);
  } catch (cause) {
    const kind = eventKindOf(line);
    knownOperationEventKinds ??= new Set(literalKinds(CodeOperationEvent.ast));
    if (typeof kind === "string" && !knownOperationEventKinds.has(kind)) return undefined;
    throw cause;
  }
}

function codeCreationFailure(
  cause: unknown,
  retry: MobileCodeCreationRetry,
): MobileCodeCreationFailure {
  if (cause instanceof MobileCodeCreationFailure) return cause;
  if (cause instanceof MobileInboxFailure) {
    return new MobileCodeCreationFailure(cause.category, cause.message, retry);
  }
  return new MobileCodeCreationFailure(
    "unavailable",
    "The Code task was created, but the next step could not complete.",
    retry,
  );
}

/**
 * Create a project-backed, approval-gated Code thread and launch its first
 * provider turn. Mobile never inherits remembered Full access implicitly.
 */
export async function createMobileCodeFromPrompt(input: {
  /** The person typed the prompt into the composer; a claim, believed only on their own routes. */
  readonly typedByPerson?: true;
  readonly transport: MobileRemoteTransport;
  readonly prompt: string;
  readonly project: MobileCodeProjectOption;
  readonly providerInstanceId: string;
  readonly modelId: string;
  readonly modelOptionValues?: ProviderModelOptionValues;
  readonly threadId?: string;
  readonly retry?: MobileCodeCreationRetry;
  /** Where this thread starts, when the person chose; absent follows the Project's habit. */
  readonly workspace?: CodeNewThreadWorkspace;
  /** The outcome the person chose; absent suggests one from the prompt. */
  readonly outcomeKind?: CodeDeliveryOutcomeKind;
  readonly confirmDeliveryTarget: (
    proposal: MobileCodeDeliveryTargetProposal,
  ) => Promise<CodeDeliveryTarget | undefined>;
  readonly uuid?: () => string;
  /**
   * Told as soon as the host has made the thread, before its first turn: a
   * turn that then fails to start still leaves a thread the caller can name.
   */
  readonly onCreated?: (row: MobileInboxRow) => void;
}): Promise<MobileInboxRow> {
  const prompt = input.prompt.trim();
  if (prompt.length === 0) {
    throw new MobileInboxFailure("unavailable", "Describe the Code task before starting it.");
  }
  if (new TextEncoder().encode(prompt).byteLength > MAX_CODE_OPERATION_TEXT_BYTES) {
    throw new MobileInboxFailure("rejected", "Code prompts must be at most 64 KiB.");
  }
  const uuid = input.uuid ?? (() => globalThis.crypto.randomUUID());
  const threadId = input.retry?.threadId ?? input.threadId ?? uuid();
  const operationId = input.retry?.operationId ?? uuid();
  const sessionId = input.retry?.sessionId ?? uuid();
  const bootstrap = await requireJson(
    await input.transport.authenticatedFetch({ method: "GET", path: "/api/code/bootstrap" }),
    decodeHostAnswer(CodeBootstrap),
    "Could not load Code settings from the host.",
  );
  let thread: CodeThread | undefined;
  let checkout: CodeCheckoutIdentity | undefined;
  let deliveryTarget: CodeDeliveryTarget | undefined;
  const existing =
    input.retry === undefined
      ? undefined
      : await findCodeThreadForRetry(input.transport, input.retry.threadId);
  if (existing !== undefined) {
    if (
      String(existing.thread.projectId) !== input.project.projectId ||
      String(existing.thread.providerInstanceId) !== input.providerInstanceId ||
      String(existing.thread.modelId) !== input.modelId
    ) {
      throw new MobileInboxFailure("rejected", "The existing Code task does not match this draft.");
    }
    thread = existing.thread;
    checkout = existing.checkout;
    deliveryTarget = existing.thread.deliveryTarget;
  } else {
    const prepared = await executeCodeCommand(input.transport, {
      kind: "prepare-code-project-checkout",
      projectId: input.project.projectId,
    });
    if (prepared.kind !== "checkout-prepared") {
      throw new MobileInboxFailure("unavailable", "The repository checkout could not be prepared.");
    }
    const checkoutBranch = requireBranchCheckout(prepared.checkout);
    const workspace = input.workspace ?? resolveMobileNewThreadWorkspace(input.project);
    if (input.retry !== undefined) {
      deliveryTarget = decodeCodeDeliveryTarget(input.retry.deliveryTarget);
    } else {
      const remoteName = await resolveRemoteName({
        transport: input.transport,
        projectId: input.project.projectId,
        required: workspace === "managed-worktree",
      });
      if (workspace === "managed-worktree" && remoteName === undefined) {
        throw new MobileInboxFailure(
          "unavailable",
          "The host did not provide a repository remote.",
        );
      }
      const prefix = bootstrap.settings.worktrees?.branchPrefix;
      const existingBranches =
        workspace === "managed-worktree"
          ? await takenBranchNames(
              (command) => executeCodeCommand(input.transport, { ...command }),
              decodeProjectId(input.project.projectId),
              prefix,
            )
          : [];
      const proposal: MobileCodeDeliveryTargetProposal = {
        // The prefix is the person's choice on the host; the phone's own words stay in the id.
        branchIntent:
          workspace === "managed-worktree"
            ? deriveDeliveryBranch({
                baseBranch: checkoutBranch,
                shortId: `mobile-${threadId.slice(0, 8)}`,
                prefix,
                existingBranches,
              })
            : checkoutBranch,
        remoteName: remoteName ?? "origin",
        // The connected GitHub repository, or the host's own id for a
        // repository connected to none, as a paired browser's start names it.
        // It was left empty, so every start from a phone had the person type
        // an owner and a name before anything could begin.
        proposedBaseRepository:
          input.project.connectedRepository ?? String(prepared.checkout.repositoryId),
        proposedBaseBranch: checkoutBranch,
        suggestedOutcomeKind: input.outcomeKind ?? suggestCodeDeliveryOutcome(prompt),
        workspace,
        boundRoot: input.project.root,
      };
      const confirmed = await input.confirmDeliveryTarget(proposal);
      if (confirmed === undefined) {
        throw new MobileInboxFailure(
          "rejected",
          "Confirm the Code delivery target before starting this task.",
        );
      }
      try {
        deliveryTarget = decodeCodeDeliveryTarget(confirmed);
      } catch {
        throw new MobileInboxFailure(
          "rejected",
          "The Code delivery target confirmation is invalid.",
        );
      }
    }
    if (deliveryTarget === undefined) {
      throw new MobileInboxFailure(
        "unavailable",
        "The Code delivery target could not be resolved.",
      );
    }
    // Work in the current checkout delivers onto the branch that checkout is
    // already on, never onto a branch intent invented for a new worktree.
    if (workspace === "current-checkout") {
      deliveryTarget = decodeCodeDeliveryTarget({
        ...deliveryTarget,
        branchIntent: checkoutBranch,
      });
    }
    const sourceBranch = deliveryTarget.proposedBaseBranch;
    const timestamp = new Date().toISOString();
    const title = titleFromPrompt(prompt);

    const retry = { threadId, deliveryTarget, operationId, sessionId };
    let created;
    try {
      created =
        workspace === "managed-worktree"
          ? await executeCodeCommand(input.transport, {
              kind: "create-managed-code-thread",
              threadId,
              projectId: input.project.projectId,
              bindingRevisionId: prepared.bindingRevisionId,
              title,
              providerInstanceId: input.providerInstanceId,
              modelId: input.modelId,
              ...(input.modelOptionValues === undefined
                ? {}
                : { modelOptionValues: input.modelOptionValues }),
              executionPolicy: "approval-gated",
              permissionPersistence: "current-session",
              deliveryTarget,
              sourceBranch,
              startFromOrigin: false,
              remoteName: deliveryTarget.remoteName,
            })
          : await executeCodeCommand(input.transport, {
              kind: "create-code-thread",
              thread: decodeCodeThread({
                id: threadId,
                projectId: input.project.projectId,
                bindingRevisionId: prepared.bindingRevisionId,
                repositoryId: prepared.checkout.repositoryId,
                checkoutId: prepared.checkout.id,
                title,
                lifecycle: "active",
                providerInstanceId: input.providerInstanceId,
                modelId: input.modelId,
                ...(input.modelOptionValues === undefined
                  ? {}
                  : { modelOptionValues: input.modelOptionValues }),
                executionPolicy: "approval-gated",
                permissionPersistence: "current-session",
                deliveryTarget,
                version: 1,
                createdAt: timestamp,
                updatedAt: timestamp,
              }),
            });
    } catch (cause) {
      throw codeCreationFailure(cause, retry);
    }
    if (created.kind === "managed-thread-created") {
      thread = created.thread;
      checkout = created.checkout;
      deliveryTarget = created.thread.deliveryTarget;
    } else if (created.kind === "thread-created") {
      thread = created.thread;
      checkout = prepared.checkout;
      deliveryTarget = created.thread.deliveryTarget;
    } else {
      throw codeCreationFailure(
        new MobileInboxFailure("unavailable", "The host did not confirm Code task creation."),
        retry,
      );
    }
  }

  if (thread === undefined || checkout === undefined || deliveryTarget === undefined) {
    throw new MobileInboxFailure("unavailable", "The Code task could not be reconciled.");
  }
  const retry = { threadId: String(thread.id), deliveryTarget, operationId, sessionId };
  input.onCreated?.(codeRow(input.transport.hostId, thread));
  if (input.retry !== undefined) {
    const reconciled = await findCodeOperationResultForRetry({
      transport: input.transport,
      threadId: String(thread.id),
      operationId,
    });
    if (reconciled.result !== undefined) {
      if (
        reconciled.result.kind === "provider-turn-state" &&
        (reconciled.result.state === "failed" || reconciled.result.state === "interrupted")
      ) {
        throw new MobileCodeCreationFailure(
          "unavailable",
          "The existing Code provider turn did not complete successfully.",
          retry,
        );
      }
      return codeRow(input.transport.hostId, thread);
    }
    if (reconciled.started) {
      throw new MobileCodeCreationFailure(
        "unavailable",
        "The existing Code provider turn is still being reconciled on the host.",
        retry,
      );
    }
  }
  try {
    const evidence = await requireJson(
      await input.transport.authenticatedFetch({
        method: "PUT",
        path: "/api/code/evidence",
        body: prompt,
        headers: {
          "content-type": "text/plain; charset=utf-8",
          "x-octant-code-thread-id": String(thread.id),
        },
        contentType: "text/plain; charset=utf-8",
      }),
      decodeHostAnswer(CodeEvidenceReference),
      "The Code task was created, but its prompt could not be staged.",
    );
    const started = await requireJson(
      await postWithTypedClaim(
        {
          kind: "start-provider-turn",
          operationId,
          threadId: thread.id,
          checkoutId: checkout.id,
          sessionId,
          prompt: evidence,
          ...(input.typedByPerson === true ? { typedByPerson: true as const } : {}),
        },
        (body) =>
          input.transport.authenticatedFetch({
            method: "POST",
            path: "/api/code/commands",
            body: JSON.stringify(body),
          }),
      ),
      decodeHostAnswer(CodeOperationResult),
      "The Code task was created, but its first turn could not start.",
    );
    if (started.kind !== "provider-turn-state" || started.state !== "running") {
      throw new MobileInboxFailure(
        "unavailable",
        "The Code task was created, but the provider did not start working.",
      );
    }
  } catch (cause) {
    throw codeCreationFailure(cause, retry);
  }
  return codeRow(input.transport.hostId, thread);
}
