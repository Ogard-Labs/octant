import { type RefObject, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import "./github-repository-picker.css";
import type { GithubClient } from "@octant/client-runtime/github-client";
import type {
  GithubCatalogueFreshness,
  GithubCatalogueUnavailable,
  GithubProfileRef,
  GithubRepositoryRow,
  GithubRepositoryVisibility,
} from "@octant/contracts";
import { Check, Folder, Link, RefreshCw, Search } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantListbox, OctantListboxOption, useOctantListbox } from "../ui/base/OctantListbox";
import { describeGithubRemediation } from "../github/githubRemediation";
import { parseGithubRepositoryReference } from "./githubRepositoryReference";
import { repoSelectionKey } from "./githubBatchCloneModel";
import { OctantAlert } from "../ui/base/OctantAlert";
import { PopupSkeletonRows } from "../ui/base/PopupSkeletonRows";
import { peekList } from "../composer/createFromCache";
import {
  DEFAULT_GITHUB_REPOSITORY_PAGE_SIZE,
  GITHUB_RECENT_REPOSITORIES_CACHE_KEY,
  GITHUB_REPOSITORIES_CACHE_KEY,
  githubRepositoryCacheKeyFor,
  loadGithubRecentRepositories,
  loadGithubRepositories,
  type GithubRepositoriesResponse,
} from "./githubRepositoriesReadAhead";

export { loadGithubRecentRepositories, loadGithubRepositories };

/**
 * The searchable, paginated, keyboard-operable GitHub repository picker.
 * Renders only rows the server-authoritative catalogue returned: opaque
 * cursors drive pagination, stale pages stay visible but labeled, and every
 * unavailable capability is an honest state with its remediation. Supports
 * both single-repository selection and multi-repository batch selection across
 * one or multiple signed-in `gh` profiles.
 */

export interface GitHubRepositoryPickerProps {
  readonly client: GithubClient;
  /** Puts the keyboard in the search field when the picker mounts. */
  readonly autoFocus?: boolean;
  /**
   * In a dialog the search is the shared field with its edge, as the fields
   * beside it are; in a popup it is the popup's own borderless search.
   */
  readonly framedSearch?: boolean;
  /** The search field, for a dialog that gives it the first focus. */
  readonly searchRef?: RefObject<HTMLInputElement | null>;
  readonly onSelect: (repository: GithubRepositoryRow) => void;
  /** The pointer or the keyboard is on a repository: a chance to read ahead what choosing it will show. */
  readonly onPreview?: (repository: GithubRepositoryRow) => void;
  readonly selectedNodeId?: string;
  /** Issues offers its combined repository list ahead of individual destinations. */
  readonly scopeOption?: React.ReactNode;
  readonly pageSize?: number;
  /** Target a specific signed-in `gh` profile (github.com or Enterprise). */
  readonly profile?: GithubProfileRef;
  /** Merge repositories across all listed ready `gh` profiles ("All profiles" mode). */
  readonly profiles?: ReadonlyArray<GithubProfileRef>;
  /** All ready profiles on this host so pasted URLs resolve their explicit host even while filtered. */
  readonly allProfiles?: ReadonlyArray<GithubProfileRef>;
  /** Signed-in hostnames allowed when pasting a repository URL into the search box. */
  readonly allowedHosts?: ReadonlyArray<string>;
  /** When true, clicking a row toggles it in the multi-select queue instead of opening single-repo flow. */
  readonly multiSelect?: boolean;
  /** Keys from `repoSelectionKey(row)` currently selected in the multi-repo queue. */
  readonly selectedKeys?: ReadonlySet<string>;
  /** When provided, every row renders a selection checkbox for quick multi-select. */
  readonly onToggleSelect?: (repository: GithubRepositoryRow) => void;
  /** Adds every currently visible repository to the multi-repo queue at once. */
  readonly onSelectMany?: (repositories: ReadonlyArray<GithubRepositoryRow>) => void;
  /** Shows `@login` / `host` hints on rows when browsing across multiple profiles. */
  readonly showProfileMeta?: boolean;
  /** Opens GitHub's Settings page, offered beside Retry when GitHub is not connected. */
  readonly onOpenSettings?: () => void;
}

type CatalogueState =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string }
  | {
      readonly kind: "unavailable";
      readonly reason: GithubCatalogueUnavailable["reason"];
      readonly remediation?: string;
    }
  | {
      readonly kind: "ready";
      readonly rows: ReadonlyArray<GithubRepositoryRow>;
      readonly hasNextPage: boolean;
      readonly endCursor?: string;
      readonly profileCursors?: ReadonlyArray<{
        readonly profile: GithubProfileRef;
        readonly cursor: string;
      }>;
      readonly freshness: GithubCatalogueFreshness;
      readonly partialNote?: string;
    };

export const GITHUB_VISIBILITY_LABELS: Readonly<Record<GithubRepositoryVisibility, string>> = {
  public: "Public",
  private: "Private",
  internal: "Internal",
};

const STALE_REASON_LABELS: Readonly<Record<string, string>> = {
  "rate-limited": "GitHub reported a rate limit.",
  "refresh-failed": "The last refresh failed.",
  "authentication-changed": "The GitHub authentication changed.",
  disconnected: "This computer was disconnected from GitHub.",
};

const UNAVAILABLE_FALLBACKS: Readonly<Record<GithubCatalogueUnavailable["reason"], string>> = {
  unauthorized: "GitHub is not connected on this computer.",
  "scope-limited": "The GitHub account is missing a required scope.",
  "rate-limited": "GitHub reported a rate limit. Try again later.",
  "insecure-storage":
    "Open Settings → Integrations, remove the insecure GitHub credential, then set up GitHub again.",
  "external-token": "An ambient GitHub token blocks this capability.",
  "invalid-cursor": "The repository page reference expired. Refresh the list.",
  unavailable: "GitHub repositories are unavailable on this computer.",
};

function describeUnavailable(state: {
  readonly reason: GithubCatalogueUnavailable["reason"];
  readonly remediation?: string | undefined;
}): string {
  return state.remediation === undefined
    ? UNAVAILABLE_FALLBACKS[state.reason]
    : describeGithubRemediation(state.remediation);
}

function catalogueStateFrom(response: GithubRepositoriesResponse): CatalogueState {
  if (response.kind === "unavailable") {
    return {
      kind: "unavailable",
      reason: response.reason,
      ...(response.remediation === undefined ? {} : { remediation: response.remediation }),
    };
  }
  if (response.kind !== "repositories") {
    return { kind: "error", message: "GitHub returned an unexpected response." };
  }
  return {
    kind: "ready",
    rows: response.page.rows,
    hasNextPage: response.page.hasNextPage,
    ...(response.page.endCursor === undefined ? {} : { endCursor: response.page.endCursor }),
    freshness: response.page.freshness,
  };
}

export function GitHubRepositoryPicker(props: GitHubRepositoryPickerProps) {
  const {
    client,
    onSelect,
    selectedNodeId,
    profile,
    profiles,
    allowedHosts,
    multiSelect = false,
    selectedKeys,
    onToggleSelect,
    onSelectMany,
    showProfileMeta = false,
  } = props;
  const pageSize = props.pageSize ?? DEFAULT_GITHUB_REPOSITORY_PAGE_SIZE;
  const listboxId = useId();
  const isAllProfiles = profiles !== undefined && profiles.length > 1;
  const singleProfile =
    profile ?? (profiles !== undefined && profiles.length === 1 ? profiles[0] : undefined);
  const profileScopeKey = isAllProfiles
    ? `all:${profiles.map((p) => `${p.host}:${p.login}`).join(",")}`
    : singleProfile === undefined
      ? "default"
      : `${singleProfile.host}:${singleProfile.login}`;

  const [query, setQuery] = useState("");
  const [ownerFilter, setOwnerFilter] = useState<string>("__all__");
  // What was read ahead of the popup opening is on screen from the first frame.
  const [recents, setRecents] = useState<ReadonlyArray<GithubRepositoryRow>>(() => {
    if (isAllProfiles) return [];
    const cached = peekList<GithubRepositoriesResponse>(
      client,
      githubRepositoryCacheKeyFor(GITHUB_RECENT_REPOSITORIES_CACHE_KEY, singleProfile),
    )?.value;
    return cached?.kind === "recent-repositories" ? cached.rows : [];
  });
  const [catalogue, setCatalogue] = useState<CatalogueState>(() => {
    if (isAllProfiles) return { kind: "loading" };
    const cached = peekList<GithubRepositoriesResponse>(
      client,
      githubRepositoryCacheKeyFor(GITHUB_REPOSITORIES_CACHE_KEY, singleProfile),
    )?.value;
    return cached === undefined ? { kind: "loading" } : catalogueStateFrom(cached);
  });
  const [loadingMore, setLoadingMore] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number>();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [linkBusy, setLinkBusy] = useState(false);
  const [linkError, setLinkError] = useState<string>();
  const generation = useRef(0);
  const linkGeneration = useRef(0);

  // Reset owner filter when switching between profiles so stale owners don't hide rows.
  useEffect(() => {
    setOwnerFilter("__all__");
    setActiveIndex(undefined);
  }, [profileScopeKey]);

  // One field takes a search or a pasted repository. A reference is not a
  // search term: nothing in the catalogue would match "owner/name" typed whole.
  const reference = parseGithubRepositoryReference(query, allowedHosts);
  const trimmedQuery = reference === undefined ? query.trim() : "";

  const loadPage = useCallback(
    async (search: string, options: { readonly refresh?: boolean } = {}) => {
      const operation = ++generation.current;

      if (isAllProfiles && profiles !== undefined) {
        setCatalogue({ kind: "loading" });
        const settled = await Promise.allSettled(
          profiles.map(async (target) => ({
            target,
            response: await client.readCatalogue({
              kind: "repositories",
              pageSize: pageSize as never,
              profile: target,
              ...(search === "" ? {} : { search }),
              ...(options.refresh === true ? { refresh: true } : {}),
            }),
          })),
        );
        if (operation !== generation.current) return;
        const merged: Array<GithubRepositoryRow> = [];
        const seen = new Set<string>();
        const nextCursors: Array<{ readonly profile: GithubProfileRef; readonly cursor: string }> =
          [];
        let failedProfiles = 0;
        let stale = false;
        let staleReason: GithubCatalogueFreshness["staleReason"];
        for (const entry of settled) {
          if (entry.status !== "fulfilled" || entry.value.response.kind !== "repositories") {
            failedProfiles += 1;
            continue;
          }
          const page = entry.value.response.page;
          if (page.freshness.status === "stale") {
            stale = true;
            staleReason = page.freshness.staleReason;
          }
          if (page.hasNextPage && page.endCursor !== undefined) {
            nextCursors.push({ profile: entry.value.target, cursor: page.endCursor });
          }
          for (const row of page.rows) {
            const tagged: GithubRepositoryRow = {
              ...row,
              host: row.host ?? entry.value.target.host,
              accountLogin: row.accountLogin ?? entry.value.target.login,
            };
            const key = repoSelectionKey(tagged);
            if (seen.has(key)) continue;
            seen.add(key);
            merged.push(tagged);
          }
        }
        if (merged.length === 0 && failedProfiles === profiles.length) {
          setCatalogue({
            kind: "error",
            message: "Could not load repositories from the connected GitHub profiles.",
          });
          return;
        }
        setCatalogue({
          kind: "ready",
          rows: merged,
          hasNextPage: nextCursors.length > 0,
          ...(nextCursors.length > 0 ? { profileCursors: nextCursors } : {}),
          freshness: stale
            ? { status: "stale", ...(staleReason === undefined ? {} : { staleReason }) }
            : { status: "fresh" },
          ...(failedProfiles > 0
            ? {
                partialNote:
                  failedProfiles === 1
                    ? "1 connected profile could not be loaded right now."
                    : `${String(failedProfiles)} connected profiles could not be loaded right now.`,
              }
            : {}),
        });
        return;
      }

      // The first page with no search is the one that is read ahead and kept: a
      // cached answer shows at once and is asked again behind it when old.
      const kept = search === "" && pageSize === DEFAULT_GITHUB_REPOSITORY_PAGE_SIZE;
      const cacheKey = githubRepositoryCacheKeyFor(GITHUB_REPOSITORIES_CACHE_KEY, singleProfile);
      const cached =
        kept && options.refresh !== true
          ? peekList<GithubRepositoriesResponse>(client, cacheKey)
          : undefined;
      if (cached === undefined) setCatalogue({ kind: "loading" });
      else {
        setCatalogue(catalogueStateFrom(cached.value));
        if (cached.fresh) return;
      }
      try {
        const response = kept
          ? await loadGithubRepositories(client, {
              ...options,
              ...(singleProfile === undefined ? {} : { profile: singleProfile }),
            })
          : await client.readCatalogue({
              kind: "repositories",
              pageSize: pageSize as never,
              ...(singleProfile === undefined ? {} : { profile: singleProfile }),
              ...(search === "" ? {} : { search }),
              ...(options.refresh === true ? { refresh: true } : {}),
            });
        if (operation !== generation.current) return;
        setCatalogue(catalogueStateFrom(response));
      } catch (error) {
        if (operation !== generation.current) return;
        // A failed refresh behind rows that are already shown leaves them standing.
        if (cached !== undefined) return;
        setCatalogue({
          kind: "error",
          message: error instanceof Error ? error.message : "GitHub repositories are unavailable.",
        });
      }
    },
    // `profileScopeKey` tracks profile identity cleanly even when callers pass new object literals.
    [client, isAllProfiles, pageSize, profileScopeKey],
  );

  useEffect(() => {
    void loadPage(trimmedQuery);
  }, [loadPage, trimmedQuery]);

  useEffect(() => {
    return () => {
      linkGeneration.current += 1;
    };
  }, []);

  useEffect(() => {
    if (isAllProfiles) {
      setRecents([]);
      return;
    }
    const cachedRecents = peekList<GithubRepositoriesResponse>(
      client,
      githubRepositoryCacheKeyFor(GITHUB_RECENT_REPOSITORIES_CACHE_KEY, singleProfile),
    )?.value;
    setRecents(cachedRecents?.kind === "recent-repositories" ? cachedRecents.rows : []);
    const readCatalogue = client.readCatalogue;
    if (typeof readCatalogue !== "function") return;
    const pending = loadGithubRecentRepositories(client, singleProfile);
    if (pending === null || typeof pending !== "object" || typeof pending.then !== "function") {
      return;
    }
    let alive = true;
    void pending
      .then((response) => {
        if (!alive || response.kind !== "recent-repositories") return;
        setRecents(response.rows);
      })
      // Recents are a convenience; their failure never blocks the picker.
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [client, isAllProfiles, profileScopeKey]);

  const loadMore = async () => {
    if (catalogue.kind !== "ready") return;
    if (isAllProfiles) {
      const cursors = catalogue.profileCursors;
      if (cursors === undefined || cursors.length === 0) return;
      const operation = generation.current;
      setLoadingMore(true);
      try {
        const settled = await Promise.allSettled(
          cursors.map(async ({ profile: target, cursor }) => ({
            target,
            response: await client.readCatalogue({
              kind: "repositories",
              pageSize: pageSize as never,
              cursor: cursor as never,
              profile: target,
              ...(trimmedQuery === "" ? {} : { search: trimmedQuery }),
            }),
          })),
        );
        if (operation !== generation.current) return;
        const nextCursors: Array<{ readonly profile: GithubProfileRef; readonly cursor: string }> =
          [];
        const additions: Array<GithubRepositoryRow> = [];
        for (const entry of settled) {
          if (entry.status !== "fulfilled" || entry.value.response.kind !== "repositories") {
            continue;
          }
          const page = entry.value.response.page;
          if (page.hasNextPage && page.endCursor !== undefined) {
            nextCursors.push({ profile: entry.value.target, cursor: page.endCursor });
          }
          for (const row of page.rows) {
            additions.push({
              ...row,
              host: row.host ?? entry.value.target.host,
              accountLogin: row.accountLogin ?? entry.value.target.login,
            });
          }
        }
        setCatalogue((current) => {
          if (current.kind !== "ready") return current;
          const seen = new Set(current.rows.map((row) => repoSelectionKey(row)));
          const deduped = [...current.rows];
          for (const row of additions) {
            const key = repoSelectionKey(row);
            if (seen.has(key)) continue;
            seen.add(key);
            deduped.push(row);
          }
          return {
            ...current,
            rows: deduped,
            hasNextPage: nextCursors.length > 0,
            ...(nextCursors.length > 0 ? { profileCursors: nextCursors } : { profileCursors: [] }),
          };
        });
      } catch {
        // The already-loaded rows remain valid; the user can retry Load more.
      } finally {
        if (operation === generation.current) setLoadingMore(false);
      }
      return;
    }
    if (catalogue.endCursor === undefined) return;
    const operation = generation.current;
    setLoadingMore(true);
    try {
      const response = await client.readCatalogue({
        kind: "repositories",
        pageSize: pageSize as never,
        cursor: catalogue.endCursor as never,
        ...(singleProfile === undefined ? {} : { profile: singleProfile }),
        ...(trimmedQuery === "" ? {} : { search: trimmedQuery }),
      });
      if (operation !== generation.current) return;
      if (response.kind !== "repositories") return;
      setCatalogue((current) => {
        if (current.kind !== "ready") return current;
        const seen = new Set(current.rows.map((row) => repoSelectionKey(row)));
        const merged = [...current.rows];
        for (const row of response.page.rows) {
          const key = repoSelectionKey(row);
          if (seen.has(key)) continue;
          seen.add(key);
          merged.push(row);
        }
        return {
          kind: "ready",
          rows: merged,
          hasNextPage: response.page.hasNextPage,
          ...(response.page.endCursor === undefined ? {} : { endCursor: response.page.endCursor }),
          freshness: response.page.freshness,
        };
      });
    } catch {
      // The already-loaded rows remain valid; the user can retry Load more.
    } finally {
      if (operation === generation.current) setLoadingMore(false);
    }
  };

  const showRecents =
    !isAllProfiles && trimmedQuery === "" && ownerFilter === "__all__" && recents.length > 0;
  const unfilteredOptions: ReadonlyArray<GithubRepositoryRow> = useMemo(() => {
    const tagRow = (row: GithubRepositoryRow): GithubRepositoryRow =>
      singleProfile === undefined
        ? row
        : {
            ...row,
            host: row.host ?? singleProfile.host,
            accountLogin: row.accountLogin ?? singleProfile.login,
          };
    const rows = catalogue.kind === "ready" ? catalogue.rows : [];
    const normalizedRows = rows.map(tagRow);
    if (!showRecents) return normalizedRows;
    const normalizedRecents = recents.map(tagRow);
    const recentIds = new Set(normalizedRecents.map((row) => repoSelectionKey(row)));
    return [
      ...normalizedRecents,
      ...normalizedRows.filter((row) => !recentIds.has(repoSelectionKey(row))),
    ];
  }, [catalogue, recents, showRecents, singleProfile]);

  const distinctOwners: ReadonlyArray<string> = useMemo(() => {
    if (onToggleSelect === undefined) return [];
    const seen = new Set<string>();
    for (const row of unfilteredOptions) seen.add(row.owner);
    return seen.size > 1 ? [...seen].sort((a, b) => a.localeCompare(b)) : [];
  }, [onToggleSelect, unfilteredOptions]);

  const options: ReadonlyArray<GithubRepositoryRow> = useMemo(() => {
    if (ownerFilter === "__all__") return unfilteredOptions;
    return unfilteredOptions.filter((row) => row.owner === ownerFilter);
  }, [ownerFilter, unfilteredOptions]);

  const selectedRow = options.find((row) => row.nodeId === selectedNodeId);

  const optionId = (row: GithubRepositoryRow) =>
    `${listboxId}-option-${row.host ?? "github.com"}-${row.nodeId}`;

  const recordRecent = (row: GithubRepositoryRow) => {
    const recentProfile: GithubProfileRef | undefined =
      row.host !== undefined && row.accountLogin !== undefined
        ? { host: row.host, login: row.accountLogin }
        : singleProfile;
    void client
      .recordRecentRepository({
        kind: "record-recent-repository",
        nodeId: row.nodeId,
        ...(recentProfile === undefined ? {} : { profile: recentProfile }),
      })
      .catch(() => undefined);
  };

  const select = (row: GithubRepositoryRow) => {
    linkGeneration.current += 1;
    setLinkBusy(false);
    setLinkError(undefined);
    if (multiSelect && onToggleSelect !== undefined) {
      onToggleSelect(row);
    } else {
      onSelect(row);
    }
    // Recording the recent selection is a convenience write; its failure
    // never blocks the selection itself.
    recordRecent(row);
  };

  /**
   * Resolve a repository the person typed or pasted. A public repository the
   * viewer does not own is still a legitimate Project; the server reads it
   * live and answers with the same normalized row the catalogue serves, which
   * then rides the ordinary confirm-and-clone flow.
   */
  const resolveLink = async (event: React.FormEvent) => {
    event.preventDefault();
    if (reference === undefined) return;
    const operation = ++linkGeneration.current;
    setLinkBusy(true);
    setLinkError(undefined);
    try {
      let targetProfile: GithubProfileRef | undefined;
      if (reference.host !== undefined) {
        const wantedHost = reference.host.toLowerCase();
        const pool = props.allProfiles ?? profiles;
        const matched =
          singleProfile !== undefined && singleProfile.host.toLowerCase() === wantedHost
            ? singleProfile
            : pool?.find((candidate) => candidate.host.toLowerCase() === wantedHost);
        if (matched !== undefined) {
          targetProfile = matched;
        } else if (wantedHost !== "github.com" || (pool !== undefined && pool.length > 0)) {
          setLinkError(`No ready GitHub profile is signed in for ${reference.host}.`);
          return;
        }
      } else {
        targetProfile = singleProfile;
      }
      const response = await client.readCatalogue({
        kind: "repository",
        owner: reference.owner,
        name: reference.name,
        ...(targetProfile === undefined ? {} : { profile: targetProfile }),
      });
      if (operation !== linkGeneration.current) return;
      if (response.kind === "unavailable") {
        setLinkError(describeUnavailable(response));
        return;
      }
      if (response.kind !== "repository") {
        setLinkError("GitHub returned an unexpected response.");
        return;
      }
      if (response.freshness.status === "stale") {
        setLinkError(
          STALE_REASON_LABELS[response.freshness.staleReason ?? ""] ??
            "The repository facts may be stale. Refresh and try again.",
        );
        return;
      }
      setQuery("");
      const resolvedRow: GithubRepositoryRow =
        targetProfile === undefined
          ? response.row
          : {
              ...response.row,
              host: response.row.host ?? targetProfile.host,
              accountLogin: response.row.accountLogin ?? targetProfile.login,
            };
      select(resolvedRow);
    } catch (error) {
      if (operation !== linkGeneration.current) return;
      setLinkError(error instanceof Error ? error.message : "GitHub repositories are unavailable.");
    } finally {
      if (operation === linkGeneration.current) setLinkBusy(false);
    }
  };

  const listbox = useOctantListbox({
    activeIndex: activeIndex ?? -1,
    allowSpaceActivate: true,
    count: options.length,
    getOptionLabel: (index) => {
      const row = options[index];
      return row === undefined ? "" : `${row.owner}/${row.name}`;
    },
    loop: false,
    onActivate: (index) => {
      const active = options[index];
      if (active !== undefined) select(active);
    },
    onActiveIndexChange: (next) => setActiveIndex(next < 0 ? undefined : next),
  });

  const activeOption = listbox.activeIndex < 0 ? undefined : options[listbox.activeIndex];
  const visibleUnselectedCount =
    selectedKeys === undefined
      ? options.length
      : options.filter((row) => !selectedKeys.has(repoSelectionKey(row))).length;
  const retry = (
    <OctantButton
      onClick={() => void loadPage(trimmedQuery)}
      size="sm"
      type="button"
      variant="outline"
    >
      Retry
    </OctantButton>
  );

  return (
    <div className="github-picker">
      <form
        className="github-picker__form"
        noValidate
        onSubmit={(event) => void resolveLink(event)}
      >
        <div className="github-picker__toolbar">
          <label
            className={
              props.framedSearch === true
                ? "github-picker__search github-picker__search--framed"
                : "octant-popover-search github-picker__search"
            }
          >
            <Search aria-hidden="true" size={16} />
            <OctantInput
              aria-label="Search GitHub repositories"
              autoFocus={props.autoFocus === true}
              {...(props.searchRef === undefined ? {} : { ref: props.searchRef })}
              onChange={(event) => {
                setQuery(event.target.value);
                setActiveIndex(undefined);
                setLinkError(undefined);
                // A repository still resolving was asked for by the old text.
                linkGeneration.current += 1;
                setLinkBusy(false);
              }}
              placeholder="Search or paste a link…"
              type="search"
              unstyled={props.framedSearch !== true}
              value={query}
            />
          </label>
          <OctantTooltip label="Refresh repositories">
            <OctantButton
              aria-label="Refresh repositories"
              onClick={() => void loadPage(trimmedQuery, { refresh: true })}
              size="icon"
              type="button"
              variant="ghost"
            >
              <RefreshCw aria-hidden="true" size={16} />
            </OctantButton>
          </OctantTooltip>
        </div>
        {reference === undefined ? null : (
          <OctantButton
            className="octant-popover-option"
            disabled={linkBusy}
            type="submit"
            variant="bare"
          >
            <Link aria-hidden="true" size={16} />
            {linkBusy
              ? "Resolving…"
              : multiSelect
                ? `Add ${reference.owner}/${reference.name}`
                : `Use ${reference.owner}/${reference.name}`}
          </OctantButton>
        )}
      </form>
      {trimmedQuery === "" && reference === undefined ? props.scopeOption : null}
      {linkError === undefined ? null : (
        <OctantAlert className="github-picker__note" tone="warning">
          {linkError}
        </OctantAlert>
      )}
      {catalogue.kind === "ready" &&
      reference === undefined &&
      (distinctOwners.length > 0 || (onSelectMany !== undefined && options.length > 0)) ? (
        <div className="github-picker__filter-bar">
          {distinctOwners.length > 0 ? (
            <div aria-label="Filter by owner" className="github-picker__owner-chips" role="group">
              <OctantButton
                aria-pressed={ownerFilter === "__all__"}
                className="github-picker__chip"
                onClick={() => setOwnerFilter("__all__")}
                size="sm"
                type="button"
                variant={ownerFilter === "__all__" ? "secondary" : "ghost"}
              >
                All owners
              </OctantButton>
              {distinctOwners.map((owner) => (
                <OctantButton
                  aria-pressed={ownerFilter === owner}
                  className="github-picker__chip"
                  key={owner}
                  onClick={() => setOwnerFilter(owner)}
                  size="sm"
                  type="button"
                  variant={ownerFilter === owner ? "secondary" : "ghost"}
                >
                  {owner}
                </OctantButton>
              ))}
            </div>
          ) : null}
          {onSelectMany !== undefined && options.length > 0 ? (
            <OctantButton
              className="github-picker__select-visible"
              disabled={visibleUnselectedCount === 0}
              onClick={() => onSelectMany(options)}
              size="sm"
              type="button"
              variant="outline"
            >
              {visibleUnselectedCount === 0
                ? "All visible selected"
                : `Select visible (${String(visibleUnselectedCount)})`}
            </OctantButton>
          ) : null}
        </div>
      ) : null}
      <div className="github-picker__results">
        {catalogue.kind === "loading" ? <PopupSkeletonRows label="Loading repositories…" /> : null}

        {catalogue.kind === "error" ? (
          <>
            <OctantAlert action={retry} tone="warning">
              {catalogue.message}
            </OctantAlert>
          </>
        ) : null}

        {catalogue.kind === "unavailable" ? (
          <>
            <OctantAlert
              action={
                catalogue.reason === "unauthorized" && props.onOpenSettings !== undefined ? (
                  <>
                    {retry}
                    <OctantButton
                      onClick={props.onOpenSettings}
                      size="sm"
                      type="button"
                      variant="outline"
                    >
                      Open GitHub settings
                    </OctantButton>
                  </>
                ) : (
                  retry
                )
              }
              tone="warning"
            >
              {describeUnavailable(catalogue)}
            </OctantAlert>
          </>
        ) : null}

        {catalogue.kind === "ready" && reference === undefined ? (
          <>
            {catalogue.partialNote === undefined ? null : (
              <p className="github-picker__note" role="status">
                {catalogue.partialNote}
              </p>
            )}
            {catalogue.freshness.status === "stale" ? (
              <p className="github-picker__note" role="status">
                Results may be stale —{" "}
                {STALE_REASON_LABELS[catalogue.freshness.staleReason ?? ""] ??
                  "the catalogue could not be refreshed."}{" "}
                Refresh to retry.
              </p>
            ) : null}
            {options.length === 0 ? (
              <p className="octant-popover-empty" role="status">
                No repositories match.
              </p>
            ) : (
              <OctantListbox
                activeDescendantId={activeOption === undefined ? undefined : optionId(activeOption)}
                aria-label="GitHub repositories"
                aria-multiselectable={multiSelect}
                as="ul"
                className="github-picker__listbox"
                onKeyDown={(event) => {
                  listbox.handleKeyDown(event);
                }}
                tabIndex={0}
              >
                {showRecents ? (
                  <li aria-hidden="true" className="octant-popover-group">
                    Recent
                  </li>
                ) : null}
                {options.map((row, index) => {
                  const isRecentBoundary = showRecents && index === recents.length;
                  const rowKey = repoSelectionKey(row);
                  const checked = selectedKeys?.has(rowKey) === true;
                  return (
                    <RepositoryOption
                      showFolder={props.scopeOption !== undefined}
                      active={listbox.activeIndex === index}
                      checked={checked}
                      id={optionId(row)}
                      key={rowKey}
                      onClick={() => select(row)}
                      onPreview={props.onPreview}
                      onToggle={
                        onToggleSelect === undefined
                          ? undefined
                          : () => {
                              onToggleSelect(row);
                              recordRecent(row);
                            }
                      }
                      row={row}
                      selected={
                        onToggleSelect !== undefined ? checked : row.nodeId === selectedNodeId
                      }
                      showAllLabel={isRecentBoundary}
                      showProfileMeta={showProfileMeta}
                    />
                  );
                })}
              </OctantListbox>
            )}
            {catalogue.hasNextPage ? (
              <OctantButton
                disabled={loadingMore}
                onClick={() => void loadMore()}
                size="sm"
                type="button"
                variant="secondary"
              >
                {loadingMore ? "Loading more…" : "Load more repositories"}
              </OctantButton>
            ) : null}
          </>
        ) : null}
      </div>

      {onToggleSelect === undefined && selectedRow !== undefined ? (
        <div className="github-picker__details">
          <OctantButton
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen((open) => !open)}
            size="sm"
            type="button"
            variant="ghost"
          >
            Repository details
          </OctantButton>
          {detailsOpen ? (
            <dl className="github-picker__facts">
              <dt>Repository</dt>
              <dd>
                {selectedRow.owner}/{selectedRow.name}
              </dd>
              <dt>Visibility</dt>
              <dd>{GITHUB_VISIBILITY_LABELS[selectedRow.visibility]}</dd>
              <dt>Default branch</dt>
              <dd>{selectedRow.defaultBranch ?? "Unknown"}</dd>
              <dt>Your permission</dt>
              <dd>{selectedRow.viewerPermission}</dd>
              {selectedRow.capabilities
                .filter((capability) => capability.remediation !== undefined)
                .map((capability) => (
                  <div className="github-picker__capability" key={capability.kind}>
                    <dt>Access note</dt>
                    <dd>{describeGithubRemediation(capability.remediation ?? "")}</dd>
                  </div>
                ))}
            </dl>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function RepositoryOption(props: {
  readonly row: GithubRepositoryRow;
  readonly id: string;
  readonly showFolder: boolean;
  readonly active: boolean;
  readonly checked: boolean;
  readonly selected: boolean;
  readonly showAllLabel: boolean;
  readonly showProfileMeta: boolean;
  readonly onClick: () => void;
  readonly onToggle: (() => void) | undefined;
  readonly onPreview: ((repository: GithubRepositoryRow) => void) | undefined;
}) {
  const { row } = props;
  const profileBadge =
    props.showProfileMeta && row.accountLogin !== undefined
      ? row.host !== undefined && row.host !== "github.com"
        ? `${row.accountLogin} · ${row.host}`
        : `@${row.accountLogin}`
      : undefined;
  return (
    <>
      {props.showAllLabel ? (
        <li aria-hidden="true" className="octant-popover-group">
          All repositories
        </li>
      ) : null}
      <OctantListboxOption
        as="li"
        className={
          props.active
            ? "octant-popover-option github-picker__option github-picker__option--active"
            : "octant-popover-option github-picker__option"
        }
        id={props.id}
        onClick={props.onClick}
        onPointerEnter={() => props.onPreview?.(row)}
        selected={props.selected}
        title={`${row.owner}/${row.name}`}
      >
        {props.onToggle === undefined ? null : (
          <OctantCheckbox
            aria-label={`Select ${row.owner}/${row.name}`}
            checked={props.checked}
            className="github-picker__checkbox"
            onChange={() => props.onToggle?.()}
            onClick={(event) => event.stopPropagation()}
            tabIndex={-1}
          />
        )}
        {props.showFolder ? <Folder aria-hidden="true" size={16} /> : null}
        <span className="github-picker__option-name">
          {row.owner}/{row.name}
        </span>
        {row.visibility !== "public" || profileBadge !== undefined ? (
          <span className="github-picker__option-meta">
            {profileBadge === undefined ? null : <span>{profileBadge}</span>}
            {row.visibility === "public" ? null : (
              <span>{GITHUB_VISIBILITY_LABELS[row.visibility]}</span>
            )}
          </span>
        ) : null}
        {props.onToggle === undefined && props.selected ? (
          <Check aria-hidden="true" className="octant-popover-option__check" size={16} />
        ) : null}
      </OctantListboxOption>
    </>
  );
}
