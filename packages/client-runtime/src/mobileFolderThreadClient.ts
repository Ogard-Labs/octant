import {
  THREAD_COMMAND_PATH,
  serializeThreadCommand,
  THREAD_ROUTE,
  THREAD_COMMAND,
} from "@octant/contracts/thread-protocol";
import { projectMarkLooks, type ProjectMarkLook } from "@octant/domain/project-mark-policy";
import { NEW_THREAD_TITLE } from "@octant/domain/thread-scope-labels";
import type { MobileCheckoutProjectOption } from "./mobileCheckoutThreadCreateClient";
import { postWithTypedClaim } from "./typedClaim";
import {
  HELD_STREAM_MEDIA_TYPE,
  APPROVAL_ANSWERS_READ,
  decodeBindingRevisionId,
  decodeProjectCommand,
  decodeProjectId,
  decodeStartFolderThreadTurnCommand,
  decodeThreadWorkingDirectory,
  decodeWorkCoordinatorCommand,
  decodeWorkCoordinatorProposalCommand,
  decodeThreadId,
  LOCAL_HOST_ID,
  ProjectCommandResult,
  type CreateFolderThreadCommand,
  type Project,
  type ProjectAction,
  type ProjectOrigin,
  type ProviderModelOptionValues,
  type SideChatDraftReturnReference,
  type StartFolderThreadTurnCommand,
  type TerminalSessionImportRequest,
  type WorkCoordinatorCommandOutcome,
  type WorkCoordinatorProposalOutcome,
  type WorkCoordinatorView,
  type WorkCoordinatorWorkerLevel,
  type ThreadWithFolderGrant,
  type ComputerUseDestinationSelection,
  WorkCoordinatorCommandOutcome as WorkCoordinatorCommandOutcomeSchema,
  WorkCoordinatorProposalOutcome as WorkCoordinatorProposalOutcomeSchema,
  WorkCoordinatorView as WorkCoordinatorViewSchema,
  FolderThreadTranscript,
  FolderThreadTranscriptWindow,
  type FolderTurnState,
  type FolderTurnStreamFrame,
  type ProjectSummary,
  FolderThreadBootstrap,
  FolderThreadView,
  FolderThreadCommandResult,
  FolderTurnLookupResult,
  ProjectBootstrap,
  decodeHostAnswer,
  decodeWorkRequestCommand,
  decodeWorkRequestFailure,
  type QuestionnaireResponse,
  type WorkRequest,
  type WorkRequestCommand,
  WorkRequestCommandResult,
  WorkRequestList,
} from "@octant/contracts";
import type { ServerProjectCloudMachine } from "@octant/contracts/server-projects";
import { threadActivityTime } from "@octant/domain/thread-completion-policy";
import {
  MobileInboxFailure,
  type MobileInboxRow,
  type MobileRemoteTransport,
} from "./mobileInboxClient";
import { fetchMobileServerProjects, type ServerProjectEntry } from "./mobileServerProjectsClient";
import { iterateFolderTurnNdjson } from "./folderTurnNdjsonStream";

export interface MobileFolderProjectOption {
  readonly projectId: string;
  readonly name: string;
  readonly bindingRevisionId: string;
  readonly version?: number;
  readonly origin?: ProjectOrigin;
  /** The landscape the desktop draws for it, worked out from the same list. */
  readonly mark?: ProjectMarkLook;
  readonly actions?: ReadonlyArray<ProjectAction>;
  readonly developerToolsEnabled?: boolean;
  readonly onServer?: true;
  readonly cloudMachine?: ServerProjectCloudMachine;
}

function folderRow(
  hostId: string,
  thread: ThreadWithFolderGrant,
  coordinator?: boolean,
): MobileInboxRow {
  return {
    hostId,
    mode: THREAD_ROUTE.folder,
    threadId: thread.id,
    title: thread.title,
    status: thread.lifecycle,
    freshness: threadActivityTime(thread),
    projectId: String(thread.projectId),
    ...(coordinator === true ? { coordinator: true as const } : {}),
    ...(thread.coordinatorThreadId === undefined
      ? {}
      : { coordinatorThreadId: String(thread.coordinatorThreadId) }),
  };
}

function titleFromPrompt(prompt: string): string {
  const line = prompt.replace(/\s+/g, " ").trim();
  if (line.length === 0) return NEW_THREAD_TITLE;
  if (line.length <= 72) return line;
  return `${line.slice(0, 71).trimEnd()}…`;
}

function withMark(mark: ProjectMarkLook | undefined): { readonly mark?: ProjectMarkLook } {
  return mark === undefined ? {} : { mark };
}

export function listMobileFolderProjects(
  projects: ReadonlyArray<ProjectSummary>,
): ReadonlyArray<MobileFolderProjectOption> {
  const marks = projectMarkLooks(projects);
  return projects
    .filter(
      (
        project,
      ): project is Extract<ProjectSummary, { readonly type: typeof THREAD_ROUTE.folder }> =>
        project.type === THREAD_ROUTE.folder && project.lifecycle === "active",
    )
    .map((project) => ({
      projectId: String(project.id),
      name: project.name,
      bindingRevisionId: String(project.bindingRevisionId),
      version: project.version,
      ...withMark(marks.get(String(project.id))),
      ...(project.origin === undefined ? {} : { origin: project.origin }),
      ...(project.actions === undefined || project.actions.length === 0
        ? {}
        : { actions: project.actions }),
      ...(project.developerTools?.enabled === true ? { developerToolsEnabled: true } : {}),
    }));
}

export type MobileScratchProjectCreateResult<Option = MobileFolderProjectOption> =
  | {
      readonly status: "created";
      readonly project: Option;
      readonly warning?: string;
    }
  | {
      readonly status: "refused";
      readonly reason: "unauthorized" | "unsupported" | "unavailable";
      readonly message: string;
    };

export type MobileScratchProjectPromoteResult =
  | {
      readonly status: "promoted";
      readonly project: MobileFolderProjectOption | MobileCheckoutProjectOption;
    }
  | {
      readonly status: "refused";
      readonly reason: "unauthorized" | "conflict" | "invalid" | "unavailable";
      readonly message: string;
    };

function scratchOptionFromProject(
  project: Project,
): MobileFolderProjectOption | MobileCheckoutProjectOption | undefined {
  if (project.type === THREAD_ROUTE.checkout) {
    return {
      projectId: String(project.id),
      name: project.name,
      root: project.binding.canonicalRoot,
      version: project.version,
      ...(project.origin === "scratch" ? { origin: "scratch" } : {}),
    };
  }
  return folderOptionFromProject(project);
}

function folderOptionFromProject(project: Project): MobileFolderProjectOption | undefined {
  if (project.type !== THREAD_ROUTE.folder) return undefined;
  const bindingRevisionId = project.bindingHistory.at(-1)?.revisionId;
  if (bindingRevisionId === undefined) return undefined;
  return {
    projectId: String(project.id),
    name: project.name,
    bindingRevisionId: String(bindingRevisionId),
    version: project.version,
    ...(project.origin === undefined ? {} : { origin: project.origin }),
    ...(project.actions === undefined || project.actions.length === 0
      ? {}
      : { actions: project.actions }),
    ...(project.developerTools?.enabled === true ? { developerToolsEnabled: true } : {}),
  };
}

/** Reads the host's current Project summary for one id, or undefined if absent. */
export async function fetchMobileProjectSummary(
  transport: MobileRemoteTransport,
  projectId: string,
): Promise<ProjectSummary | undefined> {
  const response = await transport.authenticatedFetch({
    method: "GET",
    path: "/api/projects/bootstrap",
  });
  if (!response.ok) {
    throw new MobileInboxFailure(
      response.status === 401 || response.status === 403 ? "rejected" : "unavailable",
      "Could not load Projects from the host.",
    );
  }
  const bootstrap = decodeHostAnswer(ProjectBootstrap)(await response.json());
  return [...bootstrap.active, ...bootstrap.archived].find(
    (project) => String(project.id) === projectId,
  );
}

/**
 * Drops a Project's retained image or video generation choice ("Ask again"),
 * returning the updated Project or a typed refusal.
 */
export async function clearMobileProjectGenerationChoice(
  transport: MobileRemoteTransport,
  input: {
    readonly projectId: string;
    readonly expectedVersion: number;
    readonly media: "image" | "video";
  },
): Promise<
  | { readonly status: "cleared"; readonly project: Project }
  | { readonly status: "refused"; readonly message: string }
> {
  const command = decodeProjectCommand({
    kind: "change-project-image-generation-choice",
    projectId: decodeProjectId(input.projectId),
    expectedVersion: input.expectedVersion,
    ...(input.media === "video" ? { media: "video" as const } : {}),
  });
  const response = await transport.authenticatedFetch({
    method: "POST",
    path: "/api/projects/commands",
    body: JSON.stringify(command),
    contentType: "application/json",
  });
  const body = await response.json().catch(() => undefined);
  if (!response.ok) {
    const failure = projectFailureParts(body);
    return {
      status: "refused",
      message:
        failure.message ??
        (response.status === 401 || response.status === 403
          ? "Only a device you paired with full access can change this setting."
          : "Could not clear the saved generation choice."),
    };
  }
  const decoded = decodeHostAnswer(ProjectCommandResult)(body);
  if (decoded.kind !== "project-image-generation-choice-changed") {
    return {
      status: "refused",
      message: "The host did not confirm clearing the saved generation choice.",
    };
  }
  return { status: "cleared", project: decoded.project };
}

/**
 * Ask the host for a private folder. The legacy command remains the default
 * for callers that need a folder binding and for older hosts.
 */
interface MobileScratchInput {
  readonly title: string;
  readonly projectId?: string;
}

export function createMobileScratchProject(
  transport: MobileRemoteTransport,
  input: MobileScratchInput & { readonly projectType: typeof THREAD_ROUTE.checkout },
): Promise<
  MobileScratchProjectCreateResult<MobileCheckoutProjectOption | MobileFolderProjectOption>
>;
export function createMobileScratchProject(
  transport: MobileRemoteTransport,
  input: MobileScratchInput & { readonly projectType?: never },
): Promise<MobileScratchProjectCreateResult>;
export async function createMobileScratchProject(
  transport: MobileRemoteTransport,
  input: MobileScratchInput & { readonly projectType?: typeof THREAD_ROUTE.checkout },
): Promise<
  MobileScratchProjectCreateResult<MobileCheckoutProjectOption | MobileFolderProjectOption>
> {
  const trimmed = input.title.replace(/\s+/g, " ").trim();
  const title = trimmed.length === 0 ? NEW_THREAD_TITLE : trimmed.slice(0, 200);
  const projectId = decodeProjectId(input.projectId ?? globalThis.crypto.randomUUID());
  const command = decodeProjectCommand({
    kind: "create-scratch-project",
    projectId,
    expectedVersion: 0,
    hostId: LOCAL_HOST_ID,
    title,
    ...(input.projectType === THREAD_ROUTE.checkout ? { projectType: THREAD_ROUTE.checkout } : {}),
  });
  const response = await transport.authenticatedFetch({
    method: "POST",
    path: "/api/projects/commands",
    body: JSON.stringify(command),
  });
  const body = await response.json().catch(() => undefined);
  if (!response.ok) {
    const failure = projectFailureParts(body);
    // Older hosts reject the extra command field at decode time, before
    // attempting creation. Never retry a policy refusal or ambiguous response.
    if (
      input.projectType === THREAD_ROUTE.checkout &&
      response.status === 400 &&
      typeof body === "object" &&
      body !== null &&
      Object.keys(body).length === 2 &&
      "category" in body &&
      "message" in body &&
      body.category === "invalid" &&
      body.message === "Project command is invalid."
    ) {
      return createMobileScratchProject(transport, { title, projectId });
    }
    return {
      status: "refused",
      reason:
        response.status === 401 || response.status === 403 || failure.category === "unauthorized"
          ? "unauthorized"
          : failure.category === "unsupported"
            ? "unsupported"
            : "unavailable",
      message:
        failure.message ??
        (response.status === 401 || response.status === 403
          ? "Only a device you paired with full access can start a thread with its own folder."
          : "This computer could not make a folder for this thread."),
    };
  }
  const decoded = decodeHostAnswer(ProjectCommandResult)(body);
  if (decoded.kind !== "scratch-project-created") {
    return {
      status: "refused",
      reason: "unavailable",
      message: "The host returned an unexpected response when creating the thread's folder.",
    };
  }
  const project = scratchOptionFromProject(decoded.project);
  if (
    project === undefined ||
    project.origin !== "scratch" ||
    project.projectId !== projectId ||
    decoded.project.type !== (input.projectType ?? THREAD_ROUTE.folder)
  ) {
    return {
      status: "refused",
      reason: "unavailable",
      message: "The host did not return the requested private folder.",
    };
  }
  return {
    status: "created",
    project,
    ...(decoded.warning === undefined ? {} : { warning: decoded.warning }),
  };
}

/**
 * Promote a scratch folder into a regular Project in place.
 * The host re-checks that the Project is a scratch folder, validates the folder
 * if Git is initialized, and verifies that this device acts as the host's person.
 */
export async function promoteMobileScratchProject(
  transport: MobileRemoteTransport,
  input: {
    readonly projectId: string;
    readonly expectedVersion: number;
    readonly name: string;
    readonly initializeGit?: boolean;
  },
): Promise<MobileScratchProjectPromoteResult> {
  const name = input.name.trim();
  if (name.length === 0) {
    return { status: "refused", reason: "invalid", message: "Choose a name for the Project." };
  }
  const command = decodeProjectCommand({
    kind: "promote-scratch-project",
    projectId: decodeProjectId(input.projectId),
    expectedVersion: input.expectedVersion,
    name,
    ...(input.initializeGit === true ? { initializeGit: true as const } : {}),
  });
  const response = await transport.authenticatedFetch({
    method: "POST",
    path: "/api/projects/commands",
    body: JSON.stringify(command),
  });
  const body = await response.json().catch(() => undefined);
  if (!response.ok) {
    const failure = projectFailureParts(body);
    return {
      status: "refused",
      reason:
        response.status === 401 || response.status === 403 || failure.category === "unauthorized"
          ? "unauthorized"
          : response.status === 409 || failure.category === "conflict"
            ? "conflict"
            : response.status === 400 || failure.category === "invalid"
              ? "invalid"
              : "unavailable",
      message:
        failure.message ??
        (response.status === 401 || response.status === 403
          ? "Only a device you paired with full access can turn a thread into a Project."
          : "This computer could not turn this thread into a Project."),
    };
  }
  const decoded = decodeHostAnswer(ProjectCommandResult)(body);
  if (decoded.kind !== "scratch-project-promoted") {
    return {
      status: "refused",
      reason: "unavailable",
      message: "The host returned an unexpected response when promoting the Project.",
    };
  }
  const project = scratchOptionFromProject(decoded.project);
  if (
    project === undefined ||
    project.projectId !== input.projectId ||
    project.origin === "scratch"
  ) {
    return {
      status: "refused",
      reason: "unavailable",
      message: "The host did not return the promoted Project.",
    };
  }
  return { status: "promoted", project };
}

function projectFailureParts(body: unknown): {
  readonly category?: string;
  readonly message?: string;
} {
  if (typeof body !== "object" || body === null) return {};
  const record = body as Record<string, unknown>;
  return {
    ...(typeof record.category === "string" ? { category: record.category } : {}),
    ...(typeof record.message === "string" && record.message.trim().length > 0
      ? { message: record.message }
      : typeof record.error === "string" && record.error.trim().length > 0
        ? { message: record.error }
        : {}),
  };
}

/**
 * `serverProjects` is the computer's already-read server Projects, so a screen
 * that builds both the folder and checkout lists reads them once.
 */
export async function fetchMobileFolderProjects(
  transport: MobileRemoteTransport,
  serverProjectsRead?: ReadonlyArray<ServerProjectEntry>,
): Promise<ReadonlyArray<MobileFolderProjectOption>> {
  const [response, serverProjects] = await Promise.all([
    transport.authenticatedFetch({
      method: "GET",
      path: "/api/projects/bootstrap",
    }),
    serverProjectsRead ?? fetchMobileServerProjects(transport),
  ]);
  if (!response.ok) {
    throw new MobileInboxFailure(
      response.status === 403 ? "rejected" : "unavailable",
      "Could not load Projects from the host.",
    );
  }
  let local: ReadonlyArray<MobileFolderProjectOption>;
  try {
    const bootstrap = decodeHostAnswer(ProjectBootstrap)(await response.json());
    // Marks are given out over every Project, the archived ones too.
    local = listMobileFolderProjects([...bootstrap.active, ...bootstrap.archived]);
  } catch {
    throw new MobileInboxFailure("unavailable", "Host returned an invalid project bootstrap.");
  }
  const seen = new Set(local.map((project) => project.projectId));
  const remote: MobileFolderProjectOption[] = [];
  for (const entry of serverProjects) {
    if (entry.mode !== THREAD_ROUTE.folder || entry.workBindingRevisionId === undefined) continue;
    const projectId = String(entry.id);
    if (seen.has(projectId)) continue;
    seen.add(projectId);
    remote.push({
      projectId,
      name: entry.name,
      bindingRevisionId: String(entry.workBindingRevisionId),
      onServer: true,
      ...(entry.actions === undefined || entry.actions.length === 0
        ? {}
        : { actions: entry.actions }),
      ...(entry.developerTools?.enabled === true ? { developerToolsEnabled: true } : {}),
      ...(entry.cloudMachine === undefined ? {} : { cloudMachine: entry.cloudMachine }),
    });
  }
  return remote.length === 0 ? local : [...local, ...remote];
}

async function decodeJson<T>(
  response: Response,
  decode: (value: unknown) => T,
  failureMessage: string,
): Promise<T> {
  if (!response.ok) {
    throw new MobileInboxFailure(
      response.status === 403 ? "rejected" : "unavailable",
      failureMessage,
    );
  }
  try {
    return decode(await response.json());
  } catch {
    throw new MobileInboxFailure(
      "unavailable",
      `${failureMessage} The host returned an invalid response.`,
    );
  }
}

/**
 * The host-owned folder thread, archived or not, or unavailable. The list read
 * leaves archived threads out, so a thread opened from search or the Archive
 * page needs its own read; a host that predates it answers 404 and still lists
 * every thread in bootstrap.
 */
export async function loadMobileFolderThread(
  transport: MobileRemoteTransport,
  threadId: string,
): Promise<ThreadWithFolderGrant> {
  const single = await transport.authenticatedFetch({
    method: "GET",
    path: `/api/work/threads/${encodeURIComponent(threadId)}`,
  });
  if (single.status !== 404) {
    if (single.status === 400) {
      throw new MobileInboxFailure("unavailable", "This thread is not available on this host.");
    }
    return (
      await decodeJson(
        single,
        decodeHostAnswer(FolderThreadView),
        "Could not load the thread from the host.",
      )
    ).thread;
  }
  const bootstrap = await decodeJson(
    await transport.authenticatedFetch({ method: "GET", path: "/api/work/threads/bootstrap" }),
    decodeHostAnswer(FolderThreadBootstrap),
    "Could not load threads from the host.",
  );
  const thread = bootstrap.threads.find((entry) => String(entry.id) === threadId);
  if (thread === undefined) {
    throw new MobileInboxFailure("unavailable", "This thread is not available on this host.");
  }
  return thread;
}

/** The durable turns of a folder thread, oldest first. */
export async function loadMobileFolderTranscript(
  transport: MobileRemoteTransport,
  threadId: string,
): Promise<FolderThreadTranscript> {
  const transcript = await decodeJson(
    await transport.authenticatedFetch({
      method: "GET",
      path: `/api/work/turns/transcript/${encodeURIComponent(threadId)}`,
    }),
    decodeHostAnswer(FolderThreadTranscript),
    "Could not load the transcript from the host.",
  );
  if (String(transcript.threadId) !== threadId) {
    throw new MobileInboxFailure(
      "unavailable",
      "The host returned the transcript for a different thread.",
    );
  }
  return transcript;
}

/** How many folder turns the phone reads per window; the host answers at most 64. */
export const MOBILE_WORK_WINDOW_TURNS = 30;

/** One run of a folder thread's turns and whether the thread holds earlier ones. */
export interface MobileFolderTurns {
  readonly turns: ReadonlyArray<FolderTurnState>;
  readonly hasEarlier: boolean;
  /**
   * The live frame these turns are current to: what `followMobileFolderTurns`
   * asks after. Absent for a page of earlier turns and for a host without the
   * window read, whose turns are followed by reading them again.
   */
  readonly liveCursor?: number;
}

/**
 * A folder thread's newest window of turns, or the page before `before` (the
 * request id of the oldest turn the phone holds). The transcript route lists
 * every turn on the host and has no byte bound, so only a host without the
 * window read, which answers 404, is read that way.
 */
export async function loadMobileFolderTurns(
  transport: MobileRemoteTransport,
  threadId: string,
  options: {
    readonly before?: string;
    /** How many turns at the most; a whole window when it is left out. */
    readonly limit?: number;
  } = {},
): Promise<MobileFolderTurns> {
  const response = await transport.authenticatedFetch({
    method: "GET",
    path: `/api/work/turns/window/${encodeURIComponent(threadId)}`,
    query: `?limit=${String(options.limit ?? MOBILE_WORK_WINDOW_TURNS)}${
      options.before === undefined ? "" : `&before=${encodeURIComponent(options.before)}`
    }`,
  });
  if (response.status === 404) {
    if (options.before !== undefined) {
      throw new MobileInboxFailure("unavailable", "This host cannot load earlier messages.");
    }
    const transcript = await loadMobileFolderTranscript(transport, threadId);
    return { turns: transcript.turns, hasEarlier: false };
  }
  const window = await decodeJson(
    response,
    decodeHostAnswer(FolderThreadTranscriptWindow),
    "Could not load the transcript from the host.",
  );
  if (String(window.threadId) !== threadId) {
    throw new MobileInboxFailure(
      "unavailable",
      "The host returned the transcript for a different thread.",
    );
  }
  return {
    turns: window.turns,
    hasEarlier: window.hasEarlier,
    ...(options.before === undefined ? { liveCursor: window.liveCursor } : {}),
  };
}

/** How a live read of a folder thread's turns ended. */
export type MobileWorkFollow =
  /** The stream was open, and the host or the way to it closed it. */
  | { readonly status: "closed" }
  /** A host without the stream: the turns are read again instead. */
  | { readonly status: "unsupported" };

/**
 * Follows a folder thread's running turn over one held answer. The host sends
 * each change as it happens, and `onFrames` gets those that arrived together
 * at once. A `snapshot-required` frame says the frames no longer follow the
 * turns held: the caller reads them again. `onHeard` is told each time
 * anything arrives, the host's blank lines too, so a caller can tell a quiet
 * turn from a connection that went silent. A broken stream throws; what came
 * before it was handed over.
 */
export async function followMobileFolderTurns(input: {
  readonly transport: MobileRemoteTransport;
  readonly threadId: string;
  /** The live frame the held turns are current to. */
  readonly afterSequence: number;
  readonly signal: AbortSignal;
  readonly onFrames: (frames: ReadonlyArray<FolderTurnStreamFrame>) => void;
  readonly onHeard?: () => void;
}): Promise<MobileWorkFollow> {
  const response = await input.transport.authenticatedFetch({
    method: "GET",
    path: `/api/work/turns/stream/${encodeURIComponent(input.threadId)}`,
    query: `?afterSequence=${String(input.afterSequence)}`,
    headers: { accept: `application/x-ndjson, ${HELD_STREAM_MEDIA_TYPE}` },
    signal: input.signal,
  });
  if (response.status === 404) return { status: "unsupported" };
  if (!response.ok) {
    throw new MobileInboxFailure(
      response.status === 403 ? "rejected" : "unavailable",
      "Could not follow the turn on the host.",
    );
  }
  input.onHeard?.();
  for await (const frames of iterateFolderTurnNdjson(response, {
    threadId: input.threadId,
    afterSequence: input.afterSequence,
    signal: input.signal,
    invalid: (message) => new MobileInboxFailure("unavailable", message),
    ...(input.onHeard === undefined ? {} : { onBytes: input.onHeard }),
  })) {
    input.onFrames(frames);
  }
  return { status: "closed" };
}

/**
 * Start a turn on an existing folder thread. Authority is the thread's own:
 * its Project, binding, working directory, provider, and model, confined to
 * the project root. The phone chooses none of it, so a follow-up can never
 * reach past what the thread was created with.
 */
export async function sendMobileFolderTurn(input: {
  /** The person typed the prompt into the composer; a claim, believed only on their own routes. */
  readonly typedByPerson?: true;
  readonly transport: MobileRemoteTransport;
  readonly thread: ThreadWithFolderGrant;
  readonly prompt: string;
  /** Images already staged for this thread with `uploadMobileFolderAttachment`. */
  readonly attachmentIds?: ReadonlyArray<string>;
  /** Relative `@file` paths picked in the composer; the host classifies and reads them. */
  readonly fileMentionPaths?: ReadonlyArray<string>;
  /** Side Chat replies in this draft; the host checks each again before it sends. */
  readonly sideChatReturns?: ReadonlyArray<SideChatDraftReturnReference>;
  /** Explicitly starts a fresh provider session after an external tool catalog change. */
  readonly toolCatalogHandoff?: boolean;
  /** Explicit per-turn computer-use destination (e.g. a ready disposable desktop lease). */
  readonly computerUseDestination?: ComputerUseDestinationSelection;
}): Promise<FolderTurnState> {
  const prompt = input.prompt.trim();
  if (prompt.length === 0) {
    throw new MobileInboxFailure("unavailable", "Prompt text is required.");
  }
  if (input.thread.bindingRevisionId === undefined) {
    throw new MobileInboxFailure(
      "unavailable",
      "This thread has no linked folder. Continue it on the host.",
    );
  }
  let command: StartFolderThreadTurnCommand;
  try {
    command = decodeStartFolderThreadTurnCommand({
      kind: THREAD_COMMAND.folder.startTurn,
      requestId: globalThis.crypto.randomUUID(),
      threadId: input.thread.id,
      turnId: globalThis.crypto.randomUUID(),
      prompt,
      ...(input.typedByPerson === true ? { typedByPerson: true as const } : {}),
      authority: {
        hostId: LOCAL_HOST_ID,
        projectId: input.thread.projectId,
        bindingRevisionId: input.thread.bindingRevisionId,
        workingDirectory: input.thread.workingDirectory ?? ".",
        confinementPosture: "project-root-confined",
        providerInstanceId: input.thread.providerInstanceId,
        modelId: input.thread.modelId,
      },
      ...(input.attachmentIds === undefined || input.attachmentIds.length === 0
        ? {}
        : { attachmentIds: [...input.attachmentIds] }),
      ...(input.fileMentionPaths === undefined || input.fileMentionPaths.length === 0
        ? {}
        : { fileMentionPaths: [...input.fileMentionPaths] }),
      ...(input.sideChatReturns === undefined || input.sideChatReturns.length === 0
        ? {}
        : { sideChatReturns: [...input.sideChatReturns] }),
      ...(input.toolCatalogHandoff === true ? { toolCatalogHandoff: true } : {}),
      ...(input.computerUseDestination === undefined
        ? {}
        : { computerUseDestination: input.computerUseDestination }),
    });
  } catch {
    throw new MobileInboxFailure("unavailable", "The turn could not be prepared.");
  }
  const response = await postWithTypedClaim(command, (body) =>
    input.transport.authenticatedFetch({
      method: "POST",
      path: THREAD_COMMAND_PATH.startFolderTurn,
      body: serializeThreadCommand(body),
    }),
  );
  if (!response.ok) {
    const parsed = (await response.json().catch(() => undefined)) as
      | { readonly category?: unknown; readonly message?: unknown }
      | undefined;
    if (parsed?.category === "tools-changed") {
      throw new MobileInboxFailure(
        "tools-changed",
        typeof parsed.message === "string" && parsed.message.length > 0
          ? parsed.message
          : "Tools changed since this session started.",
      );
    }
    throw new MobileInboxFailure(
      response.status === 403 ? "rejected" : "unavailable",
      "The turn could not be started on the host.",
    );
  }
  const result = await decodeJson(
    response,
    decodeHostAnswer(FolderTurnLookupResult),
    "The turn could not be started on the host.",
  );
  if (result.kind !== "accepted") {
    throw new MobileInboxFailure("unavailable", "The host did not accept the turn.");
  }
  return result.turn;
}

/** Create a folder thread on the host without starting a turn. */
export async function createMobileFolderThread(input: {
  readonly transport: MobileRemoteTransport;
  readonly projectId: string;
  readonly title: string;
  readonly providerInstanceId: string;
  readonly modelId: string;
  readonly bindingRevisionId: string;
  readonly workingDirectory?: string;
  readonly threadId?: string;
  readonly modelOptionValues?: ProviderModelOptionValues;
  readonly terminalSession?: TerminalSessionImportRequest;
}): Promise<MobileInboxRow> {
  const thread = await createFolderThreadOnHost(input);
  return folderRow(input.transport.hostId, thread);
}

async function createFolderThreadOnHost(input: {
  readonly transport: MobileRemoteTransport;
  readonly projectId: string;
  readonly title: string;
  readonly providerInstanceId: string;
  readonly modelId: string;
  readonly bindingRevisionId: string;
  readonly workingDirectory?: string;
  readonly threadId?: string;
  readonly modelOptionValues?: ProviderModelOptionValues;
  readonly terminalSession?: TerminalSessionImportRequest;
}): Promise<ThreadWithFolderGrant> {
  const title = input.title.trim();
  if (title.length === 0) {
    throw new MobileInboxFailure("unavailable", "Enter a thread title.");
  }
  const threadId = input.threadId ?? globalThis.crypto.randomUUID();
  const response = await input.transport.authenticatedFetch({
    method: "POST",
    path: THREAD_COMMAND_PATH.folder,
    body: serializeThreadCommand({
      kind: THREAD_COMMAND.folder.create,
      threadId,
      projectId: input.projectId,
      title,
      providerInstanceId: input.providerInstanceId,
      modelId: input.modelId,
      ...(input.modelOptionValues === undefined
        ? {}
        : { modelOptionValues: input.modelOptionValues }),
      // Commands execute on the host; "local" is the host's own HostId.
      hostId: LOCAL_HOST_ID,
      bindingRevisionId: input.bindingRevisionId,
      ...(input.workingDirectory === undefined ? {} : { workingDirectory: input.workingDirectory }),
      ...(input.terminalSession === undefined ? {} : { terminalSession: input.terminalSession }),
    }),
  });
  if (!response.ok) {
    throw new MobileInboxFailure(
      response.status === 403 ? "rejected" : "unavailable",
      "Could not create a thread on the host.",
    );
  }
  let result: FolderThreadCommandResult;
  try {
    result = decodeHostAnswer(FolderThreadCommandResult)(await response.json());
  } catch {
    throw new MobileInboxFailure(
      "unavailable",
      "The host returned an invalid response when creating the thread.",
    );
  }
  if ("category" in result) {
    throw new MobileInboxFailure("unavailable", result.message);
  }
  if (result.kind !== "thread-created") {
    throw new MobileInboxFailure(
      "unavailable",
      "The host did not confirm that the thread was created.",
    );
  }
  return result.thread;
}

/**
 * Create a folder thread from a prompt and send that prompt as its first turn.
 * A thread whose first turn fails to start is still created and listed; the
 * failure says so, rather than reporting a thread that silently swallowed
 * what the user typed.
 */
export async function createMobileFolderThreadWithFirstTurn(input: {
  /** The person typed the prompt into the composer; a claim, believed only on their own routes. */
  readonly typedByPerson?: true;
  readonly transport: MobileRemoteTransport;
  readonly prompt: string;
  readonly projectId: string;
  readonly providerInstanceId: string;
  readonly modelId: string;
  readonly bindingRevisionId: string;
  readonly workingDirectory?: string;
  readonly modelOptionValues?: ProviderModelOptionValues;
  readonly terminalSession?: TerminalSessionImportRequest;
  /** When true, designates the created folder thread as the Project's coordinator before its first turn. */
  readonly coordinator?: boolean;
  /**
   * Told as soon as the host has made the thread, before its first turn: a
   * turn that then fails to start still leaves a thread the caller can name.
   */
  readonly onCreated?: (row: MobileInboxRow) => void;
  /**
   * Uploads what the first message carries once the thread exists, since an
   * attachment is held under its thread's authority, and answers their ids.
   */
  readonly attach?: (threadId: string) => Promise<ReadonlyArray<string>>;
}): Promise<MobileInboxRow> {
  const trimmed = input.prompt.trim();
  if (trimmed.length === 0) {
    throw new MobileInboxFailure("unavailable", "Prompt text is required.");
  }
  let designationVersion: number | undefined;
  if (input.coordinator === true) {
    const view = await loadMobileWorkCoordinator(input.transport, input.projectId);
    if (view.designation.kind === "designated") {
      throw new MobileInboxFailure(
        "rejected",
        "This Project already has an active coordinator thread.",
      );
    }
    designationVersion = view.designationVersion;
  }
  const thread = await createFolderThreadOnHost({
    transport: input.transport,
    projectId: input.projectId,
    title: titleFromPrompt(trimmed),
    providerInstanceId: input.providerInstanceId,
    modelId: input.modelId,
    bindingRevisionId: input.bindingRevisionId,
    ...(input.workingDirectory === undefined ? {} : { workingDirectory: input.workingDirectory }),
    ...(input.modelOptionValues === undefined
      ? {}
      : { modelOptionValues: input.modelOptionValues }),
    ...(input.terminalSession === undefined ? {} : { terminalSession: input.terminalSession }),
  });
  let isCoordinator = false;
  if (input.coordinator === true && designationVersion !== undefined) {
    const designated = await designateMobileWorkCoordinator(input.transport, {
      projectId: input.projectId,
      threadId: String(thread.id),
      expectedVersion: designationVersion,
    });
    if (designated.status === "refused") {
      input.onCreated?.(folderRow(input.transport.hostId, thread));
      throw new MobileInboxFailure("rejected", designated.message);
    }
    isCoordinator = designated.status === "designated";
  }
  const row = folderRow(input.transport.hostId, thread, isCoordinator);
  input.onCreated?.(row);
  try {
    const attachmentIds = input.attach === undefined ? [] : await input.attach(String(thread.id));
    await sendMobileFolderTurn({
      transport: input.transport,
      // The create command named the binding; a host that omits it from the
      // created thread still authorised exactly that binding.
      thread: {
        ...thread,
        bindingRevisionId:
          thread.bindingRevisionId ?? decodeBindingRevisionId(input.bindingRevisionId),
      },
      prompt: trimmed,
      ...(input.typedByPerson === true ? { typedByPerson: true as const } : {}),
      ...(attachmentIds.length === 0 ? {} : { attachmentIds }),
    });
  } catch (cause) {
    throw new MobileInboxFailure(
      cause instanceof MobileInboxFailure ? cause.category : "unavailable",
      "The thread was created, but its first turn could not start. Open it and send again.",
    );
  }
  return row;
}

/**
 * The folder thread's requests waiting on a person, oldest first. The host scopes
 * the list to what this device may answer; the phone filters nothing in.
 */
export async function listMobileWorkRequests(
  transport: MobileRemoteTransport,
  thread: { readonly threadId: string; readonly projectId: string },
  signal?: AbortSignal,
): Promise<ReadonlyArray<WorkRequest>> {
  const read = (reads: boolean) =>
    transport.authenticatedFetch({
      method: "GET",
      path: "/api/work/requests",
      query: `?${new URLSearchParams({
        projectId: thread.projectId,
        threadId: thread.threadId,
        // The phone shows Allow for this session, so it asks for `answers`.
        ...(reads ? { reads: APPROVAL_ANSWERS_READ } : {}),
      }).toString()}`,
      ...(signal === undefined ? {} : { signal }),
    });
  const asked = await read(true);
  // An older host refuses a query word it does not know.
  const list = await decodeJson(
    asked.status === 400 ? await read(false) : asked,
    decodeHostAnswer(WorkRequestList),
    "Could not load the thread's requests from the host.",
  );
  return list.requests.filter(
    (request) => request.status === "pending" && String(request.threadId) === thread.threadId,
  );
}

/**
 * What the host did with a phone's answer to a Work request. A refusal is the
 * host's own sentence (answered elsewhere, its version moved, the thread's
 * permissions changed since it asked), so a card says why instead of offering
 * the same answer again as though it were lost on the way.
 */
export type MobileWorkRequestAnswer =
  | { readonly status: "answered"; readonly result: WorkRequestCommandResult }
  | { readonly status: "refused"; readonly message: string };

/**
 * Answers a pending Work approval. The host applies what approving means (a
 * level change moves the thread through its ordinary access rule) and
 * journals the answer as this device; the phone sends only yes or no and the
 * version it read.
 */
export async function resolveMobileWorkApproval(input: {
  readonly transport: MobileRemoteTransport;
  readonly request: Pick<WorkRequest, "requestId" | "version">;
  readonly approved: boolean;
  /** With an allow on a request that offers it: Allow for this session. */
  readonly keepForSession?: boolean;
  /** With a denial on a request that takes one: why, for the agent. */
  readonly declineReason?: string;
}): Promise<MobileWorkRequestAnswer> {
  return sendWorkRequestCommand(input.transport, {
    kind: "resolve-work-request",
    requestId: input.request.requestId,
    expectedVersion: input.request.version,
    resolution: { kind: "approval", approved: input.approved },
    ...(input.approved && input.keepForSession === true ? { keepForSession: true as const } : {}),
    ...(!input.approved && input.declineReason !== undefined
      ? { declineReason: input.declineReason }
      : {}),
  });
}

/**
 * Answers a provider's question: the chosen option's words or the person's
 * own, or a questionnaire's whole response. The host checks the answer
 * against the question it recorded and hands the provider its own option
 * value; the phone sends what the person chose and the version it read.
 */
export async function answerMobileWorkQuestion(input: {
  readonly transport: MobileRemoteTransport;
  readonly request: Pick<WorkRequest, "requestId" | "version">;
  readonly answer: string | QuestionnaireResponse;
}): Promise<MobileWorkRequestAnswer> {
  return sendWorkRequestCommand(input.transport, {
    kind: "resolve-work-request",
    requestId: input.request.requestId,
    expectedVersion: input.request.version,
    resolution: { kind: "user-input", answer: input.answer },
  });
}

/** Ends the turn's questionnaire without an answer, as the desktop's Dismiss does. */
export async function dismissMobileWorkQuestion(input: {
  readonly transport: MobileRemoteTransport;
  readonly request: Pick<WorkRequest, "requestId" | "version">;
}): Promise<MobileWorkRequestAnswer> {
  return sendWorkRequestCommand(input.transport, {
    kind: "cancel-work-request",
    requestId: input.request.requestId,
    expectedVersion: input.request.version,
  });
}

async function sendWorkRequestCommand(
  transport: MobileRemoteTransport,
  candidate: unknown,
): Promise<MobileWorkRequestAnswer> {
  let command: WorkRequestCommand;
  try {
    command = decodeWorkRequestCommand(candidate);
  } catch {
    // Work request text refuses paths and links, so a typed answer holding
    // one is refused before it is sent, in words the person can act on.
    return { status: "refused", message: "The answer contains text that cannot be sent." };
  }
  const response = await transport.authenticatedFetch({
    method: "POST",
    path: "/api/work/requests/commands",
    body: JSON.stringify(command),
    contentType: "application/json",
  });
  if (!response.ok) {
    const failure = await response
      .json()
      .then((body: unknown) => decodeWorkRequestFailure(body))
      .catch(() => undefined);
    if (failure !== undefined) return { status: "refused", message: failure.message };
    throw new MobileInboxFailure(
      response.status === 403 ? "rejected" : "unavailable",
      "The host did not take that answer.",
    );
  }
  const result = await decodeJson(
    response,
    decodeHostAnswer(WorkRequestCommandResult),
    "The host did not take that answer.",
  );
  return { status: "answered", result };
}

/** One pending worker proposal from a Work coordinator, with the version a decision echoes. */
export type MobileWorkCoordinatorProposal = WorkCoordinatorView["proposals"][number];

export function mobileWorkCoordinatorProposalLevel(
  entry: MobileWorkCoordinatorProposal,
): WorkCoordinatorWorkerLevel {
  return entry.proposal.workerOptions?.access ?? "ask-first";
}

/** Reads a folder Project's coordinator designation and proposals over a remote session. */
export async function loadMobileWorkCoordinator(
  transport: MobileRemoteTransport,
  projectId: string,
): Promise<WorkCoordinatorView> {
  const validated = decodeProjectId(projectId);
  return decodeJson(
    await transport.authenticatedFetch({
      method: "GET",
      path: `/api/work/coordinator/${encodeURIComponent(String(validated))}`,
    }),
    decodeHostAnswer(WorkCoordinatorViewSchema),
    "Could not load the coordinator from the host.",
  );
}

/** Reads a Work coordinator thread's own pending worker proposals. */
export async function loadMobileWorkCoordinatorProposals(
  transport: MobileRemoteTransport,
  thread: Pick<ThreadWithFolderGrant, "id" | "projectId">,
): Promise<ReadonlyArray<MobileWorkCoordinatorProposal>> {
  const view = await loadMobileWorkCoordinator(transport, String(thread.projectId));
  return view.proposals.filter(
    (entry) =>
      entry.proposal.status === "pending" &&
      String(entry.proposal.coordinatorThreadId) === String(thread.id),
  );
}

/** Designates a folder thread as its Project's coordinator (host-person paired device only). */
export async function designateMobileWorkCoordinator(
  transport: MobileRemoteTransport,
  input: {
    readonly projectId: string;
    readonly threadId: string;
    readonly expectedVersion: number;
    readonly workerLevel?: WorkCoordinatorWorkerLevel;
  },
): Promise<WorkCoordinatorCommandOutcome> {
  const command = decodeWorkCoordinatorCommand({
    kind: "designate-work-coordinator-thread",
    projectId: decodeProjectId(input.projectId),
    threadId: decodeThreadId(input.threadId),
    expectedVersion: input.expectedVersion,
    ...(input.workerLevel === undefined ? {} : { workerLevel: input.workerLevel }),
  });
  return decodeJson(
    await transport.authenticatedFetch({
      method: "POST",
      path: "/api/work/coordinator/commands",
      body: JSON.stringify(command),
      contentType: "application/json",
    }),
    decodeHostAnswer(WorkCoordinatorCommandOutcomeSchema),
    "Could not update the coordinator on the computer.",
  );
}

export type MobileWorkCoordinatorProposalApproval =
  | { readonly status: "approved"; readonly thread: ThreadWithFolderGrant }
  | {
      readonly status: "not-started";
      readonly thread: ThreadWithFolderGrant;
      readonly message: string;
    }
  | { readonly status: "refused"; readonly message: string };

/**
 * Approves a Work coordinator's pending worker proposal as it was asked for and
 * starts the worker's first turn.
 */
export async function approveMobileWorkCoordinatorProposal(input: {
  readonly transport: MobileRemoteTransport;
  readonly entry: MobileWorkCoordinatorProposal;
  readonly coordinator: ThreadWithFolderGrant;
  readonly uuid?: () => string;
}): Promise<MobileWorkCoordinatorProposalApproval> {
  const { entry, coordinator } = input;
  const { proposal } = entry;
  if (
    proposal.status !== "pending" ||
    String(proposal.coordinatorThreadId) !== String(coordinator.id) ||
    String(proposal.projectId) !== String(coordinator.projectId)
  ) {
    return {
      status: "refused",
      message: "This proposal is no longer waiting in this coordinator. Refresh before deciding.",
    };
  }
  const bindingRevisionId = coordinator.bindingRevisionId;
  if (bindingRevisionId === undefined) {
    return {
      status: "refused",
      message: "This coordinator thread has no active Project folder binding.",
    };
  }
  const threadId = decodeThreadId((input.uuid ?? (() => globalThis.crypto.randomUUID()))());
  const level = mobileWorkCoordinatorProposalLevel(entry);
  const workingDirectory =
    proposal.workerOptions?.workingDirectory ??
    coordinator.workingDirectory ??
    decodeThreadWorkingDirectory(".");
  const workingFolderId = proposal.workerOptions?.workingFolderId ?? coordinator.workingFolderId;
  const providerInstanceId =
    proposal.workerOptions?.providerInstanceId ?? coordinator.providerInstanceId;
  const modelId = proposal.workerOptions?.modelId ?? coordinator.modelId;
  const creation: CreateFolderThreadCommand = {
    kind: THREAD_COMMAND.folder.create,
    threadId,
    hostId: LOCAL_HOST_ID,
    projectId: proposal.projectId,
    title: proposal.title,
    providerInstanceId,
    modelId,
    ...(proposal.workerOptions?.modelOptionValues !== undefined &&
    proposal.workerOptions.providerInstanceId !== undefined &&
    proposal.workerOptions.modelId !== undefined
      ? { modelOptionValues: proposal.workerOptions.modelOptionValues }
      : {}),
    bindingRevisionId,
    workingDirectory,
    ...(workingFolderId === undefined ? {} : { workingFolderId }),
    access: level,
    ...(coordinator.fullAccessSandbox === true && level === "full-access"
      ? { fullAccessSandbox: true }
      : {}),
  };
  let outcome: WorkCoordinatorProposalOutcome;
  try {
    const command = decodeWorkCoordinatorProposalCommand({
      kind: "confirm-work-coordinator-proposal",
      proposalId: proposal.id,
      expectedVersion: entry.proposalVersion,
      creation,
    });
    outcome = await decodeJson(
      await input.transport.authenticatedFetch({
        method: "POST",
        path: "/api/work/coordinator/proposals/commands",
        body: serializeThreadCommand(command),
        contentType: "application/json",
      }),
      decodeHostAnswer(WorkCoordinatorProposalOutcomeSchema),
      "The proposal decision could not reach the host.",
    );
  } catch (cause) {
    return {
      status: "refused",
      message:
        cause instanceof MobileInboxFailure
          ? cause.message
          : "The proposal decision could not reach the host.",
    };
  }
  if (outcome.status === "refused") return { status: "refused", message: outcome.message };
  if (
    outcome.status !== "confirmed" ||
    !("kind" in outcome.creation) ||
    outcome.creation.kind !== "thread-created" ||
    String(outcome.creation.thread.id) !== String(threadId)
  ) {
    return { status: "refused", message: "The host did not confirm the worker it created." };
  }
  const created = outcome.creation.thread;
  try {
    await sendMobileFolderTurn({
      transport: input.transport,
      thread: {
        ...created,
        bindingRevisionId: created.bindingRevisionId ?? bindingRevisionId,
      },
      prompt: proposal.intent,
    });
    return { status: "approved", thread: created };
  } catch {
    return {
      status: "not-started",
      thread: created,
      message: "The worker was created, but its first message could not be sent. Open it to retry.",
    };
  }
}

/** Declines a Work coordinator's proposed worker; nothing is created. */
export async function declineMobileWorkCoordinatorProposal(input: {
  readonly transport: MobileRemoteTransport;
  readonly entry: MobileWorkCoordinatorProposal;
}): Promise<
  { readonly status: "declined" } | { readonly status: "refused"; readonly message: string }
> {
  try {
    const command = decodeWorkCoordinatorProposalCommand({
      kind: "decline-work-coordinator-proposal",
      proposalId: input.entry.proposal.id,
      expectedVersion: input.entry.proposalVersion,
    });
    const outcome = await decodeJson(
      await input.transport.authenticatedFetch({
        method: "POST",
        path: "/api/work/coordinator/proposals/commands",
        body: serializeThreadCommand(command),
        contentType: "application/json",
      }),
      decodeHostAnswer(WorkCoordinatorProposalOutcomeSchema),
      "The proposal decision could not reach the host.",
    );
    if (outcome.status === "declined") return { status: "declined" };
    return {
      status: "refused",
      message:
        outcome.status === "refused" ? outcome.message : "The host did not record the decline.",
    };
  } catch (cause) {
    return {
      status: "refused",
      message:
        cause instanceof MobileInboxFailure
          ? cause.message
          : "The proposal decision could not reach the host.",
    };
  }
}
