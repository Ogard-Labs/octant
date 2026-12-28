import {
  ArtifactLibraryClientFailure,
  loadArtifactLibrary,
} from "@octant/client-runtime/artifact-library-client";
import type {
  ArtifactKind,
  ArtifactLibraryListing,
  ArtifactLibraryQuery,
  ArtifactLibrarySource,
  ArtifactLibraryTab,
} from "@octant/contracts/artifact-library";
import type { ThreadRoute, ProjectId } from "@octant/contracts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export interface ArtifactLibraryFilters {
  readonly tab: ArtifactLibraryTab;
  readonly query: string;
  readonly projectId?: ProjectId;
  readonly mode?: ThreadRoute;
  readonly kind?: ArtifactKind;
  readonly tag?: string;
  /** Canvas documents or Claude pages only. */
  readonly source?: ArtifactLibrarySource;
  /** One Claude artifact type; only Claude pages match it. */
  readonly claudeType?: string;
  /** One Claude account; only the pages it published match it. */
  readonly account?: string;
}

export interface ArtifactLibraryOptions {
  readonly serverUrl?: string;
  readonly windowCapability?: string;
  /** Transport fetch; defaults to `globalThis.fetch` for a local window. */
  readonly fetch?: typeof globalThis.fetch;
  /** Injected in tests and on hosts that build the client elsewhere. */
  readonly load?: typeof loadArtifactLibrary;
}

export interface ArtifactLibrary {
  readonly listing: ArtifactLibraryListing | undefined;
  readonly filters: ArtifactLibraryFilters;
  readonly setFilters: (next: ArtifactLibraryFilters) => void;
  readonly busy: boolean;
  readonly message: string | undefined;
  readonly refresh: () => void;
}

/**
 * The page opens grouped by Project, because that is how a person comes back
 * to their work: the flat All tab remains one click away for the question the
 * grouping cannot answer.
 */
export const INITIAL_ARTIFACT_FILTERS: ArtifactLibraryFilters = {
  tab: "by-project",
  query: "",
};

/**
 * The host's artifact library, as one view asks for it.
 *
 * Every filter travels to the host, which decides the answer. Nothing here
 * narrows a wider list: a listing this hook holds is already exactly what this
 * caller may see.
 */
export function useArtifactLibrary(options: ArtifactLibraryOptions): ArtifactLibrary {
  const { serverUrl, windowCapability } = options;
  const transportFetch = options.fetch ?? globalThis.fetch;
  const load = options.load ?? loadArtifactLibrary;
  const [filters, setFilters] = useState<ArtifactLibraryFilters>(INITIAL_ARTIFACT_FILTERS);
  const [listing, setListing] = useState<ArtifactLibraryListing>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [reloads, setReloads] = useState(0);
  const latest = useRef(0);

  const query = useMemo((): ArtifactLibraryQuery => {
    const trimmed = filters.query.trim();
    const tag = filters.tag?.trim();
    return {
      tab: filters.tab,
      ...(trimmed === "" ? {} : { query: trimmed }),
      ...(filters.projectId === undefined ? {} : { projectId: filters.projectId }),
      ...(filters.mode === undefined ? {} : { mode: filters.mode }),
      ...(filters.kind === undefined ? {} : { kind: filters.kind }),
      ...(tag === undefined || tag === "" ? {} : { tag }),
      ...(filters.source === undefined ? {} : { source: filters.source }),
      ...(filters.claudeType === undefined ? {} : { claudeType: filters.claudeType }),
      ...(filters.account === undefined ? {} : { account: filters.account }),
    } as ArtifactLibraryQuery;
  }, [filters]);

  useEffect(() => {
    if (serverUrl === undefined || windowCapability === undefined) {
      setMessage("The artifact library is unavailable.");
      return;
    }
    const controller = new AbortController();
    const request = (latest.current += 1);
    setBusy(true);
    void (async () => {
      try {
        const next = await load(
          { baseUrl: serverUrl, fetch: transportFetch, windowCapability },
          query,
          controller.signal,
        );
        // A slower earlier request must not overwrite a newer answer, which is
        // what typing into the search field produces.
        if (controller.signal.aborted || request !== latest.current) return;
        setListing(next);
        setMessage(undefined);
      } catch (error) {
        if (controller.signal.aborted || request !== latest.current) return;
        setMessage(
          error instanceof ArtifactLibraryClientFailure
            ? error.message
            : "The artifact library is unavailable.",
        );
      } finally {
        if (request === latest.current) setBusy(false);
      }
    })();
    return () => controller.abort();
  }, [load, query, reloads, serverUrl, transportFetch, windowCapability]);

  return {
    listing,
    filters,
    setFilters,
    busy,
    message,
    refresh: useCallback(() => setReloads((count) => count + 1), []),
  };
}
