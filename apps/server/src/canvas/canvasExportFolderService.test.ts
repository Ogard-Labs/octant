import {
  chmodSync,
  mkdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { EventActor, type UtcTimestamp } from "@octant/contracts";
import {
  MAX_CANVAS_EXPORT_FOLDER_OVERRIDES,
  decodeCanvasExportFolderSettings,
} from "@octant/contracts/canvas-export-folder";
import { Schema } from "effect";
import { randomUUID } from "node:crypto";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ProjectionRegistry } from "../persistence/projection";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { createCanvasExportFilePort } from "./canvasExportFilePort";
import { registerCanvasExportFolderEvents } from "./canvasExportFolderEventStore";
import { CanvasExportFolderService } from "./canvasExportFolderService";

const directories: string[] = [];
const now = "2026-08-01T21:00:00.000Z";
const projectId = "77777777-7777-4777-8777-777777777777";
const otherProjectId = "99999999-9999-4999-8999-999999999999";
const actor = Schema.decodeUnknownSync(EventActor)({
  kind: "local-user",
  actorId: "99999999-9999-4999-8999-999999999999",
});

afterEach(() => {
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true });
  }
});

/** A home on this machine nobody else can read, holding one writable folder. */
function homeWithFolder(): { readonly home: string; readonly folder: string } {
  const home = join(realpathSync(tmpdir()), `octant-export-home-${randomUUID()}`);
  mkdirSync(home, { mode: 0o700 });
  directories.push(home);
  const folder = join(home, "Exports");
  mkdirSync(folder, { mode: 0o700 });
  return { home, folder };
}

function connection(): SqliteConnection {
  const directory = join(tmpdir(), `octant-export-folder-${randomUUID()}`);
  mkdirSync(directory, { mode: 0o700 });
  directories.push(directory);
  const opened = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(opened, MIGRATIONS, () => now);
  return opened;
}

function serviceOver(
  openConnection: SqliteConnection,
  home: string,
  files = createCanvasExportFilePort(),
): { readonly service: CanvasExportFolderService; readonly journal: Journal } {
  const journal = new Journal({
    connection: openConnection,
    registry: registerCanvasExportFolderEvents(new EventRegistry()),
    projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
    clock: () => now,
  });
  const service = new CanvasExportFolderService({
    journal,
    uuid: randomUUID,
    actor,
    clock: () => now as UtcTimestamp,
    files,
    home,
    standingOutsideApproval: false,
  });
  return { service, journal };
}

describe("canvas export folders", () => {
  it("remembers a Project's folder and finds it again after a restart", async () => {
    const { home, folder } = homeWithFolder();
    const open = connection();
    const first = serviceOver(open, home);

    const chosen = await first.service.choose({
      scope: "project",
      projectId,
      folder,
      expectedVersion: 0,
    });
    expect(chosen).toMatchObject({ kind: "canvas-export-folder-settings" });
    expect(first.service.folderFor(projectId)).toBe(folder);

    // A restart: a new service replays the journal rather than being told.
    const restarted = serviceOver(open, home);
    expect(restarted.service.folderFor(projectId)).toBe(folder);
    expect(restarted.service.settings().version).toBe(1);
    open.close();
  });

  it("keeps the host folder for a thread filed nowhere, beside a Project's own", async () => {
    const { home, folder } = homeWithFolder();
    const other = join(home, "Handovers");
    mkdirSync(other, { mode: 0o700 });
    const open = connection();
    const { service } = serviceOver(open, home);

    await service.choose({ scope: "host", folder, expectedVersion: 0 });
    await service.choose({ scope: "project", projectId, folder: other, expectedVersion: 1 });

    expect(service.folderFor(undefined)).toBe(folder);
    expect(service.folderFor(projectId)).toBe(other);
    expect(service.folderFor(otherProjectId)).toBe(folder);
    open.close();
  });

  it("refuses a folder outside home while no standing approval exists", async () => {
    const { home } = homeWithFolder();
    const outside = join(realpathSync(tmpdir()), `octant-outside-${randomUUID()}`);
    mkdirSync(outside, { mode: 0o700 });
    directories.push(outside);
    const open = connection();
    const { service } = serviceOver(open, home);

    const refused = await service.choose({
      scope: "project",
      projectId,
      folder: outside,
      expectedVersion: 0,
    });

    expect(refused).toMatchObject({ kind: "canvas-export-folder-refused", reason: "outside-home" });
    expect(service.folderFor(projectId)).toBeUndefined();
    open.close();
  });

  it("refuses a folder that cannot be written", async () => {
    const { home } = homeWithFolder();
    const open = connection();
    const { service } = serviceOver(open, home);
    const notAFolder = join(home, "a-file");
    writeFileSync(notAFolder, "not a folder", "utf8");

    const refused = await service.choose({
      scope: "project",
      projectId,
      folder: notAFolder,
      expectedVersion: 0,
    });

    expect(refused).toMatchObject({
      kind: "canvas-export-folder-refused",
      reason: "folder-unavailable",
    });
    expect(service.folderFor(projectId)).toBeUndefined();
    open.close();
  });

  it("keeps a custom folder per Project, even for two accounts with identical folder names", async () => {
    const { home } = homeWithFolder();
    const open = connection();
    const { service } = serviceOver(open, home);
    const personal = join(home, "Custom mount", "Personal", "Delivery");
    const work = join(home, "Custom mount", "Work", "Delivery");
    mkdirSync(personal, { recursive: true });
    mkdirSync(work, { recursive: true });
    await service.choose({ scope: "host", folder: personal, expectedVersion: 0 });
    await service.choose({ scope: "project", projectId, folder: work, expectedVersion: 1 });
    const restarted = serviceOver(open, home).service;
    expect(restarted.folderFor(projectId)).toBe(work);
    expect(restarted.folderFor(otherProjectId)).toBe(personal);
    renameSync(work, work + "-offline");
    expect(restarted.availabilityFor(projectId).kind).toBe("refused");
    expect(restarted.availabilityFor(otherProjectId)).toMatchObject({
      kind: "ready",
      folder: personal,
    });
    open.close();
  });

  it("requires a fresh choice when the mounted folder disappears or is replaced at the same path", async () => {
    const { home, folder } = homeWithFolder();
    const open = connection();
    const { service } = serviceOver(open, home);
    await service.choose({ scope: "project", projectId, folder, expectedVersion: 0 });
    const moved = join(home, "Moved");
    renameSync(folder, moved);
    expect(service.availabilityFor(projectId).kind).toBe("refused");
    symlinkSync(moved, folder, "dir");
    expect(service.availabilityFor(projectId).kind).toBe("refused");
    rmSync(folder);
    mkdirSync(folder);
    expect(service.availabilityFor(projectId).kind).toBe("refused");
    await service.choose({ scope: "project", projectId, folder, expectedVersion: 1 });
    expect(service.availabilityFor(projectId)).toMatchObject({ kind: "ready", folder });
    open.close();
  });

  it("does not remember an undownloaded placeholder as an export folder", async () => {
    const { home, folder } = homeWithFolder();
    const open = connection();
    const { service } = serviceOver(
      open,
      home,
      createCanvasExportFilePort(async () => 0x40000000),
    );
    expect(await service.choose({ scope: "host", folder, expectedVersion: 0 })).toMatchObject({
      kind: "canvas-export-folder-refused",
      reason: "folder-unavailable",
    });
    expect(service.folderFor(undefined)).toBeUndefined();
    open.close();
  });

  it("refuses a relinked or read-only choice without losing the remembered folder", async () => {
    const { home, folder } = homeWithFolder();
    const open = connection();
    const { service } = serviceOver(open, home);
    await service.choose({ scope: "host", folder, expectedVersion: 0 });
    const linked = join(home, "Link");
    symlinkSync(folder, linked, "dir");
    const readOnly = join(home, "Read only");
    mkdirSync(readOnly);
    chmodSync(readOnly, 0o500);
    for (const unavailable of [linked, readOnly]) {
      expect(
        await service.choose({ scope: "host", folder: unavailable, expectedVersion: 1 }),
      ).toMatchObject({
        kind: "canvas-export-folder-refused",
        reason: "folder-unavailable",
      });
    }
    expect(service.folderFor(undefined)).toBe(folder);
    expect(service.settings().version).toBe(1);
    open.close();
  });

  it("lets only one window change a choice while both are checking their folders", async () => {
    const { home, folder } = homeWithFolder();
    const open = connection();
    const { service } = serviceOver(
      open,
      home,
      createCanvasExportFilePort(async () => 0),
    );
    const choose = () => service.choose({ scope: "host", folder, expectedVersion: 0 });
    expect(await Promise.all([choose(), choose()])).toMatchObject([
      { kind: "canvas-export-folder-settings" },
      { kind: "canvas-export-folder-refused", reason: "stale-version" },
    ]);
    open.close();
  });

  it("refuses a choice made against a version the person has not seen", async () => {
    const { home, folder } = homeWithFolder();
    const open = connection();
    const { service } = serviceOver(open, home);
    await service.choose({ scope: "project", projectId, folder, expectedVersion: 0 });

    const stale = await service.choose({
      scope: "project",
      projectId: otherProjectId,
      folder,
      expectedVersion: 0,
    });

    expect(stale).toMatchObject({
      kind: "canvas-export-folder-refused",
      reason: "stale-version",
    });
    open.close();
  });

  it("starts with no folder chosen at all", () => {
    const { home } = homeWithFolder();
    const open = connection();
    const { service } = serviceOver(open, home);

    expect(service.settings()).toEqual(
      decodeCanvasExportFolderSettings({
        kind: "canvas-export-folder-settings",
        overrides: [],
        version: 0,
        updatedAt: now,
      }),
    );
    expect(service.folderFor(projectId)).toBeUndefined();
    open.close();
  });

  it("makes room for a new Project by dropping the oldest choice once the bound is reached", async () => {
    const { home, folder } = homeWithFolder();
    const open = connection();
    const { service } = serviceOver(open, home);
    const first = randomUUID();

    for (let index = 0; index < MAX_CANVAS_EXPORT_FOLDER_OVERRIDES; index += 1) {
      const id = index === 0 ? first : randomUUID();
      const chosen = await service.choose({
        scope: "project",
        projectId: id,
        folder,
        expectedVersion: index,
      });
      expect(chosen).toMatchObject({ kind: "canvas-export-folder-settings" });
    }

    // The bound is full. The next Project still gets its choice, and the
    // oldest one loses its override rather than the choice failing.
    const newcomer = await service.choose({
      scope: "project",
      projectId: randomUUID(),
      folder,
      expectedVersion: MAX_CANVAS_EXPORT_FOLDER_OVERRIDES,
    });
    expect(newcomer).toMatchObject({ kind: "canvas-export-folder-settings" });
    expect(service.settings().overrides).toHaveLength(MAX_CANVAS_EXPORT_FOLDER_OVERRIDES);
    expect(service.folderFor(first)).toBeUndefined();
    open.close();
  });
});
