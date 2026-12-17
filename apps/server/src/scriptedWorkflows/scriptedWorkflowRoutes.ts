import {
  decodeScriptedWorkflowRouteChoices,
  decodeScriptedWorkflowRouteCommand,
  decodeScriptedWorkflowRouteQuery,
  SCRIPTED_WORKFLOW_ROUTE_ANSWER_BYTES,
  SCRIPTED_WORKFLOW_ROUTE_BODY_BYTES,
} from "@octant/contracts/scripted-workflow-routes";
import { isAgentGrantSession, principalActsAsHostPerson } from "../clientPrincipal";
import { authenticateRoutePrincipal } from "../principalRouteContext";
import { isAllowedRendererOrigin, isLoopbackHostname, loopbackCorsHeaders } from "../shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "../windowAuthorityStore";
import type { ScriptedWorkflowEnableChoices } from "./scriptedWorkflowDefinitions";
import type { ScriptedWorkflowService } from "./scriptedWorkflowService";

const METHODS = "GET, POST, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";
export const SCRIPTED_WORKFLOWS_PATH = "/api/workflows";

/** What the routes call: the service that holds the authority table, and nothing else. */
export type ScriptedWorkflowRouteService = Pick<
  ScriptedWorkflowService,
  | "definitions"
  | "definition"
  | "runs"
  | "run"
  | "step"
  | "revision"
  | "turnOwner"
  | "validate"
  | "enable"
  | "disable"
  | "start"
  | "command"
  | "signal"
> &
  Partial<Pick<ScriptedWorkflowService, "triggers">>;

export interface ScriptedWorkflowRouteDependencies {
  readonly windowAuthorityStore: WindowAuthorityStore;
  /**
   * The service once the host has attached the engine. Read for each request,
   * so a request before that is answered `workflows-unavailable`, not lost.
   */
  readonly service: () => ScriptedWorkflowRouteService | undefined;
  readonly now?: () => number;
}

interface Refusal {
  readonly status: "refused";
  readonly reason: string;
  readonly message?: string;
  readonly facts?: Readonly<Record<string, unknown>>;
  readonly factsDigest?: string;
  readonly changed?: "source" | "declaration";
  readonly part?: string;
}

const FORBIDDEN = new Set([
  "not-the-person",
  "not-held",
  "unauthorized",
  "from-workflow-step",
  "plan-mode",
  "level-exceeds-thread",
  "not-owned",
  "not-permitted",
]);
const MALFORMED = new Set([
  "malformed",
  "not-loopback",
  "bad-cursor",
  "invalid",
  "invalid-command-id",
  "invalid-key",
  "invalid-input",
  "invalid-choices",
  "invalid-answer",
  "invalid-signal-id",
  "invalid-value",
  "secret-in-control-value",
  "secret-in-key",
  "source-contains-secret",
  "too-large",
  "value-too-large",
]);

/**
 * One status for each way a request is refused: who may not (403), what is
 * not there (404), what was sent badly (400), the answer the host cannot send
 * (500) and the engine not attached (503). Every other refusal is the
 * request meeting a state that has moved on, such as Workflows being off, a
 * stale pause or a changed file (409), with its reason in the body.
 */
function statusOf(reason: string): number {
  if (FORBIDDEN.has(reason)) return 403;
  if (reason === "not-found") return 404;
  if (MALFORMED.has(reason)) return 400;
  if (reason === "too-large-body") return 413;
  if (reason === "answer-too-large") return 500;
  if (reason === "workflows-unavailable") return 503;
  return 409;
}

/** Whatever the service answered: a refusal says why, anything else is its own answer. */
interface ServiceAnswer {
  readonly status: string;
  readonly reason?: string;
  readonly message?: string;
  readonly facts?: Readonly<Record<string, unknown>>;
  readonly factsDigest?: string;
  readonly changed?: "source" | "declaration";
  readonly part?: string;
}

function refusal(
  outcome: Omit<ServiceAnswer, "status" | "reason"> & { readonly reason: string },
): Refusal {
  const { reason, message, facts, factsDigest, changed, part } = outcome;
  return {
    status: "refused",
    reason,
    ...(message === undefined ? {} : { message }),
    ...(facts === undefined ? {} : { facts }),
    ...(factsDigest === undefined ? {} : { factsDigest }),
    ...(changed === undefined ? {} : { changed }),
    ...(part === undefined ? {} : { part }),
  };
}

function bytesOf(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

function json(body: unknown, status: number, origin: string | null): Response {
  const text = JSON.stringify(body);
  // The service pages its reads inside this bound; this is the check that an
  // answer it did not page, or a mistake in the paging, never reaches a device.
  if (bytesOf(text) > SCRIPTED_WORKFLOW_ROUTE_ANSWER_BYTES) {
    return json(
      refusal({ reason: "answer-too-large", message: "That answer is too large to send." }),
      500,
      origin,
    );
  }
  return new Response(text, {
    status,
    headers: {
      "content-type": "application/json",
      ...loopbackCorsHeaders(origin, METHODS, HEADERS),
    },
  });
}

function refused(outcome: Refusal, origin: string | null): Response {
  return json(outcome, statusOf(outcome.reason), origin);
}

/** A query string as an object: a repeated key is malformed, and the numbers the schemas ask for are read as numbers. */
function queryOf(url: URL): Record<string, unknown> | undefined {
  const query: Record<string, unknown> = {};
  for (const key of new Set(url.searchParams.keys())) {
    const values = url.searchParams.getAll(key);
    const value = values[0];
    if (values.length !== 1 || value === undefined) return undefined;
    query[key] =
      (key === "limit" || key === "seq") && /^\d{1,9}$/.test(value) ? Number(value) : value;
  }
  return query;
}

/** The file against the enabled revision as one changed region: the lines between their common head and tail. */
function diffOf(file: string, enabled: string) {
  if (file === enabled) return { status: "same" as const };
  const now = file.split("\n");
  const before = enabled.split("\n");
  let head = 0;
  while (head < now.length && head < before.length && now[head] === before[head]) head += 1;
  let tail = 0;
  while (
    tail < now.length - head &&
    tail < before.length - head &&
    now[now.length - 1 - tail] === before[before.length - 1 - tail]
  ) {
    tail += 1;
  }
  return {
    status: "changed" as const,
    firstLine: head + 1,
    removed: before.slice(head, before.length - tail),
    added: now.slice(head, now.length - tail),
  };
}

/**
 * The person's side of Workflows: a Project's workflow files and runs, one
 * run's steps and revision, and the commands that enable, start and steer
 * them. Only the host's own person reaches any of it, at a window on this host
 * or on a device that person paired at Full. A device paired at a lower level,
 * a hub-introduced device and an agent grant's session are refused every route,
 * Validate included: it is a read in the service but a POST here, which the
 * remote gate treats as a write. Agents reach workflows only through their own
 * tool. The route decides who may ask and what is well formed; the authority
 * table itself is the service's.
 */
export function createScriptedWorkflowRouteHandler(
  dependencies: ScriptedWorkflowRouteDependencies,
) {
  const now = dependencies.now ?? Date.now;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (
      url.pathname !== SCRIPTED_WORKFLOWS_PATH &&
      !url.pathname.startsWith(`${SCRIPTED_WORKFLOWS_PATH}/`)
    ) {
      return undefined;
    }
    const origin = request.headers.get("origin");
    if (
      !isLoopbackHostname(url.hostname) ||
      (origin !== null && !isAllowedRendererOrigin(origin))
    ) {
      return refused(
        refusal({ reason: "not-loopback", message: "Workflow requests must use loopback." }),
        null,
      );
    }
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: loopbackCorsHeaders(origin, METHODS, HEADERS),
      });
    }
    let context;
    try {
      context = authenticateRoutePrincipal({
        request,
        store: dependencies.windowAuthorityStore,
        now: now(),
      });
    } catch (error) {
      if (error instanceof WindowAuthorityError) {
        return json(
          refusal({ reason: "unauthorized", message: error.message }),
          error.category === "invalid" ? 400 : 401,
          origin,
        );
      }
      throw error;
    }
    const { principal } = context;
    if (isAgentGrantSession(principal) || !principalActsAsHostPerson(principal)) {
      return refused(
        refusal({
          reason: "not-the-person",
          message: "Only the host's own person reaches workflows here.",
        }),
        origin,
      );
    }
    const service = dependencies.service();
    if (service === undefined) {
      return refused(
        refusal({ reason: "workflows-unavailable", message: "Workflows is not running yet." }),
        origin,
      );
    }
    const reader = { kind: "person", principal } as const;
    const route = url.pathname.slice(SCRIPTED_WORKFLOWS_PATH.length + 1);

    if (request.method === "POST" && route === "commands") {
      return commands(service, request, principal, origin, () => {
        if (request.signal.aborted || context.abortSignal?.aborted === true) return false;
        try {
          const live = authenticateRoutePrincipal({
            request,
            store: dependencies.windowAuthorityStore,
            now: now(),
          });
          return (
            String(live.scopeId) === String(context.scopeId) &&
            principalActsAsHostPerson(live.principal)
          );
        } catch {
          return false;
        }
      });
    }
    if (request.method !== "GET") {
      return refused(refusal({ reason: "not-found", message: "That route is not found." }), origin);
    }

    const query = queryOf(url);
    /** The query as the route's decoder reads it, or undefined when it is not well formed. */
    const decode = <T>(read: (query: unknown) => T): T | undefined => {
      try {
        return query === undefined ? undefined : read(query);
      } catch {
        return undefined;
      }
    };
    const malformed = () =>
      refused(refusal({ reason: "malformed", message: "That query is not well formed." }), origin);
    const answer = (read: ServiceAnswer): Response =>
      read.status === "refused"
        ? refused(refusal({ ...read, reason: read.reason ?? "refused" }), origin)
        : json(read, 200, origin);

    switch (route) {
      case "definitions": {
        const input = decode(decodeScriptedWorkflowRouteQuery.definitions);
        if (input === undefined) return malformed();
        return answer(await service.definitions(reader, String(input.projectId), input.cursor));
      }
      case "definition": {
        const input = decode(decodeScriptedWorkflowRouteQuery.definition);
        if (input === undefined) return malformed();
        let choices: ScriptedWorkflowEnableChoices | undefined;
        try {
          choices =
            input.choices === undefined
              ? undefined
              : decodeScriptedWorkflowRouteChoices(JSON.parse(input.choices) as unknown);
        } catch {
          return malformed();
        }
        const asked = { projectId: String(input.projectId), name: input.name };
        let read = await service.definition(reader, {
          ...asked,
          ...(choices === undefined ? {} : { choices }),
        });
        // Without choices the facts are those of the revision already enabled.
        if (
          choices === undefined &&
          read.status === "found" &&
          read.review.facts.status === "choices-needed" &&
          read.enabledRevision !== undefined
        ) {
          const approved = read.enabledRevision.snapshot;
          read = await service.definition(reader, {
            ...asked,
            choices: {
              level: approved.level,
              defaultModel: approved.defaultModel,
              models: approved.models,
            },
          });
        }
        if (read.status === "unavailable") return json({ status: read.reason }, 200, origin);
        if (read.status !== "found") return answer(read);
        const { review, enabledRevision } = read;
        const declaration =
          review.declaration.status === "unavailable"
            ? { status: "not-described", reason: review.declaration.reason }
            : review.declaration;
        return json(
          {
            status: "found",
            name: review.name,
            file: review.file,
            source: review.source,
            redactionChanged: review.redactionChanged,
            callSites: review.callSites,
            state: review.state,
            declaration,
            facts: review.facts,
            refusesUnattended: read.refusesUnattended,
            ...(read.triggers === undefined ? {} : { triggers: read.triggers }),
            ...(review.enabled === undefined || enabledRevision === undefined
              ? {}
              : { enabled: { ...review.enabled, ...enabledRevision } }),
            diff:
              enabledRevision === undefined
                ? { status: "not-enabled" }
                : diffOf(review.source, enabledRevision.source),
          },
          200,
          origin,
        );
      }
      case "runs": {
        const input = decode(decodeScriptedWorkflowRouteQuery.runs);
        if (input === undefined) return malformed();
        return answer(
          service.runs(reader, {
            projectId: String(input.projectId),
            ...(input.workflow === undefined ? {} : { workflow: input.workflow }),
            ...(input.status === undefined ? {} : { status: input.status }),
            ...(input.cursor === undefined ? {} : { cursor: input.cursor }),
            ...(input.limit === undefined ? {} : { limit: input.limit }),
          }),
        );
      }
      case "run": {
        const input = decode(decodeScriptedWorkflowRouteQuery.run);
        if (input === undefined) return malformed();
        return answer(service.run(reader, String(input.runId), input.cursor));
      }
      case "step": {
        const input = decode(decodeScriptedWorkflowRouteQuery.step);
        if (input === undefined) return malformed();
        return answer(service.step(reader, String(input.runId), input.seq));
      }
      case "revision": {
        const input = decode(decodeScriptedWorkflowRouteQuery.revision);
        if (input === undefined) return malformed();
        return answer(service.revision(principal, String(input.runId)));
      }
      case "turn-owner": {
        const input = decode(decodeScriptedWorkflowRouteQuery.turnOwner);
        if (input === undefined) return malformed();
        return answer(service.turnOwner(reader, input));
      }
      default:
        return refused(
          refusal({ reason: "not-found", message: "Workflow route is not found." }),
          origin,
        );
    }
  };
}

async function commands(
  service: ScriptedWorkflowRouteService,
  request: Request,
  principal: Parameters<ScriptedWorkflowRouteService["enable"]>[0],
  origin: string | null,
  current: () => boolean,
): Promise<Response> {
  // Refused before reading when the sender declares too much; the byte check
  // after reading covers a body sent without a length.
  const tooLarge = () =>
    json(
      { status: "refused", reason: "too-large-body", message: "That command is too large." },
      413,
      origin,
    );
  if (Number(request.headers.get("content-length") ?? "0") > SCRIPTED_WORKFLOW_ROUTE_BODY_BYTES) {
    return tooLarge();
  }
  const raw = await request.arrayBuffer();
  if (raw.byteLength > SCRIPTED_WORKFLOW_ROUTE_BODY_BYTES) return tooLarge();
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(raw)) as unknown;
  } catch {
    return refused(
      refusal({ reason: "malformed", message: "That is not a workflow command." }),
      origin,
    );
  }
  let command;
  try {
    command = decodeScriptedWorkflowRouteCommand(body);
  } catch {
    return refused(
      refusal({ reason: "malformed", message: "That is not a workflow command." }),
      origin,
    );
  }

  switch (command.kind) {
    case "enable":
      return answered(
        await service.enable(principal, {
          projectId: String(command.projectId),
          name: command.name,
          sourceDigest: command.sourceDigest,
          declarationDigest: command.declarationDigest,
          ...(command.commandsReviewed ? { commandsReviewed: true } : {}),
          factsDigest: command.factsDigest,
          choices: command.choices,
          ...(command.expectedGeneration === undefined
            ? {}
            : { expectedGeneration: command.expectedGeneration }),
          ...(command.triggers === undefined ? {} : { triggers: command.triggers }),
          commandId: command.commandId,
        }),
        origin,
      );
    case "change-triggers":
    case "repair-triggers":
    case "control-trigger":
      if (service.triggers === undefined)
        return refused(refusal({ reason: "workflows-unavailable" }), origin);
      return answered(
        await service.triggers(
          principal,
          { ...command, projectId: String(command.projectId) },
          current,
        ),
        origin,
      );
    case "disable":
      return answered(
        await service.disable(principal, {
          projectId: String(command.projectId),
          name: command.name,
          commandId: command.commandId,
        }),
        origin,
      );
    case "validate":
      return answered(
        await service.validate(
          { kind: "person", principal },
          { projectId: String(command.projectId), name: command.name, choices: command.choices },
        ),
        origin,
      );
    case "start":
      return answered(
        await service.start(principal, {
          projectId: String(command.projectId),
          name: command.name,
          input: command.input,
          commandId: command.commandId,
        }),
        origin,
      );
    case "continue":
    case "continue-at-reset":
    case "retry":
    case "run-again":
      return answered(
        service.command(principal, {
          kind: command.kind,
          runId: String(command.runId),
          commandId: command.commandId,
          pausedAt: command.pausedAt,
        }),
        origin,
      );
    case "reauthorize":
      return answered(
        service.command(principal, {
          kind: "reauthorize",
          runId: String(command.runId),
          commandId: command.commandId,
          revisionId: String(command.revisionId),
          factsDigest: command.factsDigest,
          ...(command.pausedAt === undefined ? {} : { pausedAt: command.pausedAt }),
        }),
        origin,
      );
    case "cancel":
      return answered(
        service.command(principal, {
          kind: "cancel",
          runId: String(command.runId),
          commandId: command.commandId,
          ...(command.reason === undefined ? {} : { reason: command.reason }),
        }),
        origin,
      );
    case "answer":
      return answered(
        service.command(principal, {
          kind: "answer",
          runId: String(command.runId),
          requestId: command.requestId,
          attempt: command.attempt,
          choice: command.choice,
          ...(command.commandConfirmation ? { commandConfirmation: true } : {}),
          commandId: command.commandId,
          ...(command.reason === undefined ? {} : { reason: command.reason }),
        }),
        origin,
      );
    case "withdraw":
      return answered(
        service.command(principal, {
          kind: "withdraw",
          runId: String(command.runId),
          requestId: command.requestId,
          attempt: command.attempt,
          commandId: command.commandId,
        }),
        origin,
      );
    case "signal":
      return answered(
        service.signal(principal, {
          runId: String(command.runId),
          waitId: command.waitId,
          signalId: command.signalId,
          value: command.value,
        }),
        origin,
      );
  }
}

/** A command's outcome: a refusal under its status, anything else as the service answered it. */
function answered(outcome: ServiceAnswer, origin: string | null): Response {
  return outcome.status === "refused"
    ? refused(refusal({ ...outcome, reason: outcome.reason ?? "refused" }), origin)
    : json(outcome, 200, origin);
}
