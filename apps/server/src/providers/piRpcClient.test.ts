import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { PiRpcFailure, makePiRpcClient } from "./piRpcClient";

async function tick(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
}

function transport(limits: { lineBytes?: number; requestTimeoutMs?: number } = {}) {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const client = makePiRpcClient({ stdin, stdout, limits });
  void client.exited.catch(() => undefined);
  return { client, stdin, stdout };
}

function written(stream: PassThrough) {
  const values: unknown[] = [];
  let buffered = "";
  stream.on("data", (chunk: Buffer) => {
    buffered += chunk.toString("utf8");
    const lines = buffered.split("\n");
    buffered = lines.pop() ?? "";
    values.push(...lines.map((line) => JSON.parse(line)));
  });
  return values;
}

describe("PiRpcClient", () => {
  it("uses strict LF framing and preserves Unicode separators inside JSON strings", async () => {
    const { client, stdout } = transport();
    const events: unknown[] = [];
    client.onEvent((event) => events.push(event));
    stdout.write('{"type":"message_update","message":{"text":"a\u2028b"},');
    stdout.write('"assistantMessageEvent":{"type":"text_delta","delta":"x"}}\r\n');
    await tick();
    expect(events).toEqual([
      expect.objectContaining({ type: "message_update", message: { text: "a b" } }),
    ]);
    await client.close();
  });

  it("correlates responses and extension UI replies", async () => {
    const { client, stdin, stdout } = transport();
    const output = written(stdin);
    const pending = client.request("get_state");
    await tick();
    expect(output).toEqual([{ id: "octant-1", type: "get_state" }]);
    stdout.write(
      `${JSON.stringify({ id: "octant-1", type: "response", command: "get_state", success: true, data: { sessionId: "pi-1" } })}\n`,
    );
    await expect(pending).resolves.toMatchObject({ data: { sessionId: "pi-1" } });
    await client.respondToUi("approval-1", { confirmed: true });
    expect(output[1]).toEqual({
      type: "extension_ui_response",
      id: "approval-1",
      confirmed: true,
    });
    await client.close();
  });

  it("fails closed on malformed, oversized, unknown, timeout, and incomplete records", async () => {
    const malformed = transport();
    malformed.stdout.write("{private}\n");
    await expect(malformed.client.exited).rejects.toMatchObject({ kind: "protocol" });

    const oversized = transport({ lineBytes: 16 });
    oversized.stdout.write("x".repeat(17));
    await expect(oversized.client.exited).rejects.toMatchObject({ kind: "protocol" });

    const unknown = transport();
    unknown.stdout.write(
      `${JSON.stringify({ id: "missing", type: "response", command: "get_state", success: true })}\n`,
    );
    await expect(unknown.client.exited).rejects.toMatchObject({ kind: "protocol" });

    const timeout = transport({ requestTimeoutMs: 5 });
    await expect(timeout.client.request("get_state")).rejects.toMatchObject({ kind: "timeout" });

    const incomplete = transport();
    incomplete.stdout.end('{"type":"agent_start"}');
    await expect(incomplete.client.exited).rejects.toMatchObject({ kind: "protocol" });
  });

  it("accepts Pi's echo of a prompt as large as one this host sent it", async () => {
    const { client, stdout } = transport({ lineBytes: 256 });
    const events: Array<{ readonly type: string }> = [];
    client.onEvent((event) => events.push(event));
    const images = [{ type: "image", mimeType: "image/png", data: "A".repeat(2_048) }];
    const prompt = client.request("prompt", { message: "What is this?", images });
    await tick();
    // Pi repeats the prompt back in `message_start`, `message_end` and
    // `agent_end`, in many pieces.
    const echo = `${JSON.stringify({
      type: "message_start",
      message: { role: "user", content: [{ type: "text", text: "What is this?" }, ...images] },
    })}\n`;
    for (let index = 0; index < echo.length; index += 300)
      stdout.write(echo.slice(index, index + 300));
    stdout.write(
      `${JSON.stringify({ id: "octant-1", type: "response", command: "prompt", success: true })}\n`,
    );
    await expect(prompt).resolves.toMatchObject({ success: true });
    expect(events.map((event) => event.type)).toEqual(["message_start"]);
    await client.close();
  });

  it("allows the current run's tool files in Pi's echo and drops the allowance after agent_end", async () => {
    const { client, stdout } = transport({ lineBytes: 512 });
    const events: string[] = [];
    client.onEvent((event) => events.push(event.type));
    const image = { type: "image", mimeType: "image/png", data: "A".repeat(2048) } as const;
    const file = { attachmentId: "394cc25b-4377-41c0-88eb-ae652e8770ad", text: "\n".repeat(1024) };
    client.noteToolAttachments({ images: [image] });
    client.noteToolAttachments({ questionFiles: [file] });
    const echo = JSON.stringify({
      type: "agent_end",
      messages: [
        { role: "toolResult", content: [image] },
        { role: "toolResult", content: [{ type: "text", text: JSON.stringify(file) }] },
      ],
    });
    stdout.write(echo.slice(0, 1024));
    stdout.write(echo.slice(1024) + "\n");
    expect(events).toEqual(["agent_end"]);
    stdout.write(echo + "\n");
    await expect(client.exited).rejects.toMatchObject({ kind: "protocol" });
  });

  it("fails a line larger than the bound and everything this host sent together", async () => {
    const { client, stdout } = transport({ lineBytes: 256 });
    void client.request("prompt", { message: "x".repeat(512) }).catch(() => undefined);
    await tick();
    stdout.write("y".repeat(2_048));
    await expect(client.exited).rejects.toMatchObject({ kind: "protocol" });
  });

  it("rejects dialog requests with missing correlation or unsupported methods", async () => {
    const { client, stdout } = transport();
    stdout.write(
      `${JSON.stringify({ type: "extension_ui_request", method: "confirm", title: "Allow?" })}\n`,
    );
    await expect(client.exited).rejects.toBeInstanceOf(PiRpcFailure);

    const unsupported = transport();
    unsupported.stdout.write(
      `${JSON.stringify({ type: "extension_ui_request", id: "x", method: "custom" })}\n`,
    );
    await expect(unsupported.client.exited).rejects.toMatchObject({ kind: "protocol" });
  });

  it("a stdin EPIPE on a dead child reaches its owner, not the net", async () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const client = makePiRpcClient({ stdin, stdout });
    const exited = client.exited.catch((error: unknown) => error);

    // Simulate a dead child whose write callback fails before Node emits the
    // asynchronous EPIPE 'error' event on stdin.
    const epipe = Object.assign(new Error("write EPIPE"), { code: "EPIPE", syscall: "write" });
    stdin.write = ((_chunk: unknown, callback?: (error?: Error | null) => void) => {
      callback?.(epipe);
      queueMicrotask(() => stdin.emit("error", epipe));
      return false;
    }) as typeof stdin.write;

    await expect(client.send({ type: "prompt", message: "hello" })).rejects.toBeInstanceOf(
      PiRpcFailure,
    );
    // Let the asynchronous stdin 'error' event fire: it must NOT throw as an unhandled error event.
    await tick();
    expect(await exited).toBeInstanceOf(PiRpcFailure);
  });
});
