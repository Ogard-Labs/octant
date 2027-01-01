import { basename, isAbsolute } from "node:path";
import type { LocalPluginFolderPickerResult } from "@octant/contracts/desktop-bridge";

interface StoragePickerOptions {
  readonly windowId: string;
  readonly serverUrl: string;
  readonly current: () => boolean;
  readonly choose: () => Promise<{
    readonly canceled: boolean;
    readonly filePaths: readonly string[];
  }>;
  readonly brokerHeaders: () => Readonly<Record<string, string>>;
  readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
}

/** Only the owning main process sees the path. This receipt cannot bind a Project. */
export async function pickStorageFolder(
  options: StoragePickerOptions,
): Promise<LocalPluginFolderPickerResult> {
  try {
    const url = new URL(options.serverUrl);
    if (
      url.protocol !== "http:" ||
      !["127.0.0.1", "[::1]", "localhost"].includes(url.hostname) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/" ||
      !options.current()
    )
      throw new Error();
    const selection = await options.choose();
    if (selection.canceled) return { kind: "cancelled" };
    const absolutePath = selection.filePaths.length === 1 ? selection.filePaths[0] : undefined;
    if (!absolutePath || !isAbsolute(absolutePath) || !options.current()) throw new Error();
    const displayName = basename(absolutePath);
    if (!displayName.trim() || /[\p{Cc}\\/]/u.test(displayName)) throw new Error();
    const response = await options.fetch(
      new URL("/api/desktop/storage-folder-receipts", url).href,
      {
        method: "POST",
        headers: { "content-type": "application/json", ...options.brokerHeaders() },
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
        body: JSON.stringify({ windowId: options.windowId, absolutePath }),
      },
    );
    if (response.status !== 201 || !options.current()) throw new Error();
    const answer: unknown = await response.json();
    if (
      !options.current() ||
      !answer ||
      typeof answer !== "object" ||
      Object.keys(answer).sort().join(",") !== "expiresAt,receiptId" ||
      !("expiresAt" in answer) ||
      typeof answer.expiresAt !== "number" ||
      !Number.isSafeInteger(answer.expiresAt) ||
      answer.expiresAt <= Date.now() ||
      !("receiptId" in answer) ||
      typeof answer.receiptId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        answer.receiptId,
      )
    )
      throw new Error();
    return { kind: "selected", receiptId: answer.receiptId, displayName };
  } catch {
    // Never forward a path or the content of a broker rejection over IPC.
    throw new Error("Choose an accessible storage folder.");
  }
}
