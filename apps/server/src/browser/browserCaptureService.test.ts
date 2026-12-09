import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeBrowserCaptureId,
  decodeBrowserThreadId,
  MAX_BROWSER_CAPTURE_BYTES,
  MAX_BROWSER_CAPTURES_PER_THREAD,
  MAX_BROWSER_RECORDING_BYTES,
  MAX_BROWSER_STEPS_PER_THREAD,
  type BrowserCaptureOutcome,
  type BrowserThreadId,
  type CorrelationId,
  type ProviderInstanceId,
} from "@octant/contracts";
import { BROWSER_RECORDING_POSTER_MAX_BYTES } from "@octant/domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import {
  BrowserCaptureService,
  type KeepBrowserCaptureInput,
  type RecordBrowserStepInput,
} from "./browserCaptureService";
import { BrowserCaptureStore } from "./browserCaptureStore";

/** 1x1 PNG: magic-number valid and tiny. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);
const now = "2026-10-12T09:00:00.000Z";
const threadA = decodeBrowserThreadId("d0000000-0000-4000-8000-00000000000a");
const threadB = decodeBrowserThreadId("d0000000-0000-4000-8000-00000000000b");
const personActorId = "d0000000-0000-4000-8000-0000000000ff";
const providerInstanceId = "d0000000-0000-4000-8000-0000000000aa" as ProviderInstanceId;
const correlationId = "d0000000-0000-4000-8000-0000000000cc" as CorrelationId;

/** The person's setting in these tests: small enough to pass quickly. */
const KEPT = 12;
let capturesPerThread = KEPT;

const directories: string[] = [];
afterEach(() => {
  capturesPerThread = KEPT;
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function open(dataDirectory?: string) {
  const directory = mkdtempSync(join(tmpdir(), "octant-browser-capture-"));
  directories.push(directory);
  const root = dataDirectory ?? directory;
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => now,
  });
  let tick = 0;
  const service = new BrowserCaptureService({
    store: new BrowserCaptureStore(root),
    journal,
    connection,
    personActor: { kind: "local-user", actorId: personActorId as never },
    uuid: randomUUID,
    clock: () => new Date(Date.parse(now) + ++tick * 1_000).toISOString(),
    capturesPerThread: () => capturesPerThread,
  });
  return { connection, directory: root, journal, service };
}

function pngDataUrl(bytes: Uint8Array = PNG): string {
  return `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`;
}

/** The start of a WebM file: an EBML header naming the "webm" DocType. */
const WEBM = Buffer.from([
  0x1a, 0x45, 0xdf, 0xa3, 0x87, 0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d, 0x00,
]);

function webmDataUrl(bytes: Uint8Array = WEBM): string {
  return `data:video/webm;base64,${Buffer.from(bytes).toString("base64")}`;
}

function request(overrides: Partial<KeepBrowserCaptureInput> = {}): KeepBrowserCaptureInput {
  return {
    threadId: threadA,
    dataUrl: pngDataUrl(),
    url: "https://example.com/pricing?plan=pro",
    title: "Pricing",
    takenBy: "agent",
    providerInstanceId,
    correlationId,
    ...overrides,
  };
}

function kept(outcome: BrowserCaptureOutcome) {
  if (outcome.status !== "kept") throw new Error(`capture was not kept: ${outcome.reason}`);
  return outcome.captureId;
}

function captureDirectory(root: string, threadId: BrowserThreadId, captureId: string): string {
  return join(root, "browser-captures", String(threadId), captureId);
}

function journalRows(connection: SqliteConnection) {
  return connection
    .prepare(
      `SELECT aggregate_type, aggregate_id, aggregate_version, event_name, actor_kind, payload_json
       FROM event_journal WHERE aggregate_type = 'browser-capture' ORDER BY global_sequence`,
    )
    .all() as ReadonlyArray<{
    readonly aggregate_type: string;
    readonly aggregate_id: string;
    readonly aggregate_version: number;
    readonly event_name: string;
    readonly actor_kind: string;
    readonly payload_json: string;
  }>;
}

describe("BrowserCaptureService", () => {
  it("keeps a screenshot as a thread capture that records where it came from but holds no bytes", async () => {
    const { connection, directory, service } = open();
    const captureId = kept(await service.keep(request()));

    const [row, ...rest] = journalRows(connection);
    expect(rest).toEqual([]);
    expect(row).toMatchObject({
      aggregate_id: String(threadA),
      event_name: "browser.capture-kept@1",
      actor_kind: "agent",
    });
    const payload = JSON.parse(row?.payload_json ?? "{}") as Record<string, unknown>;
    expect(payload).toMatchObject({
      captureId,
      threadId: String(threadA),
      origin: "https://example.com",
      url: "https://example.com/pricing?plan=pro",
      title: "Pricing",
      mime: "image/png",
      size: PNG.length,
    });
    expect(String(payload.hash)).toMatch(/^[a-f0-9]{64}$/);
    expect(row?.payload_json).not.toContain(PNG.toString("base64"));
    expect(row?.payload_json).not.toContain("data:image");
    expect(existsSync(join(captureDirectory(directory, threadA, captureId), "finalized.bin"))).toBe(
      true,
    );
    expect(service.list(threadA).map((capture) => capture.captureId)).toEqual([captureId]);
  });

  it("records the profile a signed-in page lived in, and none for a page outside one", async () => {
    const { service } = open();
    const signedIn = kept(await service.keep(request({ profile: { kind: "personal" } })));
    const plain = kept(await service.keep(request()));

    const byId = new Map(service.list(threadA).map((capture) => [capture.captureId, capture]));
    expect(byId.get(signedIn)?.profile).toEqual({ kind: "personal" });
    expect(byId.get(plain)?.profile).toBeUndefined();
  });

  it("attributes a capture to the person when they took it in the pane", async () => {
    const { connection, service } = open();
    kept(await service.keep(request({ takenBy: "person" })));
    expect(journalRows(connection)[0]?.actor_kind).toBe("local-user");
  });

  it("attributes a capture to the device the route named when a person took it there", async () => {
    const { connection, service } = open();
    const deviceId = "a0000000-0000-4000-8000-0000000000d4";
    kept(
      await service.keep(
        request({
          takenBy: "person",
          takenByActor: { kind: "remote-device", actorId: deviceId, deviceId } as never,
        }),
      ),
    );
    expect(journalRows(connection)[0]?.actor_kind).toBe("remote-device");
  });

  it("reads back the same bytes for the thread that owns the capture", async () => {
    const { service } = open();
    const captureId = kept(await service.keep(request()));
    const found = await service.read(threadA, captureId);
    expect(found?.capture.origin).toBe("https://example.com");
    expect(Buffer.from(found?.bytes ?? [])).toEqual(PNG);
  });

  it("keeps a capture carried in with a moved thread under the new thread, once, without its source profile", async () => {
    const { connection, service } = open();
    const captureId = decodeBrowserCaptureId("d0000000-0000-4000-8000-0000000000c1");
    const carried = {
      threadId: threadB,
      captureId,
      bytes: PNG,
      facts: {
        origin: "https://example.com",
        url: "https://example.com/pricing",
        title: "Pricing",
        capturedAt: now as never,
        profile: { kind: "personal" as const },
      },
    };
    await service.carryMoved(carried);
    // A finish asked again after a lost answer carries the same capture again.
    await service.carryMoved(carried);

    const [capture, ...rest] = service.list(threadB);
    expect(rest).toEqual([]);
    expect(capture).toMatchObject({
      captureId,
      url: "https://example.com/pricing",
      capturedAt: now,
    });
    // The profile named a Browser profile on the other computer, which never moves.
    expect(capture?.profile).toBeUndefined();
    expect(Buffer.from((await service.read(threadB, captureId))?.bytes ?? [])).toEqual(PNG);
    // Moving a thread is the person's act, so the person is the actor.
    expect(journalRows(connection).map((row) => row.actor_kind)).toEqual(["local-user"]);
  });

  it("does not hand a capture to another thread", async () => {
    const { service } = open();
    const captureId = kept(await service.keep(request()));
    expect(await service.read(threadB, captureId)).toBeUndefined();
    expect(service.list(threadB)).toEqual([]);
    expect(await service.read(threadA, decodeBrowserCaptureId(randomUUID()))).toBeUndefined();
  });

  it("lists newest first and keeps only as many as the person's setting, removing the oldest bytes first", async () => {
    const { directory, service } = open();
    const ids: string[] = [];
    for (let index = 0; index < KEPT + 2; index += 1) {
      ids.push(kept(await service.keep(request({ title: `Page ${index}` }))));
    }

    const listed = service.list(threadA);
    expect(listed).toHaveLength(KEPT);
    expect(listed[0]?.captureId).toBe(ids.at(-1));
    expect(listed.at(-1)?.captureId).toBe(ids[2]);
    expect(existsSync(captureDirectory(directory, threadA, ids[0] ?? ""))).toBe(false);
    expect(existsSync(captureDirectory(directory, threadA, ids[1] ?? ""))).toBe(false);
    expect(existsSync(captureDirectory(directory, threadA, ids[2] ?? ""))).toBe(true);
    expect(await service.read(threadA, decodeBrowserCaptureId(ids[0] ?? ""))).toBeUndefined();
  });

  it("removes every capture a lowered number passes over at the next keep, so raising it brings none back", async () => {
    const { directory, service } = open();
    const ids: string[] = [];
    for (let index = 0; index < KEPT; index += 1) {
      ids.push(kept(await service.keep(request({ title: `Page ${index}` }))));
    }
    capturesPerThread = 3;
    ids.push(kept(await service.keep(request({ title: "After lowering" }))));

    for (const id of ids.slice(0, -3)) {
      expect(existsSync(captureDirectory(directory, threadA, id))).toBe(false);
    }
    capturesPerThread = KEPT;
    expect(service.list(threadA).map((capture) => capture.captureId)).toEqual(
      ids.slice(-3).reverse(),
    );
  });

  it("removes every passed-over capture of a thread with more than a thousand captures when the number is lowered", async () => {
    const { directory, service } = open();
    capturesPerThread = MAX_BROWSER_CAPTURES_PER_THREAD;
    const ids: string[] = [];
    for (let index = 0; index < 1_100; index += 1) {
      ids.push(kept(await service.keep(request({ title: `Page ${index}` }))));
    }
    capturesPerThread = 3;
    ids.push(kept(await service.keep(request({ title: "After lowering" }))));

    const left = ids.filter((id) => existsSync(captureDirectory(directory, threadA, id)));
    expect(left).toEqual(ids.slice(-3));
  }, 60_000);

  it("retries the sweep of a lowered number at the next keep when it failed", async () => {
    const { directory, journal, service } = open();
    const ids: string[] = [];
    for (let index = 0; index < KEPT; index += 1) {
      ids.push(kept(await service.keep(request({ title: `Page ${index}` }))));
    }
    capturesPerThread = 3;
    const replay = journal.replayAggregate.bind(journal);
    const sweepFails = vi
      .spyOn(journal, "replayAggregate")
      .mockImplementationOnce(() => {
        throw new Error("journal unavailable");
      })
      .mockImplementation(replay);
    // The first call of this keep is the sweep; it fails and leaves the bytes.
    ids.push(kept(await service.keep(request({ title: "Sweep fails" }))));
    expect(existsSync(captureDirectory(directory, threadA, String(ids[0])))).toBe(true);
    sweepFails.mockRestore();

    ids.push(kept(await service.keep(request({ title: "Sweep retried" }))));
    const left = ids.filter((id) => existsSync(captureDirectory(directory, threadA, id)));
    expect(left).toEqual(ids.slice(-3));
  });

  it("retries a passed-over capture whose deletion failed at the next keep, and never lists it again", async () => {
    const { directory, service } = open();
    const ids: string[] = [];
    for (let index = 0; index < KEPT; index += 1) {
      ids.push(kept(await service.keep(request({ title: `Page ${index}` }))));
    }
    capturesPerThread = 3;
    const fifth = String(ids[4]);
    const remove = BrowserCaptureStore.prototype.remove;
    const deletionFails = vi
      .spyOn(BrowserCaptureStore.prototype, "remove")
      .mockImplementation(function (this: BrowserCaptureStore, threadId, captureId) {
        return String(captureId) === fifth
          ? Promise.reject(new Error("disk busy"))
          : remove.call(this, threadId, captureId);
      });
    ids.push(kept(await service.keep(request({ title: "Deletion fails" }))));
    expect(existsSync(captureDirectory(directory, threadA, fifth))).toBe(true);
    deletionFails.mockRestore();

    capturesPerThread = KEPT;
    expect(service.list(threadA).map((capture) => String(capture.captureId))).not.toContain(fifth);
    capturesPerThread = 3;

    ids.push(kept(await service.keep(request({ title: "Deletion retried" }))));
    const left = ids.filter((id) => existsSync(captureDirectory(directory, threadA, id)));
    expect(left).toEqual(ids.slice(-3));
  });

  it("removes a passed-over capture whose deletion failed at recovery after the number is raised again", async () => {
    const { directory, service } = open();
    const ids: string[] = [];
    for (let index = 0; index < KEPT; index += 1) {
      ids.push(kept(await service.keep(request({ title: `Page ${index}` }))));
    }
    capturesPerThread = 3;
    const fifth = String(ids[4]);
    const remove = BrowserCaptureStore.prototype.remove;
    const deletionFails = vi
      .spyOn(BrowserCaptureStore.prototype, "remove")
      .mockImplementation(function (this: BrowserCaptureStore, threadId, captureId) {
        return String(captureId) === fifth
          ? Promise.reject(new Error("disk busy"))
          : remove.call(this, threadId, captureId);
      });
    await service.keep(request({ title: "Deletion fails" }));
    deletionFails.mockRestore();

    capturesPerThread = KEPT;
    await service.recover();
    expect(existsSync(captureDirectory(directory, threadA, fifth))).toBe(false);
  });

  it("keeps the newest 200 captures when the person chose no number", async () => {
    const directory = mkdtempSync(join(tmpdir(), "octant-browser-capture-"));
    directories.push(directory);
    const connection = openSqlite(join(directory, "events.sqlite3"));
    applyMigrations(connection, MIGRATIONS, () => now);
    const runtime = createPhase1RuntimeRegistries();
    const service = new BrowserCaptureService({
      store: new BrowserCaptureStore(directory),
      journal: new Journal({
        connection,
        registry: runtime.events,
        projections: runtime.projections,
        clock: () => now,
      }),
      connection,
      personActor: { kind: "local-user", actorId: personActorId as never },
      uuid: randomUUID,
      clock: () => now,
    });
    const ids: string[] = [];
    for (let index = 0; index < 201; index += 1) {
      ids.push(kept(await service.keep(request())));
    }
    const listed = service.list(threadA);
    expect(listed).toHaveLength(200);
    expect(listed.at(-1)?.captureId).toBe(ids[1]);
    expect(existsSync(captureDirectory(directory, threadA, ids[0] ?? ""))).toBe(false);
  }, 60_000);

  it("drops the captures past a smaller number the person chooses, at the next listing", async () => {
    const { service } = open();
    const ids: string[] = [];
    for (let index = 0; index < KEPT; index += 1) {
      ids.push(kept(await service.keep(request())));
    }
    capturesPerThread = 3;
    expect(service.list(threadA).map((capture) => capture.captureId)).toEqual(
      ids.slice(-3).reverse(),
    );
    expect(await service.read(threadA, decodeBrowserCaptureId(ids[0] ?? ""))).toBeUndefined();
  });

  it("never lists a dropped capture again when the person chooses a larger number", async () => {
    const { service } = open();
    capturesPerThread = 3;
    const ids: string[] = [];
    for (let index = 0; index < 6; index += 1) {
      ids.push(kept(await service.keep(request())));
    }
    expect(service.list(threadA)).toHaveLength(3);

    // The journal still names all six; the bytes of the first three are gone.
    capturesPerThread = KEPT;
    expect(service.list(threadA).map((capture) => capture.captureId)).toEqual(
      ids.slice(-3).reverse(),
    );
    expect(await service.read(threadA, decodeBrowserCaptureId(ids[0] ?? ""))).toBeUndefined();

    // Captures kept from here on fill the larger number.
    for (let index = 0; index < 4; index += 1) {
      ids.push(kept(await service.keep(request())));
    }
    expect(service.list(threadA)).toHaveLength(7);
  });

  it("does not let one thread's captures push out another thread's", async () => {
    const { service } = open();
    const first = kept(await service.keep(request({ threadId: threadB })));
    for (let index = 0; index < KEPT + 1; index += 1) {
      kept(await service.keep(request()));
    }
    expect(service.list(threadB).map((capture) => capture.captureId)).toEqual([first]);
  });

  it("finishes removing dropped bytes on recovery and keeps the retained ones", async () => {
    const { directory, service } = open();
    const ids: string[] = [];
    for (let index = 0; index < KEPT + 1; index += 1) {
      ids.push(kept(await service.keep(request())));
    }
    // A crash between the journal append and the byte removal leaves the
    // dropped capture's file behind.
    const stale = captureDirectory(directory, threadA, ids[0] ?? "");
    mkdirSync(stale, { recursive: true });
    writeFileSync(join(stale, "finalized.bin"), PNG);
    // So does bytes staged but never finalized.
    const staged = captureDirectory(directory, threadA, ids[1] ?? "");
    writeFileSync(join(staged, "staged.bin.tmp"), PNG);

    await service.recover();

    expect(existsSync(stale)).toBe(false);
    expect(existsSync(join(staged, "finalized.bin"))).toBe(true);
    expect(existsSync(join(staged, "staged.bin.tmp"))).toBe(false);
    expect(service.list(threadA)).toHaveLength(KEPT);
  });

  it("removes bytes that no journaled capture owns on recovery", async () => {
    const { directory, service } = open();
    const orphan = captureDirectory(directory, threadA, randomUUID());
    mkdirSync(orphan, { recursive: true });
    writeFileSync(join(orphan, "finalized.bin"), PNG);
    await service.recover();
    expect(existsSync(orphan)).toBe(false);
  });

  it("refuses bytes that are not an image whatever the data URL declared", async () => {
    const { connection, directory, service } = open();
    const outcome = await service.keep(
      request({ dataUrl: pngDataUrl(Buffer.from("<html>not a picture</html>")) }),
    );
    expect(outcome).toEqual({ status: "not-kept", reason: "not-an-image" });
    expect(journalRows(connection)).toEqual([]);
    expect(existsSync(join(directory, "browser-captures", String(threadA)))).toBe(false);
  });

  it("refuses a picture larger than the screenshot envelope", async () => {
    const { connection, service } = open();
    const oversized = Buffer.concat([PNG, Buffer.alloc(MAX_BROWSER_CAPTURE_BYTES)]);
    expect(await service.keep(request({ dataUrl: pngDataUrl(oversized) }))).toEqual({
      status: "not-kept",
      reason: "too-large",
    });
    expect(journalRows(connection)).toEqual([]);
  });

  it("keeps a WebM recording past the screenshot envelope, with its facts, up to the recording bound", async () => {
    const { connection, service } = open();
    const facts = { frames: 30, durationMs: 7_500, truncated: "size-limit" as const };
    const video = Buffer.concat([WEBM, Buffer.alloc(MAX_BROWSER_CAPTURE_BYTES)]);
    const outcome = await service.keep(request({ dataUrl: webmDataUrl(video), recording: facts }));
    const captureId = kept(outcome);
    expect(outcome).toEqual({ status: "kept", captureId, recording: facts });
    const payload = JSON.parse(journalRows(connection)[0]?.payload_json ?? "{}") as Record<
      string,
      unknown
    >;
    expect(payload).toMatchObject({ captureId, mime: "video/webm", recording: facts });
    expect(service.list(threadA)[0]?.recording).toEqual(facts);
    expect((await service.read(threadA, captureId))?.bytes.length).toBe(video.length);

    const tooLarge = Buffer.concat([WEBM, Buffer.alloc(MAX_BROWSER_RECORDING_BYTES)]);
    expect(
      await service.keep(request({ dataUrl: webmDataUrl(tooLarge), recording: facts })),
    ).toEqual({ status: "not-kept", reason: "too-large" });
    // A recording is a video: a picture, or bytes that are not WebM, is refused.
    expect(await service.keep(request({ recording: facts }))).toEqual({
      status: "not-kept",
      reason: "not-an-image",
    });
    expect(await service.keep(request({ dataUrl: webmDataUrl(PNG), recording: facts }))).toEqual({
      status: "not-kept",
      reason: "not-an-image",
    });
    // A screenshot is never a video.
    expect(await service.keep(request({ dataUrl: webmDataUrl() }))).toEqual({
      status: "not-kept",
      reason: "not-an-image",
    });
    expect(journalRows(connection)).toHaveLength(1);
  });

  it("keeps a recording's poster beside it, never one that is not a small JPEG or a screenshot's, and drops it with the recording", async () => {
    const { connection, directory, service } = open();
    const facts = { frames: 3, durationMs: 1_000 };
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
    const poster = `data:image/jpeg;base64,${jpeg.toString("base64")}`;
    const withPoster = kept(
      await service.keep(request({ dataUrl: webmDataUrl(), recording: facts, poster })),
    );
    expect([...((await service.readPoster(threadA, withPoster)) ?? [])]).toEqual([...jpeg]);
    // The poster is never journaled: the event names the video alone.
    expect(journalRows(connection)[0]?.payload_json).not.toContain("poster");

    const notJpeg = kept(
      await service.keep(
        request({ dataUrl: webmDataUrl(), recording: facts, poster: pngDataUrl() }),
      ),
    );
    const oversized = Buffer.concat([
      jpeg.subarray(0, 4),
      Buffer.alloc(BROWSER_RECORDING_POSTER_MAX_BYTES),
      jpeg.subarray(-2),
    ]);
    const tooLarge = kept(
      await service.keep(
        request({
          dataUrl: webmDataUrl(),
          recording: facts,
          poster: `data:image/jpeg;base64,${oversized.toString("base64")}`,
        }),
      ),
    );
    const screenshot = kept(await service.keep(request({ poster })));
    const older = kept(await service.keep(request({ dataUrl: webmDataUrl(), recording: facts })));
    for (const id of [notJpeg, tooLarge, screenshot, older]) {
      expect(await service.readPoster(threadA, id)).toBeUndefined();
    }
    expect(await service.readPoster(threadB, withPoster)).toBeUndefined();

    const posterFile = join(
      directory,
      "browser-capture-posters",
      String(threadA),
      `${withPoster}.jpg`,
    );
    expect(existsSync(posterFile)).toBe(true);
    // Dropped from the window, the recording takes its poster with it.
    capturesPerThread = 1;
    kept(await service.keep(request()));
    expect(existsSync(posterFile)).toBe(false);
    // A poster left by a crash with no recording to go with it goes at recovery.
    const orphan = join(
      directory,
      "browser-capture-posters",
      String(threadA),
      `${randomUUID()}.jpg`,
    );
    writeFileSync(orphan, jpeg);
    await service.recover();
    expect(existsSync(orphan)).toBe(false);
  });

  it("keeps a ninth recording and drops none: only the thread's capture setting bounds them", async () => {
    const { service } = open();
    const facts = { frames: 4, durationMs: 1_000 };
    const firstShot = kept(await service.keep(request()));
    const recordings: string[] = [];
    for (let index = 0; index < 9; index += 1) {
      recordings.push(
        kept(await service.keep(request({ dataUrl: webmDataUrl(), recording: facts }))),
      );
    }
    const listed = service.list(threadA).map((capture) => String(capture.captureId));
    expect(listed).toEqual([...recordings.reverse(), firstShot]);
    for (const captureId of recordings) {
      expect(await service.read(threadA, decodeBrowserCaptureId(captureId))).toBeDefined();
    }
  });

  it("refuses a page with no web origin", async () => {
    const { connection, service } = open();
    expect(await service.keep(request({ url: "about:blank" }))).toEqual({
      status: "not-kept",
      reason: "no-page-origin",
    });
    expect(await service.keep(request({ url: undefined }))).toEqual({
      status: "not-kept",
      reason: "no-page-origin",
    });
    expect(journalRows(connection)).toEqual([]);
  });

  it("reports unavailable instead of throwing when the capture store cannot be written", async () => {
    const blocker = mkdtempSync(join(tmpdir(), "octant-browser-capture-blocked-"));
    directories.push(blocker);
    // A file where the store's directory should be: every write fails.
    writeFileSync(join(blocker, "browser-captures"), "not a directory");
    const { connection, service } = open(blocker);
    expect(await service.keep(request())).toEqual({ status: "not-kept", reason: "unavailable" });
    expect(journalRows(connection)).toEqual([]);
  });
});

describe("BrowserCaptureService steps", () => {
  const step = (
    overrides: Partial<RecordBrowserStepInput["facts"]> = {},
  ): RecordBrowserStepInput => ({
    threadId: threadA,
    facts: { operation: "click", url: "https://example.com/a?token=abc#x", ...overrides },
    providerInstanceId,
    correlationId,
  });

  const stepRows = (connection: SqliteConnection) =>
    connection
      .prepare(
        `SELECT aggregate_id, event_name, actor_kind, payload_json
         FROM event_journal WHERE aggregate_type = 'browser-step' ORDER BY global_sequence`,
      )
      .all() as ReadonlyArray<{
      readonly aggregate_id: string;
      readonly event_name: string;
      readonly actor_kind: string;
      readonly payload_json: string;
    }>;

  it("journals a step on the thread's step aggregate with the agent as actor", () => {
    const { connection, service } = open();
    service.recordStep(
      step({
        element: { role: "button", name: "Save" },
        change: {
          before: { url: "https://example.com/", title: "Home", contentHash: "1" },
          after: { url: "https://example.com/a?token=abc&page=2", title: "A", contentHash: "2" },
        },
      }),
    );
    const [row, ...rest] = stepRows(connection);
    expect(rest).toEqual([]);
    expect(row).toMatchObject({
      aggregate_id: String(threadA),
      event_name: "browser.step-recorded@1",
      actor_kind: "agent",
    });
    // The address keeps its origin and path; no query, fragment, or secret. Match the
    // query text itself: the random step id is hex and can contain "abc" on its own.
    expect(row?.payload_json).not.toContain("token=");
    expect(row?.payload_json).not.toContain("page=2");
    expect(row?.payload_json).not.toContain("#x");
    expect(service.listSteps(threadA)).toMatchObject([
      {
        operation: "click",
        element: { role: "button", name: "Save" },
        origin: "https://example.com",
        path: "/a",
      },
    ]);
  });

  it("keeps only the newest fifty steps of a thread, oldest first, and none of another thread's", () => {
    const { service } = open();
    for (let index = 1; index <= MAX_BROWSER_STEPS_PER_THREAD + 5; index += 1) {
      service.recordStep(step({ url: `https://example.com/p${index}` }));
    }
    service.recordStep({ ...step(), threadId: threadB });
    const steps = service.listSteps(threadA);
    expect(steps).toHaveLength(MAX_BROWSER_STEPS_PER_THREAD);
    expect(steps[0]?.path).toBe("/p6");
    expect(steps.at(-1)?.path).toBe("/p55");
    expect(service.listSteps(threadB)).toHaveLength(1);
  });

  it("does not mix steps into the capture strip or its retention", async () => {
    const { service } = open();
    service.recordStep(step());
    expect(service.list(threadA)).toEqual([]);
    kept(await service.keep(request()));
    expect(service.listSteps(threadA)).toHaveLength(1);
    expect(service.list(threadA)).toHaveLength(1);
  });

  it("never throws when a step cannot be journaled", () => {
    const { service } = open();
    expect(() =>
      service.recordStep({ ...step(), threadId: "not-a-thread" as BrowserThreadId }),
    ).not.toThrow();
  });
});
