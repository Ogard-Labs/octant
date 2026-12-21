import {
  PENDING_REQUEST_APPROVAL_SUBJECTS_MEDIA_TYPE,
  WORKFLOW_QUESTIONS_READ,
  PENDING_REQUEST_DECISIONS_MEDIA_TYPE,
  type ResolveDecision,
  type PendingQuestionDeferral,
} from "@octant/contracts/pending-requests";
import { PendingRequestFailure, PendingRequestList, decodeHostAnswer } from "@octant/contracts";

export interface PendingRequestClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}

/**
 * Reads every approval, question and other waiting ask this window or paired
 * device can answer, across modes and Projects. Answers go through each
 * mode's or ask's own client; this client lists them and, at a local window,
 * changes question attention preferences. A paired device reads the same list
 * under its own scope and has no `defer`: the host keeps deferral with a
 * local window.
 */
export interface PendingRequestClient {
  defer?(change: PendingQuestionDeferral): Promise<boolean>;
  listDecisions?(threadId?: string, signal?: AbortSignal): Promise<PendingRequestList>;
  resolveDecision?(change: ResolveDecision): Promise<boolean>;
  list(signal?: AbortSignal): Promise<PendingRequestList>;
}

export class PendingRequestClientFailure extends Error {
  readonly code: PendingRequestFailure["code"];
  /** The HTTP status the host answered with, when it answered. */
  readonly status: number | undefined;

  constructor(failure: PendingRequestFailure, status?: number) {
    super(failure.message);
    this.name = "PendingRequestClientFailure";
    this.code = failure.code;
    this.status = status;
  }
}

export function createPendingRequestClient(
  options: PendingRequestClientOptions,
): PendingRequestClient {
  const { url, local } = hostUrl(options.baseUrl);
  const attention = async (change: PendingQuestionDeferral | ResolveDecision): Promise<boolean> => {
    const response = await options.fetch(`${url}/defer`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-octant-window-capability": options.windowCapability,
      },
      body: JSON.stringify(change),
    });
    return response.ok;
  };
  const read = async (
    target: string,
    signal?: AbortSignal,
    decisions = false,
  ): Promise<PendingRequestList> => {
    let response: Response;
    try {
      response = await options.fetch(target, {
        method: "GET",
        headers: {
          accept: decisions
            ? PENDING_REQUEST_DECISIONS_MEDIA_TYPE
            : PENDING_REQUEST_APPROVAL_SUBJECTS_MEDIA_TYPE,
          "x-octant-window-capability": options.windowCapability,
        },
        ...(signal === undefined ? {} : { signal }),
      });
    } catch (error) {
      if (signal?.aborted === true || (error instanceof Error && error.name === "AbortError")) {
        throw error;
      }
      throw unavailable("Octant pending requests are unavailable.");
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw malformedResponse(response.ok ? undefined : response.status);
    }
    if (!response.ok) {
      let failure: PendingRequestFailure;
      try {
        failure = decodeHostAnswer(PendingRequestFailure)(body);
      } catch {
        throw malformedResponse(response.status);
      }
      throw new PendingRequestClientFailure(failure, response.status);
    }
    try {
      return decodeHostAnswer(PendingRequestList)(body);
    } catch {
      throw malformedResponse();
    }
  };
  /** False once this host has refused the workflow-questions word, so later reads send one request. */
  let hostReadsWorkflowQuestions = true;
  // An older host answers 400 to a query word it does not know, and its
  // remote listener, which lists the path without allowing a query, answers
  // 404 whatever the body; the read is sent once more without the word, and a
  // refusal the plain read shares is a real one.
  async function list(signal?: AbortSignal, decisions = false, threadId?: string) {
    const target = new URL(url);
    if (threadId !== undefined) target.searchParams.set("threadId", threadId);
    if (!hostReadsWorkflowQuestions) return read(target.toString(), signal, decisions);
    const asking = new URL(target);
    asking.searchParams.set("reads", WORKFLOW_QUESTIONS_READ);
    try {
      return await read(asking.toString(), signal, decisions);
    } catch (error) {
      if (
        !(error instanceof PendingRequestClientFailure) ||
        (error.status !== 400 && error.status !== 404)
      )
        throw error;
    }
    const plain = await read(target.toString(), signal, decisions);
    hostReadsWorkflowQuestions = false;
    return plain;
  }
  return {
    ...(local ? { defer: attention } : {}),
    list: (signal) => list(signal),
    listDecisions: (threadId, signal) => list(signal, true, threadId),
    resolveDecision: attention,
  };
}

function hostUrl(baseUrl: string): { readonly url: string; readonly local: boolean } {
  try {
    const url = new URL(baseUrl);
    if (url.protocol === "http:" || url.protocol === "https:") {
      return {
        url: new URL("/api/pending-requests", url).toString(),
        local:
          url.protocol === "http:" &&
          (url.hostname === "127.0.0.1" ||
            url.hostname === "localhost" ||
            url.hostname === "[::1]"),
      };
    }
  } catch {
    // Fall through to the refusal below.
  }
  throw unavailable("Pending requests are read from an Octant host.");
}

function unavailable(message: string): PendingRequestClientFailure {
  return new PendingRequestClientFailure({ code: "unavailable", message });
}

function malformedResponse(status?: number): PendingRequestClientFailure {
  return new PendingRequestClientFailure(
    { code: "unavailable", message: "Pending request service returned an invalid response." },
    status,
  );
}
