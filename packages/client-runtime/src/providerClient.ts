import {
  ProviderFailure,
  type ProviderInstanceId,
  ProviderProbeResult,
  type ProviderRegistryCommand,
  type ProviderRegistryCommandResult,
  ProviderRegistrySnapshot,
  type ThreadNativeSetupResult,
  type ThreadProjectCodeResult,
  type ThreadProviderMentionsResult,
  decodeHostAnswer,
  type ThreadNativeSetupRequest,
} from "@octant/contracts";
import type { ReadAgentMentions } from "./agentMentions";

export interface ProviderClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
  /**
   * Run `probe` via `POST /api/providers/commands` (`probe-provider`) instead
   * of `POST /api/providers/:id/probe`. Paired-device listeners keep the direct
   * probe path local-only while forwarding the command route for Full
   * host-person sessions.
   */
  readonly probeViaCommand?: boolean;
}

export interface ProviderClient {
  readonly readAgentMentions?: ReadAgentMentions;
  bootstrap(): Promise<ProviderRegistrySnapshot>;
  execute(command: ProviderRegistryCommand): Promise<ProviderRegistryCommandResult>;
  probe(instanceId: ProviderInstanceId): Promise<ProviderProbeResult>;
  /** Reads or sets one thread's own choice about its key provider's native setup. */
  threadNativeSetup?(
    request: Extract<ThreadNativeSetupRequest, { kind: "get" | "set" }>,
  ): Promise<ThreadNativeSetupResult>;
  /** Whether a folder or checkout thread's Project holds untrusted Project code for its provider. */
  threadProjectCode?(
    request: Extract<ThreadNativeSetupRequest, { kind: "project-code" }>,
  ): Promise<ThreadProjectCodeResult>;
  /** Provider skills and plugins available for a folder or checkout thread or draft in its bound folder. */
  threadProviderMentions?(
    request: Extract<ThreadNativeSetupRequest, { kind: "mentions" | "draft-mentions" }>,
  ): Promise<ThreadProviderMentionsResult>;
}

export class ProviderClientFailure extends Error {
  readonly category: ProviderFailure["category"];
  readonly reason?: ProviderFailure["reason"];
  readonly diagnostic?: ProviderFailure["diagnostic"];
  readonly signInNotOffered?: ProviderFailure["signInNotOffered"];

  constructor(failure: ProviderFailure) {
    super(failure.message);
    this.name = "ProviderClientFailure";
    this.category = failure.category;
    if (failure.reason !== undefined) this.reason = failure.reason;
    if (failure.diagnostic !== undefined) this.diagnostic = failure.diagnostic;
    if (failure.signInNotOffered === true) this.signInNotOffered = true;
  }
}

export function createProviderClient(options: ProviderClientOptions): ProviderClient {
  const headers = { "x-octant-window-capability": options.windowCapability };
  const execute: ProviderClient["execute"] = async (command) => {
    // Command decoders are only needed when a person changes a provider in Settings.
    const { decodeProviderRegistryCommand, ProviderRegistryCommandResult } =
      await import("@octant/contracts/provider-commands");
    let validated: ProviderRegistryCommand;
    try {
      validated = decodeProviderRegistryCommand(command);
    } catch {
      throw invalidCommand();
    }
    return request(
      options.fetch,
      new URL("/api/providers/commands", options.baseUrl).toString(),
      {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify(validated),
      },
      decodeHostAnswer(ProviderRegistryCommandResult),
      "command",
    );
  };
  return {
    async readAgentMentions(input, signal) {
      const { readAgentMentions } = await import("./agentMentions");
      return readAgentMentions(options, input, signal);
    },
    bootstrap() {
      return request(
        options.fetch,
        new URL("/api/providers/bootstrap", options.baseUrl).toString(),
        { method: "GET", headers },
        decodeHostAnswer(ProviderRegistrySnapshot),
        "bootstrap",
      );
    },
    execute,
    async threadNativeSetup(threadRequest) {
      const { ThreadNativeSetupResult } = await import("@octant/contracts/provider-commands");
      return request(
        options.fetch,
        new URL("/api/providers/thread-native-setup", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(threadRequest),
        },
        decodeHostAnswer(ThreadNativeSetupResult),
        "command",
      );
    },
    async threadProjectCode(threadRequest) {
      const { ThreadProjectCodeResult } = await import("@octant/contracts/provider-commands");
      return request(
        options.fetch,
        new URL("/api/providers/thread-native-setup", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(threadRequest),
        },
        decodeHostAnswer(ThreadProjectCodeResult),
        "command",
      );
    },
    async threadProviderMentions(threadRequest) {
      const { ThreadProviderMentionsResult } = await import("@octant/contracts/provider-commands");
      return request(
        options.fetch,
        new URL("/api/providers/thread-native-setup", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(threadRequest),
        },
        decodeHostAnswer(ThreadProviderMentionsResult),
        "command",
      );
    },
    async probe(instanceId) {
      if (options.probeViaCommand === true) {
        const result = await execute({ kind: "probe-provider", instanceId });
        if (result.kind !== "provider-probed") throw protocol();
        return result.result;
      }
      return request(
        options.fetch,
        new URL(
          `/api/providers/${encodeURIComponent(instanceId)}/probe`,
          options.baseUrl,
        ).toString(),
        { method: "POST", headers },
        decodeHostAnswer(ProviderProbeResult),
        "probe",
      );
    },
  };
}

async function request<T>(
  fetch: typeof globalThis.fetch,
  url: string,
  init: RequestInit,
  decode: (value: unknown) => T,
  operation: ProviderClientOperation,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw unavailable();
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    reportDecodeFailure(operation, response.status, "json", undefined);
    throw protocol();
  }
  if (!response.ok) {
    let failure: ProviderFailure;
    try {
      failure = decodeHostAnswer(ProviderFailure)(body);
    } catch (error) {
      reportDecodeFailure(operation, response.status, "failure-body", error);
      throw protocol();
    }
    throw new ProviderClientFailure(failure);
  }
  try {
    return decode(body);
  } catch (error) {
    reportDecodeFailure(operation, response.status, "success-body", error);
    throw protocol();
  }
}

type ProviderClientOperation = "bootstrap" | "command" | "probe";

/**
 * Name what failed to decode. The person still sees the generic invalid
 * response message, but a shape mismatch between server and client was
 * otherwise silent: Check connection on a ChatGPT plan endpoint showed
 * "Provider returned an invalid response." with nothing in any log to say
 * which side or which field. Only schema paths and issue kinds are logged,
 * never a decoded value, so no credential or message text can leak.
 */
function reportDecodeFailure(
  operation: ProviderClientOperation,
  httpStatus: number,
  stage: "json" | "failure-body" | "success-body",
  error: unknown,
): void {
  console.warn("[provider-client] could not decode the provider service response", {
    operation,
    httpStatus,
    stage,
    issues: decodeIssuePaths(error),
  });
}

function decodeIssuePaths(error: unknown): ReadonlyArray<string> {
  const found = new Set<string>();
  const walk = (issue: unknown, path: ReadonlyArray<string>): void => {
    if (found.size >= 8 || typeof issue !== "object" || issue === null) return;
    const node = issue as {
      readonly _tag?: unknown;
      readonly path?: unknown;
      readonly issue?: unknown;
      readonly issues?: unknown;
    };
    if (node._tag === "Pointer") {
      const segments = Array.isArray(node.path) ? node.path : [node.path];
      walk(node.issue, [...path, ...segments.map(String)]);
      return;
    }
    const children =
      node.issues !== undefined
        ? Array.isArray(node.issues)
          ? node.issues
          : [node.issues]
        : node.issue !== undefined
          ? [node.issue]
          : [];
    if (children.length === 0) {
      found.add(`${path.length === 0 ? "(root)" : path.join(".")}: ${String(node._tag)}`);
      return;
    }
    for (const child of children) walk(child, path);
  };
  if (typeof error === "object" && error !== null && "issue" in error) walk(error.issue, []);
  return [...found];
}

function invalidCommand(): ProviderClientFailure {
  return new ProviderClientFailure({
    category: "protocol",
    message: "Provider command is invalid.",
  });
}

function unavailable(): ProviderClientFailure {
  return new ProviderClientFailure({
    category: "unavailable",
    message: "Octant Provider service is unavailable.",
  });
}

function protocol(): ProviderClientFailure {
  return new ProviderClientFailure({
    category: "protocol",
    message: "Provider service returned an invalid response.",
  });
}
