import {
  THREAD_COMMAND_PATH,
  serializeThreadCommand,
  THREAD_ROUTE,
  THREAD_COMMAND,
  THREAD_HEADERS,
} from "@octant/contracts/thread-protocol";
import { postWithTypedClaim } from "./typedClaim";
import { stagedCheckoutAttachmentIds } from "./stagedCheckoutAttachmentIds";
import type { decodeOperationEvidenceLine } from "./operationEvidenceLine";
import {
  decodeCodeDeliveryTarget,
  decodeThreadWithCheckout,
  MAX_CODE_OPERATION_TEXT_BYTES,
  type CodeDeliveryTarget,
  type CodeCheckoutIdentity,
  type NewThreadWorkspace,
  CodeOperationResult,
  type ThreadWithCheckout,
  type GithubIssueContextRequest,
  type LinearIssueContextRequest,
  type ProjectAction,
  type ProjectSummary,
  type ProviderModelOptionValues,
  type TerminalSessionImportRequest,
  CheckoutThreadCommandResult,
  CodeEvidenceReference,
  CheckoutThreadView,
  ProjectBootstrap,
  decodeProjectId,
  decodeHostAnswer,
} from "@octant/contracts";
import type { ServerProjectCloudMachine } from "@octant/contracts/server-projects";
import { deriveDeliveryBranch, resolveNewThreadWorkspace } from "@octant/domain";
import { projectMarkLooks, type ProjectMarkLook } from "@octant/domain/project-mark-policy";
import { takenBranchNames } from "./takenBranchNames";
import { fetchMobileServerProjects, type ServerProjectEntry } from "./mobileServerProjectsClient";
import {
  MobileInboxFailure,
  type MobileInboxRow,
  type MobileRemoteTransport,
} from "./mobileInboxClient";
import { fetchMobileCheckoutSettings } from "./mobileHostSettings";

export interface MobileCheckoutProjectOption {
  readonly projectId: string;
  readonly name: string;
  readonly root: string;
  readonly origin?: "scratch";
  /** The landscape the desktop draws for it, worked out from the same list. */
  readonly mark?: ProjectMarkLook;
  readonly version?: number;
  readonly actions?: ReadonlyArray<ProjectAction>;
  /**
   * The Project's remembered habit. Absent means the owner never chose;
   * readers apply the current-checkout default rather than inventing a worktree.
   */
  readonly newThreadWorkspace?: NewThreadWorkspace;
  /** The GitHub repository the Project is connected to, as `owner/repository`. */
  readonly connectedRepository?: string;
  /** The forge host for `connectedRepository` when not `github.com`. */
  readonly connectedRepositoryHost?: string;
  /** True when the Project lives on a registered remote Linux server rather than the host itself. */
  readonly onServer?: true;
  /** Cloud machine backing this Server Project, when provisioned through Octant. */
  readonly cloudMachine?: ServerProjectCloudMachine;
}

/** Where a new checkout thread starts when its Project never chose. */
export function mobileCheckoutProjectWorkspace(
  project: MobileCheckoutProjectOption,
): NewThreadWorkspace {
  return resolveMobileNewThreadWorkspace(project);
}

export interface MobileCheckoutFields {
  readonly branchIntent: string;
  readonly remoteName: string;
  readonly proposedBaseRepository: string;
  readonly proposedBaseBranch: string;
}

export interface MobileCheckoutProposal extends MobileCheckoutFields {
  /** Which checkout the new thread will bind, before anything is created. */
  readonly workspace: NewThreadWorkspace;
  /** The Project root that checkout is resolved from. */
  readonly boundRoot: string;
}

export interface MobileCheckoutCreationRetry {
  readonly threadId: string;
  readonly deliveryTarget: CodeDeliveryTarget;
  readonly operationId?: string;
  readonly sessionId?: string;
}

export class MobileCheckoutCreationFailure extends MobileInboxFailure {
  readonly retry: MobileCheckoutCreationRetry;

  constructor(
    category: MobileInboxFailure["category"],
    message: string,
    retry: MobileCheckoutCreationRetry,
  ) {
    super(category, message);
    this.name = "MobileCheckoutCreationFailure";
    this.retry = retry;
  }
}

function titleFromPrompt(prompt: string): string {
  const line = prompt.replace(/\s+/g, " ").trim();
  if (line.length <= 72) return line;
  return `${line.slice(0, 71).trimEnd()}…`;
}

function checkoutRow(hostId: string, thread: ThreadWithCheckout): MobileInboxRow {
  return {
    hostId,
    mode: THREAD_ROUTE.checkout,
    threadId: String(thread.id),
    title: thread.title,
    status: thread.lifecycle,
    freshness: thread.updatedAt,
    projectId: String(thread.projectId),
    ...(thread.coordinator === true ? { coordinator: true as const } : {}),
    ...(thread.coordinatorThreadId === undefined
      ? {}
      : { coordinatorThreadId: String(thread.coordinatorThreadId) }),
    ...(thread.coordinatorDirection === undefined
      ? {}
      : { directorThreadId: String(thread.coordinatorDirection.coordinatorThreadId) }),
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

function withMark(mark: ProjectMarkLook | undefined): { readonly mark?: ProjectMarkLook } {
  return mark === undefined ? {} : { mark };
}

export function listMobileCheckoutProjects(
  projects: ReadonlyArray<ProjectSummary>,
  options?: { readonly includeScratch: boolean },
): ReadonlyArray<MobileCheckoutProjectOption> {
  const marks = projectMarkLooks(projects);
  return projects
    .filter(
      (
        project,
      ): project is Extract<ProjectSummary, { readonly type: typeof THREAD_ROUTE.checkout }> =>
        project.type === THREAD_ROUTE.checkout &&
        project.lifecycle === "active" &&
        (options?.includeScratch === true || project.origin !== "scratch"),
    )
    .map((project) => ({
      projectId: String(project.id),
      name: project.name,
      root: project.binding.canonicalRoot,
      version: project.version,
      ...withMark(marks.get(String(project.id))),
      ...(project.origin === "scratch" ? { origin: "scratch" as const } : {}),
      ...(project.actions === undefined || project.actions.length === 0
        ? {}
        : { actions: project.actions }),
      ...(project.newThreadWorkspace === undefined
        ? {}
        : { newThreadWorkspace: project.newThreadWorkspace }),
      ...(project.connectedRepository === undefined
        ? {}
        : {
            connectedRepository: `${project.connectedRepository.owner}/${project.connectedRepository.repository}`,
            ...(project.connectedRepository.host === undefined ||
            project.connectedRepository.host.trim().toLowerCase() === "github.com"
              ? {}
              : { connectedRepositoryHost: project.connectedRepository.host }),
          }),
    }));
}

/** `serverProjectsRead` is as for `fetchMobileFolderProjects`. */
export async function fetchMobileCheckoutProjects(
  transport: MobileRemoteTransport,
  serverProjectsRead?: ReadonlyArray<ServerProjectEntry>,
  options?: { readonly includeScratch: boolean },
): Promise<ReadonlyArray<MobileCheckoutProjectOption>> {
  const [bootstrap, serverProjects] = await Promise.all([
    requireJson(
      await transport.authenticatedFetch({ method: "GET", path: "/api/projects/bootstrap" }),
      decodeHostAnswer(ProjectBootstrap),
      "Could not load Projects from the host.",
    ),
    serverProjectsRead ?? fetchMobileServerProjects(transport),
  ]);
  const unavailable = new Set(
    bootstrap.availability
      .filter((entry) => entry.status === "unavailable")
      .map((entry) => String(entry.projectId)),
  );
  // Marks are given out over every Project, the archived ones too.
  const local = listMobileCheckoutProjects(
    [...bootstrap.active, ...bootstrap.archived],
    options,
  ).filter((project) => !unavailable.has(project.projectId));
  const seen = new Set(local.map((project) => project.projectId));
  const remote: MobileCheckoutProjectOption[] = [];
  for (const entry of serverProjects) {
    if (entry.mode !== undefined) continue;
    const projectId = String(entry.id);
    if (seen.has(projectId)) continue;
    seen.add(projectId);
    remote.push({
      projectId,
      name: entry.name,
      root: entry.folder,
      newThreadWorkspace: "current-checkout",
      onServer: true,
      ...(entry.actions === undefined || entry.actions.length === 0
        ? {}
        : { actions: entry.actions }),
      ...(entry.cloudMachine === undefined ? {} : { cloudMachine: entry.cloudMachine }),
    });
  }
  return remote.length === 0 ? local : [...local, ...remote];
}

async function executeCheckoutThreadCommand(
  transport: MobileRemoteTransport,
  command: Record<string, unknown>,
) {
  return requireJson(
    await transport.authenticatedFetch({
      method: "POST",
      path: THREAD_COMMAND_PATH.checkout,
      body: serializeThreadCommand(command),
    }),
    decodeHostAnswer(CheckoutThreadCommandResult),
    "Could not create the thread on the host.",
  );
}

function checkoutBaseBranch(checkout: CodeCheckoutIdentity): string {
  if (checkout.head.kind === "branch") return checkout.head.name;
  if (checkout.kind === "plain-folder" || checkout.kind === "remote-root") {
    return "development";
  }
  throw new MobileInboxFailure(
    "unavailable",
    "Select a repository branch on the host before starting the thread.",
  );
}

function resolveMobileNewThreadWorkspace(project: MobileCheckoutProjectOption): NewThreadWorkspace {
  return resolveNewThreadWorkspace({
    type: THREAD_ROUTE.checkout,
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
    remoteFacts = await executeCheckoutThreadCommand(input.transport, {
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

async function findCheckoutThreadForRetry(
  transport: MobileRemoteTransport,
  threadId: string,
): Promise<
  { readonly thread: ThreadWithCheckout; readonly checkout: CodeCheckoutIdentity } | undefined
> {
  try {
    return await requireJson(
      await transport.authenticatedFetch({
        method: "GET",
        path: `/api/code/threads/${encodeURIComponent(threadId)}`,
      }),
      decodeHostAnswer(CheckoutThreadView),
      "Could not confirm the state of the existing thread.",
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
      "Could not confirm the state of the existing operation.",
    );
  }
  const body = await response.text();
  // Loaded here, so the operation event schemas stay out of a bundle that
  // never reconciles a retry.
  const decodeLine: typeof decodeOperationEvidenceLine = (await import("./operationEvidenceLine"))
    .decodeOperationEvidenceLine;
  let started = false;
  let result: CodeOperationResult | undefined;
  for (const line of body.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    let frame;
    try {
      frame = decodeLine(JSON.parse(trimmed));
    } catch {
      throw new MobileInboxFailure("unavailable", "The host returned invalid operation details.");
    }
    if (frame === undefined) continue;
    if (frame.threadId !== input.threadId || frame.operationId !== input.operationId) {
      throw new MobileInboxFailure(
        "unavailable",
        "The host returned details for a different operation.",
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

function codeCreationFailure(
  cause: unknown,
  retry: MobileCheckoutCreationRetry,
): MobileCheckoutCreationFailure {
  if (cause instanceof MobileCheckoutCreationFailure) return cause;
  if (cause instanceof MobileInboxFailure) {
    return new MobileCheckoutCreationFailure(cause.category, cause.message, retry);
  }
  return new MobileCheckoutCreationFailure(
    "unavailable",
    "The thread was created, but the next step could not complete.",
    retry,
  );
}

/** The issue a new thread starts from, by identity only: the host reads and frames its text. */
export type MobileThreadIssue =
  | { readonly issueContext: GithubIssueContextRequest }
  | { readonly linearIssueContext: LinearIssueContextRequest };

/** A Project on a server has no issue reading of its own, as on the computer. */
function issueContextFields(input: {
  readonly issue?: MobileThreadIssue;
  readonly project: Pick<MobileCheckoutProjectOption, "onServer">;
}): Partial<MobileThreadIssue> {
  return input.issue === undefined || input.project.onServer === true ? {} : input.issue;
}

function requireCheckoutPrompt(text: string): string {
  const prompt = text.trim();
  if (prompt.length === 0) {
    throw new MobileInboxFailure("unavailable", "Enter a message before starting the thread.");
  }
  if (new TextEncoder().encode(prompt).byteLength > MAX_CODE_OPERATION_TEXT_BYTES) {
    throw new MobileInboxFailure("rejected", "Prompts must be at most 64 KiB.");
  }
  return prompt;
}

type MobileCheckoutThreadInput = Pick<
  Parameters<typeof createMobileCheckoutThreadWithFirstTurn>[0],
  | "transport"
  | "prompt"
  | "project"
  | "providerInstanceId"
  | "modelId"
  | "modelOptionValues"
  | "retry"
  | "workspace"
  | "terminalSession"
  | "issue"
  | "reviewCheckout"
>;

/** The thread and its checkout, made on the host or found there under the same id. */
async function openCheckoutThread(
  input: MobileCheckoutThreadInput & {
    readonly ids: {
      readonly threadId: string;
      readonly operationId: string;
      readonly sessionId: string;
    };
    /** An earlier attempt may have made it, so the host is asked before anything is. */
    readonly mayExist?: boolean;
  },
): Promise<{ readonly thread: ThreadWithCheckout; readonly checkout: CodeCheckoutIdentity }> {
  const prompt = input.prompt.trim();
  const { operationId, sessionId, threadId } = input.ids;
  const settingsRead = await fetchMobileCheckoutSettings(input.transport);
  const settings = await requireJson(
    settingsRead.response,
    settingsRead.decode,
    "Could not load settings from the host.",
  );
  let thread: ThreadWithCheckout | undefined;
  let checkout: CodeCheckoutIdentity | undefined;
  const existing =
    input.retry === undefined && input.mayExist !== true
      ? undefined
      : await findCheckoutThreadForRetry(input.transport, threadId);
  if (existing !== undefined) {
    if (
      String(existing.thread.projectId) !== input.project.projectId ||
      String(existing.thread.providerInstanceId) !== input.providerInstanceId ||
      String(existing.thread.modelId) !== input.modelId
    ) {
      throw new MobileInboxFailure("rejected", "The existing thread does not match this draft.");
    }
    thread = existing.thread;
    checkout = existing.checkout;
  } else {
    const prepared = await executeCheckoutThreadCommand(input.transport, {
      kind: "prepare-code-project-checkout",
      projectId: input.project.projectId,
    });
    if (prepared.kind !== "checkout-prepared") {
      throw new MobileInboxFailure("unavailable", "The repository checkout could not be prepared.");
    }
    if (input.project.origin === "scratch" && prepared.checkout.kind !== "plain-folder") {
      throw new MobileInboxFailure("rejected", "The host did not prepare a private folder.");
    }
    const checkoutBranch = checkoutBaseBranch(prepared.checkout);
    const noWorktreeCheckout =
      prepared.checkout.kind === "plain-folder" ||
      prepared.checkout.kind === "remote-root" ||
      input.project.onServer === true;
    const workspace: NewThreadWorkspace = noWorktreeCheckout
      ? "current-checkout"
      : (input.workspace ?? resolveMobileNewThreadWorkspace(input.project));
    let fields: MobileCheckoutFields;
    if (input.retry !== undefined) {
      fields = input.retry.deliveryTarget;
    } else {
      const remoteName = noWorktreeCheckout
        ? undefined
        : await resolveRemoteName({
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
      const prefix = settings.worktrees?.branchPrefix;
      const existingBranches =
        workspace === "managed-worktree"
          ? await takenBranchNames(
              (command) => executeCheckoutThreadCommand(input.transport, { ...command }),
              decodeProjectId(input.project.projectId),
              prefix,
            )
          : [];
      const proposal: MobileCheckoutProposal = {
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
        workspace,
        boundRoot: input.project.root,
      };
      const reviewed = input.reviewCheckout ? await input.reviewCheckout(proposal) : proposal;
      if (reviewed === undefined) {
        throw new MobileInboxFailure("rejected", "Check the branch before starting this task.");
      }
      fields = reviewed;
    }
    // Older hosts require this envelope even for a plain folder. Only checkout
    // facts carry meaning. Never import an outcome or proposal from a retry.
    let deliveryTarget: CodeDeliveryTarget;
    try {
      deliveryTarget = decodeCodeDeliveryTarget({
        branchIntent: workspace === "current-checkout" ? checkoutBranch : fields.branchIntent,
        remoteName: fields.remoteName,
        proposedBaseRepository: fields.proposedBaseRepository,
        proposedBaseBranch: fields.proposedBaseBranch,
        outcomeKind: "local-implementation",
        confirmedAt: input.retry?.deliveryTarget.confirmedAt ?? new Date().toISOString(),
      });
    } catch {
      throw new MobileInboxFailure("rejected", "Check the repository, branch and remote.");
    }
    const sourceBranch = deliveryTarget.proposedBaseBranch;
    const timestamp = new Date().toISOString();
    const title = titleFromPrompt(prompt);

    const retry = { threadId, deliveryTarget, operationId, sessionId };
    let created;
    try {
      created =
        workspace === "managed-worktree"
          ? await executeCheckoutThreadCommand(input.transport, {
              kind: THREAD_COMMAND.checkout.createManaged,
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
              ...(input.terminalSession === undefined || input.project.onServer === true
                ? {}
                : { terminalSession: input.terminalSession }),
              ...issueContextFields(input),
            })
          : await executeCheckoutThreadCommand(input.transport, {
              kind: THREAD_COMMAND.checkout.create,
              thread: decodeThreadWithCheckout({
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
              ...(input.terminalSession === undefined || input.project.onServer === true
                ? {}
                : { terminalSession: input.terminalSession }),
              ...issueContextFields(input),
            });
    } catch (cause) {
      throw codeCreationFailure(cause, retry);
    }
    if (created.kind === "managed-thread-created") {
      thread = created.thread;
      checkout = created.checkout;
    } else if (created.kind === "thread-created") {
      thread = created.thread;
      checkout = prepared.checkout;
    } else {
      throw codeCreationFailure(
        new MobileInboxFailure(
          "unavailable",
          "The host did not confirm that the thread was created.",
        ),
        retry,
      );
    }
  }

  if (
    String(thread.id) !== threadId ||
    String(thread.projectId) !== input.project.projectId ||
    thread.repositoryId !== checkout.repositoryId ||
    thread.checkoutId !== checkout.id ||
    (input.project.origin === "scratch" && checkout.kind !== "plain-folder")
  ) {
    throw new MobileInboxFailure("rejected", "The host returned a different thread or checkout.");
  }
  return { thread, checkout };
}

/**
 * Make a checkout thread under an id the phone chose, without a turn. Asked again
 * under that id it answers the thread already there, so it is made once.
 */
export async function openMobileCheckoutThread(
  input: MobileCheckoutThreadInput & { readonly threadId: string },
): Promise<MobileInboxRow> {
  requireCheckoutPrompt(input.prompt);
  const { thread } = await openCheckoutThread({
    ...input,
    ids: { threadId: input.threadId, operationId: input.threadId, sessionId: input.threadId },
    mayExist: true,
  });
  return checkoutRow(input.transport.hostId, thread);
}

/**
 * Create a project-backed, approval-gated checkout thread and launch its first
 * provider turn. Mobile never inherits remembered Full access implicitly.
 */
export async function createMobileCheckoutThreadWithFirstTurn(input: {
  /** The person typed the prompt into the composer; a claim, believed only on their own routes. */
  readonly typedByPerson?: true;
  readonly transport: MobileRemoteTransport;
  readonly prompt: string;
  readonly project: MobileCheckoutProjectOption;
  readonly providerInstanceId: string;
  readonly modelId: string;
  readonly modelOptionValues?: ProviderModelOptionValues;
  readonly threadId?: string;
  readonly retry?: MobileCheckoutCreationRetry;
  /** Where this thread starts, when the person chose; absent follows the Project's habit. */
  readonly workspace?: NewThreadWorkspace;
  /** Optional terminal session handoff (local Projects only). */
  readonly terminalSession?: TerminalSessionImportRequest;
  /** The issue this thread starts from; the host reads it again itself. */
  readonly issue?: MobileThreadIssue;
  /** When true, marks the new checkout thread as a coordinator before its first turn. */
  readonly coordinator?: boolean;
  /** Optional branch review. Returning undefined cancels before thread creation. */
  readonly reviewCheckout?: (
    proposal: MobileCheckoutProposal,
  ) => Promise<MobileCheckoutFields | undefined>;
  readonly uuid?: () => string;
  /**
   * Told as soon as the host has made the thread, before its first turn: a
   * turn that then fails to start still leaves a thread the caller can name.
   */
  readonly onCreated?: (row: MobileInboxRow) => void;
  /** Upload under the confirmed thread's authority only when a first turn is still needed. */
  readonly attach?: (threadId: string) => Promise<ReadonlyArray<string>>;
}): Promise<MobileInboxRow> {
  const prompt = requireCheckoutPrompt(input.prompt);
  const uuid = input.uuid ?? (() => globalThis.crypto.randomUUID());
  const threadId = input.retry?.threadId ?? input.threadId ?? uuid();
  const operationId = input.retry?.operationId ?? uuid();
  const sessionId = input.retry?.sessionId ?? uuid();
  const opened = await openCheckoutThread({ ...input, ids: { threadId, operationId, sessionId } });
  const { checkout } = opened;
  let { thread } = opened;
  const retry = {
    threadId: String(thread.id),
    deliveryTarget: thread.deliveryTarget,
    operationId,
    sessionId,
  };
  if (input.coordinator === true && thread.coordinator !== true) {
    try {
      const promoted = await executeCheckoutThreadCommand(input.transport, {
        kind: THREAD_COMMAND.checkout.setCoordinator,
        threadId: thread.id,
        expectedVersion: thread.version,
        coordinator: true,
      });
      if (promoted.kind === "thread-updated") {
        thread = promoted.thread;
      }
    } catch (cause) {
      throw codeCreationFailure(cause, retry);
    }
  }
  input.onCreated?.(checkoutRow(input.transport.hostId, thread));
  if (input.retry !== undefined) {
    const reconciled = await findCodeOperationResultForRetry({
      transport: input.transport,
      threadId: String(thread.id),
      operationId,
    });
    if (reconciled.result !== undefined) {
      if (
        reconciled.result.kind !== "provider-turn-state" ||
        reconciled.result.operationId !== operationId ||
        reconciled.result.state === "failed" ||
        reconciled.result.state === "interrupted"
      ) {
        throw new MobileCheckoutCreationFailure(
          "unavailable",
          "The existing turn did not complete successfully.",
          retry,
        );
      }
      return checkoutRow(input.transport.hostId, thread);
    }
    if (reconciled.started) {
      throw new MobileCheckoutCreationFailure(
        "unavailable",
        "The host is still checking the existing turn.",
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
          [THREAD_HEADERS.checkout.threadId]: String(thread.id),
        },
        contentType: "text/plain; charset=utf-8",
      }),
      decodeHostAnswer(CodeEvidenceReference),
      "The thread was created, but the message could not be prepared.",
    );
    const attachmentIds =
      input.attach === undefined
        ? undefined
        : stagedCheckoutAttachmentIds(await input.attach(String(thread.id)));
    if (attachmentIds?.length === 0) {
      throw new MobileInboxFailure("rejected", "The host did not confirm the attachments.");
    }
    const started = await requireJson(
      await postWithTypedClaim(
        {
          kind: "start-provider-turn",
          operationId,
          threadId: thread.id,
          checkoutId: checkout.id,
          sessionId,
          prompt: evidence,
          ...(attachmentIds === undefined ? {} : { attachmentIds }),
          ...(input.typedByPerson === true ? { typedByPerson: true as const } : {}),
        },
        (body) =>
          input.transport.authenticatedFetch({
            method: "POST",
            path: THREAD_COMMAND_PATH.checkout,
            body: JSON.stringify(body),
          }),
      ),
      decodeHostAnswer(CodeOperationResult),
      "The thread was created, but its first turn could not start.",
    );
    if (started.kind !== "provider-turn-state" || started.state !== "running") {
      throw new MobileInboxFailure(
        "unavailable",
        "The thread was created, but the provider did not start working.",
      );
    }
  } catch (cause) {
    throw codeCreationFailure(cause, retry);
  }
  return checkoutRow(input.transport.hostId, thread);
}
