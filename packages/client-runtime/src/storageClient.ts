import {
  decodeStorageResult,
  decodeStorageCommand,
  type StorageCommand,
  type StorageResult,
} from "@octant/contracts/storage";

export function createStorageClient(options: {
  readonly baseUrl: string;
  readonly windowCapability: string;
  readonly fetch: typeof globalThis.fetch;
}) {
  const url = new URL("/api/storage", options.baseUrl).toString();
  return async (command: StorageCommand, signal?: AbortSignal): Promise<StorageResult> => {
    let body: string;
    try {
      body = JSON.stringify(decodeStorageCommand(command));
    } catch {
      return { outcome: "refused" };
    }
    try {
      const response = await options.fetch(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": options.windowCapability,
        },
        body,
        redirect: "error",
        cache: "no-store",
        credentials: "omit",
        ...(signal ? { signal } : {}),
      });
      if (response.status === 401 || response.status === 403) return { outcome: "refused" };
      if (response.ok) return decodeStorageResult(await response.json());
    } catch {
      /* A lost reply is not proof the write failed. Never resubmit. */
    }
    return {
      outcome:
        command.kind === "save" || command.kind === "restore" || command.kind === "save-copy"
          ? "unconfirmed"
          : "unavailable",
    };
  };
}
