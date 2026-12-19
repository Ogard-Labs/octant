import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasDefinition,
  type CanvasDefinition,
} from "@octant/contracts/canvas";
import { canvasLookDesignSystem, canvasLookFileText } from "@octant/domain";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ProjectionRegistry } from "../persistence/projection";
import { openSqlite, type SqliteConnection } from "../persistence/sqlitePort";
import { CanvasLibraryService, registerCanvasLibraryEvents } from "./canvasLibraryService";

const now = "2026-12-19T12:00:00.000Z" as never;
const person = {
  kind: "local-user" as const,
  actorId: "77777777-7777-4777-8777-777777777777" as never,
};
const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function openConnection(): SqliteConnection {
  const directory = mkdtempSync(join(tmpdir(), "octant-canvas-library-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => now);
  return connection;
}

function harness() {
  const connection = openConnection();
  const journal = new Journal({
    connection,
    registry: registerCanvasLibraryEvents(new EventRegistry()),
    projections: new ProjectionRegistry().register(new AggregateHeadsProjection()),
    clock: () => now,
  });
  const make = () =>
    new CanvasLibraryService({ journal, uuid: randomUUID, clock: () => now, actor: person });
  return { connection, journal, library: make(), restart: make };
}

function canvas(extras: Record<string, unknown> = {}): CanvasDefinition {
  return decodeCanvasDefinition({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    title: "Launch review",
    provenance: {
      mode: "work",
      hostId: "local",
      projectId: "44444444-4444-4444-8444-444444444444",
      threadId: "55555555-5555-4555-8555-555555555555",
      actor: person,
      providerInstanceId: "66666666-6666-4666-8666-666666666666",
      modelId: "octant-test-model",
      createdAt: now,
    },
    sourceManifest: [],
    blocks: [
      { blockId: "title", schemaVersion: 1, kind: "heading", level: 1, text: "Launch" },
      {
        blockId: "photo",
        schemaVersion: 1,
        kind: "image",
        browserCaptureId: "99999999-9999-4999-8999-999999999999",
        alt: "The checkout page",
      },
    ],
    ...extras,
  });
}

describe("the person's library", () => {
  it("keeps a Canvas's look and lists it again after a restart", () => {
    const { connection, library, restart } = harness();
    const result = library.saveLook(
      { definition: canvas({ designSystem: canvasLookDesignSystem("editorial", "dark") }) },
      "Launch night",
    );
    expect(result).toMatchObject({ kind: "canvas-library" });
    const [look] = library.listing().looks;
    expect(look?.designSystem.name).toBe("Launch night");
    expect(look?.designSystem.brand["color-scheme"]).toBe("dark");
    // A saved look names no preset: it is the person's own from here on.
    expect(look?.designSystem.source).toBeUndefined();
    expect(
      restart()
        .listing()
        .looks.map((entry) => entry.lookId),
    ).toEqual([look?.lookId]);
    connection.close();
  });

  it("keeps a look's cached Google face and leaves its Project face with the Project", () => {
    const { connection, library } = harness();
    const editorial = canvasLookDesignSystem("editorial", "light")!;
    const result = library.saveLook(
      {
        definition: canvas({
          designSystem: {
            ...editorial,
            brand: {
              ...editorial.brand,
              "font-heading": "'Source Serif 4', 'House Serif', Georgia, serif",
            },
            fonts: [
              { family: "Source Serif 4", source: { kind: "google-font" } },
              {
                family: "House Serif",
                source: { kind: "project-file", path: "fonts/house.woff2" },
              },
            ],
          },
        }),
      },
      "House style",
    );
    expect(result).toMatchObject({
      kind: "canvas-library",
      omitted: [{ what: "project-face", label: "House Serif" }],
    });
    const [look] = library.listing().looks;
    expect(look?.designSystem.fonts?.map((font) => font.family)).toEqual(["Source Serif 4"]);
    expect(look?.designSystem.brand["font-heading"]).toBe("'Source Serif 4', Georgia, serif");
    connection.close();
  });

  it("refuses to keep a Canvas that wears no look, or a look that fails the checks", () => {
    const { connection, library } = harness();
    expect(library.saveLook({ definition: canvas() }, undefined)).toMatchObject({
      kind: "canvas-library-refused",
      reason: "not-a-look",
    });
    const weak = canvas({
      designSystem: {
        name: "Washed out",
        brand: { "color-scheme": "light", "color-background": "#ffffff", "color-text": "#eeeeee" },
      },
    });
    expect(library.saveLook({ definition: weak }, undefined)).toMatchObject({
      kind: "canvas-library-refused",
      reason: "check-failed",
      message: expect.stringContaining("color-text on color-background"),
    });
    expect(library.listing().looks).toEqual([]);
    connection.close();
  });

  it("imports a look file through the same checks, and removes a look", () => {
    const { connection, library } = harness();
    const text = canvasLookFileText(canvasLookDesignSystem("technical", "light")!);
    expect(library.importLook(text)).toMatchObject({ kind: "canvas-library" });
    expect(library.importLook("{}")).toMatchObject({
      kind: "canvas-library-refused",
      reason: "not-a-look",
    });
    const [look] = library.listing().looks;
    expect(look?.designSystem.name).toBe("Technical");
    expect(library.removeLook(String(look?.lookId))).toMatchObject({ kind: "canvas-library" });
    expect(library.listing().looks).toEqual([]);
    expect(library.removeLook(String(look?.lookId))).toMatchObject({ reason: "not-found" });
    connection.close();
  });

  it("keeps a template without what resolves only in its Project, and says what it left out", () => {
    const { connection, library, restart } = harness();
    const look = canvasLookDesignSystem("studio", "light");
    const result = library.saveTemplate(
      { definition: canvas({ designSystem: look }), outsideContent: true },
      "Launch starter",
    );
    if (result.kind !== "canvas-library") throw new Error(result.message);
    expect(result.omitted).toEqual([
      { blockId: "photo", what: "browser-capture", label: "The checkout page" },
    ]);
    const [summary] = result.library.templates;
    expect(summary).toMatchObject({
      title: "Launch starter",
      blockCount: 2,
      lookName: "Studio",
      outsideContent: true,
    });
    const template = restart().template(String(summary?.templateId));
    expect(template?.designSystem).toEqual(look);
    expect(template?.blocks.map((block) => block.kind)).toEqual(["heading", "callout"]);
    expect(library.removeTemplate(String(summary?.templateId))).toMatchObject({
      kind: "canvas-library",
    });
    expect(library.listing().templates).toEqual([]);
    connection.close();
  });
});
