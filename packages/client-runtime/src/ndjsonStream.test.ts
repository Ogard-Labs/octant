import { describe, expect, it } from "vitest";
import { iterateNdjsonLineBatches, iterateNdjsonLines } from "./ndjsonStream";

function streamOf(chunks: readonly Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

describe("iterateNdjsonLines", () => {
  it("splits multi-byte UTF-8 lines across arbitrary chunk boundaries without corruption", async () => {
    const encoder = new TextEncoder();
    const bytes = encoder.encode('{"msg":"héllo 🚀"}\n{"msg":"world"}\n{"tail":"ok"}');
    const chunks = [bytes.slice(0, 10), bytes.slice(10, 14), bytes.slice(14, 21), bytes.slice(21)];
    const lines: string[] = [];
    for await (const line of iterateNdjsonLines(streamOf(chunks))) {
      lines.push(line);
    }
    expect(lines).toEqual(['{"msg":"héllo 🚀"}', '{"msg":"world"}', '{"tail":"ok"}']);
  });

  it("enforces maxLineBytes directly on raw UTF-8 bytes for both complete lines and partial tails", async () => {
    const encoder = new TextEncoder();
    // "🚀" is 4 UTF-8 bytes; 4 * 3 = 12 bytes exceeds maxLineBytes of 10.
    const oversizedComplete = streamOf([encoder.encode("🚀🚀🚀\n")]);
    await expect(async () => {
      for await (const _line of iterateNdjsonLines(oversizedComplete, {
        maxLineBytes: 10,
        onLineTooLarge: () => new Error("too large"),
      })) {
        // Should throw before yielding.
      }
    }).rejects.toThrow("too large");

    const oversizedTail = streamOf([encoder.encode("123456"), encoder.encode("78901")]);
    await expect(async () => {
      for await (const _line of iterateNdjsonLines(oversizedTail, {
        maxLineBytes: 10,
        onLineTooLarge: () => new Error("tail too large"),
      })) {
        // Should throw as soon as partial bytes exceed maxLineBytes.
      }
    }).rejects.toThrow("tail too large");
  });

  it("stops promptly and cancels the stream when aborted", async () => {
    let canceled = false;
    let pushChunk: ((chunk: Uint8Array) => void) | undefined;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        pushChunk = (chunk) => controller.enqueue(chunk);
      },
      cancel() {
        canceled = true;
      },
    });
    const controller = new AbortController();
    const lines: string[] = [];
    const reading = (async () => {
      for await (const line of iterateNdjsonLines(stream, { signal: controller.signal })) {
        lines.push(line);
      }
    })();

    pushChunk?.(new TextEncoder().encode("first\n"));
    await Promise.resolve();
    controller.abort();
    await reading;

    expect(lines).toEqual(["first"]);
    expect(canceled).toBe(true);
  });
});

describe("iterateNdjsonLineBatches", () => {
  const encoder = new TextEncoder();
  const batches = async (
    chunks: ReadonlyArray<string>,
    options?: Parameters<typeof iterateNdjsonLineBatches>[1],
  ) => {
    const read: Array<ReadonlyArray<string>> = [];
    const body = streamOf(chunks.map((chunk) => encoder.encode(chunk)));
    for await (const lines of iterateNdjsonLineBatches(body, options)) read.push(lines);
    return read;
  };

  it("hands over together what one chunk completed", async () => {
    await expect(batches(["a\nb\nc", "c\n", "\n", "d\ne"])).resolves.toEqual([
      ["a", "b"],
      ["cc"],
      [""],
      ["d"],
      ["e"],
    ]);
  });

  it("hands over the whole lines before one that is too large", async () => {
    const read: Array<ReadonlyArray<string>> = [];
    const body = streamOf([encoder.encode("one\ntwo\nfar too long\nthree\n")]);
    await expect(async () => {
      for await (const lines of iterateNdjsonLineBatches(body, { maxLineBytes: 5 })) {
        read.push(lines);
      }
    }).rejects.toThrow("maximum size");
    expect(read).toEqual([["one", "two"]]);
  });
});
