import type { CanvasThreadReferenceCard } from "@octant/contracts/canvas-cards";
import type { ThreadExportClient } from "@octant/client-runtime/thread-export-client";
import { createThreadExportClient } from "@octant/client-runtime/thread-export-client";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { ThreadVideoArchiveDownload } from "@octant/contracts/thread-export";
import { serializeThreadExportBundle } from "@octant/domain";

export async function prepareThreadLink(
  prepare: NonNullable<ThreadExportClient["shareSnapshot"]>,
  mode: ThreadRoute,
  threadId: string,
  open: (card: CanvasThreadReferenceCard) => void,
): Promise<string> {
  const outcome = await prepareThreadSnapshot(prepare, mode, threadId, open);
  return outcome.kind === "prepared"
    ? "Private copy made, without files or tool records. Read it through, then choose Share and Make a public link. If public links are off, turn them on in Settings › Computers & devices › Public links."
    : outcome.message;
}

/**
 * Asks the host for the thread's private snapshot Canvas and opens it. A
 * surface that has already said what will be made needs only whether it was.
 */
export async function prepareThreadSnapshot(
  prepare: NonNullable<ThreadExportClient["shareSnapshot"]>,
  mode: ThreadRoute,
  threadId: string,
  open: (card: CanvasThreadReferenceCard) => void,
): Promise<{ readonly kind: "prepared" } | { readonly kind: "refused"; readonly message: string }> {
  try {
    const result = await prepare({ mode, threadId });
    if (result.kind === "denied") return { kind: "refused", message: result.message };
    open(result.card);
    return { kind: "prepared" };
  } catch {
    return {
      kind: "refused",
      message: "Octant could not prepare the snapshot. Nothing was published.",
    };
  }
}

/**
 * The export client for a surface's props: an injected client wins, otherwise
 * one is built from the window's own server URL and capability. Shared with
 * the thread actions menu so both surfaces resolve export availability
 * the same way.
 */
export function resolveThreadExportClient(input: {
  readonly client?: ThreadExportClient;
  readonly serverUrl?: string;
  readonly windowCapability?: string;
}): ThreadExportClient | undefined {
  if (input.client !== undefined) return input.client;
  if (input.serverUrl === undefined || input.windowCapability === undefined) return undefined;
  return createThreadExportClient({
    baseUrl: input.serverUrl,
    fetch: globalThis.fetch,
    windowCapability: input.windowCapability,
  });
}

const NOT_EXPORTED = {
  kind: "not-saved",
  message: "This thread could not be exported.",
} as const;

/**
 * Asks the host for its portable cut of the thread and downloads it. Returns
 * the user-facing outcome message so any surface (button, menu item) can show
 * the same receipt.
 *
 * The file is whatever the server assembled — transcript, evidence,
 * provenance, and a stated cut time. The renderer never invents the bundle
 * from a local cache.
 */
export async function exportThreadBundle(
  client: Pick<ThreadExportClient, "exportThread" | "offerArchive">,
  input: { readonly mode: ThreadRoute; readonly threadId: string; readonly title: string },
): Promise<
  ThreadVideoArchiveDownload | { readonly kind: "saved" | "not-saved"; readonly message: string }
> {
  try {
    const request = { mode: input.mode, threadId: input.threadId };
    const outcome = (await client.offerArchive?.(request)) ?? (await client.exportThread(request));
    if (outcome.kind === "archive-ready") return outcome;
    if (outcome.kind !== "exported") return NOT_EXPORTED;
    const fileName = `${exportFileSlug(input.title)}.octant-thread.json`;
    const saved = saveJson(serializeThreadExportBundle(outcome.bundle), fileName);
    return saved
      ? { kind: "saved", message: `Saved ${fileName}.` }
      : { kind: "not-saved", message: "The thread could not be saved from this window." };
  } catch {
    return NOT_EXPORTED;
  }
}

function saveJson(text: string, fileName: string): boolean {
  if (typeof URL.createObjectURL !== "function") return false;
  const url = URL.createObjectURL(new Blob([text], { type: "application/json;charset=utf-8" }));
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    anchor.rel = "noreferrer";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    return true;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function exportFileSlug(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug.length === 0 ? "octant-thread" : slug;
}
