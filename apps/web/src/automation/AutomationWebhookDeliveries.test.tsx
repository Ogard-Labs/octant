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
});
