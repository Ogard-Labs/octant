import { randomUUID } from "node:crypto";
import { PAIRED_COMPUTER_REQUEST_LIMITS } from "./pairedComputerRequests";

interface StreamOwner {
  isDestroyed(): boolean;
  once(event: "destroyed" | "did-start-loading", close: () => void): void;
  removeListener(event: "destroyed" | "did-start-loading", close: () => void): void;
}

/** A live Browser response stays in main. The owning window pulls one chunk
 * at a time, so a slow viewer never queues a movie's worth of IPC messages. */
export class PairedBrowserStreams {
  readonly #streams = new Map<
    string,
    {
      readonly owner: StreamOwner;
      readonly read: () => Promise<Uint8Array | null>;
      readonly close: () => void;
    }
  >();

  open(owner: StreamOwner, body: ReadableStream<Uint8Array>, current: () => boolean): string {
    const id = randomUUID();
    const reader = body.getReader();
    let reading = false;
    const close = () => {
      if (!this.#streams.delete(id)) return;
      clearTimeout(idle);
      owner.removeListener("destroyed", close);
      owner.removeListener("did-start-loading", close);
      void reader.cancel().catch(() => undefined);
    };
    const idle = setTimeout(close, PAIRED_COMPUTER_REQUEST_LIMITS.timeoutMs);
    idle.unref();
    owner.once("destroyed", close);
    owner.once("did-start-loading", close);
    this.#streams.set(id, {
      owner,
      close,
      read: async () => {
        if (reading || !current()) {
          close();
          return null;
        }
        reading = true;
        try {
          const chunk = await reader.read();
          if (
            !chunk.done &&
            this.#streams.has(id) &&
            current() &&
            chunk.value.byteLength <= PAIRED_COMPUTER_REQUEST_LIMITS.responseBodyBytes
          ) {
            idle.refresh();
            return chunk.value;
          }
        } catch {
          // A disconnect ends the viewer just like an ordinary stream end.
        } finally {
          reading = false;
        }
        close();
        return null;
      },
    });
    if (owner.isDestroyed() || !current()) close();
    return id;
  }

  next(owner: StreamOwner, id: unknown, cancel: unknown) {
    const stream = typeof id === "string" ? this.#streams.get(id) : undefined;
    if (stream === undefined || stream.owner !== owner) return null;
    if (cancel !== false) {
      stream.close();
      return null;
    }
    return stream.read();
  }
}
