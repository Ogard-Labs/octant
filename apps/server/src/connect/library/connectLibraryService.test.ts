// The artifact library as a person has it on their computers: turned on and
// off, brought back with a recovery code, deleted, and left behind. What goes
// through it is what artifact sync makes of real Canvas versions.

import { randomBytes, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Journal } from "../../persistence/journal";
import { REPLICA_ARTIFACT_EVENT_NAMES } from "../../replica/replicaArtifactEvents";
import { turnOver } from "./connectLibraryComputer";
import { makeLibraryCode } from "./connectLibraryKeys";
import { LibraryStore } from "./connectLibraryStore";
import { LibrarySync } from "./connectLibrarySync";
import { forgetTestFolders } from "./connectLibrarySync.test-support";
import { exampleEntry } from "./connectLibraryVectors.test-support";
import {
  settleHosts,
  stolen,
  stopTestHosts,
  TestHost,
  testHosts,
  type TestHost as Host,
} from "./connectLibraryService.test-support";

afterEach(async () => {
  vi.restoreAllMocks();
  await stopTestHosts();
  forgetTestFolders();
});

const HOUR_MS = 60 * 60_000;
const EVERYTHING = { kind: "turn-on", send: "everything" } as const;
const NEW_ONLY = { kind: "turn-on", send: "new" } as const;
/** This computer itself cannot go on. */
const FAILING = { standing: "trouble", problem: "library-failed" };

/** Computers that all have the library on, and nothing in it. */
async function on(...names: ReadonlyArray<string>) {
  const made = await testHosts(...names);
  for (const host of made.hosts) await host.does(EVERYTHING);
  await settleHosts(...made.hosts);
  return made;
}

describe("turning the library on", () => {
  it("sends nothing before, and then what the person chose", async () => {
    const { hosts, service } = await testHosts("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    await studio.write("Old plan");
    await laptop.write("Old notes");
    expect(service.asked).toBe(0);
    expect(studio.standing()).toBe("off");
    expect((await studio.does({ kind: "count" })).count).toMatchObject({ versions: 1 });

    await studio.does(EVERYTHING);
    await laptop.does(NEW_ONLY);
    await settleHosts(studio, laptop);
    await laptop.write("New notes");
    await settleHosts(studio, laptop);
    expect(studio.synced()).toEqual(["New notes", "Old plan"]);
    expect(laptop.synced()).toEqual(["New notes", "Old plan"]);
    expect([studio.standing(), laptop.standing()]).toEqual(["in-step", "in-step"]);
    expect(service.searched()).not.toContain("Old plan");
  });

  it("sends a history in order, with what each version came from", async () => {
    const { hosts } = await testHosts("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    const written = [];
    for (let at = 1; at <= 45; at += 1) {
      written.push(await studio.write(`Draft ${String(at)}`, { canvasId }));
    }
    await studio.does(EVERYTHING);
    await laptop.does(NEW_ONLY);
    await settleHosts(studio, laptop);
    const [artifact] = laptop.artifacts.state().artifacts;
    expect(artifact?.versions.map(({ versionId }) => versionId)).toEqual(
      written.map(({ versionId }) => versionId),
    );
    expect(artifact?.versions.map(({ parentVersionIds }) => parentVersionIds[0])).toEqual([
      undefined,
      ...written.slice(0, -1).map(({ versionId }) => versionId),
    ]);
    expect(studio.library.status()).toMatchObject({ standing: "in-step", waiting: 0 });
  });

  it("is refused beside a replica of the person's own, and turns off a store that is not in one", async () => {
    const { hosts } = await testHosts("Studio");
    const [studio] = hosts as [Host];
    studio.isMemberElsewhere = true;
    studio.otherStoreIsOn = true;
    expect(await studio.refusal(EVERYTHING)).toBe("other-store");
    expect(studio.otherStoreIsOn).toBe(true);
    expect(studio.library.status().otherStore).toBe("joined");
    studio.isMemberElsewhere = false;
    expect(studio.library.status().otherStore).toBe("in-use");
    const { library } = await studio.does(EVERYTHING);
    expect(studio.otherStoreIsOn).toBe(false);
    expect(library.otherStore).toBeUndefined();
  });

  it("is refused where the service keeps none, and when it cannot be asked", async () => {
    const { hosts, service } = await testHosts("Studio");
    const [studio] = hosts as [Host];
    service.takes = false;
    expect((await studio.does({ kind: "look" })).library.offered).toBe(false);
    expect(await studio.refusal(EVERYTHING)).toBe("not-offered");
    service.down = "unreachable";
    expect(await studio.refusal(EVERYTHING)).toBe("unreachable");
    expect(studio.library.isOn).toBe(false);
    studio.isSignedIn = false;
    expect(await studio.refusal(EVERYTHING)).toBe("no-sign-in");
  });

  it("goes on with what was here before after the connection was gone for a while", async () => {
    const { hosts, service } = await testHosts("Studio");
    const [studio] = hosts as [Host];
    for (let at = 1; at <= 45; at += 1) await studio.write(`Old ${String(at)}`);
    service.sendsLeft = 8;
    await studio.does(EVERYTHING);
    await studio.library.idle();
    expect(studio.synced().length).toBeLessThan(45);
    service.down = undefined;
    // Only the regular look, which nobody asks for.
    for (let round = 0; round < 3; round += 1) {
      service.now += 5 * 60_000;
      studio.library.look();
      await studio.library.idle();
    }
    expect(studio.synced()).toHaveLength(45);
    expect(studio.standing()).toBe("in-step");
  });

  it("also sends what was here before when the person says so later", async () => {
    const { hosts } = await testHosts("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    await studio.write("Old plan");
    for (const host of [studio, laptop]) await host.does(NEW_ONLY);
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual([]);
    await studio.does(EVERYTHING);
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Old plan"]);
  });

  it("counts what is not there yet, also when it is turned on again", async () => {
    const { hosts } = await testHosts("Studio");
    const [studio] = hosts as [Host];
    await studio.write("One");
    await studio.write("Two");
    const count = async () => (await studio.does({ kind: "count" })).count;
    expect(await count()).toMatchObject({ versions: 2 });
    await studio.does(EVERYTHING);
    await settleHosts(studio);
    await studio.does({ kind: "turn-off" });
    await studio.write("Three");
    expect(await count()).toMatchObject({ versions: 1 });
  });

  it("does not say that there is no recovery code before it has read anything", async () => {
    const { hosts } = await on("Studio");
    const [studio] = hosts as [Host];
    expect(studio.library.status().code).toEqual({ kind: "none" });
    studio.isSignedIn = false;
    studio.restart();
    studio.isSignedIn = true;
    expect(studio.library.status().code).toEqual({ kind: "unread" });
  });

  it("goes on after a restart, also with what was made before anything was read", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    service.down = "unreachable";
    studio.restart();
    await studio.write("Made offline");
    expect(studio.waiting()).toBe(1);
    await studio.look();
    expect(studio.library.status()).toMatchObject({
      standing: "trouble",
      problem: "unreachable",
      waiting: 1,
    });
    service.down = undefined;
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Made offline"]);
    expect(studio.waiting()).toBe(0);
  });

  it("keeps the libraries of two accounts apart", async () => {
    const { hosts } = await on("Studio");
    const [studio] = hosts as [Host];
    const { row } = studio;
    studio.email = "work@example.com";
    expect(studio.library.isOn).toBe(false);
    expect(studio.standing()).toBe("off");
    studio.email = "Me@example.com";
    expect(studio.row).toBe(row);
  });
});

describe("a library that is on", () => {
  it("says what stands in its way", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    service.isFull = true;
    await studio.write("Too much");
    expect(studio.library.status()).toMatchObject({ standing: "full", waiting: 1 });
    service.isFull = false;
    service.takes = false;
    await studio.look();
    expect(studio.standing()).toBe("paused");
    service.takes = true;
    await settleHosts(studio, laptop);
    expect(studio.library.status()).toMatchObject({ standing: "in-step", waiting: 0 });
    expect(laptop.synced()).toEqual(["Too much"]);
    expect(laptop.library.status().computers).toEqual([
      expect.objectContaining({ standing: "in-step", name: "Studio" }),
      expect.objectContaining({ standing: "in-step", own: true }),
    ]);
  });

  it("says that a version waits until it is there, however often it looks meanwhile", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    service.sendsLeft = 0;
    await studio.write("Launch");
    await studio.look();
    expect(studio.library.status().waiting).toBe(1);
    // Once the service answers again it has no room for that, so it is signed anew later.
    service.down = undefined;
    service.isFull = true;
    await studio.look();
    expect(studio.library.status()).toMatchObject({ standing: "full", waiting: 1 });
    service.isFull = false;
    await settleHosts(studio, laptop);
    expect(studio.library.status()).toMatchObject({ standing: "in-step", waiting: 0 });
    expect(laptop.synced()).toEqual(["Launch"]);
  });

  it("writes nothing down where nothing is new, also while something waits", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    await studio.write("Launch");
    await settleHosts(studio, laptop);
    service.isFull = true;
    await studio.write("Notes");
    await settleHosts(studio, laptop);
    expect(studio.waiting()).toBe(1);
    const appending = vi.spyOn(Journal.prototype, "append");
    await settleHosts(studio, laptop);
    expect(appending).not.toHaveBeenCalled();
  });

  it("asks for the eight digits of a computer that was let in with six", async () => {
    const { hosts } = await testHosts("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    laptop.listed.matched.clear();
    studio.listed.matched.clear();
    for (const host of [studio, laptop]) await host.does(EVERYTHING);
    await settleHosts(studio, laptop);
    await studio.write("Not for everybody");
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual([]);
    expect([studio.standing(), laptop.standing()]).toEqual(["needs-digits", "needs-digits"]);
  });

  it("waits for the keys of another computer, and for none to a file that is no computer's", async () => {
    const { hosts, service } = await on("Studio", "Laptop", "Lost one");
    const [studio, laptop, lost] = hosts as [Host, Host, Host];
    await studio.write("Plan");
    await settleHosts(...hosts);
    // A computer that comes later reads that there is something before it is given the keys.
    const late = new TestHost(service, "Late");
    await studio.listed.accept(late.listed);
    await late.does(NEW_ONLY);
    await late.library.idle();
    expect(late.standing()).toBe("needs-keys");
    await settleHosts(...hosts, late);
    expect(late.standing()).toBe("in-step");

    // Somebody at a computer that is in may hand back what they like in another's row.
    const row = studio.row ?? "";
    const junk = Buffer.concat([Buffer.from("octlib/1"), randomBytes(4088)]);
    const number = (service.rows.get(row)?.newest ?? 0) + 1;
    const file = { row, number, kind: "change", bytes: junk } as never;
    await service.for(lost.listed.member).send(file, () => true);
    await settleHosts(studio, laptop);
    await studio.listed.remove(lost.listed);
    await laptop.listed.hear();
    await settleHosts(studio, laptop);
    await studio.write("Afterwards");
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Afterwards", "Plan"]);
    expect(laptop.standing()).toBe("in-step");
  });

  it("sends nothing of a thread in Plan, and nothing that a person deleted", async () => {
    const { hosts } = await testHosts("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    studio.isPlan = true;
    await studio.write("Only a plan");
    await studio.does(EVERYTHING);
    await laptop.does(EVERYTHING);
    await settleHosts(studio, laptop);
    expect(studio.artifacts.state().artifacts).toEqual([]);
    studio.isPlan = false;
    const { canvasId } = await studio.write("Short-lived");
    await settleHosts(studio, laptop);
    await studio.sync.artifactDeleted(canvasId);
    await settleHosts(studio, laptop);
    // Off and on again asks for everything once more, and that is still deleted.
    await studio.does({ kind: "turn-off" });
    await studio.does(EVERYTHING);
    await settleHosts(studio, laptop);
    const [held] = laptop.artifacts.state().artifacts;
    expect(held?.tombstones).toHaveLength(1);
    expect(held?.versions).toHaveLength(1);
  });

  it("says that this computer itself cannot go on, for as long as that is so", async () => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    await studio.write("Launch");
    const keeping = vi.spyOn(LibraryStore.prototype, "put").mockImplementation(() => {
      throw new Error("The disk is full.");
    });
    // Whatever else goes on beside that has nothing to write, and says nothing of it.
    for (const _ of [1, 2]) {
      await laptop.look();
      expect(laptop.library.status()).toMatchObject(FAILING);
    }
    keeping.mockRestore();
    await laptop.look();
    expect(laptop.synced()).toEqual(["Launch"]);
    expect(laptop.library.status()).toMatchObject({ standing: "in-step" });
    // Nor once it is opened anew for any other reason.
    laptop.isSignedIn = false;
    expect(laptop.standing()).toBe("off");
    laptop.isSignedIn = true;
    expect(laptop.standing()).toBe("reading");
  });

  it("begins anew when its keys are gone from the credential store", async () => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    await studio.write("Before");
    await settleHosts(studio, laptop);
    const { row } = studio;
    studio.credentials.clear();
    studio.restart();
    await settleHosts(studio, laptop);
    await studio.write("After");
    await settleHosts(studio, laptop);
    expect(studio.row).not.toBe(row);
    expect(laptop.synced()).toEqual(["After", "Before"]);
    expect(studio.standing()).toBe("in-step");
  });
});

describe("an artifact that a person deletes on one computer for good", () => {
  it.each([
    ["while the library was off there", true],
    ["right before it was to be taken in", false],
  ] as const)("keeps nothing waiting that came after what was read %s", async (_, isOff) => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    await studio.write("Launch", { canvasId });
    await settleHosts(studio, laptop);
    const syncing = vi.spyOn(laptop.sync, "sync");
    if (isOff) await laptop.does({ kind: "turn-off" });
    else syncing.mockResolvedValue(undefined);
    await studio.write("Launch day", { canvasId });
    await studio.write("Notes");
    await laptop.look();
    expect(laptop.synced()).toEqual(["Launch"]);
    const written = vi.spyOn(Journal.prototype, "append");
    laptop.purge(canvasId);
    syncing.mockRestore();
    if (isOff) await laptop.does(EVERYTHING);
    // With what it has read already, and nothing new to tell it that anything changed.
    else await laptop.sync.sync();
    await laptop.library.idle();
    expect(laptop.synced()).toEqual(["Notes"]);
    // The journal is told only of the one that it did not know already.
    const events = written.mock.calls.flatMap(
      ([input]) => (input as { readonly events: ReadonlyArray<{ eventName: string }> }).events,
    );
    const { changeErased } = REPLICA_ARTIFACT_EVENT_NAMES;
    expect(events.filter(({ eventName }) => eventName === changeErased)).toHaveLength(1);
    // Nor would a restore count what nobody can read any more.
    expect(await laptop.library.replica.restoreListing()).toMatchObject({ unread: [] });
    laptop.restart();
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Notes"]);
    await studio.write("Launch week", { canvasId });
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Launch week", "Notes"]);
    expect(laptop.libraryText()).not.toContain("Launch day");
    expect(laptop.standing()).toBe("in-step");
  });

  it.each([
    ["of which some is there already", true],
    ["of which nothing is there", false],
  ] as const)(
    "does not go out after a restart where it was signed just before, %s",
    async (_, isThere) => {
      const { hosts, service } = await on("Studio", "Laptop");
      const [studio, laptop] = hosts as [Host, Host];
      const canvasId = randomUUID();
      if (isThere) await studio.write("Launch", { canvasId });
      await settleHosts(studio, laptop);
      service.down = "unreachable";
      await studio.write("Launch day", { canvasId });
      await studio.library.idle();
      expect(studio.libraryText()).toContain("Launch day");
      // Octant stops before the library had the time to forget it.
      studio.library.stop();
      studio.purge(canvasId);
      studio.restart();
      service.down = undefined;
      await settleHosts(studio, laptop);
      expect(laptop.synced()).toEqual(isThere ? ["Launch"] : []);
      expect(studio.synced()).toEqual([]);
      expect(studio.libraryText()).not.toContain("Launch");
      await studio.write("Notes");
      await settleHosts(studio, laptop);
      expect(laptop.synced()).toContain("Notes");
    },
  );

  it("has nothing that was said of it go out either, where the library has no version of it", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    await studio.write("Launch", { canvasId });
    await settleHosts(studio, laptop);
    await studio.does({ kind: "delete-everything" });
    await settleHosts(studio, laptop);
    for (const host of [studio, laptop]) await host.does(NEW_ONLY);
    await settleHosts(studio, laptop);
    await studio.comment(canvasId, "At nine");
    await settleHosts(studio, laptop);
    service.down = "unreachable";
    await studio.comment(canvasId, "At ten");
    await studio.library.idle();
    for (const text of ["At nine", "At ten"]) expect(studio.libraryText()).toContain(text);
    // Octant stops before the library had the time to forget it.
    studio.library.stop();
    studio.purge(canvasId);
    studio.restart();
    service.down = undefined;
    await settleHosts(studio, laptop);
    for (const text of ["At nine", "At ten"]) expect(studio.libraryText()).not.toContain(text);
    expect(laptop.libraryText()).toContain("At nine");
    expect(laptop.libraryText()).not.toContain("At ten");
    expect(studio.standing()).toBe("in-step");
  });

  it("does not come back where Octant stopped before the library let go of it", async () => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    const syncing = vi.spyOn(laptop.sync, "sync").mockResolvedValue(undefined);
    await studio.write("Offer", { canvasId });
    await studio.write("Notes");
    await laptop.look();
    syncing.mockRestore();
    // The journal says already that this is done with, and the library is about to say so too.
    const together = vi.spyOn(LibraryStore.prototype, "together").mockImplementation(() => {
      throw new Error("Octant has stopped.");
    });
    laptop.purge(canvasId);
    await turnOver();
    laptop.library.stop();
    together.mockRestore();
    expect(laptop.libraryText()).toContain("Offer");
    laptop.restart();
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Notes"]);
    expect(laptop.libraryText()).not.toContain("Offer");
    expect(laptop.standing()).toBe("in-step");
  });

  it("does not come back where Octant stopped while the library was busy with something else", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    await studio.write("Offer", { canvasId });
    await settleHosts(studio, laptop);
    const syncing = vi.spyOn(laptop.sync, "sync").mockResolvedValue(undefined);
    await studio.write("Final offer", { canvasId });
    await studio.write("Notes");
    await laptop.look();
    syncing.mockRestore();
    let goOn = () => undefined as void;
    service.holds = new Promise((resolve) => (goOn = resolve));
    laptop.library.soon();
    await turnOver();
    laptop.purge(canvasId);
    laptop.library.stop();
    goOn();
    expect(laptop.libraryText()).toContain("Final offer");
    laptop.restart();
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Notes"]);
    expect(laptop.libraryText().toLowerCase()).not.toContain("offer");
    expect(laptop.standing()).toBe("in-step");
  });

  it("does not come back where Octant stopped as a version of it got there", async () => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    const forgets = vi.spyOn(LibraryStore.prototype, "forgetArtifacts").mockImplementation(() => {
      throw new Error("Octant has stopped.");
    });
    const { publish } = LibrarySync.prototype;
    const publishing = vi
      .spyOn(LibrarySync.prototype, "publish")
      .mockImplementation(async function (this: LibrarySync, ...asked) {
        const sent = await publish.apply(this, asked);
        studio.purge(canvasId);
        return sent;
      });
    await studio.write("Launch", { canvasId });
    await studio.library.idle();
    studio.library.stop();
    for (const each of [forgets, publishing]) each.mockRestore();
    expect(studio.libraryText()).toContain("Launch");
    studio.restart();
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Launch"]);
    expect(studio.synced()).toEqual([]);
    expect(studio.libraryText()).not.toContain("Launch");
    expect(studio.standing()).toBe("in-step");
  });

  it.each([
    ["to be signed", "hold"],
    ["for its place to be written down", "credentials"],
    ["because the service told it to", "service"],
  ] as const)("does not go out where it waited at that moment %s", async (_, wait) => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const { canvasId } = await studio.write("Launch");
    await settleHosts(studio, laptop);
    const newest = () => service.rows.get(String(studio.row))?.newest ?? 0;
    const before = newest();
    const says = [
      ["Draft", async (id: string) => void (await studio.write("Draft", { canvasId: id }))],
      ["At nine", (id: string) => studio.comment(id, "At nine")],
    ] as const;
    for (const [text, say] of says) {
      // The comment is on one that is there already, and the version is all there is of its own.
      const id = text === "Draft" ? randomUUID() : String(canvasId);
      const purge = () => studio.purge(id);
      let goOn = () => undefined as void;
      // So long ago that it has to look what is new before it signs anything.
      service.now += 10 * 60_000;
      if (wait === "hold") service.holds = new Promise((resolve) => (goOn = resolve));
      else if (wait === "credentials") studio.onNextSecret = purge;
      else service.whileItWaits = purge;
      const { asked } = service;
      const saying = say(id);
      if (wait === "hold") {
        await vi.waitFor(() => expect(service.asked).toBeGreaterThan(asked));
        purge();
        goOn();
      }
      await saying;
      await settleHosts(studio, laptop);
      expect(studio.libraryText()).not.toContain(text);
      expect(laptop.libraryText()).not.toContain(text);
      expect(studio.standing()).toBe("in-step");
    }
    expect(newest()).toBe(before);
    expect(laptop.synced()).toEqual(["Launch"]);
    await studio.write("Notes");
    await settleHosts(studio, laptop);
    expect(newest()).toBe(before + 1);
    expect(laptop.synced()).toEqual(["Launch", "Notes"]);
  });

  it("is not taken in where that was about to begin", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    const syncing = vi.spyOn(laptop.sync, "sync").mockResolvedValue(undefined);
    await studio.write("Offer", { canvasId });
    await studio.write("Notes");
    await laptop.look();
    const { replica } = laptop.library;
    const listing = await replica.restoreListing();
    if (listing.status !== "listed") throw new Error("It was read just now.");
    expect(listing.unread).toHaveLength(2);
    // Another turn goes on, and this one waits for it as the person deletes the artifact.
    let goOn = () => undefined as void;
    service.holds = new Promise((resolve) => (goOn = resolve));
    laptop.library.soon();
    const reading = replica.restoreRead({ listed: listing.listed, slots: listing.unread });
    await turnOver();
    laptop.purge(canvasId);
    goOn();
    expect(await reading).toMatchObject({ status: "read" });
    syncing.mockRestore();
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Notes"]);
    expect(laptop.libraryText()).not.toContain("Offer");
    expect(laptop.standing()).toBe("in-step");
  });

  it("does not go out where the disk was full when it was to be forgotten", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    service.down = "unreachable";
    await studio.write("Offer", { canvasId });
    await studio.library.idle();
    const isFull = () => {
      throw new Error("The disk is full.");
    };
    const forgets = vi.spyOn(LibraryStore.prototype, "forgetArtifacts").mockImplementation(isFull);
    const writes = vi.spyOn(Journal.prototype, "append").mockImplementation(isFull);
    studio.purge(canvasId);
    writes.mockRestore();
    service.down = undefined;
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual([]);
    expect(studio.library.status()).toMatchObject(FAILING);
    expect(await studio.refusal({ kind: "list-room" })).toBe("library-failed");
    // Said as soon as it is known, and not only once something else was tried.
    studio.restart();
    await studio.library.idle();
    studio.purge(randomUUID());
    await turnOver();
    expect(studio.library.status()).toMatchObject(FAILING);
    forgets.mockRestore();
    await studio.write("Notes");
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Notes"]);
    expect(studio.libraryText()).not.toContain("Offer");
    expect(studio.standing()).toBe("in-step");
  });

  it("does not go out where the disk did not say which libraries there are", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    service.down = "unreachable";
    await studio.write("Offer", { canvasId });
    await studio.library.idle();
    service.down = undefined;
    await studio.whileLibrariesHide(async () => {
      studio.purge(canvasId);
      await settleHosts(studio, laptop);
      expect(laptop.synced()).toEqual([]);
      expect(studio.library.status()).toMatchObject(FAILING);
    });
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual([]);
    expect(studio.libraryText()).not.toContain("Offer");
    expect(studio.standing()).toBe("in-step");
  });

  it.each([
    ["", false],
    [", also as it starts again", true],
  ] as const)(
    "does not come back where the disk did not say which libraries there are%s",
    async (_, hasStopped) => {
      const { hosts } = await on("Studio", "Laptop");
      const [studio, laptop] = hosts as [Host, Host];
      const canvasId = randomUUID();
      const syncing = vi.spyOn(laptop.sync, "sync").mockResolvedValue(undefined);
      await studio.write("Offer", { canvasId });
      await studio.write("Notes");
      await laptop.look();
      syncing.mockRestore();
      expect(laptop.libraryText()).toContain("Offer");
      await laptop.whileLibrariesHide(async () => {
        laptop.purge(canvasId);
        if (hasStopped) laptop.restart();
        await laptop.look();
        expect(laptop.synced()).toEqual([]);
        expect(laptop.library.status()).toMatchObject(FAILING);
      });
      await settleHosts(studio, laptop);
      expect(laptop.synced()).toEqual(["Notes"]);
      expect(laptop.libraryText()).not.toContain("Offer");
      expect(laptop.standing()).toBe("in-step");
    },
  );

  it("still goes back to a service that lost it, with what was sent before it and after", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    const putBack = service.backup();
    await studio.write("Launch");
    await studio.write("Offer", { canvasId });
    await studio.write("Notes");
    await studio.library.idle();
    putBack();
    // The first of them is about to go back. Nobody could check the others without this one.
    service.whileItWaits = () => studio.purge(canvasId);
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Launch", "Notes", "Offer"]);
    expect(studio.synced()).toEqual(["Launch", "Notes"]);
    expect(studio.libraryText()).not.toContain("Offer");
    expect([studio.standing(), laptop.standing()]).toEqual(["in-step", "in-step"]);
  });

  it("does not take along what is read only after that", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    await studio.write("Launch", { canvasId });
    await settleHosts(studio, laptop);
    await studio.write("Launch day", { canvasId });
    await studio.comment(canvasId, "At nine");
    await studio.library.idle();
    let goOn = () => undefined as void;
    service.holds = new Promise((resolve) => (goOn = resolve));
    laptop.library.soon();
    laptop.purge(canvasId);
    goOn();
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Launch day"]);
    expect(laptop.artifacts.state().commentsSeen(canvasId as never)).toHaveLength(1);
    expect(laptop.standing()).toBe("in-step");
  });

  it("is not one that sync never took in, whose text the library here still has", async () => {
    const made = await on("Studio", "Laptop");
    const [studio, laptop] = made.hosts as [Host, Host];
    const thief = await stolen(made);
    const says = (kind: Parameters<typeof exampleEntry>[0], other: object) =>
      thief.sync.publish({
        queueId: randomUUID(),
        displayName: "Computer",
        build: ({ instanceId, publicKey, sequence }) => {
          const at = { row: instanceId, number: sequence, publicKey };
          const entry = exampleEntry(kind, at) as { readonly artifact: object };
          const artifact = { ...entry.artifact, canvasId, projectName: "Fair" };
          return { ...entry, artifact, ...other } as never;
        },
      });
    const canvasId = randomUUID();
    // Not what it is, so that sync refuses it, and takes in what is said of it.
    await says("artifact-version", { contentHash: "0".repeat(64) });
    await says("canvas-comment", {});
    await settleHosts(studio, laptop);
    expect(laptop.artifacts.state().commentsSeen(canvasId as never)).toHaveLength(1);
    laptop.restart();
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual([]);
    expect(laptop.standing()).toBe("in-step");
    expect(laptop.libraryText().split("Fair")).toHaveLength(3);
  });
});

describe("an older backup that is put back to have such an artifact again", () => {
  /** Versions that the backup knows nothing of are deleted, and one more comes after that. */
  const deleted = async (...between: ReadonlyArray<string>) => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    await studio.write("Launch", { canvasId });
    await settleHosts(studio, laptop);
    const putBack = laptop.backup();
    const notes = await studio.write("Notes");
    const places: string[] = [];
    for (const title of between) {
      await studio.write(title, { canvasId });
      places.push(`${String(studio.row)}/${String(service.rows.get(String(studio.row))?.newest)}`);
      // So much that each of those has to be asked for by itself.
      for (const each of ["One", "Two", "Three", "Four", "Five"]) {
        await studio.comment(String(notes.canvasId), `${title}, ${each}`);
      }
    }
    await settleHosts(studio, laptop);
    laptop.purge(canvasId);
    await laptop.look();
    await studio.write("The last", { canvasId });
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Notes", "The last"]);
    return { canvasId, laptop, places, putBack, service, studio };
  };

  it("brings all of it in one look, and shows no two versions before that", async () => {
    const between = ["Draft 1", "Draft 2", "Draft 3", "Draft 4", "Draft 5"];
    const { canvasId, laptop, putBack, service } = await deleted(...between);
    service.down = "unreachable";
    laptop.restart(putBack);
    await laptop.look();
    expect(laptop.synced()).toEqual(["Launch", "Notes"]);
    expect(laptop.shownAs(canvasId)).toEqual({ status: "current" });
    service.down = undefined;
    await laptop.look();
    expect(laptop.synced()).toEqual([...between, "Launch", "Notes", "The last"]);
    expect(laptop.shownAs(canvasId)).toEqual({ status: "current" });
    expect(laptop.standing()).toBe("in-step");
  });

  it("goes on without what the service does not hand out, and says that it is missing", async () => {
    const { laptop, places, putBack, service, studio } = await deleted("Launch day");
    for (const place of places) service.hides.add(place);
    laptop.restart(putBack);
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Launch", "Notes"]);
    expect(laptop.standing()).toBe("in-step");
    service.now += HOUR_MS;
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Launch", "Notes", "The last"]);
    expect(laptop.standing()).toBe("missing");
    service.hides.clear();
    service.now += HOUR_MS;
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Launch", "Launch day", "Notes", "The last"]);
    expect(laptop.standing()).toBe("in-step");
  });

  it("sends nothing once more that still waited in that backup", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    service.down = "unreachable";
    const { canvasId } = await studio.write("Launch");
    await studio.library.idle();
    const putBack = studio.backup();
    service.down = undefined;
    await settleHosts(studio, laptop);
    const row = service.rows.get(String(studio.row));
    const newest = row?.newest;
    studio.purge(String(canvasId));
    await settleHosts(studio, laptop);
    studio.restart(putBack);
    expect(studio.waiting()).toBe(1);
    await settleHosts(studio, laptop);
    expect(studio.waiting()).toBe(0);
    expect(studio.synced()).toEqual(["Launch"]);
    expect(row?.newest).toBe(newest);
  });

  it("brings what was sent later in the place that one never got as far as", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    await studio.write("Notes");
    await settleHosts(studio, laptop);
    const newest = () => service.rows.get(String(studio.row))?.newest ?? 0;
    const before = newest();
    service.down = "unreachable";
    const { canvasId } = await studio.write("Offer");
    await studio.library.idle();
    expect(studio.libraryText()).toContain("Offer");
    studio.purge(String(canvasId));
    await studio.library.idle();
    service.down = undefined;
    await settleHosts(studio, laptop);
    const putBack = studio.backup();
    const plan = await studio.write("Plan");
    await settleHosts(studio, laptop);
    expect(newest()).toBe(before + 1);
    studio.restart(putBack);
    await settleHosts(studio, laptop);
    for (const host of [studio, laptop]) {
      expect(host.synced()).toEqual(["Notes", "Plan"]);
      expect(host.standing()).toBe("in-step");
    }
    expect(studio.shownAs(String(plan.canvasId))).toEqual({ status: "current" });
  });

  it("takes a new artifact for a deleted one where the answer to it was lost right before", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const putBack = studio.backup();
    service.losesAnswer = true;
    const { canvasId } = await studio.write("Offer");
    await studio.library.idle();
    studio.restart(putBack);
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Offer"]);
    expect(studio.synced()).toEqual([]);
    expect(studio.standing()).toBe("in-step");
    await laptop.write("Offer, signed", { canvasId: String(canvasId) });
    await settleHosts(studio, laptop);
    expect(studio.synced()).toEqual(["Offer, signed"]);
    expect(studio.shownAs(String(canvasId))).toEqual({ status: "current" });
    await studio.write("Notes");
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Notes", "Offer", "Offer, signed"]);
  });

  it("brings nothing that an Octant from before had to forget, which wrote nothing of that down", async () => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const canvasId = randomUUID();
    await studio.write("Launch", { canvasId });
    await settleHosts(studio, laptop);
    // Read, and not taken in when the person deletes it.
    const syncing = vi.spyOn(laptop.sync, "sync").mockResolvedValue(undefined);
    await studio.write("Launch day", { canvasId });
    await laptop.look();
    laptop.purge(canvasId);
    // Before the library here says that sync is done with it as well.
    const asItWas = laptop.backup();
    await laptop.library.idle();
    syncing.mockRestore();
    laptop.restartFromBefore(asItWas);
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual([]);
    expect(laptop.libraryText()).not.toContain("Launch");
    expect(laptop.standing()).toBe("in-step");
  });
});

describe("turning the library off", () => {
  it("stops sync at once, and leaves what is here and there", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    await studio.write("Kept");
    await settleHosts(studio, laptop);
    service.isFull = true;
    await studio.write("Waits");
    await studio.does({ kind: "turn-off" });
    service.isFull = false;
    await studio.write("Stays here");
    await settleHosts(studio, laptop);
    expect(studio.waiting()).toBe(0);
    expect(studio.standing()).toBe("off");
    expect(laptop.synced()).toEqual(["Kept"]);
    studio.restart();
    expect(studio.library.isOn).toBe(false);

    await studio.does(EVERYTHING);
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Kept", "Stays here", "Waits"]);
  });

  it("sends nothing afterwards that was signed before and did not get there", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    await studio.write("Kept");
    await settleHosts(studio, laptop);
    const { row } = studio;
    service.down = "unreachable";
    await studio.write("Not sent");
    await studio.does({ kind: "turn-off" });
    service.down = undefined;
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Kept"]);

    // New versions only is taken at its word, and its row goes on where it was.
    await studio.does(NEW_ONLY);
    await studio.write("After");
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["After", "Kept"]);
    expect(studio.row).toBe(row);
    expect(studio.standing()).toBe("in-step");
  });

  it("goes on in its row when what it took for lost had arrived", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const { row } = studio;
    service.losesAnswer = true;
    await studio.write("Arrived");
    await studio.does({ kind: "turn-off" });
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Arrived"]);
    await studio.does(NEW_ONLY);
    await studio.write("After");
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["After", "Arrived"]);
    expect(studio.row).toBe(row);
  });

  it("sends nothing that waited for its turn, and takes nothing more in", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    await laptop.write("From the laptop");
    let goOn = (): void => undefined;
    service.holds = new Promise((resolve) => {
      goOn = resolve;
    });
    studio.library.soon();
    const writing = studio.write("Queued");
    await studio.does({ kind: "turn-off" });
    service.holds = undefined;
    goOn();
    await writing;
    await settleHosts(laptop);
    expect(studio.synced()).toEqual([]);
    expect(laptop.synced()).toEqual(["From the laptop"]);
  });

  it("sends no change that is on its way out at that moment", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    const turnOff = () => void studio.ask({ kind: "turn-off" });
    // Told to wait by the service, and while its place is written down first.
    for (const wait of ["service", "credentials"] as const) {
      if (wait === "service") service.whileItWaits = turnOff;
      else studio.onNextSecret = turnOff;
      await studio.write(`Not sent, ${wait}`);
      await studio.library.idle();
      expect(studio.library.isOn).toBe(false);
      await settleHosts(studio, laptop);
      expect(laptop.synced()).toEqual([]);
      await studio.does({ kind: "turn-on", send: "new" });
      await settleHosts(studio, laptop);
    }
    // Its row goes on, and what was held back stays where it is.
    await studio.write("Sent");
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Sent"]);
  });

  it.each([
    ["", false],
    [" in the place of one that was deleted for good before it could", true],
  ] as const)(
    "takes in what got there at that moment%s, once it is on again",
    async (_, isAgain) => {
      const { hosts, service } = await on("Studio", "Laptop");
      const [studio, laptop] = hosts as [Host, Host];
      const canvasId = randomUUID();
      await studio.write("Launch", { canvasId });
      await settleHosts(studio, laptop);
      if (isAgain) {
        service.down = "unreachable";
        const offer = await studio.write("Offer");
        await studio.library.idle();
        studio.purge(String(offer.canvasId));
        await studio.library.idle();
        service.down = undefined;
        await settleHosts(studio, laptop);
      }
      const { publish } = LibrarySync.prototype;
      const publishing = vi
        .spyOn(LibrarySync.prototype, "publish")
        .mockImplementation(async function (this: LibrarySync, ...asked) {
          const sent = await publish.apply(this, asked);
          void studio.ask({ kind: "turn-off" });
          return sent;
        });
      await studio.write("Launch day", { canvasId });
      await studio.library.idle();
      publishing.mockRestore();
      expect(studio.library.isOn).toBe(false);
      expect(studio.waiting()).toBe(0);
      await studio.does(NEW_ONLY);
      await settleHosts(studio, laptop);
      for (const host of [studio, laptop]) {
        expect(host.synced()).toEqual(["Launch", "Launch day"]);
        expect(host.shownAs(canvasId)).toEqual({ status: "current" });
        expect(host.standing()).toBe("in-step");
      }
    },
  );

  it("sends nothing that waited for its turn to another account", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    let goOn = (): void => undefined;
    service.holds = new Promise((resolve) => {
      goOn = resolve;
    });
    studio.library.soon();
    const writing = studio.write("Queued");
    studio.email = "somebody.else@example.com";
    service.holds = undefined;
    goOn();
    await writing;
    await studio.library.idle();
    await settleHosts(laptop);
    expect(laptop.synced()).toEqual([]);
    expect(studio.standing()).toBe("off");
  });

  it("says why it cannot tell what is there", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio] = hosts as [Host];
    await studio.does({ kind: "turn-off" });
    studio.restart();
    service.down = "unreachable";
    expect(await studio.refusal({ kind: "look" })).toBe("unreachable");
    service.down = undefined;
    expect((await studio.does({ kind: "look" })).library).toMatchObject({
      standing: "off",
      offered: true,
    });
  });
});

describe("a recovery code", () => {
  /** Made and kept, as the person does it. */
  async function kept(host: Host): Promise<string> {
    const { code = "" } = await host.does({ kind: "make-code" });
    expect(await host.refusal({ kind: "keep-code", typed: "ABCD-EFGH" })).toBe("code-mistyped");
    expect(host.library.status().code).toEqual({ kind: "none" });
    const done = await host.does({ kind: "keep-code", typed: code.slice(-9).toLowerCase() });
    // Said at once, and not only when it has looked again.
    expect(done.library.code).toMatchObject({ kind: "stands", here: true, reaches: true });
    return code;
  }

  it("brings the library to a computer when no other is left", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    await studio.write("Lighthouse");
    await settleHosts(studio, laptop);
    const code = await kept(studio);
    await laptop.write("Orchard");
    await settleHosts(studio, laptop);
    expect(studio.library.status().code).toMatchObject({ kind: "stands", here: true });
    expect(laptop.library.status().code).toMatchObject({
      kind: "stands",
      on: "Studio",
      reaches: true,
    });

    // Both are gone, and the person begins a list with a computer they just bought.
    const bought = new TestHost(service, "New one");
    await bought.listed.start();
    expect(await bought.refusal({ kind: "use-code", code: "not a code" })).toBe("code-mistyped");
    expect(await bought.refusal({ kind: "use-code", code: makeLibraryCode() })).toBe(
      "code-unknown",
    );
    await bought.does({ kind: "use-code", code });
    await settleHosts(bought);
    expect(bought.synced()).toEqual(["Lighthouse", "Orchard"]);
    expect(bought.standing()).toBe("in-step");
  });

  it("is made right after turning on, before anything was sent", async () => {
    const { hosts, service } = await testHosts("Studio");
    const [studio] = hosts as [Host];
    expect(await studio.refusal({ kind: "make-code" })).toBe("library-off");
    await studio.does(EVERYTHING);
    service.down = "unreachable";
    expect(await studio.refusal({ kind: "make-code" })).toBe("unreachable");
    service.down = undefined;
    await kept(studio);
    await settleHosts(studio);
    expect(studio.library.status()).toMatchObject({
      standing: "in-step",
      code: { kind: "stands", here: true, reaches: true },
    });
  });

  it("is not called ready before the service has it, and can be typed again", async () => {
    const { hosts, service } = await on("Studio");
    const [studio] = hosts as [Host];
    await studio.write("Plan");
    await settleHosts(studio);
    const { code = "" } = await studio.does({ kind: "make-code" });
    const keep = { kind: "keep-code", typed: code.slice(-9) } as const;
    service.sendsLeft = 0;
    expect(await studio.refusal(keep)).toBe("unreachable");
    expect(studio.library.status().code).toEqual({ kind: "waits" });
    service.down = undefined;
    expect((await studio.does(keep)).library.code).toMatchObject({ kind: "stands", reaches: true });

    const bought = new TestHost(service, "New one");
    await bought.listed.start();
    await bought.does({ kind: "use-code", code });
    await settleHosts(bought);
    expect(bought.synced()).toEqual(["Plan"]);
  });

  it("is not called ready when the library was deleted as it was said", async () => {
    const { hosts, service } = await on("Studio");
    const [studio] = hosts as [Host];
    const { code = "" } = await studio.does({ kind: "make-code" });
    service.endsWithKeys = true;
    expect(await studio.refusal({ kind: "keep-code", typed: code.slice(-9) })).toBe("library-off");
    expect(studio.library.isOn).toBe(false);
    expect(studio.library.status()).toMatchObject({ deleted: {}, code: { kind: "none" } });
  });

  it("says nothing of a code after a restart before the service has answered", async () => {
    const { hosts, service } = await on("Studio");
    const [studio] = hosts as [Host];
    await kept(studio);
    service.down = "unreachable";
    studio.restart();
    await studio.look();
    expect(studio.library.status()).toMatchObject({
      standing: "trouble",
      code: { kind: "unread" },
    });
    service.down = undefined;
    await studio.look();
    expect(studio.library.status().code).toMatchObject({ kind: "stands", reaches: true });
  });

  it("asks about a computer that somebody took off, before it reads what that one wrote", async () => {
    const { hosts, service } = await on("Mini", "Studio", "Laptop");
    const [mini, studio, laptop] = hosts as [Host, Host, Host];
    const code = await kept(mini);
    await studio.write("Before it went");
    await laptop.write("From the laptop");
    await settleHosts(...hosts);
    // Whoever had the laptop took the studio off, and was then taken off as well.
    await laptop.listed.remove(studio.listed);
    await mini.listed.hear();
    await mini.listed.remove(laptop.listed);
    await settleHosts(mini);
    const bought = new TestHost(service, "New one");
    await bought.listed.start();
    const { asks } = await bought.does({ kind: "use-code", code });
    expect(asks).toEqual([
      expect.objectContaining({ member: studio.listed.member, offBy: "Laptop" }),
    ]);
    expect(bought.library.isOn).toBe(false);
    await bought.does({ kind: "use-code", code, had: [studio.listed.member] });
    await settleHosts(bought);
    expect(bought.synced()).toContain("Before it went");
  });
});

describe("deleting the library", () => {
  it("takes it off the service and turns it off everywhere, and what is on a computer stays", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    await laptop.write("Lighthouse");
    await settleHosts(studio, laptop);
    await laptop.does({ kind: "delete-everything" });
    expect(service.rows.size).toBe(0);
    await settleHosts(studio, laptop);
    expect(laptop.library.status()).toMatchObject({ standing: "off", deleted: { here: true } });
    expect(studio.library.status()).toMatchObject({ standing: "off", deleted: { on: "Laptop" } });
    expect(studio.synced()).toEqual(["Lighthouse"]);

    await studio.does(EVERYTHING);
    await laptop.does(NEW_ONLY);
    await settleHosts(studio, laptop);
    expect(studio.library.status().deleted).toBeUndefined();
    expect(service.rows.size).toBe(2);
    await studio.write("Orchard");
    await settleHosts(studio, laptop);
    expect(laptop.synced()).toEqual(["Lighthouse", "Orchard"]);
  });

  it("orders what this computer has no right to for later, and stops that", async () => {
    const { service } = await on("Studio");
    const bought = new TestHost(service, "New one");
    await bought.listed.start();
    expect((await bought.does({ kind: "look" })).library).toMatchObject({
      standing: "off",
      earlier: 1,
    });
    const { library } = await bought.does({ kind: "order-deletion" });
    expect(library.goesAt).toBe(service.goesAt);
    expect(service.goesAt).toBeDefined();
    const stopped = await bought.does({ kind: "stop-deletion" });
    expect(stopped.library.goesAt).toBeUndefined();
  });
});

describe("taking a computer off", () => {
  it("ends what it wrote where the person took it off", async () => {
    const { hosts } = await on("Studio", "Laptop", "Mini");
    const [studio, laptop, mini] = hosts as [Host, Host, Host];
    await laptop.write("Before");
    await settleHosts(studio, laptop, mini);
    const members = [laptop.listed.member];
    expect(await studio.library.takingOff(members, { anyway: false })).toBeUndefined();
    await studio.listed.remove(laptop.listed);
    await mini.listed.hear();
    await studio.write("After");
    await settleHosts(studio, mini);
    expect(mini.synced()).toEqual(["After", "Before"]);
    expect(await laptop.library.command({ kind: "look" })).toMatchObject({ status: "ok" });
    await laptop.library.idle();
    expect(laptop.standing()).toBe("signed-out");
  });

  it("warns on a computer that cannot say where that is, until the person goes on anyway", async () => {
    const { hosts, service } = await testHosts("Studio", "Laptop", "Mini");
    const [studio, laptop, mini] = hosts as [Host, Host, Host];
    const members = [laptop.listed.member];
    // Nobody has a library, so nothing ends.
    expect(await studio.library.takingOff(members, { anyway: false })).toBeUndefined();
    await laptop.does(EVERYTHING);
    await settleHosts(laptop);
    // Nobody else could open it then.
    expect(await studio.library.takingOff(members, { anyway: false })).toBe("library-last");
    expect(await studio.library.takingOff([mini.listed.member], { anyway: false })).toBeUndefined();
    await mini.does(EVERYTHING);
    await settleHosts(laptop, mini);
    expect(await studio.library.takingOff(members, { anyway: false })).toBe("library-no-end");
    expect(await studio.library.takingOff(members, { anyway: true })).toBeUndefined();
    // It may be the last one, which nobody can tell now.
    service.down = "too-many";
    expect(await studio.library.takingOff(members, { anyway: false })).toBe("library-no-end");
    // Connect itself would take nobody off now, and says so better.
    service.down = "unreachable";
    expect(await studio.library.takingOff(members, { anyway: false })).toBeUndefined();
    // It took too long about the library alone, and would still take somebody off.
    service.down = undefined;
    service.stateDown = "unreachable";
    expect(await studio.library.takingOff(members, { anyway: false })).toBe("library-no-end");
    expect(await mini.library.takingOff(members, { anyway: false })).toBe("library-no-end");
  });

  it("says how far its own part goes when it signs itself out, and turns the library off", async () => {
    const { hosts } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    await laptop.write("Before");
    await laptop.library.leaving();
    expect(laptop.library.isOn).toBe(false);
    await laptop.listed.remove(laptop.listed);
    laptop.isSignedIn = false;
    await studio.listed.hear();
    await settleHosts(studio);
    expect(studio.synced()).toEqual(["Before"]);
    expect(studio.standing()).toBe("in-step");
  });

  it("sends nothing on its way out that did not get there while it was on", async () => {
    const { hosts, service } = await on("Studio", "Laptop");
    const [studio, laptop] = hosts as [Host, Host];
    await laptop.write("Before");
    service.down = "unreachable";
    await laptop.write("Not sent");
    await laptop.does({ kind: "turn-off" });
    await laptop.library.idle();
    service.down = undefined;
    await laptop.library.leaving();
    await laptop.listed.remove(laptop.listed);
    laptop.isSignedIn = false;
    await studio.listed.hear();
    await settleHosts(studio);
    expect(studio.synced()).toEqual(["Before"]);
    expect(studio.standing()).toBe("in-step");
  });
});

it("forgets on this computer what a person deleted here for good", async () => {
  const { hosts } = await on("Studio", "Laptop");
  const [studio, laptop] = hosts as [Host, Host];
  const { canvasId } = await studio.write("Not to be found");
  await settleHosts(studio, laptop);
  studio.purge(String(canvasId));
  await settleHosts(studio, laptop);
  expect(studio.synced()).toEqual([]);
  expect(laptop.synced()).toEqual(["Not to be found"]);
});

it("does not keep a person waiting behind something that goes on for long", async () => {
  const { hosts, service } = await on("Studio");
  const [studio] = hosts as [Host];
  service.holds = new Promise(() => undefined);
  studio.library.soon();
  expect(await studio.refusal({ kind: "delete-everything" })).toBe("library-busy");
  expect(await studio.refusal({ kind: "turn-off" })).toBeUndefined();
  expect(studio.library.isOn).toBe(false);
});
