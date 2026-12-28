import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { decodeHostAnswer } from "@octant/contracts";
import {
  ScriptedWorkflowRouteCommandAnswer,
  ScriptedWorkflowRouteDefinitionAnswer,
  ScriptedWorkflowRouteDefinitionsAnswer,
  ScriptedWorkflowRouteRefusal,
  ScriptedWorkflowRouteRevisionAnswer,
  ScriptedWorkflowRouteRunAnswer,
  ScriptedWorkflowRouteRunsAnswer,
  ScriptedWorkflowRouteStepAnswer,
  ScriptedWorkflowRouteTurnOwnerAnswer,
  type ScriptedWorkflowRouteChoices,
  type ScriptedWorkflowRouteCommand,
  type ScriptedWorkflowRouteRunStatus,
  type ScriptedWorkflowRouteTurnOwnerQuery,
} from "@octant/contracts/scripted-workflow-routes";

/**
 * The workflow routes on the wire. The host refuses with a typed answer and a
 * reason, at whatever HTTP status it chose, so a refusal comes back as a
 * value. Only a request that never produced an answer fails. Nothing retries
 * here: a command carries its own id, so the caller's retry is safe.
 */
export interface ScriptedWorkflowClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}

export type ScriptedWorkflowRefused = ScriptedWorkflowRouteRefusal;

export type ScriptedWorkflowClientFailureCategory = "aborted" | "network" | "http" | "contract";

export class ScriptedWorkflowClientFailure extends Error {
  override readonly name = "ScriptedWorkflowClientFailure";
  readonly category: ScriptedWorkflowClientFailureCategory;
  readonly status: number;

  constructor(category: ScriptedWorkflowClientFailureCategory, message: string, status = 0) {
    super(message);
    this.category = category;
    this.status = status;
  }
}

export interface ScriptedWorkflowClient {
  definitions(
    input: { readonly projectId: string; readonly cursor?: string },
    signal?: AbortSignal,
  ): Promise<ScriptedWorkflowRouteDefinitionsAnswer | ScriptedWorkflowRefused>;
  definition(
    input: {
      readonly projectId: string;
      readonly name: string;
      readonly choices?: ScriptedWorkflowRouteChoices;
    },
    signal?: AbortSignal,
  ): Promise<ScriptedWorkflowRouteDefinitionAnswer | ScriptedWorkflowRefused>;
  runs(
    input: {
      readonly projectId: string;
      readonly workflow?: string;
      readonly status?: ScriptedWorkflowRouteRunStatus;
      readonly cursor?: string;
      readonly limit?: number;
    },
    signal?: AbortSignal,
  ): Promise<ScriptedWorkflowRouteRunsAnswer | ScriptedWorkflowRefused>;
  run(
    input: { readonly runId: string; readonly cursor?: string },
    signal?: AbortSignal,
  ): Promise<ScriptedWorkflowRouteRunAnswer | ScriptedWorkflowRefused>;
  step(
    input: { readonly runId: string; readonly seq: number },
    signal?: AbortSignal,
  ): Promise<ScriptedWorkflowRouteStepAnswer | ScriptedWorkflowRefused>;
  revision(
    input: { readonly runId: string },
    signal?: AbortSignal,
  ): Promise<ScriptedWorkflowRouteRevisionAnswer | ScriptedWorkflowRefused>;
  turnOwner(
    input: ScriptedWorkflowRouteTurnOwnerQuery,
    signal?: AbortSignal,
  ): Promise<ScriptedWorkflowRouteTurnOwnerAnswer | ScriptedWorkflowRefused>;
  command(
    command: ScriptedWorkflowRouteCommand,
    signal?: AbortSignal,
  ): Promise<ScriptedWorkflowRouteCommandAnswer | ScriptedWorkflowRefused>;
}

type Query = Readonly<Record<string, string | number | undefined>>;

const decodeRefusal = decodeHostAnswer(ScriptedWorkflowRouteRefusal);

export function createScriptedWorkflowClient(
  options: ScriptedWorkflowClientOptions,
): ScriptedWorkflowClient {
  const headers = { "x-octant-window-capability": options.windowCapability };

  function read<A>(
    route: string,
    query: Query,
    decode: (input: unknown) => A,
    signal: AbortSignal | undefined,
  ): Promise<A | ScriptedWorkflowRefused> {
    const url = new URL(route, options.baseUrl);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
    return send(url, { method: "GET", headers }, decode, signal);
  }

  async function send<A>(
    url: URL,
    init: RequestInit,
    decode: (input: unknown) => A,
    signal: AbortSignal | undefined,
  ): Promise<A | ScriptedWorkflowRefused> {
    if (isAborted(signal)) throw aborted();
    let response: Response;
    try {
      response = await options.fetch(url.toString(), {
        ...init,
        ...(signal === undefined ? {} : { signal }),
      });
    } catch (error) {
      if (isAborted(signal) || isAbortError(error)) throw aborted();
      throw new ScriptedWorkflowClientFailure(
        "network",
        "The workflow request did not reach the host.",
      );
    }
    let body: unknown;
    try {
      body = JSON.parse(await response.text());
    } catch {
      throw new ScriptedWorkflowClientFailure(
        "http",
        "The host's workflow answer was not JSON.",
        response.status,
      );
    }
    if (isRefusal(body)) {
      try {
        return decodeRefusal(body);
      } catch {
        throw contractFailure(response.status);
      }
    }
    try {
      return decode(body);
    } catch {
      throw contractFailure(response.status);
    }
  }

  return {
    definitions: (input, signal) =>
      read(
        "/api/workflows/definitions",
        { projectId: input.projectId, cursor: input.cursor },
        decodeHostAnswer(ScriptedWorkflowRouteDefinitionsAnswer),
        signal,
      ),
    definition: (input, signal) =>
      read(
        "/api/workflows/definition",
        {
          projectId: input.projectId,
          name: input.name,
          choices: input.choices === undefined ? undefined : JSON.stringify(input.choices),
        },
        decodeHostAnswer(ScriptedWorkflowRouteDefinitionAnswer),
        signal,
      ),
    runs: (input, signal) =>
      read(
        "/api/workflows/runs",
        {
          projectId: input.projectId,
          workflow: input.workflow,
          status: input.status,
          cursor: input.cursor,
          limit: input.limit,
        },
        decodeHostAnswer(ScriptedWorkflowRouteRunsAnswer),
        signal,
      ),
    run: (input, signal) =>
      read(
        "/api/workflows/run",
        { runId: input.runId, cursor: input.cursor },
        decodeHostAnswer(ScriptedWorkflowRouteRunAnswer),
        signal,
      ),
    step: (input, signal) =>
      read(
        "/api/workflows/step",
        { runId: input.runId, seq: input.seq },
        decodeHostAnswer(ScriptedWorkflowRouteStepAnswer),
        signal,
      ),
    revision: (input, signal) =>
      read(
        "/api/workflows/revision",
        { runId: input.runId },
        decodeHostAnswer(ScriptedWorkflowRouteRevisionAnswer),
        signal,
      ),
    turnOwner: (input, signal) =>
      read(
        "/api/workflows/turn-owner",
        input.mode === THREAD_ROUTE.folder
          ? { mode: input.mode, threadId: input.threadId, turnId: input.turnId }
          : { mode: input.mode, threadId: input.threadId, operationId: input.operationId },
        decodeHostAnswer(ScriptedWorkflowRouteTurnOwnerAnswer),
        signal,
      ),
    command: (command, signal) =>
      send(
        new URL("/api/workflows/commands", options.baseUrl),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(command),
        },
        decodeHostAnswer(ScriptedWorkflowRouteCommandAnswer),
        signal,
      ),
  };
}

function isRefusal(body: unknown): boolean {
  return typeof body === "object" && body !== null && "status" in body && body.status === "refused";
}

function aborted(): ScriptedWorkflowClientFailure {
  return new ScriptedWorkflowClientFailure("aborted", "The workflow request was cancelled.");
}

function contractFailure(status: number): ScriptedWorkflowClientFailure {
  return new ScriptedWorkflowClientFailure(
    "contract",
    "The host's workflow answer did not match the contract.",
    status,
  );
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

// The flag can flip while the request is in flight; keep the check opaque so
// narrowing from the earlier check does not assume it stays false.
function isAborted(signal: AbortSignal | undefined): boolean {
  return signal !== undefined && signal.aborted;
}
