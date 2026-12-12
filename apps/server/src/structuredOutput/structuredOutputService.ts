import { MAX_PROVIDER_TOOL_RESULT_BYTES } from "@octant/contracts";
import {
  decideProfileToolConstraint,
  isToolAllowedByAllowlist,
  validateJsonAgainstSchema,
} from "@octant/domain";
import type {
  PlatformStructuredOutputHostPort,
  PlatformToolHostPort,
} from "@octant/plugin-api/platform-tools";
import {
  SUBMIT_OUTPUT_TOOL_DEFINITION,
  SUBMIT_OUTPUT_TOOL_NAME,
  builtinSubmitOutputToolPlugin,
  composeBuiltinPlatformToolSet,
} from "@octant/plugin-host/platform-tools";
import { frameExternalContentForModel } from "../context/externalContentFraming";
import type { AppManagedToolSet } from "../providers/appManagedToolSet";

export { SUBMIT_OUTPUT_TOOL_DEFINITION, SUBMIT_OUTPUT_TOOL_NAME };
export { validateJsonAgainstSchema };
export type { JsonSchemaValidationResult } from "@octant/domain";

/** Upfront raw input ceiling before parsing (allows formatted JSON that compacts below the delivery cap). */
const MAX_SUBMIT_OUTPUT_INPUT_BYTES = 128 * 1024;
/**
 * Maximum byte size of a framed `octant_threads` `wait { untilOutput: true }`
 * result after `boundedToolAnswer` JSON-encodes it. Leaves 1 KiB of headroom
 * under `MAX_PROVIDER_TOOL_RESULT_BYTES` (64 KiB) so every accepted structured
 * output remains deliverable through thread waits and `octant_submit_output`'s
 * own tool receipt.
 */
export const MAX_FRAMED_STRUCTURED_OUTPUT_WAIT_BYTES = MAX_PROVIDER_TOOL_RESULT_BYTES - 1_024;

export function framedStructuredOutputWaitBytes(value: unknown): number {
  const framed = frameExternalContentForModel({
    origin: "external-content",
    sourceLabel: "sibling-thread",
    body: JSON.stringify({
      status: "waited",
      reference:
        "member:00000000-0000-4000-8000-000000000000/project:00000000-0000-4000-8000-000000000000/thread:00000000-0000-4000-8000-000000000000",
      state: "waiting-for-person",
      output: value,
    }),
    section: "tool-results",
  });
  return Buffer.byteLength(JSON.stringify(framed.text), "utf8");
}

export interface StoredStructuredOutput {
  readonly schema: Readonly<Record<string, unknown>>;
  readonly generation?: number;
  /**
   * Which delegation or follow-up this entry belongs to, counted up by the
   * store. An output always belongs to the latest one, since each clears it.
   */
  readonly delegation?: number;
  readonly output?: unknown;
  readonly submittedAt?: string;
}

/**
 * Process-local store for structured turn/run JSON outputs requested via
 * `outputSchema` on `octant_agents` or `octant_threads`.
 */
export class StructuredOutputStore {
  readonly #entries = new Map<string, StoredStructuredOutput>();
  readonly #waiters = new Map<string, Set<() => void>>();
  readonly #acceptListeners = new Set<(targetId: string, output: unknown) => void>();
  readonly #clock: () => string;
  #delegations = 0;

  constructor(options?: { readonly clock?: () => string }) {
    this.#clock = options?.clock ?? (() => new Date().toISOString());
  }

  /**
   * Calls `listener` with each output this store accepts. The store itself
   * stays process-local; a listener that must keep an output past a restart
   * journals it (a coordinator playbook records its helper's step result).
   */
  onAccepted(listener: (targetId: string, output: unknown) => void): () => void {
    this.#acceptListeners.add(listener);
    return () => this.#acceptListeners.delete(listener);
  }

  expect(targetId: string, schema: Readonly<Record<string, unknown>>, generation?: number): void {
    this.#entries.set(targetId, {
      schema,
      ...(generation === undefined ? {} : { generation }),
      delegation: (this.#delegations += 1),
    });
  }

  read(targetId: string): StoredStructuredOutput | undefined {
    return this.#entries.get(targetId);
  }

  /**
   * Reads a stored entry only if it matches the requested child generation (or
   * was registered without a generation bound). Prevents a new follow-up
   * generation from observing an earlier generation's submitted output.
   */
  readForGeneration(targetId: string, generation: number): StoredStructuredOutput | undefined {
    const entry = this.#entries.get(targetId);
    if (entry === undefined) return undefined;
    if (entry.generation !== undefined && entry.generation !== generation) return undefined;
    return entry;
  }

  /**
   * Re-binds an existing schema expectation to a new child generation and clears
   * any prior submission. No-op when no entry exists or it already matches
   * `nextGeneration`.
   */
  resetForGeneration(targetId: string, nextGeneration: number): void {
    const entry = this.#entries.get(targetId);
    if (entry === undefined || entry.generation === nextGeneration) return;
    this.#entries.set(targetId, {
      schema: entry.schema,
      generation: nextGeneration,
      delegation: (this.#delegations += 1),
    });
  }

  hasExpectedSchema(targetId: string): boolean {
    return this.#entries.has(targetId);
  }

  submit(
    targetId: string,
    rawJson: string,
  ):
    | { readonly status: "accepted"; readonly output: unknown }
    | {
        readonly status: "rejected";
        readonly code?: "output-too-large";
        readonly error: string;
        readonly details?: ReadonlyArray<string>;
      } {
    const entry = this.#entries.get(targetId);
    if (entry === undefined) {
      return {
        status: "rejected",
        error: "No outputSchema was requested for this turn.",
      };
    }
    if (Buffer.byteLength(rawJson, "utf8") > MAX_SUBMIT_OUTPUT_INPUT_BYTES) {
      return {
        status: "rejected",
        code: "output-too-large",
        error: `Output exceeds the ${MAX_SUBMIT_OUTPUT_INPUT_BYTES} byte input limit.`,
      };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawJson);
    } catch {
      return {
        status: "rejected",
        error: "json is not valid JSON text.",
      };
    }
    const framedBytes = framedStructuredOutputWaitBytes(parsed);
    if (framedBytes > MAX_FRAMED_STRUCTURED_OUTPUT_WAIT_BYTES) {
      return {
        status: "rejected",
        code: "output-too-large",
        error: `Serialized output exceeds the ${MAX_FRAMED_STRUCTURED_OUTPUT_WAIT_BYTES} byte framed wait delivery limit (${framedBytes} bytes after framing). Shorten the payload and submit again.`,
      };
    }
    const validation = validateJsonAgainstSchema(parsed, entry.schema);
    if (!validation.ok) {
      return {
        status: "rejected",
        error: "Submitted JSON does not match the requested outputSchema.",
        details: validation.errors,
      };
    }
    this.#entries.set(targetId, {
      schema: entry.schema,
      ...(entry.generation === undefined ? {} : { generation: entry.generation }),
      ...(entry.delegation === undefined ? {} : { delegation: entry.delegation }),
      output: parsed,
      submittedAt: this.#clock(),
    });
    const waiters = this.#waiters.get(targetId);
    if (waiters !== undefined) {
      this.#waiters.delete(targetId);
      for (const wake of waiters) wake();
    }
    for (const listener of this.#acceptListeners) {
      // The output is accepted either way; a listener's failure is its own.
      try {
        listener(targetId, parsed);
      } catch {
        // Nothing to undo: the submit already succeeded.
      }
    }
    return { status: "accepted", output: parsed };
  }

  async waitForOutput(
    targetId: string,
    timeoutMs: number,
    signal?: AbortSignal,
    expectedGeneration?: number,
  ): Promise<{ readonly submitted: boolean; readonly output?: unknown }> {
    const matches = (entry: StoredStructuredOutput | undefined): boolean =>
      entry?.submittedAt !== undefined &&
      (expectedGeneration === undefined ||
        entry.generation === undefined ||
        entry.generation === expectedGeneration);
    const current = this.#entries.get(targetId);
    if (matches(current)) {
      return { submitted: true, output: current?.output };
    }
    if (timeoutMs <= 0 || signal?.aborted === true) {
      return { submitted: false };
    }
    await new Promise<void>((resolve) => {
      const listeners = this.#waiters.get(targetId) ?? new Set<() => void>();
      this.#waiters.set(targetId, listeners);
      const done = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", done);
        listeners.delete(done);
        if (listeners.size === 0) this.#waiters.delete(targetId);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      listeners.add(done);
      signal?.addEventListener("abort", done, { once: true });
    });
    const after = this.#entries.get(targetId);
    return matches(after) ? { submitted: true, output: after?.output } : { submitted: false };
  }

  restore(targetId: string, previous: StoredStructuredOutput | undefined): void {
    if (previous === undefined) {
      this.#entries.delete(targetId);
      return;
    }
    this.#entries.set(targetId, previous);
  }

  clear(targetId: string): void {
    this.#entries.delete(targetId);
    this.#waiters.delete(targetId);
  }
}

/** Host-side capability adapter for `PlatformStructuredOutputHostPort`. */
export function createStructuredOutputHostPort(
  targetId: string,
  store: StructuredOutputStore,
): PlatformStructuredOutputHostPort | undefined {
  if (!store.hasExpectedSchema(targetId)) return undefined;
  return {
    submit: async (json) => {
      const outcome = store.submit(targetId, json);
      if (outcome.status === "rejected") {
        return {
          status: "rejected",
          error: outcome.code ?? "schema-validation-failed",
          message: outcome.error,
          ...(outcome.details === undefined ? {} : { errors: outcome.details }),
        };
      }
      return { status: "submitted", value: outcome.output };
    },
  };
}

export function createSubmitOutputTools(input: {
  readonly targetId: string;
  readonly store: StructuredOutputStore;
  readonly toolConstraints?: ReadonlyArray<string>;
  readonly profileDisplayName?: string;
}): AppManagedToolSet {
  const allowlist = input.toolConstraints ?? [];
  const structuredOutput = createStructuredOutputHostPort(input.targetId, input.store);
  const port: PlatformToolHostPort = {
    turn: {
      mode: "code",
      inPlan: () => false,
      fullAccess: () => true,
      allowed: () => true,
    },
    ...(structuredOutput === undefined ? {} : { structuredOutput }),
  };
  const set = composeBuiltinPlatformToolSet({
    plugins: [builtinSubmitOutputToolPlugin],
    port,
    allowTool: (name) => isToolAllowedByAllowlist(allowlist, name),
  });
  return {
    definitions: set.definitions,
    execute: async ({ name, inputJson, signal }) => {
      const profile = decideProfileToolConstraint({
        toolId: SUBMIT_OUTPUT_TOOL_NAME,
        toolConstraints: allowlist,
        profileDisplayName: input.profileDisplayName ?? "the bound profile",
      });
      if (profile.status === "refused") {
        return {
          result: { error: "profile-tool-refused", message: profile.reason },
          isError: true,
        };
      }
      const outcome = await set.execute({
        name,
        inputJson,
        ...(signal === undefined ? {} : { signal }),
      });
      return {
        result: outcome.result,
        isError: outcome.isError === true,
      };
    },
  };
}
