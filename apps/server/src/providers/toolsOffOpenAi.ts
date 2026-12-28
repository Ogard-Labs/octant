import type { TurnUsage } from "@octant/contracts";
import { readChatCompletionsUsage } from "./openAiChatCompletions";
import type { ToolsOffMessage } from "./toolsOffThreadEndpoint";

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
  gemini = false,
): { readonly text: string | undefined; readonly usage: TurnUsage | undefined } {
  if (!isRecord(value)) return { text: undefined, usage: undefined };
  // Account for the entire request even when no part of the answer can be shown.
  const usage = readUsage(protocol, value.usage, gemini);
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
    (choice.native_finish_reason != null && choice.native_finish_reason !== "stop") ||
    !only(choice, ["index", "finish_reason", "native_finish_reason", "message"])
  ) {
    return undefined;
  }
  const message = choice.message;
  if (
    !isRecord(message) ||
    message.role !== "assistant" ||
    typeof message.content !== "string" ||
    (message.reasoning_content != null && typeof message.reasoning_content !== "string") ||
    !only(message, ["role", "content", "annotations", "tool_calls", "reasoning_content"]) ||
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

function readUsage(protocol: Protocol, value: unknown, gemini: boolean): TurnUsage | undefined {
  if (!isRecord(value)) return undefined;
  // Normalize only the wire names. Apply the same count, cache and reported
  // charge checks as the streaming adapter, even for a withheld answer.
  try {
    if (protocol === "responses") {
      return readChatCompletionsUsage({
        prompt_tokens: value.input_tokens,
        completion_tokens: value.output_tokens,
        total_tokens: value.total_tokens,
        prompt_tokens_details: value.input_tokens_details,
        completion_tokens_details: value.output_tokens_details,
        cost: value.cost,
        is_byok: value.is_byok,
      });
    }
    // Google's endpoint can include thinking only in total_tokens. This
    // exception follows the pinned recipient, never a self-reported model ID.
    if (gemini) {
      const { prompt_tokens: input, completion_tokens: generated, total_tokens: total } = value;
      const details = value.completion_tokens_details ?? {};
      if (!count(input) || !count(generated) || !count(total) || !isRecord(details))
        return undefined;
      const difference = total - input - generated;
      if (difference > 0) {
        if (details.reasoning_tokens != null && details.reasoning_tokens !== difference)
          return undefined;
        return readChatCompletionsUsage({
          ...value,
          completion_tokens: total - input,
          completion_tokens_details: { ...details, reasoning_tokens: difference },
        });
      }
    }
    return readChatCompletionsUsage(value);
  } catch {
    return undefined;
  }
}

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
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
