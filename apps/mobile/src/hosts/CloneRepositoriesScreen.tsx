import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Switch, View } from "react-native";
import { Text, TextInput } from "../ui/Text";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import {
  browseMobileFolders,
  createMobileCodeProject,
  executeMobileGithubClone,
  listMobileGithubCloneOperations,
  listMobileGithubProfiles,
  readMobileGithubCatalogue,
  selectMobileFolder,
} from "@octant/client-runtime/mobile-github-clone-client";
import {
  LOCAL_HOST_ID,
  MAX_GITHUB_CLONE_BATCH_ITEMS,
  decodeBindingReceiptId,
  type GithubCloneBatchItem,
  type GithubCloneOperation,
  type GithubCloneRefusalReason,
  type GithubConnectedProfile,
  type GithubProfileRef,
  type GithubRepositoryRow,
} from "@octant/contracts";
import type {
  FolderBrowseResult,
  FolderCandidate,
  FolderCandidateId,
} from "@octant/contracts/folder-browse";
import { radii, space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY, MOBILE_SCREEN_TITLES } from "../copy";
import { ScreenHeader } from "../navigation/ScreenHeader";
import { useMobileSession } from "../session/MobileSessionContext";
import { BottomSheet } from "../ui/BottomSheet";
import { Icon } from "../ui/Icon";
import { ListRow, ListSection } from "../ui/NativeChrome";
import {
  detectMobileFolderCollisions,
  formatMobileCloneStatus,
  isValidMobileSubfolderName,
  mobileProfileKey,
  mobileProfileLabel,
  mobileRepoKey,
  parseMobileRepoReference,
  resolveMobileCollisions,
  type MobileCloneQueueItem,
  type MobileCloneRunEntry,
  type MobileDestinationFolder,
} from "./cloneRepositoriesPresentation";
import { ScreenBody } from "../navigation/ScreenBody";

export interface CloneRepositoriesScreenProps {
  readonly initialHostId?: string | undefined;
  readonly onDone: () => void;
}

type PreparedItem =
  | {
      readonly kind: "ready";
      readonly item: MobileCloneQueueItem;
      readonly operation: GithubCloneOperation;
    }
  | {
      readonly kind: "refused";
      readonly item: MobileCloneQueueItem;
      readonly reason: GithubCloneRefusalReason;
      readonly remediation?: string;
    };

type Step =
  | { readonly kind: "pick" }
  | { readonly kind: "configure" }
  | { readonly kind: "requesting"; readonly count: number }
  | { readonly kind: "confirm"; readonly entries: ReadonlyArray<PreparedItem> }
  | { readonly kind: "running"; readonly entries: ReadonlyArray<MobileCloneRunEntry> };

const REFUSAL_MESSAGES: Readonly<Record<GithubCloneRefusalReason, string>> = {
  unauthorized: "GitHub is not connected on this computer.",
  "capability-unavailable": "GitHub repositories are unavailable on this computer.",
  "stale-read": "Repository facts were stale. Refresh and try again.",
  "non-https-git-protocol": "This profile uses SSH. Switch gh to HTTPS on the computer first.",
  invalid: "The clone request was invalid.",
  conflict: "Another operation already owns this repository or destination.",
  "not-found": "That repository could not be found on GitHub.",
  collision: "The destination already contains something else on the computer.",
  unavailable: "Managed cloning is unavailable on this computer right now.",
};

const PROGRESS_LABELS: Readonly<Record<string, string>> = {
  cloning: "Cloning",
  verifying: "Verifying",
  attaching: "Attaching",
};

const CLONE_CONCURRENCY = 3;

export function CloneRepositoriesScreen(props: CloneRepositoriesScreenProps) {
  const { colors } = useTheme();
  const { environment, hosts, health, placementHostId, transportForHost } = useMobileSession();

  const defaultHostId = useMemo(() => {
    if (
      props.initialHostId !== undefined &&
      hosts.some((host) => host.hostId === props.initialHostId)
    ) {
      return props.initialHostId;
    }
    if (placementHostId !== undefined && hosts.some((host) => host.hostId === placementHostId)) {
      return placementHostId;
    }
    const firstReady = hosts.find(
      (host) => health.find((entry) => entry.hostId === host.hostId)?.kind === "ready",
    );
    return firstReady?.hostId ?? hosts[0]?.hostId;
  }, [health, hosts, placementHostId, props.initialHostId]);

  const [selectedHostId, setSelectedHostId] = useState<string | undefined>(defaultHostId);
  useEffect(() => {
    if (selectedHostId === undefined && defaultHostId !== undefined) {
      setSelectedHostId(defaultHostId);
    }
  }, [defaultHostId, selectedHostId]);

  const selectedHost = hosts.find((host) => host.hostId === selectedHostId);
  const transport = selectedHostId === undefined ? undefined : transportForHost(selectedHostId);

  // Profiles + repositories state
  const [profilesLoading, setProfilesLoading] = useState(false);
  const [profilesError, setProfilesError] = useState<string>();
  const [profiles, setProfiles] = useState<ReadonlyArray<GithubConnectedProfile>>([]);
  const [activeProfileFilter, setActiveProfileFilter] = useState<string>("__all__");

  const [searchText, setSearchText] = useState("");
  const [ownerFilter, setOwnerFilter] = useState<string>("__all__");
  const [reposLoading, setReposLoading] = useState(false);
  const [reposError, setReposError] = useState<string>();
  const [repos, setRepos] = useState<ReadonlyArray<GithubRepositoryRow>>([]);
  const [nextCursor, setNextCursor] = useState<string>();
  const [profileCursors, setProfileCursors] = useState<
    ReadonlyArray<{ readonly profile: GithubProfileRef; readonly cursor: string }>
  >([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [linkBusy, setLinkBusy] = useState(false);
  const [linkError, setLinkError] = useState<string>();

  // Selection queue + destinations + options
  const [queue, setQueue] = useState<ReadonlyArray<MobileCloneQueueItem>>([]);
  const [destinations, setDestinations] = useState<ReadonlyArray<MobileDestinationFolder>>([]);
  const [defaultDestinationId, setDefaultDestinationId] = useState<string>();
  const [addAsCodeProjects, setAddAsCodeProjects] = useState(true);
  const [step, setStep] = useState<Step>({ kind: "pick" });
  const [notice, setNotice] = useState<string>();

  // Host folder browser sheet state
  const [folderPickerTarget, setFolderPickerTarget] = useState<"default" | string>();

  const cancelRemainingRef = useRef(false);
  const cancelledIdsRef = useRef(new Set<string>());
  const aliveRef = useRef(true);
  const profileGenRef = useRef(0);
  const repoGenRef = useRef(0);
  const linkGenRef = useRef(0);
  const pendingRefreshRef = useRef(false);
  const awaitingConfirmationRef = useRef<
    | {
        readonly transport: MobileRemoteTransport;
        readonly requestIds: ReadonlyArray<string>;
      }
    | undefined
  >(undefined);

  useEffect(() => {
    if (step.kind === "confirm" && transport !== undefined) {
      awaitingConfirmationRef.current = {
        transport,
        requestIds: step.entries
          .filter(
            (entry): entry is Extract<PreparedItem, { kind: "ready" }> => entry.kind === "ready",
          )
          .map((entry) => entry.operation.requestId),
      };
    } else {
      awaitingConfirmationRef.current = undefined;
    }
  }, [step, transport]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      cancelRemainingRef.current = true;
      const pending = awaitingConfirmationRef.current;
      awaitingConfirmationRef.current = undefined;
      if (pending !== undefined) {
        for (const requestId of pending.requestIds) {
          void executeMobileGithubClone(pending.transport, {
            kind: "cancel-clone",
            requestId,
          });
        }
      }
    };
  }, []);

  // Reset host-bound state whenever the user switches target computer.
  const selectHost = (hostId: string) => {
    if (hostId === selectedHostId) return;
    cancelRemainingRef.current = true;
    const pending = awaitingConfirmationRef.current;
    awaitingConfirmationRef.current = undefined;
    if (pending !== undefined) {
      for (const requestId of pending.requestIds) {
        void executeMobileGithubClone(pending.transport, {
          kind: "cancel-clone",
          requestId,
        });
      }
    }
    profileGenRef.current += 1;
    repoGenRef.current += 1;
    linkGenRef.current += 1;
    pendingRefreshRef.current = false;
    setSelectedHostId(hostId);
    setProfiles([]);
    setProfilesError(undefined);
    setActiveProfileFilter("__all__");
    setSearchText("");
    setOwnerFilter("__all__");
    setRepos([]);
    setReposError(undefined);
    setNextCursor(undefined);
    setProfileCursors([]);
    setLoadingMore(false);
    setLinkBusy(false);
    setLinkError(undefined);
    setFolderPickerTarget(undefined);
    setQueue([]);
    setDestinations([]);
    setDefaultDestinationId(undefined);
    setNotice(undefined);
    setStep({ kind: "pick" });
  };

  // Load connected gh profiles for the selected computer.
  const loadProfiles = useCallback(async (activeTransport: MobileRemoteTransport) => {
    const generation = ++profileGenRef.current;
    setProfilesLoading(true);
    setProfilesError(undefined);
    const result = await listMobileGithubProfiles(activeTransport);
    if (!aliveRef.current || generation !== profileGenRef.current) return;
    setProfilesLoading(false);
    if (result.status !== "ready") {
      setProfiles([]);
      setProfilesError(result.message);
      return;
    }
    if (result.value.status !== "ready") {
      setProfiles([]);
      setProfilesError(
        result.value.remediation ?? "GitHub profiles are unavailable on this computer.",
      );
      return;
    }
    setProfiles(result.value.profiles);
    const ready = result.value.profiles.filter((candidate) => candidate.state === "ready");
    if (ready.length > 1) {
      setActiveProfileFilter("__all__");
    } else if (ready.length === 1 && ready[0] !== undefined) {
      setActiveProfileFilter(mobileProfileKey(ready[0]));
    }
  }, []);

  useEffect(() => {
    if (environment.kind === "mock" || transport === undefined) return;
    void loadProfiles(transport);
  }, [environment.kind, loadProfiles, transport]);

  const readyProfiles = useMemo(
    () => profiles.filter((candidate) => candidate.state === "ready"),
    [profiles],
  );
  const blockedProfiles = useMemo(
    () => profiles.filter((candidate) => candidate.state !== "ready"),
    [profiles],
  );
  const allowedHosts = useMemo(() => {
    const hostsSet = new Set<string>(["github.com"]);
    for (const candidate of readyProfiles) hostsSet.add(candidate.host.toLowerCase());
    return [...hostsSet];
  }, [readyProfiles]);
  const parsedReference = parseMobileRepoReference(searchText, allowedHosts);
  const searchQuery = parsedReference === undefined ? searchText.trim() : "";

  const singleProfileRef: GithubProfileRef | undefined = useMemo(() => {
    if (activeProfileFilter === "__all__") {
      return readyProfiles.length === 1 && readyProfiles[0] !== undefined
        ? { host: readyProfiles[0].host, login: readyProfiles[0].login }
        : undefined;
    }
    const found = readyProfiles.find((p) => mobileProfileKey(p) === activeProfileFilter);
    return found === undefined ? undefined : { host: found.host, login: found.login };
  }, [activeProfileFilter, readyProfiles]);

  const isAllProfiles = activeProfileFilter === "__all__" && readyProfiles.length > 1;

  // Load repositories from the selected profile(s).
  const loadRepos = useCallback(
    async (
      activeTransport: MobileRemoteTransport,
      query: string,
      options: { readonly refresh?: boolean } = {},
    ) => {
      const generation = ++repoGenRef.current;
      setReposLoading(true);
      setReposError(undefined);
      setNextCursor(undefined);
      setProfileCursors([]);
      setLoadingMore(false);

      if (isAllProfiles) {
        const settled = await Promise.all(
          readyProfiles.map(async (target) => ({
            target,
            result: await readMobileGithubCatalogue(activeTransport, {
              kind: "repositories",
              pageSize: 30 as never,
              profile: { host: target.host, login: target.login },
              ...(query === "" ? {} : { search: query }),
              ...(options.refresh === true ? { refresh: true } : {}),
            }),
          })),
        );
        if (!aliveRef.current || generation !== repoGenRef.current) return;
        setReposLoading(false);
        const merged: Array<GithubRepositoryRow> = [];
        const seen = new Set<string>();
        const nextProfileCursors: Array<{
          readonly profile: GithubProfileRef;
          readonly cursor: string;
        }> = [];
        let failed = 0;
        for (const entry of settled) {
          if (entry.result.status !== "ready" || entry.result.value.kind !== "repositories") {
            failed += 1;
            continue;
          }
          if (
            entry.result.value.page.hasNextPage &&
            entry.result.value.page.endCursor !== undefined
          ) {
            nextProfileCursors.push({
              profile: { host: entry.target.host, login: entry.target.login },
              cursor: entry.result.value.page.endCursor,
            });
          }
          for (const row of entry.result.value.page.rows) {
            const tagged: GithubRepositoryRow = {
              ...row,
              host: row.host ?? entry.target.host,
              accountLogin: row.accountLogin ?? entry.target.login,
            };
            const key = mobileRepoKey(tagged);
            if (seen.has(key)) continue;
            seen.add(key);
            merged.push(tagged);
          }
        }
        setRepos(merged);
        setProfileCursors(nextProfileCursors);
        if (merged.length === 0 && failed === readyProfiles.length) {
          setReposError("Could not read repositories from this computer's GitHub profiles.");
        }
        return;
      }

      const result = await readMobileGithubCatalogue(activeTransport, {
        kind: "repositories",
        pageSize: 30 as never,
        ...(singleProfileRef === undefined ? {} : { profile: singleProfileRef }),
        ...(query === "" ? {} : { search: query }),
        ...(options.refresh === true ? { refresh: true } : {}),
      });
      if (!aliveRef.current || generation !== repoGenRef.current) return;
      setReposLoading(false);
      if (result.status !== "ready") {
        setRepos([]);
        setReposError(result.message);
        return;
      }
      if (result.value.kind === "unavailable") {
        setRepos([]);
        setReposError(result.value.remediation ?? "GitHub repositories are unavailable.");
        return;
      }
      if (result.value.kind !== "repositories") {
        setRepos([]);
        setReposError("Unexpected repository list from this computer.");
        return;
      }
      const rows = result.value.page.rows.map((row) =>
        singleProfileRef === undefined
          ? row
          : {
              ...row,
              host: row.host ?? singleProfileRef.host,
              accountLogin: row.accountLogin ?? singleProfileRef.login,
            },
      );
      setRepos(rows);
      setNextCursor(result.value.page.hasNextPage ? result.value.page.endCursor : undefined);
    },
    [isAllProfiles, readyProfiles, singleProfileRef],
  );

  useEffect(() => {
    if (environment.kind === "mock" || transport === undefined || profilesError !== undefined) {
      return;
    }
    if (profilesLoading) return;
    if (profiles.length > 0 && readyProfiles.length === 0) return;
    const refresh = pendingRefreshRef.current;
    pendingRefreshRef.current = false;
    if (refresh) {
      void loadRepos(transport, searchQuery, { refresh: true });
      return;
    }
    const timer = setTimeout(() => {
      void loadRepos(transport, searchQuery);
    }, 200);
    return () => clearTimeout(timer);
  }, [
    environment.kind,
    loadRepos,
    profiles.length,
    profilesError,
    profilesLoading,
    readyProfiles.length,
    searchQuery,
    transport,
  ]);

  // Poll live redacted progress while batch clones run.
  const hasRunningEntry =
    step.kind === "running" && step.entries.some((entry) => entry.status.kind === "running");
  useEffect(() => {
    if (!hasRunningEntry || transport === undefined) return;
    const interval = setInterval(() => {
      void listMobileGithubCloneOperations(transport).then((result) => {
        if (!aliveRef.current || result.status !== "ready") return;
        const byId = new Map(
          result.value.operations.map((entry) => [entry.operation.requestId, entry]),
        );
        setStep((current) => {
          if (current.kind !== "running") return current;
          let changed = false;
          const nextEntries = current.entries.map((entry) => {
            if (entry.status.kind !== "running") return entry;
            const live = byId.get(entry.operation.requestId);
            if (live === undefined || live.progress === undefined) return entry;
            const phaseLabel = PROGRESS_LABELS[live.progress.phase] ?? live.progress.phase;
            const progressMessage = `${phaseLabel}…${
              live.progress.message === undefined ? "" : ` ${live.progress.message}`
            }`;
            if (progressMessage === entry.status.progressMessage) return entry;
            changed = true;
            return {
              ...entry,
              operation: live.operation,
              status: { kind: "running" as const, progressMessage },
            };
          });
          return changed ? { kind: "running", entries: nextEntries } : current;
        });
      });
    }, 900);
    return () => clearInterval(interval);
  }, [hasRunningEntry, transport]);

  const distinctOwners = useMemo(() => {
    const owners = new Set<string>();
    for (const row of repos) owners.add(row.owner);
    return owners.size > 1 ? [...owners].sort((a, b) => a.localeCompare(b)) : [];
  }, [repos]);

  const visibleRepos = useMemo(
    () => (ownerFilter === "__all__" ? repos : repos.filter((row) => row.owner === ownerFilter)),
    [ownerFilter, repos],
  );

  const selectedKeys = useMemo(() => new Set(queue.map((item) => item.key)), [queue]);
  const destinationsById = useMemo(
    () => new Map(destinations.map((folder) => [folder.id, folder])),
    [destinations],
  );
  const collisions = useMemo(
    () => detectMobileFolderCollisions(queue, defaultDestinationId),
    [defaultDestinationId, queue],
  );

  const toggleRepo = (row: GithubRepositoryRow) => {
    setNotice(undefined);
    const key = mobileRepoKey(row);
    setQueue((current) => {
      if (current.some((item) => item.key === key)) {
        return current.filter((item) => item.key !== key);
      }
      if (current.length >= MAX_GITHUB_CLONE_BATCH_ITEMS) {
        setNotice(`Select up to ${String(MAX_GITHUB_CLONE_BATCH_ITEMS)} repositories per batch.`);
        return current;
      }
      return [...current, { key, repository: row, folderName: row.name }];
    });
  };

  const selectAllVisible = () => {
    setNotice(undefined);
    setQueue((current) => {
      const next = [...current];
      const existing = new Set(current.map((item) => item.key));
      for (const row of visibleRepos) {
        const key = mobileRepoKey(row);
        if (existing.has(key)) continue;
        if (next.length >= MAX_GITHUB_CLONE_BATCH_ITEMS) break;
        existing.add(key);
        next.push({ key, repository: row, folderName: row.name });
      }
      return next;
    });
  };

  const addPastedReference = async () => {
    if (transport === undefined || parsedReference === undefined || linkBusy) return;
    const generation = ++linkGenRef.current;
    setLinkBusy(true);
    setLinkError(undefined);
    let targetProfile: GithubProfileRef | undefined;
    if (parsedReference.host !== undefined) {
      const wantedHost = parsedReference.host.toLowerCase();
      const matched =
        singleProfileRef !== undefined && singleProfileRef.host.toLowerCase() === wantedHost
          ? singleProfileRef
          : readyProfiles.find((candidate) => candidate.host.toLowerCase() === wantedHost);
      if (matched !== undefined) {
        targetProfile = { host: matched.host, login: matched.login };
      } else if (wantedHost !== "github.com" || readyProfiles.length > 0) {
        setLinkBusy(false);
        setLinkError(`No ready GitHub profile is signed in for ${parsedReference.host}.`);
        return;
      }
    } else {
      targetProfile = singleProfileRef;
    }
    const result = await readMobileGithubCatalogue(transport, {
      kind: "repository",
      owner: parsedReference.owner,
      name: parsedReference.name,
      ...(targetProfile === undefined ? {} : { profile: targetProfile }),
    });
    if (!aliveRef.current || generation !== linkGenRef.current) return;
    setLinkBusy(false);
    if (result.status !== "ready") {
      setLinkError(result.message);
      return;
    }
    if (result.value.kind !== "repository") {
      setLinkError(
        result.value.kind === "unavailable"
          ? (result.value.remediation ?? "That repository could not be resolved.")
          : "That repository could not be resolved.",
      );
      return;
    }
    const tagged: GithubRepositoryRow =
      targetProfile === undefined
        ? result.value.row
        : {
            ...result.value.row,
            host: result.value.row.host ?? targetProfile.host,
            accountLogin: result.value.row.accountLogin ?? targetProfile.login,
          };
    const key = mobileRepoKey(tagged);
    let limitHit = false;
    setQueue((current) => {
      if (current.some((item) => item.key === key)) return current;
      if (current.length >= MAX_GITHUB_CLONE_BATCH_ITEMS) {
        limitHit = true;
        return current;
      }
      return [...current, { key, repository: tagged, folderName: tagged.name }];
    });
    if (limitHit) {
      setNotice(`Select up to ${String(MAX_GITHUB_CLONE_BATCH_ITEMS)} repositories per batch.`);
      return;
    }
    setSearchText("");
  };

  const loadMoreRepos = async () => {
    if (transport === undefined || loadingMore) return;
    const generation = repoGenRef.current;
    if (isAllProfiles) {
      if (profileCursors.length === 0) return;
      setLoadingMore(true);
      const settled = await Promise.all(
        profileCursors.map(async (entry) => ({
          profile: entry.profile,
          result: await readMobileGithubCatalogue(transport, {
            kind: "repositories",
            pageSize: 30 as never,
            cursor: entry.cursor as never,
            profile: entry.profile,
            ...(searchQuery === "" ? {} : { search: searchQuery }),
          }),
        })),
      );
      if (!aliveRef.current || generation !== repoGenRef.current) return;
      setLoadingMore(false);
      const added: Array<GithubRepositoryRow> = [];
      const nextProfileCursors: Array<{
        readonly profile: GithubProfileRef;
        readonly cursor: string;
      }> = [];
      for (const entry of settled) {
        if (entry.result.status !== "ready" || entry.result.value.kind !== "repositories") {
          continue;
        }
        if (
          entry.result.value.page.hasNextPage &&
          entry.result.value.page.endCursor !== undefined
        ) {
          nextProfileCursors.push({
            profile: entry.profile,
            cursor: entry.result.value.page.endCursor,
          });
        }
        for (const row of entry.result.value.page.rows) {
          added.push({
            ...row,
            host: row.host ?? entry.profile.host,
            accountLogin: row.accountLogin ?? entry.profile.login,
          });
        }
      }
      setRepos((current) => {
        const seen = new Set(current.map((row) => mobileRepoKey(row)));
        const merged = [...current];
        for (const row of added) {
          const key = mobileRepoKey(row);
          if (seen.has(key)) continue;
          seen.add(key);
          merged.push(row);
        }
        return merged;
      });
      setProfileCursors(nextProfileCursors);
      return;
    }
    if (nextCursor === undefined) return;
    setLoadingMore(true);
    const result = await readMobileGithubCatalogue(transport, {
      kind: "repositories",
      pageSize: 30 as never,
      cursor: nextCursor as never,
      ...(singleProfileRef === undefined ? {} : { profile: singleProfileRef }),
      ...(searchQuery === "" ? {} : { search: searchQuery }),
    });
    if (!aliveRef.current || generation !== repoGenRef.current) return;
    setLoadingMore(false);
    if (result.status !== "ready" || result.value.kind !== "repositories") return;
    const moreRows = result.value.page.rows.map((row) =>
      singleProfileRef === undefined
        ? row
        : {
            ...row,
            host: row.host ?? singleProfileRef.host,
            accountLogin: row.accountLogin ?? singleProfileRef.login,
          },
    );
    setRepos((current) => {
      const seen = new Set(current.map((row) => mobileRepoKey(row)));
      return [...current, ...moreRows.filter((row) => !seen.has(mobileRepoKey(row)))];
    });
    setNextCursor(result.value.page.hasNextPage ? result.value.page.endCursor : undefined);
  };

  const onFolderSelected = (choice: {
    readonly receiptId: string;
    readonly displayName: string;
  }) => {
    const target = folderPickerTarget;
    setFolderPickerTarget(undefined);
    if (target === undefined) return;
    const id = generateId();
    const folder: MobileDestinationFolder = {
      id,
      receiptId: choice.receiptId,
      displayName: choice.displayName,
    };
    const referencedIds = new Set<string>();
    if (target !== "default" && defaultDestinationId !== undefined) {
      referencedIds.add(defaultDestinationId);
    }
    for (const item of queue) {
      if (item.key !== target && item.destinationId !== undefined) {
        referencedIds.add(item.destinationId);
      }
    }
    setDestinations((current) => [
      ...current.filter((entry) => entry.spent !== true || referencedIds.has(entry.id)),
      folder,
    ]);
    if (target === "default") {
      setDefaultDestinationId(id);
    } else {
      setQueue((current) =>
        current.map((item) => (item.key === target ? { ...item, destinationId: id } : item)),
      );
    }
  };

  const requestBatchPlan = async () => {
    if (transport === undefined || queue.length === 0) return;
    setNotice(undefined);
    const items: Array<GithubCloneBatchItem> = [];
    const itemByRequestId = new Map<string, MobileCloneQueueItem>();
    const consumedIds = new Set<string>();

    for (const item of queue) {
      const requestId = generateId();
      const destId = item.destinationId ?? defaultDestinationId;
      let destinationSpec: GithubCloneBatchItem["destination"];
      if (destId !== undefined) {
        const folder = destinationsById.get(destId);
        if (folder === undefined || folder.spent === true) {
          setNotice("Please choose your destination folder again before continuing.");
          return;
        }
        consumedIds.add(folder.id);
        destinationSpec = {
          parentReceiptId: decodeBindingReceiptId(folder.receiptId),
          folderName: item.folderName.trim(),
        };
      }
      const profile: GithubProfileRef | undefined =
        item.repository.host !== undefined && item.repository.accountLogin !== undefined
          ? { host: item.repository.host, login: item.repository.accountLogin }
          : undefined;
      itemByRequestId.set(requestId, item);
      items.push({
        requestId,
        nodeId: item.repository.nodeId,
        expectedOwner: item.repository.owner,
        expectedName: item.repository.name,
        ...(profile === undefined ? {} : { profile }),
        ...(destinationSpec === undefined ? {} : { destination: destinationSpec }),
      });
    }

    setStep({ kind: "requesting", count: items.length });
    const outcome = await executeMobileGithubClone(transport, {
      kind: "request-clone-batch",
      items,
    });
    if (!aliveRef.current) return;
    if (outcome.status !== "ready") {
      setNotice(outcome.message);
      setStep({ kind: "configure" });
      return;
    }
    if (outcome.value.kind === "refused") {
      setNotice(outcome.value.remediation ?? REFUSAL_MESSAGES[outcome.value.reason]);
      setStep({ kind: "configure" });
      return;
    }
    if (outcome.value.kind !== "batch") {
      setNotice("This computer returned an unexpected clone response.");
      setStep({ kind: "configure" });
      return;
    }
    if (consumedIds.size > 0) {
      setDestinations((current) =>
        current.map((folder) => (consumedIds.has(folder.id) ? { ...folder, spent: true } : folder)),
      );
    }
    const entries: Array<PreparedItem> = [];
    for (const result of outcome.value.results) {
      const item = itemByRequestId.get(result.requestId);
      if (item === undefined) continue;
      if (result.outcome.kind === "operation") {
        entries.push({ kind: "ready", item, operation: result.outcome.operation });
      } else {
        entries.push({
          kind: "refused",
          item,
          reason: result.outcome.reason,
          ...(result.outcome.remediation === undefined
            ? {}
            : { remediation: result.outcome.remediation }),
        });
      }
    }
    setStep({ kind: "confirm", entries });
  };

  const backFromConfirm = (entries: ReadonlyArray<PreparedItem>) => {
    if (transport !== undefined) {
      for (const entry of entries) {
        if (entry.kind === "ready") {
          void executeMobileGithubClone(transport, {
            kind: "cancel-clone",
            requestId: entry.operation.requestId,
          });
        }
      }
    }
    setStep({ kind: "configure" });
  };

  const updateRunEntry = (
    requestId: string,
    updater: (entry: MobileCloneRunEntry) => MobileCloneRunEntry,
  ) => {
    setStep((current) => {
      if (current.kind !== "running") return current;
      return {
        kind: "running",
        entries: current.entries.map((entry) =>
          entry.operation.requestId === requestId ? updater(entry) : entry,
        ),
      };
    });
  };

  const bindProjectForEntry = async (
    activeTransport: MobileRemoteTransport,
    requestId: string,
    projectName: string,
    receiptId: string,
  ) => {
    updateRunEntry(requestId, (entry) => ({
      ...entry,
      status: { kind: "creating-project", receiptId },
    }));
    const created = await createMobileCodeProject(activeTransport, {
      name: projectName,
      receiptId,
    });
    if (!aliveRef.current) return;
    if (created.status === "created") {
      updateRunEntry(requestId, (entry) => ({ ...entry, status: { kind: "completed" } }));
      return;
    }
    updateRunEntry(requestId, (entry) => ({
      ...entry,
      status: { kind: "project-failed", receiptId, message: created.message },
    }));
  };

  const runBatchClones = async (prepared: ReadonlyArray<PreparedItem>) => {
    const activeTransport = transport;
    if (activeTransport === undefined) return;
    const readyEntries = prepared.filter(
      (entry): entry is Extract<PreparedItem, { kind: "ready" }> => entry.kind === "ready",
    );
    if (readyEntries.length === 0) return;

    cancelRemainingRef.current = false;
    cancelledIdsRef.current.clear();

    setStep({
      kind: "running",
      entries: readyEntries.map((entry) => ({
        item: entry.item,
        operation: entry.operation,
        status: { kind: "queued" },
      })),
    });

    let nextIndex = 0;
    const workerCount = Math.min(CLONE_CONCURRENCY, readyEntries.length);

    const runOne = async (entry: Extract<PreparedItem, { kind: "ready" }>) => {
      if (!aliveRef.current) return;
      const requestId = entry.operation.requestId;
      if (cancelRemainingRef.current || cancelledIdsRef.current.has(requestId)) {
        if (!cancelledIdsRef.current.has(requestId)) {
          cancelledIdsRef.current.add(requestId);
          void executeMobileGithubClone(activeTransport, { kind: "cancel-clone", requestId });
        }
        updateRunEntry(requestId, (current) => ({ ...current, status: { kind: "cancelled" } }));
        return;
      }
      updateRunEntry(requestId, (current) => ({ ...current, status: { kind: "running" } }));
      const outcome = await executeMobileGithubClone(
        activeTransport,
        entry.operation.mode === "clone"
          ? {
              kind: "confirm-clone",
              requestId,
              nodeId: entry.operation.repository.nodeId,
              confirmation: "confirm-github-managed-clone",
              destinationDigest: entry.operation.destination.digest,
              ...(addAsCodeProjects ? {} : { issueBinding: false }),
            }
          : {
              kind: "attach-existing",
              requestId,
              nodeId: entry.operation.repository.nodeId,
              confirmation: "confirm-github-attach-existing",
              destinationDigest: entry.operation.destination.digest,
              ...(addAsCodeProjects ? {} : { issueBinding: false }),
            },
      );
      if (!aliveRef.current) return;
      if (outcome.status !== "ready") {
        updateRunEntry(requestId, (current) => ({
          ...current,
          status: { kind: "failed", message: outcome.message },
        }));
        return;
      }
      if (outcome.value.kind === "refused") {
        const refused = outcome.value;
        if (
          refused.reason === "conflict" &&
          (cancelRemainingRef.current || cancelledIdsRef.current.has(requestId))
        ) {
          updateRunEntry(requestId, (current) => ({
            ...current,
            status: { kind: "cancelled" },
          }));
          return;
        }
        updateRunEntry(requestId, (current) => ({
          ...current,
          status: {
            kind: "failed",
            message: refused.remediation ?? REFUSAL_MESSAGES[refused.reason],
          },
        }));
        return;
      }
      if (outcome.value.kind !== "operation") {
        updateRunEntry(requestId, (current) => ({
          ...current,
          status: { kind: "failed", message: "Unexpected answer from computer." },
        }));
        return;
      }
      const terminal = outcome.value.operation;
      if (terminal.state === "cancelled") {
        updateRunEntry(requestId, (current) => ({
          ...current,
          operation: terminal,
          status: { kind: "cancelled" },
        }));
        return;
      }
      if (terminal.state !== "completed") {
        updateRunEntry(requestId, (current) => ({
          ...current,
          operation: terminal,
          status: {
            kind: "failed",
            message: terminal.failure?.remediation ?? "The clone did not complete.",
          },
        }));
        return;
      }
      if (!addAsCodeProjects) {
        updateRunEntry(requestId, (current) => ({
          ...current,
          operation: terminal,
          status: { kind: "completed" },
        }));
        return;
      }
      if (outcome.value.binding === undefined) {
        updateRunEntry(requestId, (current) => ({
          ...current,
          operation: terminal,
          status: { kind: "failed", message: "No Project binding receipt was returned." },
        }));
        return;
      }
      const projectName = entry.item.folderName.trim() || terminal.repository.name;
      await bindProjectForEntry(
        activeTransport,
        requestId,
        projectName,
        outcome.value.binding.receiptId,
      );
    };

    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (true) {
          if (!aliveRef.current) return;
          const index = nextIndex;
          nextIndex += 1;
          const nextEntry = readyEntries[index];
          if (nextEntry === undefined) return;
          await runOne(nextEntry);
        }
      }),
    );
  };

  const styles = useMemo(
    () =>
      StyleSheet.create({
        fill: { flex: 1 },
        scrollContent: { paddingTop: space.sm, paddingBottom: space.xl * 2 },
        noticeBox: {
          marginHorizontal: space.md,
          marginBottom: space.md,
          padding: space.md,
          borderRadius: radii.md,
          borderWidth: StyleSheet.hairlineWidth,
          // No amber border: the warning glyph in the strong ink marks it.
          borderColor: colors.hairline,
          backgroundColor: colors.surfaceElevatedSolid,
          gap: space.xs,
        },
        noticeLine: { flexDirection: "row", alignItems: "flex-start", gap: space.sm },
        noticeMark: { marginTop: 1 },
        noticeText: {
          flex: 1,
          color: colors.textPrimary,
          fontSize: typography.detail.fontSize,
          lineHeight: 18,
        },
        searchRow: {
          flexDirection: "row",
          alignItems: "center",
          gap: space.sm,
          marginHorizontal: space.md,
          marginBottom: space.sm,
          paddingHorizontal: space.md,
          minHeight: 44,
          borderRadius: radii.md,
          backgroundColor: colors.surfaceElevatedSolid,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairline,
        },
        searchInput: {
          flex: 1,
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
          paddingVertical: space.xs,
        },
        chipsRow: {
          paddingHorizontal: space.md,
          paddingBottom: space.sm,
          gap: space.xs,
          flexDirection: "row",
        },
        chip: {
          paddingHorizontal: space.md,
          paddingVertical: 7,
          borderRadius: radii.pill,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairline,
          backgroundColor: colors.surfaceElevatedSolid,
        },
        chipActive: {
          backgroundColor: colors.accent,
          borderColor: colors.accent,
        },
        chipLabel: {
          color: colors.textPrimary,
          fontSize: typography.detail.fontSize,
          fontWeight: "500",
        },
        chipLabelActive: { color: colors.sendLabel },
        inlineCard: {
          marginHorizontal: space.md,
          marginBottom: space.sm,
          padding: space.md,
          borderRadius: radii.md,
          backgroundColor: colors.surfaceElevatedSolid,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairline,
          gap: space.sm,
        },
        // A name or folder the person must change: invalid, as a field is.
        inlineCardError: { borderColor: colors.danger },
        cardHead: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: space.sm,
        },
        cardTitle: {
          flex: 1,
          color: colors.textPrimary,
          fontSize: typography.rowLabel.fontSize,
          fontWeight: "600",
        },
        cardDetail: {
          color: colors.textSecondary,
          fontSize: typography.detail.fontSize,
          lineHeight: 18,
        },
        monoPath: { color: colors.textTertiary, fontSize: typography.meta.fontSize },
        input: {
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
          paddingHorizontal: space.sm,
          paddingVertical: space.xs,
          minHeight: 40,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairline,
        },
        rowActions: { flexDirection: "row", flexWrap: "wrap", gap: space.xs },
        smallButton: {
          paddingHorizontal: space.sm,
          paddingVertical: 6,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairline,
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
        },
        smallButtonLabel: {
          color: colors.accent,
          fontSize: typography.detail.fontSize,
          fontWeight: "500",
        },
        switchRow: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: space.md,
          paddingVertical: space.sm,
          gap: space.md,
        },
        primaryBar: {
          paddingHorizontal: space.md,
          paddingTop: space.sm,
          paddingBottom: space.md,
          gap: space.sm,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.hairline,
        },
        primaryButton: {
          minHeight: 48,
          borderRadius: radii.md,
          backgroundColor: colors.accent,
          alignItems: "center",
          justifyContent: "center",
          paddingHorizontal: space.md,
        },
        primaryButtonDisabled: { opacity: 0.45 },
        primaryButtonLabel: {
          color: colors.sendLabel,
          fontSize: typography.body.fontSize,
          fontWeight: "600",
        },
        secondaryButton: {
          minHeight: 44,
          borderRadius: radii.md,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.hairline,
          alignItems: "center",
          justifyContent: "center",
          paddingHorizontal: space.md,
        },
        secondaryButtonLabel: {
          color: colors.accent,
          fontSize: typography.body.fontSize,
          fontWeight: "500",
        },
        centerState: { alignItems: "center", padding: space.lg, gap: space.sm },
      }),
    [colors],
  );
  // A notice asks nothing of the person, so it carries no amber: the warning
  // glyph in the strong ink sets it apart. A read that failed is a failure,
  // in the negative ink as on the pull-request page.
  const noticeLine = (text: string, failed = false) => (
    <View style={styles.noticeLine}>
      <Icon
        color={failed ? colors.danger : colors.textStrong}
        name={failed ? "close-circle-outline" : "warning-outline"}
        size={16}
        style={styles.noticeMark}
      />
      <Text style={[styles.noticeText, failed ? { color: colors.danger } : null]}>{text}</Text>
    </View>
  );

  if (environment.kind === "mock" || hosts.length === 0) {
    return (
      <View style={styles.fill} testID="mobile-clone-repos-screen">
        <ScreenHeader title={MOBILE_SCREEN_TITLES.cloneRepos} />
        <View style={styles.centerState}>
          <Text style={styles.cardDetail}>
            {environment.kind === "mock"
              ? "Cloning repositories onto a host is disabled in the sample workspace."
              : MOBILE_COPY.cloneReposNoHost}
          </Text>
        </View>
      </View>
    );
  }

  const hostLabel = selectedHost?.label ?? "computer";
  const hasMoreRepos = isAllProfiles ? profileCursors.length > 0 : nextCursor !== undefined;
  const defaultFolder =
    defaultDestinationId === undefined ? undefined : destinationsById.get(defaultDestinationId);
  const defaultNeedsRechoose =
    defaultDestinationId !== undefined &&
    (defaultFolder === undefined || defaultFolder.spent === true);
  const activeNamedFolders = destinations.filter((folder) => folder.spent !== true);
  const hasInvalidSubfolder = queue.some((item) => !isValidMobileSubfolderName(item.folderName));
  const hasSpentFolder = queue.some((item) => {
    const destId = item.destinationId ?? defaultDestinationId;
    if (destId === undefined) return false;
    const folder = destinationsById.get(destId);
    return folder === undefined || folder.spent === true;
  });
  const canReview =
    queue.length > 0 && collisions.size === 0 && !hasInvalidSubfolder && !hasSpentFolder;

  return (
    <ScreenBody style={styles.fill} testID="mobile-clone-repos-screen">
      <ScreenHeader
        {...(step.kind === "pick" && transport !== undefined
          ? {
              actions: [
                {
                  label: "Refresh repositories",
                  icon: "refresh-outline" as const,
                  onPress: () => {
                    pendingRefreshRef.current = true;
                    void loadProfiles(transport);
                  },
                  testID: "mobile-clone-refresh",
                },
              ],
            }
          : {})}
        title={MOBILE_SCREEN_TITLES.cloneRepos}
      />

      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        {notice === undefined ? null : (
          <View style={styles.noticeBox} testID="mobile-clone-notice">
            {noticeLine(notice)}
          </View>
        )}

        {step.kind === "pick" ? (
          <>
            {hosts.length > 1 ? (
              <ListSection title={MOBILE_COPY.cloneReposTargetHost}>
                {hosts.map((host, index) => {
                  const status = health.find((entry) => entry.hostId === host.hostId);
                  return (
                    <ListRow
                      accessory={host.hostId === selectedHostId ? "check" : "none"}
                      detail={status?.kind === "ready" ? "Ready" : (status?.detail ?? "Offline")}
                      icon="desktop-outline"
                      key={host.hostId}
                      label={host.label}
                      last={index === hosts.length - 1}
                      onPress={() => selectHost(host.hostId)}
                      testID={`mobile-clone-host-${host.hostId}`}
                    />
                  );
                })}
              </ListSection>
            ) : null}

            {profilesLoading ? (
              <View style={styles.centerState}>
                <ActivityIndicator color={colors.accent} />
                <Text style={styles.cardDetail}>Reading connected Git profiles…</Text>
              </View>
            ) : profilesError !== undefined ? (
              <View style={styles.noticeBox}>{noticeLine(profilesError, true)}</View>
            ) : (
              <>
                {readyProfiles.length > 1 || blockedProfiles.length > 0 ? (
                  <ScrollView
                    contentContainerStyle={styles.chipsRow}
                    horizontal
                    showsHorizontalScrollIndicator={false}
                  >
                    {readyProfiles.length > 1 ? (
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => {
                          setActiveProfileFilter("__all__");
                          setOwnerFilter("__all__");
                        }}
                        style={[
                          styles.chip,
                          activeProfileFilter === "__all__" ? styles.chipActive : null,
                        ]}
                      >
                        <Text
                          style={[
                            styles.chipLabel,
                            activeProfileFilter === "__all__" ? styles.chipLabelActive : null,
                          ]}
                        >
                          All profiles ({String(readyProfiles.length)})
                        </Text>
                      </Pressable>
                    ) : null}
                    {readyProfiles.map((profile) => {
                      const key = mobileProfileKey(profile);
                      const active = activeProfileFilter === key;
                      return (
                        <Pressable
                          accessibilityRole="button"
                          key={key}
                          onPress={() => {
                            setActiveProfileFilter(key);
                            setOwnerFilter("__all__");
                          }}
                          style={[styles.chip, active ? styles.chipActive : null]}
                        >
                          <Text style={[styles.chipLabel, active ? styles.chipLabelActive : null]}>
                            {mobileProfileLabel(profile)}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                ) : null}

                {blockedProfiles.length > 0 ? (
                  <View style={styles.noticeBox}>
                    {noticeLine(
                      `Unavailable profiles: ${blockedProfiles
                        .map(
                          (profile) =>
                            `${mobileProfileLabel(profile)} (${profile.remediation ?? profile.state})`,
                        )
                        .join("; ")}`,
                    )}
                  </View>
                ) : null}

                <View style={styles.searchRow}>
                  <Icon color={colors.textTertiary} name="search" size={18} />
                  <TextInput
                    autoCapitalize="none"
                    autoCorrect={false}
                    onChangeText={(text) => {
                      setSearchText(text);
                      setLinkError(undefined);
                    }}
                    placeholder="Search or paste owner/repo or URL…"
                    placeholderTextColor={colors.textTertiary}
                    returnKeyType="search"
                    style={styles.searchInput}
                    testID="mobile-clone-search"
                    value={searchText}
                  />
                  {searchText !== "" ? (
                    <Pressable
                      accessibilityLabel="Clear search"
                      accessibilityRole="button"
                      onPress={() => setSearchText("")}
                    >
                      <Icon color={colors.textTertiary} name="close" size={18} />
                    </Pressable>
                  ) : null}
                </View>

                {parsedReference !== undefined ? (
                  <ListSection>
                    <ListRow
                      icon="link-outline"
                      iconTone={colors.accent}
                      label={
                        linkBusy
                          ? "Resolving…"
                          : `Add ${parsedReference.owner}/${parsedReference.name}`
                      }
                      last
                      onPress={() => void addPastedReference()}
                      testID="mobile-clone-add-link"
                    />
                  </ListSection>
                ) : null}

                {linkError !== undefined ? (
                  <View style={styles.noticeBox}>{noticeLine(linkError, true)}</View>
                ) : null}

                {distinctOwners.length > 0 ? (
                  <ScrollView
                    contentContainerStyle={styles.chipsRow}
                    horizontal
                    showsHorizontalScrollIndicator={false}
                  >
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setOwnerFilter("__all__")}
                      style={[styles.chip, ownerFilter === "__all__" ? styles.chipActive : null]}
                    >
                      <Text
                        style={[
                          styles.chipLabel,
                          ownerFilter === "__all__" ? styles.chipLabelActive : null,
                        ]}
                      >
                        All owners
                      </Text>
                    </Pressable>
                    {distinctOwners.map((owner) => {
                      const active = ownerFilter === owner;
                      return (
                        <Pressable
                          accessibilityRole="button"
                          key={owner}
                          onPress={() => setOwnerFilter(owner)}
                          style={[styles.chip, active ? styles.chipActive : null]}
                        >
                          <Text style={[styles.chipLabel, active ? styles.chipLabelActive : null]}>
                            {owner}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                ) : null}

                {reposLoading ? (
                  <View style={styles.centerState}>
                    <ActivityIndicator color={colors.accent} />
                    <Text style={styles.cardDetail}>Loading repositories…</Text>
                  </View>
                ) : reposError !== undefined ? (
                  <View style={styles.noticeBox}>{noticeLine(reposError, true)}</View>
                ) : visibleRepos.length === 0 ? (
                  <View style={styles.centerState}>
                    <Text style={styles.cardDetail}>No repositories match.</Text>
                  </View>
                ) : (
                  <ListSection
                    {...(visibleRepos.length > 1
                      ? {
                          action: {
                            label: "Select visible",
                            onPress: selectAllVisible,
                            testID: "mobile-clone-select-visible",
                          },
                        }
                      : {})}
                    title={`Repositories on ${hostLabel}`}
                  >
                    {visibleRepos.map((row, index) => {
                      const key = mobileRepoKey(row);
                      const checked = selectedKeys.has(key);
                      const metaParts: Array<string> = [];
                      if (
                        row.accountLogin !== undefined &&
                        (isAllProfiles || readyProfiles.length > 1)
                      ) {
                        metaParts.push(
                          row.host !== undefined && row.host !== "github.com"
                            ? `${row.accountLogin} · ${row.host}`
                            : `@${row.accountLogin}`,
                        );
                      }
                      if (row.visibility !== "public") metaParts.push(row.visibility);
                      return (
                        <ListRow
                          accessory={checked ? "check" : "none"}
                          detail={metaParts.length > 0 ? metaParts.join(" · ") : undefined}
                          icon="git-branch-outline"
                          key={key}
                          label={`${row.owner}/${row.name}`}
                          last={index === visibleRepos.length - 1 && !hasMoreRepos}
                          onPress={() => toggleRepo(row)}
                          testID={`mobile-clone-repo-${row.owner}-${row.name}`}
                        />
                      );
                    })}
                    {hasMoreRepos ? (
                      <ListRow
                        label={loadingMore ? "Loading more…" : "Load more repositories"}
                        labelTone={colors.accent}
                        last
                        onPress={() => void loadMoreRepos()}
                      />
                    ) : null}
                  </ListSection>
                )}
              </>
            )}
          </>
        ) : null}

        {step.kind === "configure" ? (
          <>
            <ListSection
              footer={`Each repository clones into its own subfolder on ${hostLabel}.`}
              title="Destination folder"
            >
              <ListRow
                detail={
                  defaultFolder !== undefined && defaultFolder.spent !== true
                    ? `Selected folder on ${hostLabel}`
                    : defaultNeedsRechoose
                      ? "Previous selection was used — tap to choose again"
                      : `Host default (Repositories/<host>/<owner>/<repo>)`
                }
                icon="folder-outline"
                iconTone={colors.paletteBlue}
                label={
                  defaultFolder !== undefined && defaultFolder.spent !== true
                    ? defaultFolder.displayName
                    : defaultNeedsRechoose
                      ? "Choose folder again"
                      : "Choose destination folder on host"
                }
                last={defaultDestinationId === undefined}
                onPress={() => setFolderPickerTarget("default")}
                testID="mobile-clone-choose-default-folder"
              />
              {defaultDestinationId !== undefined ? (
                <ListRow
                  label="Use host default folder instead"
                  labelTone={colors.accent}
                  last
                  onPress={() => setDefaultDestinationId(undefined)}
                />
              ) : null}
            </ListSection>

            <ListSection title="Code Projects">
              <View style={styles.switchRow}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={styles.cardTitle}>Add as Code Projects</Text>
                  <Text style={styles.cardDetail}>
                    Turn off to clone to disk only without creating Code Projects.
                  </Text>
                </View>
                <Switch
                  onValueChange={setAddAsCodeProjects}
                  testID="mobile-clone-add-projects-switch"
                  value={addAsCodeProjects}
                />
              </View>
            </ListSection>

            {collisions.size > 0 ? (
              <View style={styles.noticeBox}>
                {noticeLine(
                  "Two or more repositories use the same subfolder name in the same target folder.",
                )}
                <Pressable
                  accessibilityRole="button"
                  onPress={() =>
                    setQueue((current) => resolveMobileCollisions(current, defaultDestinationId))
                  }
                  style={styles.smallButton}
                >
                  <Text style={styles.smallButtonLabel}>Use owner-name</Text>
                </Pressable>
              </View>
            ) : null}

            {queue.map((item) => {
              const hasCollision = collisions.has(item.key);
              const invalid = !isValidMobileSubfolderName(item.folderName);
              const itemDest =
                item.destinationId === undefined
                  ? undefined
                  : destinationsById.get(item.destinationId);
              const itemNeedsRechoose =
                (item.destinationId !== undefined &&
                  (itemDest === undefined || itemDest.spent === true)) ||
                (item.destinationId === undefined && defaultNeedsRechoose);
              const folderLabel =
                item.destinationId !== undefined
                  ? itemDest !== undefined && itemDest.spent !== true
                    ? itemDest.displayName
                    : "Choose folder again"
                  : defaultDestinationId !== undefined
                    ? defaultFolder !== undefined && defaultFolder.spent !== true
                      ? `Default (${defaultFolder.displayName})`
                      : "Choose folder again"
                    : "Host default";
              return (
                <View
                  key={item.key}
                  style={[
                    styles.inlineCard,
                    hasCollision || invalid || itemNeedsRechoose ? styles.inlineCardError : null,
                  ]}
                >
                  <View style={styles.cardHead}>
                    <Text numberOfLines={1} style={styles.cardTitle}>
                      {item.repository.owner}/{item.repository.name}
                    </Text>
                    <Pressable
                      accessibilityLabel={`Remove ${item.repository.owner}/${item.repository.name}`}
                      accessibilityRole="button"
                      onPress={() =>
                        setQueue((current) =>
                          current.filter((candidate) => candidate.key !== item.key),
                        )
                      }
                    >
                      <Icon color={colors.textTertiary} name="close" size={18} />
                    </Pressable>
                  </View>
                  <TextInput
                    accessibilityLabel={`Subfolder name for ${item.repository.owner}/${item.repository.name}`}
                    autoCapitalize="none"
                    autoCorrect={false}
                    onChangeText={(nextName) =>
                      setQueue((current) =>
                        current.map((candidate) =>
                          candidate.key === item.key
                            ? { ...candidate, folderName: nextName }
                            : candidate,
                        ),
                      )
                    }
                    placeholder={item.repository.name}
                    placeholderTextColor={colors.textTertiary}
                    style={styles.input}
                    value={item.folderName}
                  />
                  <View style={styles.rowActions}>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setFolderPickerTarget(item.key)}
                      style={styles.smallButton}
                    >
                      <Icon color={colors.accent} name="folder-outline" size={14} />
                      <Text style={styles.smallButtonLabel}>{folderLabel}</Text>
                    </Pressable>
                    {activeNamedFolders
                      .filter(
                        (folder) =>
                          folder.id !== item.destinationId && folder.id !== defaultDestinationId,
                      )
                      .slice(0, 2)
                      .map((folder) => (
                        <Pressable
                          accessibilityRole="button"
                          key={folder.id}
                          onPress={() =>
                            setQueue((current) =>
                              current.map((candidate) =>
                                candidate.key === item.key
                                  ? { ...candidate, destinationId: folder.id }
                                  : candidate,
                              ),
                            )
                          }
                          style={styles.smallButton}
                        >
                          <Text style={styles.smallButtonLabel}>Use {folder.displayName}</Text>
                        </Pressable>
                      ))}
                    {item.destinationId !== undefined ? (
                      <Pressable
                        accessibilityRole="button"
                        onPress={() =>
                          setQueue((current) =>
                            current.map((candidate) => {
                              if (candidate.key !== item.key) return candidate;
                              const { destinationId: _removed, ...rest } = candidate;
                              return rest;
                            }),
                          )
                        }
                        style={styles.smallButton}
                      >
                        <Text style={styles.smallButtonLabel}>Reset</Text>
                      </Pressable>
                    ) : null}
                  </View>
                  {invalid ? (
                    <Text style={styles.cardDetail}>
                      Use 1–100 letters, numbers, &quot;.&quot;, &quot;-&quot;, or &quot;_&quot;
                      (not .git or ending in &quot;.&quot;).
                    </Text>
                  ) : hasCollision ? (
                    <Text style={styles.cardDetail}>
                      Conflicts with another selected repository in the same folder.
                    </Text>
                  ) : itemNeedsRechoose ? (
                    <Text style={styles.cardDetail}>
                      Choose a destination folder again before continuing.
                    </Text>
                  ) : null}
                </View>
              );
            })}
          </>
        ) : null}

        {step.kind === "requesting" ? (
          <View style={styles.centerState}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.cardDetail}>
              Preparing {String(step.count)} {step.count === 1 ? "repository" : "repositories"} on{" "}
              {hostLabel}…
            </Text>
          </View>
        ) : null}

        {step.kind === "confirm" ? (
          <>
            <View style={styles.inlineCard}>
              <Text style={styles.cardTitle}>Clone plan on {hostLabel}</Text>
              <Text style={styles.cardDetail}>
                {addAsCodeProjects
                  ? "Verified checkouts will also be added as Code Projects."
                  : "Repositories will clone to disk only (no Code Projects)."}
              </Text>
            </View>
            {step.entries.map((entry) => (
              <View key={entry.item.key} style={styles.inlineCard}>
                <View style={styles.cardHead}>
                  <Text style={styles.cardTitle}>
                    {entry.item.repository.owner}/{entry.item.repository.name}
                  </Text>
                  <Text style={styles.cardDetail}>
                    {entry.kind === "ready"
                      ? entry.operation.mode === "attach-existing"
                        ? "Attach existing"
                        : "Clone"
                      : "Skipped"}
                  </Text>
                </View>
                {entry.kind === "ready" ? (
                  <Text style={styles.monoPath}>{entry.operation.destination.destinationPath}</Text>
                ) : (
                  <Text style={styles.cardDetail}>
                    {entry.remediation ?? REFUSAL_MESSAGES[entry.reason]}
                  </Text>
                )}
              </View>
            ))}
          </>
        ) : null}

        {step.kind === "running" ? (
          <>
            {step.entries.map((entry) => (
              <View key={entry.operation.requestId} style={styles.inlineCard}>
                <View style={styles.cardHead}>
                  <Text style={styles.cardTitle}>
                    {entry.operation.repository.owner}/{entry.operation.repository.name}
                  </Text>
                  <Text style={styles.cardDetail}>
                    {formatMobileCloneStatus(entry.status, addAsCodeProjects)}
                  </Text>
                </View>
                <Text style={styles.monoPath}>{entry.operation.destination.destinationPath}</Text>
                {entry.status.kind === "queued" || entry.status.kind === "running" ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      cancelledIdsRef.current.add(entry.operation.requestId);
                      if (entry.status.kind === "queued") {
                        updateRunEntry(entry.operation.requestId, (current) => ({
                          ...current,
                          status: { kind: "cancelled" },
                        }));
                      }
                      if (transport !== undefined) {
                        void executeMobileGithubClone(transport, {
                          kind: "cancel-clone",
                          requestId: entry.operation.requestId,
                        });
                      }
                    }}
                    style={styles.smallButton}
                  >
                    <Text style={styles.smallButtonLabel}>Cancel</Text>
                  </Pressable>
                ) : null}
                {entry.status.kind === "project-failed" && transport !== undefined ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() =>
                      void bindProjectForEntry(
                        transport,
                        entry.operation.requestId,
                        entry.item.folderName.trim() || entry.operation.repository.name,
                        entry.status.kind === "project-failed" ? entry.status.receiptId : "",
                      )
                    }
                    style={styles.smallButton}
                  >
                    <Text style={styles.smallButtonLabel}>Retry Project creation</Text>
                  </Pressable>
                ) : null}
              </View>
            ))}
          </>
        ) : null}
      </ScrollView>

      {step.kind === "pick" && queue.length > 0 ? (
        <View style={styles.primaryBar}>
          <Pressable
            accessibilityRole="button"
            onPress={() => setStep({ kind: "configure" })}
            style={styles.primaryButton}
            testID="mobile-clone-configure-button"
          >
            <Text style={styles.primaryButtonLabel}>
              Configure destinations ({String(queue.length)})
            </Text>
          </Pressable>
        </View>
      ) : null}

      {step.kind === "configure" ? (
        <View style={styles.primaryBar}>
          <Pressable
            accessibilityRole="button"
            disabled={!canReview}
            onPress={() => void requestBatchPlan()}
            style={[styles.primaryButton, !canReview ? styles.primaryButtonDisabled : null]}
            testID="mobile-clone-review-button"
          >
            <Text style={styles.primaryButtonLabel}>
              Review clone plan ({String(queue.length)})
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => setStep({ kind: "pick" })}
            style={styles.secondaryButton}
          >
            <Text style={styles.secondaryButtonLabel}>Back to repositories</Text>
          </Pressable>
        </View>
      ) : null}

      {step.kind === "confirm" ? (
        <View style={styles.primaryBar}>
          <Pressable
            accessibilityRole="button"
            disabled={!step.entries.some((entry) => entry.kind === "ready")}
            onPress={() => void runBatchClones(step.entries)}
            style={[
              styles.primaryButton,
              !step.entries.some((entry) => entry.kind === "ready")
                ? styles.primaryButtonDisabled
                : null,
            ]}
            testID="mobile-clone-confirm-button"
          >
            <Text style={styles.primaryButtonLabel}>
              Clone {String(step.entries.filter((entry) => entry.kind === "ready").length)}{" "}
              {step.entries.filter((entry) => entry.kind === "ready").length === 1
                ? "repository"
                : "repositories"}{" "}
              on {hostLabel}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => backFromConfirm(step.entries)}
            style={styles.secondaryButton}
          >
            <Text style={styles.secondaryButtonLabel}>Back</Text>
          </Pressable>
        </View>
      ) : null}

      {step.kind === "running" ? (
        <View style={styles.primaryBar}>
          {step.entries.some(
            (entry) =>
              entry.status.kind === "queued" ||
              entry.status.kind === "running" ||
              entry.status.kind === "creating-project",
          ) ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                cancelRemainingRef.current = true;
                for (const entry of step.entries) {
                  if (entry.status.kind === "queued" || entry.status.kind === "running") {
                    cancelledIdsRef.current.add(entry.operation.requestId);
                    if (entry.status.kind === "queued") {
                      updateRunEntry(entry.operation.requestId, (current) => ({
                        ...current,
                        status: { kind: "cancelled" },
                      }));
                    }
                    if (transport !== undefined) {
                      void executeMobileGithubClone(transport, {
                        kind: "cancel-clone",
                        requestId: entry.operation.requestId,
                      });
                    }
                  }
                }
              }}
              style={styles.secondaryButton}
            >
              <Text style={styles.secondaryButtonLabel}>Cancel remaining</Text>
            </Pressable>
          ) : (
            <>
              <Pressable
                accessibilityRole="button"
                onPress={props.onDone}
                style={styles.primaryButton}
                testID="mobile-clone-done-button"
              >
                <Text style={styles.primaryButtonLabel}>Done</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setQueue([]);
                  setStep({ kind: "pick" });
                }}
                style={styles.secondaryButton}
              >
                <Text style={styles.secondaryButtonLabel}>Clone more</Text>
              </Pressable>
            </>
          )}
        </View>
      ) : null}

      {transport === undefined ? null : (
        <HostFolderBrowserSheet
          hostLabel={hostLabel}
          onClose={() => setFolderPickerTarget(undefined)}
          onSelected={onFolderSelected}
          transport={transport}
          visible={folderPickerTarget !== undefined}
        />
      )}
    </ScreenBody>
  );
}

function HostFolderBrowserSheet(props: {
  readonly visible: boolean;
  readonly hostLabel: string;
  readonly transport: MobileRemoteTransport;
  readonly onSelected: (choice: {
    readonly receiptId: string;
    readonly displayName: string;
  }) => void;
  readonly onClose: () => void;
}) {
  const { colors } = useTheme();
  const [loading, setLoading] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [error, setError] = useState<string>();
  const [result, setResult] = useState<FolderBrowseResult>();
  const aliveRef = useRef(true);
  const genRef = useRef(0);
  const lastParentIdRef = useRef<FolderCandidateId | undefined>(undefined);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const load = useCallback(
    async (parentCandidateId?: FolderCandidateId) => {
      const generation = ++genRef.current;
      lastParentIdRef.current = parentCandidateId;
      setLoading(true);
      setError(undefined);
      const outcome = await browseMobileFolders(props.transport, {
        hostId: LOCAL_HOST_ID,
        mode: "code",
        ...(parentCandidateId === undefined ? {} : { parentCandidateId }),
      });
      if (!aliveRef.current || generation !== genRef.current) return;
      setLoading(false);
      if (outcome.status !== "ready") {
        setError(outcome.message);
        return;
      }
      setResult(outcome.value);
    },
    [props.transport],
  );

  useEffect(() => {
    genRef.current += 1;
    lastParentIdRef.current = undefined;
    setResult(undefined);
    setError(undefined);
    setLoading(false);
    setSelecting(false);
    if (props.visible) void load();
  }, [load, props.visible]);

  const choose = async (candidate: FolderCandidate) => {
    if (!candidate.isSelectable || selecting || loading) return;
    const generation = genRef.current;
    setSelecting(true);
    setError(undefined);
    const outcome = await selectMobileFolder(props.transport, {
      hostId: LOCAL_HOST_ID,
      mode: "code",
      candidateId: candidate.candidateId,
    });
    if (!aliveRef.current || generation !== genRef.current) return;
    setSelecting(false);
    if (outcome.status !== "ready") {
      setError(outcome.message);
      return;
    }
    props.onSelected({
      receiptId: outcome.value.receiptId,
      displayName: outcome.value.displayName,
    });
  };

  return (
    <BottomSheet
      dismissible={!selecting}
      onClose={props.onClose}
      size="full"
      testID="mobile-clone-folder-sheet"
      title={`Choose folder on ${props.hostLabel}`}
      visible={props.visible}
    >
      <ScrollView contentContainerStyle={{ paddingBottom: space.xl }}>
        {result !== undefined && result.breadcrumbs.length > 0 ? (
          <ScrollView
            contentContainerStyle={{
              flexDirection: "row",
              gap: space.xs,
              paddingHorizontal: space.md,
              paddingBottom: space.sm,
            }}
            horizontal
            showsHorizontalScrollIndicator={false}
          >
            {result.breadcrumbs.map((crumb, index) => (
              <Pressable
                accessibilityRole="button"
                disabled={crumb.candidateId === undefined || loading || selecting}
                key={`${crumb.candidateId ?? "current"}-${String(index)}`}
                onPress={() => {
                  if (crumb.candidateId !== undefined) void load(crumb.candidateId);
                }}
                style={{
                  paddingHorizontal: space.sm,
                  paddingVertical: 6,
                  borderRadius: radii.sm,
                  backgroundColor: colors.surfaceElevatedSolid,
                }}
              >
                <Text
                  style={{
                    color: crumb.candidateId === undefined ? colors.textPrimary : colors.accent,
                    fontSize: typography.detail.fontSize,
                    fontWeight: crumb.candidateId === undefined ? "600" : "500",
                  }}
                >
                  {crumb.label}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        ) : null}

        {error !== undefined ? (
          <View style={{ paddingHorizontal: space.md, paddingBottom: space.sm, gap: space.xs }}>
            <Text style={{ color: colors.danger, fontSize: typography.detail.fontSize }}>
              {error}
            </Text>
            <Pressable
              accessibilityRole="button"
              disabled={loading || selecting}
              onPress={() => void load(lastParentIdRef.current)}
              style={{
                alignSelf: "flex-start",
                paddingHorizontal: space.sm,
                paddingVertical: 6,
                borderRadius: radii.sm,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: colors.hairline,
              }}
            >
              <Text
                style={{
                  color: colors.accent,
                  fontSize: typography.detail.fontSize,
                  fontWeight: "500",
                }}
              >
                Retry
              </Text>
            </Pressable>
          </View>
        ) : null}

        {loading ? (
          <View style={{ alignItems: "center", padding: space.lg }}>
            <ActivityIndicator color={colors.accent} />
          </View>
        ) : result !== undefined && result.candidates.length === 0 ? (
          <View style={{ alignItems: "center", padding: space.lg }}>
            <Text style={{ color: colors.textSecondary, fontSize: typography.detail.fontSize }}>
              No subfolders here.
            </Text>
          </View>
        ) : result !== undefined ? (
          <ListSection footer="Tap a folder to open it, or tap Select to clone repositories into it.">
            {result.candidates.map((candidate, index) => (
              <View
                key={candidate.candidateId}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  paddingHorizontal: space.md,
                  minHeight: 48,
                  borderBottomWidth:
                    index === result.candidates.length - 1 ? 0 : StyleSheet.hairlineWidth,
                  borderBottomColor: colors.hairline,
                  gap: space.sm,
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  disabled={loading || selecting}
                  onPress={() => void load(candidate.candidateId)}
                  style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: space.sm }}
                >
                  <Icon
                    color={colors.textSecondary}
                    name={candidate.isGitRepository ? "git-branch-outline" : "folder-outline"}
                    size={18}
                  />
                  <Text
                    numberOfLines={1}
                    style={{
                      flex: 1,
                      color: colors.textPrimary,
                      fontSize: typography.rowLabel.fontSize,
                    }}
                  >
                    {candidate.displayName}
                  </Text>
                </Pressable>
                {candidate.isSelectable ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={selecting}
                    onPress={() => void choose(candidate)}
                    style={{
                      paddingHorizontal: space.sm,
                      paddingVertical: 6,
                      borderRadius: radii.sm,
                      backgroundColor: colors.accent,
                    }}
                  >
                    <Text
                      style={{
                        color: colors.sendLabel,
                        fontSize: typography.detail.fontSize,
                        fontWeight: "600",
                      }}
                    >
                      Select
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ))}
          </ListSection>
        ) : null}
      </ScrollView>
    </BottomSheet>
  );
}

function generateId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
