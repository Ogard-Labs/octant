import { MAX_PROVIDER_TOOL_RESULT_BYTES, type ProviderToolDefinition } from "@octant/contracts";
import type { PiManagedToolAnswer, PiManagedToolCall } from "./piManagedTools";
import { PiRpcFailure, type PiRpcClient, type PiRpcEvent } from "./piRpcClient";

type Answer = PiManagedToolAnswer & {
  readonly questionFiles?:
    | ReadonlyArray<{ readonly attachmentId: string; readonly text: string }>
    | undefined;
};
type Handler = (call: PiManagedToolCall) => Promise<Answer>;

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function exactNames(names: unknown, expected: readonly string[]): boolean {
  return (
    Array.isArray(names) &&
    names.length === expected.length &&
    new Set(names).size === names.length &&
    expected.every((name) => names.includes(name))
  );
}

function invalidTools(): never {
  throw new PiRpcFailure("protocol", "Oh My Pi did not confirm the selected tools.");
}

/** OMP carries host tools on stdio and separates a prompt's result from session quiescence. */
export function ohMyPiRpc(
  rpc: PiRpcClient,
  tools: ReadonlyArray<ProviderToolDefinition>,
  nativeTools: readonly string[],
  approvalAttestation: string | undefined,
): PiRpcClient & { bindTools: (handler: Handler | undefined) => void } {
  const names = tools.map((tool) => tool.name);
  const attestation = (digest: string) => ({
    name: "octant-tool-attestation",
    source: "extension",
    description: "Octant managed tool catalog " + digest,
  });
  let registered: Promise<void> | undefined;
  let verified = false;
  async function register() {
    const response = await rpc.request("set_host_tools", {
      tools: tools.map((tool) => ({
        name: tool.name,
        description: tool.description?.trim() || tool.name,
        parameters: tool.inputSchema,
        loadMode: "essential",
      })),
    });
    if (!exactNames(object(response.data)?.toolNames, names)) invalidTools();
  }

  async function state() {
    await (registered ??= register());
    verified = false;
    const response = await rpc.request("get_state");
    const live = object(response.data)?.dumpTools;
    if (
      !Array.isArray(live) ||
      !exactNames(
        live.map((tool) => object(tool)?.name),
        [...nativeTools, ...names],
      )
    )
      invalidTools();
    if (approvalAttestation !== undefined) {
      const commands = object((await rpc.request("get_available_commands")).data)?.commands;
      const expected = attestation(approvalAttestation);
      if (
        !Array.isArray(commands) ||
        !commands.some((value) => {
          const command = object(value);
          return (
            command?.name === expected.name &&
            command.source === expected.source &&
            command.description === expected.description
          );
        })
      )
        invalidTools();
    }
    verified = true;
    return response;
  }

  const listeners = new Set<(event: PiRpcEvent) => void>();
  const emit = (event: PiRpcEvent) => {
    for (const listener of listeners) listener(event);
  };
  const pending = new Map<string, AbortController>();
  const started = new Set<string>();
  let handler: Handler | undefined;
  function cancelTools() {
    for (const controller of pending.values()) controller.abort();
    pending.clear();
  }

  async function hostTool(event: PiRpcEvent) {
    const { id, toolCallId, toolName: name } = event;
    if (typeof id !== "string" || !id || pending.has(id))
      throw new PiRpcFailure("protocol", "Oh My Pi tool identity was invalid.");
    const controller = new AbortController();
    const args = object(event.arguments);
    const inputJson = args === undefined ? undefined : JSON.stringify(args);
    let answer: Answer = { isError: true, resultJson: '{"error":"tool-unavailable"}' };
    if (
      verified &&
      turn &&
      handler &&
      typeof toolCallId === "string" &&
      toolCallId.length > 0 &&
      toolCallId.length <= 256 &&
      typeof name === "string" &&
      names.includes(name) &&
      inputJson !== undefined &&
      Buffer.byteLength(inputJson) <= MAX_PROVIDER_TOOL_RESULT_BYTES
    ) {
      // The stdio callback can outrun the normal event queue, especially
      // when OMP dispatches more than one call from the same message.
      if (!started.has(toolCallId)) announce(toolCallId, name, args);
      pending.set(id, controller);
      try {
        const result = await handler({ name, toolCallId, inputJson, signal: controller.signal });
        if (Buffer.byteLength(result.resultJson) <= MAX_PROVIDER_TOOL_RESULT_BYTES) {
          JSON.parse(result.resultJson);
          answer = result;
        }
      } catch {
        // Keep a failed host call's diagnostics off the wire.
      } finally {
        if (pending.get(id) === controller) pending.delete(id);
      }
    }
    if (controller.signal.aborted) return;
    await rpc.send({
      type: "host_tool_result",
      id,
      isError: answer.isError,
      result: {
        content: [
          { type: "text", text: answer.resultJson },
          ...(answer.questionFiles ?? []).map((file) => ({
            type: "text",
            text: JSON.stringify(file),
          })),
          ...(answer.images ?? []).map((image) => ({ type: "image", ...image })),
        ],
        details: {},
      },
    });
  }

  const early = new Map<string, string>();
  function announce(toolCallId: string, toolName: string, args: unknown) {
    started.add(toolCallId);
    early.set(toolCallId, toolName);
    emit({ type: "tool_execution_start", toolCallId, toolName, args });
  }
  let turn: { id?: string; result?: PiRpcEvent; settled?: boolean } | undefined;
  function clear() {
    turn = undefined;
    cancelTools();
    for (const [toolCallId, toolName] of early)
      emit({ type: "tool_execution_end", toolCallId, toolName, isError: true });
    early.clear();
    started.clear();
  }
  function fail() {
    clear();
    emit({ type: "prompt_error" });
  }
  function finish() {
    const result = turn?.result;
    if (!turn?.id || !result) return;
    if (result.id !== turn.id || (result.status !== "completed" && result.status !== "aborted"))
      return fail();
    if (result.status === "completed" && result.sessionSettled !== true && !turn.settled) return;
    clear();
    emit({ type: "agent_settled", aborted: result.status === "aborted" });
  }

  const off = rpc.onEvent((event) => {
    const { type, toolCallId } = event;
    if (type === "host_tool_call") {
      void hostTool(event).catch(fail);
      return;
    }
    if (type === "host_tool_cancel") {
      if (typeof event.targetId === "string") pending.get(event.targetId)?.abort();
      return;
    }
    if (type === "prompt_result" || type === "session_settled") {
      if (!turn) return;
      if (type === "prompt_result") turn.result = event;
      // A preceding warm turn can still have a settlement notification in transit.
      else if (turn.result) turn.settled = true;
      finish();
      return;
    }
    if (type === "rpc_frame_error") return fail();
    if (type === "auto_compaction_end" || type === "manual_compaction_end") {
      if (!event.aborted && !event.skipped && object(event.result))
        emit({ type: "compaction_end", result: event.result });
      return;
    }
    // OMP asks from the tool_call hook, before it emits the execution start.
    // Announce that call once to the shared approval gate, including its arguments.
    if (
      type === "extension_ui_request" &&
      event.method === "confirm" &&
      typeof event.title === "string"
    ) {
      const match = /^Octant approval:([^:]+):([^:]+)$/.exec(event.title);
      if (match && typeof event.id === "string") {
        const [, id, name] = match;
        let args;
        try {
          args = typeof event.message === "string" ? object(JSON.parse(event.message)) : undefined;
        } catch {
          args = undefined;
        }
        if (
          !turn ||
          !verified ||
          approvalAttestation === undefined ||
          !id ||
          !name ||
          !nativeTools.includes(name) ||
          !args ||
          started.has(id)
        ) {
          void rpc.respondToUi(event.id, { confirmed: false }).catch(fail);
          return;
        }
        announce(id, name, args);
      }
    }
    if (type === "tool_execution_start" && typeof toolCallId === "string") started.add(toolCallId);
    if (typeof toolCallId === "string" && early.has(toolCallId)) {
      if (type === "tool_execution_start") {
        if (early.get(toolCallId) !== event.toolName) return fail();
        early.delete(toolCallId);
        return;
      }
      if (type === "tool_execution_end") early.delete(toolCallId);
    }
    emit(event);
  });

  const dispose = () => {
    off();
    clear();
    listeners.clear();
  };
  void rpc.exited.then(dispose, dispose);
  return {
    ...rpc,
    bindTools(next) {
      cancelTools();
      handler = next;
    },
    onEvent(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async request(command, fields, options) {
      if (command === "get_state") return state();
      if (command === "abort") clear();
      if (command !== "prompt") return rpc.request(command, fields, options);
      if (!verified) invalidTools();
      const active: NonNullable<typeof turn> = {};
      turn = active;
      try {
        const response = await rpc.request(command, fields, options);
        if (turn === active) {
          if (!response.id)
            throw new PiRpcFailure("protocol", "Oh My Pi did not identify the prompt.");
          active.id = response.id;
          // A local slash command has no asynchronous prompt_result.
          if (object(response.data)?.agentInvoked === false) {
            clear();
            emit({ type: "agent_settled" });
          } else finish();
        }
        return response;
      } catch (error) {
        if (turn === active) clear();
        throw error;
      }
    },
    close() {
      dispose();
      return rpc.close();
    },
  };
}
