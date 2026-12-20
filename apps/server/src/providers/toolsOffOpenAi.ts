import type { TurnUsage } from "@octant/contracts";
import type { ToolsOffMessage } from "./toolsOffChatEndpoint";

type Protocol = "responses" | "chat-completions";
type Fields = Readonly<Record<string, unknown>>;

export function toolsOffOpenAiBody(
  protocol: Protocol,
  modelId: string,
  messages: ReadonlyArray<ToolsOffMessage>,
  maxOutputTokens: number,
  gemini: boolean,
): unknown {
  const history = messages.map(({ role, text }) => ({ role, content: text }));
  const request = { model: modelId, stream: false };
  if (protocol === "responses") {
    return { ...request, input: history, store: false, max_output_tokens: maxOutputTokens };
  }
  return {
    ...request,
    messages: history,
    ...(gemini ? { max_tokens: maxOutputTokens } : { max_completion_tokens: maxOutputTokens }),
  };
}

export function readToolsOffOpenAiReply(
  protocol: Protocol,
  value: unknown,
): { readonly text: string | undefined; readonly usage: TurnUsage | undefined } {
  if (!isRecord(value)) return { text: undefined, usage: undefined };
  // Account for the entire request even when no part of the answer can be shown.
  const usage = readUsage(protocol, value);
  if (
    (value.usage != null && usage === undefined) ||
    value.error != null ||
    value.incomplete_details != null ||
    value.refusal != null ||
    value.function_call != null ||
    !empty(value.tool_calls) ||
    !empty(value.tools) ||
    value.output_text !== undefined
  ) {
    return { text: undefined, usage };
  }
  const text = protocol === "responses" ? responseText(value) : completionText(value);
  if (text === undefined || text.length > 1_000_000 || text.trim() === "") {
    return { text: undefined, usage };
  }
  return { text, usage };
}

function completionText(value: Fields): string | undefined {
  if (
    value.object !== "chat.completion" ||
    value.status != null ||
    value.output !== undefined ||
    !Array.isArray(value.choices) ||
    value.choices.length !== 1
  ) {
    return undefined;
  }
  const choice: unknown = value.choices[0];
  if (
    !isRecord(choice) ||
    choice.index !== 0 ||
    choice.finish_reason !== "stop" ||
    !only(choice, ["index", "finish_reason", "message"])
  ) {
    return undefined;
  }
  const message = choice.message;
  if (
    !isRecord(message) ||
    message.role !== "assistant" ||
    typeof message.content !== "string" ||
    !only(message, ["role", "content", "annotations", "tool_calls"]) ||
    !empty(message.annotations) ||
    !empty(message.tool_calls)
  ) {
    return undefined;
  }
  return message.content;
}

function responseText(value: Fields): string | undefined {
  if (
    value.object !== "response" ||
    value.status !== "completed" ||
    value.previous_response_id != null ||
    value.conversation != null ||
    (value.store != null && value.store !== false) ||
    value.choices !== undefined ||
    !Array.isArray(value.output) ||
    value.output.length < 1 ||
    value.output.length > 2
  ) {
    return undefined;
  }
  // Discard the reasoning marker and its opaque state. Never replay it as history.
  if (value.output.length === 2) {
    const marker: unknown = value.output[0];
    if (
      !isRecord(marker) ||
      marker.type !== "reasoning" ||
      !only(marker, ["id", "type", "status", "summary", "content", "encrypted_content"]) ||
      (marker.encrypted_content != null && typeof marker.encrypted_content !== "string") ||
      (marker.status != null && marker.status !== "completed") ||
      !Array.isArray(marker.summary) ||
      marker.summary.length !== 0 ||
      !empty(marker.content)
    ) {
      return undefined;
    }
  }
  const message: unknown = value.output.at(-1);
  if (
    !isRecord(message) ||
    !only(message, ["id", "type", "role", "status", "phase", "content"]) ||
    message.type !== "message" ||
    message.role !== "assistant" ||
    message.status !== "completed" ||
    (message.phase != null && message.phase !== "final_answer") ||
    !Array.isArray(message.content)
  ) {
    return undefined;
  }
  let text = "";
  for (const part of message.content) {
    if (
      !isRecord(part) ||
      !only(part, ["type", "text", "annotations", "logprobs"]) ||
      part.type !== "output_text" ||
      typeof part.text !== "string" ||
      !empty(part.annotations) ||
      !empty(part.logprobs)
    ) {
      return undefined;
    }
    text += part.text;
  }
  return text;
}

function readUsage(protocol: Protocol, value: Fields): TurnUsage | undefined {
  const usage = value.usage;
  if (!isRecord(usage)) return undefined;
  const chat = protocol === "chat-completions";
  const inputTokens = chat ? usage.prompt_tokens : usage.input_tokens;
  const generated = chat ? usage.completion_tokens : usage.output_tokens;
  const total = usage.total_tokens;
  const input = (chat ? usage.prompt_tokens_details : usage.input_tokens_details) ?? {};
  const output = (chat ? usage.completion_tokens_details : usage.output_tokens_details) ?? {};
  if (
    !count(inputTokens) ||
    !count(generated) ||
    !count(total) ||
    !isRecord(input) ||
    !isRecord(output)
  ) {
    return undefined;
  }
  const cacheRead = input.cached_tokens;
  const cacheWrite = input.cache_write_tokens;
  let reasoning = output.reasoning_tokens;
  const outputTokens = total - inputTokens;
  // Gemini can include thinking in total_tokens but exclude it from completion_tokens.
  if (outputTokens !== generated) {
    const difference = outputTokens - generated;
    if (
      !chat ||
      typeof value.model !== "string" ||
      !/^(?:models\/)?gemini-/.test(value.model) ||
      difference < 0 ||
      (reasoning != null && reasoning !== difference)
    ) {
      return undefined;
    }
    reasoning = difference;
  }
  if (
    !optionalCount(cacheRead) ||
    !optionalCount(cacheWrite) ||
    !optionalCount(reasoning) ||
    (cacheRead ?? 0) + (cacheWrite ?? 0) > inputTokens ||
    (reasoning ?? 0) > outputTokens
  ) {
    return undefined;
  }
  return {
    inputTokens,
    outputTokens,
    ...(cacheRead == null ? {} : { cacheReadInputTokens: cacheRead }),
    ...(cacheWrite == null ? {} : { cacheWriteInputTokens: cacheWrite }),
    ...(reasoning == null ? {} : { reasoningTokens: reasoning }),
  };
}

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function optionalCount(value: unknown): value is number | null | undefined {
  return value == null || count(value);
}

function isRecord(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function empty(value: unknown): boolean {
  return value == null || (Array.isArray(value) && value.length === 0);
}

// Optional fields such as refusal and logprobs are often returned as null.
function only(value: Fields, allowed: ReadonlyArray<string>): boolean {
  return Object.keys(value).every((key) => value[key] == null || allowed.includes(key));
}
