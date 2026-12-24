import {
  SideTaskResult,
  ThreadSideTasks,
  decodeHostAnswer,
  type SideTaskContext,
} from "@octant/contracts";
import { bindFetchPort } from "./bindFetchPort";

export interface SideTaskClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}

export interface SideTaskStartOptions {
  readonly allowOutsideContent?: true;
}

export interface SideTaskClient {
  sideTasks(threadId: string, signal?: AbortSignal): Promise<ThreadSideTasks>;
  /**
   * Starts the offer as one agent of the offering thread; `context` overrides
   * what the model suggested. `allowOutsideContent` is the person's yes to the
   * question an `outside-content` refusal carried, and is sent only after one.
   */
  start(
    threadId: string,
    sideTaskId: string,
    context?: SideTaskContext,
    signal?: AbortSignal,
    options?: SideTaskStartOptions,
  ): Promise<SideTaskResult>;
  /** "Do it here": the offering thread takes the work on as its next turn. */
  continueHere(threadId: string, sideTaskId: string, signal?: AbortSignal): Promise<SideTaskResult>;
  dismiss(threadId: string, sideTaskId: string, signal?: AbortSignal): Promise<SideTaskResult>;
  /** Stops or resumes the reports a started child owes this thread. */
  setReporting(
    threadId: string,
    sideTaskId: string,
    on: boolean,
    signal?: AbortSignal,
  ): Promise<SideTaskResult>;
}

export class SideTaskClientFailure extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "SideTaskClientFailure";
    this.status = status;
  }
}

const PATH = "/api/side-tasks";

/** A thread's side-task offers. A refusal is a value; only transport and authorization throw. */
export function createSideTaskClient(options: SideTaskClientOptions): SideTaskClient {
  const fetch = bindFetchPort(options.fetch);
  const headers = { "x-octant-window-capability": options.windowCapability };
  const url = (threadId: string, action = "") =>
    new URL(
      `${PATH}/${encodeURIComponent(threadId)}${action === "" ? "" : `/${action}`}`,
      options.baseUrl,
    ).toString();
  const post = async (threadId: string, action: string, body: unknown, signal?: AbortSignal) =>
    decodeHostAnswer(SideTaskResult)(
      await send(fetch, url(threadId, action), {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify(body),
        ...(signal === undefined ? {} : { signal }),
      }),
    );

  return {
    async sideTasks(threadId, signal) {
      const body = await send(fetch, url(threadId), {
        method: "GET",
        headers,
        ...(signal === undefined ? {} : { signal }),
      });
      return decodeHostAnswer(ThreadSideTasks)((body as { sideTasks?: unknown }).sideTasks);
    },
    start: (threadId, sideTaskId, context, signal, startOptions) =>
      post(
        threadId,
        "start",
        {
          sideTaskId,
          confirmed: true,
          ...(context === undefined ? {} : { context }),
          ...(startOptions?.allowOutsideContent === true ? { allowOutsideContent: true } : {}),
        },
        signal,
      ),
    continueHere: (threadId, sideTaskId, signal) =>
      post(threadId, "continue", { sideTaskId, confirmed: true }, signal),
    dismiss: (threadId, sideTaskId, signal) => post(threadId, "dismiss", { sideTaskId }, signal),
    setReporting: (threadId, sideTaskId, on, signal) =>
      post(threadId, "reporting", { sideTaskId, on }, signal),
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
    throw new SideTaskClientFailure("Side tasks are unavailable.", 0);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new SideTaskClientFailure("The side task response is malformed.", response.status);
  }
  if (response.status === 401 || response.status === 403) {
    throw new SideTaskClientFailure("The side task request is unauthorized.", response.status);
  }
  const refused =
    typeof body === "object" &&
    body !== null &&
    (body as { kind?: unknown }).kind === "side-task-refused";
  if (!response.ok && !refused) {
    const message =
      typeof (body as { error?: unknown }).error === "string"
        ? (body as { error: string }).error
        : "The side task request failed.";
    throw new SideTaskClientFailure(message, response.status);
  }
  return body;
}
