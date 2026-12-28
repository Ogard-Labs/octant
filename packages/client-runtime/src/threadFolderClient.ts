import { decodeHostAnswer, type ThreadRoute } from "@octant/contracts";
import {
  decodeThreadFolderCommand,
  decodeThreadFolderProposalDecisionRequest,
  decodeThreadFolderRelatedSuggestionsRequest,
  decodeThreadFolderRulePreviewRequest,
  decodeThreadFolderUndoRequest,
  ThreadFolderProposalDecisionResponse,
  ThreadFolderProposalListResponse,
  ThreadFolderRelatedSuggestionsResponse,
  ThreadFolderRulePreviewResponse,
  ThreadFolderState,
  ThreadFolderUndoResponse,
  type ThreadFolderCommand,
  type ThreadFolderProposalDecisionRequest,
  type ThreadFolderProposalDecisionResponse as ThreadFolderProposalDecisionResponseType,
  type ThreadFolderProposalListResponse as ThreadFolderProposalListResponseType,
  type ThreadFolderRelatedSuggestionsRequest,
  type ThreadFolderRelatedSuggestionsResponse as ThreadFolderRelatedSuggestionsResponseType,
  type ThreadFolderRulePreviewRequest,
  type ThreadFolderRulePreviewResponse as ThreadFolderRulePreviewResponseType,
  type ThreadFolderState as ThreadFolderStateType,
  type ThreadFolderUndoRequest,
  type ThreadFolderUndoResponse as ThreadFolderUndoResponseType,
} from "@octant/contracts/thread-folders";
import { bindFetchPort } from "./bindFetchPort";

export interface ThreadFolderClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}

export interface ThreadFolderClient {
  readState(mode: ThreadRoute, signal?: AbortSignal): Promise<ThreadFolderStateType>;
  execute(command: ThreadFolderCommand): Promise<ThreadFolderStateType>;
  previewRule(
    request: ThreadFolderRulePreviewRequest,
  ): Promise<ThreadFolderRulePreviewResponseType>;
  suggestRelated(
    request: ThreadFolderRelatedSuggestionsRequest,
  ): Promise<ThreadFolderRelatedSuggestionsResponseType>;
  listProposals(
    mode?: ThreadRoute,
    signal?: AbortSignal,
  ): Promise<ThreadFolderProposalListResponseType>;
  decideProposal(
    decision: ThreadFolderProposalDecisionRequest,
  ): Promise<ThreadFolderProposalDecisionResponseType>;
  undo(request: ThreadFolderUndoRequest): Promise<ThreadFolderUndoResponseType>;
}

export class ThreadFolderClientFailure extends Error {
  readonly category: string;

  constructor(category: string, message: string) {
    super(message);
    this.name = "ThreadFolderClientFailure";
    this.category = category;
  }
}

export function createThreadFolderClient(options: ThreadFolderClientOptions): ThreadFolderClient {
  const fetch = bindFetchPort(options.fetch);
  const headers = { "x-octant-window-capability": options.windowCapability };

  return {
    readState(mode, signal) {
      const url = new URL("/api/thread-folders", options.baseUrl);
      url.searchParams.set("mode", mode);
      return request(
        fetch,
        url.toString(),
        { method: "GET", headers, ...(signal === undefined ? {} : { signal }) },
        decodeHostAnswer(ThreadFolderState),
      );
    },
    execute(command) {
      let validated: ThreadFolderCommand;
      try {
        validated = decodeThreadFolderCommand(command);
      } catch {
        throw new ThreadFolderClientFailure("invalid", "The change to the group is not valid.");
      }
      return request(
        fetch,
        new URL("/api/thread-folders/commands", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(validated),
        },
        decodeHostAnswer(ThreadFolderState),
      );
    },
    previewRule(previewRequest) {
      let validated: ThreadFolderRulePreviewRequest;
      try {
        validated = decodeThreadFolderRulePreviewRequest(previewRequest);
      } catch {
        throw new ThreadFolderClientFailure("invalid", "The group’s rule is not valid.");
      }
      return request(
        fetch,
        new URL("/api/thread-folders/rule-preview", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(validated),
        },
        decodeHostAnswer(ThreadFolderRulePreviewResponse),
      );
    },
    suggestRelated(suggestionsRequest) {
      let validated: ThreadFolderRelatedSuggestionsRequest;
      try {
        validated = decodeThreadFolderRelatedSuggestionsRequest(suggestionsRequest);
      } catch {
        throw new ThreadFolderClientFailure(
          "invalid",
          "The request for related threads is not valid.",
        );
      }
      return request(
        fetch,
        new URL("/api/thread-folders/related-suggestions", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(validated),
        },
        decodeHostAnswer(ThreadFolderRelatedSuggestionsResponse),
      );
    },
    listProposals(mode, signal) {
      const url = new URL("/api/thread-folders/proposals", options.baseUrl);
      if (mode !== undefined) url.searchParams.set("mode", mode);
      return request(
        fetch,
        url.toString(),
        { method: "GET", headers, ...(signal === undefined ? {} : { signal }) },
        decodeHostAnswer(ThreadFolderProposalListResponse),
      );
    },
    decideProposal(decision) {
      let validated: ThreadFolderProposalDecisionRequest;
      try {
        validated = decodeThreadFolderProposalDecisionRequest(decision);
      } catch {
        throw new ThreadFolderClientFailure(
          "invalid",
          "The decision on the proposed groups is not valid.",
        );
      }
      return request(
        fetch,
        new URL("/api/thread-folders/proposals/decide", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(validated),
        },
        decodeHostAnswer(ThreadFolderProposalDecisionResponse),
      );
    },
    undo(undoRequest) {
      let validated: ThreadFolderUndoRequest;
      try {
        validated = decodeThreadFolderUndoRequest(undoRequest);
      } catch {
        throw new ThreadFolderClientFailure("invalid", "The request to undo is not valid.");
      }
      return request(
        fetch,
        new URL("/api/thread-folders/undo", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(validated),
        },
        decodeHostAnswer(ThreadFolderUndoResponse),
      );
    },
  };
}

async function request<T>(
  fetch: typeof globalThis.fetch,
  url: string,
  init: RequestInit,
  decodeSuccess: (input: unknown) => T,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw new ThreadFolderClientFailure("unavailable", "The groups cannot be reached now.");
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new ThreadFolderClientFailure("unavailable", "The groups cannot be reached now.");
  }
  if (!response.ok) {
    const record =
      typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
    const category = typeof record.category === "string" ? record.category : "unavailable";
    const message =
      typeof record.message === "string" ? record.message : "The groups could not be changed.";
    throw new ThreadFolderClientFailure(category, message);
  }
  try {
    return decodeSuccess(body);
  } catch {
    throw new ThreadFolderClientFailure(
      "unavailable",
      "The computer gave an answer Octant cannot read.",
    );
  }
}
