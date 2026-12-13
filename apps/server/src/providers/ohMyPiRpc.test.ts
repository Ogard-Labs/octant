import type { ProviderToolDefinition } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { ohMyPiRpc } from "./ohMyPiRpc";
import type { PiRpcClient, PiRpcEvent } from "./piRpcClient";

const tool: ProviderToolDefinition = {
  name: "octant_test",
  description: "Test",
  inputSchema: { type: "object", properties: {} },
};
const approval = {
  source: "extension",
  name: "octant-tool-attestation",
  description: "Octant managed tool catalog paired",
};
function fixture(names = ["read", "bash", tool.name], commands = [approval]) {
  let frame = (_event: PiRpcEvent) => {};
  const send = vi.fn(async () => {});
  const responses: Readonly<Record<string, unknown>> = {
    set_host_tools: { toolNames: [tool.name] },
    get_state: { sessionId: "s", dumpTools: names.map((name) => ({ name })) },
    get_available_commands: { commands },
  };
  const request = vi.fn<PiRpcClient["request"]>(async (command) => ({
    command,
    type: "response" as const,
    id: "rpc-1",
    success: true,
    data: responses[command],
  }));
  const transport = {
    request,
    send,
    noteToolAttachments: vi.fn(),
    respondToUi: vi.fn(async () => {}),
    onEvent: (listener: typeof frame) => {
      frame = listener;
      return () => {};
    },
    exited: new Promise<void>(() => {}),
    close: async () => {},
  };
  const client = ohMyPiRpc(transport, [tool], ["read", "bash"], "paired");
  const events: PiRpcEvent[] = [];
  client.onEvent((event) => events.push(event));
  return {
    client,
    request,
    send,
    events,
    frame,
    noteToolAttachments: transport.noteToolAttachments,
  };
}

describe("Oh My Pi RPC", () => {
  it("enables only the agreed host tools, and rechecks the live catalog without installing twice", async () => {
    const { client, request } = fixture();
    await client.request("get_state");
    await client.request("get_state");
    expect(request.mock.calls.filter(([name]) => name === "set_host_tools")).toEqual([
      [
        "set_host_tools",
        {
          tools: [
            {
              name: tool.name,
              description: "Test",
              parameters: tool.inputSchema,
              loadMode: "essential",
            },
          ],
        },
      ],
    ]);
    expect(request.mock.calls.filter(([name]) => name === "get_available_commands")).toHaveLength(
      2,
    );
    for (const rejected of [
      fixture(["read", "bash"]),
      fixture(["read", "bash", tool.name, "unexpected"]),
      fixture(undefined, []),
      fixture(undefined, [{ ...approval, source: "builtin" }]),
    ]) {
      await expect(rejected.client.request("get_state")).rejects.toMatchObject({
        kind: "protocol",
      });
    }
  });

  it("delivers a file-bearing tool reply on stdio, and cancels a later request before it can reply", async () => {
    const { client, send, frame, events, noteToolAttachments } = fixture();
    // The shared driver registers the reply size on the wire before the tool resolves.
    expect(client).toHaveProperty("noteToolAttachments", noteToolAttachments);
    const file = {
      attachmentId: "394cc25b-4377-41c0-88eb-ae652e8770ad",
      text: "first line\nsecond line",
    };
    const image = { mimeType: "image/png", data: "AQID" } as const;
    let signal: AbortSignal | undefined;
    const run = vi.fn(async (call: { signal: AbortSignal }) => {
      signal = call.signal;
      return { resultJson: "{}", isError: false, questionFiles: [file], images: [image] };
    });
    client.bindTools(run);
    await client.request("get_state");
    await client.request("prompt");
    const call = {
      type: "host_tool_call",
      id: "1",
      toolCallId: "a",
      toolName: tool.name,
      arguments: { value: "yes" },
    };
    const native = {
      type: "tool_execution_start",
      toolCallId: "a",
      toolName: tool.name,
      args: call.arguments,
    };
    frame(call);
    frame(native);
    expect(events).toEqual([native]);
    await Promise.resolve();
    expect(run).toHaveBeenCalledWith(
      expect.objectContaining({ toolCallId: "a", name: tool.name, inputJson: '{"value":"yes"}' }),
    );
    expect(send).toHaveBeenCalledWith({
      type: "host_tool_result",
      id: "1",
      isError: false,
      result: {
        content: [
          { type: "text", text: "{}" },
          { type: "text", text: JSON.stringify(file) },
          { type: "image", ...image },
        ],
        details: {},
      },
    });
    frame({ ...native, toolCallId: "b" });
    frame({ ...call, id: "2", toolCallId: "b" });
    expect(events).toHaveLength(2);
    frame({ type: "host_tool_cancel", targetId: "2" });
    expect(signal?.aborted).toBe(true);
    await Promise.resolve();
    expect(send).toHaveBeenCalledTimes(1);
    frame({ ...call, id: "3", toolName: "other" });
    expect(run).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ id: "3", isError: true }));
  });

  it("sends only the tool result when the answer explicitly has no files", async () => {
    const { client, send, frame } = fixture();
    client.bindTools(async () => ({ resultJson: "{}", isError: false, questionFiles: undefined }));
    await client.request("get_state");
    await client.request("prompt");
    frame({ type: "host_tool_call", id: "1", toolCallId: "a", toolName: tool.name, arguments: {} });
    await Promise.resolve();
    expect(send).toHaveBeenCalledWith({
      type: "host_tool_result",
      id: "1",
      isError: false,
      result: { content: [{ type: "text", text: "{}" }], details: {} },
    });
  });

  it("correlates a confirmation that precedes the native start and closes an orphan on abort", async () => {
    const { client, frame, events } = fixture();
    await client.request("get_state");
    await client.request("prompt");
    const approval = {
      type: "extension_ui_request",
      method: "confirm",
      id: "u1",
      title: "Octant approval:t1:bash",
      message: '{"command":"pwd"}',
    };
    const native = {
      type: "tool_execution_start",
      toolCallId: "t1",
      toolName: "bash",
      args: { command: "pwd" },
    };
    frame(approval);
    frame(native);
    expect(events).toEqual([native, approval]);
    frame({ ...native, type: "tool_execution_end" });
    frame({ ...approval, id: "u2", title: "Octant approval:t2:bash" });
    await client.request("abort");
    expect(events.at(-1)).toMatchObject({
      type: "tool_execution_end",
      toolCallId: "t2",
      isError: true,
    });
  });

  it("waits for the session to settle, ignoring intermediate ends, and reports rejected prompts", async () => {
    const { client, frame, events } = fixture();
    await client.request("get_state");
    await client.request("prompt");
    frame({ type: "auto_compaction_end", result: { tokensBefore: 80 } });
    frame({ type: "agent_end", isTerminal: true });
    frame({ type: "session_settled" });
    frame({ type: "prompt_result", id: "rpc-1", status: "completed", sessionSettled: false });
    expect(events.some((event) => event.type === "agent_settled")).toBe(false);
    expect(events).toContainEqual(
      expect.objectContaining({ type: "compaction_end", result: { tokensBefore: 80 } }),
    );
    frame({ type: "session_settled" });
    frame({ type: "session_settled" });
    expect(events.filter((event) => event.type === "agent_settled")).toHaveLength(1);
    await client.request("prompt");
    frame({ type: "prompt_result", id: "rpc-1", status: "error", error: { message: "private" } });
    frame({ type: "session_settled" });
    expect(events.at(-1)).toEqual({ type: "prompt_error" });
  });
});
