import { MAX_PROVIDER_TOOL_RESULT_BYTES } from "@octant/contracts";
import { decideProfileToolConstraint, isToolAllowedByAllowlist } from "@octant/domain";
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

export type JsonSchemaValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly errors: ReadonlyArray<string> };

/**
 * Pure, dependency-free JSON Schema validator covering the structural subset
 * used for structured turn outputs (`type`, `required`, `properties`,
 * `additionalProperties`, `items`, `enum`, `const`, `minLength`, `maxLength`,
 * `minimum`, `maximum`, `minItems`, `maxItems`, `anyOf`, `oneOf`).
 */
export function validateJsonAgainstSchema(
  value: unknown,
  schema: Readonly<Record<string, unknown>>,
  path = "$",
): JsonSchemaValidationResult {
  const errors: string[] = [];
  checkNode(value, schema, path, errors);
  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

function checkNode(
  value: unknown,
  schema: Readonly<Record<string, unknown>>,
  path: string,
  errors: string[],
): void {
  if (errors.length >= 16) return;

  if ("const" in schema && !deepEqual(value, schema.const)) {
    errors.push(`${path}: expected constant ${JSON.stringify(schema.const)}.`);
    return;
  }

  if (Array.isArray(schema.enum)) {
    if (!schema.enum.some((entry) => deepEqual(value, entry))) {
      errors.push(`${path}: value is not one of the allowed enum values.`);
      return;
    }
  }

  if (Array.isArray(schema.anyOf)) {
    const matched = schema.anyOf.some(
      (sub) => isRecord(sub) && validateJsonAgainstSchema(value, sub, path).ok,
    );
    if (!matched) {
      errors.push(`${path}: value did not match any branch in anyOf.`);
      return;
    }
  }

  if (Array.isArray(schema.oneOf)) {
    const matches = schema.oneOf.filter(
      (sub) => isRecord(sub) && validateJsonAgainstSchema(value, sub, path).ok,
    ).length;
    if (matches !== 1) {
      errors.push(`${path}: value must match exactly one branch in oneOf (matched ${matches}).`);
      return;
    }
  }

  const expectedType = schema.type;
  if (expectedType !== undefined) {
    const allowedTypes = Array.isArray(expectedType)
      ? expectedType.filter((t): t is string => typeof t === "string")
      : typeof expectedType === "string"
        ? [expectedType]
        : [];
    if (allowedTypes.length > 0 && !allowedTypes.some((type) => matchesJsonType(value, type))) {
      errors.push(`${path}: expected ${allowedTypes.join(" | ")}, got ${describeType(value)}.`);
      return;
    }
  }

  if (typeof value === "string") {
    if (typeof schema.minLength === "number" && value.length < schema.minLength) {
      errors.push(
        `${path}: string length ${value.length} is less than minLength ${schema.minLength}.`,
      );
    }
    if (typeof schema.maxLength === "number" && value.length > schema.maxLength) {
      errors.push(`${path}: string length ${value.length} exceeds maxLength ${schema.maxLength}.`);
    }
  }

  if (typeof value === "number") {
    if (typeof schema.minimum === "number" && value < schema.minimum) {
      errors.push(`${path}: ${value} is less than minimum ${schema.minimum}.`);
    }
    if (typeof schema.maximum === "number" && value > schema.maximum) {
      errors.push(`${path}: ${value} exceeds maximum ${schema.maximum}.`);
    }
  }

  if (Array.isArray(value)) {
    if (typeof schema.minItems === "number" && value.length < schema.minItems) {
      errors.push(
        `${path}: array length ${value.length} is less than minItems ${schema.minItems}.`,
      );
    }
    if (typeof schema.maxItems === "number" && value.length > schema.maxItems) {
      errors.push(`${path}: array length ${value.length} exceeds maxItems ${schema.maxItems}.`);
    }
    if (isRecord(schema.items)) {
      for (let i = 0; i < value.length; i += 1) {
        checkNode(value[i], schema.items, `${path}[${i}]`, errors);
      }
    }
  }

  if (isRecord(value)) {
    if (Array.isArray(schema.required)) {
      for (const req of schema.required) {
        if (typeof req === "string" && !(req in value)) {
          errors.push(`${path}: missing required property "${req}".`);
        }
      }
    }
    const properties = isRecord(schema.properties) ? schema.properties : undefined;
    for (const [key, propValue] of Object.entries(value)) {
      const propSchema = properties?.[key];
      if (isRecord(propSchema)) {
        checkNode(propValue, propSchema, `${path}.${key}`, errors);
      } else if (schema.additionalProperties === false) {
        errors.push(`${path}: unexpected property "${key}".`);
      } else if (isRecord(schema.additionalProperties)) {
        checkNode(propValue, schema.additionalProperties, `${path}.${key}`, errors);
      }
    }
  }
}

function matchesJsonType(value: unknown, type: string): boolean {
  switch (type) {
    case "null":
      return value === null;
    case "boolean":
      return typeof value === "boolean";
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "array":
      return Array.isArray(value);
    case "object":
      return isRecord(value);
    default:
      return true;
  }
}

function describeType(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function deepEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, idx) => deepEqual(item, right[idx]));
  }
  if (isRecord(left) && isRecord(right)) {
    const leftKeys = Object.keys(left);
    const rightKeys = Object.keys(right);
    return (
      leftKeys.length === rightKeys.length &&
      leftKeys.every((key) => key in right && deepEqual(left[key], right[key]))
    );
  }
  return false;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export interface StoredStructuredOutput {
  readonly schema: Readonly<Record<string, unknown>>;
  readonly generation?: number;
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
  readonly #clock: () => string;

  constructor(options?: { readonly clock?: () => string }) {
    this.#clock = options?.clock ?? (() => new Date().toISOString());
  }

  expect(targetId: string, schema: Readonly<Record<string, unknown>>, generation?: number): void {
    this.#entries.set(targetId, {
      schema,
      ...(generation === undefined ? {} : { generation }),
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
      output: parsed,
      submittedAt: this.#clock(),
    });
    const waiters = this.#waiters.get(targetId);
    if (waiters !== undefined) {
      this.#waiters.delete(targetId);
      for (const wake of waiters) wake();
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
