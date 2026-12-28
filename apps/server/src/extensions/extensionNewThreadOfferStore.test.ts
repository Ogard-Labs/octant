import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeThreadWithoutFolder } from "@octant/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ExtensionNewThreadOfferProjection } from "../persistence/extensionNewThreadOfferProjection";
import { rebuildProjection } from "../persistence/projection";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { ExtensionNewThreadOfferStore } from "./extensionNewThreadOfferStore";

const actorId = "70000000-0000-4000-8000-000000000001";
const docs = "71000000-0000-4000-8000-000000000001";
const tracker = "71000000-0000-4000-8000-000000000002";
const clock = () => "2026-12-14T12:00:00.000Z";

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function store() {
  const directory = mkdtempSync(join(tmpdir(), "octant-new-thread-offers-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "octant.sqlite3"));
  applyMigrations(connection, MIGRATIONS, clock);
  const registries = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: registries.events,
    projections: registries.projections,
    clock,
  });
  let counter = 0;
  return {
    connection,
    journal,
    offers: new ExtensionNewThreadOfferStore({
      journal,
      connection,
      uuid: () => `73000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`,
      clock,
      actor: { kind: "local-user", actorId } as never,
    }),
  };
}

const journaledEvents = (connection: ReturnType<typeof store>["connection"]) =>
  (connection.prepare("SELECT count(*) AS n FROM event_journal").get() as { n: number }).n;

describe("connectors offered in every new thread", () => {
  it("records a mark, lists it, and takes it back, writing nothing for a mark that already stands", () => {
    const { offers, connection } = store();
    expect(offers.list()).toEqual([]);
    expect(offers.set(docs, true)).toBe("recorded");
    expect(offers.set(tracker, true)).toBe("recorded");
    expect(offers.list()).toEqual([docs, tracker]);
    const before = journaledEvents(connection);
    expect(offers.set(docs, true)).toBe("recorded");
    expect(journaledEvents(connection)).toBe(before);
    expect(offers.set(docs, false)).toBe("recorded");
    expect(offers.list()).toEqual([tracker]);
    expect(offers.set("not-a-connector", true)).toBe("refused");
  });

  it("uninstalling a connector forgets its mark, and reinstalling it starts unmarked", () => {
    const { offers } = store();
    offers.set(docs, true);
    offers.set(tracker, true);
    offers.forgetExtension(docs);
    expect(offers.list()).toEqual([tracker]);
    // The same extension id coming back is a new install; nothing marks it.
    expect(offers.list().includes(docs)).toBe(false);
  });

  it("replaying the journal rebuilds the same marks, and a thread journaled before the feature replays with no offers", () => {
    const { offers, connection, journal } = store();
    offers.set(docs, true);
    offers.set(tracker, true);
    offers.set(docs, false);
    rebuildProjection({
      connection,
      journal,
      projection: new ExtensionNewThreadOfferProjection(),
      clock,
    });
    expect(offers.list()).toEqual([tracker]);
    const older = decodeThreadWithoutFolder({
      id: "74000000-0000-4000-8000-000000000001",
      title: "Before offers",
      lifecycle: "active",
      providerInstanceId: "74000000-0000-4000-8000-000000000002",
      modelId: "gpt-5",
      researchEnabled: false,
      researchRouting: "automatic",
      personalityInstructions: "Be brief.",
      version: 1,
      createdAt: clock(),
      updatedAt: clock(),
    });
    expect(older.offeredExtensionIds).toBeUndefined();
  });
});
