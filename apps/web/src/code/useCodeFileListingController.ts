import { createCodeFileListingClient, type CodeFileListingClient } from "@octant/client-runtime";
import type {
  CodeCheckoutId,
  CodeFileChangeNotice,
  CodeFileListing,
  CodeFileListingEntry,
  CodeRelativePath,
  CodeThreadId,
} from "@octant/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { failureMessage } from "../lib/failureMessage";
import type { CodeFileExplorerEntry } from "./CodeFileExplorer";
import { useCodeFileChangeWatch } from "./useCodeFileChangeWatch";

const EMPTY_ENTRIES: ReadonlyArray<CodeFileExplorerEntry> = [];

export type CodeFileListingStatus = "idle" | "loading" | "ready" | "error";

export interface CodeFileListingController {
  readonly status: CodeFileListingStatus;
  readonly entries: ReadonlyArray<CodeFileExplorerEntry>;
  /** True when the host stopped the walk before the whole tree was described. */
  readonly truncated: boolean;
  readonly errorMessage?: string | undefined;
  readonly refresh: () => Promise<void>;
}

export interface CodeFileListingControllerOptions {
  readonly client?: CodeFileListingClient;
  readonly threadId?: CodeThreadId | undefined;
  readonly checkoutId?: CodeCheckoutId | undefined;
  readonly directory?: CodeRelativePath | undefined;
  readonly enabled: boolean;
  /** Keep this checkout's last answer while suspending the read and watch. */
  readonly paused?: boolean;
  /** Discover entries at the checkout root without walking the tree. */
  readonly rootOnly?: boolean;
  readonly serverUrl?: string;
  readonly windowCapability?: string;
  /**
   * Follow the checkout live. Surfaces that stay on screen while an agent
   * edits — the explorer — want this; a transient picker does not, and holding
   * a connection open for a menu that closes in a second would only cost one.
   */
  readonly watch?: boolean;
  /**
   * With `watch`, follow this extra folder of the Project (absolute path)
   * instead of the checkout.
   */
  readonly watchFolder?: string;
  /**
   * Called for every change the host reports, before the listing reloads, so a
   * surface holding an open file can decide for itself whether that file is
   * one of the changed paths.
   */
  readonly onFilesChanged?: (notice: CodeFileChangeNotice) => void;
  /**
   * Decides whether a file-change notice should trigger a full listing reload.
   * Defaults to reloading on every notice.
   */
  readonly shouldReloadOnChange?: (notice: CodeFileChangeNotice) => boolean;
}

/**
 * Load the confined file listing for one Code thread's checkout.
 *
 * The renderer never decides availability: a file the host marked oversized or
 * unavailable is rendered exactly as the host classified it. The listing is
 * fetched when the surface mounts, on explicit refresh, and — when the caller
 * asks to watch — when the host reports that the checkout changed. It is never
 * polled: a timer would rescan the repository whether or not anything moved,
 * while a notice arrives only when something did.
 */
export function useCodeFileListingController(
  options: CodeFileListingControllerOptions,
): CodeFileListingController {
  const client = useMemo(() => {
    if (options.client !== undefined) return options.client;
    if (!options.enabled) return undefined;
    const baseUrl = options.serverUrl;
    const windowCapability = options.windowCapability;
    if (baseUrl === undefined || windowCapability === undefined) return undefined;
    return createCodeFileListingClient({ baseUrl, fetch: globalThis.fetch, windowCapability });
  }, [options.client, options.enabled, options.serverUrl, options.windowCapability]);

  const [status, setStatus] = useState<CodeFileListingStatus>("idle");
  const source = useMemo(
    () => ({
      client,
      threadId: options.threadId,
      checkoutId: options.checkoutId,
      directory: options.directory,
      rootOnly: options.rootOnly,
    }),
    [client, options.checkoutId, options.directory, options.rootOnly, options.threadId],
  );
  const [listing, setListing] = useState<{
    readonly source: typeof source;
    readonly entries: ReadonlyArray<CodeFileExplorerEntry>;
    readonly truncated: boolean;
  }>();
  const [errorMessage, setErrorMessage] = useState<string>();
  const mounted = useRef(true);
  const generation = useRef(0);
  const active = useRef<AbortController | undefined>(undefined);

  const load = useCallback(async (): Promise<void> => {
    const { threadId, checkoutId, client, directory, rootOnly } = source;
    active.current?.abort();
    active.current = undefined;
    const request = ++generation.current;
    if (
      !options.enabled ||
      client === undefined ||
      threadId === undefined ||
      checkoutId === undefined
    ) {
      setStatus("idle");
      setListing(undefined);
      setErrorMessage(undefined);
      return;
    }

    if (options.paused) return;
    const controller = new AbortController();
    active.current = controller;
    setStatus("loading");
    setErrorMessage(undefined);
    try {
      const result = await client.list(
        {
          threadId,
          checkoutId,
          ...(directory === undefined ? {} : { directory }),
          ...(rootOnly ? { rootOnly } : {}),
        },
        controller.signal,
      );
      if (!mounted.current || request !== generation.current) return;
      if (result.status === "failed") {
        setListing(undefined);
        setErrorMessage(result.failure.message);
        setStatus("error");
        return;
      }
      setListing({
        source,
        entries: toExplorerEntries(result.listing),
        truncated: result.listing.truncated,
      });
      setErrorMessage(undefined);
      setStatus("ready");
    } catch (error) {
      if (!mounted.current || request !== generation.current) return;
      setListing(undefined);
      setErrorMessage(failureMessage(error, "Octant Code file listing is unavailable."));
      setStatus("error");
    } finally {
      if (active.current === controller) active.current = undefined;
    }
  }, [source, options.enabled, options.paused]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      active.current?.abort();
      active.current = undefined;
      generation.current += 1;
    };
  }, []);

  const watchTarget = options.watch === true && !options.paused;
  const onFilesChanged = useRef(options.onFilesChanged);
  onFilesChanged.current = options.onFilesChanged;
  const shouldReloadOnChange = useRef(options.shouldReloadOnChange);
  shouldReloadOnChange.current = options.shouldReloadOnChange;
  const reload = useRef(load);
  reload.current = load;

  useCodeFileChangeWatch({
    enabled: options.enabled && watchTarget,
    rootOnly: options.rootOnly,
    ...(client === undefined ? {} : { client }),
    ...(options.threadId === undefined ? {} : { threadId: options.threadId }),
    ...(options.checkoutId === undefined ? {} : { checkoutId: options.checkoutId }),
    ...(options.watchFolder === undefined ? {} : { folder: options.watchFolder }),
    onChanged: (notice) => {
      onFilesChanged.current?.(notice);
      if (shouldReloadOnChange.current === undefined || shouldReloadOnChange.current(notice)) {
        void reload.current();
      }
    },
  });

  const current = listing?.source === source ? listing : undefined;
  return {
    status,
    entries: current?.entries ?? EMPTY_ENTRIES,
    truncated: current?.truncated ?? false,
    errorMessage,
    refresh: load,
  };
}

/**
 * Map the authoritative listing onto the explorer's entry shape. The mapping is
 * total and lossless in the direction that matters: every server-decided
 * availability keeps its meaning, and nothing is upgraded to openable here.
 */
export function toExplorerEntries(listing: CodeFileListing): ReadonlyArray<CodeFileExplorerEntry> {
  return listing.entries.map((entry: CodeFileListingEntry) =>
    entry.kind === "directory"
      ? { kind: "directory", path: entry.path }
      : {
          kind: "file",
          fileId: entry.fileId,
          path: entry.path,
          availability:
            entry.availability.status === "available"
              ? { status: "available" }
              : entry.availability.status === "read-only"
                ? { status: "read-only", reason: "oversized" }
                : { status: "unavailable", reason: entry.availability.reason },
        },
  );
}
