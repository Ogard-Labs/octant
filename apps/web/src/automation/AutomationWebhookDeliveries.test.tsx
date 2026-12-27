import type { AutomationId, AutomationWebhookDeliveryQueryResponse } from "@octant/contracts";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { AutomationWebhookDeliveries } from "./AutomationWebhookDeliveries";

const first = "first-routine" as AutomationId;
const second = "second-routine" as AutomationId;

describe("a webhook routine's recent deliveries", () => {
  it("shows nothing of the previous routine once another routine is shown", async () => {
    const answers = new Map<string, (answer: AutomationWebhookDeliveryQueryResponse) => void>();
    const load = (automationId: AutomationId, deliveryId?: string) =>
      new Promise<AutomationWebhookDeliveryQueryResponse>((resolve) => {
        answers.set(`${String(automationId)}|${deliveryId ?? ""}`, resolve);
      });
    const { rerender } = render(<AutomationWebhookDeliveries automationId={first} load={load} />);
    await waitFor(() => expect(answers.has("first-routine|")).toBe(true));
    answers.get("first-routine|")?.({
      kind: "automation-webhook-deliveries",
      automationId: first,
      deliveries: [{ at: 0, outcome: "accepted", deliveryId: "d-1" }],
    });
    await userEvent.click(await screen.findByRole("button", { name: "Open delivery d-1" }));
    rerender(<AutomationWebhookDeliveries automationId={second} load={load} />);
    expect(screen.queryByRole("list", { name: "Recent deliveries" })).toBeNull();
    // The first routine's delivery answers late, and still opens nothing.
    answers.get("first-routine|d-1")?.({
      kind: "automation-webhook-delivery",
      automationId: first,
      deliveryId: "d-1",
      request: { method: "POST", headers: {}, query: {}, body: "{}", bodyCut: false },
      promptCut: false,
    });
    await waitFor(() => expect(answers.has("second-routine|")).toBe(true));
    expect(screen.queryByRole("dialog", { name: "Webhook delivery" })).toBeNull();
  });

  it("lists the five newest in the page's own dates, and the rest once asked for", async () => {
    const user = userEvent.setup();
    const load = async (automationId: AutomationId) => ({
      kind: "automation-webhook-deliveries" as const,
      automationId,
      deliveries: Array.from({ length: 7 }, (_, at) => ({
        at: Date.parse("2026-08-17T09:04:00.000Z") - at * 60_000,
        outcome: "accepted" as const,
      })),
    });
    render(
      <AutomationWebhookDeliveries
        automationId={first}
        format={{ locale: "en-GB", timeZone: "UTC" }}
        load={load}
      />,
    );
    expect(await screen.findAllByRole("listitem")).toHaveLength(5);
    expect(screen.getByText("17 Aug 2026, 09:04")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Show all 7" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(7);
    expect(screen.queryByRole("button", { name: /Show all/ })).toBeNull();
  });

  it("says the deliveries could not be read when the automation client's chunk fails to load, and loads them for the next routine", async () => {
    // The delivery log's schemas load with the lazy automation client, so a
    // failed chunk reaches this view as the load's rejection.
    let chunkLoads = false;
    const load = async (automationId: AutomationId) => {
      if (!chunkLoads)
        throw new TypeError("Failed to fetch dynamically imported module: automationClient.js");
      return {
        kind: "automation-webhook-deliveries" as const,
        automationId,
        deliveries: [],
      };
    };
    const { rerender } = render(<AutomationWebhookDeliveries automationId={first} load={load} />);
    expect(await screen.findByText("Recent deliveries could not be read.")).toBeVisible();
    chunkLoads = true;
    rerender(<AutomationWebhookDeliveries automationId={second} load={load} />);
    expect(await screen.findByText("No deliveries yet.")).toBeVisible();
  });
});
