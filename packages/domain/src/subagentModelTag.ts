import type {
  ProviderModel,
  ProviderModelOption,
  ProviderModelOptionValues,
} from "@octant/contracts";

import {
  findAgentMentions,
  formatAgentMention,
  insertAgentMention,
  type AgentMentionMatch,
  type SubagentModelTag,
} from "./agentMentionText";

export type { SubagentModelTag };
export type SubagentModelTagMatch = Omit<AgentMentionMatch, "tag"> & {
  readonly tag: SubagentModelTag;
};

/** The model-only view keeps the existing @model copy and paste API. */
export function findSubagentModelTags(text: string): ReadonlyArray<SubagentModelTagMatch> {
  return findAgentMentions(text).flatMap((match) => {
    if (match.tag.kind !== "model") return [];
    const { kind: _kind, ...tag } = match.tag;
    return [{ ...match, tag }];
  });
}

export function formatSubagentModelTag(tag: SubagentModelTag): string {
  return formatAgentMention({ kind: "model", ...tag });
}

export function insertSubagentModelTag(
  draft: string,
  range: { readonly start: number; readonly end: number },
  tag: SubagentModelTag,
): { readonly draft: string; readonly caret: number } {
  return insertAgentMention(draft, range, { kind: "model", ...tag });
}

/**
 * Option ids across runtimes that select a model's reasoning or thinking effort:
 * Claude (`effort`), Codex / Octant Harness (`reasoning`), ACP profiles
 * (`thinking`, `thought_level`, `effort`), and Grok / OpenAI-style metadata
 * (`reasoning_effort`, `reasoning-effort`).
 */
export const SUBAGENT_REASONING_OPTION_IDS: ReadonlySet<string> = new Set([
  "reasoning",
  "effort",
  "thinking",
  "thought_level",
  "reasoning_effort",
  "reasoning-effort",
]);

/**
 * The reasoning values a model advertises for a subagent route across any
 * supported runtime reasoning option id.
 */
export function subagentReasoningValues(
  model: Pick<ProviderModel, "options">,
): ReadonlyArray<string> {
  const seen = new Set<string>();
  const values: Array<string> = [];
  for (const option of model.options) {
    if (option.kind !== "selection" || !SUBAGENT_REASONING_OPTION_IDS.has(option.id)) continue;
    for (const value of option.values) {
      if (seen.has(value)) continue;
      seen.add(value);
      values.push(value);
    }
  }
  return values;
}

/** Extracts the active reasoning value from a stored `ProviderModelOptionValues` map. */
export function extractReasoningFromModelOptions(
  values: Readonly<Record<string, string>> | undefined,
): string | undefined {
  if (values === undefined) return undefined;
  for (const id of SUBAGENT_REASONING_OPTION_IDS) {
    const candidate = values[id]?.trim();
    if (candidate !== undefined && candidate.length > 0) {
      return candidate.slice(0, 128);
    }
  }
  return undefined;
}

/** Agent-facing description of one model option advertised by a provider catalog. */
export type OrchestrationModelOptionSummary =
  | {
      readonly id: string;
      readonly label: string;
      readonly kind: "selection";
      readonly values: ReadonlyArray<string>;
      readonly defaultValue?: string;
    }
  | {
      readonly id: string;
      readonly label: string;
      readonly kind: "boolean";
      readonly values: ReadonlyArray<boolean>;
      readonly defaultValue?: boolean;
    };

export function formatOrchestrationModelOptions(
  options: ReadonlyArray<ProviderModelOption>,
): ReadonlyArray<OrchestrationModelOptionSummary> {
  return options.map((option) =>
    option.kind === "boolean"
      ? {
          id: option.id,
          label: option.displayName,
          kind: "boolean" as const,
          values: [false, true],
        }
      : {
          id: option.id,
          label: option.displayName,
          kind: "selection" as const,
          values: [...option.values],
        },
  );
}

/**
 * Validates and merges `reasoning` and provider-specific `options` (including
 * boolean toggles and selection enums such as `effort`, `thought_level`,
 * `thinking`, `service-tier`, or `speed`) into `ProviderModelOptionValues`.
 * Passing an empty `options: {}` clears inherited `baseOptions`.
 */
export function resolveOrchestrationModelOptionValues(input: {
  readonly declaredOptions: ReadonlyArray<ProviderModelOption> | undefined;
  readonly modelId: string;
  readonly reasoning?: string | undefined;
  readonly options?: Readonly<Record<string, string | boolean>> | undefined;
  readonly baseOptions?: Readonly<Record<string, string>> | undefined;
}):
  | {
      readonly ok: true;
      readonly modelOptionValues: ProviderModelOptionValues | undefined;
      readonly reasoning?: string;
    }
  | {
      readonly ok: false;
      readonly reason: "reasoning-unsupported" | "option-unsupported";
      readonly message: string;
    } {
  const hasExplicitClear = input.options !== undefined && Object.keys(input.options).length === 0;
  const next: Record<string, string> = hasExplicitClear ? {} : { ...(input.baseOptions ?? {}) };
  let resolvedReasoning: string | undefined;

  if (input.reasoning !== undefined) {
    const requested = input.reasoning.trim();
    if (requested.length === 0 || requested.length > 128) {
      return {
        ok: false,
        reason: "reasoning-unsupported",
        message: "reasoning must be a non-empty string up to 128 characters.",
      };
    }
    if (input.declaredOptions === undefined) {
      return {
        ok: false,
        reason: "reasoning-unsupported",
        message: `Model "${input.modelId}" options could not be resolved to apply reasoning "${requested}".`,
      };
    }
    const reasoningOptions = input.declaredOptions.filter(
      (option): option is Extract<ProviderModelOption, { readonly kind: "selection" }> =>
        option.kind === "selection" && SUBAGENT_REASONING_OPTION_IDS.has(option.id),
    );
    const matching = reasoningOptions.filter((option) => option.values.includes(requested));
    const selected = matching[0];
    if (selected === undefined) {
      const supported = [...new Set(reasoningOptions.flatMap((option) => option.values))];
      return {
        ok: false,
        reason: "reasoning-unsupported",
        message:
          supported.length > 0
            ? `Model "${input.modelId}" does not support reasoning "${requested}". Supported values: ${supported.join(", ")}.`
            : `Model "${input.modelId}" does not advertise a selectable reasoning option.`,
      };
    }
    next[selected.id] = requested;
    resolvedReasoning = requested;
  }

  if (input.options !== undefined && !hasExplicitClear) {
    if (input.declaredOptions === undefined) {
      return {
        ok: false,
        reason: "option-unsupported",
        message: `Model "${input.modelId}" options could not be resolved on this host.`,
      };
    }
    const entries = Object.entries(input.options);
    if (entries.length > 16) {
      return {
        ok: false,
        reason: "option-unsupported",
        message: "At most 16 model options can be specified.",
      };
    }
    for (const [rawKey, rawValue] of entries) {
      const key = rawKey.trim();
      const declared =
        input.declaredOptions.find((option) => option.id === key) ??
        (SUBAGENT_REASONING_OPTION_IDS.has(key)
          ? input.declaredOptions.find(
              (option) =>
                option.kind === "selection" && SUBAGENT_REASONING_OPTION_IDS.has(option.id),
            )
          : undefined);
      if (declared === undefined) {
        const available = input.declaredOptions.map((option) => option.id);
        return {
          ok: false,
          reason: "option-unsupported",
          message:
            available.length > 0
              ? `Model "${input.modelId}" does not declare option "${key}". Available options: ${available.join(", ")}.`
              : `Model "${input.modelId}" declares no configurable options.`,
        };
      }
      if (declared.kind === "boolean") {
        if (typeof rawValue !== "boolean" && rawValue !== "true" && rawValue !== "false") {
          return {
            ok: false,
            reason: "option-unsupported",
            message: `Option "${declared.id}" on model "${input.modelId}" expects true or false.`,
          };
        }
        next[declared.id] = String(rawValue);
      } else {
        if (typeof rawValue !== "string" || !declared.values.includes(rawValue)) {
          return {
            ok: false,
            reason: "option-unsupported",
            message: `Option "${declared.id}" on model "${input.modelId}" does not support "${String(rawValue)}". Supported values: ${declared.values.join(", ")}.`,
          };
        }
        next[declared.id] = rawValue;
        if (SUBAGENT_REASONING_OPTION_IDS.has(declared.id)) {
          resolvedReasoning = rawValue;
        }
      }
    }
  }

  const finalReasoning = resolvedReasoning ?? extractReasoningFromModelOptions(next);
  return {
    ok: true,
    modelOptionValues: Object.keys(next).length > 0 ? next : hasExplicitClear ? {} : undefined,
    ...(finalReasoning === undefined ? {} : { reasoning: finalReasoning }),
  };
}
