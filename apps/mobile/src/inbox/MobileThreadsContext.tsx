import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTES, THREAD_ROUTE } from "@octant/contracts/thread-protocol";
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
import { AppState } from "react-native";
import {
  askRemoteSessionStanding,
  createMachineChangeClient,
  createMobileProductFetch,
  createThreadReadOutbox,
  fetchMobileCheckoutProjects,
  fetchMobileProviderCatalog,
  fetchMobileServerProjects,
  fetchMobileFolderProjects,
  listAllHostsMobileInbox,
  MOBILE_LIST_READ_TIMEOUT_MS,
  MOBILE_PRODUCT_BASE_URL,
  MobileInboxFailure,
  normalizeMobileProviderDirectory,
  readMobileHostInbox,
  readMobileThreadPage,
  readMobileUntracedThreads,
  readMobileGoneThreads,
  type MobileUntracedThreadsRead,
  postMobileThreadReadPositions,
  sortMobileInboxRows,
  type MobileHostRead,
  type MobileInboxHostFailure,
  type MobileInboxRow,
  type MobileRemoteTransport,
  type MobileProviderDirectoryEntry,
  type ThreadReadOutbox,
  type RemoteSessionStanding,
} from "@octant/client-runtime";
import type { ProjectAction, ProjectOrigin } from "@octant/contracts";
import type { ProjectMarkLook } from "@octant/domain/project-mark-policy";
import type { ServerProjectCloudMachine } from "@octant/contracts/server-projects";
import { createExpoSecureStringStorage } from "../hosts/expoSecureStorage";
import { sealedFile } from "../outbox/sealedFile";
import { createSealedText } from "../outbox/sealedText";
import { createReviewDrafts, type ReviewDrafts } from "../pulls/reviewDrafts";
import { useMobileSession } from "../session/MobileSessionContext";
import { useModelPreferences } from "./useModelPreferences";
import { useComposerInserts } from "./useComposerInserts";
import { createKeptDraftsStore } from "./keptDraftsStore";
import { RecentThreadViews } from "./thread/recentThreadViews";
import { KeptPagesStore, UNTRACED_FRESH_MS } from "./keptPagesStore";
import type { KeptPages } from "./keptPages";
import { keptThreadsText, restoreKeptThreads, type KeptPairing } from "./keptThreads";
import {
  forgetHosts,
  isUnread,
  listedThreadsByHostMode,
  markRead,
  markUnread,
  parseReadCursors,
  pruneReadCursors,
  seedRead,
} from "./readCursors";
import { keepReadCursors, loadReadCursors } from "./readCursorFile";
import { createThreadDrafts, liveThreadDrafts, type ThreadDrafts } from "./threadDrafts";
import {
  createHostChangeCoalescer,
  followHostChanges,
  mergeHostChanges,
  type FeedPosition,
  type HostChange,
} from "./hostChangeFollower";
import { HostNoticeBoard, HostNoticesContext } from "../runtime/hostNotices";
import { createRequestGuard, type RequestGuard } from "./requestGuard";
import { rowNamesProvider } from "./threadRowPresentation";
import { threadRowKey as rowKey } from "./threadArrangement";
import type { ThreadChangeNotice } from "./threadChanges";
import { reuseRows, visibleThreadRows } from "./threadRowReuse";
import { createReadingPositions, type ReadingPositions } from "./thread/readingPositions";
import { useAwayRecap, type RecapItem, type VisitBriefing } from "./useAwayRecap";
import { t } from "../language/translate";

export interface MobileProjectRecord {
  readonly hostId: string;
  readonly projectId: string;
  readonly name: string;
  readonly mode?: FolderBoundRoute;
  readonly version?: number;
  readonly origin?: ProjectOrigin;
  readonly mark?: ProjectMarkLook;
  readonly actions?: ReadonlyArray<ProjectAction>;
  readonly developerToolsEnabled?: boolean;
  readonly onServer?: true;
  readonly cloudMachine?: ServerProjectCloudMachine;
}

/**
 * The threads of every paired computer, read once for every place. Home's
 * counts, Threads and Inbox show the same rows, so a number and the list it
 * opens cannot come from two reads that disagree.
 */
export interface MobileThreads extends MobileThreadActions {
  readonly rows: ReadonlyArray<MobileInboxRow>;
  /** Last successful read time on each current pairing with a complete list. */
  readonly currentLists: ReadonlyMap<MobileRemoteTransport, number>;
  /** False while the list kept from the last run is still being read. */
  readonly keptListRead: boolean;
  readonly recap: ReadonlyArray<RecapItem>;
  readonly briefing: VisitBriefing;
  readonly dismissRecap: () => void;
  readonly failures: ReadonlyArray<MobileInboxHostFailure>;
  readonly error: string | undefined;
  readonly loading: boolean;
  /** The person has this thread open, or (with none) has left it. */
  readonly reading: (row: MobileInboxRow | undefined) => void;
  /** The last result, with Undo when available. */
  readonly threadNotice: ThreadChangeNotice | undefined;
  readonly clearThreadNotice: () => void;
  /**
   * The transcript and pull request pages last read, sealed on the phone so
   * they can be read while a computer is out of reach. Absent for the demo.
   */
  readonly keptPages: KeptPages | undefined;
  /** Last views left in this unlocked session, absent for the demo. */
  readonly recentViews: RecentThreadViews | undefined;
  /** What was being written in a thread, sealed on the phone through restarts. */
  readonly drafts: ThreadDrafts;
  readonly reviewDrafts: ReviewDrafts;
  readonly readingPositions: ReadingPositions;
  readonly modelPreferences: ReturnType<typeof useModelPreferences>;
  readonly composerInserts: ReturnType<typeof useComposerInserts>;
  /** Non-scratch Projects the paired computers name, for Project pickers and filters. */
  readonly projects: ReadonlyArray<MobileProjectRecord>;
  /** Number of settled threads still available on each computer. */
  readonly olderSettledByHost: ReadonlyMap<string, number>;
}

/**
 * What a thread row needs from the list that does not change when the rows,
 * the loading flag or the read cursors do. A row that read the whole list's
 * value was drawn again by every refresh, whatever it showed.
 */
export interface MobileThreadActions {
  /** A pull: reads every computer's threads and Projects, whatever was read last. */
  readonly refresh: () => Promise<void>;
  /**
   * What returning to a list does: reads, unless the last read is under ten
   * seconds old. The thread just left is marked read either way.
   */
  readonly refreshIfStale: () => Promise<void>;
  /** A notification should not wait for unrelated sleeping computers. */
  readonly refreshComputer: (hostId: string) => Promise<void>;
  /** One result for the whole action, shared by the thread lists. */
  readonly showThreadNotice: (change: ThreadChangeNotice) => void;
  /** Reads advance through the computer’s outbox. Unread stays on this phone. */
  readonly setRead: (row: MobileInboxRow, read: boolean) => void;
  readonly transportFor: (hostId: string) => MobileRemoteTransport | undefined;
  readonly hostLabel: (hostId: string) => string;
  readonly projectName: (row: MobileInboxRow) => string | undefined;
  /** Whether a thread lives on a host-created scratch folder (grouped under No Project). */
  readonly isScratchProject: (row: MobileInboxRow) => boolean;
  /** Metadata (saved actions, origin, version) for one Project, including scratch folders. */
  readonly projectFor: (hostId: string, projectId: string) => MobileProjectRecord | undefined;
  /**
   * Who answers a thread, for its row's mark: unknown until its computer's
   * directory is read, and never while the person's computers offer only one
   * provider (`rowNamesProvider`).
   */
  readonly provider: (
    row: MobileInboxRow,
  ) => Pick<MobileProviderDirectoryEntry, "displayName" | "driverKind"> | undefined;
  /**
   * What a computer last said this phone's session may do there, kept with
   * the list: while it cannot be reached, it tells whether a message may wait.
   */
  readonly lastStanding: (hostId: string) => RemoteSessionStanding | undefined;
  readonly noteStanding: (hostId: string, standing: RemoteSessionStanding) => void;
  /** Older lists omit the restriction even when the thread itself carries it. */
  readonly noteToolsOff: (hostId: string, threadId: string) => void;
  readonly knownToolsOff: (hostId: string, threadId: string) => boolean;
  /**
   * A list or thread is in front: follow the change feed of every computer
   * whose session acts as the person until the returned function is called.
   */
  readonly follow: () => () => void;
  /** Loads one page per computer in the current view. */
  readonly loadOlderSettled: (hostIds?: ReadonlySet<string>) => Promise<void>;
}

/** A focus within this long of the last read finds the list as fresh as a read would. */
const FOCUS_REFRESH_AFTER_MS = 10_000;

// In memory, through the app's lock: the rows each computer last answered.
let lastRows: ReadonlyArray<MobileInboxRow> = [];
let lastProjects: ReadonlyArray<MobileProjectRecord> = [];
let lastStandings: ReadonlyMap<string, RemoteSessionStanding> = new Map();
let lastToolsOff: ReadonlyMap<string, ReadonlySet<string>> = new Map();
// What was said of one pairing says nothing of the next with the same computer.
const pairingKey = (host: KeptPairing) => `${host.hostId}:${host.hostKeyFingerprint}:${host.keyId}`;
// The pairing each computer's rows and Project names were read under, through
// the lock: when it changes, they are another pairing's and go.
const liveReadUnder = new Map<string, string>();
// And sealed on the phone, so after a restart a message can still be written
// to a thread whose computer cannot be reached.
let keptThreads: ReturnType<typeof createSealedText> | undefined;
/** Where the phone keeps its thread list, sealed under its own key. */
export const sealedThreads = () =>
  (keptThreads ??= createSealedText({
    crypto: globalThis.crypto,
    file: sealedFile("threads.v1.sealed"),
    keyName: "octant.threads.key.v1",
    storage: createExpoSecureStringStorage(),
  }));
let keptPositions: ReadingPositions | undefined;
const liveReadingPositions = () =>
  (keptPositions ??= createReadingPositions(
    50,
    createSealedText({
      crypto: globalThis.crypto,
      file: sealedFile("reading-positions.v1.sealed"),
      keyName: "octant.reading-positions.key.v1",
      storage: createExpoSecureStringStorage(),
    }),
  ));
let keptReviews: ReviewDrafts | undefined;
const liveReviewDrafts = () =>
  (keptReviews ??= createReviewDrafts(
    createSealedText({
      crypto: globalThis.crypto,
      file: sealedFile("pull-request-reviews.v1.sealed"),
      keyName: "octant.pull-request-reviews.key.v1",
      storage: createExpoSecureStringStorage(),
    }),
  ));
// Unsent drafts, sealed under a key of their own and bound to the pairing.
let keptDrafts: ReturnType<typeof createKeptDraftsStore> | undefined;
const liveKeptDrafts = () =>
  (keptDrafts ??= createKeptDraftsStore({
    sealed: createSealedText({
      crypto: globalThis.crypto,
      file: sealedFile("drafts.v1.sealed"),
      keyName: "octant.drafts.key.v1",
      storage: createExpoSecureStringStorage(),
    }),
    drafts: liveThreadDrafts,
    untraced: readUntraced,
  }));
/** Never replace a sealed draft that has not been read yet. */
export function mobileDraftsReady() {
  return liveKeptDrafts().ready();
}

// Pages last read, each sealed in a slot under a key of its own, which is
// deleted with the page. The slots lie in the app's cache, which the system
// may clear, and the index lists them.
let keptPages: KeptPagesStore | undefined;
// The transports now, for the store to ask a computer which threads leave no trace.
let transportsNow: ReadonlyArray<MobileRemoteTransport> = [];
// The unlocked provider listens to the same answer as the sealed stores.
// A read begun before lock cannot speak for the next session.
let onUntraced: ((hostId: string, answer: MobileUntracedThreadsRead) => void) | undefined;
const readUntraced = async (hostId: string): Promise<MobileUntracedThreadsRead> => {
  const transport = transportsNow.find((entry) => entry.hostId === hostId);
  const listener = onUntraced;
  const pairing = liveReadUnder.get(hostId);
  if (transport === undefined) {
    listener?.(hostId, { status: "unavailable" });
    return { status: "unavailable" };
  }
  const answer = await readMobileUntracedThreads(transport);
  if (!transportsNow.includes(transport)) return { status: "unavailable" };
  if (listener === onUntraced && liveReadUnder.get(hostId) === pairing) listener?.(hostId, answer);
  keptPositions?.noteUntraced(hostId, answer);
  return answer;
};
const liveKeptPages = () =>
  (keptPages ??= new KeptPagesStore({
    index: createSealedText({
      crypto: globalThis.crypto,
      file: sealedFile("pages.v1.sealed"),
      keyName: "octant.pages.key.v1",
      storage: createExpoSecureStringStorage(),
    }),
    slot: (kind, slot) =>
      createSealedText({
        crypto: globalThis.crypto,
        file: sealedFile(`page-${kind}-${String(slot)}.v1.sealed`, "cache"),
        keyName: `octant.pages.${kind}.${String(slot)}.key.v1`,
        storage: createExpoSecureStringStorage(),
      }),
    untraced: readUntraced,
    now: Date.now,
  }));
// A thread asked about before was older, not gone, or its computer did not
// answer. Asking again sooner would read a whole Work or Code list each time.
const GONE_ASKED_AGAIN_MS = 10 * 60_000;
const goneAskedAt = new Map<string, number>();
/**
 * Drops the drafts of threads deleted or purged elsewhere. The list is bounded,
 * so a thread that left it may only be older: its computer is asked.
 */
async function forgetGoneDrafts(
  transport: MobileRemoteTransport,
  rows: ReadonlyArray<MobileInboxRow>,
  covers: (mode: string) => boolean = () => true,
): Promise<void> {
  await liveKeptDrafts().restored;
  const listed = new Set(
    rows
      .filter((row) => row.hostId === transport.hostId)
      .map((row) => `${row.mode}:${row.threadId}`),
  );
  const marker = `:${transport.hostId}:`;
  const asked = liveThreadDrafts.entries().flatMap(({ thread }) => {
    const at = thread.indexOf(marker);
    // The New thread page's key names no mode and no thread.
    const [mode, threadId] = at < 0 ? [] : thread.slice(at + marker.length).split(":");
    if (
      mode !== THREAD_ROUTE.text &&
      mode !== THREAD_ROUTE.folder &&
      mode !== THREAD_ROUTE.checkout
    )
      return [];
    if (threadId === undefined || !covers(mode) || listed.has(`${mode}:${threadId}`)) return [];
    if (Date.now() - (goneAskedAt.get(thread) ?? -GONE_ASKED_AGAIN_MS) < GONE_ASKED_AGAIN_MS)
      return [];
    goneAskedAt.set(thread, Date.now());
    return [{ thread, mode, threadId } as const];
  });
  if (asked.length === 0) return;
  const gone = await readMobileGoneThreads(transport, asked);
  const dropped = new Set(
    asked
      .filter((entry) => gone.has(`${entry.mode}:${entry.threadId}`))
      .map((entry) => entry.thread),
  );
  if (dropped.size > 0) liveThreadDrafts.keepOnly((thread) => !dropped.has(thread));
}
// What the sealed list was last read or written as, this run: undefined while
// it has not been read yet.
const KEPT_READ_AGAIN_MS = 5_000;
let lastKept: { readonly text: string | undefined } | undefined;

/** What one computer holds back of its settled threads, and what was loaded of it. */
interface OlderSettled {
  /** Where the computer's own list held its settled threads back: a new one means the shelf moved. */
  readonly before: string;
  /** Where the next page resumes; absent once the last was read. */
  readonly cursor: string | undefined;
  readonly total: number;
  readonly rows: ReadonlyArray<MobileInboxRow>;
}

/** A computer that is out of reach but did not turn this phone away has not answered. */
const answeredBy = (failure: MobileInboxHostFailure | undefined) =>
  failure === undefined || failure.category === "rejected";

/** What was read now, and the rows of the computers that did not answer. */
function withUnreached(
  read: ReadonlyArray<MobileInboxRow>,
  earlier: ReadonlyArray<MobileInboxRow>,
  answered: ReadonlySet<string>,
): ReadonlyArray<MobileInboxRow> {
  const listed = new Set(read.map(rowKey));
  const missing = earlier.filter((row) => !answered.has(row.hostId) && !listed.has(rowKey(row)));
  return missing.length === 0 ? read : sortMobileInboxRows([...read, ...missing]);
}

const Context = createContext<MobileThreads | undefined>(undefined);
const ActionsContext = createContext<MobileThreadActions | undefined>(undefined);

/** For a row: the list's actions and lookups, which a refresh does not change. */
export function useMobileThreadActions(): MobileThreadActions {
  const value = useContext(ActionsContext);
  if (value === undefined) throw new Error("Threads are read inside MobileThreadsProvider.");
  return value;
}

export function useMobileThreads(): MobileThreads {
  const value = useContext(Context);
  if (value === undefined) throw new Error("Threads are read inside MobileThreadsProvider.");
  return value;
}

export function MobileThreadsProvider(props: { readonly children: ReactNode }) {
  const { transports, hosts, hostsLoaded, hostsError, health, environment } = useMobileSession();
  const {
    items: recap,
    briefing,
    dismiss: dismissRecap,
    note: noteRecap,
    beginVisit,
  } = useAwayRecap();
  // Sample threads are read and forgotten with the demo.
  const keeps = environment.kind === "live";
  const [recentViews] = useState(() => (keeps ? new RecentThreadViews() : undefined));
  const untracedAskedAt = useRef(new Map<string, number>()).current;
  useEffect(() => {
    if (recentViews === undefined) return;
    onUntraced = (hostId, answer) => recentViews.noteUntraced(hostId, answer);
    return () => {
      onUntraced = undefined;
      recentViews.setPairings(undefined);
    };
  }, [recentViews]);
  const [reviewDrafts] = useState(() => (keeps ? liveReviewDrafts() : createReviewDrafts()));
  const [readingPositions] = useState(() =>
    keeps ? liveReadingPositions() : createReadingPositions(),
  );
  useEffect(() => {
    transportsNow = transports;
  }, [transports]);
  const [held, setHeld] = useState<ReadonlyArray<MobileInboxRow>>(() => (keeps ? lastRows : []));
  // Every change goes through the rows already held, so a thread that has not
  // moved keeps its object and nothing downstream redraws or rewrites for it.
  const setRows = useCallback(
    (change: (current: ReadonlyArray<MobileInboxRow>) => ReadonlyArray<MobileInboxRow>) =>
      setHeld((current) => reuseRows(current, change(current))),
    [],
  );
  useEffect(() => {
    if (keeps) lastRows = held;
  }, [held, keeps]);
  const [projects, setProjects] = useState<ReadonlyArray<MobileProjectRecord>>(() =>
    keeps ? lastProjects : [],
  );
  // Projects change rarely, so they are read when the computers change and on a
  // pull, not after every list read.
  const [projectsEpoch, setProjectsEpoch] = useState(0);
  useEffect(() => {
    if (keeps) lastProjects = projects;
  }, [keeps, projects]);
  // By pairing.
  const [standings, setStandings] = useState(() =>
    keeps ? lastStandings : new Map<string, RemoteSessionStanding>(),
  );
  useEffect(() => {
    if (keeps) lastStandings = standings;
  }, [keeps, standings]);
  // Tools off is fixed at creation. A flagless list cannot undo a confirmed
  // read, even when a search hit or an archived thread is outside that list.
  const [toolsOff, setToolsOff] = useState(() =>
    keeps ? lastToolsOff : new Map<string, ReadonlySet<string>>(),
  );
  useEffect(() => {
    if (keeps) lastToolsOff = toolsOff;
  }, [keeps, toolsOff]);
  const knownToolsOff = useMemo(() => {
    const byHost = new Map(hosts.map((host) => [host.hostId, toolsOff.get(pairingKey(host))]));
    return (hostId: string, threadId: string) => byHost.get(hostId)?.has(threadId) === true;
  }, [hosts, toolsOff]);
  // The computers whose last standing says this phone acts as their person:
  // only these are followed.
  const personHosts = useMemo(
    () =>
      new Set(
        hosts
          .filter((host) => standings.get(pairingKey(host))?.actsAsHostPerson === true)
          .map((host) => host.hostId),
      ),
    [hosts, standings],
  );
  // The computers read through the bounded thread list: each one that has not
  // said this phone is narrower. One that has not said yet is asked for its
  // list, and one that refuses it or lacks it is read through the mode
  // bootstraps from then on. Waiting for the answer read every mode's
  // bootstrap at each launch, so Settled held every thread and offered no
  // Show older settled until something read the list again.
  const threadListHosts = useMemo(
    () =>
      new Set(
        hosts
          .filter((host) => standings.get(pairingKey(host))?.actsAsHostPerson !== false)
          .map((host) => host.hostId),
      ),
    [hosts, standings],
  );
  const threadListHostsNow = useRef(threadListHosts);
  useEffect(() => {
    threadListHostsNow.current = threadListHosts;
  }, [threadListHosts]);
  const [currentLists, setCurrentLists] = useState<ReadonlyMap<MobileRemoteTransport, number>>(
    new Map(),
  );
  const noteList = useCallback(
    (hostId: string, complete: boolean, partial = false) => {
      const transport = transports.find((t) => t.hostId === hostId);
      if (transport === undefined) return;
      const readAt = Date.now();
      setCurrentLists((before) => {
        if ((!complete || partial) && !before.has(transport)) return before;
        const next = new Map(before);
        if (complete) next.set(transport, readAt);
        else next.delete(transport);
        return next;
      });
    },
    [transports],
  );
  useEffect(() => {
    setCurrentLists((before) => new Map([...before].filter(([t]) => transports.includes(t))));
  }, [transports]);
  const [failures, setFailures] = useState<ReadonlyArray<MobileInboxHostFailure>>([]);
  const [error, setError] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const requestGuard = useRef(createRequestGuard()).current;
  const hostGuards = useRef(new Map<string, RequestGuard>());
  // Computers that answered since this opened: what they said outranks what was kept.
  const answeredHosts = useRef(new Set<string>());
  const answeredProjects = useRef(new Set<string>());
  const readUnder = useRef(keeps ? liveReadUnder : new Map<string, string>()).current;
  const pairingChanged = useCallback(
    (host: KeptPairing) => {
      const before = readUnder.get(host.hostId);
      return before !== undefined && before !== pairingKey(host);
    },
    [readUnder],
  );
  // A list can be the only place the phone learns this before a refresh.
  // Capture the pairing when accepting the rows, even for a hidden Chat.
  const noteListedToolsOff = useCallback(
    (rows: ReadonlyArray<MobileInboxRow>) => {
      const chats = rows.filter((row) => row.mode === THREAD_ROUTE.text && row.toolsOff === true);
      if (chats.length === 0) return;
      const pairs = new Map(readUnder);
      setToolsOff((current) => {
        const changed = new Map<string, Set<string>>();
        for (const { hostId, threadId } of chats) {
          const key = pairs.get(hostId);
          if (key === undefined || current.get(key)?.has(threadId)) continue;
          const ids = changed.get(key) ?? new Set(current.get(key));
          changed.set(key, ids.add(threadId));
        }
        return changed.size === 0 ? current : new Map([...current, ...changed]);
      });
    },
    [readUnder],
  );
  // Settled threads a computer holds back, and the pages read on request. Held
  // in memory only: the sealed list keeps the newest read, never an older page.
  const [older, setOlder] = useState<ReadonlyMap<string, OlderSettled>>(new Map());
  const olderNow = useRef(older);
  useEffect(() => {
    olderNow.current = older;
    for (const entry of older.values()) noteListedToolsOff(entry.rows);
  }, [noteListedToolsOff, older]);
  const noteOlder = useCallback((answer: MobileHostRead) => {
    // A narrowed read counts only its own modes' settled threads.
    if (answer.modes !== "all") return;
    setOlder((current) => {
      const offered = answer.olderSettled;
      const before = current.get(answer.hostId);
      if (offered === undefined) {
        if (before === undefined) return current;
        return new Map([...current].filter(([hostId]) => hostId !== answer.hostId));
      }
      // A thread can enter or leave an older page without moving its first boundary.
      if (before?.before === offered.before && before.total === offered.count) return current;
      return new Map([
        ...current,
        [
          answer.hostId,
          { before: offered.before, cursor: offered.before, total: offered.count, rows: [] },
        ],
      ]);
    });
  }, []);

  // One read-position outbox per computer, filled further down.
  const transportsByHost = useRef(new Map<string, (typeof transports)[number]>());
  transportsByHost.current = new Map(transports.map((transport) => [transport.hostId, transport]));
  const outboxes = useRef(new Map<string, ThreadReadOutbox>()).current;

  const [cursors, setCursors] = useState(() => parseReadCursors(keeps ? loadReadCursors() : null));
  useEffect(() => {
    if (keeps) keepReadCursors(JSON.stringify(cursors));
  }, [cursors, keeps]);
  useEffect(() => {
    if (hostsLoaded && hostsError === undefined) {
      const kept = new Set(hosts.map((host) => host.hostId));
      for (const hostId of [...outboxes.keys()]) if (!kept.has(hostId)) outboxes.delete(hostId);
    }
    if (keeps && hostsLoaded && hostsError === undefined)
      setCursors((current) => forgetHosts(current, new Set(hosts.map((host) => host.hostId))));
    if (!hostsLoaded || hostsError !== undefined) return;
    // One that rejected this phone shows it nothing more than one taken off it,
    // and one paired again shows nothing read under the pairing before.
    const stillPaired = hosts.filter(
      (host) => health.find((entry) => entry.hostId === host.hostId)?.kind !== "unauthorized",
    );
    const pairedAgain = new Set(stillPaired.filter(pairingChanged).map((host) => host.hostId));
    readUnder.clear();
    for (const host of stillPaired) readUnder.set(host.hostId, pairingKey(host));
    const paired = new Set(
      stillPaired.map((host) => host.hostId).filter((hostId) => !pairedAgain.has(hostId)),
    );
    for (const hostId of untracedAskedAt.keys())
      if (!paired.has(hostId)) untracedAskedAt.delete(hostId);
    // A pending list belongs to the pairing that asked for it.
    for (const [hostId, guard] of hostGuards.current) if (!paired.has(hostId)) guard.invalidate();
    setRows((current) =>
      current.every((row) => paired.has(row.hostId))
        ? current
        : current.filter((row) => paired.has(row.hostId)),
    );
    setProjects((current) =>
      current.every((project) => paired.has(project.hostId))
        ? current
        : current.filter((project) => paired.has(project.hostId)),
    );
    setOlder((current) =>
      [...current.keys()].every((hostId) => paired.has(hostId))
        ? current
        : new Map([...current].filter(([hostId]) => paired.has(hostId))),
    );
    const pairs = new Set(
      hosts.filter((host) => paired.has(host.hostId)).map((host) => pairingKey(host)),
    );
    setStandings((current) =>
      [...current.keys()].every((key) => pairs.has(key))
        ? current
        : new Map([...current].filter(([key]) => pairs.has(key))),
    );
    setToolsOff((current) =>
      [...current.keys()].every((key) => pairs.has(key))
        ? current
        : new Map([...current].filter(([key]) => pairs.has(key))),
    );
    const written = hosts.map((host) => `${host.hostKeyFingerprint}:${host.hostId}:`);
    if (keeps)
      liveThreadDrafts.keepOnly((thread) => written.some((prefix) => thread.startsWith(prefix)));
  }, [
    health,
    hosts,
    hostsError,
    hostsLoaded,
    keeps,
    outboxes,
    pairingChanged,
    readUnder,
    setRows,
    untracedAskedAt,
  ]);
  // The thread on screen. What it did while it was read is read as well, which
  // the first list after it is left still has to know. Threads left while the
  // list was not read again wait together for the read that comes.
  const open = useRef<MobileInboxRow | undefined>(undefined);
  const left = useRef<ReadonlyArray<MobileInboxRow>>([]);
  // How far this phone's person has read each thread goes to the computer that
  // keeps it, one outbox per computer. An outbox sends nothing until that
  // computer's rows show it shares read state.
  const outboxFor = useCallback(
    (hostId: string): ThreadReadOutbox => {
      const existing = outboxes.get(hostId);
      if (existing !== undefined) return existing;
      const created = createThreadReadOutbox({
        send: async (request) => {
          const transport = transportsByHost.current.get(hostId);
          return transport === undefined
            ? { kind: "failed" }
            : postMobileThreadReadPositions(transport, request);
        },
      });
      outboxes.set(hostId, created);
      return created;
    },
    [outboxes],
  );
  const [readAnswered, setReadAnswered] = useState(0);
  const postRead = useCallback(
    (row: MobileInboxRow) => {
      // Only a thread the computer still shows as unread needs its person's read sent.
      if (row.hostReadThrough === undefined || row.lastSequence === undefined) return;
      if (row.hostMarkedUnread !== true && row.lastSequence <= row.hostReadThrough) return;
      outboxFor(row.hostId).moved(row.mode, row.threadId, row.lastSequence);
      // The row still carries the computer's mark until the read lands; render
      // again so the thread just read stops showing unread.
      if (row.hostMarkedUnread === true) setReadAnswered((count) => count + 1);
    },
    [outboxFor],
  );
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") return;
      for (const outbox of outboxes.values()) void outbox.flush();
    });
    return () => subscription.remove();
  }, [outboxes]);
  const reading = useCallback(
    (row: MobileInboxRow | undefined) => {
      const leaving = open.current;
      if (row === undefined && leaving !== undefined)
        left.current = [
          ...left.current.filter((entry) => rowKey(entry) !== rowKey(leaving)),
          leaving,
        ];
      open.current = row;
      if (row !== undefined) {
        setCursors((current) => markRead(current, row));
        postRead(row);
      }
    },
    [postRead],
  );
  const setRead = useCallback(
    (row: MobileInboxRow, read: boolean) => {
      if (read) {
        setCursors((current) => markRead(current, row));
        postRead(row);
        return;
      }
      // A thread on screen is read again by the next list read, which would undo this.
      if (open.current !== undefined && rowKey(open.current) === rowKey(row))
        open.current = undefined;
      left.current = left.current.filter((entry) => rowKey(entry) !== rowKey(row));
      setCursors((current) => markUnread(current, row));
    },
    [postRead],
  );
  const readThrough = useCallback(
    (result: ReadonlyArray<MobileInboxRow>, final = true) => {
      noteListedToolsOff(result);
      const seen = new Set(
        [open.current, ...left.current].flatMap((entry) =>
          entry === undefined ? [] : [rowKey(entry)],
        ),
      );
      // One computer's answer settles only the threads it listed; the rest wait
      // for their own computer.
      const listed = new Set(result.map(rowKey));
      left.current = final ? [] : left.current.filter((entry) => !listed.has(rowKey(entry)));
      // A computer shares read state when its rows carry the position; one that
      // answered without it (older, or this phone is a guest) is left alone.
      for (const hostId of new Set(result.map((row) => row.hostId))) {
        outboxFor(hostId).setShared(
          result.some((row) => row.hostId === hostId && row.hostReadThrough !== undefined),
        );
      }
      const readNow = result.filter((row) => seen.has(rowKey(row)));
      for (const row of readNow) postRead(row);
      setCursors((current) => readNow.reduce(markRead, seedRead(current, result)));
    },
    [noteListedToolsOff, outboxFor, postRead],
  );

  // When the last list read succeeded: a return to a list soon after finds
  // nothing new that a read would not bring when it comes.
  const lastRead = useRef<number | undefined>(undefined);
  const reads = useRef(0);
  // Whether a computer's change feed has stayed open since the read that last
  // said what it holds: such a computer would tell of anything newer itself.
  // Counted in steps, not time, so a read and a feed opening that land in the
  // same millisecond still order.
  const step = useRef(0);
  const feedOpened = useRef(new Map<string, number>());
  const feedOpen = useRef(new Map<string, boolean>());
  const readFrom = useRef(new Map<string, number>());
  const feedIsCurrent = (hostId: string): boolean => {
    const opened = feedOpened.current.get(hostId);
    const read = readFrom.current.get(hostId);
    return (
      feedOpen.current.get(hostId) === true &&
      opened !== undefined &&
      read !== undefined &&
      read > opened
    );
  };
  const heldNow = useRef(held);
  useEffect(() => {
    heldNow.current = held;
  }, [held]);

  // Each computer's reads, whole or of its notices, take their turn here, so
  // an older answer from either cannot replace what a newer one showed.
  const hostGuard = useCallback((hostId: string): RequestGuard => {
    let guard = hostGuards.current.get(hostId);
    if (guard === undefined) {
      guard = createRequestGuard();
      hostGuards.current.set(hostId, guard);
    }
    return guard;
  }, []);
  // What a computer's reads owe: a newer read of other modes discards an older
  // one that is still in flight, so what the older asked for is carried into
  // the newer, and stays owed until a read that covers it lands.
  const owedByHost = useRef(new Map<string, HostChange>());

  const load = useCallback(
    async (readProjects: boolean) => {
      // A slower, older fetch must not overwrite what a newer one already showed.
      const request = requestGuard.begin();
      const received = new Set<string>();
      const turns = new Map(
        transports.map((transport) => [transport.hostId, hostGuard(transport.hostId).begin()]),
      );
      // Whether this read is still the newest of the computer's reads.
      const newest = (hostId: string) => {
        const turn = turns.get(hostId);
        return turn !== undefined && hostGuard(hostId).isCurrent(turn);
      };
      if (transports.length === 0) {
        // Computers that cannot be reached still have their threads: the rows last
        // read stay, so a message can be written to one.
        setFailures([]);
        setError(undefined);
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(undefined);
      reads.current += 1;
      step.current += 1;
      const startedAt = step.current;
      try {
        const result = await listAllHostsMobileInbox(transports, {
          threadListHosts: threadListHostsNow.current,
          // Each computer is listed as soon as it answers, so a slow or
          // sleeping one does not hold back the rest.
          onHost: (answer: MobileHostRead) => {
            if (!requestGuard.isCurrent(request) || !newest(answer.hostId)) return;
            received.add(answer.hostId);
            noteRecap(answer);
            noteList(answer.hostId, answer.failure === undefined);
            const answered = answeredBy(answer.failure);
            if (answered) answeredHosts.current.add(answer.hostId);
            if (answer.failure === undefined) {
              readFrom.current.set(answer.hostId, startedAt);
              owedByHost.current.delete(answer.hostId);
            }
            recentViews?.noteList(answer);
            noteOlder(answer);
            // The open thread is read as soon as its own computer answers, not
            // after a sleeping one has timed out.
            readThrough(answer.rows, false);
            setRows((current) => {
              const mine = current.filter((row) => row.hostId === answer.hostId);
              const others = current.filter((row) => row.hostId !== answer.hostId);
              return sortMobileInboxRows([
                ...others,
                ...withUnreached(answer.rows, mine, new Set(answered ? [answer.hostId] : [])),
              ]);
            });
          },
        });
        if (!requestGuard.isCurrent(request)) return;
        // A timeout or a refused list can fail without calling onHost.
        for (const failure of result.failures)
          if (!received.has(failure.hostId) && newest(failure.hostId)) {
            noteRecap(failure);
            noteList(failure.hostId, false);
          }
        // A computer read again since this began keeps what that newer read showed.
        const fresh = result.rows.filter((row) => newest(row.hostId));
        const answered = new Set(
          transports
            .map((transport) => transport.hostId)
            .filter(newest)
            .filter(
              (hostId) =>
                !result.failures.some(
                  (failure) => failure.hostId === hostId && failure.category !== "rejected",
                ),
            ),
        );
        for (const hostId of answered) answeredHosts.current.add(hostId);
        setRows((current) => withUnreached(fresh, current, answered));
        setFailures(result.failures);
        readThrough(fresh);
        // Only a computer that answered every list says what is no longer
        // there; a failed read says nothing about the threads it did not return.
        const complete = [...answered].filter(
          (hostId) => !result.failures.some((failure) => failure.hostId === hostId),
        );
        for (const hostId of complete) if (!received.has(hostId)) noteList(hostId, true);
        const listed = listedThreadsByHostMode(fresh, complete);
        setCursors((current) => pruneReadCursors(current, listed));
        if (keeps) {
          const pages = liveKeptPages();
          // Saved pages go on the same answer as read marks: only a complete
          // read says which threads are gone.
          for (const hostId of complete) {
            const threads = new Set<string>();
            for (const mode of THREAD_ROUTES)
              for (const threadId of listed.get(`${hostId}:${mode}`) ?? [])
                threads.add(`${mode}:${threadId}`);
            void pages.forgetThreadsNotListed(hostId, threads);
            const transport = transports.find((entry) => entry.hostId === hostId);
            if (transport !== undefined) void forgetGoneDrafts(transport, result.rows);
          }
          for (const hostId of answered) {
            const transport = transports.find((entry) => entry.hostId === hostId);
            const asked = untracedAskedAt.get(hostId);
            if (
              transport === undefined ||
              (asked !== undefined && Date.now() - asked < UNTRACED_FRESH_MS)
            )
              continue;
            untracedAskedAt.set(hostId, Date.now());
            void readUntraced(hostId).then((read) => pages.noteUntraced(hostId, read));
          }
        }
        lastRead.current = Date.now();
        if (readProjects) setProjectsEpoch((current) => current + 1);
      } catch (cause) {
        if (!requestGuard.isCurrent(request)) return;
        const category = cause instanceof MobileInboxFailure ? cause.category : "unavailable";
        for (const { hostId } of transports) {
          if (!newest(hostId)) continue;
          noteRecap({ hostId, category });
          noteList(hostId, false);
        }
        setFailures([]);
        setError(
          cause instanceof MobileInboxFailure
            ? cause.message
            : t("Could not load threads from your computers."),
        );
      } finally {
        if (requestGuard.isCurrent(request)) setLoading(false);
        reads.current -= 1;
      }
    },
    [
      hostGuard,
      keeps,
      noteList,
      noteOlder,
      noteRecap,
      readThrough,
      recentViews,
      untracedAskedAt,
      requestGuard,
      setRows,
      transports,
    ],
  );
  // The vault normally remounts this provider. A session that stayed mounted
  // (including the demo) needs a new comparison and a fresh list on return.
  useEffect(() => {
    let away = AppState.currentState === "background";
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background") away = true;
      if (state !== "active" || !away) return;
      away = false;
      beginVisit();
      void load(false);
    });
    return () => subscription.remove();
  }, [beginVisit, load]);
  const refresh = useCallback(() => load(true), [load]);
  // One computer read on its own, for the modes its change notices named. It
  // takes its turn with the whole reads of that computer, and one computer's
  // read never discards another's.
  const refreshHost = useCallback(
    async function readHost(hostId: string, asked: HostChange): Promise<void> {
      const transport = transports.find((entry) => entry.hostId === hostId);
      if (transport === undefined) return;
      const owed = owedByHost.current.get(hostId);
      const pending = owed === undefined ? asked : mergeHostChanges(owed, asked);
      // Older pages span all modes. A change in just one can move another
      // mode's thread across the boundary, even after the last page was read.
      const change: HostChange = olderNow.current.has(hostId)
        ? { modes: "all", projects: pending.projects }
        : pending;
      owedByHost.current.set(hostId, change);
      const guard = hostGuard(hostId);
      const request = guard.begin();
      step.current += 1;
      const startedAt = step.current;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), MOBILE_LIST_READ_TIMEOUT_MS);
      const bounded: MobileRemoteTransport = {
        hostId,
        authenticatedFetch: (input) =>
          transport.authenticatedFetch({ ...input, signal: input.signal ?? controller.signal }),
      };
      try {
        const read = await readMobileHostInbox(bounded, {
          threadList: threadListHostsNow.current.has(hostId),
          identity: transport,
          ...(change.modes === "all" ? {} : { modes: change.modes }),
        });
        if (!guard.isCurrent(request)) return;
        // The first narrowed read to hold rows back has a mode-specific cursor.
        // Get the shared boundary before replacing any of the visible rows.
        if (read.modes !== "all" && read.olderSettled !== undefined) {
          return await readHost(hostId, { modes: "all", projects: change.projects });
        }
        noteRecap(read);
        // A partial success cannot establish that the other modes are current.
        noteList(hostId, read.failure === undefined, read.modes !== "all");
        owedByHost.current.delete(hostId);
        const answered = answeredBy(read.failure);
        if (answered) answeredHosts.current.add(hostId);
        if (read.failure === undefined) readFrom.current.set(hostId, startedAt);
        recentViews?.noteList(read);
        noteOlder(read);
        readThrough(read.rows, false);
        // A followed computer tells of a deletion here, not through a whole load.
        if (keeps && read.failure === undefined)
          void forgetGoneDrafts(
            transport,
            read.rows,
            (mode) => read.modes === "all" || [...read.modes].some((covered) => covered === mode),
          );
        // Only the modes this read covers are replaced: a narrowed read of
        // Code leaves the computer's Chat and Work rows as they were.
        const covers = (row: MobileInboxRow) => read.modes === "all" || read.modes.has(row.mode);
        setRows((current) => {
          const mine = current.filter((row) => row.hostId === hostId && covers(row));
          const others = current.filter((row) => row.hostId !== hostId || !covers(row));
          return sortMobileInboxRows([
            ...others,
            ...withUnreached(read.rows, mine, new Set(answered ? [hostId] : [])),
          ]);
        });
        if (change.projects) setProjectsEpoch((current) => current + 1);
      } catch (cause) {
        if (guard.isCurrent(request)) {
          noteList(hostId, false);
          noteRecap({
            hostId,
            category: cause instanceof MobileInboxFailure ? cause.category : "unavailable",
          });
        }
        // A read that fails leaves the list as it was; the feed's own drop and
        // the next focus or pull are what report a computer that went away.
      } finally {
        clearTimeout(timer);
      }
    },
    [
      hostGuard,
      keeps,
      noteList,
      noteOlder,
      noteRecap,
      readThrough,
      recentViews,
      setRows,
      transports,
    ],
  );
  const refreshComputer = useCallback(
    (hostId: string) => refreshHost(hostId, { modes: "all", projects: false }),
    [refreshHost],
  );
  const refreshIfStale = useCallback(async () => {
    const at = lastRead.current;
    const recent =
      reads.current > 0 || (at !== undefined && Date.now() - at < FOCUS_REFRESH_AFTER_MS);
    // A computer whose feed stayed open since its last read would have said
    // what changed; only the others are read.
    const due = recent ? [] : transports.filter((transport) => !feedIsCurrent(transport.hostId));
    if (!recent && due.length === transports.length) {
      await load(false);
      return;
    }
    // The thread just left is read as the list knows it; its later activity
    // is read with the next read, which keeps the thread waiting for it.
    const seen = new Set(
      [open.current, ...left.current].flatMap((entry) =>
        entry === undefined ? [] : [rowKey(entry)],
      ),
    );
    setCursors((current) =>
      heldNow.current.filter((row) => seen.has(rowKey(row))).reduce(markRead, current),
    );
    await Promise.all(
      due.map((transport) => refreshHost(transport.hostId, { modes: "all", projects: false })),
    );
  }, [load, refreshHost, transports]);

  // While a list or a thread is in front, each computer whose session acts as
  // the person is followed, and what its notices name is read again.
  const [following, setFollowing] = useState(0);
  const [notices] = useState(() => new HostNoticeBoard());
  const follow = useCallback(() => {
    setFollowing((current) => current + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      setFollowing((current) => current - 1);
    };
  }, []);
  // A computer that refused this session is not asked again until its pairing
  // changes or its standing stops saying this phone acts as the person.
  const refusedBy = useRef(new Map<string, string>());
  // Where each computer's stream stands, kept while it is not followed so that
  // following again resumes there. Starting from nothing on a computer past its
  // retained notices ends in a snapshot notice and a read of everything.
  const feedPositions = useRef(new Map<string, FeedPosition>());
  // The effect depends on whether anything follows, not on how many do: a
  // second follower (a thread opened over the list) must not restart streams.
  const followed = following > 0;
  useEffect(() => {
    if (!followed) return;
    const stops: Array<() => void> = [];
    for (const host of hosts) {
      const transport = transports.find((entry) => entry.hostId === host.hostId);
      if (transport === undefined || !personHosts.has(host.hostId)) {
        refusedBy.current.delete(host.hostId);
        continue;
      }
      if (refusedBy.current.get(host.hostId) === pairingKey(host)) continue;
      const controller = new AbortController();
      let position = feedPositions.current.get(host.hostId);
      if (position === undefined) {
        position = { cursor: 0 };
        feedPositions.current.set(host.hostId, position);
      }
      const coalescer = createHostChangeCoalescer(
        (change) => void refreshHost(host.hostId, change),
      );
      void followHostChanges({
        client: createMachineChangeClient({
          baseUrl: MOBILE_PRODUCT_BASE_URL,
          fetch: createMobileProductFetch(transport),
          windowCapability: "",
        }),
        signal: controller.signal,
        position,
        onOpen: (resumed) => {
          if (controller.signal.aborted) return;
          // A stream that resumed from what it had read missed nothing, so the
          // read that said what the computer holds still holds.
          if (!resumed || !feedOpened.current.has(host.hostId)) {
            step.current += 1;
            feedOpened.current.set(host.hostId, step.current);
          }
          feedOpen.current.set(host.hostId, true);
          notices.opened(host.hostId, resumed);
        },
        // A follower that was let go can end after the next one opened, and
        // says nothing of that one's stream.
        onDrop: () => {
          if (controller.signal.aborted) return;
          feedOpen.current.set(host.hostId, false);
          notices.dropped(host.hostId);
        },
        onChange: (change) => {
          notices.told(host.hostId, change);
          coalescer.push(change);
        },
        onRefused: () => refusedBy.current.set(host.hostId, pairingKey(host)),
      });
      stops.push(() => {
        controller.abort();
        // The feed has already moved past a notice the window still held, so
        // following again would resume after it: it is read now instead.
        const pending = coalescer.stop();
        feedOpen.current.set(host.hostId, false);
        notices.dropped(host.hostId);
        if (pending !== undefined) void refreshHost(host.hostId, pending);
      });
    }
    return () => {
      for (const stop of stops) stop();
    };
  }, [followed, hosts, notices, personHosts, refreshHost, transports]);

  const loadOlderSettled = useCallback(
    async (hostIds?: ReadonlySet<string>) => {
      const pending = [...older].filter(
        ([hostId, entry]) =>
          entry.cursor !== undefined && (hostIds === undefined || hostIds.has(hostId)),
      );
      const pages = await Promise.all(
        pending.map(async ([hostId, entry]) => {
          const transport = transports.find((candidate) => candidate.hostId === hostId);
          if (transport === undefined || entry.cursor === undefined) return undefined;
          try {
            return {
              hostId,
              from: entry,
              page: await readMobileThreadPage(transport, {
                shelf: "settled",
                before: entry.cursor,
              }),
            };
          } catch {
            // The page can be asked for again; what was loaded stays.
            return undefined;
          }
        }),
      );
      setOlder((current) => {
        const next = new Map(current);
        for (const loaded of pages) {
          const entry = loaded === undefined ? undefined : next.get(loaded.hostId);
          // Since this page was asked for, a read moved the shelf, another answer
          // for the same page landed, or the pairing went: this page is stale.
          if (loaded === undefined || entry === undefined || entry !== loaded.from) continue;
          const seen = new Set(entry.rows.map(rowKey));
          const rows = [...entry.rows];
          for (const row of loaded.page.rows) {
            const key = rowKey(row);
            if (seen.has(key)) continue;
            seen.add(key);
            rows.push(row);
          }
          next.set(loaded.hostId, {
            ...entry,
            cursor: loaded.page.next,
            rows,
          });
        }
        return next;
      });
    },
    [older, transports],
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  // Project names from every paired computer, not only the one new threads go
  // to: a thread on a second computer otherwise grouped under a bare "Project".
  // A computer that answered neither read keeps the names it gave before.
  useEffect(() => {
    let cancelled = false;
    void Promise.all(
      transports.map(async (transport) => {
        // Both lists name the computer's server Projects, which are read once.
        const serverProjects = await fetchMobileServerProjects(transport);
        const [work, code] = await Promise.all([
          fetchMobileFolderProjects(transport, serverProjects).catch(() => undefined),
          fetchMobileCheckoutProjects(transport, serverProjects, { includeScratch: true }).catch(
            () => undefined,
          ),
        ]);
        if (work === undefined && code === undefined) return undefined;
        const records = new Map<string, MobileProjectRecord>();
        for (const project of work ?? []) {
          records.set(String(project.projectId), {
            hostId: transport.hostId,
            projectId: String(project.projectId),
            name: project.name,
            mode: THREAD_ROUTE.folder,
            ...(project.version === undefined ? {} : { version: project.version }),
            ...(project.origin === undefined ? {} : { origin: project.origin }),
            ...(project.mark === undefined ? {} : { mark: project.mark }),
            ...(project.actions === undefined ? {} : { actions: project.actions }),
            ...(project.developerToolsEnabled === true ? { developerToolsEnabled: true } : {}),
            ...(project.onServer === true ? { onServer: true } : {}),
            ...(project.cloudMachine === undefined ? {} : { cloudMachine: project.cloudMachine }),
          });
        }
        for (const project of code ?? []) {
          records.set(String(project.projectId), {
            hostId: transport.hostId,
            projectId: String(project.projectId),
            name: project.name,
            mode: THREAD_ROUTE.checkout,
            ...(project.origin === undefined ? {} : { origin: project.origin }),
            ...(project.mark === undefined ? {} : { mark: project.mark }),
            ...(project.version === undefined ? {} : { version: project.version }),
            ...(project.actions === undefined ? {} : { actions: project.actions }),
            ...(project.onServer === true ? { onServer: true } : {}),
            ...(project.cloudMachine === undefined ? {} : { cloudMachine: project.cloudMachine }),
          });
        }
        return {
          hostId: transport.hostId,
          named: [...records.values()],
        };
      }),
    ).then((entries) => {
      if (cancelled) return;
      const read = entries.filter((entry) => entry !== undefined);
      for (const entry of read) answeredProjects.current.add(entry.hostId);
      setProjects((current) => [
        ...current.filter((project) => !read.some((entry) => entry.hostId === project.hostId)),
        ...read.flatMap((entry) => entry.named),
      ]);
    });
    return () => {
      cancelled = true;
    };
  }, [projectsEpoch, transports]);

  // Only what a row's mark needs; a computer whose directory cannot be read
  // leaves its rows unmarked, and its threads are listed all the same.
  const [providers, setProviders] = useState<
    ReadonlyMap<string, Pick<MobileProviderDirectoryEntry, "displayName" | "driverKind">>
  >(new Map());
  useEffect(() => {
    let cancelled = false;
    void Promise.all(
      transports.map(async (transport) => {
        const catalog = await fetchMobileProviderCatalog(transport).catch(() => undefined);
        return catalog === undefined
          ? []
          : normalizeMobileProviderDirectory(catalog).map(
              ({ providerInstanceId, displayName, driverKind }) =>
                [`${transport.hostId}:${providerInstanceId}`, { displayName, driverKind }] as const,
            );
      }),
    ).then((entries) => {
      if (!cancelled) setProviders(new Map(entries.flat()));
    });
    return () => {
      cancelled = true;
    };
  }, [transports]);
  const namesProviders = useMemo(
    () => rowNamesProvider([...providers.values()].map((entry) => entry.driverKind)),
    [providers],
  );

  // The kept list is bound to the computers paired now that have not rejected
  // this phone; undefined while that cannot be told.
  const pairings = useMemo<ReadonlyArray<KeptPairing> | undefined>(
    () =>
      !keeps || !hostsLoaded || hostsError !== undefined
        ? undefined
        : hosts
            .filter(
              (host) =>
                health.find((entry) => entry.hostId === host.hostId)?.kind !== "unauthorized",
            )
            .map(({ hostId, hostKeyFingerprint, keyId }) => ({
              hostId,
              hostKeyFingerprint,
              keyId,
            })),
    [health, hosts, hostsError, hostsLoaded, keeps],
  );
  const modelPreferences = useModelPreferences(keeps ? pairings : hosts, keeps);
  // Drafts follow the pairings: one taken off the phone, paired again or
  // rejected has its drafts left out of the next write.
  useEffect(() => {
    if (!keeps) return;
    liveKeptDrafts().setPairings(pairings);
    void reviewDrafts.setPairings(pairings);
    liveKeptPages().setPairings(pairings);
    recentViews?.setPairings(pairings);
    readingPositions.setPairings(pairings);
  }, [keeps, pairings, readingPositions, recentViews, reviewDrafts]);
  // iOS gives an app that leaves the front a few seconds, so words typed a
  // moment ago are written at once.
  useEffect(() => {
    if (!keeps) return;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "background" || state === "inactive") {
        void liveKeptDrafts().flush();
        void reviewDrafts.flush();
        void readingPositions.flush();
      }
    });
    return () => {
      subscription.remove();
      void reviewDrafts.flush();
      void readingPositions.flush();
    };
  }, [keeps, readingPositions, reviewDrafts]);
  const pairingsNow = useRef(pairings);
  useEffect(() => {
    pairingsNow.current = pairings;
  }, [pairings]);
  // Read once a run, after a restart: under what the computers said since.
  const [restored, setRestored] = useState(() => lastKept !== undefined);
  const canRestore = pairings !== undefined;
  useEffect(() => {
    if (!canRestore || lastKept !== undefined) return;
    let gone = false;
    const restore = (text: string | null) => {
      const now = pairingsNow.current;
      if (gone || lastKept !== undefined || now === undefined) return;
      lastKept = { text: text ?? undefined };
      const kept = restoreKeptThreads(text, now);
      // A newer list wins for titles and membership, but it may omit this flag.
      noteListedToolsOff(kept.rows);
      setRows((current) => withUnreached(current, kept.rows, answeredHosts.current));
      setProjects((current) => [
        ...current,
        ...kept.projects.filter(
          (project) =>
            !answeredProjects.current.has(project.hostId) &&
            !current.some((entry) => entry.hostId === project.hostId),
        ),
      ]);
      setStandings(
        (current) =>
          new Map([
            ...now.flatMap((host) => {
              const standing = kept.standings.get(host.hostId);
              return standing === undefined ? [] : [[pairingKey(host), standing] as const];
            }),
            ...current,
          ]),
      );
      setRestored(true);
    };
    // A read that fails says nothing of what is kept (the sealed file stays when
    // the key store does not answer), so it is read again, and nothing is
    // written over the list until it has been read.
    let retry: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      sealedThreads()
        .load()
        .then(restore, () => {
          if (!gone) retry = setTimeout(read, KEPT_READ_AGAIN_MS);
        });
    };
    read();
    return () => {
      gone = true;
      clearTimeout(retry);
    };
  }, [canRestore, noteListedToolsOff, setRows]);
  // During re-pairing this render still holds the old rows. Let the pairing
  // effect drop them before sealing anything under the new key.
  const replacingPairing = pairings?.some(pairingChanged);
  useEffect(() => {
    if (!restored || pairings === undefined || replacingPairing) return;
    const text = keptThreadsText(
      {
        // Keep the restriction on the bounded list even if only the transcript
        // confirmed it. Visibility still depends on the pairing's standing.
        rows: held.map((row) =>
          row.mode === THREAD_ROUTE.text && !row.toolsOff && knownToolsOff(row.hostId, row.threadId)
            ? { ...row, toolsOff: true }
            : row,
        ),
        projects,
        standings: new Map(
          pairings.flatMap((host) => {
            const standing = standings.get(pairingKey(host));
            return standing === undefined ? [] : [[host.hostId, standing] as const];
          }),
        ),
      },
      pairings,
    );
    if (lastKept?.text === text) return;
    const written = { text };
    lastKept = written;
    // Tried again with the next change: until then, a restart shows the list
    // kept before, which the computers replace once they answer.
    sealedThreads()
      .keep(text)
      .catch(() => {
        // No list is kept as empty text, so the next one differs from this.
        if (lastKept === written) lastKept = { text: "" };
      });
  }, [held, knownToolsOff, pairings, projects, replacingPairing, restored, standings]);

  // Marking one thread read changes that thread's row and no other: a row with
  // the same read mark as before is the object it was.
  const shown = useRef<{
    readonly rows: ReadonlyArray<MobileInboxRow>;
    readonly by: ReadonlyMap<string, MobileInboxRow>;
    readonly marks: ReadonlyMap<
      string,
      { readonly from: MobileInboxRow; readonly unread: boolean }
    >;
  }>({ rows: [], by: new Map(), marks: new Map() });
  // The older settled pages loaded on request are shown with the list read,
  // and are not part of `held`, which is what the phone keeps.
  const listed = useMemo(() => {
    const loaded = [...older.values()].flatMap((entry) => entry.rows);
    // A change of standing can arrive before the refreshed list. Do not keep
    // showing a private Chat title from an earlier Full session.
    const visible = (rows: ReadonlyArray<MobileInboxRow>) =>
      visibleThreadRows(rows, knownToolsOff, (hostId) => personHosts.has(hostId));
    const current = visible(held);
    if (loaded.length === 0) return current;
    const keys = new Set(current.map(rowKey));
    return sortMobileInboxRows([
      ...current,
      ...visible(loaded).filter((row) => !keys.has(rowKey(row))),
    ]);
  }, [held, knownToolsOff, older, personHosts]);
  const olderSettledByHost = useMemo(() => {
    const remaining = new Map<string, number>();
    for (const [hostId, entry] of older) {
      if (entry.cursor !== undefined)
        remaining.set(hostId, Math.max(1, entry.total - entry.rows.length));
    }
    return remaining;
  }, [older]);
  // readAnswered stands for the outboxes' own state, which React cannot see.
  const rows = useMemo(() => {
    const before = shown.current;
    const by = new Map<string, MobileInboxRow>();
    const marks = new Map<string, { readonly from: MobileInboxRow; readonly unread: boolean }>();
    const next = listed.map((row) => {
      const key = rowKey(row);
      const unread = isUnread(
        cursors,
        row,
        outboxes.get(row.hostId)?.readSinceHostMark(row.mode, row.threadId),
      );
      const earlier = before.marks.get(key);
      const kept = before.by.get(key);
      const shownRow =
        earlier !== undefined &&
        kept !== undefined &&
        earlier.from === row &&
        earlier.unread === unread
          ? kept
          : unread
            ? { ...row, unread: true as const }
            : row;
      by.set(key, shownRow);
      marks.set(key, { from: row, unread });
      return shownRow;
    });
    const same =
      next.length === before.rows.length && next.every((row, i) => row === before.rows[i]);
    shown.current = { rows: same ? before.rows : next, by, marks };
    return shown.current.rows;
  }, [cursors, listed, outboxes, readAnswered]);
  const [drafts] = useState(() => (keeps ? liveThreadDrafts : createThreadDrafts()));
  const composerInserts = useComposerInserts(keeps ? pairings : hosts, keeps, rows, currentLists);
  const [threadNotice, showThreadNotice] = useState<ThreadChangeNotice | undefined>();
  const clearThreadNotice = useCallback(() => showThreadNotice(undefined), []);
  // Steady, so the thread that notes what was said is not asked again for it.
  const hostsNow = useRef(hosts);
  useEffect(() => {
    hostsNow.current = hosts;
  }, [hosts]);
  const noteToolsOff = useCallback((hostId: string, threadId: string) => {
    const host = hostsNow.current.find((entry) => entry.hostId === hostId);
    if (!host) return;
    const key = pairingKey(host);
    setToolsOff((current) => {
      const before = current.get(key);
      if (before?.has(threadId)) return current;
      return new Map(current).set(key, new Set(before).add(threadId));
    });
  }, []);
  const noteStanding = useCallback((hostId: string, standing: RemoteSessionStanding) => {
    const host = hostsNow.current.find((entry) => entry.hostId === hostId);
    if (host === undefined) return;
    const key = pairingKey(host);
    setStandings((current) => {
      const before = current.get(key);
      return before?.actsAsHostPerson === standing.actsAsHostPerson &&
        before.accessLevel === standing.accessLevel
        ? current
        : new Map([...current, [key, standing]]);
    });
  }, []);
  // A computer this phone has not heard from is asked whether the phone acts
  // as its person. Until a thread screen or Share asked, a newly paired phone
  // read every mode's bootstrap, followed no changes and showed an empty
  // archive. A computer that does not answer is asked again when the list of
  // computers or what they said changes.
  const askingStanding = useRef(new Set<string>());
  useEffect(() => {
    for (const host of hosts) {
      const key = pairingKey(host);
      const transport = transports.find((entry) => entry.hostId === host.hostId);
      if (transport === undefined || standings.has(key) || askingStanding.current.has(key)) {
        continue;
      }
      askingStanding.current.add(key);
      void askRemoteSessionStanding(transport).then((answer) => {
        askingStanding.current.delete(key);
        if (answer.answered && readUnder.get(host.hostId) === key) {
          noteStanding(host.hostId, answer.standing);
        }
      });
    }
  }, [hosts, noteStanding, readUnder, standings, transports]);
  const pickerProjects = useMemo(
    () => projects.filter((project) => project.origin !== "scratch"),
    [projects],
  );
  // What a row needs. It changes with the computers, Projects, providers and
  // standing, never with the rows, the loading flag or the read marks.
  const actions = useMemo<MobileThreadActions>(() => {
    const labels = new Map(hosts.map((host) => [host.hostId, host.label]));
    const byKey = new Map(
      projects.map((project) => [`${project.hostId}:${project.projectId}`, project]),
    );
    const isScratch = (row: MobileInboxRow): boolean =>
      row.mode !== THREAD_ROUTE.text &&
      row.projectId !== undefined &&
      byKey.get(`${row.hostId}:${row.projectId}`)?.origin === "scratch";
    return {
      refresh,
      refreshIfStale,
      refreshComputer,
      showThreadNotice,
      setRead,
      transportFor: (hostId) => transports.find((entry) => entry.hostId === hostId),
      noteStanding,
      noteToolsOff,
      knownToolsOff,
      follow,
      loadOlderSettled,
      projectFor: (hostId, projectId) => byKey.get(`${hostId}:${projectId}`),
      isScratchProject: isScratch,
      lastStanding: (hostId) => {
        const host = hosts.find((entry) => entry.hostId === hostId);
        return host === undefined ? undefined : standings.get(pairingKey(host));
      },
      hostLabel: (hostId) => labels.get(hostId) ?? hostId.slice(0, 8),
      provider: (row) =>
        row.providerInstanceId === undefined || !namesProviders
          ? undefined
          : providers.get(`${row.hostId}:${row.providerInstanceId}`),
      projectName: (row) => {
        if (row.projectId === undefined || isScratch(row)) return undefined;
        return byKey.get(`${row.hostId}:${row.projectId}`)?.name;
      },
    };
  }, [
    follow,
    hosts,
    loadOlderSettled,
    namesProviders,
    noteStanding,
    noteToolsOff,
    knownToolsOff,
    projects,
    providers,
    refresh,
    refreshIfStale,
    refreshComputer,
    setRead,
    standings,
    transports,
  ]);
  const value = useMemo<MobileThreads>(
    () => ({
      ...actions,
      rows,
      currentLists,
      keptListRead: restored || !keeps,
      recap,
      briefing,
      dismissRecap,
      failures,
      error,
      loading,
      reading,
      drafts,
      reviewDrafts,
      readingPositions,
      modelPreferences,
      composerInserts,
      recentViews,
      keptPages: keeps ? liveKeptPages() : undefined,
      threadNotice,
      clearThreadNotice,
      projects: pickerProjects,
      olderSettledByHost,
    }),
    [
      actions,
      briefing,
      clearThreadNotice,
      currentLists,
      dismissRecap,
      drafts,
      reviewDrafts,
      readingPositions,
      recentViews,
      modelPreferences,
      composerInserts,
      error,
      failures,
      keeps,
      loading,
      olderSettledByHost,
      pickerProjects,
      reading,
      recap,
      restored,
      rows,
      threadNotice,
    ],
  );

  return (
    <ActionsContext.Provider value={actions}>
      <Context.Provider value={value}>
        <HostNoticesContext.Provider value={notices}>{props.children}</HostNoticesContext.Provider>
      </Context.Provider>
    </ActionsContext.Provider>
  );
}
