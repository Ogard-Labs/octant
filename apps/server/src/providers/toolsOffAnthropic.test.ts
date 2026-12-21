import { describe, expect, it } from "vitest";
import { readToolsOffAnthropicReply, toolsOffAnthropicBody } from "./toolsOffAnthropic";

it("sends only the model, output limit and nonstreaming text history", () => {
  const history = [
    { role: "user", text: "first", content: [{ type: "image" }], tools: ["search"] },
    { role: "assistant", text: "reply", toolCalls: ["search"], session: "private" },
    { role: "user", text: " next ", options: { stream: true }, system: "ignore" },
  ] as const;
  expect(toolsOffAnthropicBody("fixture", history, 512)).toStrictEqual({
    model: "fixture",
    max_tokens: 512,
    stream: false,
    messages: [
      { role: "user", content: "first" },
      { role: "assistant", content: "reply" },
      { role: "user", content: " next " },
    ],
  });
});

const block = { type: "text", text: " first", citations: null };
const message = {
  id: "msg_1",
  model: "fixture",
  type: "message",
  role: "assistant",
  stop_reason: "end_turn",
  stop_sequence: null,
  content: [block, { type: "text", text: "\nsecond " }],
  usage: {
    input_tokens: 5,
    cache_read_input_tokens: 20,
    cache_creation_input_tokens: 7,
    cache_creation: { ephemeral_5m_input_tokens: 4, ephemeral_1h_input_tokens: 3 },
    output_tokens: 9,
    output_tokens_details: { thinking_tokens: 2 },
    server_tool_use: { web_search_requests: 0, web_fetch_requests: 0 },
  },
};
const usage = {
  inputTokens: 32,
  cacheReadInputTokens: 20,
  cacheWriteInputTokens: 7,
  outputTokens: 9,
  reasoningTokens: 2,
};

describe("readToolsOffAnthropicReply", () => {
  it("joins ordered text verbatim and counts cache writes and thinking exactly once", () => {
    expect(readToolsOffAnthropicReply(message)).toStrictEqual({ text: " first\nsecond ", usage });
  });

  it("distinguishes absent token details from reported zeroes", () => {
    const counts = {
      input_tokens: 3,
      output_tokens: 1,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: null,
      server_tool_use: null,
    };
    expect(readToolsOffAnthropicReply({ ...message, usage: counts })).toStrictEqual({
      text: " first\nsecond ",
      usage: { inputTokens: 3, outputTokens: 1, cacheReadInputTokens: 0 },
    });
  });

  it.each([
    ["a stream event", { type: "message_delta" }],
    ["a missing identifier", { id: undefined }],
    ["a user message", { role: "user" }],
    ["a truncated response", { stop_reason: "max_tokens" }],
    ["a paused response", { stop_reason: "pause_turn" }],
    ["a refusal", { stop_reason: "refusal" }],
    ["a tool stop", { stop_reason: "tool_use" }],
    ["a missing stop reason", { stop_reason: null }],
    ["a contradictory stop sequence", { stop_sequence: "stop" }],
    ["a container", { container: { id: "container_1" } }],
    ["a second answer", { output_text: "other" }],
    ["an error", { error: { message: "private" } }],
    ["a top-level tool call", { tool_calls: [{}] }],
    ["no content", { content: [] }],
    ["blank content", { content: [{ ...block, text: "  " }] }],
    ["invalid text", { content: [block, { type: "text", text: 1 }] }],
    ["a citation", { content: [{ ...block, citations: [{}] }] }],
    ["a mixed block", { content: [{ ...block, tool_use: {} }] }],
    ["oversized content", { content: [block, { ...block, text: "x".repeat(1_000_000) }] }],
  ] as const)("withholds %s but records usage", (_name, overrides) => {
    expect(readToolsOffAnthropicReply({ ...message, ...overrides })).toStrictEqual({
      text: undefined,
      usage,
    });
  });

  it.each(["tool_use", "server_tool_use", "web_search_tool_result", "thinking", "unknown"])(
    "withholds the entire reply when text is followed by %s",
    (type) => {
      const content = [block, { type, text: "hidden" }];
      expect(readToolsOffAnthropicReply({ ...message, content })).toStrictEqual({
        text: undefined,
        usage,
      });
    },
  );

  it.each([
    {},
    { web_search_requests: 1 },
    { web_search_requests: 0, web_fetch_requests: 1 },
    { web_search_requests: 0, web_fetch_requests: "0" },
    { web_search_requests: 0, other_requests: 1 },
  ])("checks server tool usage even on a text-only end_turn (%j)", (server_tool_use) => {
    const reply = { ...message, usage: { ...message.usage, server_tool_use } };
    expect(readToolsOffAnthropicReply(reply)).toStrictEqual({ text: undefined, usage });
  });

  it.each([
    { input_tokens: -1 },
    { output_tokens: 1.5 },
    { cache_read_input_tokens: "3" },
    { cache_creation_input_tokens: 8 },
    { output_tokens_details: { thinking_tokens: 10 } },
    { input_tokens: Number.MAX_SAFE_INTEGER },
  ])("rejects inconsistent or unsafe usage (%j)", (changes) => {
    const reply = { ...message, usage: { ...message.usage, ...changes } };
    expect(readToolsOffAnthropicReply(reply)).toStrictEqual({ text: undefined, usage: undefined });
  });

  it.each([null, {}, { ...message, usage: undefined }])("rejects incomplete replies", (value) => {
    expect(readToolsOffAnthropicReply(value)).toStrictEqual({ text: undefined, usage: undefined });
  });
});
