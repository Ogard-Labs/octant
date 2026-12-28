// @vitest-environment jsdom
import { act, createElement, useContext } from "react";
import { createRoot } from "react-dom/client";
import type { MobileInboxRow, MobileRemoteTransport } from "@octant/client-runtime";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ThreadWithFolderGrant } from "@octant/contracts";
import type { HostNotices } from "../runtime/hostNotices";
import type { MobileThreads } from "./MobileThreadsContext";

const phone = vi.hoisted(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  return {
    secure: new Map<string, string>(),
    /** Reads the key store refuses next, as it may while the phone is locked. */
    secureFailures: 0,
    files: new Map<string, string>(),
    session: undefined as unknown,
    inbox: {
      rows: [] as ReadonlyArray<unknown>,
      reachable: true,
      /** Computers that cannot be reached while the others answer. */
      offline: [] as ReadonlyArray<string>,
    } as {
      rows: ReadonlyArray<unknown>;
      reachable: boolean;
      offline: ReadonlyArray<string>;
      /** Computers that answer but refuse one of their lists, so the read is partial. */
      partial?: ReadonlyArray<string>;
    },
    projects: [{ projectId: "travel", name: "Travel" }] as ReadonlyArray<unknown>,
    /** How often the list, each computer's Projects and its server Projects were read. */
    reads: { list: 0, work: 0, code: 0, server: 0, host: [] as string[], older: 0 },
    /** The computers each read of every computer asked for their bounded list. */
    listedThrough: [] as Array<ReadonlyArray<string>>,
    /** The change feeds the app holds, one per followed computer. */
    followers: [] as Array<{
      readonly client: { readonly hostId: string };
      readonly signal: AbortSignal;
      readonly onOpen: (resumed?: boolean) => void;
      readonly onDrop: () => void;
      readonly onRefused: () => void;
      readonly onChange: (change: unknown) => void;
    }>,
    /** Settled threads a computer holds back, and the page it gives when asked. */
    older: undefined as
      | undefined
      | {
          readonly count: number;
          readonly rows: ReadonlyArray<unknown>;
          readonly before?: string;
          readonly next?: string;
        },
    /** A computer's answer is held until its gate opens, as a slow one is. */
    gates: new Map<string, Promise<void>>(),
    /** An older settled page is held until this opens, as a slow computer holds it. */
    pageGate: undefined as Promise<void> | undefined,
    /** Times a launch has applied what it read of the kept list. */
    restores: 0,
    /**
     * What a computer says when asked whether this phone acts as its person:
     * by default nothing, as a computer asleep at launch says.
     */
    standing: { answered: false, standing: { actsAsHostPerson: false } } as {
      readonly answered: boolean;
      readonly standing: { readonly actsAsHostPerson: boolean };
    },
    asked: [] as string[],
    /** The standing is held until this opens, as a computer slow to answer holds it. */
    standingGate: undefined as Promise<void> | undefined,
    // The shared packages are the same through a restart, and slow to load again.
    runtime: undefined as typeof import("@octant/client-runtime") | undefined,
    contracts: undefined as typeof import("@octant/contracts") | undefined,
  };
});

vi.mock("../hosts/expoSecureStorage", () => ({
  createExpoSecureStringStorage: () => ({
    getItem: async (key: string) => {
      if (phone.secureFailures > 0) {
        phone.secureFailures -= 1;
        throw new Error("The key store did not answer.");
      }
      return phone.secure.get(key) ?? null;
    },
    setItem: async (key: string, value: string) => void phone.secure.set(key, value),
    deleteItem: async (key: string) => void phone.secure.delete(key),
  }),
}));
// The app's files outlive a restart; the modules that read them do not.
vi.mock("../outbox/sealedFile", () => ({
  sealedFile: (name: string) => ({
    read: () => phone.files.get(name) ?? null,
    write: (sealed: string) => void phone.files.set(name, sealed),
    remove: () => void phone.files.delete(name),
  }),
}));
// The app applies the kept list in the same step as it reads it, so a count
// here says a launch is past restoring, whatever it restored.
vi.mock("./keptThreads", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./keptThreads")>();
  return {
    ...actual,
    restoreKeptThreads: (...args: Parameters<typeof actual.restoreKeptThreads>) => {
      phone.restores += 1;
      return actual.restoreKeptThreads(...args);
    },
  };
});
// The feed itself is the host's to keep open; the test says when it opens and what it says.
vi.mock("./hostChangeFollower", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./hostChangeFollower")>();
  return {
    ...actual,
    followHostChanges: (input: (typeof phone.followers)[number]) => {
      phone.followers.push(input);
      return new Promise<void>((resolve) =>
        input.signal.addEventListener("abort", () => resolve(), { once: true }),
      );
    },
  };
});
vi.mock("./readCursorFile", () => ({
  loadReadCursors: () => null,
  keepReadCursors: () => undefined,
}));
vi.mock("../session/MobileSessionContext", () => ({
  useMobileSession: () => phone.session,
}));
vi.mock("@octant/contracts", async (importOriginal) => {
  phone.contracts ??= await importOriginal<typeof import("@octant/contracts")>();
  return phone.contracts;
});
vi.mock("@octant/client-runtime", async (importOriginal) => {
  phone.runtime ??= await importOriginal<typeof import("@octant/client-runtime")>();
  const actual = phone.runtime;
  const unreachable = () => Promise.reject(new Error("The computer cannot be reached."));
  return {
    ...actual,
    listAllHostsMobileInbox: async (
      transports: ReadonlyArray<MobileRemoteTransport>,
      options?: {
        readonly onHost?: (answer: unknown) => void;
        readonly threadListHosts?: ReadonlySet<string>;
      },
    ) => {
      phone.reads.list += 1;
      phone.listedThrough.push([...(options?.threadListHosts ?? [])]);
      const answers = await Promise.all(
        transports.map(async ({ hostId }) => {
          await phone.gates.get(hostId);
          const down = !phone.inbox.reachable || phone.inbox.offline.includes(hostId);
          const answer = down
            ? {
                hostId,
                rows: [] as ReadonlyArray<MobileInboxRow>,
                failure: {
                  hostId,
                  category: "offline",
                  message: "The computer cannot be reached.",
                },
              }
            : {
                hostId,
                // Each read answers with rows of its own, as a real one does.
                rows: phone.inbox.rows
                  .map((entry) => ({ ...(entry as MobileInboxRow) }))
                  .filter((entry) => entry.hostId === hostId),
                modes: "all",
                ...(phone.inbox.partial?.includes(hostId) === true
                  ? {
                      failure: { hostId, category: "rejected", message: "A list was refused." },
                    }
                  : {}),
                // Only the bounded list says what a computer holds back; the
                // mode bootstraps list every thread.
                ...(phone.older === undefined || options?.threadListHosts?.has(hostId) !== true
                  ? {}
                  : {
                      olderSettled: {
                        count: phone.older.count,
                        before: phone.older.before ?? "cursor-1",
                      },
                    }),
              };
          options?.onHost?.(answer);
          return answer;
        }),
      );
      return {
        rows: answers.flatMap((answer) => answer.rows),
        failures: answers.flatMap((answer) => ("failure" in answer ? [answer.failure] : [])),
      };
    },
    askRemoteSessionStanding: async (transport: MobileRemoteTransport) => {
      phone.asked.push(transport.hostId);
      await phone.standingGate;
      return phone.standing;
    },
    createMobileProductFetch: (transport: MobileRemoteTransport) => ({ hostId: transport.hostId }),
    createMachineChangeClient: (options: { readonly fetch: { readonly hostId: string } }) => ({
      hostId: options.fetch.hostId,
    }),
    readMobileHostInbox: async (
      transport: MobileRemoteTransport,
      options: { readonly threadList: boolean; readonly modes?: ReadonlySet<string> },
    ) => {
      phone.reads.host.push(transport.hostId);
      return {
        hostId: transport.hostId,
        rows: phone.inbox.rows
          .map((entry) => ({ ...(entry as MobileInboxRow) }))
          .filter(
            (entry) =>
              entry.hostId === transport.hostId &&
              (options.modes === undefined || options.modes.has(entry.mode)),
          ),
        modes: options.modes ?? "all",
        ...(phone.older === undefined || !options.threadList
          ? {}
          : {
              olderSettled: { count: phone.older.count, before: phone.older.before ?? "cursor-1" },
            }),
      };
    },
    readMobileThreadPage: async (
      _transport: MobileRemoteTransport,
      options: { readonly before: string },
    ) => {
      phone.reads.older += 1;
      const page = phone.older;
      await phone.pageGate;
      return page && options.before === (page.before ?? "cursor-1")
        ? { rows: page.rows, next: page.next }
        : { rows: [] };
    },
    fetchMobileServerProjects: async () => {
      phone.reads.server += 1;
      return [];
    },
    fetchMobileFolderProjects: async () => {
      phone.reads.work += 1;
      return phone.inbox.reachable ? phone.projects : unreachable();
    },
    fetchMobileCheckoutProjects: async () => {
      phone.reads.code += 1;
      return phone.inbox.reachable ? [] : unreachable();
    },
    fetchMobileProviderCatalog: unreachable,
  };
});

const studio = "11111111-1111-4111-8111-111111111111";
const row: MobileInboxRow = {
  hostId: studio,
  mode: "work",
  threadId: "plan-the-trip",
  title: "Plan the trip",
  status: "idle",
  freshness: "2026-11-25T08:00:00.000Z",
  projectId: "travel",
  live: "working",
};
/** Every path the app asked its computers for. */
const asked: string[] = [];
const transport: MobileRemoteTransport = {
  hostId: studio,
  authenticatedFetch: async ({ path }) => {
    asked.push(path);
    // It names no thread Leave no trace, without which no new draft is kept.
    if (path === "/api/person-memory")
      return Response.json({ kind: "person-memory", untracedThreads: [] });
    return Response.json({});
  },
};
const laptop = "22222222-2222-4222-8222-222222222222";
function pairedWith(hostKeyFingerprint: string, alsoLaptop = false) {
  phone.session = {
    environment: { kind: "live" },
    hosts: [
      { hostId: studio, label: "Studio Mac", hostKeyFingerprint, keyId: "device-key" },
      ...(alsoLaptop
        ? [{ hostId: laptop, label: "Laptop", hostKeyFingerprint: "key-l", keyId: "device-key" }]
        : []),
    ],
    hostsLoaded: true,
    hostsError: undefined,
    health: [],
    transports: alsoLaptop ? [transport, { ...transport, hostId: laptop }] : [transport],
  };
}

/** Starts the app afresh: nothing the last run held in memory is left. */
async function launch() {
  vi.resetModules();
  const { MobileThreadsProvider, useMobileThreads } = await import("./MobileThreadsContext");
  const { HostNoticesContext } = await import("../runtime/hostNotices");
  let seen: MobileThreads | undefined;
  let notices: HostNotices | undefined;
  const Reader = () => {
    seen = useMobileThreads();
    notices = useContext(HostNoticesContext);
    return null;
  };
  const root = createRoot(document.createElement("div"));
  const show = async () => {
    await act(async () =>
      root.render(createElement(MobileThreadsProvider, { children: createElement(Reader) })),
    );
    for (let turn = 0; turn < 5; turn += 1)
      await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  };
  await show();
  return {
    threads: () => {
      if (seen === undefined) throw new Error("The threads were never read.");
      return seen;
    },
    notices: () => notices,
    /** The session changed while the app runs. */
    again: show,
    quit: () => act(() => root.unmount()),
  };
}

/** Waits until the running app has kept the row and its Project's name. */
async function listKept() {
  const { sealedThreads } = await import("./MobileThreadsContext");
  await settled(async () => {
    const text = await sealedThreads().load();
    expect(text).toContain("Plan the trip");
    expect(text).toContain("Travel");
  });
}

/** One whole run that reads the computer and keeps its list. */
async function runOnce() {
  const app = await launch();
  await listKept();
  app.quit();
}

/**
 * Starts the app afresh and waits until it has restored the kept list. A check
 * that a row is absent means nothing before then.
 */
async function launchRestored() {
  phone.restores = 0;
  const app = await launch();
  await settled(() => expect(phone.restores).toBeGreaterThan(0));
  return app;
}

/** Waits for the app's own reads and writes, which a launch does not await. */
const settled = (check: () => void | Promise<void>) =>
  vi.waitFor(
    async () => {
      await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 5)));
      await check();
    },
    { timeout: 15_000 },
  );

// The first load reads the shared packages, which is slow on a busy machine;
// every launch after it reloads the app's own modules alone.
beforeAll(async () => {
  await import("./MobileThreadsContext");
}, 240_000);

afterEach(() => {
  phone.reads = { list: 0, work: 0, code: 0, server: 0, host: [], older: 0 };
  phone.listedThrough = [];
  phone.followers = [];
  phone.older = undefined;
  phone.standing = { answered: false, standing: { actsAsHostPerson: false } };
  phone.asked = [];
  phone.standingGate = undefined;
  phone.gates.clear();
  phone.pageGate = undefined;
  phone.secure.clear();
  phone.files.clear();
  phone.projects = [{ projectId: "travel", name: "Travel" }];
});

// Each run waits for the app's own writes and reads, which are slow on a busy machine.
describe("the thread list after a restart", { timeout: 60_000 }, () => {
  it("remembers picked names only in memory for the same Full pairing", async () => {
    pairedWith("key-1", true);
    phone.inbox = { rows: [row], reachable: true, offline: [] };
    const app = await launch();
    const owner = { actsAsHostPerson: true };
    const library = () => app.threads().composerInserts(transport, owner);
    const tag = "@provider(10000000-0000-4000-8000-000000000001)";
    await act(async () => library()?.rememberAgentLabel?.(tag, "@[Personal]"));
    expect(library()?.agentLabels?.get(tag)).toBe("@[Personal]");
    expect(
      app.threads().composerInserts({ ...transport, hostId: laptop }, owner)?.agentLabels,
    ).toBeUndefined();
    expect(
      app.threads().composerInserts(transport, { ...owner, accessLevel: "read-only" }),
    ).toBeUndefined();
    pairedWith("key-2");
    await app.again();
    expect(library()?.agentLabels).toBeUndefined();
    pairedWith("key-1");
    await app.again();
    expect(library()?.agentLabels).toBeUndefined();
    await act(async () => library()?.rememberAgentLabel?.(tag, "@[Personal]"));
    await app.quit();
    const next = await launch();
    expect(next.threads().composerInserts(transport, owner)?.agentLabels).toBeUndefined();
    await next.quit();
  });

  it("seals edited snippets for one pairing and erases them when the computer rejects the phone", async () => {
    pairedWith("key-1", true);
    phone.inbox = { rows: [row], reachable: true, offline: [] };
    const first = await launch();
    const owner = { actsAsHostPerson: true };
    const library = () => first.threads().composerInserts(transport, owner);
    const file = "snippets.v1.sealed";
    await settled(() => expect(library()?.snippets).toEqual([]));
    expect(first.threads().composerInserts(transport, { actsAsHostPerson: false })).toBeUndefined();
    await act(async () => {
      library()?.changeSnippet(undefined, "Check this");
      library()?.changeSnippet("Check this", "Check this carefully");
      library()?.changeSnippet(undefined, "Delete this");
      library()?.changeSnippet("Delete this", undefined);
      library()?.changeSnippet(
        undefined,
        "use sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCD",
      );
    });
    expect(library()?.snippets).toEqual(["Check this carefully"]);
    expect(
      first.threads().composerInserts({ ...transport, hostId: laptop }, owner)?.snippets,
    ).toEqual([]);
    await settled(() => expect(phone.files.has(file)).toBe(true));
    expect(phone.files.get(file)).not.toContain("Check this");
    await first.quit();

    const second = await launch();
    await settled(() =>
      expect(second.threads().composerInserts(transport, owner)?.snippets).toEqual([
        "Check this carefully",
      ]),
    );
    phone.session = {
      ...(phone.session as object),
      hosts: [{ hostId: studio, hostKeyFingerprint: "key-1", keyId: "another-device-key" }],
    };
    await second.again();
    const replaced = () => second.threads().composerInserts(transport, owner);
    expect(replaced()?.snippets).toEqual([]);
    await settled(() => expect(phone.files.has(file)).toBe(false));
    await act(async () => replaced()?.changeSnippet(undefined, "New pairing"));
    await settled(() => expect(phone.files.has(file)).toBe(true));
    phone.session = {
      ...(phone.session as object),
      health: [{ hostId: studio, kind: "unauthorized" }],
      transports: [],
    };
    await second.again();
    expect(second.threads().composerInserts(transport, owner)).toBeUndefined();
    await settled(() => expect(phone.files.has(file)).toBe(false));
    expect(phone.secure.has("octant.snippets.key.v1")).toBe(false);
    await second.quit();
  });

  it("shares the page privacy read and forgets recent views when the vault unmounts", async () => {
    pairedWith("key-1");
    // The computer answers the list's privacy read and no other, so a page is
    // kept only on that answer. Counting the reads instead counted the drafts'
    // own, made a second after a launch, even by an app an earlier test quit.
    let answered = false;
    const answersOnce: MobileRemoteTransport = {
      ...transport,
      authenticatedFetch: async (request) => {
        if (request.path === "/api/person-memory") {
          if (answered) throw new Error("The computer was asked again.");
          answered = true;
        }
        return transport.authenticatedFetch(request);
      },
    };
    phone.session = { ...(phone.session as object), transports: [answersOnce] };
    phone.inbox = { rows: [row], reachable: true, offline: [] };
    const first = await launch();
    const views = first.threads().recentViews;
    const pairing = { hostId: studio, hostKeyFingerprint: "key-1", keyId: "device-key" };
    const view = {
      mode: "work",
      thread: { id: row.threadId } as ThreadWithFolderGrant,
      run: { turns: [], hasEarlier: true },
    } as const;
    await settled(() => {
      views?.keep(pairing, row.threadId, view);
      expect(views?.read(pairing, row)).toBe(view);
    });
    const pages = () => [...phone.files.keys()].filter((name) => name.startsWith("page-thread-"));
    expect(pages()).toEqual([]);
    await first.threads().keptPages?.noteThreadPage(studio, "work", row.threadId, {
      mode: "work",
      turns: [],
    });
    expect(pages()).toHaveLength(1);
    await first.quit();
    views?.keep(pairing, row.threadId, view);
    expect(views?.read(pairing, row)).toBeUndefined();
  });

  it.each(["work", "thread.folder"])(
    "restores a sealed %s reading position on restart and erases it when the host rejects the phone",
    async (prefix) => {
      pairedWith("key-1");
      phone.inbox = { rows: [row], reachable: true, offline: [] };
      const first = await launch();
      const { readingKey } = await import("./thread/readingPositions");
      const thread = readingKey(
        { hostId: studio, hostKeyFingerprint: "key-1", keyId: "device-key" },
        row,
      );
      const position = {
        rowKey: `${prefix}:reading-here`,
        offset: 32,
        oldest: `${prefix}:earlier`,
      };
      const file = "reading-positions.v1.sealed";
      await first.threads().readingPositions.restoring();
      first.threads().readingPositions.keep(thread, position);
      await first.threads().readingPositions.flush();
      await settled(() => expect(phone.files.has(file)).toBe(true));
      expect(phone.files.get(file)).not.toContain(position.rowKey);
      await first.quit();

      const second = await launch();
      await second.threads().readingPositions.restoring();
      expect(second.threads().readingPositions.read(thread)).toEqual({
        rowKey: "thread.folder:reading-here",
        offset: 32,
        oldest: "thread.folder:earlier",
      });
      phone.session = {
        ...(phone.session as object),
        health: [{ hostId: studio, kind: "unauthorized" }],
        transports: [],
      };
      await second.again();
      expect(second.threads().readingPositions.read(thread)).toBeUndefined();
      await settled(() => expect(phone.files.has(file)).toBe(false));
      expect(phone.secure.has("octant.reading-positions.key.v1")).toBe(false);
      await second.quit();
    },
  );

  it("seals unsent pull request reviews separately from saved pages and drops them on rejection", async () => {
    pairedWith("key-1");
    phone.inbox = { rows: [row], reachable: true, offline: [] };
    const first = await launch();
    const { emptyReview, reviewScope } = await import("../pulls/reviewDrafts");
    const scope = reviewScope(
      { hostId: studio, hostKeyFingerprint: "key-1", keyId: "device-key" },
      {
        hostId: studio,
        target: { projectId: "travel", repositoryOwner: "org", repositoryName: "repo", number: 12 },
      },
    );
    const file = "pull-request-reviews.v1.sealed";
    const draft = { ...emptyReview("abc", 3), comment: "Keep this on my phone" };
    first.threads().reviewDrafts.save(scope, draft);
    await first.quit();
    await settled(() => expect(phone.files.has(file)).toBe(true));
    expect(phone.files.get(file)).not.toContain(draft.comment);

    const second = await launch();
    await settled(() => expect(second.threads().reviewDrafts.read(scope)).toEqual(draft));
    phone.session = {
      ...(phone.session as object),
      health: [{ hostId: studio, kind: "unauthorized" }],
      transports: [],
    };
    await second.again();
    expect(second.threads().reviewDrafts.resumes()).toEqual([]);
    await settled(() => expect(phone.files.has(file)).toBe(false));
    expect(phone.secure.has("octant.pull-request-reviews.key.v1")).toBe(false);
    await second.quit();
  });

  it("keeps favorite and recent model ids sealed through restart and forgets them on re-pair", async () => {
    pairedWith("key-1", true);
    phone.inbox = { rows: [row], reachable: true, offline: [] };
    const first = await launch();
    await settled(() => expect(first.threads().modelPreferences(studio)).toBeDefined());
    const prefs = first.threads().modelPreferences(studio);
    await act(async () => {
      prefs?.toggle("a::private-id");
      for (const id of ["a", "b", "c", "d", "e", "f", "b"]) prefs?.record(id);
    });
    await settled(() => expect(phone.files.has("models.v1.sealed")).toBe(true));
    expect(phone.files.get("models.v1.sealed")).not.toContain("private-id");
    expect(first.threads().modelPreferences(laptop)?.favorites).toEqual([]);
    await first.quit();
    const second = await launch();
    await settled(() =>
      expect(second.threads().modelPreferences(studio)?.favorites).toEqual(["a::private-id"]),
    );
    expect(second.threads().modelPreferences(studio)?.recent).toEqual(["b", "f", "e", "d", "c"]);
    pairedWith("key-2");
    await second.again();
    expect(second.threads().modelPreferences(studio)?.favorites).toEqual([]);
    await settled(() => expect(phone.files.has("models.v1.sealed")).toBe(false));
    await second.quit();
  });

  it("is there while the computer cannot be reached, with its Project, and nothing readable on disk", async () => {
    pairedWith("key-1");
    phone.inbox = { rows: [row], reachable: true, offline: [] };
    const first = await launch();
    await vi.waitFor(() =>
      expect(first.threads().rows.map((entry) => entry.threadId)).toEqual(["plan-the-trip"]),
    );
    // The app writes the list after it shows it, so quitting waits for both
    // the row and its Project's name to be kept.
    await listKept();
    expect(first.threads().currentLists.has(transport)).toBe(true);
    first.quit();
    expect([...phone.files.values()].join("")).not.toContain("Plan the trip");

    phone.inbox = { rows: [], reachable: false, offline: [] };
    const later = await launch();
    await settled(() => expect(later.threads().rows[0]?.title).toBe("Plan the trip"));
    const [kept] = later.threads().rows;
    expect(kept?.live).toBeUndefined();
    expect(later.threads().currentLists.has(transport)).toBe(false);
    expect(kept === undefined ? undefined : later.threads().projectName(kept)).toBe("Travel");
    later.quit();
  });

  it("remembers Tools off from the list through a flagless refresh and restart without opening the thread", async () => {
    pairedWith("key-1", true);
    const chat = { ...row, mode: "chat" as const };
    const other = { ...chat, hostId: laptop };
    phone.standing = { answered: true, standing: { actsAsHostPerson: true } };
    phone.inbox = { rows: [{ ...chat, toolsOff: true }, row, other], reachable: true, offline: [] };
    const first = await launchRestored();
    expect(first.threads().knownToolsOff(studio, chat.threadId)).toBe(true);

    phone.inbox.rows = [chat, row, other];
    await act(async () => first.threads().refreshComputer(studio));
    expect(first.threads().rows.filter((entry) => entry.toolsOff)).toMatchObject([
      { hostId: studio, mode: "chat", threadId: chat.threadId },
    ]);
    expect(first.threads().knownToolsOff(laptop, chat.threadId)).toBe(false);
    await listKept();
    await first.quit();

    // The computer answers at launch with a newer title but still omits the flag.
    phone.inbox.rows = [{ ...chat, title: "New title" }, row, other];
    const later = await launchRestored();
    expect(later.threads().knownToolsOff(studio, chat.threadId)).toBe(true);
    expect(later.threads().rows.filter((entry) => entry.toolsOff)).toMatchObject([
      { hostId: studio, mode: "chat", title: "New title" },
    ]);
    await act(async () => later.threads().noteStanding(studio, { actsAsHostPerson: false }));
    expect(later.threads().rows.map((entry) => entry.title)).not.toContain("New title");
    expect(later.threads().rows).toHaveLength(2);
    await later.quit();
  });

  it("seals a transcript-confirmed restriction on a flagless list and forgets it on rejection", async () => {
    pairedWith("key-1");
    const chat = { ...row, mode: "chat" as const };
    phone.standing = { answered: true, standing: { actsAsHostPerson: true } };
    phone.inbox = { rows: [chat], reachable: true, offline: [] };
    const first = await launchRestored();
    await listKept();
    await act(async () => first.threads().noteToolsOff(studio, chat.threadId));
    await listKept();
    await first.quit();

    phone.inbox = { rows: [], reachable: false, offline: [] };
    phone.standing = { answered: false, standing: { actsAsHostPerson: false } };
    const later = await launchRestored();
    expect(later.threads().rows).toMatchObject([{ threadId: chat.threadId, toolsOff: true }]);
    expect(later.threads().knownToolsOff(studio, chat.threadId)).toBe(true);
    phone.session = {
      ...(phone.session as object),
      health: [{ hostId: studio, kind: "unauthorized" }],
      transports: [],
    };
    await later.again();
    expect(later.threads().rows).toEqual([]);
    expect(later.threads().knownToolsOff(studio, chat.threadId)).toBe(false);
    await settled(() => expect(phone.files.has("threads.v1.sealed")).toBe(false));
    expect(phone.secure.has("octant.threads.key.v1")).toBe(false);
    await later.quit();
  });

  it("ignores a Tools off list that arrives after the phone key changes", async () => {
    pairedWith("key-1");
    const chat = { ...row, mode: "chat" as const };
    phone.standing = { answered: true, standing: { actsAsHostPerson: true } };
    phone.inbox = { rows: [{ ...chat, toolsOff: true }], reachable: true, offline: [] };
    const gate = Promise.withResolvers<void>();
    phone.gates.set(studio, gate.promise);
    const app = await launchRestored();
    expect(app.threads().loading).toBe(true);

    phone.session = {
      ...(phone.session as object),
      hosts: [{ hostId: studio, hostKeyFingerprint: "key-1", keyId: "another-device-key" }],
    };
    // Let the replacement key finish its own unflagged read first.
    phone.gates.delete(studio);
    phone.inbox.rows = [chat];
    await app.again();
    await vi.waitFor(() => expect(app.threads().rows).toMatchObject([{ threadId: chat.threadId }]));
    expect(app.threads().knownToolsOff(studio, chat.threadId)).toBe(false);
    phone.inbox.rows = [{ ...chat, toolsOff: true }];
    await act(async () => gate.resolve());
    expect(app.threads().loading).toBe(false);
    expect(app.threads().knownToolsOff(studio, chat.threadId)).toBe(false);
    phone.inbox.rows = [chat];
    await act(async () => app.threads().refresh());
    expect(app.threads().rows).toMatchObject([{ threadId: chat.threadId }]);
    expect(app.threads().rows[0]?.toolsOff).toBeUndefined();
    await app.quit();
  });

  it("ignores a late host-person answer after replacing the phone key", async () => {
    pairedWith("key-1");
    const gate = Promise.withResolvers<void>();
    phone.standingGate = gate.promise;
    const app = await launchRestored();
    expect(phone.asked).toContain(studio);
    phone.session = {
      ...(phone.session as object),
      hosts: [{ hostId: studio, hostKeyFingerprint: "key-1", keyId: "another-device-key" }],
    };
    phone.standingGate = undefined;
    phone.standing = { answered: true, standing: { actsAsHostPerson: false } };
    await app.again();
    await vi.waitFor(() =>
      expect(app.threads().lastStanding(studio)?.actsAsHostPerson).toBe(false),
    );
    phone.standing = { answered: true, standing: { actsAsHostPerson: true } };
    await act(async () => gate.resolve());
    expect(app.threads().lastStanding(studio)?.actsAsHostPerson).toBe(false);
    await app.quit();
  });

  it("retains Tools off across older list reads only for the pairing that reported it", async () => {
    pairedWith("key-1", true);
    const chat = { ...row, mode: "chat" as const };
    phone.inbox = { rows: [chat, { ...chat, hostId: laptop }], reachable: true, offline: [] };
    phone.standing = { answered: true, standing: { actsAsHostPerson: true } };
    const app = await launch();
    const listed = (id: string) => app.threads().rows.find((entry) => entry.hostId === id);
    await settled(() => expect(app.threads().rows).toHaveLength(2));
    await act(async () => app.threads().noteToolsOff(studio, chat.threadId));
    await act(async () => app.threads().refresh());
    expect(listed(studio)?.toolsOff).toBe(true);
    expect(listed(laptop)?.toolsOff).toBeUndefined();

    await act(async () => app.threads().noteStanding(studio, { actsAsHostPerson: false }));
    expect(listed(studio)).toBeUndefined();
    expect(app.threads().knownToolsOff(studio, chat.threadId)).toBe(true);
    expect(listed(laptop)?.threadId).toBe(chat.threadId);

    pairedWith("key-2", true);
    await app.again();
    await act(async () => app.threads().refresh());
    expect(app.threads().knownToolsOff(studio, chat.threadId)).toBe(false);
    expect(listed(studio)?.threadId).toBe(chat.threadId);
    expect(listed(studio)?.toolsOff).toBeUndefined();
    app.quit();
  });

  it("still lets a message wait for a computer that said this phone may write there", async () => {
    pairedWith("key-1");
    phone.inbox = { rows: [row], reachable: true, offline: [] };
    const first = await launch();
    await act(async () => first.threads().noteStanding(studio, { actsAsHostPerson: true }));
    // Read the kept list as the app does, and wait until it holds the
    // standing: which of the app's writes landed last cannot be told apart
    // from outside, but what was kept can.
    // The app's own store and reader, so the check holds whatever the format.
    const { sealedThreads } = await import("./MobileThreadsContext");
    const { restoreKeptThreads } = await import("./keptThreads");
    const pairing = { hostId: studio, hostKeyFingerprint: "key-1", keyId: "device-key" };
    const keptStanding = async () =>
      restoreKeptThreads(await sealedThreads().load(), [pairing]).standings.get(studio);
    for (let turn = 0; turn < 400 && (await keptStanding()) === undefined; turn += 1)
      await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 5)));
    expect(await keptStanding()).toEqual({ actsAsHostPerson: true });
    first.quit();

    phone.inbox = { rows: [], reachable: false, offline: [] };
    const later = await launch();
    await settled(() =>
      expect(later.threads().lastStanding(studio)).toEqual({ actsAsHostPerson: true }),
    );
    later.quit();

    pairedWith("key-2");
    const repaired = await launchRestored();
    expect(repaired.threads().lastStanding(studio)).toBeUndefined();
    repaired.quit();
  });

  it("is kept, not written over, through a run that could not read it", async () => {
    pairedWith("key-1", true);
    phone.inbox = { rows: [row], reachable: true, offline: [] };
    await runOnce();

    // Its first read fails, the key store answers again, and the laptop answers
    // while the studio is out of reach.
    const laptopRow = { ...row, hostId: laptop, threadId: "pack" };
    phone.inbox = { rows: [laptopRow], reachable: true, offline: [studio] };
    phone.secureFailures = 1;
    try {
      (await launch()).quit();
    } finally {
      phone.secureFailures = 0;
    }
    phone.inbox = { rows: [], reachable: false, offline: [] };
    const later = await launch();
    await settled(() =>
      expect(later.threads().rows.map((entry) => entry.threadId)).toContain("plan-the-trip"),
    );
    later.quit();
  });

  it("comes back in the same run once a failed read is read again", async () => {
    pairedWith("key-1");
    phone.inbox = { rows: [row], reachable: true, offline: [] };
    await runOnce();

    phone.inbox = { rows: [], reachable: false, offline: [] };
    phone.secureFailures = 1;
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const later = await launch();
      expect(later.threads().rows).toEqual([]);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
      });
      await later.again();
      await settled(() =>
        expect(later.threads().rows.map((entry) => entry.threadId)).toEqual(["plan-the-trip"]),
      );
      later.quit();
    } finally {
      vi.useRealTimers();
      phone.secureFailures = 0;
    }
  });

  it("gives way to what the computer says once it answers", async () => {
    pairedWith("key-1");
    phone.inbox = { rows: [row], reachable: true, offline: [] };
    await runOnce();

    phone.inbox = { rows: [], reachable: true, offline: [] };
    const later = await launchRestored();
    expect(later.threads().rows).toEqual([]);
    later.quit();
  });

  it("is not shown for a computer paired again under another key", async () => {
    pairedWith("key-1");
    phone.inbox = { rows: [row], reachable: true, offline: [] };
    await runOnce();

    pairedWith("key-2");
    phone.inbox = { rows: [], reachable: false, offline: [] };
    const later = await launchRestored();
    expect(later.threads().rows).toEqual([]);
    later.quit();
  });

  it("keeps nothing read under a pairing the computer was paired again from, while the app runs", async () => {
    pairedWith("key-1");
    phone.inbox = { rows: [row], reachable: true, offline: [] };
    const running = await launch();
    await vi.waitFor(() => expect(running.threads().rows).toHaveLength(1));
    phone.inbox = { rows: [], reachable: false, offline: [] };
    pairedWith("key-2");
    await running.again();
    expect(running.threads().rows).toEqual([]);
    running.quit();

    const later = await launchRestored();
    expect(later.threads().rows).toEqual([]);
    later.quit();
  });

  it("does not bring back Project names a computer no longer has", async () => {
    pairedWith("key-1");
    phone.inbox = { rows: [row], reachable: true, offline: [] };
    await runOnce();

    phone.inbox = { rows: [], reachable: true, offline: [] };
    phone.projects = [];
    const later = await launchRestored();
    expect(later.threads().projects).toEqual([]);
    later.quit();
  });
});

describe("the thread list's reads", { timeout: 60_000 }, () => {
  const seen = (sequence: number, threadId = "plan-the-trip"): MobileInboxRow => ({
    ...row,
    mode: "code",
    threadId,
    lastSequence: sequence,
  });
  const find = (app: Awaited<ReturnType<typeof launch>>, threadId: string) =>
    app.threads().rows.find((entry) => entry.threadId === threadId);

  it("keeps every row object when a refresh finds the threads unchanged", async () => {
    pairedWith("key-1");
    phone.inbox = { rows: [seen(5), seen(5, "pack")], reachable: true, offline: [] };
    const app = await launch();
    await vi.waitFor(() => expect(app.threads().rows).toHaveLength(2));
    const before = app.threads().rows;
    await act(async () => app.threads().refresh());
    expect(app.threads().rows).toHaveLength(2);
    expect(app.threads().rows[0]).toBe(before[0]);
    expect(app.threads().rows[1]).toBe(before[1]);
    app.quit();
  });

  it("changes only the row of the thread that was just read", async () => {
    pairedWith("key-1");
    phone.inbox = { rows: [seen(5), seen(5, "pack")], reachable: true, offline: [] };
    const app = await launch();
    await vi.waitFor(() => expect(app.threads().rows).toHaveLength(2));
    // Both moved on after the phone first saw them.
    phone.inbox = { rows: [seen(9), seen(9, "pack")], reachable: true, offline: [] };
    await act(async () => app.threads().refresh());
    expect(find(app, "plan-the-trip")?.unread).toBe(true);
    const other = find(app, "pack");
    expect(other?.unread).toBe(true);
    const opened = find(app, "plan-the-trip");
    await act(async () => app.threads().reading(opened));
    expect(find(app, "plan-the-trip")?.unread).toBeUndefined();
    expect(find(app, "pack")).toBe(other);
    app.quit();
  });

  it("lists a computer's threads as soon as it answers while another is still loading", async () => {
    pairedWith("key-1", true);
    let open: () => void = () => undefined;
    phone.gates.set(
      laptop,
      new Promise<void>((resolve) => {
        open = resolve;
      }),
    );
    phone.inbox = {
      rows: [seen(5), { ...seen(5, "pack"), hostId: laptop }],
      reachable: true,
      offline: [],
    };
    const app = await launch();
    await vi.waitFor(() =>
      expect(app.threads().rows.map((entry) => entry.threadId)).toEqual(["plan-the-trip"]),
    );
    expect(app.threads().loading).toBe(true);
    open();
    await vi.waitFor(() => expect(app.threads().rows).toHaveLength(2));
    app.quit();
  });

  it("reads each computer's Projects once, and again only on a pull", async () => {
    pairedWith("key-1");
    phone.inbox = { rows: [seen(5)], reachable: true, offline: [] };
    const app = await launch();
    await vi.waitFor(() => expect(phone.reads).toMatchObject({ work: 1, code: 1, server: 1 }));
    await act(async () => app.threads().refreshIfStale());
    await act(async () => app.threads().refresh());
    await vi.waitFor(() => expect(phone.reads).toMatchObject({ work: 2, code: 2, server: 2 }));
    app.quit();
  });

  describe("on returning to a list", () => {
    let skew = 0;
    const realNow = Date.now.bind(Date);
    afterEach(() => {
      skew = 0;
      vi.restoreAllMocks();
    });
    const later = (ms: number) => {
      skew += ms;
      vi.spyOn(Date, "now").mockImplementation(() => realNow() + skew);
    };

    it("reads nothing within ten seconds, still reads on a pull, and still marks the thread just left as read", async () => {
      pairedWith("key-1");
      phone.inbox = { rows: [seen(5)], reachable: true, offline: [] };
      const app = await launch();
      await vi.waitFor(() => expect(app.threads().rows).toHaveLength(1));
      phone.inbox = { rows: [seen(9)], reachable: true, offline: [] };
      await act(async () => app.threads().refresh());
      // The person opens it, and leaves it while it moves on to 12.
      await act(async () => app.threads().reading(find(app, "plan-the-trip")));
      await act(async () => app.threads().reading(undefined));
      phone.inbox = { rows: [seen(12)], reachable: true, offline: [] };
      const reads = phone.reads.list;

      await act(async () => app.threads().refreshIfStale());
      expect(phone.reads.list).toBe(reads);
      expect(find(app, "plan-the-trip")?.unread).toBeUndefined();

      // Another thread opened and left meanwhile does not take its place.
      await act(async () => app.threads().reading(find(app, "plan-the-trip")));
      await act(async () => app.threads().reading(undefined));
      later(11_000);
      await act(async () => app.threads().refreshIfStale());
      expect(phone.reads.list).toBe(reads + 1);
      expect(find(app, "plan-the-trip")).toMatchObject({ lastSequence: 12 });
      expect(find(app, "plan-the-trip")?.unread).toBeUndefined();

      await act(async () => app.threads().refresh());
      expect(phone.reads.list).toBe(reads + 2);
      app.quit();
    });
  });
});

describe("the thread list while it is in front", { timeout: 60_000 }, () => {
  const standing = { actsAsHostPerson: true } as const;
  const code = (threadId: string, sequence = 3): MobileInboxRow => ({
    ...row,
    mode: "code",
    threadId,
    lastSequence: sequence,
  });
  /** The feed the app holds to one computer, once it is held. */
  const feedOf = async (hostId: string) => {
    await vi.waitFor(() =>
      expect(phone.followers.some((entry) => entry.client.hostId === hostId)).toBe(true),
    );
    const feed = phone.followers.find((entry) => entry.client.hostId === hostId);
    if (feed === undefined) throw new Error("No feed was held.");
    return feed;
  };

  it("forgets recent views only for modes covered by a complete followed read", async () => {
    pairedWith("key-1");
    phone.inbox = { rows: [row], reachable: true, offline: [] };
    const app = await launch();
    await act(async () => app.threads().noteStanding(studio, standing));
    let release = () => {};
    await act(async () => {
      release = app.threads().follow();
    });
    const feed = await feedOf(studio);
    const views = app.threads().recentViews;
    const pairing = { hostId: studio, hostKeyFingerprint: "key-1", keyId: "device-key" };
    views?.keep(pairing, row.threadId, {
      mode: "work",
      thread: { id: row.threadId } as ThreadWithFolderGrant,
      run: { turns: [], hasEarlier: false },
    });
    phone.inbox.rows = [];
    await act(async () => {
      feed.onOpen();
      feed.onChange({ modes: new Set(["code"]), projects: false });
    });
    await vi.waitFor(() => expect(phone.reads.host).toEqual([studio]));
    expect(views?.read(pairing, row)).toBeDefined();
    await act(async () => feed.onChange({ modes: new Set(["work"]), projects: false }));
    // Leaving the list flushes the second notice inside the coalescing window.
    await act(async () => release());
    await vi.waitFor(() => expect(views?.read(pairing, row)).toBeUndefined());
    await app.quit();
  });

  it("lists a thread that starts on a computer without a pull", async () => {
    pairedWith("key-1");
    phone.inbox = { rows: [code("first")], reachable: true, offline: [] };
    const app = await launch();
    await vi.waitFor(() => expect(app.threads().rows).toHaveLength(1));
    await act(async () => app.threads().noteStanding(studio, standing));
    let release: () => void = () => undefined;
    await act(async () => {
      release = app.threads().follow();
    });
    const feed = await feedOf(studio);
    const lists = phone.reads.list;

    phone.inbox = { rows: [code("first"), code("second")], reachable: true, offline: [] };
    await act(async () => {
      feed.onOpen();
      feed.onChange({ modes: new Set(["code"]), projects: false });
    });
    await vi.waitFor(() => expect(app.threads().rows).toHaveLength(2));
    // Only that computer was read, and not through the whole fan-out.
    expect(phone.reads.host).toEqual([studio]);
    expect(phone.reads.list).toBe(lists);

    // With no list in front, no feed is held.
    await act(async () => release());
    expect(feed.signal.aborted).toBe(true);
    app.quit();
  });

  it("keeps each computer's stream when a second thread follows over the list", async () => {
    pairedWith("key-1");
    phone.inbox = { rows: [code("first")], reachable: true, offline: [] };
    const app = await launch();
    await vi.waitFor(() => expect(app.threads().rows).toHaveLength(1));
    await act(async () => app.threads().noteStanding(studio, standing));
    let releaseList: () => void = () => undefined;
    await act(async () => {
      releaseList = app.threads().follow();
    });
    const feed = await feedOf(studio);
    let releaseThread: () => void = () => undefined;
    await act(async () => {
      releaseThread = app.threads().follow();
    });
    await act(async () => releaseList());
    expect(phone.followers).toHaveLength(1);
    expect(feed.signal.aborted).toBe(false);
    await act(async () => releaseThread());
    expect(feed.signal.aborted).toBe(true);
    app.quit();
  });

  it("tells an open thread's cards when its stream is open, and what the stream says", async () => {
    pairedWith("key-1");
    const app = await launch();
    const notices = app.notices();
    await act(async () => app.threads().noteStanding(studio, standing));
    let release: () => void = () => undefined;
    await act(async () => {
      release = app.threads().follow();
    });
    const feed = await feedOf(studio);
    const heard = vi.fn();
    notices?.subscribe(studio, heard);
    expect(notices?.isOpen(studio)).toBe(false);

    const ask = { modes: "all", projects: false, asks: true } as const;
    await act(async () => {
      feed.onOpen(true);
      feed.onChange(ask);
    });
    expect(notices?.isOpen(studio)).toBe(true);
    expect(heard.mock.calls).toEqual([[ask]]);

    await act(async () => feed.onDrop());
    expect(notices?.isOpen(studio)).toBe(false);

    await act(async () => {
      feed.onOpen(true);
      release();
    });
    expect(notices?.isOpen(studio)).toBe(false);
    // A stream let go says nothing more, however late it ends.
    feed.onOpen(false);
    expect(notices?.isOpen(studio)).toBe(false);
    app.quit();
  });

  it("follows a newly paired computer once it says this phone acts as its person, with no thread opened", async () => {
    pairedWith("key-1");
    phone.standing = { answered: true, standing: { actsAsHostPerson: true } };
    phone.inbox = { rows: [code("first")], reachable: true, offline: [] };
    const app = await launch();
    await vi.waitFor(() => expect(app.threads().lastStanding(studio)).toEqual(standing));
    expect(phone.asked).toEqual([studio]);
    await act(async () => {
      app.threads().follow();
    });
    const feed = await feedOf(studio);
    expect(feed.signal.aborted).toBe(false);
    app.quit();
  });

  it("holds no feed for a computer whose session does not act as the person, and none that refused it", async () => {
    pairedWith("key-1");
    phone.inbox = { rows: [code("first")], reachable: true, offline: [] };
    const app = await launch();
    await vi.waitFor(() => expect(app.threads().rows).toHaveLength(1));
    await act(async () => {
      app.threads().follow();
    });
    expect(phone.followers).toEqual([]);

    await act(async () => app.threads().noteStanding(studio, standing));
    const feed = await feedOf(studio);
    await act(async () => feed.onRefused());
    // Following again does not ask the computer that refused.
    phone.followers = [];
    await act(async () => {
      app.threads().follow();
    });
    expect(phone.followers).toEqual([]);
    app.quit();
  });

  describe("on returning to Threads", () => {
    let skew = 0;
    const realNow = Date.now.bind(Date);
    afterEach(() => {
      skew = 0;
      vi.restoreAllMocks();
    });
    const later = (ms: number) => {
      skew += ms;
      vi.spyOn(Date, "now").mockImplementation(() => realNow() + skew);
    };

    it("reads nothing from a computer whose feed stayed open since its last read, and still marks the thread just left as read", async () => {
      pairedWith("key-1", true);
      phone.inbox = {
        rows: [code("first", 5), { ...code("other"), hostId: laptop }],
        reachable: true,
        offline: [],
      };
      const app = await launch();
      await vi.waitFor(() => expect(app.threads().rows).toHaveLength(2));
      await act(async () => app.threads().noteStanding(studio, standing));
      await act(async () => {
        app.threads().follow();
      });
      const feed = await feedOf(studio);
      // The feed opens, and a notice reads the computer after that.
      await act(async () => feed.onOpen());
      phone.inbox = {
        rows: [code("first", 9), { ...code("other"), hostId: laptop }],
        reachable: true,
        offline: [],
      };
      await act(async () => feed.onChange({ modes: "all", projects: false }));
      await vi.waitFor(() =>
        expect(app.threads().rows.find((entry) => entry.threadId === "first")).toMatchObject({
          lastSequence: 9,
          unread: true,
        }),
      );
      const opened = app.threads().rows.find((entry) => entry.threadId === "first");
      await act(async () => app.threads().reading(opened));
      await act(async () => app.threads().reading(undefined));
      phone.inbox = {
        rows: [code("first", 12), { ...code("other"), hostId: laptop }],
        reachable: true,
        offline: [],
      };
      phone.reads.host = [];
      const lists = phone.reads.list;

      later(11_000);
      await act(async () => app.threads().refreshIfStale());
      // The laptop's feed is not followed, so it is read; the studio's is not.
      expect(phone.reads.host).toEqual([laptop]);
      expect(phone.reads.list).toBe(lists);
      expect(
        app.threads().rows.find((entry) => entry.threadId === "first")?.unread,
      ).toBeUndefined();

      // Once its feed drops, no computer is followed, so every one is read again.
      await act(async () => feed.onDrop());
      later(11_000);
      await act(async () => app.threads().refreshIfStale());
      expect(phone.reads.list).toBe(lists + 1);
      // A pull reads every computer whatever its feed says.
      await act(async () => feed.onOpen());
      await act(async () => app.threads().refresh());
      expect(phone.reads.list).toBe(lists + 2);
      app.quit();
    });
  });

  it("asks a computer for its bounded list from the first read after a launch, and stops once it says this phone is narrower", async () => {
    pairedWith("key-1");
    phone.inbox = { rows: [code("first")], reachable: true, offline: [] };
    phone.older = { count: 4, rows: [] };
    // The computer answers how it treats the phone only after the first read.
    let answer: () => void = () => undefined;
    phone.standingGate = new Promise<void>((resolve) => {
      answer = resolve;
    });
    phone.standing = { answered: true, standing: { actsAsHostPerson: false } };
    const app = await launch();
    await vi.waitFor(() => expect(app.threads().olderSettledByHost.get(studio)).toBe(4));
    expect(phone.listedThrough[0]).toEqual([studio]);

    await act(async () => answer());
    await vi.waitFor(() =>
      expect(app.threads().lastStanding(studio)).toEqual({ actsAsHostPerson: false }),
    );
    await act(async () => app.threads().refresh());
    expect(phone.listedThrough.at(-1)).toEqual([]);
    app.quit();
  });

  it("reads a computer whole when a narrowed read finds settled threads held back that its last whole read did not", async () => {
    pairedWith("key-1");
    phone.inbox = { rows: [code("first")], reachable: true, offline: [] };
    const app = await launch();
    await vi.waitFor(() => expect(app.threads().rows).toHaveLength(1));
    await act(async () => app.threads().noteStanding(studio, standing));
    await act(async () => {
      app.threads().follow();
    });
    const feed = await feedOf(studio);
    expect(app.threads().olderSettledByHost.size).toBe(0);

    // A thread settled on the computer pushed an older one past the bound.
    phone.older = { count: 1, rows: [] };
    await act(async () => {
      feed.onOpen();
      feed.onChange({ modes: new Set(["code"]), projects: false });
    });
    await vi.waitFor(() => expect(app.threads().olderSettledByHost.get(studio)).toBe(1));
    expect(phone.reads.host).toEqual([studio, studio]);
    app.quit();
  });

  const settledCode = (
    threadId: string,
    completedAt = "2026-01-01T00:00:00.000Z",
  ): MobileInboxRow => ({
    hostId: studio,
    mode: "code",
    status: "active",
    threadId,
    title: threadId,
    freshness: completedAt,
    completedAt,
  });

  it("keeps a displaced thread reachable when one mode moves the shared settled boundary", async () => {
    pairedWith("key-1");
    const displaced = settledCode("same", "2026-01-02T00:00:00.000Z");
    const earlier = {
      ...displaced,
      mode: "work" as const,
      completedAt: "2026-01-01T00:00:00.000Z",
    };
    phone.inbox = { rows: [displaced], reachable: true, offline: [] };
    phone.standing = { answered: true, standing };
    phone.older = { count: 1, rows: [earlier] };
    const app = await launch();
    await vi.waitFor(() => expect(app.threads().olderSettledByHost.get(studio)).toBe(1));
    await act(async () => {
      app.threads().follow();
    });
    const feed = await feedOf(studio);
    phone.inbox.rows = [settledCode("newest", "2026-01-03T00:00:00.000Z")];
    phone.older = { count: 2, before: "cursor-2", rows: [displaced, earlier] };
    await act(async () => {
      feed.onOpen();
      feed.onChange({ modes: new Set(["code"]), projects: false });
    });
    await vi.waitFor(() => expect(app.threads().olderSettledByHost.get(studio)).toBe(2));
    expect(phone.reads.host).toEqual([studio]);
    await act(async () => app.threads().loadOlderSettled());
    expect(app.threads().rows.map((item) => [item.mode, item.threadId])).toEqual(
      expect.arrayContaining([
        ["code", "newest"],
        ["code", "same"],
        ["work", "same"],
      ]),
    );
    expect(app.threads().rows).toHaveLength(3);
    expect(app.threads().olderSettledByHost.size).toBe(0);
    app.quit();
  });

  it("rejects a pending page when the count changes behind the same cursor", async () => {
    pairedWith("key-1");
    phone.inbox = { rows: [code("first")], reachable: true, offline: [] };
    phone.older = { count: 1, rows: [settledCode("removed")] };
    const app = await launch();
    await vi.waitFor(() => expect(app.threads().olderSettledByHost.get(studio)).toBe(1));
    const gate = Promise.withResolvers<void>();
    phone.pageGate = gate.promise;
    const loading = app.threads().loadOlderSettled();
    phone.older = { count: 2, rows: [settledCode("second"), settledCode("third")] };
    await act(async () => app.threads().refresh());
    await act(async () => {
      gate.resolve();
      await loading;
    });
    expect(app.threads().olderSettledByHost.get(studio)).toBe(2);
    expect(app.threads().rows.map((item) => item.threadId)).toEqual(["first"]);
    await act(async () => app.threads().loadOlderSettled());
    expect(app.threads().rows).toHaveLength(3);
    app.quit();
  });

  it("keeps a loaded page across an unchanged refresh and displays overlapping pages once", async () => {
    pairedWith("key-1");
    phone.inbox = { rows: [code("first")], reachable: true, offline: [] };
    phone.older = { count: 4, rows: [settledCode("second")], next: "cursor-2" };
    const app = await launch();
    await vi.waitFor(() => expect(app.threads().olderSettledByHost.get(studio)).toBe(4));
    await act(async () => app.threads().loadOlderSettled());
    await act(async () => app.threads().refresh());
    expect(app.threads().olderSettledByHost.get(studio)).toBe(3);
    phone.older = {
      count: 4,
      before: "cursor-2",
      rows: [settledCode("second"), settledCode("third")],
      next: "cursor-3",
    };
    await act(async () => app.threads().loadOlderSettled());
    expect(app.threads().olderSettledByHost.get(studio)).toBe(2);
    phone.older = {
      count: 4,
      before: "cursor-3",
      rows: [settledCode("fourth"), settledCode("fifth")],
    };
    await act(async () => app.threads().loadOlderSettled());
    expect(
      app
        .threads()
        .rows.map((item) => item.threadId)
        .sort(),
    ).toEqual(["fifth", "first", "fourth", "second", "third"]);
    expect(app.threads().olderSettledByHost.size).toBe(0);
    app.quit();
  });

  it("loads older settled threads on request and never keeps them", async () => {
    pairedWith("key-1");
    const older: MobileInboxRow = {
      ...code("long-ago"),
      title: "Long ago",
      completedAt: "2026-01-01T00:00:00.000Z",
    };
    phone.inbox = { rows: [code("first")], reachable: true, offline: [] };
    phone.older = { count: 3, rows: [older] };
    const app = await launch();
    await vi.waitFor(() => expect(app.threads().olderSettledByHost.get(studio)).toBe(3));
    expect(app.threads().rows.map((entry) => entry.threadId)).toEqual(["first"]);

    await act(async () => app.threads().loadOlderSettled());
    expect(phone.reads.older).toBe(1);
    expect(
      app
        .threads()
        .rows.map((entry) => entry.threadId)
        .sort(),
    ).toEqual(["first", "long-ago"]);

    // What the phone keeps for a restart holds the list read, not the older page.
    const { sealedThreads } = await import("./MobileThreadsContext");
    await settled(async () => {
      const text = await sealedThreads().load();
      expect(text).toContain("first");
      expect(text).not.toContain("Long ago");
    });
    app.quit();
  });

  it("shows an older settled page once however often Show older settled is pressed while it loads", async () => {
    pairedWith("key-1");
    const older: MobileInboxRow = { ...code("long-ago"), completedAt: "2026-01-01T00:00:00.000Z" };
    phone.inbox = { rows: [code("first")], reachable: true, offline: [] };
    phone.older = { count: 3, rows: [older] };
    const app = await launch();
    await vi.waitFor(() => expect(app.threads().olderSettledByHost.get(studio)).toBe(3));
    let open: () => void = () => undefined;
    phone.pageGate = new Promise<void>((resolve) => {
      open = resolve;
    });

    let first: Promise<void> = Promise.resolve();
    let second: Promise<void> = Promise.resolve();
    await act(async () => {
      first = app.threads().loadOlderSettled();
      second = app.threads().loadOlderSettled();
    });
    await act(async () => {
      open();
      await Promise.all([first, second]);
    });
    expect(
      app
        .threads()
        .rows.map((entry) => entry.threadId)
        .sort(),
    ).toEqual(["first", "long-ago"]);
    app.quit();
  });

  it("drops the older settled pages it loaded once the computer is paired again", async () => {
    pairedWith("key-1");
    const older: MobileInboxRow = { ...code("long-ago"), completedAt: "2026-01-01T00:00:00.000Z" };
    phone.inbox = { rows: [code("first")], reachable: true, offline: [] };
    phone.older = { count: 3, rows: [older] };
    const app = await launch();
    await vi.waitFor(() => expect(app.threads().olderSettledByHost.get(studio)).toBe(3));
    await act(async () => app.threads().loadOlderSettled());
    expect(app.threads().rows).toHaveLength(2);

    phone.inbox = { rows: [], reachable: false, offline: [] };
    pairedWith("key-2");
    await app.again();
    expect(app.threads().rows).toEqual([]);
    expect(app.threads().olderSettledByHost.size).toBe(0);
    app.quit();
  });

  it("does not bring back an older settled page that was still loading when the computer was paired again", async () => {
    pairedWith("key-1");
    const older: MobileInboxRow = { ...code("long-ago"), completedAt: "2026-01-01T00:00:00.000Z" };
    phone.inbox = { rows: [code("first")], reachable: true, offline: [] };
    phone.older = { count: 3, rows: [older] };
    const app = await launch();
    await vi.waitFor(() => expect(app.threads().olderSettledByHost.get(studio)).toBe(3));
    let open: () => void = () => undefined;
    phone.pageGate = new Promise<void>((resolve) => {
      open = resolve;
    });
    let loading: Promise<void> = Promise.resolve();
    await act(async () => {
      loading = app.threads().loadOlderSettled();
    });

    // Paired again, the computer offers the same shelf under the new pairing.
    phone.inbox = { rows: [code("first")], reachable: true, offline: [] };
    pairedWith("key-2");
    await app.again();
    await act(async () => app.threads().refresh());
    await act(async () => {
      open();
      await loading;
    });
    expect(app.threads().rows.map((entry) => entry.threadId)).toEqual(["first"]);
    app.quit();
  });

  it("reads a computer whose notice was still held when the list stopped following it", async () => {
    pairedWith("key-1");
    phone.inbox = { rows: [code("first")], reachable: true, offline: [] };
    const app = await launch();
    await vi.waitFor(() => expect(app.threads().rows).toHaveLength(1));
    await act(async () => app.threads().noteStanding(studio, standing));
    let release: () => void = () => undefined;
    await act(async () => {
      release = app.threads().follow();
    });
    const feed = await feedOf(studio);
    await act(async () => {
      feed.onOpen();
      feed.onChange({ modes: new Set(["code"]), projects: false });
    });
    await vi.waitFor(() => expect(phone.reads.host).toEqual([studio]));

    // A second notice lands inside the five-second window, then the list goes.
    phone.inbox = { rows: [code("first"), code("second")], reachable: true, offline: [] };
    await act(async () => feed.onChange({ modes: new Set(["code"]), projects: false }));
    await act(async () => release());
    await vi.waitFor(() => expect(app.threads().rows).toHaveLength(2));
    app.quit();
  });

  it("keeps what a computer's notice read when a slower whole read that began before it lands", async () => {
    pairedWith("key-1");
    phone.inbox = { rows: [code("first")], reachable: true, offline: [] };
    const app = await launch();
    await vi.waitFor(() => expect(app.threads().rows).toHaveLength(1));
    await act(async () => app.threads().noteStanding(studio, standing));
    await act(async () => {
      app.threads().follow();
    });
    const feed = await feedOf(studio);

    // A pull starts and the computer is slow to answer it.
    let open: () => void = () => undefined;
    phone.gates.set(
      studio,
      new Promise<void>((resolve) => {
        open = resolve;
      }),
    );
    let pull: Promise<void> = Promise.resolve();
    await act(async () => {
      pull = app.threads().refresh();
    });
    // Meanwhile a notice reads the computer, which has a new thread.
    phone.inbox = { rows: [code("first"), code("second")], reachable: true, offline: [] };
    await act(async () => {
      feed.onOpen();
      feed.onChange({ modes: "all", projects: false });
    });
    await vi.waitFor(() => expect(app.threads().rows).toHaveLength(2));

    // The pull's answer was what the computer held before the notice.
    phone.inbox = { rows: [code("first")], reachable: true, offline: [] };
    await act(async () => {
      open();
      await pull;
    });
    expect(
      app
        .threads()
        .rows.map((entry) => entry.threadId)
        .sort(),
    ).toEqual(["first", "second"]);
    app.quit();
  });
});

const draftKey = (fingerprint: string, thread = "plan-the-trip") =>
  `${fingerprint}:${studio}:work:${thread}`;
const DRAFT_WORDS = "Book the hotel near the station";

/** Waits until the sealed file holds these words, as read back through the app's own store. */
async function draftKept() {
  await settled(() => expect(phone.files.has("drafts.v1.sealed")).toBe(true));
}

describe("unsent drafts after a restart", { timeout: 60_000 }, () => {
  it("brings back a thread's unsent draft after a restart, with nothing readable on disk", async () => {
    pairedWith("key-1");
    phone.inbox = { rows: [row], reachable: true, offline: [] };
    const first = await launch();
    await act(async () => {
      const { drafts } = first.threads();
      drafts.keep(draftKey("key-1"), DRAFT_WORDS);
      drafts.keepFileMentions(draftKey("key-1"), ["src/trip.ts"]);
      drafts.noteUnanswered(draftKey("key-1"), { words: DRAFT_WORDS, id: "message-1" });
      drafts.noteMayBeSent(draftKey("key-1"), DRAFT_WORDS);
    });
    await draftKept();
    first.quit();
    expect([...phone.files.values()].join("")).not.toContain("hotel");

    phone.inbox = { rows: [], reachable: false, offline: [] };
    const later = await launch();
    await settled(() => expect(later.threads().drafts.read(draftKey("key-1"))).toBe(DRAFT_WORDS));
    const { drafts } = later.threads();
    expect(drafts.readFileMentions(draftKey("key-1"))).toEqual(["src/trip.ts"]);
    expect(drafts.unanswered(draftKey("key-1"))).toEqual({ words: DRAFT_WORDS, id: "message-1" });
    expect(drafts.mayBeSent(draftKey("key-1"))).toBe(DRAFT_WORDS);
    later.quit();
  });

  it("never sends a restored draft: the computer receives no message until Send", async () => {
    pairedWith("key-1");
    phone.inbox = { rows: [row], reachable: true, offline: [] };
    const first = await launch();
    await act(async () => first.threads().drafts.keep(draftKey("key-1"), DRAFT_WORDS));
    await draftKept();
    first.quit();

    asked.length = 0;
    const later = await launch();
    await settled(() => expect(later.threads().drafts.read(draftKey("key-1"))).toBe(DRAFT_WORDS));
    await act(async () => later.threads().refresh());
    // The check below reads real paths: the app did ask its computer something.
    expect(asked.length).toBeGreaterThan(0);
    expect(
      asked.filter(
        (path) => /commands|chat|turn|message/i.test(path) && !/person-memory/.test(path),
      ),
    ).toEqual([]);
    expect(phone.files.has("outbox.v1.sealed")).toBe(false);
    later.quit();
  });

  it("drops kept drafts and saved pages when their computer is removed from the phone", async () => {
    pairedWith("key-1");
    phone.inbox = { rows: [row], reachable: true, offline: [] };
    const first = await launch();
    await act(async () => {
      first.threads().drafts.keep(draftKey("key-1"), DRAFT_WORDS);
      // A pull request page, as the detail screen saves it after a read.
      await first
        .threads()
        .keptPages?.notePullRequestPage(studio, "project:acme/octant#7", { view: {} as never });
    });
    await draftKept();
    await settled(() => expect(phone.files.has("pages.v1.sealed")).toBe(true));
    first.quit();

    phone.session = { ...(phone.session as object), hosts: [], transports: [] };
    const later = await launch();
    await settled(() => expect(phone.files.has("drafts.v1.sealed")).toBe(false));
    expect([...phone.files.keys()].filter((name) => name.startsWith("page"))).toEqual([]);
    later.quit();
  });

  it("keeps a saved page through a failed or partial read, and drops it once a complete read no longer holds the thread", async () => {
    pairedWith("key-1");
    // The computer answers its Leave no trace list, without which no thread page is kept.
    const untracedNothing: MobileRemoteTransport = {
      hostId: studio,
      authenticatedFetch: async () => Response.json({ kind: "person-memory", untracedThreads: [] }),
    };
    phone.session = { ...(phone.session as object), transports: [untracedNothing] };
    phone.inbox = { rows: [row], reachable: true, offline: [] };
    const app = await launch();
    await vi.waitFor(() => expect(app.threads().rows).toHaveLength(1));
    const saved = () => app.threads().keptPages?.threadPage(studio, "work", row.threadId);
    await act(async () =>
      app
        .threads()
        .keptPages?.noteThreadPage(studio, "work", row.threadId, { mode: "work", turns: [] }),
    );
    expect(await saved()).toBeDefined();
    const readAgain = async () => {
      await act(async () => app.threads().refresh());
      // A page is dropped after the read lands, so this gives it time to go.
      await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 50)));
    };

    phone.inbox = { rows: [], reachable: true, offline: [studio] };
    await readAgain();
    expect(await saved()).toBeDefined();

    phone.inbox = { rows: [], reachable: true, offline: [], partial: [studio] };
    await readAgain();
    expect(await saved()).toBeDefined();

    phone.inbox = { rows: [], reachable: true, offline: [] };
    await readAgain();
    await settled(async () => expect(await saved()).toBeUndefined());
    app.quit();
  });

  it("drops a draft only when its computer says the thread was deleted or purged", async () => {
    pairedWith("key-1");
    const id = (end: string) => `00000000-0000-4000-8000-0000000000${end}`;
    const [olderWork, purgedWork] = [id("01"), id("02")];
    let answers = false;
    const host: MobileRemoteTransport = {
      hostId: studio,
      authenticatedFetch: async ({ path }) => {
        if (!answers) throw new Error("The computer cannot be reached.");
        if (path === "/api/person-memory")
          return Response.json({ kind: "person-memory", untracedThreads: [] });
        if (path === "/api/chat/threads/purged-chat/window")
          return Response.json(
            { category: "invalid", message: "Chat thread was not found." },
            { status: 400 },
          );
        if (path === "/api/work/threads/bootstrap")
          return Response.json({
            threads: [
              {
                id: olderWork,
                projectId: id("10"),
                title: "Settled long ago",
                lifecycle: "active",
                providerInstanceId: id("20"),
                modelId: "model-a",
                version: 1,
                createdAt: row.freshness,
                updatedAt: row.freshness,
              },
            ],
          });
        if (path === "/api/projects/bootstrap") return Response.json({ archived: [] });
        return Response.json({});
      },
    };
    phone.session = { ...(phone.session as object), transports: [host] };
    // None of the drafted threads is on the computer's bounded list.
    phone.inbox = { rows: [], reachable: true, offline: [] };
    const app = await launch();
    const key = (thread: string) => `key-1:${studio}:${thread}`;
    const drafted = [
      `work:${olderWork}`,
      `work:${purgedWork}`,
      "chat:older-chat",
      "chat:purged-chat",
      "new",
    ];
    await act(async () => {
      for (const thread of drafted) app.threads().drafts.keep(key(thread), DRAFT_WORDS);
    });
    const held = (from: typeof app) =>
      drafted.filter((thread) => from.threads().drafts.read(key(thread)) !== "");
    await act(async () => app.threads().refresh());
    await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 100)));
    expect(held(app)).toEqual(drafted);

    answers = true;
    // The same threads are not asked about again within ten minutes.
    const later = Date.now() + 10 * 60_000 + 1_000;
    const clock = vi.spyOn(Date, "now").mockReturnValue(later);
    await act(async () => app.threads().refresh());
    const stays = [`work:${olderWork}`, "chat:older-chat", "new"];
    await settled(() => expect(held(app)).toEqual(stays));
    clock.mockRestore();
    await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 1_600)));
    app.quit();

    const again = await launch();
    await settled(() => expect(held(again)).toEqual(stays));
    // The restart writes once more; the next test starts with no file.
    await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 1_600)));
    again.quit();
  });

  it("keeps no drafts, snippets or pages for the demo", async () => {
    pairedWith("key-1");
    phone.session = { ...(phone.session as object), environment: { kind: "mock" } };
    const demo = await launch();
    const library = () => demo.threads().composerInserts(transport, { actsAsHostPerson: true });
    await act(async () => library()?.changeSnippet(undefined, "Demo text"));
    expect(library()?.snippets).toEqual(["Demo text"]);
    expect(phone.files.has("snippets.v1.sealed")).toBe(false);
    await act(async () => demo.threads().drafts.keep(draftKey("key-1"), DRAFT_WORDS));
    await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 1_600)));
    expect(phone.files.has("drafts.v1.sealed")).toBe(false);
    expect(phone.files.has("pages.v1.sealed")).toBe(false);
    demo.quit();
  });
});
