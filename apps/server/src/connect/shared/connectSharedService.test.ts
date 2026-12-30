// When this computer asks Octant Connect about what people share with each
// other, what it keeps, and why something is not done, with a sign-in and a
// service that only this test speaks for. connectSharedService.smoke.test.ts
// has what people do with it, through a real service.

import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeCanvasVersion, type CanvasId } from "@octant/contracts/canvas";
import type { ConnectSharedHostCommand } from "@octant/contracts/connect-shared-host";
import type { ConnectSharedStatement } from "@octant/contracts/connect-shared";
import type { ConnectShares } from "@octant/contracts/connect-shared-store";
import type { ConnectHostRefusalKind } from "@octant/contracts/octant-connect";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ProviderCredentialStore } from "../../providers/credentialBrokerClient";
import {
  forgetTestFolders,
  TestComputer,
  TestService,
} from "../library/connectLibrarySync.test-support";
import type { SharedOwnArtifact } from "./connectSharedArtifacts";
import type { ConnectSharedClient } from "./connectSharedClient";
import { ConnectSharedService } from "./connectSharedService";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const CANVAS = "aaaaaaaa-0000-4000-8000-000000000001" as CanvasId;

const cleanUp: Array<() => void> = [];
afterEach(() => {
  for (const each of cleanUp.splice(0)) each();
  forgetTestFolders();
});

const NOTHING: ConnectShares = {
  status: "ok",
  rules: 1,
  takes: true,
  space: { bytes: 0, mostBytes: 100 },
  people: { count: 0 },
  cards: [],
  shares: [],
  invitations: [],
  answers: [],
};
/** One that this computer is not in, and that names another card of the person's. */
const WAITING = {
  ...NOTHING,
  shares: [
    {
      share: "5a".repeat(16),
      person: 0,
      place: 0,
      last: "0".repeat(64),
      waitsFor: ["c".repeat(64)],
    },
  ],
} as unknown as ConnectShares;

async function signedIn() {
  const folder = mkdtempSync(join(tmpdir(), "octant-shares-"));
  const list = new TestService();
  const computer = TestComputer.onList(list);
  await computer.start();
  const secrets = new Map<string, string>();
  const at = {
    now: Date.parse("2026-12-29T10:00:00.000Z"),
    account: { address: "https://connect.example", email: "anna@example.com", ended: false } as
      | { address: string; email: string; ended: boolean }
      | undefined,
    state: NOTHING,
    /** What it is answered instead. */
    why: undefined as ConnectHostRefusalKind | undefined,
    /** Nothing is answered before this is over. */
    holds: undefined as Promise<void> | undefined,
    /** How often it asked for what there is. */
    asked: 0,
    cards: [] as ConnectSharedStatement[],
    artifact: undefined as SharedOwnArtifact | undefined,
    ended: vi.fn(),
    keepsChanged: vi.fn(),
  };
  const client = {
    state: async () => {
      at.asked += 1;
      const { why } = at;
      await at.holds;
      return why === undefined
        ? { status: "ok", value: { ...at.state, cards: at.cards } }
        : { status: "refused", kind: why };
    },
    circle: async () => ({ status: "ok", value: list.entries }),
    setCard: async (statement: ConnectSharedStatement) => {
      at.cards = [statement];
      return { status: "done" };
    },
  } as unknown as ConnectSharedClient;
  const make = (credentials: ProviderCredentialStore | undefined, patienceMs?: number) => {
    const service = new ConnectSharedService({
      folder,
      credentials,
      artifacts: {
        ids: () => [],
        read: () => at.artifact,
        title: () => undefined,
        adopt: () => false,
        append: () => false,
        noteOthers: () => false,
      },
      enclosures: {
        store: {} as never,
        collector: { onMore: () => undefined } as never,
      },
      knows: () => [],
      now: () => at.now,
      client: () => client,
      ...(patienceMs === undefined ? {} : { patienceMs }),
    });
    service.attach({
      account: () => at.account,
      ask: async () => "unreachable",
      circle: async () => computer.circle,
      circleIsNewer: () => undefined,
      matched: () => [],
      identity: () => computer.identity,
      entryOf: () => undefined,
      ended: at.ended,
      keepsChanged: at.keepsChanged,
    });
    cleanUp.push(() => service.stop());
    return service;
  };
  cleanUp.push(() => rmSync(folder, { recursive: true, force: true }));
  const credentials: ProviderCredentialStore = {
    resolve: async (ref) => secrets.get(ref) ?? Promise.reject(new Error("Not there.")),
    has: async (ref) => secrets.has(ref),
    set: async (ref, secret) => void secrets.set(ref, secret),
    delete: async (ref) => void secrets.delete(ref),
  } as ProviderCredentialStore;
  const service = make(credentials);
  return {
    at,
    service,
    make,
    credentials,
    secrets,
    kept: () => readdirSync(folder),
    /** So much time goes by, and the sign-in asks for a look. Answers whether it took one. */
    later: async (ms: number, of = service): Promise<boolean> => {
      const before = at.asked;
      at.now += ms;
      of.look();
      await of.idle();
      return at.asked > before;
    },
  };
}

const find = (pasted: string) => ({ kind: "find", pasted }) as const;
const SHARE = { kind: "share", canvasId: CANVAS, may: "view", name: "Anna" } as const;
const why = async (service: ConnectSharedService, command: ConnectSharedHostCommand) => {
  const answer = await service.command(command);
  return answer.status === "refused" ? answer.kind : undefined;
};

describe("when it looks", () => {
  it("asks once an hour for somebody who has no part in any share, and keeps nothing", async () => {
    const { at, kept, later, service } = await signedIn();
    expect(service.listens).toBe(false);
    expect(await later(0)).toBe(true);
    expect(service.status()).toEqual({
      address: "https://connect.example",
      lookedAt: "2026-12-29T10:00:00.000Z",
      takes: true,
      space: { bytes: 0, mostBytes: 100 },
      people: { count: 0 },
      own: [],
      others: [],
      asks: [],
      asked: [],
    });
    // Connect may say from now on when something is new.
    expect(service.listens).toBe(true);
    expect(at.keepsChanged).toHaveBeenCalledTimes(1);
    expect(await later(HOUR - 1)).toBe(false);
    expect(await later(1)).toBe(true);
    expect(at.keepsChanged).toHaveBeenCalledTimes(1);
    expect(kept()).toEqual([]);
    expect(at.cards).toEqual([]);
  });

  it("asks every five minutes once there is a share, and at once when it is told", async () => {
    const { at, kept, later, service } = await signedIn();
    at.state = WAITING;
    // What there is, and once more with what is kept here from then on.
    expect(await later(0)).toBe(true);
    expect(service.status()).not.toHaveProperty("problem");
    // The service's word alone shows nothing, where it names no computer of the person's.
    expect(service.status()).toMatchObject({ own: [], others: [] });
    expect(kept()).toHaveLength(1);
    expect(at.cards).toHaveLength(1);
    expect(service.status().card).toBeDefined();
    expect(await later(5 * MINUTE - 1)).toBe(false);
    expect(await later(1)).toBe(true);

    const before = at.asked;
    // Several at once are one look.
    for (let each = 0; each < 4; each += 1) service.soon();
    await service.idle();
    expect(at.asked).toBe(before + 1);
    service.stop();
    service.soon();
    expect(await later(HOUR)).toBe(false);
  });

  it("asks again a minute after it got no answer, and tells why there was none", async () => {
    const { at, later, service } = await signedIn();
    at.why = "unreachable";
    expect(await later(0)).toBe(true);
    expect(service.status()).toMatchObject({ problem: "unreachable" });
    expect(service.status()).not.toHaveProperty("lookedAt");
    expect(service.listens).toBe(false);
    expect(await later(MINUTE - 1)).toBe(false);
    at.why = undefined;
    expect(await later(1)).toBe(true);
    expect(service.status()).not.toHaveProperty("problem");
  });

  it("asks an older service once an hour, and says that it is one", async () => {
    const { at, kept, later, service } = await signedIn();
    at.why = "not-found";
    expect(await later(0)).toBe(true);
    expect(service.status()).toMatchObject({ problem: "service-older" });
    expect(service.listens).toBe(false);
    expect(at.keepsChanged).not.toHaveBeenCalled();
    expect(await later(HOUR - 1)).toBe(false);
    expect(await later(1)).toBe(true);
    expect(kept()).toEqual([]);
  });

  it("does not ask without a sign-in, and says so where Connect does not know it any more", async () => {
    const { at, later, service } = await signedIn();
    at.why = "not-signed-in";
    expect(await later(0)).toBe(true);
    expect(at.ended).toHaveBeenCalledTimes(1);
    if (at.account === undefined) throw new Error("It is signed in.");
    at.account = { ...at.account, ended: true };
    expect(await later(HOUR)).toBe(false);
    expect(service.status()).toMatchObject({ problem: "no-sign-in", own: [] });
    at.account = undefined;
    expect(await later(HOUR)).toBe(false);
    expect(await why(service, { kind: "look" })).toBe("no-sign-in");
    expect(await why(service, find("anything"))).toBe("no-sign-in");
    expect(service.listens).toBe(false);
    expect(service.status()).toEqual({
      problem: "no-sign-in",
      own: [],
      others: [],
      asks: [],
      asked: [],
    });
  });

  it("asks once for several that look at the same moment", async () => {
    const { at, service } = await signedIn();
    at.state = WAITING;
    expect(await why(service, { kind: "look" })).toBeUndefined();
    const before = at.asked;
    expect(await why(service, { kind: "look" })).toBeUndefined();
    expect(at.asked).toBe(before);
    at.now += 5 * SECOND;
    expect(await why(service, { kind: "look" })).toBeUndefined();
    expect(at.asked).toBe(before + 1);
  });
});

describe("what it keeps", () => {
  it("is of each account apart, and of one at a time", async () => {
    const { at, kept, later, service } = await signedIn();
    at.state = WAITING;
    await later(0);
    const [anna] = kept();
    const { card } = service.status();
    const { account } = at;
    if (account === undefined) throw new Error("It is signed in.");

    at.account = { ...account, email: "ben@example.com" };
    // Nothing of Anna's is told to somebody else, before or after Connect answers.
    const none = { own: [], others: [], asks: [], asked: [] };
    expect(service.status()).toEqual({ address: account.address, ...none });
    expect(service.listens).toBe(false);
    at.state = NOTHING;
    at.cards = [];
    expect(await later(1)).toBe(true);
    expect(service.status()).not.toHaveProperty("card");
    expect(kept()).toEqual([anna]);

    at.account = { ...account, email: "Anna@Example.com" };
    at.state = WAITING;
    await later(1);
    expect(service.status().card).toBe(card);
    expect(kept()).toEqual([anna]);
  });

  it("is let be while its keys cannot be read, and goes on with another card once they are lost", async () => {
    const { at, credentials, kept, later, make, secrets, service } = await signedIn();
    at.state = WAITING;
    at.artifact = plain();
    const without = make(undefined);
    expect(await later(0, without)).toBe(true);
    expect(without.status()).toMatchObject({ problem: "no-key-storage" });
    expect(await why(without, SHARE)).toBe("no-key-storage");
    without.stop();

    await later(HOUR);
    const { card } = service.status();
    expect(card).toBeDefined();
    service.stop();
    const locked = make({ ...credentials, resolve: async () => Promise.reject(new Error("No.")) });
    await later(HOUR, locked);
    expect(locked.status()).toMatchObject({ problem: "no-key-storage" });
    locked.stop();
    const again = make(credentials);
    await later(HOUR, again);
    expect(again.status().card).toBe(card);
    again.stop();

    secrets.clear();
    const lost = make(credentials);
    await later(HOUR, lost);
    expect(lost.status()).not.toHaveProperty("problem");
    expect(lost.status().card).not.toBe(card);
    expect(at.cards).toMatchObject([{ number: 2 }]);
    expect(kept()).toHaveLength(1);
  });
});

/** An artifact with one paragraph. */
function plain(stays?: SharedOwnArtifact["stays"], text = "Lighthouse"): SharedOwnArtifact {
  const createdAt = "2026-12-29T09:00:00.000Z";
  const by = { kind: "system", actorId: "33333333-3333-4333-8333-333333333333" };
  const version = decodeCanvasVersion({
    schemaVersion: 1,
    canvasId: CANVAS,
    versionId: "44444444-4444-4444-8444-444444444444",
    sequence: 1,
    definition: {
      schemaVersion: 1,
      title: "Lighthouse",
      provenance: {
        hostId: "local",
        projectId: "11111111-1111-4111-8111-111111111111",
        actor: by,
        providerInstanceId: "77777777-7777-4777-8777-777777777777",
        modelId: "octant-test-model",
        createdAt,
        mode: "work",
        threadId: "22222222-2222-4222-8222-222222222222",
      },
      sourceManifest: [],
      blocks: [{ blockId: "t1", schemaVersion: 1, kind: "rich-text", text }],
    },
    createdBy: by,
    createdAt,
  });
  return { versions: [version], contains: new Set(), synced: new Map(), stays };
}

describe("why something is not done", () => {
  it("is what keeps the artifact here, before anything is asked", async () => {
    const { at, kept, service } = await signedIn();
    const canvasId = CANVAS;
    for (const [artifact, kind] of [
      [undefined, "artifact-elsewhere"],
      [plain("plan"), "artifact-in-plan"],
      [plain("thread"), "artifact-stays"],
    ] as const) {
      at.artifact = artifact;
      expect(await why(service, { kind: "preview", canvasId })).toBe(kind);
      expect(await why(service, SHARE)).toBe(kind);
    }
    at.artifact = plain(undefined, "Her key is sk-abcdefghij0123456789");
    expect(await why(service, SHARE)).toBe("artifact-held-back");
    expect(at.asked).toBe(0);
    expect(kept()).toEqual([]);
  });

  it("is that something went wrong here, and the next look goes on", async () => {
    const { at, later, service } = await signedIn();
    Object.defineProperty(at, "artifact", {
      configurable: true,
      get: () => {
        throw new Error("The disk is gone.");
      },
    });
    expect(await why(service, { kind: "preview", canvasId: CANVAS })).toBe("shares-failed");
    await later(0);
    expect(service.status()).not.toHaveProperty("problem");
    expect(await why(service, { kind: "preview", canvasId: CANVAS })).toBe("shares-failed");
    expect(service.status()).toMatchObject({ problem: "shares-failed" });
    expect(await later(MINUTE - 1)).toBe(false);
    expect(await later(1)).toBe(true);
    expect(service.status()).not.toHaveProperty("problem");
  });

  it("is that it is busy, and then it is not done later either", async () => {
    const { at, credentials, kept, make } = await signedIn();
    const service = make(credentials, 20);
    let goesOn = (): void => undefined;
    at.holds = new Promise((resolve) => {
      goesOn = resolve;
    });
    service.soon();
    at.artifact = plain();
    expect(await why(service, SHARE)).toBe("shares-busy");
    at.holds = undefined;
    goesOn();
    await service.idle();
    expect(at.asked).toBe(1);
    expect(kept()).toEqual([]);
  });
});
