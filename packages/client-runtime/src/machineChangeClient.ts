import { MachineChangeFrame } from "@octant/contracts/machine-changes";
import { decodeHostAnswer } from "@octant/contracts";
import { bindFetchPort } from "./bindFetchPort";
import { iterateNdjsonLines } from "./ndjsonStream";

export interface MachineChangeClient {
  /**
   * `epoch` names the host process `afterSequence` came from, as the last
   * frame read reported it. A host started since answers `snapshot-required`.
   */
  subscribe(
    afterSequence: number,
    signal: AbortSignal,
    epoch?: string,
  ): AsyncGenerator<MachineChangeFrame>;
}

export function createMachineChangeClient(options: {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}): MachineChangeClient {
  validateBaseUrl(options.baseUrl);
  const fetch = bindFetchPort(options.fetch);
  return {
    subscribe(afterSequence, signal, epoch) {
      if (!Number.isSafeInteger(afterSequence) || afterSequence < 0) {
        return rejected(new Error("Machine change cursor is invalid."));
      }
      const url = new URL("/api/machine/changes", options.baseUrl);
      url.searchParams.set("afterSequence", String(afterSequence));
      // Sent only once a host has named its epoch, so a host older than
      // epochs, which refuses any other parameter, still answers.
      if (epoch !== undefined) url.searchParams.set("epoch", epoch);
      return parseFrames(
        fetch(url.toString(), {
          method: "GET",
          headers: { "x-octant-window-capability": options.windowCapability },
          signal,
        }),
        afterSequence,
        signal,
      );
    },
  };
}

async function* parseFrames(
  responsePromise: Promise<Response>,
  afterSequence: number,
  signal: AbortSignal,
): AsyncGenerator<MachineChangeFrame> {
  let response: Response;
  try {
    response = await responsePromise;
  } catch {
    if (signal.aborted) return;
    throw new Error("Machine change stream is unavailable.");
  }
  if (
    !response.ok ||
    response.headers.get("content-type")?.split(";", 1)[0] !== "application/x-ndjson"
  ) {
    throw new Error("Machine change stream is unavailable.");
  }
  if (response.body === null) return;
  let cursor = afterSequence;
  const decodeFrame = decodeHostAnswer(MachineChangeFrame);
  for await (const line of iterateNdjsonLines(response.body, {
    signal,
    maxLineBytes: 16 * 1024,
    onLineTooLarge: () => new Error("Machine change stream frame is too large."),
  })) {
    if (line.trim() === "") continue;
    let frame: MachineChangeFrame;
    try {
      frame = decodeFrame(JSON.parse(line));
    } catch {
      throw new Error("Machine change stream frame is invalid.");
    }
    if (frame.kind === "changed" && frame.sequence <= cursor) {
      throw new Error("Machine change stream cursor regressed.");
    }
    cursor = frame.sequence;
    yield frame;
  }
}

// oxlint-disable-next-line require-yield -- the stream fails on first pull and never yields.
async function* rejected(error: Error): AsyncGenerator<MachineChangeFrame> {
  throw error;
}

function validateBaseUrl(value: string): void {
  const url = new URL(value);
  const local =
    url.protocol === "http:" &&
    (url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]");
  if (!local && url.protocol !== "https:") throw new Error("Machine change URL is invalid.");
}
