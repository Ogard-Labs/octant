import { createStorageClient } from "@octant/client-runtime/storage";
import type { FolderBrowseClient } from "@octant/client-runtime/folder-browse-client";
import type { StorageCommand, StorageItem, StorageResult } from "@octant/contracts/storage";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { isLoopbackHostname } from "../shell/capabilityTransport";
import type { OctantHostBridge } from "../shell/hostBridge";

export type StorageRequest = (
  command: StorageCommand,
  signal?: AbortSignal,
) => Promise<StorageResult>;
export type Preview = Extract<StorageResult, { outcome: "preview" }>;
export type FileState = Extract<StorageResult, { outcome: "state" }>;
export class StorageObservation extends CustomEvent<FileState> {
  constructor(threadId: string, state: FileState) {
    super("observed:" + threadId, { detail: state });
  }
}
export interface StorageHost {
  readonly request: StorageRequest;
  readonly serverUrl: string;
  readonly windowCapability: string;
  readonly browse: Pick<FolderBrowseClient, "browse">;
  readonly openExternal: OctantHostBridge["openBrowserExternal"];
  readonly selectStorageFolder?: OctantHostBridge["selectStorageFolder"];
  // Keep only host-issued references and display names, scoped to this window and connection.
  readonly recents: Map<string, ReadonlyArray<StorageItem>>;
  readonly pins: Map<string, ReadonlyArray<StorageItem>>;
  readonly changes: EventTarget;
}
export const StorageHostContext = createContext<StorageHost | undefined>(undefined);

export function localStorageAvailable(url: string, bridge: OctantHostBridge | undefined) {
  return bridge !== undefined && URL.canParse(url) && isLoopbackHostname(new URL(url).hostname);
}

export function StorageHostProvider(props: {
  readonly serverUrl: string;
  readonly windowCapability: string;
  readonly bridge: OctantHostBridge | undefined;
  readonly browse: StorageHost["browse"] | undefined;
  readonly children: ReactNode;
}) {
  const { bridge, serverUrl, windowCapability, browse } = props;
  const host = useMemo<StorageHost | undefined>(() => {
    if (!localStorageAvailable(serverUrl, bridge) || !browse) return;
    const client = createStorageClient({
      baseUrl: serverUrl,
      windowCapability,
      fetch: globalThis.fetch,
    });
    return {
      serverUrl,
      windowCapability,
      browse,
      openExternal: bridge?.openBrowserExternal,
      selectStorageFolder: bridge?.selectStorageFolder,
      recents: new Map(),
      pins: new Map(),
      changes: new EventTarget(),
      request: async (command, signal) => {
        try {
          if (signal?.aborted) return { outcome: "unavailable" };
          return await client(command, signal);
        } catch {
          return { outcome: "unavailable" };
        }
      },
    };
  }, [bridge, serverUrl, windowCapability, browse]);
  return <StorageHostContext value={host}>{props.children}</StorageHostContext>;
}

export function useStorageHost() {
  const host = useContext(StorageHostContext);
  if (!host) throw new Error("Storage requires a local window.");
  return host;
}

export function storageMessage(result: StorageResult): string {
  switch (result.outcome) {
    case "refused":
      return "Access was refused. Check the account and file permissions.";
    case "expired":
      return "Access expired. Reconnect or choose the file again.";
    case "too-large":
      return "This file exceeds the storage limit. Choose a smaller file.";
    case "conflict":
      return "The original changed. Review the current file before continuing.";
    case "unconfirmed":
      return "The save is unconfirmed. Check the result before saving again.";
    case "saved-locally":
      return "Saved locally. Your sync app handles delivery.";
    case "saved-to-provider":
      return "Saved to provider.";
    case "pending":
      return "Waiting for sign-in…";
    default:
      return "Storage is unavailable. Check your connection and access.";
  }
}

/** A selection owns its reads. A late result cannot replace the next account, file or review. */
export function useStorageRequest() {
  const host = useStorageHost();
  const active = useRef<AbortController | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const stop = useCallback(() => {
    active.current?.abort();
    active.current = undefined;
    setBusy(false);
    setMessage(undefined);
  }, []);
  useEffect(
    () => () => {
      active.current?.abort();
    },
    [host],
  );
  const run = useCallback(
    async (command: StorageCommand) => {
      active.current?.abort();
      const controller = new AbortController();
      active.current = controller;
      setBusy(true);
      setMessage(undefined);
      const result = await host.request(command, controller.signal);
      if (controller.signal.aborted) {
        if (result.outcome === "preview" && result.choiceId)
          void host.request({ kind: "cancel-choice", choiceId: result.choiceId });
        if (result.outcome === "authorizing")
          void host.request({ kind: "cancel", attemptId: result.attemptId });
        return;
      }
      setBusy(false);
      return result;
    },
    [host],
  );
  return { host, busy, message, setMessage, run, stop };
}
