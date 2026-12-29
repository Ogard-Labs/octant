// The pictures, videos and fonts of artifacts through a whole host, beside
// another computer of the same person on an Octant Connect that is in memory.

import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasGetOutcome,
  decodeProject,
  decodeShellBootstrap,
  decodeShellCommandResult,
  decodeThread,
  type CanvasBlock,
} from "@octant/contracts";
import { DEFAULT_FOLDER_ENVIRONMENT } from "@octant/host-runtime";
import { Effect } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import * as connectLibraryService from "../connect/library/connectLibraryService";
import {
  digestOf,
  EVERYTHING,
  madePicture,
  madeVideo,
  picture,
  projectFile,
  seen,
  signInOf,
  stopTestHosts,
  TestHost,
  THREAD as LAPTOPS_THREAD,
} from "../connect/library/connectLibraryService.test-support";
import {
  forgetTestFolders,
  TestComputer,
  TestService,
} from "../connect/library/connectLibrarySync.test-support";
import { withLocalWindow, type LocalTestWindow } from "../localWindow.test-support";
import { makePersistenceLive, Persistence } from "../persistence/persistenceService";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";

const person = { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID } as const;
const schemaVersion = CANVAS_SCHEMA_VERSION;

let home: string;
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await stopTestHosts();
  forgetTestFolders();
  rmSync(home, { recursive: true, force: true });
});

/** A Project with a folder and its threads, as the journal of a computer has them. */
async function folderThreads(dataDirectory: string, ...threadIds: ReadonlyArray<string>) {
  const at = new Date().toISOString();
  const folder = join(home, "launch");
  mkdirSync(folder);
  const binding = { canonicalRoot: folder };
  const revisionId = randomUUID();
  const project = decodeProject({
    id: randomUUID(),
    type: "work",
    name: "Launch",
    lifecycle: "active",
    pinned: false,
    rank: "0/1",
    version: 1,
    createdAt: at,
    updatedAt: at,
    binding,
    bindingHistory: [
      { revisionId, revision: 1, currentBinding: binding, actor: person, changedAt: at },
    ],
  });
  const threads = threadIds.map((id) =>
    decodeThread({
      id,
      projectId: project.id,
      bindingRevisionId: revisionId,
      title: "Launch",
      lifecycle: "active",
      providerInstanceId: randomUUID(),
      modelId: "model",
      access: "full-access",
      version: 1,
      createdAt: at,
      updatedAt: at,
    }),
  );
  const facts = [
    ["project", project.id, "project.created@1", { project }] as const,
    ...threads.map((thread) => {
      const payload = { kind: "thread-created", thread };
      return ["thread.folder", thread.id, "thread.created@1", payload] as const;
    }),
  ];
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { journal } = yield* Persistence;
        for (const [aggregateType, aggregateId, eventName, payload] of facts) {
          const correlationId = randomUUID();
          const event = { eventId: randomUUID(), eventName, eventVersion: 1, correlationId };
          journal.append({
            aggregate: { aggregateType, aggregateId },
            expectedVersion: 0,
            events: [{ ...event, actor: person, occurredAt: at, payload }],
          });
        }
      }),
    ).pipe(Effect.provide(makePersistenceLive({ dataDirectory }))),
  );
  return { folder, projectId: String(project.id) };
}

async function openProject({ json, windowId }: LocalTestWindow, projectId: string) {
  let { workspaceVersion } = decodeShellBootstrap(await json("/api/shell/bootstrap", "POST"));
  const surface = { kind: "draft-thread", id: randomUUID(), mode: "work", title: "New", projectId };
  for (const operation of [
    { kind: "set-active-mode", mode: "work" },
    { kind: "switch-project-surface", mode: "work", surface },
  ]) {
    const kind = "apply-workspace-operation";
    const body = { kind, windowId, expectedVersion: workspaceVersion, operation };
    const result = decodeShellCommandResult(await json("/api/shell/commands", "POST", body));
    if (result.kind !== "workspace-replaced") throw new Error("Expected a workspace change.");
    workspaceVersion = result.version;
  }
}

/** The library of the host that starts next, signed in on that Connect. */
function libraryOf(listed: TestComputer, service: TestService) {
  const { ConnectLibraryService } = connectLibraryService;
  const secrets = new Map<string, string>();
  const made: Array<InstanceType<typeof ConnectLibraryService>> = [];
  vi.spyOn(connectLibraryService, "ConnectLibraryService").mockImplementation(function (options) {
    const library = new ConnectLibraryService({
      ...options,
      patienceMs: 300,
      client: () => service.for(listed.member),
      credentials: {
        has: async (ref: string) => secrets.has(ref),
        resolve: async (ref: string) => secrets.get(ref) ?? Promise.reject(new Error("Not there.")),
        set: async (ref: string, secret: string) => void secrets.set(ref, secret),
        delete: async (ref: string) => void secrets.delete(ref),
      } as never,
    });
    made.push(library);
    return library;
  });
  return () => {
    const [library] = made;
    if (library === undefined) throw new Error("The host made no library.");
    library.attach(signInOf(listed, { email: "me@example.com", isSignedIn: true }));
    return library;
  };
}

it("shows what came from another computer, and sends along what it shows itself", async () => {
  home = realpathSync(mkdtempSync(join(tmpdir(), "octant-artifact-enclosures-")));
  const directory = join(home, "data");
  vi.stubEnv("HOME", home);
  vi.stubEnv("OCTANT_DATA_DIR", directory);
  vi.stubEnv(DEFAULT_FOLDER_ENVIRONMENT, join(home, "Octant"));
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Nothing is asked for outside."));

  const service = new TestService();
  service.now = Date.now();
  const laptop = new TestHost(service, "Laptop");
  const studio = TestComputer.onList(service);
  await studio.start();
  await studio.accept(laptop.listed);
  const studioLibrary = libraryOf(studio, service);

  const threadId = randomUUID();
  // The studio has that thread of the laptop's too, as from a backup of its.
  const { folder, projectId } = await folderThreads(directory, threadId, LAPTOPS_THREAD);
  await withLocalWindow(directory, async (window) => {
    const { json, request } = window;
    await openProject(window, projectId);
    const library = studioLibrary();
    expect(await library.command(EVERYTHING)).toMatchObject({ status: "ok" });
    await laptop.does(EVERYTHING);
    const settle = async () => {
      for (let round = 0; round < 3; round += 1) {
        await laptop.look();
        library.soon();
        await library.idle();
      }
    };
    await settle();

    // On the laptop: a picture and a video that were made there, and a file of its Project.
    const cover = madePicture(laptop);
    const mp4 = Buffer.concat([
      Buffer.from([0, 0, 0, 24]),
      Buffer.from("ftypisom"),
      picture(9_000),
    ]);
    const waves = madeVideo(laptop, mp4);
    const theirs = projectFile(laptop, "hero.png");
    const all = [cover, waves, theirs];
    // Its connection is gone once the text of the artifact is sent.
    service.sendsLeft = 1;
    const postcard = await laptop.write("Postcard", { shows: all.map(({ block }) => block) });
    const canvasId = String(postcard.canvasId);
    await laptop.look();
    service.down = undefined;
    library.soon();
    await library.idle();

    // The studio opens it in a thread of a Project that has another picture by that name.
    const ours = picture();
    writeFileSync(join(folder, "hero.png"), ours);
    expect(
      await json("/api/artifacts/synced", "POST", { kind: "open", canvasId, threadId }),
    ).toMatchObject({ kind: "artifact-synced-opened" });
    const drawn = async (
      versionId: string,
      { blockId }: Pick<CanvasBlock, "blockId">,
      of = canvasId,
    ) => {
      const query = new URLSearchParams({ canvasId: of, versionId, blockId, marks: "labelled" });
      const { assets = [] } = (await json(`/api/canvas/design-assets?${query}`)) as {
        readonly assets?: ReadonlyArray<{ readonly data?: string; readonly onItsWay?: true }>;
      };
      return assets.map(({ data, onItsWay }) =>
        data === undefined ? { onItsWay } : digestOf(Buffer.from(data, "base64")),
      );
    };
    const first = String(postcard.versionId);
    const { blockId } = waves.block;
    const askToPlay = async () =>
      await json("/api/canvas/video-ticket", "POST", { canvasId, versionId: first, blockId });
    for (const { block } of [cover, theirs]) {
      expect(await drawn(first, block)).toEqual([{ onItsWay: true }]);
    }
    expect(await askToPlay()).toMatchObject({ kind: "unavailable", onItsWay: true });

    // The rest comes once the laptop is connected again.
    await settle();
    for (const { block, bytes } of [cover, theirs]) {
      expect(await drawn(first, block)).toEqual([digestOf(bytes)]);
    }
    const ticket = await askToPlay();
    expect(ticket).toMatchObject({ kind: "ready" });
    const clip = await request((ticket as { readonly url: string }).url);
    expect(digestOf(new Uint8Array(await clip.arrayBuffer()))).toBe(digestOf(mp4));

    // It adds a picture of its own Project, and the laptop has all of it.
    const got = decodeCanvasGetOutcome(await json(`/api/canvas/get?canvasId=${canvasId}`));
    if (got.kind !== "ready") throw new Error("It is not open.");
    const added = picture();
    writeFileSync(join(folder, "map.png"), added);
    const map = {
      ...theirs.block,
      blockId: "map",
      title: "Map",
      assets: [{ assetId: "hero", source: { kind: "project-file", path: "map.png" } }],
    } as never as CanvasBlock;
    const versionId = randomUUID();
    // Nothing can be sent just then, and the file becomes something else before it can.
    service.down = "unreachable";
    expect(
      await json("/api/canvas/document-revise", "POST", {
        kind: "canvas-document-revise",
        schemaVersion,
        canvasId,
        versionId,
        expectedSequence: got.version.sequence,
        actor: person,
        issuedAt: new Date().toISOString(),
        blocks: [...got.version.definition.blocks, map],
      }),
    ).toMatchObject({ kind: "accepted" });
    await library.idle();
    const changed = picture();
    writeFileSync(join(folder, "map.png"), changed);
    service.down = undefined;
    await settle();
    const second = { canvasId, versionId } as never;
    expect(await seen(laptop, second, { name: "project-file:map.png" })).toBe(digestOf(added));
    for (const each of [cover, waves]) {
      expect(await seen(laptop, second, each)).toBe(digestOf(each.bytes));
    }

    // The studio draws its own file as that is now, and the copy once the file is gone.
    expect(await drawn(versionId, map)).toEqual([digestOf(changed)]);
    rmSync(join(folder, "map.png"));
    expect(await drawn(versionId, map)).toEqual([digestOf(added)]);

    // One that was deleted there and is restored here shows what it did there, also when it is
    // opened in a thread whose Project has another picture by that name: at once or once it is
    // sent, and also in the very one that the deleted one was made in.
    for (const [openIn, isAtOnce] of [
      [threadId, true],
      [LAPTOPS_THREAD, true],
      [LAPTOPS_THREAD, false],
    ] as const) {
      const poster = await laptop.write("Poster", { shows: [theirs.block] });
      const posterId = String(poster.canvasId);
      await settle();
      const { room } = await laptop.does({ kind: "list-room" });
      const { mark = "none" } =
        room?.artifacts.find((each) => String(each.canvasId) === posterId) ?? {};
      const deletes = { kind: "delete-artifact", canvasId: poster.canvasId, mark } as const;
      expect(await laptop.does(deletes)).toMatchObject({ deletion: "done" });
      await settle();
      if (isAtOnce) service.down = "unreachable";
      const restored = (await json("/api/artifacts/synced", "POST", {
        kind: "restore",
        canvasId: posterId,
      })) as { readonly versionId: string };
      expect(restored).toMatchObject({ kind: "artifact-synced-published", published: !isAtOnce });
      if (!isAtOnce) await settle();
      expect(
        await json("/api/artifacts/synced", "POST", {
          kind: "open",
          canvasId: posterId,
          threadId: openIn,
        }),
      ).toMatchObject({ kind: "artifact-synced-opened" });
      const redrawn = async () => await drawn(restored.versionId, theirs.block, posterId);
      expect(await redrawn()).toEqual([digestOf(theirs.bytes)]);
      service.down = undefined;
      await settle();
      expect(await redrawn()).toEqual([digestOf(theirs.bytes)]);
      const again = { canvasId: posterId, versionId: restored.versionId, createdAt: "" } as never;
      expect(await seen(laptop, again, theirs)).toBe(digestOf(theirs.bytes));
    }
  });
});
