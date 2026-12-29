// The artifact library through a real Octant Connect service, with the sign-in,
// the signed list and artifact sync as a host wires them.
// connectLibraryService.test.ts has the many ways it can go, on a service that
// can be made to go wrong.

import { afterEach, expect, it, vi } from "vitest";
import {
  acceptComputer,
  cleanUp,
  computer,
  connected,
  run,
  service,
  signIn,
  TEST_MS,
  type Computer,
} from "../connectHost.test-support";
import {
  digestOf,
  madePicture,
  picture,
  seen,
  stopTestHosts,
  TestHost,
} from "./connectLibraryService.test-support";
import { forgetTestFolders } from "./connectLibrarySync.test-support";

afterEach(async () => {
  await stopTestHosts();
  await cleanUp();
  forgetTestFolders();
});

interface Both {
  readonly library: TestHost;
  readonly host: Computer;
}
function withLibrary(name: string): Both {
  const library = new TestHost(undefined, name);
  return { library, host: computer({ library: library.library }, name) };
}
const inStep = async ({ library }: Both, ...titles: ReadonlyArray<string>) =>
  await vi.waitFor(() => {
    expect(library.synced()).toEqual(titles);
    expect(library.standing()).toBe("in-step");
  }, 10_000);

it(
  "carries artifacts between two computers, brings them back with a code, and deletes them",
  async () => {
    const at = await service();
    at.admin("library", "on");
    const studio = withLibrary("Studio");
    const laptop = withLibrary("Laptop");
    await signIn(studio.host, at);
    await signIn(laptop.host, at);
    await acceptComputer(studio.host, laptop.host);
    await connected(laptop.host);
    await studio.library.write("Lighthouse");
    expect((await studio.library.does({ kind: "look" })).library.offered).toBe(true);
    for (const { library } of [studio, laptop]) {
      await library.does({ kind: "turn-on", send: "everything" });
    }
    // Nobody asks again: Connect tells each one that the other wrote something.
    await inStep(laptop, "Lighthouse");
    const cover = madePicture(laptop.library, picture(50_000));
    const orchard = await laptop.library.write("Orchard", { shows: [cover.block] });
    await inStep(studio, "Lighthouse", "Orchard");
    const names = studio.library.library.status().computers.map(({ entryId, name }) => ({
      entryId,
      name,
    }));
    const entryOf = ({ host }: Both) => host.connect.status().signedIn?.entryId;
    expect(names).toEqual([
      { entryId: entryOf(studio), name: "Studio" },
      { entryId: entryOf(laptop), name: "Laptop" },
    ]);

    // One of them goes from there for good, from a computer that did not send it.
    await vi.waitFor(
      async () => expect(await seen(studio.library, orchard, cover)).toBe(digestOf(cover.bytes)),
      10_000,
    );
    const bytes = () => studio.library.library.status().space?.bytes ?? 0;
    const before = bytes();
    const { canvasId } = orchard;
    const { room: listed } = await studio.library.does({ kind: "list-room" });
    const { mark = "" } = listed?.artifacts.find((each) => each.canvasId === canvasId) ?? {};
    const deletes = { kind: "delete-artifact", canvasId, mark } as const;
    expect(await studio.library.does(deletes)).toMatchObject({ deletion: "done" });
    const shown = { status: "deleted", deletedOn: "Studio" };
    await vi.waitFor(() => {
      for (const { library } of [studio, laptop]) {
        expect(library.shownAs(String(canvasId))).toEqual(shown);
        expect(library.standing()).toBe("in-step");
      }
    }, 10_000);
    const { room } = await studio.library.does({ kind: "list-room" });
    expect(room).toMatchObject({ artifacts: [{ title: "Lighthouse" }], goingBytes: 0 });
    expect(room?.shutBytes).toBe(0);
    expect(bytes()).toBeLessThan(before - 50_000);

    const { code = "" } = await studio.library.does({ kind: "make-code" });
    await studio.library.does({ kind: "keep-code", typed: code.slice(-9) });
    // The studio takes the laptop off, and is then signed out with all the rest.
    const entryId = entryOf(laptop);
    if (entryId === undefined) throw new Error("It is not signed in.");
    await run(studio.host, { kind: "sign-out-entry", entryId });
    await vi.waitFor(() => expect(laptop.library.standing()).toBe("signed-out"), 10_000);
    await studio.library.write("Windmill");
    await run(studio.host, { kind: "sign-out-everywhere" });
    expect(studio.library.library.isOn).toBe(false);

    const bought = withLibrary("New one");
    // Nobody is left, so it begins a list of its own.
    expect((await signIn(bought.host, at)).standing).toEqual({ kind: "in" });
    await connected(bought.host);
    await bought.library.does({ kind: "use-code", code });
    await inStep(bought, "Lighthouse", "Windmill");

    await bought.library.does({ kind: "delete-everything" });
    expect(bought.library.library.status()).toMatchObject({
      standing: "off",
      deleted: { here: true },
      space: { bytes: 0 },
    });
    expect(bought.library.synced()).toEqual(["Lighthouse", "Windmill"]);
  },
  TEST_MS,
);

it(
  "asks before a computer without the library takes off one that has it",
  async () => {
    const at = await service();
    at.admin("library", "on");
    const studio = withLibrary("Studio");
    const laptop = withLibrary("Laptop");
    await signIn(studio.host, at);
    await signIn(laptop.host, at);
    await acceptComputer(studio.host, laptop.host);
    await laptop.library.does({ kind: "turn-on", send: "new" });
    await inStep(laptop);
    const entryId = laptop.host.connect.status().signedIn?.entryId;
    if (entryId === undefined) throw new Error("It is not signed in.");
    expect(await studio.host.connect.command({ kind: "sign-out-entry", entryId })).toMatchObject({
      status: "refused",
      kind: "library-last",
    });
    expect(laptop.host.connect.status().signedIn?.contact).not.toBe("ended");
    await run(studio.host, { kind: "sign-out-entry", entryId, anyway: true });
    await vi.waitFor(
      () => expect(laptop.host.connect.status().signedIn?.contact).toBe("ended"),
      10_000,
    );
  },
  TEST_MS,
);

it(
  "ends with the account, and leaves every artifact on each computer",
  async () => {
    const at = await service();
    at.admin("library", "on");
    const studio = withLibrary("Studio");
    const laptop = withLibrary("Laptop");
    await signIn(studio.host, at);
    await signIn(laptop.host, at);
    await acceptComputer(studio.host, laptop.host);
    await connected(laptop.host);
    await studio.library.write("Lighthouse");
    for (const { library } of [studio, laptop]) {
      await library.does({ kind: "turn-on", send: "everything" });
    }
    await inStep(laptop, "Lighthouse");
    await laptop.library.write("Orchard");
    await inStep(studio, "Lighthouse", "Orchard");
    const asked = await studio.host.connect.command({ kind: "look-at-leaving" });
    expect(asked).toMatchObject({ status: "ok", leaving: "now" });

    await run(studio.host, { kind: "delete-account", when: "now" });
    expect(studio.library.library.isOn).toBe(false);
    await vi.waitFor(() => expect(laptop.library.standing()).toBe("signed-out"), 10_000);
    for (const { library } of [studio, laptop]) {
      expect(library.synced()).toEqual(["Lighthouse", "Orchard"]);
    }
    expect(at.admin("library")).toContain("0 accounts keep 0 ");
  },
  TEST_MS,
);
