import {
  changeMobileAutomation,
  listMobileAutomations,
  readMobileAutomation,
  readMobileAutomationCatalog,
  readMobileAutomationHistory,
} from "@octant/client-runtime/mobile-automations-client";
import type { AutomationClientCommand, MobileRemoteTransport } from "@octant/client-runtime";
import { describe, expect, it } from "vitest";
import { automationGroup } from "../automations/automationsPresentation";
import { createMobileMockScenario } from "./mobileMockScenario";

const RUN_REQUEST = "93000000-0000-4000-8000-000000000001";

function studio(): MobileRemoteTransport {
  const transport = createMobileMockScenario("full").transports[0];
  if (transport === undefined) throw new Error("The sample has no computer.");
  return transport;
}

async function list(transport: MobileRemoteTransport) {
  const read = await listMobileAutomations(transport);
  if (read.status !== "loaded") throw new Error(`The sample list was ${read.status}.`);
  return read.value.items;
}

describe("the sample computer's automations", () => {
  it("shows every state the page has a group for", async () => {
    const items = await list(studio());
    expect(new Set(items.map(automationGroup))).toEqual(
      new Set(["needs-you", "running", "scheduled", "paused", "finished", "archived"]),
    );
  });

  it("opens each one with its runs", async () => {
    const transport = studio();
    for (const item of await list(transport)) {
      expect(await readMobileAutomation(transport, String(item.id))).toMatchObject({
        status: "loaded",
      });
      expect(await readMobileAutomationHistory(transport, String(item.id))).toMatchObject({
        status: "loaded",
      });
    }
  });

  it("offers what a new one is made from", async () => {
    const read = await readMobileAutomationCatalog(studio(), {
      hostLabel: "Studio",
      actorId: "93000000-0000-4000-8000-000000000002",
    });
    if (read.status !== "loaded") throw new Error(`The sample catalog was ${read.status}.`);
    expect(read.value.editor.projects.length).toBeGreaterThan(0);
    expect(read.value.editor.executionProfiles.length).toBeGreaterThan(0);
    expect(read.value.models.length).toBeGreaterThan(1);
  });

  it("pauses, resumes and runs one, and refuses a change to an older version", async () => {
    const transport = studio();
    const read = async () => {
      const item = (await list(transport)).find((entry) => entry.displayName === "Morning summary");
      if (item === undefined) throw new Error("Morning summary is missing.");
      return item;
    };
    const send = async (command: object, version?: number) => {
      const item = await read();
      return changeMobileAutomation(transport, {
        automationId: item.id,
        expectedVersion: version ?? item.version,
        ...command,
      } as AutomationClientCommand);
    };
    expect(await send({ kind: "pause-automation" })).toMatchObject({ status: "done" });
    expect(await read()).toMatchObject({ lifecycle: "paused", nextDueAt: null });
    expect(await send({ kind: "resume-automation" }, 1)).toMatchObject({
      status: "refused",
      stale: true,
    });
    expect(await send({ kind: "resume-automation" })).toMatchObject({ status: "done" });
    expect((await read()).nextDueAt).not.toBeNull();
    const run = { kind: "run-now-automation", runNowRequestId: RUN_REQUEST };
    expect(await send(run)).toMatchObject({ status: "done" });
    expect(await send(run)).toEqual({ status: "active-run" });
    expect((await read()).latestRunLifecycle).toBe("running");
  });
});
