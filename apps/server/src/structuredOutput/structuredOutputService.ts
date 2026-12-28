import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { MAX_PROVIDER_TOOL_RESULT_BYTES } from "@octant/contracts";
import {
  decideProfileToolConstraint,
  isToolAllowedByAllowlist,
  validateJsonAgainstSchema,
} from "@octant/domain";
import type {
  PlatformStructuredOutputHostPort,
  PlatformToolHostPort,
} from "@octant/plugin-host/ports/platform-tools";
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

/** What the owner's journal answered for a redacted, validated value. */
export type OwnedOutputAdmission =
  | "accepted"
  | "expired"
  | "already-accepted"
  | "stale-output"
  | "not-recorded";

/** A redacted value, or why the value cannot be redacted without changing its meaning. */
export type OwnedOutputRedaction =
  | { readonly status: "redacted"; readonly value: unknown; readonly withheld: boolean }
  | { readonly status: "refused"; readonly code: "secret-in-key"; readonly message: string };

/**
 * The claim that holds a target's expectation. A held expectation is filled
 * only through a port built for the claim's own turn, and only once the
 * owner's journal has recorded the value: the store is process-local, and a
 * workflow must read the output after a restart.
 */
export interface StructuredOutputOwner {
  /** The claim's identity; holding again with the same key answers `held`. */
  readonly key: string;
  /** The one turn whose tools may submit to this expectation. */
  readonly turnId: string;
  readonly redact: (value: unknown) => OwnedOutputRedaction;
  /** The most the redacted value may take, JSON-encoded. */
  readonly maxValueBytes: number;
  /** Journals the redacted, validated value synchronously. */
  readonly admit: (value: unknown) => OwnedOutputAdmission;
}

interface HeldExpectation {
  readonly owner: StructuredOutputOwner;
  readonly schema: Readonly<Record<string, unknown>>;
  /** The last refusal's field errors, which the owner journals with the turn's end. */
  lastErrors?: ReadonlyArray<string>;
}

export type StructuredOutputSubmission =
  | { readonly status: "accepted"; readonly output: unknown }
  | {
      readonly status: "rejected";
      readonly code?:
        | "output-too-large"
        | "stale-output"
        | "expired"
        | "already-accepted"
        | "not-recorded"
        | "secret-in-key";
      readonly error: string;
      readonly details?: ReadonlyArray<string>;
    };

/**
 * Process-local store for structured turn/run JSON outputs requested via
 * `outputSchema` on `octant_agents` or `octant_threads`, and for the
 * expectations a workflow's claims hold on their threads.
 */
export class StructuredOutputStore {
  readonly #entries = new Map<string, StoredStructuredOutput>();
  /** Kept apart from `#entries`, so no ordinary writer can replace, clear or fill one. */
  readonly #held = new Map<string, HeldExpectation>();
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

  /**
   * Installs an ordinary expectation. While a claim holds the target this
   * installs nothing: a caller that can reach a held target asks `isHeld`
   * first and refuses as `output-busy`.
   */
  expect(targetId: string, schema: Readonly<Record<string, unknown>>, generation?: number): void {
    if (this.#held.has(targetId)) return;
    this.#entries.set(targetId, {
      schema,
      ...(generation === undefined ? {} : { generation }),
      delegation: (this.#delegations += 1),
    });
  }

  isHeld(targetId: string): boolean {
    return this.#held.has(targetId);
  }

  /**
   * Holds the target's expectation for a claim. `busy` while another claim
   * holds it or an ordinary expectation exists; holding again for the same
   * claim answers `held`, so recovery may hold on every pass.
   */
  hold(
    targetId: string,
    owner: StructuredOutputOwner,
    schema: Readonly<Record<string, unknown>>,
  ): "held" | "busy" {
    const held = this.#held.get(targetId);
    if (held !== undefined) return held.owner.key === owner.key ? "held" : "busy";
    if (this.#entries.has(targetId)) return "busy";
    this.#held.set(targetId, { owner, schema });
    return "held";
  }

  /** Releases the claim's own hold; another claim's is left in place. */
  release(targetId: string, ownerKey: string): void {
    if (this.#held.get(targetId)?.owner.key === ownerKey) this.#held.delete(targetId);
  }

  /** The claim holding the target's expectation for this turn, if any. */
  heldForTurn(targetId: string, turnId: string): StructuredOutputOwner | undefined {
    const held = this.#held.get(targetId);
    return held?.owner.turnId === turnId ? held.owner : undefined;
  }

  /** The field errors of the claim's last refused submission. */
  lastErrors(targetId: string, ownerKey: string): ReadonlyArray<string> | undefined {
    const held = this.#held.get(targetId);
    return held?.owner.key === ownerKey ? held.lastErrors : undefined;
  }

  /**
   * A submission through a claim's port: refused as `stale-output` once the
   * claim no longer holds the target, then parsed, redacted, size-checked and
   * validated as redacted, and accepted only when the owner's journal
   * recorded it.
   */
  submitOwned(targetId: string, ownerKey: string, rawJson: string): StructuredOutputSubmission {
    const held = this.#held.get(targetId);
    if (held?.owner.key !== ownerKey) {
      return {
        status: "rejected",
        code: "stale-output",
        error: "This turn's output is no longer expected.",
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
      return { status: "rejected", error: "json is not valid JSON text." };
    }
    const redacted = held.owner.redact(parsed);
    if (redacted.status === "refused") {
      return { status: "rejected", code: redacted.code, error: redacted.message };
    }
    const encodedBytes = Buffer.byteLength(JSON.stringify(redacted.value), "utf8");
    if (encodedBytes > held.owner.maxValueBytes) {
      return {
        status: "rejected",
        code: "output-too-large",
        error: `Output exceeds the ${held.owner.maxValueBytes} byte limit (${encodedBytes} bytes). Shorten the payload and submit again.`,
      };
    }
    const validation = validateJsonAgainstSchema(redacted.value, held.schema);
    if (!validation.ok) {
      held.lastErrors = validation.errors;
      return {
        status: "rejected",
        error: redacted.withheld
          ? "Submitted JSON does not match the requested outputSchema once a secret in it was withheld."
          : "Submitted JSON does not match the requested outputSchema.",
        details: validation.errors,
      };
    }
    const admission = held.owner.admit(redacted.value);
    switch (admission) {
      case "accepted":
        return { status: "accepted", output: redacted.value };
      case "expired":
        return {
          status: "rejected",
          code: "expired",
          error: "The step's time ran out before this output arrived.",
        };
      case "already-accepted":
        return {
          status: "rejected",
          code: "already-accepted",
          error: "A different output was already accepted for this turn.",
        };
      case "stale-output":
        return {
          status: "rejected",
          code: "stale-output",
          error: "This turn's output is no longer expected.",
        };
      case "not-recorded":
        return {
          status: "rejected",
          code: "not-recorded",
          error: "The output could not be recorded. Submit it again.",
        };
    }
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

  submit(targetId: string, rawJson: string): StructuredOutputSubmission {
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

  /** Puts back an ordinary expectation; a claim's hold on the target stays as it is. */
  restore(targetId: string, previous: StoredStructuredOutput | undefined): void {
    if (this.#held.has(targetId)) return;
    if (previous === undefined) {
      this.#entries.delete(targetId);
      return;
    }
    this.#entries.set(targetId, previous);
  }

  /** Clears an ordinary expectation; a claim's hold on the target stays as it is. */
  clear(targetId: string): void {
    this.#entries.delete(targetId);
    this.#waiters.delete(targetId);
  }
}

/**
 * Host-side capability adapter for `PlatformStructuredOutputHostPort`. Built
 * for a turn a claim holds the target for, the port carries that claim for
 * its whole life: its submissions go only to that claim's expectation, and
 * never to an ordinary one a later writer installs on the same target.
 */
export function createStructuredOutputHostPort(
  targetId: string,
  store: StructuredOutputStore,
  turn?: { readonly turnId: string },
): PlatformStructuredOutputHostPort | undefined {
  const owner = turn === undefined ? undefined : store.heldForTurn(targetId, turn.turnId);
  if (owner === undefined && !store.hasExpectedSchema(targetId)) return undefined;
  return {
    submit: async (json) => {
      const outcome =
        owner === undefined
          ? store.submit(targetId, json)
          : store.submitOwned(targetId, owner.key, json);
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
  /** The turn the tools serve, so a claim's hold on the target reaches only its own turn. */
  readonly turnId?: string;
  readonly toolConstraints?: ReadonlyArray<string>;
  readonly profileDisplayName?: string;
}): AppManagedToolSet {
  const allowlist = input.toolConstraints ?? [];
  const structuredOutput = createStructuredOutputHostPort(
    input.targetId,
    input.store,
    input.turnId === undefined ? undefined : { turnId: input.turnId },
  );
  const port: PlatformToolHostPort = {
    turn: {
      mode: THREAD_ROUTE.checkout,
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
