import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ReviewFlowsDocument, ReviewFlowsView } from "@octant/contracts/review-flows";
import type { ProviderController } from "../providers/useProviderController";
import { EXAMPLE_REVIEW_FLOWS } from "../reviewFlows/reviewFlowEdits";
import { RemoteOrchestrationSettings } from "./RemoteHostParitySections";
import type { RemoteProductPort } from "./remoteProductClients";

const now = "2026-09-05T12:00:00.000Z";

const providerController = {
  instances: [],
  observedByInstance: new Map(),
  defaults: {},
  verifyModelTools: vi.fn(),
} as unknown as ProviderController;

/** The selected computer, answering over the session as its own routes do. */
function pairedComputer() {
  let flows: ReviewFlowsView = {
    kind: "review-flows",
    document: { flows: EXAMPLE_REVIEW_FLOWS, otherChecks: [] },
    version: 3,
    canChange: true,
  };
  const requests: Array<{ readonly method: string; readonly path: string }> = [];
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    const method = init?.method ?? "GET";
    requests.push({ method, path });
    if (path === "/api/review-flows") {
      if (method === "PUT") {
        const command = JSON.parse(String(init?.body)) as {
          readonly document: ReviewFlowsDocument;
        };
        flows = { ...flows, document: command.document, version: flows.version + 1 };
      }
      return json(flows);
    }
    if (path === "/api/native-harness/routing") {
      return json({
        settings: { configuration: { slots: [], jobSlots: [] }, version: 1, updatedAt: now },
      });
    }
    if (path === "/api/agent-run-settings") {
      return json({ settings: { creationPosture: "automatic", version: 1, updatedAt: now } });
    }
    return new Response("{}", { status: 404 });
  });
  const port = {
    baseUrl: "http://127.0.0.1",
    fetch,
    windowCapability: "",
  } as unknown as RemoteProductPort;
  return { port, requests, saved: () => flows.document };
}

describe("a paired computer's Orchestration", () => {
  it("reads and saves that computer's review flows over its session", async () => {
    const user = userEvent.setup();
    const computer = pairedComputer();
    render(
      <RemoteOrchestrationSettings
        onOpenProviders={vi.fn()}
        port={computer.port}
        providerController={providerController}
      />,
    );

    const security = await screen.findByRole("group", { name: "Security" });
    expect(computer.requests).toContainEqual({ method: "GET", path: "/api/review-flows" });
    expect(
      screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent),
    ).toEqual(expect.arrayContaining(["Model roles", "Review flows", "Agents"]));

    await user.click(within(security).getByRole("button", { name: "More actions for Security" }));
    await user.click(await screen.findByRole("menuitem", { name: "Make default" }));

    await waitFor(() =>
      expect(computer.requests).toContainEqual({ method: "PUT", path: "/api/review-flows" }),
    );
    expect(computer.saved().flows.map((flow) => flow.default)).toEqual([
      undefined,
      undefined,
      true,
      undefined,
    ]);
  });
});
