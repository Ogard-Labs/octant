import { useEffect } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Schema } from "effect";
import { AutomationFileSourceSummary } from "@octant/contracts";
import { createAutomationClient } from "@octant/client-runtime";
import { AutomationFileSourceStatus } from "./AutomationFileSourceStatus";
import {
  useAutomationCenterController,
  type AutomationCenterController,
} from "./useAutomationCenterController";
import {
  automationDefinitionFixture,
  automationSummaryFixture,
} from "@octant/domain/automation-fixtures";

const definition = automationDefinitionFixture({
  trigger: {
    kind: "file-arrival",
    directory: "Inbox",
    includeExtensions: ["txt"],
    excludeDirectories: [],
    settleSeconds: 2,
    automaticStartLimit: 8,
  },
  nextDueAt: null,
});
const held = Schema.decodeUnknownSync(AutomationFileSourceSummary)({
  phase: "held",
  observationRevision: 1,
  remainingStarts: 7,
  coverageGap: false,
  heldFiles: ["invoice.txt"],
  heldDigest: "b".repeat(64),
  reviewDigest: "b".repeat(64),
  sourceIdentity: "a".repeat(64),
});
afterEach(() => {
  vi.useRealTimers();
});

describe("file input status and person review", () => {
  it("does not infer a ready watcher from saved setup", () => {
    render(
      <AutomationFileSourceStatus
        automation={definition}
        source={{ ...held, phase: "arming", heldFiles: [] }}
        execute={async () => ({ kind: "automation-resumed", automation: definition })}
        refresh={() => undefined}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Noting what is there");
    expect(
      screen.queryByRole("button", { name: "Review and turn on again" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refresh file input status" })).toBeEnabled();
  });
  it("says that a resumed automation's folder still cannot be read", () => {
    render(
      <AutomationFileSourceStatus
        automation={definition}
        source={{ ...held, phase: "arming", reason: "source-limit", heldFiles: [] }}
        execute={async () => ({ kind: "automation-resumed", automation: definition })}
        refresh={() => undefined}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("Input unavailable");
    // What is wrong stands above the facts, not among them.
    expect(
      screen.getByText(/too large to watch\. Choose a smaller one or fewer file types/),
    ).toBeVisible();
    expect(screen.getByRole("region", { name: "File input" })).not.toHaveTextContent(
      "Choose a smaller",
    );
  });
  it("raises or clears the routine's activity history with the exact version it shows", async () => {
    const execute = vi.fn<AutomationCenterController["execute"]>(async () => ({
      kind: "automation-updated",
      automation: definition,
    }));
    render(
      <AutomationFileSourceStatus
        automation={definition}
        source={{
          ...held,
          phase: "needs-rearm",
          reason: "activity-history-limit",
          heldFiles: [],
          activityWindowRuns: 64,
          activityWindowLimit: 64,
        }}
        execute={execute}
        refresh={() => undefined}
      />,
    );
    expect(screen.getByText(/Holds 64 of 64 runs/)).toBeVisible();
    const raise = screen.getByRole("button", { name: "Raise limit" });
    expect(raise).toBeDisabled();
    const limit = screen.getByLabelText(/Runs to hold/);
    await userEvent.clear(limit);
    await userEvent.type(limit, "256");
    await userEvent.click(raise);
    expect(execute).toHaveBeenLastCalledWith(
      {
        kind: "change-file-automation-activity-window",
        automationId: definition.id,
        expectedVersion: definition.version,
        change: { kind: "raise", activityWindowLimit: 256 },
      },
      "Activity history raised.",
    );
    await userEvent.click(screen.getByRole("button", { name: "Clear history" }));
    expect(execute).toHaveBeenLastCalledWith(
      expect.objectContaining({ change: { kind: "clear" } }),
      "Activity history cleared.",
    );
  });
  it("says a paused automation is paused, and offers the review of what waits once it is on", () => {
    const page = (automation: typeof definition, source: AutomationFileSourceSummary) => (
      <AutomationFileSourceStatus
        automation={automation}
        source={source}
        execute={async () => ({ kind: "automation-resumed", automation: definition })}
        refresh={() => undefined}
      />
    );
    const paused = { ...definition, lifecycle: "paused" as const };
    const view = render(
      page(paused, { ...held, phase: "paused", reason: "input-changed-while-running" }),
    );
    expect(screen.getByRole("status")).toHaveTextContent("Paused");
    expect(view.container).not.toHaveTextContent("your review");
    expect(
      screen.queryByRole("button", { name: "Review and turn on again" }),
    ).not.toBeInTheDocument();
    expect(view.container).toHaveTextContent(
      "Octant looks at the folder again when you resume the automation.",
    );
    // Work that went on when it was paused is nothing to finish now.
    view.rerender(page(paused, { ...held, phase: "paused", reason: "known-activity" }));
    expect(view.container).not.toHaveTextContent("Finish or stop it");
    view.rerender(page(definition, { ...held, reason: "input-changed-while-running" }));
    expect(screen.getByRole("status")).toHaveTextContent("Input held for review");
    expect(screen.getByRole("button", { name: "Review and turn on again" })).toBeEnabled();
    // Work that still goes on once it is on does have to finish.
    view.rerender(page(definition, { ...held, reason: "known-activity" }));
    expect(view.container).toHaveTextContent(
      "Work in the Project may still be writing files. Finish or stop it, then refresh.",
    );
    expect(view.container).toHaveTextContent(
      "Files that changed while the automation or its Project was busy. Run now starts a separate thread, and they still wait.",
    );
  });
  it.each([
    [
      "with runs left",
      { phase: "watching" as const, heldDigest: undefined },
      "It then watches again after one quiet check, and files that came meanwhile wait for your review.",
    ],
    ["with held files", { phase: "held" as const }, "It still waits for your review."],
    [
      "with an edit behind a full history",
      { phase: "needs-rearm" as const, reason: "activity-history-limit" as const },
      "It still waits for your review.",
    ],
    [
      "out of runs",
      {
        phase: "needs-rearm" as const,
        reason: "automatic-start-limit" as const,
        remainingStarts: 0,
        heldDigest: undefined,
      },
      "It still waits for your review.",
    ],
  ])("says what a cleared history leads to %s", (_state, change, words) => {
    render(
      <AutomationFileSourceStatus
        automation={definition}
        source={{ ...held, heldFiles: [], ...change } as AutomationFileSourceSummary}
        execute={async () => ({ kind: "automation-resumed", automation: definition })}
        refresh={() => undefined}
      />,
    );
    const notes = screen.getByRole("region", { name: "Activity history" });
    expect(notes).toHaveTextContent("Clear only once");
    expect(notes).toHaveTextContent(words);
    if (!words.startsWith("It then watches")) expect(notes).not.toHaveTextContent("then watches");
  });
  it("shows the held names and finite allowance before an exact explicit choice, with keyboard close", async () => {
    const execute = vi.fn<AutomationCenterController["execute"]>(async () => ({
      kind: "automation-resumed",
      automation: definition,
    }));
    render(
      <AutomationFileSourceStatus
        automation={definition}
        source={held}
        execute={execute}
        refresh={() => undefined}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Review and turn on again" }));
    const dialog = screen.getByRole("dialog", { name: "Review file input" });
    expect(dialog).toHaveTextContent("invoice.txt");
    expect(dialog).toHaveTextContent("1 changed file that still exists:");
    expect(dialog).toHaveTextContent(
      "These changes may come from outside or from the automation itself. Octant cannot tell which program wrote them.",
    );
    expect(dialog).toHaveTextContent(
      "Run once starts one new thread with these settings. Skip only notes what is there now and starts nothing. Either way its count of runs starts again, up to 8.",
    );
    await waitFor(() => expect(screen.getByRole("button", { name: "Close review" })).toHaveFocus());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(execute).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Review and turn on again" }));
    await userEvent.click(screen.getByRole("button", { name: "Skip these changes and turn on" }));
    expect(execute).toHaveBeenCalledWith(
      {
        kind: "rearm-file-automation",
        automationId: definition.id,
        expectedVersion: definition.version,
        sourceIdentity: held.sourceIdentity,
        observationRevision: 1,
        batchDigest: held.reviewDigest,
        disposition: "skip",
      },
      "The files were skipped and the automation is on again.",
    );
    // That one run may have been its last, so the notice does not call it on.
    await userEvent.click(await screen.findByRole("button", { name: "Review and turn on again" }));
    await userEvent.click(screen.getByRole("button", { name: "Run once and turn on" }));
    expect(execute).toHaveBeenLastCalledWith(
      expect.objectContaining({ disposition: "run-once" }),
      "The files started one run.",
    );
  });
  it("does not reuse a displayed choice after the host observation changes", async () => {
    const execute = vi.fn<AutomationCenterController["execute"]>(async () => ({
      kind: "automation-resumed",
      automation: definition,
    }));
    const refresh = vi.fn();
    const view = render(
      <AutomationFileSourceStatus
        automation={definition}
        source={held}
        execute={execute}
        refresh={refresh}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Review and turn on again" }));
    view.rerender(
      <AutomationFileSourceStatus
        automation={definition}
        source={{ ...held, observationRevision: 2, reviewDigest: "c".repeat(64) }}
        execute={execute}
        refresh={refresh}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("input review changed");
    expect(screen.queryByRole("button", { name: "Run once and turn on" })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Refresh details and history" }));
    expect(refresh).toHaveBeenCalledOnce();
    expect(execute).not.toHaveBeenCalled();
  });
  it("uses the actual client deadline for an uncooperative lost Skip reply and ignores a late success", async () => {
    let release: ((response: Response) => void) | undefined;
    let mutations = 0;
    const fetchPort = new Proxy(globalThis.fetch, {
      apply: (_target, _receiver, args) => {
        const path = new URL(String(args[0])).pathname;
        if (path.endsWith("/commands")) {
          mutations += 1;
          return new Promise<Response>((resolve) => {
            release = resolve;
          });
        }
        const payload = path.endsWith("/list")
          ? {
              kind: "automation-list",
              items: [
                automationSummaryFixture({
                  trigger: definition.trigger,
                  nextDueAt: null,
                  fileSource: held,
                }),
              ],
            }
          : { kind: "automation-detail", automation: definition, runs: [], fileSource: held };
        return Promise.resolve(new Response(JSON.stringify(payload)));
      },
    });
    const client = createAutomationClient({
      baseUrl: "http://127.0.0.1:4310",
      fetch: fetchPort,
      windowCapability: "fixture-capability",
    });
    function ActualControl() {
      const controller = useAutomationCenterController({ client });
      const select = controller.select;
      useEffect(() => select(definition.id, { fileSourceReview: true }), [select]);
      return controller.detail.status === "ready" ? (
        <AutomationFileSourceStatus
          automation={controller.detail.automation}
          source={controller.detail.fileSource}
          execute={controller.execute}
          refresh={controller.retryDetail}
        />
      ) : (
        <p>Reading input status</p>
      );
    }
    render(<ActualControl />);
    await userEvent.click(await screen.findByRole("button", { name: "Review and turn on again" }));
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole("button", { name: "Skip these changes and turn on" }));
    expect(screen.getByRole("button", { name: "Run once and turn on" })).toBeDisabled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_001);
    });
    expect(screen.getByRole("alert")).toHaveTextContent("has not confirmed");
    expect(screen.getByRole("dialog")).toHaveTextContent("invoice.txt");
    expect(screen.getByRole("button", { name: "Refresh details and history" })).toBeEnabled();
    expect(mutations).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: "Close review" }));
    fireEvent.click(screen.getByRole("button", { name: "Review and turn on again" }));
    expect(screen.getByRole("button", { name: "Refresh details and history" })).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: "Skip these changes and turn on" }),
    ).not.toBeInTheDocument();
    expect(mutations).toBe(1);
    await act(async () => {
      release?.(
        new Response(JSON.stringify({ kind: "automation-resumed", automation: definition })),
      );
      await Promise.resolve();
    });
    expect(screen.getByRole("button", { name: "Refresh details and history" })).toBeEnabled();
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(mutations).toBe(1);
  });
});
