import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { describe, it, expect, onTestFinished, vi } from "vitest";
import {
  decodeArtifactRoutingCommand,
  type ArtifactRoute,
  type ArtifactTarget,
} from "@octant/contracts/artifact-rules";
import type { CanvasVersion } from "@octant/contracts/canvas";
import { readCanvasWordImport } from "@octant/domain/canvas-word-import";
import { Journal } from "../persistence/journal";
import { openSqlite } from "../persistence/sqlitePort";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { pinLocalRoot } from "../storage/local/localStorage";
import { ArtifactDeliveryJournal } from "./artifactDeliveryJournal";
import { ArtifactDeliveryService } from "./artifactDeliveryService";
import { canvasArtifactSource, type ArtifactSource } from "./artifactDeliveryRender";

const now = "2026-12-31T10:00:00.000Z" as never;
const folder: ArtifactTarget = {
  id: "sync",
  generation: 1,
  format: "markdown",
  layout: "octant/artifacts/{type}",
  cadence: "versioned",
};
const online: ArtifactTarget = { ...folder, id: "cloud", layout: "" };
const route: ArtifactRoute = {
  enabled: true,
  includeUnfiled: true,
  keepMirror: false,
  targets: [folder],
};
function sample(sequence: number): ArtifactSource {
  return {
    id: "letter",
    version: "v" + String(sequence),
    sequence,
    title: "Quarterly report",
    kind: "document",
    createdAt: now,
    projectId: null,
    authorized: () => true,
    render: async () => Buffer.from("Report " + String(sequence)),
  };
}
async function setup() {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), "octant-deliveries-")));
  const root = await pinLocalRoot(temp);
  const db = openSqlite(join(temp, "rules.sqlite3"));
  onTestFinished(() => {
    db.close();
    rmSync(temp, { recursive: true, force: true });
  });
  applyMigrations(db, MIGRATIONS, () => now);
  const runtime = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection: db,
    registry: runtime.events,
    projections: runtime.projections,
    clock: () => now,
  });
  const createArtifact = vi.fn(async () => ({ ref: "opaque", revision: "saved" }));
  const artifactAudience = vi.fn(async () => "reviewed audience");
  const resolveArtifactRoot = vi.fn(async () => root);
  function open() {
    return new ArtifactDeliveryService({
      journal: new ArtifactDeliveryJournal(journal),
      storage: {
        listArtifactDestinations: () => [
          { id: "sync", name: "Sync", generation: 1 },
          { id: "cloud", name: "Company", online: true, generation: 1 },
        ],
        resolveArtifactRoot,
        createArtifact,
        artifactAudience,
      },
      projects: () => [],
      artifacts: () => [sample(1)],
    });
  }
  return {
    service: open(),
    open,
    temp,
    createArtifact,
    artifactAudience,
    resolveArtifactRoot,
    journal,
  };
}

async function configure(service: ArtifactDeliveryService, rule = route) {
  const version = service.view().version;
  const review = await service.execute({ kind: "review", version, rule }, "window");
  const id = review.review?.id;
  if (!id) throw new Error("Missing review");
  return service.execute({ kind: "confirm", version, id }, "window");
}

describe("reviewed artifact delivery", () => {
  it("requires an unexpired review in the same window and refuses unrecognized command fields", async () => {
    const { service } = await setup();
    const command = { kind: "review", version: 0, rule: route } as const;
    expect(() => decodeArtifactRoutingCommand({ ...command, root: "/elsewhere" })).toThrow();
    const reviewed = await service.execute(command, "window");
    expect(reviewed.review?.paths[0]).toContain("octant/artifacts/documents/Report");
    await expect(
      service.execute({ kind: "confirm", version: 0, id: reviewed.review?.id ?? "" }, "other"),
    ).rejects.toThrow();
    expect(service.view().rules).toEqual([]);
  });
  it("makes independent exclusive copies, survives a lost reply and never sends during replay", async () => {
    const { service, open, temp, createArtifact, journal } = await setup();
    await configure(service, { ...route, targets: [folder, online] });
    expect(service.view().receipts).toEqual([]);
    createArtifact.mockRejectedValueOnce(new Error("lost reply"));
    const task = service.committed(sample(1));
    expect(task.keepMirror).toBe(false);
    await Promise.all([task.finished, service.committed(sample(1)).finished]);
    const directory = join(temp, "octant/artifacts/documents");
    const names = readdirSync(directory);
    expect(names).toHaveLength(1);
    expect(readFileSync(join(directory, names[0] ?? ""), "utf8")).toBe("Report 1");
    expect(
      service
        .view()
        .receipts.map((r) => r.status)
        .sort(),
    ).toEqual(["saved-local", "unconfirmed"]);
    const restarted = open();
    expect(restarted.view().rules).toEqual(service.view().rules);
    await restarted.committed(sample(1)).finished;
    await restarted.committed(sample(2)).finished;
    expect(createArtifact).toHaveBeenCalledTimes(1);
    expect(readdirSync(directory)).toHaveLength(2);
    const stored = JSON.stringify(
      journal.replayAggregateType({
        aggregateType: "storage-artifact-rules",
        afterSequence: 0,
        limit: 100,
      }),
    );
    expect(stored).not.toContain(temp);
    expect(stored).not.toContain("Quarterly report");
    expect(stored).not.toContain("reviewed audience");
  });
  it("advances a pinned revision, refuses outside changes and never regresses to an earlier sequence", async () => {
    const { service, temp, open } = await setup();
    await configure(service, { ...route, targets: [{ ...folder, cadence: "latest" }] });
    await service.committed(sample(1)).finished;
    const current = open();
    await current.committed(sample(3)).finished;
    await current.committed(sample(2)).finished;
    const directory = join(temp, "octant/artifacts/documents");
    const name = join(directory, readdirSync(directory)[0] ?? "");
    expect(readFileSync(name, "utf8")).toBe("Report 3");
    writeFileSync(name, "external changes");
    await current.committed(sample(4)).finished;
    expect(current.view().receipts[0]?.status).toBe("conflict");
    expect(readFileSync(name, "utf8")).toBe("external changes");
  });
  it("never falls back on a changed audience, a pause, or a withdrawn source", async () => {
    const { service, open, createArtifact, artifactAudience } = await setup();
    await configure(service, { ...route, targets: [online] });
    await service.committed({ ...sample(1), authorized: () => false }).finished;
    expect(service.view().receipts).toEqual([]);
    artifactAudience.mockResolvedValue("different");
    await service.committed(sample(2)).finished;
    expect(service.view().receipts[0]?.status).toBe("paused");
    await service.execute({ kind: "pause", index: 0, version: service.view().version }, "window");
    const restarted = open();
    await restarted.committed(sample(3)).finished;
    expect(restarted.view().rules[0]?.enabled).toBe(false);
    expect(createArtifact).not.toHaveBeenCalled();
  });
  it("sends a manual copy only after reviewing the selected version", async () => {
    const { service, createArtifact } = await setup();
    await configure(service, { ...route, targets: [{ ...online, cadence: "manual" }] });
    await service.committed(sample(1)).finished;
    const version = service.view().version;
    const review = await service.execute(
      { kind: "review-file", artifactId: "letter", index: 0, version },
      "window",
    );
    expect(createArtifact).not.toHaveBeenCalled();
    await service.execute({ kind: "confirm", version, id: review.review?.id ?? "" }, "window");
    expect(createArtifact).toHaveBeenCalledOnce();
  });
  it("does not send on a failed intent and exposes the unsent item for review after restart", async () => {
    const { service, open, journal, createArtifact } = await setup();
    await configure(service, { ...route, targets: [online] });
    const failed = vi.spyOn(journal, "append").mockImplementationOnce(() => {
      throw new Error("Journal unavailable.");
    });
    await expect(service.committed(sample(1)).finished).rejects.toThrow();
    failed.mockRestore();
    expect(createArtifact).not.toHaveBeenCalled();
    expect(open().view().artifacts[0]?.unsaved).toBe(true);
  });
  it("treats an intent without an outcome as uncertain, with no dispatch on replay", async () => {
    const { service, open, journal, createArtifact } = await setup();
    await configure(service, { ...route, targets: [online] });
    const append = journal.append.bind(journal);
    const spy = vi
      .spyOn(journal, "append")
      .mockImplementationOnce(append)
      .mockImplementationOnce(() => {
        throw new Error("Shutdown");
      });
    await expect(service.committed(sample(1)).finished).rejects.toThrow();
    spy.mockRestore();
    const restarted = open();
    expect(restarted.view().receipts[0]?.status).toBe("unconfirmed");
    await restarted.committed(sample(1)).finished;
    expect(createArtifact).toHaveBeenCalledOnce();
  });
  it("guards destinations while the payload renders and rejects an obsolete review", async () => {
    const { service, createArtifact } = await setup();
    await configure(service, { ...route, targets: [online] });
    const version = service.view().version;
    const review = await service.execute({ kind: "review", version, rule: route }, "window");
    await service.committed({
      ...sample(1),
      render: async () => {
        await service.execute({ kind: "pause", index: 0, version }, "window");
        return Buffer.from("edits");
      },
    }).finished;
    await expect(
      service.execute({ kind: "confirm", version, id: review.review?.id ?? "" }, "window"),
    ).rejects.toThrow();
    expect(createArtifact).not.toHaveBeenCalled();
  });
  it("renders DOCX and reading copies without choosing a workbook from several", async () => {
    const richText = { kind: "rich-text", text: "New report", blockId: "a", schemaVersion: 1 };
    const artifact = (blocks: ReadonlyArray<unknown>) =>
      canvasArtifactSource(
        {
          canvasId: randomUUID(),
          versionId: randomUUID(),
          createdAt: now,
          sequence: 1,
          definition: { title: "Report", blocks, provenance: { projectId: null } },
        } as unknown as CanvasVersion,
        now,
        () => true,
        { available: async () => false, renderPictures: vi.fn() },
      );
    const report = artifact([richText]);
    const word = await report.render("docx", false);
    if (!(word instanceof Uint8Array)) throw new Error("DOCX was not rendered.");
    const reopened = readCanvasWordImport(word, undefined);
    expect(reopened.ok && JSON.stringify(reopened.parts)).toContain("New report");
    const md = await report.render("markdown", false);
    expect(md instanceof Uint8Array && Buffer.from(md).toString()).toContain("New report");
    const workbook = { kind: "spreadsheet", sheets: [{}] };
    expect(await artifact([workbook, workbook]).render("xlsx", false)).toBeUndefined();
  });
});
