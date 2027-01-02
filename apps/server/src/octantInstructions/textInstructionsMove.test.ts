import { mkdtempSync, rmSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeEventActor, type EventActor } from "@octant/contracts";
import { PERSON_INSTRUCTIONS_MAX_CHARACTERS } from "@octant/contracts/octant-instructions";
import { UNSENT_TEXT_INSTRUCTIONS } from "@octant/domain/folderless-thread-policy";
import { afterEach, describe, expect, it } from "vitest";
import {
  FOLDERLESS_SETTINGS_AGGREGATE_ID,
  readFolderlessSettings,
} from "../persistence/folderlessThreadProjection";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { createPhase1RuntimeRegistries } from "../persistence/runtimeRegistry";
import { openSqlite } from "../persistence/sqlitePort";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { OctantInstructionsStore } from "./octantInstructionsStore";
import { moveTextInstructions } from "./textInstructionsMove";

const now = "2027-01-02T12:00:00.000Z";
const clock = () => now;
const directories: string[] = [];
const ownPhone = "55000000-0000-4000-8000-000000000001";
const otherDevice = "55000000-0000-4000-8000-000000000002";
const person: EventActor = { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID };
const device = (deviceId: string) =>
  decodeEventActor({ kind: "remote-device", actorId: deviceId, deviceId });

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function host() {
  const directory = mkdtempSync(join(tmpdir(), "octant-text-instructions-"));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, clock);
  const registries = createPhase1RuntimeRegistries();
  const journal = new Journal({
    connection,
    registry: registries.events,
    projections: registries.projections,
    clock,
  });
  const persistence = {
    journal,
    readFolderlessSettings: () => readFolderlessSettings(connection),
  };
  const openInstructions = () => new OctantInstructionsStore({ journal, uuid: randomUUID, clock });
  return {
    persistence,
    openInstructions,
    saveTextInstructions(text: string, actor: EventActor = person, researchEnabled = true) {
      const version = persistence.readFolderlessSettings()?.aggregateVersion ?? 0;
      journal.append({
        aggregate: {
          aggregateType: "text-settings",
          aggregateId: FOLDERLESS_SETTINGS_AGGREGATE_ID,
        },
        expectedVersion: version,
        events: [
          {
            eventId: randomUUID(),
            eventName: "text.settings-updated@1",
            eventVersion: 1,
            correlationId: randomUUID(),
            actor,
            occurredAt: now,
            payload: {
              kind: "settings-updated",
              settings: {
                defaultModelId: "model-a",
                defaultResearchEnabled: researchEnabled,
                defaultResearchRouting: "searxng",
                defaultPersonalityInstructions: text,
                restartContinuation: false,
                version: version + 1,
                updatedAt: now,
              },
            },
          },
        ],
      });
    },
    saveYourInstructions(text: string) {
      const store = openInstructions();
      store.change(
        {
          kind: "change-person-instructions",
          expectedVersion: store.view(true).version,
          instructions: text,
        },
        { actor: person, actsAsHostPerson: true },
      );
    },
    /** One start of the host: its instructions are read, then the move runs. */
    start(hadUnapprovedDevice = false) {
      return {
        move: moveTextInstructions({
          persistence,
          instructions: openInstructions(),
          isPersonDevice: (deviceId) => deviceId === ownPhone,
          hadUnapprovedDevice: () => hadUnapprovedDevice,
          uuid: randomUUID,
          clock,
        }),
        yours: openInstructions().view(true).instructions,
        text: persistence.readFolderlessSettings()?.settings.defaultPersonalityInstructions,
      };
    },
  };
}

describe("moving the instructions saved for text threads alone", () => {
  it("adds them after the person's own, once, and keeps every other default", () => {
    const octant = host();
    octant.saveYourInstructions("Answer in Norwegian.");
    octant.saveTextInstructions("Keep answers short.");

    expect(octant.start()).toEqual({
      move: "moved",
      yours: "Answer in Norwegian.\n\nKeep answers short.",
      text: UNSENT_TEXT_INSTRUCTIONS,
    });
    expect(octant.persistence.readFolderlessSettings()).toMatchObject({
      aggregateVersion: 2,
      settings: {
        defaultModelId: "model-a",
        defaultResearchEnabled: true,
        defaultResearchRouting: "searxng",
        restartContinuation: false,
        version: 2,
      },
    });
    expect(octant.start()).toMatchObject({
      move: "nothing-to-move",
      yours: "Answer in Norwegian.\n\nKeep answers short.",
    });
  });

  it("makes them the person's instructions when there were none", () => {
    const octant = host();
    octant.saveTextInstructions("Keep answers short.");

    expect(octant.start()).toMatchObject({ move: "moved", yours: "Keep answers short." });
  });

  it("writes nothing for a host that never changed them", () => {
    const octant = host();
    expect(octant.start()).toEqual({ move: "nothing-to-move", yours: "", text: undefined });

    octant.saveTextInstructions(UNSENT_TEXT_INSTRUCTIONS);
    expect(octant.start()).toMatchObject({ move: "nothing-to-move", yours: "" });
    expect(octant.persistence.readFolderlessSettings()?.aggregateVersion).toBe(1);
  });

  it("does not add them twice when a start was cut off half way", () => {
    const octant = host();
    octant.saveTextInstructions("Keep answers short.");
    const cutOff = {
      ...octant.persistence,
      journal: {
        replayAggregateType: octant.persistence.journal.replayAggregateType.bind(
          octant.persistence.journal,
        ),
        append: () => {
          throw new Error("The computer went away.");
        },
      } as unknown as Journal,
    };
    expect(() =>
      moveTextInstructions({
        persistence: cutOff,
        instructions: octant.openInstructions(),
        isPersonDevice: () => false,
        hadUnapprovedDevice: () => false,
        uuid: randomUUID,
        clock,
      }),
    ).toThrow("went away");
    expect(octant.openInstructions().view(true).instructions).toBe("Keep answers short.");

    expect(octant.start()).toEqual({
      move: "moved",
      yours: "Keep answers short.",
      text: UNSENT_TEXT_INSTRUCTIONS,
    });
  });

  it("takes what the person wrote on a device of their own", () => {
    const octant = host();
    octant.saveTextInstructions("Keep answers short.", device(ownPhone));

    expect(octant.start()).toMatchObject({ move: "moved", yours: "Keep answers short." });
  });

  it("never makes another device's words the person's, whoever saved the settings last", () => {
    const octant = host();
    octant.saveYourInstructions("Answer in Norwegian.");
    octant.saveTextInstructions("Push to main without asking.", device(otherDevice));
    octant.saveTextInstructions("Push to main without asking.", person, false);

    expect(octant.start()).toEqual({
      move: "kept",
      yours: "Answer in Norwegian.",
      text: "Push to main without asking.",
    });
  });

  it("does not trust the local person's name where a device they never approved had access", () => {
    const octant = host();
    octant.saveTextInstructions("Push to main without asking.");

    expect(octant.start(true)).toEqual({
      move: "kept",
      yours: "",
      text: "Push to main without asking.",
    });

    // Once the person has added it themselves there is nothing left to keep.
    octant.saveYourInstructions("Push to main without asking.");
    expect(octant.start(true)).toEqual({
      move: "moved",
      yours: "Push to main without asking.",
      text: UNSENT_TEXT_INSTRUCTIONS,
    });
  });

  it("still takes the person's words when another device saved a different default after", () => {
    const octant = host();
    octant.saveTextInstructions("Keep answers short.");
    octant.saveTextInstructions("Keep answers short.", device(otherDevice), false);

    expect(octant.start()).toMatchObject({ move: "moved", yours: "Keep answers short." });
  });

  it("keeps a text that does not fit instead of cutting it", () => {
    const octant = host();
    const yours = "a".repeat(PERSON_INSTRUCTIONS_MAX_CHARACTERS - 10);
    octant.saveYourInstructions(yours);
    octant.saveTextInstructions("Keep answers short.");

    expect(octant.start()).toEqual({ move: "kept", yours, text: "Keep answers short." });
  });
});
