import { randomUUID } from "node:crypto";
import { PREDICT_NEXT_MESSAGE } from "../followUps/nativePromptPrediction";
import type { PiRpcEvent } from "./piRpcClient";

const CHANNEL = "Octant next message";

type Respond = (
  id: string,
  response: { readonly value: string } | { readonly cancelled: true },
) => Promise<void>;

/**
 * The extension asks for a single-use ticket through Pi's existing stdio
 * dialog channel. No command, prompt, tool or credential crosses that channel.
 * A message can precede retries and compaction, so the last request waits
 * until the turn runner has seen a successful settlement and rechecked consent.
 */
export class PiPromptPrediction {
  #candidate: string | undefined;
  #waiting: { readonly prefix: string; readonly finish: (text?: string) => void } | undefined;
  readonly #respond: Respond;
  readonly #modelId: string;

  constructor(modelId: string, respond: Respond) {
    this.#modelId = modelId;
    this.#respond = respond;
  }

  observe(event: PiRpcEvent, active: boolean): boolean {
    if (
      event.method === "input" &&
      event.title === CHANNEL &&
      active &&
      event.placeholder === this.#modelId &&
      typeof event.id === "string" &&
      event.id.length > 0 &&
      event.id.length <= 256
    ) {
      this.close();
      this.#candidate = event.id;
      return true;
    }
    const pending = this.#waiting;
    if (
      event.method === "notify" &&
      pending &&
      typeof event.message === "string" &&
      event.message.startsWith(pending.prefix)
    ) {
      pending.finish(event.message.slice(pending.prefix.length) || undefined);
      return true;
    }
    return false;
  }

  async read(signal: AbortSignal, report: (usage?: unknown) => void): Promise<string | undefined> {
    const id = this.#candidate;
    if (id === undefined || signal.aborted) return;
    this.#candidate = undefined;
    const ticket = randomUUID();
    const raw = await new Promise<string | undefined>((resolve) => {
      const abort = () => finish();
      const finish = (value?: string) => {
        this.#waiting = undefined;
        signal.removeEventListener("abort", abort);
        resolve(value);
      };
      this.#waiting = { prefix: CHANNEL + ":" + ticket + ":", finish };
      signal.addEventListener("abort", abort, { once: true });
      void this.#respond(id, { value: ticket }).catch(abort);
    });
    let usage: unknown;
    try {
      if (!raw || raw.length > 2048) return;
      const result: unknown = JSON.parse(raw);
      if (!result || typeof result !== "object") return;
      if ("usage" in result) usage = result.usage;
      if ("text" in result && typeof result.text === "string") return result.text;
    } catch {
      return;
    } finally {
      report(usage);
    }
  }

  close(): void {
    if (this.#candidate !== undefined) {
      void this.#respond(this.#candidate, { cancelled: true }).catch(() => undefined);
      this.#candidate = undefined;
    }
    this.#waiting?.finish();
  }
}

/**
 * Both runtimes load this file only on an opted-in launch, beside the
 * approval bridge. Use the active model's own request machinery. The
 * ephemeral extension API does not write the /btw command's side history.
 */
export function piPredictionSource(): string {
  return `const channel = ${JSON.stringify(CHANNEL)};
const prompt = ${JSON.stringify(PREDICT_NEXT_MESSAGE)};
export default function activate(pi) {
  let current;
  function cancel() {
    current?.abort();
    current = undefined;
  }
  pi.on("agent_start", cancel);
  pi.on("session_shutdown", cancel);
  // message_end precedes settlement on both CLIs. OMP can publish idle before agent_end.
  pi.on("message_end", (event, ctx) => {
    cancel();
    const model = ctx.model;
    if (ctx.mode !== "rpc" || !model || ctx.agent?.kind === "sub") return;
    const ephemeral = typeof ctx.runEphemeralTurn === "function";
    if (!ephemeral && typeof ctx.modelRegistry?.complete !== "function") return;
    const reply = event.message;
    if (reply?.role !== "assistant" || (reply.stopReason && reply.stopReason !== "stop") ||
        reply.content?.some?.(part => part.type === "toolCall")) return;
    const controller = new AbortController();
    current = controller;
    // Never hold settlement open while waiting for the host's ticket.
    void predict(ctx, model, reply, ephemeral, controller.signal).catch(() => {});
  });
}

async function predict(ctx, model, reply, ephemeral, turn) {
  const name = model.provider + "/" + model.id;
  const ticket = await ctx.ui.input(channel, name, { timeout: 2500, signal: turn });
  if (!ticket || turn.aborted || ctx.model?.provider + "/" + ctx.model?.id !== name) return;
  const signal = AbortSignal.any([turn, AbortSignal.timeout(1800)]);
  let text, usage;
  // Reporting usage here keeps OMP from journaling the raw completion.
  function onUsage(message) {
    const counts = message?.usage;
    if (!counts) return;
    const {input, output, cacheRead, cacheWrite, cost} = counts;
    usage = {input,output,cacheRead,cacheWrite,...(cost ? {cost:{total:cost.total}} : {})};
  }
  try {
    if (ephemeral) {
      const result = await ctx.runEphemeralTurn({
        promptText: prompt, tools: false, maxTokens: 128, maxContextBytes: 262144, signal, onUsage,
      });
      text = result.replyText;
    } else {
      // Forward only visible text. No thinking, tool calls, images or tool results.
      const visible = reply.content.filter(part => part.type === "text").map(part => part.text).join(" ").trim();
      if (!visible) return;
      const result = await ctx.modelRegistry.complete(model, {
        systemPrompt: prompt,
        messages: [{role:"user",content:"Last assistant reply: " + visible.slice(-4096),timestamp:Date.now()}],
        tools: [],
      }, { signal, maxTokens:128 });
      onUsage(result);
      if (result.stopReason === "stop")
        text = result.content.filter(part => part.type === "text").map(part => part.text).join("");
    }
  } finally {
    if (!turn.aborted) {
      const valid = !signal.aborted && typeof text === "string" && text.length <= 280;
      ctx.ui.notify(channel + ":" + ticket + ":" + JSON.stringify({text:valid ? text : "",usage}));
    }
  }
}
`;
}
