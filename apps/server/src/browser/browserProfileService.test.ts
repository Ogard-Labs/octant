import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BROWSER_PROFILE_EVENT_NAMES,
  decodeBrowserProfileCleared,
  decodeEventActor,
  decodeProject,
  decodeProjectId,
  type Project,
  type StoredBrowserProfile,
} from "@octant/contracts";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { BROWSER_PROFILE_AGGREGATE, BrowserProfileService } from "./browserProfileService";
import type { BrowserRuntimePort } from "./browserRuntimePort";
import type { BrowserCookieReader } from "./cookieImport/browserCookieReader";

const now = "2026-10-31T12:00:00.000Z";
const projectId = decodeProjectId("a0000000-0000-4000-8000-000000000002");
const removedProjectId = decodeProjectId("a0000000-0000-4000-8000-000000000009");
const actorId = "a0000000-0000-4000-8000-000000000001";
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function journal(): Journal {
  const root = mkdtempSync(join(tmpdir(), "octant-browser-profiles-"));
  roots.push(root);
  const connection = openSqlite(join(root, "octant.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  const runtime = createPhase1RuntimeRegistries();
  return new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => now,
  });
}

function project(): Project {
  const actor = { kind: "local-user", actorId } as const;
  return decodeProject({
    id: String(projectId),
    name: "Research",
    lifecycle: "active",
    pinned: false,
    rank: "1/1",
    version: 1,
    createdAt: now,
    updatedAt: now,
    type: "work",
    binding: { canonicalRoot: "/Users/person/research" },
    bindingHistory: [
      {
        revisionId: "a0000000-0000-4000-8000-000000000004",
        revision: 1,
        currentBinding: { canonicalRoot: "/Users/person/research" },
        actor,
        changedAt: now,
      },
    ],
  });
}

function harness(
  options: {
    readonly native?: boolean;
    readonly clearFails?: boolean;
    readonly sink?: Pick<Journal, "append">;
  } = {},
) {
  const stored: Array<{ profile: StoredBrowserProfile; sizeBytes: number; label?: string }> = [
    { profile: { kind: "project", projectId }, sizeBytes: 2048 },
    { profile: { kind: "project", projectId: removedProjectId }, sizeBytes: 12 },
  ];
  const createAccount = vi.fn(async (label: string) => {
    const profile = {
      kind: "account" as const,
      profileId: "a0000000-0000-4000-8000-000000000008" as never,
    };
    stored.push({ profile, label, sizeBytes: 0 });
    return { status: "created" as const, profile, label };
  });
  const events: string[] = [];
  const clear = vi.fn(async () => {
    events.push("store-cleared");
    if (options.clearFails === true) throw new Error("locked");
  });
  const runtime: BrowserRuntimePort = {
    available: async () => true,
    nativeAvailable: async () => options.native ?? true,
    profiles: {
      createAccount,
      list: async () => stored,
      clear,
      syncExtensions: async () => undefined,
      importCookies: async () => ({ imported: 0, skipped: 0 }),
    },
    createContext: async () => undefined,
    inspectTarget: async () => ({ sensitive: false }),
    act: async () => ({}),
    closeContext: async () => undefined,
    closeAll: async () => undefined,
  };
  const closePages = vi.fn(async () => void events.push("pages-closed"));
  const live = options.sink ?? journal();
  const service = new BrowserProfileService({
    runtime,
    readProject: (id) => (String(id) === String(projectId) ? project() : undefined),
    journal: live,
    actor: decodeEventActor({ kind: "local-user", actorId }),
    closePages,
    uuid: randomUUID,
    clock: () => now,
  });
  return {
    service,
    clear,
    closePages,
    events,
    createAccount,
    stored,
    runtime,
    journal: live as Journal,
  };
}

describe("Browser profiles service", () => {
  it("supplies canonical session-review labels for native Personal and Project entries without labels", async () => {
    const f = harness({ sink: { append: vi.fn() } });
    f.stored.push({ profile: { kind: "personal" }, sizeBytes: 0 });
    expect(await f.service.labelOfStoredProfile({ kind: "personal" })).toBe("Personal");
    expect(await f.service.labelOfStoredProfile({ kind: "project", projectId })).toBe("Research");
  });

  it("keeps the Settings Personal placeholder unavailable to session review until a native store exists", async () => {
    const f = harness({ sink: { append: vi.fn() } });
    expect(await f.service.execute("local-window", { kind: "list" })).toMatchObject({
      kind: "browser-profiles",
      profiles: expect.arrayContaining([
        { profile: { kind: "personal" }, label: "Personal", sizeBytes: 0 },
      ]),
    });
    expect(await f.service.labelOfStoredProfile({ kind: "personal" })).toBeUndefined();
  });

  it("keeps named labels registry-owned and refuses unreadable or unavailable native stores", async () => {
    const f = harness({ sink: { append: vi.fn() } });
    const created = await f.service.execute("local-window", {
      kind: "create-account",
      label: "Selected account",
    });
    if (created.kind !== "browser-account-profile-created")
      throw Error("No fixture account profile.");
    expect(await f.service.labelOfStoredProfile(created.profile)).toBe("Selected account");
    const store = f.runtime.profiles;
    if (store === undefined) throw Error("No fixture native store.");
    vi.spyOn(store, "list").mockRejectedValueOnce(new Error("unreadable"));
    expect(await f.service.labelOfStoredProfile(created.profile)).toBeUndefined();
    vi.spyOn(f.runtime, "nativeAvailable").mockResolvedValueOnce(false);
    expect(await f.service.labelOfStoredProfile(created.profile)).toBeUndefined();
    const entry = f.stored.find((row) => row.profile.kind === "account");
    if (entry === undefined) throw Error("No fixture account entry.");
    delete entry.label;
    expect(await f.service.labelOfStoredProfile(created.profile)).toBeUndefined();
  });

  it("creates host-local account metadata only for a local person and never journals the registry", async () => {
    const append = vi.fn<Journal["append"]>();
    const f = harness({ sink: { append } });
    expect(
      await f.service.execute("remote-device", { kind: "create-account", label: "Work account" }),
    ).toMatchObject({ kind: "browser-profiles-refused", reason: "profile-not-local" });
    expect(f.createAccount).not.toHaveBeenCalled();
    expect(
      await f.service.execute("local-window", { kind: "create-account", label: "Work account" }),
    ).toMatchObject({
      kind: "browser-account-profile-created",
      label: "Work account",
      profile: { kind: "account" },
    });
    expect(await f.service.execute("local-window", { kind: "list" })).toMatchObject({
      profiles: expect.arrayContaining([
        expect.objectContaining({
          label: "Work account",
          profile: expect.objectContaining({ kind: "account" }),
        }),
      ]),
    });
    expect(append).not.toHaveBeenCalled();
    expect(f.closePages).not.toHaveBeenCalled();
  });

  it("lists Personal even before anything is signed in, and each stored Project profile by its name", async () => {
    const { service } = harness();

    const result = await service.execute("local-window", { kind: "list" });

    expect(result).toEqual({
      kind: "browser-profiles",
      profiles: [
        { profile: { kind: "personal" }, label: "Personal", sizeBytes: 0 },
        { profile: { kind: "project", projectId }, label: "Research", sizeBytes: 2048 },
        {
          profile: { kind: "project", projectId: removedProjectId },
          label: "A Project that no longer exists",
          sizeBytes: 12,
        },
      ],
    });
  });

  it("closes the profile's pages before it removes the store, then journals what was cleared", async () => {
    const { service, events, journal: live } = harness();

    const result = await service.execute("local-window", {
      kind: "clear",
      profile: { kind: "personal" },
      scope: "all",
    });

    expect(result).toEqual({
      kind: "browser-profile-cleared",
      profile: { kind: "personal" },
      scope: "all",
    });
    expect(events).toEqual(["pages-closed", "store-cleared"]);
    const replayed = live
      .replayAggregateType({
        aggregateType: BROWSER_PROFILE_AGGREGATE,
        afterSequence: 0,
        limit: 10,
      })
      .map((event) => ({
        name: event.eventName,
        payload: decodeBrowserProfileCleared(event.payload),
      }));
    expect(replayed).toEqual([
      {
        name: BROWSER_PROFILE_EVENT_NAMES.cleared,
        payload: { kind: "browser-profile-cleared", profile: { kind: "personal" }, scope: "all" },
      },
    ]);
  });

  it("journals a clear as whoever the route named, and as the local person when it names nobody", async () => {
    const { service, journal: live } = harness();
    const deviceId = "a0000000-0000-4000-8000-0000000000d1";
    const device = decodeEventActor({ kind: "remote-device", actorId: deviceId, deviceId });
    const clear = { kind: "clear", profile: { kind: "personal" }, scope: "all" } as const;

    await service.execute("local-window", clear, device);
    await service.execute("local-window", clear);

    expect(
      live
        .replayAggregateType({
          aggregateType: BROWSER_PROFILE_AGGREGATE,
          afterSequence: 0,
          limit: 10,
        })
        .map((event) => event.actor),
    ).toEqual([device, { kind: "local-user", actorId }]);
  });

  it("can clear only the cookies of a profile", async () => {
    const { service, clear } = harness();

    await service.execute("local-window", {
      kind: "clear",
      profile: { kind: "project", projectId },
      scope: "cookies",
    });

    expect(clear).toHaveBeenCalledWith({ kind: "project", projectId }, "cookies");
  });

  it("refuses a paired device with profile-not-local and touches nothing", async () => {
    const { service, clear, closePages, journal: live } = harness();

    for (const command of [
      { kind: "list" } as const,
      { kind: "clear", profile: { kind: "personal" }, scope: "all" } as const,
    ]) {
      expect(await service.execute("remote-device", command)).toMatchObject({
        kind: "browser-profiles-refused",
        reason: "profile-not-local",
      });
    }
    expect(clear).not.toHaveBeenCalled();
    expect(closePages).not.toHaveBeenCalled();
    expect(live.headSequence()).toBe(0);
  });

  it("refuses with profile-unavailable when no desktop app keeps the stores", async () => {
    const { service, clear } = harness({ native: false });

    expect(await service.execute("local-window", { kind: "list" })).toMatchObject({
      kind: "browser-profiles-refused",
      reason: "profile-unavailable",
    });
    expect(clear).not.toHaveBeenCalled();
  });

  it("journals nothing when the store could not be cleared", async () => {
    const { service, journal: live } = harness({ clearFails: true });

    const result = await service.execute("local-window", {
      kind: "clear",
      profile: { kind: "personal" },
      scope: "all",
    });

    expect(result).toMatchObject({
      kind: "browser-profiles-refused",
      reason: "profile-unavailable",
    });
    expect(live.headSequence()).toBe(0);
  });

  it("removes a Project's profile store when the Project is purged, after closing its pages", async () => {
    const { service, events, clear, journal: live } = harness();

    await service.eraseProject(projectId);

    expect(clear).toHaveBeenCalledWith({ kind: "project", projectId }, "all");
    expect(events).toEqual(["pages-closed", "store-cleared"]);
    expect(live.headSequence()).toBe(1);
  });

  it("leaves the store listed, and the purge done, when the store would not clear", async () => {
    const { service, journal: live } = harness({ clearFails: true });

    await expect(service.eraseProject(projectId)).resolves.toBeUndefined();

    expect(live.headSequence()).toBe(0);
  });

  it("has no store to remove without the desktop app", async () => {
    const { service, clear } = harness({ native: false });

    await service.eraseProject(projectId);

    expect(clear).not.toHaveBeenCalled();
  });

  describe("profile-scoped passkey cleanup", () => {
    it("cleans up only the target profile's passkeys on full sign-out and Project purge without touching sibling profiles or cookies-only clears", async () => {
      const siblingProjectId = decodeProjectId("a0000000-0000-4000-8000-000000000005");
      const cleaned: Array<StoredBrowserProfile> = [];
      const order: string[] = [];
      const live = journal();
      const service = new BrowserProfileService({
        runtime: {
          available: async () => true,
          nativeAvailable: async () => true,
          profiles: {
            list: async () => [
              { profile: { kind: "personal" }, sizeBytes: 10 },
              { profile: { kind: "project", projectId }, sizeBytes: 20 },
              { profile: { kind: "project", projectId: siblingProjectId }, sizeBytes: 30 },
            ],
            clear: async () => void order.push("store-cleared"),
            syncExtensions: async () => undefined,
            importCookies: async () => ({ imported: 0, skipped: 0 }),
          },
          createContext: async () => undefined,
          inspectTarget: async () => ({ sensitive: false }),
          act: async () => ({}),
          closeContext: async () => undefined,
          closeAll: async () => undefined,
        },
        readProject: (id) => (String(id) === String(projectId) ? project() : undefined),
        journal: live,
        actor: decodeEventActor({ kind: "local-user", actorId }),
        closePages: async () => void order.push("pages-closed"),
        cleanupPasskeys: async (profile) => {
          order.push("passkeys-cleaned");
          cleaned.push(profile);
          return { status: "cleared" };
        },
        uuid: randomUUID,
        clock: () => now,
      });

      // Clearing cookies alone leaves passkeys alone.
      await service.execute("local-window", {
        kind: "clear",
        profile: { kind: "project", projectId },
        scope: "cookies",
      });
      expect(cleaned).toEqual([]);

      // Full sign-out clears only the requested profile's passkeys after closing pages and clearing storage.
      order.length = 0;
      const result = await service.execute("local-window", {
        kind: "clear",
        profile: { kind: "project", projectId },
        scope: "all",
      });
      expect(result).toEqual({
        kind: "browser-profile-cleared",
        profile: { kind: "project", projectId },
        scope: "all",
        passkeyCleanup: "cleared",
      });
      expect(order).toEqual(["pages-closed", "store-cleared", "passkeys-cleaned"]);
      expect(cleaned).toEqual([{ kind: "project", projectId }]);

      // Repeating full sign-out is idempotent and never touches sibling profiles.
      await service.eraseProject(projectId);
      expect(cleaned).toEqual([
        { kind: "project", projectId },
        { kind: "project", projectId },
      ]);
      expect(
        cleaned.some(
          (p) => p.kind === "project" && String(p.projectId) === String(siblingProjectId),
        ),
      ).toBe(false);
    });

    it("reports partial failure and platform unavailability honestly in both the response and journal without leaking credentials", async () => {
      const live = journal();
      let mode: "throw" | "unavailable" | "partial-failure" = "throw";
      const service = new BrowserProfileService({
        runtime: {
          available: async () => true,
          nativeAvailable: async () => true,
          profiles: {
            list: async () => [{ profile: { kind: "personal" }, sizeBytes: 10 }],
            clear: async () => undefined,
            clearPasskeys: async () => {
              if (mode === "throw") throw new Error("keychain denied credential-id-secret");
              return { status: mode };
            },
            syncExtensions: async () => undefined,
            importCookies: async () => ({ imported: 0, skipped: 0 }),
          },
          createContext: async () => undefined,
          inspectTarget: async () => ({ sensitive: false }),
          act: async () => ({}),
          closeContext: async () => undefined,
          closeAll: async () => undefined,
        },
        readProject: () => undefined,
        journal: live,
        actor: decodeEventActor({ kind: "local-user", actorId }),
        closePages: async () => undefined,
        uuid: randomUUID,
        clock: () => now,
      });

      const thrown = await service.execute("local-window", {
        kind: "clear",
        profile: { kind: "personal" },
        scope: "all",
      });
      expect(thrown).toEqual({
        kind: "browser-profile-cleared",
        profile: { kind: "personal" },
        scope: "all",
        passkeyCleanup: "partial-failure",
      });

      mode = "unavailable";
      const unavailable = await service.execute("local-window", {
        kind: "clear",
        profile: { kind: "personal" },
        scope: "all",
      });
      expect(unavailable).toEqual({
        kind: "browser-profile-cleared",
        profile: { kind: "personal" },
        scope: "all",
        passkeyCleanup: "unavailable",
      });

      mode = "partial-failure";
      await service.eraseProject(projectId);

      const replayed = live
        .replayAggregateType({
          aggregateType: BROWSER_PROFILE_AGGREGATE,
          afterSequence: 0,
          limit: 10,
        })
        .map((event) => decodeBrowserProfileCleared(event.payload));
      expect(replayed.map((entry) => entry.passkeyCleanup)).toEqual([
        "partial-failure",
        "unavailable",
        "partial-failure",
      ]);
      expect(JSON.stringify(replayed)).not.toContain("credential-id-secret");
    });
  });
});

describe("Browser profile cookie import", () => {
  const SENTINEL = "SENTINEL-cookie-value-7f3a9c";
  const cookie = (name: string) => ({
    domain: ".example.com",
    hostOnly: false,
    name,
    value: SENTINEL,
    path: "/",
    secure: true,
    httpOnly: true,
    sameSite: "lax" as const,
  });

  function importHarness(
    options: {
      readonly read?: Awaited<ReturnType<BrowserCookieReader["read"]>>;
      readonly importCookies?: BrowserRuntimePort["profiles"] extends infer P
        ? P extends { importCookies: infer F }
          ? F
          : never
        : never;
      readonly safariCookieAccess?: () => Promise<
        "available" | "full-disk-access-required" | "unavailable"
      >;
      readonly importSafariCookies?: NonNullable<
        NonNullable<BrowserRuntimePort["profiles"]>["importSafariCookies"]
      >;
      readonly native?: boolean;
    } = {},
  ) {
    const live = journal();
    const batches: Array<ReadonlyArray<unknown>> = [];
    const read = vi.fn<BrowserCookieReader["read"]>(
      async () =>
        options.read ?? {
          status: "read",
          cookies: [cookie("a"), cookie("b"), cookie("c")],
          skipped: 2,
        },
    );
    const runtime: BrowserRuntimePort = {
      available: async () => true,
      nativeAvailable: async () => options.native ?? true,
      profiles: {
        list: async () => [],
        clear: async () => undefined,
        syncExtensions: async () => undefined,
        importCookies:
          options.importCookies ??
          (async (_profile, cookies) => {
            batches.push(cookies);
            return { imported: cookies.length, skipped: 0 };
          }),
        ...(options.safariCookieAccess === undefined
          ? {}
          : { safariCookieAccess: options.safariCookieAccess }),
        ...(options.importSafariCookies === undefined
          ? {}
          : { importSafariCookies: options.importSafariCookies }),
      },
      createContext: async () => undefined,
      inspectTarget: async () => ({ sensitive: false }),
      act: async () => ({}),
      closeContext: async () => undefined,
      closeAll: async () => undefined,
    };
    const service = new BrowserProfileService({
      runtime,
      readProject: () => undefined,
      journal: live,
      actor: decodeEventActor({ kind: "local-user", actorId }),
      closePages: async () => undefined,
      cookieReader: {
        listSources: () => [
          {
            browser: "chrome",
            label: "Google Chrome",
            profiles: [{ id: "Default", label: "Person 1" }],
          },
        ],
        read,
      },
      uuid: randomUUID,
      clock: () => now,
    });
    return { service, read, batches, journal: live };
  }

  const importCommand = {
    kind: "import-cookies",
    profile: { kind: "personal" },
    browser: "chrome",
    sourceProfile: "Default",
  } as const;
  const replay = (live: Journal) =>
    live.replayAggregateType({
      aggregateType: BROWSER_PROFILE_AGGREGATE,
      afterSequence: 0,
      limit: 10,
    });

  it("lists the browsers and profiles a person can import from, reading no cookie to do it", async () => {
    const { service, read } = importHarness();

    expect(await service.execute("local-window", { kind: "import-sources" })).toEqual({
      kind: "browser-cookie-sources",
      sources: [
        {
          browser: "chrome",
          label: "Google Chrome",
          profiles: [{ id: "Default", label: "Person 1" }],
        },
      ],
    });
    expect(read).not.toHaveBeenCalled();
  });

  it("imports one site's cookies when asked, journals only that it was limited, and never names the site", async () => {
    const { service, read, journal: live } = importHarness();

    const result = await service.execute("local-window", {
      ...importCommand,
      site: "https://App.Example.com/account",
    });

    expect(read).toHaveBeenCalledWith("chrome", "Default", "app.example.com");
    expect(result).toMatchObject({ kind: "browser-cookies-imported", imported: 3, siteOnly: true });
    expect(JSON.stringify(result)).not.toContain("example.com");
    const events = replay(live);
    expect(events[0]?.payload).toMatchObject({ siteOnly: true });
    expect(JSON.stringify(events)).not.toContain("example.com");
  });

  it("refuses a site that is not a web host before reading anything", async () => {
    const { service, read } = importHarness();

    const result = await service.execute("local-window", { ...importCommand, site: "not a host" });

    expect(result).toMatchObject({ kind: "browser-profiles-refused", reason: "invalid" });
    expect(read).not.toHaveBeenCalled();
  });

  it("imports the picked profile's cookies into the picked Octant profile and reports counts only", async () => {
    const { service, read, batches, journal: live } = importHarness();
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const result = await service.execute("local-window", importCommand);

    expect(read).toHaveBeenCalledWith("chrome", "Default", undefined);
    expect(batches.flat()).toHaveLength(3);
    expect(result).toEqual({
      kind: "browser-cookies-imported",
      profile: { kind: "personal" },
      browser: "chrome",
      sourceProfile: "Default",
      imported: 3,
      skipped: 2,
    });
    // No cookie value reaches what the window is told, the journal, or any log.
    expect(JSON.stringify(result)).not.toContain(SENTINEL);
    const events = replay(live);
    expect(events.map((event) => event.eventName)).toEqual([
      BROWSER_PROFILE_EVENT_NAMES.cookiesImported,
    ]);
    expect(JSON.stringify(events)).not.toContain(SENTINEL);
    expect(events[0]?.payload).toEqual({
      kind: "browser-cookies-imported",
      profile: { kind: "personal" },
      browser: "chrome",
      sourceProfile: "Default",
      imported: 3,
      skipped: 2,
    });
    for (const spy of [log, warn, error]) {
      expect(JSON.stringify(spy.mock.calls)).not.toContain(SENTINEL);
      spy.mockRestore();
    }
  });

  it("hands the desktop app bounded batches", async () => {
    const many = Array.from({ length: 450 }, (_, index) => cookie(`c${String(index)}`));
    const { service, batches } = importHarness({
      read: { status: "read", cookies: many, skipped: 0 },
    });

    const result = await service.execute("local-window", importCommand);

    expect(batches.map((batch) => batch.length)).toEqual([200, 200, 50]);
    expect(result).toMatchObject({ kind: "browser-cookies-imported", imported: 450 });
  });

  it("imports nothing and journals nothing when the Keychain prompt is refused", async () => {
    const {
      service,
      batches,
      journal: live,
    } = importHarness({
      read: { status: "refused", reason: "keychain-refused" },
    });

    const result = await service.execute("local-window", importCommand);

    expect(result).toMatchObject({ kind: "browser-profiles-refused", reason: "keychain-refused" });
    expect(batches).toEqual([]);
    expect(live.headSequence()).toBe(0);
  });

  it("says in words why a source could not be read", async () => {
    for (const reason of ["source-not-found", "source-unreadable"] as const) {
      const { service } = importHarness({ read: { status: "refused", reason } });

      const result = await service.execute("local-window", importCommand);

      expect(result).toMatchObject({ kind: "browser-profiles-refused", reason });
    }
  });

  it("admits a person-paired device for list, create-account, and clear while keeping Keychain import local-only", async () => {
    const deviceId = "a0000000-0000-4000-8000-0000000000d9";
    const device = decodeEventActor({ kind: "remote-device", actorId: deviceId, deviceId });
    const f = harness();

    expect(await f.service.execute("person-paired-device", { kind: "list" }, device)).toMatchObject(
      {
        kind: "browser-profiles",
      },
    );
    expect(
      await f.service.execute(
        "person-paired-device",
        { kind: "create-account", label: "Paired account" },
        device,
      ),
    ).toMatchObject({
      kind: "browser-account-profile-created",
      label: "Paired account",
    });
    expect(
      await f.service.execute(
        "person-paired-device",
        { kind: "clear", profile: { kind: "personal" }, scope: "all" },
        device,
      ),
    ).toMatchObject({ kind: "browser-profile-cleared" });
    expect(
      f.journal.replayAggregateType({
        aggregateType: BROWSER_PROFILE_AGGREGATE,
        afterSequence: 0,
        limit: 10,
      })[0]?.actor,
    ).toEqual(device);

    for (const command of [
      { kind: "list" } as const,
      { kind: "create-account", label: "Blocked" } as const,
      { kind: "clear", profile: { kind: "personal" }, scope: "all" } as const,
    ]) {
      expect(await f.service.execute("remote-device", command, device)).toMatchObject({
        kind: "browser-profiles-refused",
        reason: "profile-not-local",
      });
    }
  });

  it("refuses any remote device, including a person-paired device, before reading Keychain cookies", async () => {
    const { service, read } = importHarness();

    for (const caller of ["remote-device", "person-paired-device"] as const) {
      expect(await service.execute(caller, importCommand)).toMatchObject({
        kind: "browser-profiles-refused",
        reason: "profile-not-local",
      });
      expect(await service.execute(caller, { kind: "import-sources" })).toMatchObject({
        reason: "profile-not-local",
      });
    }
    expect(read).not.toHaveBeenCalled();
  });

  it("reads nothing when no desktop app holds the store", async () => {
    const { service, read } = importHarness({ native: false });

    expect(await service.execute("local-window", importCommand)).toMatchObject({
      reason: "profile-unavailable",
    });
    expect(read).not.toHaveBeenCalled();
  });

  it("records what arrived when the store fails part way, and says it failed", async () => {
    let calls = 0;
    const many = Array.from({ length: 300 }, (_, index) => cookie(`c${String(index)}`));
    const { service, journal: live } = importHarness({
      read: { status: "read", cookies: many, skipped: 0 },
      importCookies: async (_profile, cookies) => {
        calls += 1;
        if (calls === 2) throw new Error(`failed on ${SENTINEL}`);
        return { imported: cookies.length, skipped: 0 };
      },
    });

    const result = await service.execute("local-window", importCommand);

    expect(result).toMatchObject({
      kind: "browser-profiles-refused",
      reason: "profile-unavailable",
    });
    expect(JSON.stringify(result)).not.toContain(SENTINEL);
    expect(replay(live)[0]?.payload).toMatchObject({ imported: 200 });
  });

  it("lists Safari with Full Disk Access status and imports Safari cookies through the desktop store", async () => {
    const importSafariCookies = vi.fn(async () => ({
      status: "imported" as const,
      imported: 4,
      skipped: 1,
    }));
    const { service, journal: live } = importHarness({
      safariCookieAccess: async () => "full-disk-access-required",
      importSafariCookies,
    });

    const sources = await service.execute("local-window", { kind: "import-sources" });
    expect(sources).toEqual({
      kind: "browser-cookie-sources",
      sources: [
        {
          browser: "safari",
          label: "Safari",
          profiles: [{ id: "default", label: "Default" }],
          access: "full-disk-access-required",
        },
        {
          browser: "chrome",
          label: "Google Chrome",
          profiles: [{ id: "Default", label: "Person 1" }],
        },
      ],
    });

    const imported = await service.execute("local-window", {
      kind: "import-cookies",
      profile: { kind: "personal" },
      browser: "safari",
      sourceProfile: "default",
      site: "https://GitHub.com/org/repo",
    });
    expect(importSafariCookies).toHaveBeenCalledWith({ kind: "personal" }, "github.com");
    expect(imported).toEqual({
      kind: "browser-cookies-imported",
      profile: { kind: "personal" },
      browser: "safari",
      sourceProfile: "default",
      imported: 4,
      skipped: 1,
      siteOnly: true,
    });
    const events = replay(live);
    expect(events[0]?.payload).toEqual({
      kind: "browser-cookies-imported",
      profile: { kind: "personal" },
      browser: "safari",
      sourceProfile: "default",
      imported: 4,
      skipped: 1,
      siteOnly: true,
    });
    expect(JSON.stringify(events)).not.toContain("github.com");
  });

  it("refuses Safari import with full-disk-access-required and journals nothing when permission is off", async () => {
    const { service, journal: live } = importHarness({
      safariCookieAccess: async () => "full-disk-access-required",
      importSafariCookies: async () => ({
        status: "refused",
        reason: "full-disk-access-required",
      }),
    });

    const refused = await service.execute("local-window", {
      kind: "import-cookies",
      profile: { kind: "personal" },
      browser: "safari",
      sourceProfile: "default",
    });
    expect(refused).toMatchObject({
      kind: "browser-profiles-refused",
      reason: "full-disk-access-required",
    });
    expect(replay(live)).toEqual([]);
  });
});
