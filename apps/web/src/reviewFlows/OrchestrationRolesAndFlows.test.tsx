import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ReviewFlowsDocument } from "@octant/contracts/review-flows";
import { OrchestrationRolesAndFlows } from "./OrchestrationRolesAndFlows";
import {
  candidate,
  endpointB,
  endpoints,
  exampleFlows,
  flowsClient,
  hostId,
  local,
  router,
  routingClient,
  routingSettings,
  someRoles,
} from "./reviewFlows.test-support";

function agentsClient(creationPosture: "automatic" | "off") {
  let current = {
    creationPosture,
    version: 1 as never,
    updatedAt: "2026-09-05T12:00:00.000Z" as never,
  };
  return {
    current: vi.fn(async () => current),
    update: vi.fn(async (input: { readonly creationPosture: "automatic" | "off" }) => {
      current = { ...current, creationPosture: input.creationPosture };
      return current;
    }),
  };
}

function renderPage(
  input: {
    readonly routing?: ReturnType<typeof routingClient>;
    readonly flows?: ReturnType<typeof flowsClient> | null;
    readonly agents?: ReturnType<typeof agentsClient> | null;
  } = {},
) {
  const routing = input.routing ?? routingClient();
  const flows = input.flows === null ? undefined : (input.flows ?? flowsClient());
  const agents = input.agents === null ? undefined : (input.agents ?? agentsClient("automatic"));
  const { groups, providers } = endpoints([local, router]);
  render(
    <OrchestrationRolesAndFlows
      agentRunSettingsClient={agents}
      focusedSetting={undefined}
      groups={groups}
      hostId={hostId}
      providers={providers}
      reviewFlowsClient={flows}
      routingClient={routing}
    />,
  );
  return { routing, flows, agents };
}

const headings = () =>
  screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
/** A panel and the section inside it share one name; the panel is the outer of the two. */
const panel = async (name: string) => {
  const [outer] = await screen.findAllByRole("region", { name });
  if (outer === undefined) throw new Error(`Missing ${name}.`);
  return outer;
};

describe("Orchestration: model roles, review flows and agents", () => {
  it("puts Review flows after Model roles and before Agents", async () => {
    renderPage();

    expect(await screen.findByRole("group", { name: "Normal" })).toBeVisible();
    await screen.findByRole("switch", { name: "Let threads start agents" });
    const order = headings();
    expect(order.indexOf("Model roles")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("Review flows")).toBeGreaterThan(order.indexOf("Model roles"));
    expect(order.indexOf("Agents")).toBeGreaterThan(order.indexOf("Review flows"));
  });

  it("reads the model roles once for both sections", async () => {
    const { routing } = renderPage();

    await screen.findByRole("group", { name: "Normal" });
    expect(await screen.findByRole("button", { name: "Builder, main" })).toBeVisible();
    expect(routing.routing).toHaveBeenCalledOnce();
  });

  it("shows a role's new model in Model roles once a stage has changed it", async () => {
    const user = userEvent.setup();
    const { routing } = renderPage();

    const normal = await screen.findByRole("group", { name: "Normal" });
    await user.click(within(normal).getByRole("button", { name: /^Diff review:/ }));
    const models = await screen.findByRole("group", { name: "Reviewer models" });
    await user.click(within(models).getByRole("button", { name: "Reviewer, main" }));
    await user.click(await screen.findByRole("option", { name: "Router Vision" }));

    await waitFor(() => expect(routing.updateRouting).toHaveBeenCalledOnce());
    const roles = await panel("Model roles");
    await waitFor(() =>
      expect(within(roles).getByRole("button", { name: "Reviewer, main" })).toHaveTextContent(
        "Router Vision",
      ),
    );
    expect(routing.routing).toHaveBeenCalledOnce();
  });

  it("names the flows in Model roles before a role of the person's own is removed", async () => {
    const user = userEvent.setup();
    const routing = routingClient(
      routingSettings({
        slots: [
          ...someRoles.configuration.slots,
          {
            id: "live-qa" as never,
            label: "Browser checks",
            candidates: [candidate(endpointB, "router-vision")],
          },
        ],
        jobSlots: [],
      }),
    );
    const document: ReviewFlowsDocument = {
      flows: exampleFlows.flows.map((flow) =>
        flow.name === "UI"
          ? {
              ...flow,
              steps: [
                ...flow.steps.slice(0, 2),
                [{ kind: "role-check", name: "Live QA", modelRole: "live-qa" as never }],
              ],
            }
          : flow,
      ),
      otherChecks: [{ name: "Screens", when: "A screen changes.", modelRole: "live-qa" as never }],
    };
    renderPage({ routing, flows: flowsClient(document) });

    await screen.findByRole("group", { name: "UI" });
    await user.click(await screen.findByText("Other roles"));
    await user.click(
      await screen.findByRole("button", { name: "Remove router-vision from Browser checks" }),
    );

    expect(await screen.findByRole("dialog", { name: "Remove Browser checks?" })).toHaveTextContent(
      "This role does checks in UI and Outside the flows.",
    );
    expect(routing.updateRouting).not.toHaveBeenCalled();
  });

  it("says agents are off under Review flows, and no longer once they are turned on", async () => {
    const user = userEvent.setup();
    renderPage({ agents: agentsClient("off") });

    const flows = await panel("Review flows");
    expect(
      await within(flows).findByText("Agents are off, so checks by a role do not run."),
    ).toBeVisible();

    await user.click(within(flows).getByRole("button", { name: "Open Agents" }));
    const agents = screen.getByRole("switch", { name: "Let threads start agents" });
    expect(agents).toHaveFocus();

    await user.keyboard(" ");
    await waitFor(() => expect(agents).toBeChecked());
    await waitFor(() =>
      expect(
        within(flows).queryByText("Agents are off, so checks by a role do not run."),
      ).toBeNull(),
    );
  });

  it("shows no alert about agents where the page has no agents setting", async () => {
    renderPage({ agents: null });

    await screen.findByRole("group", { name: "Normal" });
    expect(screen.queryByText("Agents are off, so checks by a role do not run.")).toBeNull();
    expect(screen.queryByRole("switch", { name: "Let threads start agents" })).toBeNull();
  });

  it("leaves Review flows out where the page cannot read this computer's flows", async () => {
    renderPage({ flows: null });

    expect(await screen.findByRole("button", { name: "Builder, main" })).toBeVisible();
    await screen.findByRole("switch", { name: "Let threads start agents" });
    expect(headings()).not.toContain("Review flows");
  });
});
