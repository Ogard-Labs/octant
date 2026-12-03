import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CanvasKeptImageStore } from "./canvasKeptImageStore";

const PROJECT = "22222222-2222-4222-8222-222222222222";
const OTHER_PROJECT = "33333333-3333-4333-8333-333333333333";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const SHA = createHash("sha256").update(PNG).digest("hex");

let dataDirectory: string | undefined;

beforeEach(async () => {
  dataDirectory = await mkdtemp(join(tmpdir(), "octant-kept-images-"));
});

afterEach(async () => {
  if (dataDirectory !== undefined) await rm(dataDirectory, { recursive: true, force: true });
  dataDirectory = undefined;
});

function store(now: () => number = Date.now): CanvasKeptImageStore {
  if (dataDirectory === undefined) throw new Error("No data directory.");
  return new CanvasKeptImageStore(dataDirectory, { now });
}

describe("kept Canvas images", () => {
  it("names a kept picture by its digest and size, and keeps one copy however often it is kept", async () => {
    const kept = store();
    expect(await kept.keep(PROJECT, PNG)).toEqual({
      status: "kept",
      sha256: SHA,
      byteLength: PNG.byteLength,
    });
    expect(await kept.keep(PROJECT, PNG)).toEqual({
      status: "kept",
      sha256: SHA,
      byteLength: PNG.byteLength,
    });
    const read = await kept.read({
      projectId: PROJECT,
      sha256: SHA,
      byteLength: PNG.byteLength,
      maximumBytes: 1024,
    });
    expect(read.status === "read" && Buffer.from(read.bytes).equals(Buffer.from(PNG))).toBe(true);
  });

  it("answers only the Project that kept the picture, and only for the size its block names", async () => {
    const kept = store();
    await kept.keep(PROJECT, PNG);
    expect(
      await kept.read({
        projectId: OTHER_PROJECT,
        sha256: SHA,
        byteLength: 12,
        maximumBytes: 1024,
      }),
    ).toEqual({ status: "unavailable", reason: "missing" });
    expect(
      await kept.read({ projectId: PROJECT, sha256: SHA, byteLength: 13, maximumBytes: 1024 }),
    ).toEqual({ status: "unavailable", reason: "missing" });
    expect(
      await kept.read({ projectId: PROJECT, sha256: SHA, byteLength: 12, maximumBytes: 8 }),
    ).toEqual({ status: "unavailable", reason: "too-large" });
  });

  it("sweeps away a copy no Canvas names, but spares one kept moments ago for a write still committing", async () => {
    let now = 1_000_000;
    const kept = store(() => now);
    await kept.keep(PROJECT, PNG);
    const read = () =>
      kept.read({ projectId: PROJECT, sha256: SHA, byteLength: 12, maximumBytes: 1024 });

    await kept.sweep(() => false);
    expect((await read()).status).toBe("read");

    now += 11 * 60 * 1000;
    await kept.sweep((projectId, sha256) => projectId === PROJECT && sha256 === SHA);
    expect((await read()).status).toBe("read");

    await kept.sweep(() => false);
    expect(await read()).toEqual({ status: "unavailable", reason: "missing" });
  });

  it("refuses an empty picture without keeping anything", async () => {
    expect(await store().keep(PROJECT, new Uint8Array())).toEqual({
      status: "refused",
      reason: "The picture is empty.",
    });
  });
});
