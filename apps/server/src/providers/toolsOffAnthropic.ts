import type { TurnUsage } from "@octant/contracts";
import { Schema } from "effect";
import type { ToolsOffMessage } from "./toolsOffThreadEndpoint";

export function toolsOffAnthropicBody(
  modelId: string,
  messages: readonly ToolsOffMessage[],
  maxOutputTokens: number,
): unknown {
  return {
    model: modelId,
    max_tokens: maxOutputTokens,
    stream: false,
    messages: messages.map(({ role, text }) => ({ role, content: text })),
  };
}

const count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
const counts = Schema.Struct({
  input_tokens: count,
  output_tokens: count,
  cache_read_input_tokens: Schema.optional(Schema.NullOr(count)),
  cache_creation_input_tokens: Schema.optional(Schema.NullOr(count)),
  cache_creation: Schema.optional(
    Schema.NullOr(
      Schema.Struct({ ephemeral_5m_input_tokens: count, ephemeral_1h_input_tokens: count }),
    ),
  ),
  output_tokens_details: Schema.optional(
    Schema.NullOr(Schema.Struct({ thinking_tokens: Schema.NullOr(count) })),
  ),
});

// Account for a dispatched request even if its content or stop reason is unusable.
const decodeCounts = Schema.decodeUnknownOption(Schema.Struct({ usage: counts }));

function readUsage(value: unknown): TurnUsage | undefined {
  const decoded = decodeCounts(value);
  if (decoded._tag === "None") return undefined;
  const usage = decoded.value.usage;
  const cache = usage.cache_creation;
  const split =
    cache === undefined || cache === null
      ? undefined
      : cache.ephemeral_5m_input_tokens + cache.ephemeral_1h_input_tokens;
  const read = usage.cache_read_input_tokens ?? undefined;
  const write = usage.cache_creation_input_tokens ?? split;
  const reasoning = usage.output_tokens_details?.thinking_tokens ?? undefined;
  // Anthropic excludes both cache buckets from input but includes thinking in output.
  const inputTokens = usage.input_tokens + (read ?? 0) + (write ?? 0);
  if (
    (split !== undefined && split !== write) ||
    (reasoning ?? 0) > usage.output_tokens ||
    !Number.isSafeInteger(inputTokens + usage.output_tokens)
  ) {
    return undefined;
  }
  return {
    inputTokens,
    outputTokens: usage.output_tokens,
    ...(read === undefined ? {} : { cacheReadInputTokens: read }),
    ...(write === undefined ? {} : { cacheWriteInputTokens: write }),
    ...(reasoning === undefined ? {} : { reasoningTokens: reasoning }),
  };
}

const identifier = Schema.Trimmed.check(Schema.isNonEmpty());
const metadata = Schema.optional(Schema.NullOr(Schema.String));
const decodeMessage = Schema.decodeUnknownOption(
  Schema.Struct({
    id: identifier,
    model: identifier,
    type: Schema.Literal("message"),
    role: Schema.Literal("assistant"),
    stop_reason: Schema.Literal("end_turn"),
    stop_sequence: Schema.Null,
    stop_details: Schema.optional(Schema.Null),
    container: Schema.optional(Schema.Null),
    diagnostics: Schema.optional(Schema.Null),
    content: Schema.Array(
      Schema.Struct({
        type: Schema.Literal("text"),
        text: Schema.String.check(Schema.isNonEmpty()),
        citations: Schema.optional(Schema.NullOr(Schema.Tuple([]))),
      }),
    ),
    usage: Schema.Struct({
      ...counts.fields,
      service_tier: metadata,
      inference_geo: metadata,
      speed: metadata,
      server_tool_use: Schema.optional(
        Schema.NullOr(
          Schema.Struct({
            web_fetch_requests: Schema.optional(Schema.Literal(0)),
            web_search_requests: Schema.Literal(0),
          }),
        ),
      ),
    }),
  }),
  { onExcessProperty: "error" },
);

export function readToolsOffAnthropicReply(value: unknown): {
  readonly text: string | undefined;
  readonly usage: TurnUsage | undefined;
} {
  const usage = readUsage(value);
  const message = decodeMessage(value);
  if (usage === undefined || message._tag === "None") return { text: undefined, usage };
  let text = "";
  for (const block of message.value.content) {
    if (text.length + block.text.length > 1_000_000) return { text: undefined, usage };
    text += block.text;
  }
  return { text: text.trim().length === 0 ? undefined : text, usage };
}
