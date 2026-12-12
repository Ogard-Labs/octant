import {
  decodeWorkRequestCommand,
  decodeProjectId,
  type WorkRequestCommand,
  WorkRequestCommandResult,
  WorkRequestFailure,
  WorkRequestList,
  type WorkThreadId,
  type ProjectId,
  decodeHostAnswer,
  APPROVAL_ANSWERS_READ,
} from "@octant/contracts";

export interface WorkRequestClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}

export interface WorkRequestClient {
  list(
    projectId: ProjectId,
    threadId?: WorkThreadId,
    signal?: AbortSignal,
  ): Promise<WorkRequestList>;
  execute(command: WorkRequestCommand): Promise<WorkRequestCommandResult>;
}

export class WorkRequestClientFailure extends Error {
  readonly code: WorkRequestFailure["code"];
  /** The HTTP status the host answered with, when it answered. */
  readonly status: number | undefined;

  constructor(failure: WorkRequestFailure, status?: number) {
    super(failure.message);
    this.name = "WorkRequestClientFailure";
    this.code = failure.code;
    this.status = status;
  }
}

export function createWorkRequestClient(options: WorkRequestClientOptions): WorkRequestClient {
  validateLoopbackBaseUrl(options.baseUrl);
  const headers = { "x-octant-window-capability": options.windowCapability };
  /** False once this host has refused the approval-answers word, so later calls send one request. */
  let hostReadsApprovalAnswers = true;
  /**
   * Says this client shows what an approval can be answered with, which an
   * older client's strict decoder would refuse. A host built before the word
   * answers 400 to a query it does not know; the call is then sent once more
   * without it, and a 400 the plain call shares is a real one.
   */
  const withApprovalAnswers = async <T>(
    url: URL,
    init: RequestInit,
    decode: (value: unknown) => T,
  ): Promise<T> => {
    if (hostReadsApprovalAnswers) {
      const asking = new URL(url);
      asking.searchParams.set("reads", APPROVAL_ANSWERS_READ);
      try {
        return await request(options.fetch, asking.toString(), init, decode);
      } catch (error) {
        if (!(error instanceof WorkRequestClientFailure) || error.status !== 400) throw error;
      }
      const plain = await request(options.fetch, url.toString(), init, decode);
      hostReadsApprovalAnswers = false;
      return plain;
    }
    return request(options.fetch, url.toString(), init, decode);
  };
  return {
    list(projectId, threadId, signal) {
      const url = new URL("/api/work/requests", options.baseUrl);
      url.searchParams.set("projectId", String(projectId));
      if (threadId !== undefined) {
        url.searchParams.set("threadId", String(threadId));
      }
      return withApprovalAnswers(
        url,
        { method: "GET", headers, ...(signal === undefined ? {} : { signal }) },
        decodeHostAnswer(WorkRequestList),
      );
    },
    async execute(command) {
      let validated: WorkRequestCommand;
      try {
        validated = decodeWorkRequestCommand(command);
      } catch {
        throw invalidCommand();
      }
      return withApprovalAnswers(
        new URL("/api/work/requests/commands", options.baseUrl),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(validated),
        },
        decodeHostAnswer(WorkRequestCommandResult),
      );
    },
  };
}

async function request<T>(
  fetch: typeof globalThis.fetch,
  url: string,
  init: RequestInit,
  decode: (value: unknown) => T,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    if (init.signal?.aborted === true || isAbortError(error)) throw error;
    throw unavailable("Octant Work request service is unavailable.");
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw malformedResponse();
  }
  if (!response.ok) {
    try {
      throw new WorkRequestClientFailure(
        decodeHostAnswer(WorkRequestFailure)(body),
        response.status,
      );
    } catch (error) {
      if (error instanceof WorkRequestClientFailure) throw error;
      throw malformedResponse();
    }
  }
  try {
    return decode(body);
  } catch {
    throw malformedResponse();
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

function validateLoopbackBaseUrl(baseUrl: string): void {
  try {
    const url = new URL(baseUrl);
    if (
      url.protocol !== "http:" ||
      (url.hostname !== "127.0.0.1" && url.hostname !== "localhost")
    ) {
      throw new Error("invalid base url");
    }
  } catch {
    throw unavailable("Work request client requires a loopback server URL.");
  }
}

function unavailable(message: string): WorkRequestClientFailure {
  return new WorkRequestClientFailure({ code: "unavailable", message });
}

function invalidCommand(): WorkRequestClientFailure {
  return new WorkRequestClientFailure({
    code: "invalid",
    message: "Work request command is invalid.",
  });
}

function malformedResponse(): WorkRequestClientFailure {
  return new WorkRequestClientFailure({
    code: "unavailable",
    message: "Work request service returned an invalid response.",
  });
}

export { decodeProjectId };
