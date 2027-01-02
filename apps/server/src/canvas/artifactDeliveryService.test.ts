import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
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
import * as confined from "../confinedPathOpen";
import { Journal } from "../persistence/journal";
import { openSqlite } from "../persistence/sqlitePort";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { pinLocalRoot } from "../storage/local/localStorage";
import { StorageOnlineFailure } from "../storage/providers";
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
async function setup(artifacts = () => [sample(1)]) {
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
      artifacts,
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

async function reviewCurrent(service: ArtifactDeliveryService, windowId = "window") {
  const version = service.view().version;
  const review = await service.execute(
    { kind: "review-file", artifactId: "letter", index: 0, version },
    windowId,
  );
  const id = review.review?.id;
  if (!id) throw new Error("Missing file review");
  return {
    paths: review.review?.paths,
    warnings: review.review?.warnings,
    confirm: () => service.execute({ kind: "confirm", version, id }, windowId),
  };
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
  it("keeps numbered copies separate from the Keep latest baseline across rule changes and restart", async () => {
    const { service, open, temp } = await setup();
    const latest: ArtifactRoute = { ...route, targets: [{ ...folder, cadence: "latest" }] };
    await configure(service);
    await service.committed(sample(1)).finished;
    await configure(service, latest);
    const current = open();
    await current.committed(sample(2)).finished;
    expect(current.view().receipts[0]?.status).toBe("saved-local");
    await configure(current);
    await current.committed(sample(3)).finished;
    await configure(current, latest);
    const restarted = open();
    await restarted.committed(sample(4)).finished;
    expect(restarted.view().receipts[0]?.status).toBe("saved-local");
    const directory = join(temp, "octant/artifacts/documents");
    const files = readdirSync(directory);
    expect(files).toHaveLength(3);
    for (const [suffix, value] of [
      ["-v1.md", "Report 1"],
      ["-v3.md", "Report 3"],
    ] as const) {
      const name = files.find((file) => file.endsWith(suffix))!;
      expect(readFileSync(join(directory, name), "utf8")).toBe(value);
    }
    const name = files.find((file) => !/-v\d+\.md$/.test(file))!;
    expect(readFileSync(join(directory, name), "utf8")).toBe("Report 4");
  });
  it("keeps an uncertain delivery blocked when a rule changes cadence", async () => {
    const { service, open, temp, journal } = await setup();
    await configure(service);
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
    await configure(restarted, { ...route, targets: [{ ...folder, cadence: "latest" }] });
    await restarted.committed(sample(2)).finished;
    expect(restarted.view().receipts).toMatchObject([{ status: "unconfirmed", sequence: 1 }]);
    expect(readdirSync(join(temp, "octant/artifacts/documents"))).toHaveLength(1);
  });
  it("resumes Keep latest from the last verified file after a failed first or intervening attempt", async () => {
    const { service, temp, open, resolveArtifactRoot } = await setup();
    await configure(service, { ...route, targets: [{ ...folder, cadence: "latest" }] });
    resolveArtifactRoot.mockRejectedValueOnce(new Error("Offline"));
    await service.committed(sample(1)).finished;
    expect(service.view().receipts[0]?.status).toBe("unavailable");
    await service.committed(sample(2)).finished;
    expect(service.view().receipts[0]?.status).toBe("saved-local");
    resolveArtifactRoot.mockRejectedValueOnce(new Error("Offline"));
    await service.committed(sample(3)).finished;
    await service.committed({ ...sample(4), render: async () => undefined }).finished;
    resolveArtifactRoot.mockResolvedValueOnce({ path: temp, identity: "another folder" });
    await service.committed(sample(5)).finished;
    expect(
      service
        .view()
        .receipts.slice(0, 3)
        .map((r) => r.status),
    ).toEqual(["paused", "unsupported", "unavailable"]);
    const restarted = open();
    await restarted.committed(sample(4)).finished;
    expect(restarted.view().receipts[0]?.sequence).toBe(5);
    await restarted.committed(sample(6)).finished;
    expect(restarted.view().receipts[0]?.status).toBe("saved-local");
    const directory = join(temp, "octant/artifacts/documents");
    expect(readdirSync(directory)).toHaveLength(1);
    expect(readFileSync(join(directory, readdirSync(directory)[0] ?? ""), "utf8")).toBe("Report 6");
  });
  it("requires a fresh review for a new Keep latest name and preserves the earlier copy", async () => {
    const renamed = { ...sample(2), title: "Annual report" };
    const { service, temp } = await setup(() => [renamed]);
    await configure(service, { ...route, targets: [{ ...folder, cadence: "latest" }] });
    await service.committed(sample(1)).finished;
    const directory = join(temp, "octant/artifacts/documents");
    const first = join(directory, readdirSync(directory)[0] ?? "");
    await service.committed(renamed).finished;
    expect(service.view().receipts[0]?.status).toBe("conflict");
    expect(readdirSync(directory)).toHaveLength(1);
    const review = await reviewCurrent(service);
    expect(review.paths?.[0]).toContain("Annual report");
    await review.confirm();
    expect(service.view().receipts[0]?.status).toBe("saved-local");
    const current = join(
      directory,
      readdirSync(directory).find((n) => n.startsWith("Annual")) ?? "",
    );
    await service.committed({ ...sample(3), title: renamed.title }).finished;
    expect(readFileSync(current, "utf8")).toBe("Report 3");
    expect(readFileSync(first, "utf8")).toBe("Report 1");
  });
  it("requires a free name for a fresh copy after outside edits", async () => {
    const { service, temp } = await setup(() => [sample(2)]);
    await configure(service, { ...route, targets: [{ ...folder, cadence: "latest" }] });
    await service.committed(sample(1)).finished;
    const directory = join(temp, "octant/artifacts/documents");
    const name = join(directory, readdirSync(directory)[0] ?? "");
    writeFileSync(name, "outside");
    await service.committed(sample(2)).finished;
    const retry = await reviewCurrent(service);
    expect(retry.warnings?.join(" ")).toContain("reviewed name is free");
    await retry.confirm();
    expect(service.view().receipts[0]?.status).toBe("conflict");
    expect(readFileSync(name, "utf8")).toBe("outside");
    renameSync(name, name + ".old");
    await (await reviewCurrent(service)).confirm();
    expect(readFileSync(name, "utf8")).toBe("Report 2");
    expect(readFileSync(name + ".old", "utf8")).toBe("outside");
    await service.committed(sample(3)).finished;
    expect(readFileSync(name, "utf8")).toBe("Report 3");
  });
  it("refuses a stale review when a newer attempt reached the same destination first", async () => {
    const { service, createArtifact } = await setup();
    await configure(service, { ...route, targets: [online] });
    createArtifact.mockRejectedValueOnce(new StorageOnlineFailure("refused"));
    await service.committed(sample(1)).finished;
    const review = await reviewCurrent(service);
    const newer = service.committed(sample(2));
    await expect(review.confirm()).rejects.toThrow("destination changed");
    await newer.finished;
    expect(createArtifact).toHaveBeenCalledTimes(2);
    expect(service.view().receipts[0]).toMatchObject({ sequence: 2, status: "saved-online" });
    expect(service.view().artifacts[0]?.unsaved).toBe(false);
  });
  it("offers only the failed destination for manual recovery of a single-version image", async () => {
    const image = { ...sample(1), kind: "image" as const, originalExtension: "png" };
    const { service, open, resolveArtifactRoot, createArtifact } = await setup(() => [image]);
    await configure(service, {
      ...route,
      targets: [
        { ...folder, format: "original" },
        { ...online, format: "original" },
      ],
    });
    resolveArtifactRoot.mockRejectedValueOnce(new Error("Offline"));
    await service.committed(image).finished;
    const restarted = open();
    await restarted.committed(image).finished;
    expect(restarted.view().receipts).toHaveLength(2);
    expect(restarted.view().artifacts[0]?.unsaved).toBe(true);
    const review = await reviewCurrent(restarted);
    expect(review.paths).toHaveLength(1);
    expect(review.paths?.[0]).toContain("Sync / octant/artifacts/images/");
    const saved = await review.confirm();
    expect(saved.receipts[0]?.status).toBe("saved-local");
    expect(saved.artifacts[0]?.unsaved).toBe(false);
    expect(createArtifact).toHaveBeenCalledOnce();
  });
  it("distinguishes rejected uploads from lost receipts and prevents stale reviews from retrying", async () => {
    const { service, createArtifact } = await setup();
    await configure(service, { ...route, targets: [online] });
    createArtifact.mockRejectedValueOnce(new StorageOnlineFailure("conflict"));
    await service.committed(sample(1)).finished;
    expect(service.view().receipts[0]?.status).toBe("conflict");
    const first = await reviewCurrent(service);
    const stale = await reviewCurrent(service, "other");
    createArtifact.mockRejectedValueOnce(new StorageOnlineFailure("refused"));
    expect((await first.confirm()).receipts[0]?.status).toBe("unavailable");
    await expect(stale.confirm()).rejects.toThrow("destination changed");
    await service.committed(sample(1)).finished;
    expect(createArtifact).toHaveBeenCalledTimes(2);
    await service.committed(sample(2)).finished;
    expect(service.view().receipts[0]?.status).toBe("saved-online");
  });
  it("keeps a verified receipt when an unrelated rule changes during upload", async () => {
    const { service, open, createArtifact } = await setup();
    await configure(service, { ...route, targets: [online] });
    createArtifact.mockImplementationOnce(async () => {
      await configure(service, { ...route, enabled: false, kind: "image", targets: [] });
      return { ref: "opaque", revision: "saved" };
    });
    await service.committed(sample(1)).finished;
    const restarted = open();
    expect(restarted.view().receipts[0]?.status).toBe("saved-online");
    await restarted.committed(sample(1)).finished;
    await restarted.committed(sample(2)).finished;
    expect(createArtifact).toHaveBeenCalledTimes(2);
    expect(restarted.view().receipts[0]).toMatchObject({ sequence: 2, status: "saved-online" });
  });
  it("allows the next version after access is withdrawn just before local publication", async () => {
    const { service, open, temp } = await setup();
    await configure(service);
    let authorized = true;
    const publish = confined.publishConfinedFile;
    const spy = vi.spyOn(confined, "publishConfinedFile").mockImplementationOnce((input) => {
      authorized = false;
      return publish(input);
    });
    try {
      await service.committed({ ...sample(1), authorized: () => authorized }).finished;
      expect(spy).toHaveBeenCalledOnce();
    } finally {
      spy.mockRestore();
    }
    const directory = join(temp, "octant/artifacts/documents");
    expect(readdirSync(directory)).toEqual([]);
    expect(service.view().receipts[0]?.status).toBe("unavailable");
    const restarted = open();
    await restarted.committed(sample(2)).finished;
    expect(restarted.view().receipts[0]).toMatchObject({ sequence: 2, status: "saved-local" });
    expect(readdirSync(directory)).toHaveLength(1);
  });
  it("verifies an already published local file even when the source closes", async () => {
    const { service, open, temp } = await setup();
    await configure(service, { ...route, targets: [{ ...folder, cadence: "latest" }] });
    const directory = join(temp, "octant/artifacts/documents");
    await service.committed({
      ...sample(1),
      authorized: () =>
        !existsSync(directory) || !readdirSync(directory).some((name) => name.endsWith(".md")),
    }).finished;
    expect(service.view().receipts[0]?.status).toBe("saved-local");
    const restarted = open();
    await restarted.committed(sample(2)).finished;
    expect(restarted.view().receipts[0]?.status).toBe("saved-local");
    expect(readdirSync(directory)).toHaveLength(1);
    expect(readFileSync(join(directory, readdirSync(directory)[0]!), "utf8")).toBe("Report 2");
  });
  it("never retries a completed upload if the audience check fails after dispatch", async () => {
    const { service, createArtifact, artifactAudience } = await setup();
    await configure(service, { ...route, targets: [online] });
    createArtifact.mockImplementationOnce(async () => {
      artifactAudience.mockRejectedValueOnce(new StorageOnlineFailure("refused"));
      return { ref: "opaque", revision: "saved" };
    });
    await service.committed(sample(1)).finished;
    expect(service.view().receipts[0]?.status).toBe("unconfirmed");
    expect(service.view().artifacts[0]?.unsaved).toBe(false);
    await expect(reviewCurrent(service)).rejects.toThrow();
    await service.committed(sample(2)).finished;
    expect(createArtifact).toHaveBeenCalledOnce();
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
