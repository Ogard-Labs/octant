import type { AutomationId, AutomationWebhookDeliveryQueryResponse } from "@octant/contracts";
import { render, screen, waitFor, within } from "@testing-library/react";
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
    await userEvent.click(
      await screen.findByRole("button", { name: /^Open delivery: Accepted, / }),
    );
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

  const at = Date.parse("2026-08-17T09:04:00.000Z");
  const format = { locale: "en-GB", timeZone: "UTC" } as const;
  /** One row with this result, and the delivery it opens. */
  function loadOne(
    entry: { readonly outcome?: string; readonly result?: string },
    prompt?: string,
  ) {
    return async (
      automationId: AutomationId,
      deliveryId?: string,
    ): Promise<AutomationWebhookDeliveryQueryResponse> =>
      deliveryId === undefined
        ? {
            kind: "automation-webhook-deliveries",
            automationId,
            deliveries: [{ at, outcome: "accepted", deliveryId: "d-1", ...entry }],
          }
        : {
            kind: "automation-webhook-delivery",
            automationId,
            deliveryId,
            request: { method: "POST", headers: {}, query: {}, body: "{}", bodyCut: false },
            ...(prompt === undefined ? {} : { prompt, promptCut: false }),
          };
  }

  it.each([
    ["waiting", "Waiting to run", "is waiting, so it has started no run yet"],
    ["held", "Held for review", "is held for review, so it has started no run"],
    ["conditions", "Did not meet the conditions", "did not meet the conditions"],
    ["repeated", "Skipped: its key was seen before", "was seen in the seven days before it"],
    ["folded", "Folded into a later one", "was folded into a later one"],
    ["too-old", "Skipped: too old", "was too old when Octant checked"],
    ["before-first-check", "Came before the first check", "came before the first check"],
    ["left-out", "Started no run", "started no run of this automation"],
  ])(
    "says what came of a delivery on its row, and in the opened one (%s)",
    async (result, row, opened) => {
      render(
        <AutomationWebhookDeliveries
          automationId={first}
          format={format}
          load={loadOne({ result })}
        />,
      );
      const button = await screen.findByRole("button", {
        name: `Open delivery: ${row}, 17 Aug 2026, 09:04`,
      });
      expect(button).toHaveTextContent(row);
      await userEvent.click(button);
      const dialog = await screen.findByRole("dialog", { name: "Webhook delivery" });
      expect(dialog).toHaveTextContent(opened);
      // No run received a prompt, so no heading says that one did.
      expect(within(dialog).getByRole("heading", { name: "What came of it" })).toBeVisible();
      expect(dialog).not.toHaveTextContent("Prompt the run received");
    },
  );

  it("shows the prompt of the run a delivery started", async () => {
    render(
      <AutomationWebhookDeliveries
        automationId={first}
        load={loadOne({ result: "started" }, "Review the pull request.")}
      />,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: /^Open delivery: Started a run, / }),
    );
    expect(
      await screen.findByRole("region", { name: "Prompt the run received" }),
    ).toHaveTextContent("Review the pull request.");
  });

  it.each([undefined, "word-of-a-later-host", "toString"])(
    "says only that a delivery was accepted without a result it knows (%s)",
    async (result) => {
      render(
        <AutomationWebhookDeliveries
          automationId={first}
          load={loadOne(result === undefined ? {} : { result })}
        />,
      );
      expect(await screen.findByText("Accepted")).toBeVisible();
      // The automation may still start one: it may not have looked yet, or be folding a burst.
      await userEvent.click(screen.getByRole("button", { name: /^Open delivery: Accepted, / }));
      expect(await screen.findByRole("dialog", { name: "Webhook delivery" })).toHaveTextContent(
        "This delivery has started no run so far.",
      );
    },
  );

  it("says what leaves deliveries out where some were and no row can say why", async () => {
    const reasons =
      "A delivery starts no run when it does not meet the conditions, is too old, has a key seen before or folds into a later one.";
    const refused = async () => Promise.reject(new Error("forbidden"));
    const view = render(
      <AutomationWebhookDeliveries automationId={first} countsLeftOut load={refused} />,
    );
    expect(await screen.findByText("Recent deliveries could not be read.")).toBeVisible();
    expect(screen.getByText(reasons)).toBeVisible();
    // An older host names no result.
    view.rerender(
      <AutomationWebhookDeliveries automationId={first} countsLeftOut load={loadOne({})} />,
    );
    expect(await screen.findByText("Accepted")).toBeVisible();
    expect(screen.getByText(reasons)).toBeVisible();
    view.rerender(
      <AutomationWebhookDeliveries
        automationId={first}
        countsLeftOut
        load={loadOne({ result: "conditions" })}
      />,
    );
    expect(await screen.findByText("Did not meet the conditions")).toBeVisible();
    expect(screen.queryByText(reasons)).toBeNull();
    view.rerender(<AutomationWebhookDeliveries automationId={first} load={loadOne({})} />);
    expect(await screen.findByText("Accepted")).toBeVisible();
    expect(screen.queryByText(reasons)).toBeNull();
  });

  it("claims no earlier run for a delivery that came twice", async () => {
    render(
      <AutomationWebhookDeliveries automationId={first} load={loadOne({ outcome: "duplicate" })} />,
    );
    expect(await screen.findByText("Already received, so it starts nothing")).toBeVisible();
  });

  it("says why a delivery was refused in the words Settings uses", async () => {
    render(
      <AutomationWebhookDeliveries automationId={first} load={loadOne({ outcome: "busy" })} />,
    );
    expect(
      await screen.findByText("Held for later: the automation has not caught up"),
    ).toBeVisible();
  });
});
