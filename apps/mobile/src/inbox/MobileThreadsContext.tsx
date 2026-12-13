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
import {
  fetchMobileCodeProjects,
  fetchMobileProviderCatalog,
  fetchMobileServerProjects,
  fetchMobileWorkProjects,
  listAllHostsMobileInbox,
  MobileInboxFailure,
  normalizeMobileProviderDirectory,
  sortMobileInboxRows,
  type MobileInboxHostAnswer,
  type MobileInboxHostFailure,
  type MobileInboxRow,
  type MobileRemoteTransport,
  type MobileProviderDirectoryEntry,
  type RemoteSessionStanding,
} from "@octant/client-runtime";
import type { ProjectAction, ProjectOrigin } from "@octant/contracts";
import type { ServerProjectCloudMachine } from "@octant/contracts/server-projects";
import { createExpoSecureStringStorage } from "../hosts/expoSecureStorage";
import { sealedFile } from "../outbox/sealedFile";
import { createSealedText } from "../outbox/sealedText";
import { useMobileSession } from "../session/MobileSessionContext";
import { keptThreadsText, restoreKeptThreads, type KeptPairing } from "./keptThreads";
import {
  forgetHosts,
  isUnread,
  listedThreadsByHostMode,
  markRead,
  parseReadCursors,
  pruneReadCursors,
  seedRead,
} from "./readCursors";
import { keepReadCursors, loadReadCursors } from "./readCursorFile";
import { createThreadDrafts, liveThreadDrafts, type ThreadDrafts } from "./threadDrafts";
import { createRequestGuard } from "./requestGuard";
import { rowNamesProvider } from "./threadRowPresentation";
import { reuseRows } from "./threadRowReuse";

export interface MobileProjectRecord {
  readonly hostId: string;
  readonly projectId: string;
  readonly name: string;
  readonly mode?: "work" | "code";
  readonly version?: number;
  readonly origin?: ProjectOrigin;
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
  readonly failures: ReadonlyArray<MobileInboxHostFailure>;
  readonly error: string | undefined;
  readonly loading: boolean;
  /** The person has this thread open, or (with none) has left it. */
  readonly reading: (row: MobileInboxRow | undefined) => void;
  /** The thread Undo would take back. */
  readonly undoable: MobileInboxRow | undefined;
  readonly clearUndo: () => void;
  /** What was being written in a thread, kept while the app runs. */
  readonly drafts: ThreadDrafts;
  /** Non-scratch Projects the paired computers name, for Project pickers and filters. */
  readonly projects: ReadonlyArray<MobileProjectRecord>;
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
  /** A thread was just settled, which the person may still take back. */
  readonly settled: (row: MobileInboxRow) => void;
  readonly transportFor: (hostId: string) => MobileRemoteTransport | undefined;
  readonly hostLabel: (hostId: string) => string;
  readonly projectName: (row: MobileInboxRow) => string | undefined;
  /** Whether a Work thread lives on a host-created scratch folder (grouped under No Project). */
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
}

/** A focus within this long of the last read finds the list as fresh as a read would. */
const FOCUS_REFRESH_AFTER_MS = 10_000;

// In memory, through the app's lock: the rows each computer last answered.
let lastRows: ReadonlyArray<MobileInboxRow> = [];
let lastProjects: ReadonlyArray<MobileProjectRecord> = [];
let lastStandings: ReadonlyMap<string, RemoteSessionStanding> = new Map();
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
// What the sealed list was last read or written as, this run: undefined while
// it has not been read yet.
const KEPT_READ_AGAIN_MS = 5_000;
let lastKept: { readonly text: string | undefined } | undefined;

const rowKey = (row: MobileInboxRow) => `${row.hostId}:${row.mode}:${row.threadId}`;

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
  // Sample threads are read and forgotten with the demo.
  const keeps = environment.kind === "live";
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
  const [failures, setFailures] = useState<ReadonlyArray<MobileInboxHostFailure>>([]);
  const [error, setError] = useState<string | undefined>();
  const [loading, setLoading] = useState(false);
  const requestGuard = useRef(createRequestGuard()).current;
  // Computers that answered since this opened: what they said outranks what was kept.
  const answeredHosts = useRef(new Set<string>());
  const answeredProjects = useRef(new Set<string>());
  const readUnder = useRef(keeps ? liveReadUnder : new Map<string, string>()).current;

  const [cursors, setCursors] = useState(() => parseReadCursors(keeps ? loadReadCursors() : null));
  useEffect(() => {
    if (keeps) keepReadCursors(JSON.stringify(cursors));
  }, [cursors, keeps]);
  useEffect(() => {
    if (keeps && hostsLoaded && hostsError === undefined)
      setCursors((current) => forgetHosts(current, new Set(hosts.map((host) => host.hostId))));
    if (!hostsLoaded || hostsError !== undefined) return;
    // One that rejected this phone shows it nothing more than one taken off it,
    // and one paired again shows nothing read under the pairing before.
    const stillPaired = hosts.filter(
      (host) => health.find((entry) => entry.hostId === host.hostId)?.kind !== "unauthorized",
    );
    const pairedAgain = new Set(
      stillPaired
        .filter((host) => {
          const before = readUnder.get(host.hostId);
          return before !== undefined && before !== pairingKey(host);
        })
        .map((host) => host.hostId),
    );
    readUnder.clear();
    for (const host of stillPaired) readUnder.set(host.hostId, pairingKey(host));
    const paired = new Set(
      stillPaired.map((host) => host.hostId).filter((hostId) => !pairedAgain.has(hostId)),
    );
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
    const pairs = new Set(
      hosts.filter((host) => paired.has(host.hostId)).map((host) => pairingKey(host)),
    );
    setStandings((current) =>
      [...current.keys()].every((key) => pairs.has(key))
        ? current
        : new Map([...current].filter(([key]) => pairs.has(key))),
    );
    const written = hosts.map((host) => `${host.hostKeyFingerprint}:${host.hostId}:`);
    if (keeps)
      liveThreadDrafts.keepOnly((thread) => written.some((prefix) => thread.startsWith(prefix)));
  }, [health, hosts, hostsError, hostsLoaded, keeps, readUnder, setRows]);
  // The thread on screen. What it did while it was read is read as well, which
  // the first list after it is left still has to know. Threads left while the
  // list was not read again wait together for the read that comes.
  const open = useRef<MobileInboxRow | undefined>(undefined);
  const left = useRef<ReadonlyArray<MobileInboxRow>>([]);
  const reading = useCallback((row: MobileInboxRow | undefined) => {
    const leaving = open.current;
    if (row === undefined && leaving !== undefined)
      left.current = [
        ...left.current.filter((entry) => rowKey(entry) !== rowKey(leaving)),
        leaving,
      ];
    open.current = row;
    if (row !== undefined) setCursors((current) => markRead(current, row));
  }, []);
  const readThrough = useCallback((result: ReadonlyArray<MobileInboxRow>, final = true) => {
    const seen = new Set(
      [open.current, ...left.current].flatMap((entry) =>
        entry === undefined ? [] : [rowKey(entry)],
      ),
    );
    // One computer's answer settles only the threads it listed; the rest wait
    // for their own computer.
    const listed = new Set(result.map(rowKey));
    left.current = final ? [] : left.current.filter((entry) => !listed.has(rowKey(entry)));
    setCursors((current) =>
      result.filter((row) => seen.has(rowKey(row))).reduce(markRead, seedRead(current, result)),
    );
  }, []);

  // When the last list read succeeded: a return to a list soon after finds
  // nothing new that a read would not bring when it comes.
  const lastRead = useRef<number | undefined>(undefined);
  const reads = useRef(0);
  const heldNow = useRef(held);
  useEffect(() => {
    heldNow.current = held;
  }, [held]);

  const load = useCallback(
    async (readProjects: boolean) => {
      // A slower, older fetch must not overwrite what a newer one already showed.
      const request = requestGuard.begin();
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
      try {
        const result = await listAllHostsMobileInbox(transports, {
          // Each computer is listed as soon as it answers, so a slow or
          // sleeping one does not hold back the rest.
          onHost: (answer: MobileInboxHostAnswer) => {
            if (!requestGuard.isCurrent(request)) return;
            const answered = answeredBy(answer.failure);
            if (answered) answeredHosts.current.add(answer.hostId);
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
        const answered = new Set(
          transports
            .map((transport) => transport.hostId)
            .filter(
              (hostId) =>
                !result.failures.some(
                  (failure) => failure.hostId === hostId && failure.category !== "rejected",
                ),
            ),
        );
        for (const hostId of answered) answeredHosts.current.add(hostId);
        setRows((current) => withUnreached(result.rows, current, answered));
        setFailures(result.failures);
        readThrough(result.rows);
        // Only a computer that answered every list says what is no longer
        // there; a failed read says nothing about the threads it did not return.
        const complete = [...answered].filter(
          (hostId) => !result.failures.some((failure) => failure.hostId === hostId),
        );
        const listed = listedThreadsByHostMode(result.rows, complete);
        setCursors((current) => pruneReadCursors(current, listed));
        lastRead.current = Date.now();
        if (readProjects) setProjectsEpoch((current) => current + 1);
      } catch (cause) {
        if (!requestGuard.isCurrent(request)) return;
        setFailures([]);
        setError(
          cause instanceof MobileInboxFailure
            ? cause.message
            : "Could not load threads from your computers.",
        );
      } finally {
        if (requestGuard.isCurrent(request)) setLoading(false);
        reads.current -= 1;
      }
    },
    [readThrough, requestGuard, setRows, transports],
  );
  const refresh = useCallback(() => load(true), [load]);
  const refreshIfStale = useCallback(async () => {
    const at = lastRead.current;
    if (reads.current > 0 || (at !== undefined && Date.now() - at < FOCUS_REFRESH_AFTER_MS)) {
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
      return;
    }
    await load(false);
  }, [load]);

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
          fetchMobileWorkProjects(transport, serverProjects).catch(() => undefined),
          fetchMobileCodeProjects(transport, serverProjects).catch(() => undefined),
        ]);
        if (work === undefined && code === undefined) return undefined;
        const records = new Map<string, MobileProjectRecord>();
        for (const project of work ?? []) {
          records.set(String(project.projectId), {
            hostId: transport.hostId,
            projectId: String(project.projectId),
            name: project.name,
            mode: "work",
            ...(project.version === undefined ? {} : { version: project.version }),
            ...(project.origin === undefined ? {} : { origin: project.origin }),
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
            mode: "code",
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
  }, [canRestore, setRows]);
  useEffect(() => {
    if (!restored || pairings === undefined) return;
    const text = keptThreadsText(
      {
        rows: held,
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
  }, [held, pairings, projects, restored, standings]);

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
  const rows = useMemo(() => {
    const before = shown.current;
    const by = new Map<string, MobileInboxRow>();
    const marks = new Map<string, { readonly from: MobileInboxRow; readonly unread: boolean }>();
    const next = held.map((row) => {
      const key = rowKey(row);
      const unread = isUnread(cursors, row);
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
  }, [cursors, held]);
  const [drafts] = useState(() => (keeps ? liveThreadDrafts : createThreadDrafts()));
  const [undoable, settled] = useState<MobileInboxRow | undefined>();
  const clearUndo = useCallback(() => settled(undefined), []);
  // Steady, so the thread that notes what was said is not asked again for it.
  const hostsNow = useRef(hosts);
  useEffect(() => {
    hostsNow.current = hosts;
  }, [hosts]);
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
      row.mode === "work" &&
      row.projectId !== undefined &&
      byKey.get(`${row.hostId}:${row.projectId}`)?.origin === "scratch";
    return {
      refresh,
      refreshIfStale,
      settled,
      transportFor: (hostId) => transports.find((entry) => entry.hostId === hostId),
      noteStanding,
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
    hosts,
    namesProviders,
    noteStanding,
    projects,
    providers,
    refresh,
    refreshIfStale,
    standings,
    transports,
  ]);
  const value = useMemo<MobileThreads>(
    () => ({
      ...actions,
      rows,
      failures,
      error,
      loading,
      reading,
      drafts,
      undoable,
      clearUndo,
      projects: pickerProjects,
    }),
    [actions, clearUndo, drafts, error, failures, loading, pickerProjects, reading, rows, undoable],
  );

  return (
    <ActionsContext.Provider value={actions}>
      <Context.Provider value={value}>{props.children}</Context.Provider>
    </ActionsContext.Provider>
  );
}
