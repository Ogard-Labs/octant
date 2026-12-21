import { describe, expect, it } from "vitest";
import { readToolsOffOpenAiReply, toolsOffOpenAiBody } from "./toolsOffOpenAi";

const history = [
  { role: "user", text: "First", images: ["private"] },
  { role: "assistant", text: "Second", tool_calls: [{}] },
  { role: "user", text: "Third", previous_response_id: "private" },
] as const;
const messages = [
  { role: "user", content: "First" },
  { role: "assistant", content: "Second" },
  { role: "user", content: "Third" },
];

describe("Tools off request bodies", () => {
  it("sends only bounded, nonstreaming text history to each API", () => {
    const request = { model: "model", stream: false };
    expect(toolsOffOpenAiBody("responses", "model", history, 128, false)).toStrictEqual({
      ...request,
      input: messages,
      store: false,
      max_output_tokens: 128,
    });
    expect(toolsOffOpenAiBody("chat-completions", "model", history, 128, false)).toStrictEqual({
      ...request,
      messages,
      max_completion_tokens: 128,
    });
    expect(toolsOffOpenAiBody("chat-completions", "model", history, 128, true)).toStrictEqual({
      ...request,
      messages,
      max_tokens: 128,
    });
  });
});

const usage = { inputTokens: 8, outputTokens: 5, cacheReadInputTokens: 3, reasoningTokens: 2 };
const assistant = { role: "assistant", content: " Answer ", refusal: null, annotations: [] };
const choice = { index: 0, message: assistant, finish_reason: "stop", logprobs: null };
const completion = {
  object: "chat.completion",
  choices: [choice],
  usage: {
    prompt_tokens: 8,
    completion_tokens: 5,
    total_tokens: 13,
    prompt_tokens_details: { cached_tokens: 3 },
    completion_tokens_details: { reasoning_tokens: 2 },
  },
};

describe("Tools off Chat Completions", () => {
  it("returns the unmodified assistant text and validated counts", () => {
    expect(readToolsOffOpenAiReply("chat-completions", completion)).toStrictEqual({
      text: " Answer ",
      usage,
    });
  });

  it("counts Gemini thinking once when it is reported only in the total", () => {
    const reply = {
      ...completion,
      model: "gemini-3-flash",
      usage: { prompt_tokens: 8, completion_tokens: 3, total_tokens: 13 },
    };
    expect(readToolsOffOpenAiReply("chat-completions", reply).usage).toBeUndefined();
    expect(readToolsOffOpenAiReply("chat-completions", reply, true)).toStrictEqual({
      text: " Answer ",
      usage: { inputTokens: 8, outputTokens: 5, reasoningTokens: 2 },
    });
  });

  it("keeps gateway charges and cache counts but discards private reasoning", () => {
    const reply = {
      ...completion,
      choices: [
        {
          ...choice,
          native_finish_reason: "stop",
          message: { ...assistant, reasoning_content: "private" },
        },
      ],
      usage: {
        prompt_tokens: 8,
        completion_tokens: 5,
        total_tokens: 13,
        prompt_cache_hit_tokens: 2,
        prompt_cache_miss_tokens: 6,
        cost: 0.005,
      },
    };
    expect(readToolsOffOpenAiReply("chat-completions", reply)).toStrictEqual({
      text: " Answer ",
      usage: { inputTokens: 8, outputTokens: 5, cacheReadInputTokens: 2, costUsd: 0.005 },
    });
    expect(
      readToolsOffOpenAiReply("chat-completions", {
        ...reply,
        usage: { ...reply.usage, is_byok: true, prompt_tokens_details: { cached_tokens: 3 } },
      }).usage,
    ).toStrictEqual({ inputTokens: 8, outputTokens: 5, cacheReadInputTokens: 3 });
  });

  it("withholds the entire choice but records usage for calls and unusable replies", () => {
    for (const patch of [
      { tool_calls: [{ type: "function" }] },
      { function_call: {} },
      { refusal: "blocked" },
      { role: "tool" },
      { content: [{ type: "text", text: "unsafe" }] },
      { content: " " },
      { audio: {} },
      { annotations: [{ type: "url_citation" }] },
    ]) {
      const choices = [{ ...choice, message: { ...assistant, ...patch } }];
      expect(readToolsOffOpenAiReply("chat-completions", { ...completion, choices })).toEqual({
        text: undefined,
        usage,
      });
    }
    for (const patch of [
      { object: "chat.completion.chunk" },
      { choices: [choice, choice] },
      { choices: [{ ...choice, index: 1 }] },
      { choices: [{ ...choice, finish_reason: "length" }] },
      { choices: [{ ...choice, finish_reason: "tool_calls" }] },
      { choices: [{ ...choice, native_finish_reason: "tool_calls" }] },
      { choices: [{ ...choice, delta: {} }] },
      { error: {} },
      { output: [] },
    ]) {
      expect(readToolsOffOpenAiReply("chat-completions", { ...completion, ...patch })).toEqual({
        text: undefined,
        usage,
      });
    }
  });
});

const part = { type: "output_text", text: "Answer", annotations: [] };
const message = { type: "message", role: "assistant", status: "completed", content: [part] };
const response = {
  object: "response",
  status: "completed",
  output: [message],
  usage: {
    input_tokens: 8,
    output_tokens: 5,
    total_tokens: 13,
    input_tokens_details: { cached_tokens: 3 },
    output_tokens_details: { reasoning_tokens: 2 },
  },
};

describe("Tools off Responses", () => {
  it("reads only the final message, including ordered text parts", () => {
    const output = [
      { type: "reasoning", summary: [], content: [], encrypted_content: "private" },
      { ...message, phase: "final_answer", content: [part, { ...part, text: "!" }] },
    ];
    expect(readToolsOffOpenAiReply("responses", { ...response, output })).toStrictEqual({
      text: "Answer!",
      usage,
    });
    expect(readToolsOffOpenAiReply("responses", { ...response, usage: null })).toStrictEqual({
      text: "Answer",
      usage: undefined,
    });
  });

  it("never publishes a text prefix alongside unexpected output or a partial result", () => {
    for (const patch of [
      { status: "incomplete" },
      { store: true },
      { previous_response_id: "previous" },
      { incomplete_details: { reason: "max_output_tokens" } },
      { output: [message, message] },
      { output: [message, { type: "function_call" }] },
      { output: [{ type: "web_search_call" }, message] },
      { output: [{ type: "mcp_call" }, message] },
      { output: [{ type: "reasoning", summary: [{}] }, message] },
      { output: [{ ...message, phase: "commentary" }] },
      { output: [{ ...message, status: "incomplete" }] },
      { output: [{ ...message, content: [part, { type: "refusal" }] }] },
      { output: [{ ...message, content: [part, null] }] },
      { output: [{ ...message, content: [{ ...part, text: "x".repeat(1_000_001) }] }] },
      { output_text: "unverified" },
    ]) {
      expect(readToolsOffOpenAiReply("responses", { ...response, ...patch })).toEqual({
        text: undefined,
        usage,
      });
    }
  });
});

it("rejects unsafe, inconsistent and malformed usage without inventing counts", () => {
  const withheld = { text: undefined, usage: undefined };
  for (const patch of [
    { prompt_tokens: -1 },
    { prompt_cache_hit_tokens: -1 },
    { prompt_cache_miss_tokens: 1.2 },
    { completion_tokens: 1.5 },
    { total_tokens: 14 },
    { prompt_tokens: Number.MAX_SAFE_INTEGER, total_tokens: Number.MAX_SAFE_INTEGER + 5 },
    { prompt_tokens_details: { cached_tokens: 3, cache_write_tokens: 6 } },
    { completion_tokens_details: { reasoning_tokens: 6 } },
  ]) {
    const reply = { ...completion, usage: { ...completion.usage, ...patch } };
    expect(readToolsOffOpenAiReply("chat-completions", reply)).toStrictEqual(withheld);
  }
  for (const patch of [
    { input_tokens: "8" },
    { total_tokens: 12 },
    { input_tokens_details: [] },
    { output_tokens_details: { reasoning_tokens: -1 } },
  ]) {
    const reply = { ...response, usage: { ...response.usage, ...patch } };
    expect(readToolsOffOpenAiReply("responses", reply)).toStrictEqual(withheld);
  }
});
