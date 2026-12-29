import {
  type HarnessQuestionFile,
  HARNESS_QUESTION_FILES_MEDIA_TYPE,
  type HelpersOfStartedThreads,
  type ActivateNativeHarnessFollowUp,
  NativeHarnessFollowUpActivationResult,
  NativeHarnessFollowUpPreview,
  NativeHarnessProjectRoutingOverride,
  NativeHarnessApprovalDecisionResult,
  NativeHarnessQuestionAnswerResult,
  type SteerNativeHarnessSession,
  NativeHarnessRoutingCommandResult,
  type NativeHarnessRoutingConfiguration,
  NativeHarnessRoutingSettings,
  SeesImagesAvailability,
  type NativeHarnessSessionCommand,
  NativeHarnessSessionCommandResult,
  NativeHarnessSessionView,
  NativeHarnessSessionReadView,
  type NativeHarnessChildRequestsView,
  NativeHarnessSteeringTaken,
  type ToolEgressCommand,
  ToolEgressCommandResult,
  ToolEgressThreadView,
  decodeHostAnswer,
} from "@octant/contracts";
import { bindFetchPort } from "./bindFetchPort";

export interface NativeHarnessClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}

export interface NativeHarnessClient {
  routing(signal?: AbortSignal): Promise<NativeHarnessRoutingSettings>;
  /**
   * Whether Sees images could describe an image for a thread on this model
   * in this Project now; it sends nothing.
   */
  seesImages(
    input: {
      readonly projectId?: string;
      readonly providerInstanceId: string;
      readonly modelId: string;
    },
    signal?: AbortSignal,
  ): Promise<SeesImagesAvailability>;
  updateRouting(
    input: {
      readonly configuration: NativeHarnessRoutingConfiguration;
      /** Sent only by a change to that choice; left out, the host keeps the stored one. */
      readonly helpersOfStartedThreads?: HelpersOfStartedThreads;
      /** Sent only by a change to that switch; left out, the host keeps the stored one. */
      readonly helperModelsPerThread?: boolean;
      readonly expectedVersion: number;
    },
    signal?: AbortSignal,
  ): Promise<NativeHarnessRoutingCommandResult>;
  projectRouting(
    projectId: string,
    signal?: AbortSignal,
  ): Promise<NativeHarnessProjectRoutingOverride | null>;
  /** The override and the version the next change must assert, which a cleared override keeps. */
  projectRoutingState(
    projectId: string,
    signal?: AbortSignal,
  ): Promise<{
    readonly override: NativeHarnessProjectRoutingOverride | null;
    readonly version: number;
  }>;
  setProjectRouting(
    projectId: string,
    input: {
      readonly configuration: NativeHarnessRoutingConfiguration;
      readonly expectedVersion: number;
    },
    signal?: AbortSignal,
  ): Promise<NativeHarnessRoutingCommandResult>;
  clearProjectRouting(
    projectId: string,
    expectedVersion: number,
    signal?: AbortSignal,
  ): Promise<NativeHarnessRoutingCommandResult>;
  session(threadId: string, signal?: AbortSignal): Promise<NativeHarnessSessionView | null>;
  childRequests(
    threadId: string,
    signal?: AbortSignal,
  ): Promise<NativeHarnessChildRequestsView | null>;
  command(
    threadId: string,
    command: NativeHarnessSessionCommand,
    signal?: AbortSignal,
  ): Promise<NativeHarnessSessionCommandResult>;
  previewFollowUp(
    threadId: string,
    suggestionId: string,
    signal?: AbortSignal,
  ): Promise<NativeHarnessFollowUpPreview | NativeHarnessFollowUpActivationResult>;
  activateFollowUp(
    threadId: string,
    activation: ActivateNativeHarnessFollowUp,
    signal?: AbortSignal,
  ): Promise<NativeHarnessFollowUpActivationResult>;
  answerQuestion(
    threadId: string,
    input:
      | {
          readonly questionId: string;
          readonly answer: string;
          readonly attachments?: readonly HarnessQuestionFile[];
        }
      /** A subagent's secret question: the answer goes to it in memory and is never journaled. */
      | { readonly questionId: string; readonly secretAnswer: string },
    signal?: AbortSignal,
  ): Promise<NativeHarnessQuestionAnswerResult>;
  decideApproval(
    threadId: string,
    input: {
      readonly approvalId: string;
      readonly decision: "approve" | "approve-always" | "deny";
    },
    signal?: AbortSignal,
  ): Promise<NativeHarnessApprovalDecisionResult>;
  steer(
    threadId: string,
    command: SteerNativeHarnessSession,
    signal?: AbortSignal,
  ): Promise<NativeHarnessSessionView | null>;
  takeSteering(threadId: string, signal?: AbortSignal): Promise<NativeHarnessSteeringTaken>;
  /** A checkout thread's network rules, its Project's, and its open proposals; null for any other thread. */
  egress(threadId: string, signal?: AbortSignal): Promise<ToolEgressThreadView | null>;
  egressCommand(
    threadId: string,
    command: ToolEgressCommand,
    signal?: AbortSignal,
  ): Promise<ToolEgressCommandResult>;
}

export class NativeHarnessClientFailure extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "NativeHarnessClientFailure";
    this.status = status;
  }
}

const ROUTING_PATH = "/api/native-harness/routing";
const PROJECT_ROUTING_PATH = "/api/native-harness/routing/projects";
const SEES_IMAGES_PATH = "/api/native-harness/routing/sees-images";
const SESSIONS_PATH = "/api/native-harness/sessions";
const EGRESS_PATH = "/api/native-harness/egress/threads";

/**
 * Client for the native harness surfaces: slot routing and the per-thread
 * session view. The host decides everything; this carries the window
 * capability and decodes what came back, so every surface — web, desktop,
 * phone, CLI — renders the same shapes.
 */
export function createNativeHarnessClient(
  options: NativeHarnessClientOptions,
): NativeHarnessClient {
  const fetch = bindFetchPort(options.fetch);
  const headers = (path: string) => ({
    "x-octant-window-capability": options.windowCapability,
    ...(path.startsWith(SESSIONS_PATH) ? { accept: HARNESS_QUESTION_FILES_MEDIA_TYPE } : {}),
  });
  const url = (path: string) => new URL(path, options.baseUrl).toString();
  const get = (path: string, signal?: AbortSignal) =>
    send(fetch, url(path), {
      method: "GET",
      headers: headers(path),
      ...(signal === undefined ? {} : { signal }),
    });
  const write = (
    method: "PUT" | "POST" | "DELETE",
    path: string,
    body?: unknown,
    signal?: AbortSignal,
  ) =>
    send(fetch, url(path), {
      method,
      headers: { ...headers(path), "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(signal === undefined ? {} : { signal }),
    });

  return {
    async seesImages(input, signal) {
      const query = new URLSearchParams({
        providerInstanceId: input.providerInstanceId,
        modelId: input.modelId,
        ...(input.projectId === undefined ? {} : { projectId: input.projectId }),
      });
      return decodeHostAnswer(SeesImagesAvailability)(
        await get(`${SEES_IMAGES_PATH}?${query.toString()}`, signal),
      );
    },
    async routing(signal) {
      const body = await get(ROUTING_PATH, signal);
      return decodeHostAnswer(NativeHarnessRoutingSettings)(
        (body as { settings: unknown }).settings,
      );
    },
    async updateRouting(input, signal) {
      return decodeHostAnswer(NativeHarnessRoutingCommandResult)(
        await write("PUT", ROUTING_PATH, input, signal),
      );
    },
    async projectRouting(projectId, signal) {
      const body = await get(
        `/api/native-harness/routing/projects/${encodeURIComponent(projectId)}`,
        signal,
      );
      const override = (body as { override: unknown }).override;
      return override === null || override === undefined
        ? null
        : decodeHostAnswer(NativeHarnessProjectRoutingOverride)(override);
    },
    async projectRoutingState(projectId, signal) {
      const body = (await get(
        `/api/native-harness/routing/projects/${encodeURIComponent(projectId)}`,
        signal,
      )) as { override: unknown; version?: unknown };
      return {
        override:
          body.override === null || body.override === undefined
            ? null
            : decodeHostAnswer(NativeHarnessProjectRoutingOverride)(body.override),
        version: typeof body.version === "number" ? body.version : 0,
      };
    },
    async setProjectRouting(projectId, input, signal) {
      return decodeHostAnswer(NativeHarnessRoutingCommandResult)(
        await write(
          "PUT",
          `/api/native-harness/routing/projects/${encodeURIComponent(projectId)}`,
          input,
          signal,
        ),
      );
    },
    async clearProjectRouting(projectId, expectedVersion, signal) {
      return decodeHostAnswer(NativeHarnessRoutingCommandResult)(
        await write(
          "DELETE",
          `${PROJECT_ROUTING_PATH}/${encodeURIComponent(projectId)}?expectedVersion=${expectedVersion}`,
          undefined,
          signal,
        ),
      );
    },
    async session(threadId, signal) {
      const body = await get(
        `/api/native-harness/sessions/${encodeURIComponent(threadId)}`,
        signal,
      );
      const view = (body as { view: unknown }).view;
      if (view === null || view === undefined) return null;
      const decoded = decodeHostAnswer(NativeHarnessSessionReadView)(view);
      return "session" in decoded ? decoded : null;
    },
    async childRequests(threadId, signal) {
      const body = await get(
        `/api/native-harness/sessions/${encodeURIComponent(threadId)}`,
        signal,
      );
      const raw = (body as { view: unknown }).view;
      if (raw === null || raw === undefined) return null;
      const view = decodeHostAnswer(NativeHarnessSessionReadView)(raw);
      return "session" in view
        ? {
            kind: "child-requests",

            approvals: (view.approvals ?? []).filter((item) => item.source !== undefined),
            questions: view.questions.filter((item) => item.source !== undefined),
            ...(view.approvalAnswers === undefined
              ? {}
              : { approvalAnswers: view.approvalAnswers }),
          }
        : view;
    },
    async command(threadId, command, signal) {
      return decodeHostAnswer(NativeHarnessSessionCommandResult)(
        await write(
          "POST",
          `/api/native-harness/sessions/${encodeURIComponent(threadId)}/commands`,
          command,
          signal,
        ),
      );
    },
    async previewFollowUp(threadId, suggestionId, signal) {
      const body = await write(
        "POST",
        `${SESSIONS_PATH}/${encodeURIComponent(threadId)}/follow-ups/preview`,
        { suggestionId },
        signal,
      );
      const preview = (body as { preview?: unknown }).preview;
      return preview === undefined
        ? decodeHostAnswer(NativeHarnessFollowUpActivationResult)(body)
        : decodeHostAnswer(NativeHarnessFollowUpPreview)(preview);
    },
    async decideApproval(threadId, input, signal) {
      return decodeHostAnswer(NativeHarnessApprovalDecisionResult)(
        await write(
          "POST",
          `${SESSIONS_PATH}/${encodeURIComponent(threadId)}/approvals`,
          input,
          signal,
        ),
      );
    },
    async takeSteering(threadId, signal) {
      return decodeHostAnswer(NativeHarnessSteeringTaken)(
        await write(
          "POST",
          `${SESSIONS_PATH}/${encodeURIComponent(threadId)}/steering`,
          { kind: "take" },
          signal,
        ),
      );
    },
    async steer(threadId, command, signal) {
      const body = await write(
        "POST",
        `${SESSIONS_PATH}/${encodeURIComponent(threadId)}/steering`,
        command,
        signal,
      );
      const view = (body as { view?: unknown }).view;
      return view === null || view === undefined
        ? null
        : decodeHostAnswer(NativeHarnessSessionView)(view);
    },
    async answerQuestion(threadId, input, signal) {
      return decodeHostAnswer(NativeHarnessQuestionAnswerResult)(
        await write(
          "POST",
          `${SESSIONS_PATH}/${encodeURIComponent(threadId)}/questions`,
          input,
          signal,
        ),
      );
    },
    async egress(threadId, signal) {
      const body = await get(`${EGRESS_PATH}/${encodeURIComponent(threadId)}`, signal);
      const view = (body as { view?: unknown }).view;
      return view === null || view === undefined
        ? null
        : decodeHostAnswer(ToolEgressThreadView)(view);
    },
    async egressCommand(threadId, command, signal) {
      return decodeHostAnswer(ToolEgressCommandResult)(
        await write("POST", `${EGRESS_PATH}/${encodeURIComponent(threadId)}`, command, signal),
      );
    },
    async activateFollowUp(threadId, activation, signal) {
      return decodeHostAnswer(NativeHarnessFollowUpActivationResult)(
        await write(
          "POST",
          `${SESSIONS_PATH}/${encodeURIComponent(threadId)}/follow-ups/activate`,
          activation,
          signal,
        ),
      );
    },
  };
}

async function send(
  fetchImpl: typeof globalThis.fetch,
  url: string,
  init: RequestInit,
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetchImpl(url, init);
  } catch {
    throw new NativeHarnessClientFailure("The native harness service is unavailable.", 0);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new NativeHarnessClientFailure(
      "The native harness response is malformed.",
      response.status,
    );
  }
  if (response.status === 401 || response.status === 403) {
    throw new NativeHarnessClientFailure(
      "The native harness request is unauthorized.",
      response.status,
    );
  }
  // A refused command is a value the caller reads, not a transport failure.
  if (!response.ok && !isRefusal(body)) {
    const message =
      typeof (body as { error?: unknown }).error === "string"
        ? (body as { error: string }).error
        : "The native harness request failed.";
    throw new NativeHarnessClientFailure(message, response.status);
  }
  return body;
}

function isRefusal(body: unknown): boolean {
  if (typeof body !== "object" || body === null) return false;
  const kind = (body as { kind?: unknown }).kind;
  return (
    kind === "routing-refused" ||
    kind === "native-harness-session-refused" ||
    kind === "follow-up-refused" ||
    kind === "question-refused" ||
    kind === "approval-refused" ||
    kind === "tool-egress-refused"
  );
}
