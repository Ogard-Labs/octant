const UTF8_DECODER = new TextDecoder();
const NEWLINE_BYTE = 0x0a;

export interface IterateNdjsonLinesOptions {
  readonly signal?: AbortSignal;
  /** Maximum UTF-8 byte length of a single line (excluding the terminating `\n`). */
  readonly maxLineBytes?: number;
  /** Error factory invoked when a line or incomplete buffer exceeds `maxLineBytes`. */
  readonly onLineTooLarge?: () => Error;
  /** Whether to yield a final line not terminated by `\n` at EOF. Defaults to `true`. */
  readonly includeTrailing?: boolean;
  /** Whether to trim the trailing EOF line and skip it if empty. Defaults to `true`. */
  readonly trimTrailing?: boolean;
  /** Invoked once the stream reader and abort listener are installed, before reading chunks. */
  readonly onReady?: () => void;
  /** Invoked as bytes arrive, also in the middle of a line. */
  readonly onBytes?: () => void;
}

/**
 * Splits a byte stream into NDJSON lines by scanning raw UTF-8 bytes for `0x0a`.
 *
 * UTF-8 is self-synchronizing and `0x0a` never appears inside a multi-byte
 * sequence, so raw-byte splitting measures `maxLineBytes` directly without
 * re-encoding strings via `TextEncoder` and decodes each complete line once.
 */
export function iterateNdjsonLines(
  body: ReadableStream<Uint8Array>,
  options: IterateNdjsonLinesOptions = {},
): AsyncGenerator<string> {
  return eachLine(readNdjsonLineBatches(body, options));
}

async function* eachLine(batches: AsyncGenerator<ReadonlyArray<string>>): AsyncGenerator<string> {
  for await (const lines of batches) yield* lines;
}

/**
 * The same lines, with those one arriving chunk completed handed over
 * together. A caller that draws them can then make one change of a backlog
 * that arrived at once instead of one per line.
 */
export function iterateNdjsonLineBatches(
  body: ReadableStream<Uint8Array>,
  options: IterateNdjsonLinesOptions = {},
): AsyncGenerator<ReadonlyArray<string>> {
  return readNdjsonLineBatches(body, options);
}

async function* readNdjsonLineBatches(
  body: ReadableStream<Uint8Array>,
  options: IterateNdjsonLinesOptions,
): AsyncGenerator<ReadonlyArray<string>> {
  const {
    signal,
    maxLineBytes,
    onLineTooLarge,
    includeTrailing = true,
    trimTrailing = true,
  } = options;
  const reader = body.getReader();
  const tooLarge = (): Error =>
    onLineTooLarge !== undefined
      ? onLineTooLarge()
      : new Error("NDJSON line exceeds maximum size.");

  let aborted = signal?.aborted ?? false;
  let wakeAbort:
    | {
        readonly resolve: (result: ReadableStreamReadResult<Uint8Array>) => void;
        readonly reject: (error: unknown) => void;
      }
    | undefined;
  const onAbort = () => {
    aborted = true;
    const waiter = wakeAbort;
    wakeAbort = undefined;
    reader.cancel().then(
      () => waiter?.resolve({ done: true, value: undefined as undefined }),
      (error) => waiter?.reject(error),
    );
  };

  if (signal !== undefined) {
    if (signal.aborted) {
      await reader.cancel().catch(() => undefined);
      try {
        reader.releaseLock();
      } catch {
        // Cancellation may already release the reader.
      }
      return;
    }
    signal.addEventListener("abort", onAbort, { once: true });
  }

  let pendingChunks: Uint8Array[] = [];
  let pendingBytes = 0;

  try {
    options.onReady?.();
    for (;;) {
      if (aborted || signal?.aborted === true) return;
      const next =
        signal === undefined
          ? await reader.read()
          : await new Promise<ReadableStreamReadResult<Uint8Array>>((resolve, reject) => {
              if (aborted || signal.aborted) {
                resolve({ done: true, value: undefined as undefined });
                return;
              }
              wakeAbort = { resolve, reject };
              reader.read().then(
                (result) => {
                  if (wakeAbort?.resolve === resolve) wakeAbort = undefined;
                  resolve(result);
                },
                (error) => {
                  if (wakeAbort?.reject === reject) wakeAbort = undefined;
                  reject(error);
                },
              );
            });
      if (next.done) break;
      const chunk = next.value;
      if (chunk.byteLength === 0) continue;
      options.onBytes?.();

      let offset = 0;
      const lines: string[] = [];
      let refused = false;
      for (;;) {
        const nl = chunk.indexOf(NEWLINE_BYTE, offset);
        if (nl === -1) break;
        const segmentLength = nl - offset;
        const lineByteLength = pendingBytes + segmentLength;
        if (maxLineBytes !== undefined && lineByteLength > maxLineBytes) {
          refused = true;
          break;
        }
        let line: string;
        if (pendingChunks.length === 0) {
          line = segmentLength === 0 ? "" : UTF8_DECODER.decode(chunk.subarray(offset, nl));
        } else {
          const combined = concatChunks(
            pendingChunks,
            lineByteLength,
            segmentLength === 0 ? undefined : chunk.subarray(offset, nl),
          );
          pendingChunks = [];
          pendingBytes = 0;
          line = UTF8_DECODER.decode(combined);
        }
        lines.push(line);
        offset = nl + 1;
      }

      if (!refused && offset < chunk.byteLength) {
        const remainingLength = chunk.byteLength - offset;
        pendingBytes += remainingLength;
        if (maxLineBytes !== undefined && pendingBytes > maxLineBytes) refused = true;
        // Copy only the incomplete tail so buffer reuse in upstream streams cannot corrupt it.
        else pendingChunks.push(chunk.slice(offset));
      }
      // The lines before one that is too large were whole, and are handed over first.
      if (lines.length > 0) yield lines;
      if (refused) throw tooLarge();
    }

    if (includeTrailing && pendingBytes > 0) {
      const trailingBytes =
        pendingChunks.length === 1 && pendingChunks[0] !== undefined
          ? pendingChunks[0]
          : concatChunks(pendingChunks, pendingBytes);
      const decoded = UTF8_DECODER.decode(trailingBytes);
      if (trimTrailing) {
        const trimmed = decoded.trim();
        if (trimmed.length > 0) yield [trimmed];
      } else {
        yield [decoded];
      }
    }
  } finally {
    wakeAbort = undefined;
    signal?.removeEventListener("abort", onAbort);
    try {
      await reader.cancel();
    } catch {
      // Ignore cancellation races while tearing down the stream.
    }
    try {
      reader.releaseLock();
    } catch {
      // Ignore a reader already released by cancellation.
    }
  }
}

function concatChunks(
  chunks: readonly Uint8Array[],
  totalBytes: number,
  tail?: Uint8Array,
): Uint8Array {
  const combined = new Uint8Array(totalBytes);
  let position = 0;
  for (const part of chunks) {
    combined.set(part, position);
    position += part.byteLength;
  }
  if (tail !== undefined) {
    combined.set(tail, position);
  }
  return combined;
}
