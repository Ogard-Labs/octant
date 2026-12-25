import { decodeHostAnswer } from "@octant/contracts";
import {
  ReviewFlowsResult,
  ReviewFlowsView,
  type ChangeReviewFlows,
} from "@octant/contracts/review-flows";
import { bindFetchPort } from "./bindFetchPort";

export interface ReviewFlowsClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}

export class ReviewFlowsClientFailure extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ReviewFlowsClientFailure";
    this.status = status;
  }
}

/** Settings › Orchestration: the review flows the person keeps on this host. */
export interface ReviewFlowsClient {
  read(signal?: AbortSignal): Promise<ReviewFlowsView>;
  /**
   * Replaces the whole document under the version it read. A refusal is an
   * answer: it says why the save was not made and, for a field, where.
   */
  change(command: ChangeReviewFlows, signal?: AbortSignal): Promise<ReviewFlowsResult>;
}

const REVIEW_FLOWS_PATH = "/api/review-flows";

export function createReviewFlowsClient(options: ReviewFlowsClientOptions): ReviewFlowsClient {
  const fetch = bindFetchPort(options.fetch);
  const url = new URL(REVIEW_FLOWS_PATH, options.baseUrl).toString();
  return {
    async read(signal) {
      const body = await send(
        fetch,
        url,
        {
          method: "GET",
          headers: { "x-octant-window-capability": options.windowCapability },
          ...(signal === undefined ? {} : { signal }),
        },
        "Review flows could not be read from this host.",
        "refusal-fails",
      );
      return decodeHostAnswer(ReviewFlowsView)(body);
    },
    async change(command, signal) {
      const body = await send(
        fetch,
        url,
        {
          method: "PUT",
          headers: {
            "x-octant-window-capability": options.windowCapability,
            "content-type": "application/json",
          },
          body: JSON.stringify(command),
          ...(signal === undefined ? {} : { signal }),
        },
        "Review flows could not be saved.",
        "refusal-answers",
      );
      return decodeHostAnswer(ReviewFlowsResult)(body);
    },
  };
}

function isRefusal(body: unknown): body is { readonly message?: unknown } {
  return (
    typeof body === "object" &&
    body !== null &&
    "kind" in body &&
    body.kind === "review-flows-refused"
  );
}

/**
 * A refused save is an answer, whatever the status: it says why the change was
 * not made. A refused read has no view to return, so it fails with the
 * refusal's words.
 */
async function send(
  fetch: typeof globalThis.fetch,
  url: string,
  init: RequestInit,
  fallback: string,
  refusal: "refusal-answers" | "refusal-fails",
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new ReviewFlowsClientFailure(fallback, 0);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new ReviewFlowsClientFailure(fallback, response.status);
  }
  if (response.ok) return body;
  if (isRefusal(body)) {
    if (refusal === "refusal-answers") return body;
    throw new ReviewFlowsClientFailure(
      typeof body.message === "string" ? body.message : fallback,
      response.status,
    );
  }
  const message =
    typeof body === "object" && body !== null && "error" in body && typeof body.error === "string"
      ? body.error
      : fallback;
  throw new ReviewFlowsClientFailure(message, response.status);
}
