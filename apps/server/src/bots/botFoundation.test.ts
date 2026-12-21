import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeAggregateVersion, decodeShellCommand, decodeWindowId } from "@octant/contracts";
import { defaultShellSettings } from "@octant/domain";
import { Effect } from "effect";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  makePersistenceLive,
  Persistence,
  type PersistenceService,
} from "../persistence/persistenceService";
import { OCTANT_LOCAL_ACTOR_ID, ShellService } from "../shellService";
import { wireBotFoundation } from "./botFoundation";

function openHost() {
  const dataDirectory = mkdtempSync(join(tmpdir(), "octant-bot-host-"));
  onTestFinished(() => rmSync(dataDirectory, { recursive: true, force: true }));
  return <T>(run: (persistence: PersistenceService) => T) =>
    Effect.runPromise(
      Effect.gen(function* () {
        return run(yield* Persistence);
      }).pipe(Effect.provide(makePersistenceLive({ dataDirectory }))),
    );
}

function connect(persistence: PersistenceService) {
  const shell = new ShellService({
    persistence,
    uuid: randomUUID,
    clock: () => new Date().toISOString(),
  });
  const bots = wireBotFoundation(persistence, shell);
  const windowId = decodeWindowId(randomUUID());
  shell.bootstrap(windowId);
  function change(botsEnabled: boolean, paired = false) {
    const previous = persistence.readShellSettings();
    const settings = { ...(previous?.settings ?? defaultShellSettings()), botsEnabled };
    const expectedVersion = previous?.aggregateVersion ?? decodeAggregateVersion(0);
    if (paired) {
      shell.replaceSettings({
        settings,
        expectedVersion,
        actor: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
      });
    } else {
      shell.execute(
        decodeShellCommand({ kind: "replace-settings", windowId, expectedVersion, settings }),
      );
    }
  }
  return { bots, shell, change };
}

describe("the experimental Bots switch", () => {
  it("stays dormant until local opt-in and reuses the same reservation after restart and suspension", async () => {
    const host = openHost();
    const lead = await host((persistence) => {
      const { bots, change } = connect(persistence);
      const latest = vi.spyOn(persistence.journal, "latestAggregateEvent");
      expect(bots.readLead()).toBeUndefined();
      expect(latest).not.toHaveBeenCalled();
      change(true, true);
      expect(persistence.readShellSettings()?.settings.botsEnabled).toBe(false);
      change(false);
      expect(bots.readLead()).toBeUndefined();
      change(true);
      const reservation = bots.readLead();
      expect(reservation).toMatchObject({
        generation: 1,
        octoId: expect.any(String),
        homeProjectId: expect.any(String),
        conversationId: expect.any(String),
      });
      change(false, true);
      expect(persistence.readShellSettings()?.settings.botsEnabled).toBe(true);
      return reservation;
    });
    await host((persistence) => {
      const { bots, change } = connect(persistence);
      expect(bots.readLead()).toEqual(lead);
      change(false);
      expect(bots.readLead()).toBeUndefined();
    });
    await host((persistence) => {
      const { bots, change } = connect(persistence);
      expect(bots.readLead()).toBeUndefined();
      change(true);
      expect(bots.readLead()).toEqual(lead);
    });
  });

  it("rolls back both the switch and the reservation when a later listener fails", async () => {
    const host = openHost();
    await host((persistence) => {
      const { bots, change, shell } = connect(persistence);
      const fail = vi.fn(() => {
        throw new Error("later write failed");
      });
      shell.onSettingsReplaced(fail);
      expect(() => change(true)).toThrow();
      expect(fail).toHaveBeenCalledOnce();
      expect(persistence.readShellSettings()?.settings.botsEnabled).not.toBe(true);
      expect(bots.readLead()).toBeUndefined();
      expect(
        persistence.journal.replayAggregateType({
          aggregateType: "bot-lead",
          afterSequence: 0,
          limit: 1,
        }),
      ).toEqual([]);
    });
  });
});
