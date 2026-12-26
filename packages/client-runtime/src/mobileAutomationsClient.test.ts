import {
  automationDefinitionFixture,
  automationSummaryFixture,
} from "@octant/domain/automation-fixtures";
import { describe, expect, it } from "vitest";
import type { AutomationClientCommand } from "./automationClient";
import {
  changeMobileAutomation,
  listMobileAutomations,
  readMobileAutomation,
  readMobileAutomationCatalog,
} from "./mobileAutomationsClient";
import type { MobileRemoteTransport } from "./mobileInboxClient";

type Request = { readonly method: string; readonly path: string; readonly query?: string };

function transportOf(answer: (request: Request) => Response) {
  const requests: Request[] = [];
  const transport: MobileRemoteTransport = {
    hostId: "host-1",
    authenticatedFetch: (async (request: Request) => {
      requests.push(request);
      return answer(request);
    }) as MobileRemoteTransport["authenticatedFetch"],
  };
  return { transport, requests };
}

const automation = automationDefinitionFixture();
const pause = {
  kind: "pause-automation",
  automationId: automation.id,
  expectedVersion: automation.version,
} as AutomationClientCommand;

describe("a computer's automations over a paired session", () => {
  it("reads every page of the list", async () => {
    const { transport, requests } = transportOf((request) =>
      Response.json({
        kind: "automation-list",
        items: [automationSummaryFixture()],
        ...(request.query?.includes("cursor=") === true ? {} : { nextCursor: "page-2" }),
      }),
    );
    expect(await listMobileAutomations(transport)).toMatchObject({
      status: "loaded",
      value: { items: [{ displayName: "Weekly summary" }, {}], truncated: false },
    });
    expect(requests.map((request) => request.path)).toEqual([
      "/api/automations/list",
      "/api/automations/list",
    ]);
  });

  it.each([
    [401, { status: "refused" }],
    [403, { status: "refused" }],
    [404, { status: "outdated" }],
    [500, { status: "failed", reason: "unavailable" }],
  ])("reads a %i for the list as its own answer", async (status, expected) => {
    const { transport } = transportOf(() => new Response("{}", { status }));
    expect(await listMobileAutomations(transport)).toEqual(expected);
  });

  it("does not call a record the computer could not rebuild an empty list", async () => {
    const { transport } = transportOf(() =>
      Response.json({ kind: "automation-list", items: [], historyUnavailable: true }),
    );
    expect(await listMobileAutomations(transport)).toEqual({ status: "failed", reason: "history" });
  });

  it("says one automation is gone rather than that the computer is old", async () => {
    const { transport } = transportOf(() => new Response("{}", { status: 404 }));
    expect(await readMobileAutomation(transport, String(automation.id))).toEqual({
      status: "gone",
    });
  });

  it("carries a change, and each way the computer may answer it", async () => {
    const answered = (body: unknown, status = 200) =>
      changeMobileAutomation(transportOf(() => Response.json(body, { status })).transport, pause);
    expect(
      await answered({
        kind: "automation-paused",
        automation: { ...automation, lifecycle: "paused", nextDueAt: null },
      }),
    ).toMatchObject({ status: "done" });
    const refusal = { kind: "automation-command-failed", message: "Not from this device." };
    expect(await answered({ ...refusal, reason: "unauthorized" })).toEqual({
      status: "refused",
      message: "Not from this device.",
      stale: false,
    });
    expect(await answered({ ...refusal, reason: "stale-version" })).toMatchObject({ stale: true });
    expect(
      await answered({
        kind: "automation-run-active-conflict",
        automationId: automation.id,
        runId: "aa000000-0000-4000-8000-000000000010",
        lifecycle: "running",
      }),
    ).toEqual({ status: "active-run" });
    expect(await answered({}, 403)).toEqual({ status: "not-allowed" });
    expect(await answered({}, 502)).toEqual({ status: "unconfirmed" });
  });

  it("reports the computer's refusal instead of an empty form", async () => {
    const { transport } = transportOf(() => new Response("{}", { status: 403 }));
    const read = await readMobileAutomationCatalog(transport, {
      hostLabel: "Studio",
      actorId: "aa000000-0000-4000-8000-0000000000b0",
    });
    expect(read).toEqual({ status: "refused" });
  });
});
