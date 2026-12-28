import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { Outbox, WaitingFile, WaitingMessage } from "../outbox/outbox";
import type { FileReader, FileShelf, FileWriter, SealedFiles } from "../outbox/sealedFiles";
import { WAITING_FILES_COPY } from "../outbox/waitingFilesCopy";

/*
 * The sample Outbox: a new Chat with two files that waits for a computer that
 * is away, and a message whose picture its computer would not take. It lies in
 * memory, is sealed as real files are, and goes nowhere.
 */

const STUDIO = "11111111-1111-4111-8111-111111111111";
const TRAVEL = "22222222-2222-4222-8222-222222222222";

/** A small drawing of a bench, so a sample picture has something to show. */
const SAMPLE_PICTURE =
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAMCAIAAADkharWAAAAYElEQVR42s3LsQmAUBRD0QzmAE7gAE7hJO4jCIIgfFQ+ImKdMSwCKV73OuEU4UJQX6bgeJiCcjMF28UUrJXS9qOEouGI5aT4EIqGI+ad4kMoGo6YCsWHUDQcMXRNyg8PH2FTacQTvhmpAAAAAElFTkSuQmCC";

/**
 * A shelf of this visit's own. Only a file the person opens again leaves it: that
 * copy goes to the app's cache, as a real one does, where the composer can read it.
 */
export function createMemoryShelf(
  outside?: Pick<FileShelf, "source" | "copyOut" | "discardCopy">,
): FileShelf {
  const files = new Map<string, Uint8Array>();
  const reader = (name: string): FileReader | undefined => {
    const bytes = files.get(name);
    let at = 0;
    return bytes === undefined
      ? undefined
      : {
          size: bytes.byteLength,
          read: async (length) => {
            const piece = bytes.subarray(at, at + length);
            at += piece.byteLength;
            return piece;
          },
          close: () => undefined,
        };
  };
  const writer = (name: string): FileWriter => {
    files.set(name, new Uint8Array());
    return {
      write: async (bytes) => {
        const before = files.get(name) ?? new Uint8Array();
        const after = new Uint8Array(before.byteLength + bytes.byteLength);
        after.set(before);
        after.set(bytes, before.byteLength);
        files.set(name, after);
      },
      close: () => undefined,
    };
  };
  return {
    source: (uri) => reader(uri) ?? outside?.source(uri),
    open: reader,
    create: writer,
    remove: (name) => void files.delete(name),
    names: () => [...files.keys()].filter((name) => !name.startsWith("copy:")),
    room: () => undefined,
    copyOut: (displayName) => {
      if (outside !== undefined) return outside.copyOut(displayName);
      const uri = `copy:${globalThis.crypto.randomUUID()}`;
      return { uri, file: writer(uri) };
    },
    discardCopy: (uri) => {
      files.delete(uri);
      outside?.discardCopy(uri);
    },
    discardOldCopies: () => undefined,
  };
}

export async function createMockWaiting(sealed: SealedFiles, now: Date): Promise<Outbox> {
  const file = async (id: string, displayName: string, mediaType: string): Promise<WaitingFile> => {
    const bytes = mediaType.startsWith("image/")
      ? Uint8Array.from(atob(SAMPLE_PICTURE), (letter) => letter.charCodeAt(0))
      : new TextEncoder().encode(`Sample contents of ${displayName}`);
    const kept = await sealed.keep(id, { bytes }, bytes.byteLength);
    return {
      id,
      displayName,
      mediaType,
      byteLength: bytes.byteLength,
      ...(kept.status === "kept" ? { key: kept.key } : {}),
    };
  };
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000).toISOString();
  const message = (
    hostId: string,
    fields: Omit<WaitingMessage, "hostId" | "pairing">,
  ): WaitingMessage => ({
    hostId,
    pairing: { hostKeyFingerprint: "mock-fingerprint", keyId: `mock-key-${hostId}` },
    ...fields,
  });
  return {
    messages: [
      message(TRAVEL, {
        id: "sample-waiting-start",
        mode: THREAD_ROUTE.text,
        threadId: "sample-waiting-thread",
        text: "Compare the two venue quotes and tell me which one leaves room for the workshop.",
        writtenAt: ago(12),
        start: {},
        files: [
          await file(
            "50000000-0000-4000-8000-000000000001",
            "Harbour Hall quote.pdf",
            "application/pdf",
          ),
          await file("50000000-0000-4000-8000-000000000002", "Floor plan.png", "image/png"),
        ],
      }),
      message(STUDIO, {
        id: "sample-waiting-refused",
        mode: THREAD_ROUTE.text,
        threadId: "40000000-0000-4000-8000-000000000002",
        text: "Here is the test bench. Is anything missing from the list?",
        writtenAt: ago(34),
        files: [await file("50000000-0000-4000-8000-000000000003", "Test bench.jpg", "image/jpeg")],
        refused: WAITING_FILES_COPY.fileRefused(
          "Test bench.jpg",
          "The host could not read the image, so it was not attached.",
        ),
      }),
    ],
  };
}
