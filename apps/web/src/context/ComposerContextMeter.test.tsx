import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ProviderUsageLimitsClient } from "@octant/client-runtime/provider-usage-limits-client";
import {
  decodeProviderInstanceId,
  decodeProviderUsageLimitsSnapshot,
  type ProviderInstance,
  type ProviderInstanceId,
} from "@octant/contracts";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ContextEntryId } from "@octant/contracts/context";
import { decodeProviderModelId } from "@octant/contracts/providers";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { ThreadUsageClientProvider } from "../usage/threadUsageClient";
import { ComposerContextMeter } from "./ComposerContextMeter";
import { ComposerContextMeterShortcut } from "./composerContextMeterReading";
import {
  ComposerContextMeterGate,
  ComposerContextMeterProvider,
  useComposerContextMeterScope,
  type ComposerContextUsageFallback,
} from "./composerContextMeterScope";
import { compactionStateFixture, contextFixture } from "./contextFixtures";
import type { SessionCompactionController } from "./useSessionCompaction";
import { ThreadComposer } from "../composer/ThreadComposer";
import { accountUsageLines, usageWindowLines } from "../usage/accountUsage";
import { PlanUsageProvider } from "../usage/PlanUsageContext";
import { useComposerReturnCompaction } from "./returnCompaction";
import type { ContextControllerStatus } from "./useContextController";
import type {
  ContextCompactionState,
  ContextInspectorSnapshot,
} from "@octant/contracts/context-rpc";

function Harness(props: {
  readonly children?: ReactNode;
  readonly inspect?: () => void;
  readonly onRebuild?: () => void;
  readonly onSetExcluded?: (entryId: ContextEntryId, excluded: boolean) => void;
  readonly onSetPinned?: (entryId: ContextEntryId, pinned: boolean) => void;
  readonly snapshot?: ContextInspectorSnapshot;
  readonly status?: ContextControllerStatus;
  readonly subjectKey?: string;
  readonly visible?: boolean;
}) {
  const inspect = props.inspect ?? vi.fn();
  return (
    <ComposerContextMeterProvider
      {...(props.onRebuild === undefined ? {} : { onRebuild: props.onRebuild })}
      {...(props.onSetExcluded === undefined ? {} : { onSetExcluded: props.onSetExcluded })}
      {...(props.onSetPinned === undefined ? {} : { onSetPinned: props.onSetPinned })}
      snapshot={props.snapshot ?? contextFixture()}
      status={props.status ?? "ready"}
      subjectKey={props.subjectKey ?? "thread.text:a"}
    >
      <ComposerContextMeterGate enabled={props.visible ?? true}>
        <div>
          <ComposerContextMeter />
          <ShortcutTrigger />
          <button onClick={inspect} type="button">
            Unrelated
          </button>
          {props.children}
        </div>
      </ComposerContextMeterGate>
    </ComposerContextMeterProvider>
  );
}

/** One account's plan as the window holds it, and the lines the account menu draws from it. */
function sharedPlan(account: ProviderInstanceId, week: "allowed" | "exhausted" = "allowed") {
  const observedAt = "2026-12-26T11:59:00.000Z";
  const snapshot = decodeProviderUsageLimitsSnapshot({
    version: 1,
    refreshedAt: observedAt,
    entries: [
      {
        providerInstanceId: account,
        status: "available",
        source: "provider-runtime",
        observedAt,
        limits: {
          providerInstanceId: account,
          scope: "account",
          requests: { status: "unavailable" },
          tokens: { status: "unavailable" },
          concurrency: { status: "unavailable" },
          retry: { status: "inactive" },
          quota: "available",
          source: "observed-evidence",
          confidence: "high",
          updatedAt: observedAt,
          rateLimitWindows: [
            {
              window: "seven_day",
              status: week,
              utilization: week === "exhausted" ? 1 : 0.18,
              resetsAt: "2027-01-01T22:00:00.000Z",
              observedAt,
            },
          ],
        },
      },
    ],
  });
  const instance = { id: account, displayName: "Claude Max" } as ProviderInstance;
  return {
    client: { list: async () => snapshot } as unknown as ProviderUsageLimitsClient,
    lines: accountUsageLines(snapshot.entries, Date.parse("2026-12-26T12:00:00.000Z"), [
      instance,
    ]).flatMap(usageWindowLines),
  };
}

function ShortcutTrigger() {
  const { requestOpen } = useComposerContextMeterScope();
  return (
    <button onClick={requestOpen} type="button">
      Shortcut
    </button>
  );
}

describe("ComposerContextMeter", () => {
  it("keeps prices out of the thread name, context breakdown and inspector", async () => {
    const user = userEvent.setup();
    const base = contextFixture();
    const snapshot = {
      ...base,
      displayLabel: "Budget $95.67",
      modelLimits: { ...base.modelLimits, modelId: decodeProviderModelId("Plan USD\n82.19") },
    };
    const meter = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <Harness snapshot={snapshot} />
      </SettingsDisplayMaskContext>
    );
    const { rerender } = render(meter(false));
    const ring = screen.getByRole("button", { name: /Budget \$95\.67/ });
    rerender(meter(true));
    expect(ring).toHaveAccessibleName(/Budget ••••/);
    await user.click(ring);
    await user.click(screen.getByRole("button", { name: "Context breakdown" }));
    expect(document.body.innerHTML).not.toMatch(/95\.67|82\.19/);
    await user.click(screen.getByRole("button", { name: "Inspect context" }));
    const inspector = await screen.findByRole("dialog", { name: "Context inspector" });
    expect(inspector).not.toHaveTextContent(/95\.67|82\.19/);
    rerender(meter(false));
    expect(inspector).toHaveTextContent("Budget $95.67");
  });

  it("masks prices in free-form provider window names and scopes", async () => {
    const user = userEvent.setup();
    const meter = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <ComposerContextMeterProvider
          status="not-planned"
          fallback={{
            limits: [
              { window: "Plan $31.24:budget_$24.50", status: "warning", utilization: 0.91 },
              { window: "other:five_hour", status: "allowed", utilization: 0.1 },
            ],
          }}
        >
          <ComposerContextMeterGate enabled>
            <ComposerContextMeter />
          </ComposerContextMeterGate>
        </ComposerContextMeterProvider>
      </SettingsDisplayMaskContext>
    );
    const { rerender } = render(meter(false));
    await user.click(screen.getByRole("button", { name: /24\.50/ }));
    const popover = screen.getByRole("dialog");
    expect(popover).toHaveTextContent("Plan $31.24");
    rerender(meter(true));
    expect(document.body.innerHTML).not.toMatch(/24\.50|31\.24/);
    expect(popover).toHaveTextContent("9%");
  });

  it("says a runtime that reports no usage will never show a context window", async () => {
    const user = userEvent.setup();
    render(
      <ComposerContextMeterProvider
        fallback={{ limits: [] }}
        status="not-planned"
        subjectKey="thread.checkout:acp"
        usageReporting="not-reported"
      >
        <ComposerContextMeterGate enabled>
          <ComposerContextMeter />
          <ShortcutTrigger />
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>,
    );
    // Nothing is known, so no ring stands in the row; the shortcut still opens it.
    expect(document.querySelector(".composer-context-meter")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Shortcut" }));
    expect(screen.getByRole("button", { name: /Usage not reported/, hidden: true })).toBeVisible();
    const popover = screen.getByRole("dialog", { name: "Context and usage" });
    expect(popover).toHaveTextContent(
      "This provider reports no usage, so there is no context meter.",
    );
    expect(popover).not.toHaveTextContent("No usage has been reported for this thread.");
  });

  it("says a folder thread's runtime reports no usage where its planned context names no window", async () => {
    // Octant plans every folder and folderless turn, so an ACP agent's folder thread has
    // a snapshot with its own estimate but no usage report and no window.
    const { latestUsage: _unreported, ...planned } = contextFixture();
    const user = userEvent.setup();
    render(
      <ComposerContextMeterProvider
        snapshot={{
          ...planned,
          modelLimits: {
            ...planned.modelLimits,
            contextWindow: 4_096,
            source: "conservative-fallback",
            confidence: "low",
          },
        }}
        status="ready"
        subjectKey="thread.folder:acp"
        usageReporting="not-reported"
      >
        <ComposerContextMeterGate enabled>
          <ComposerContextMeter />
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>,
    );
    await user.click(screen.getByRole("button", { name: /Show context usage/i }));
    const popover = screen.getByRole("dialog", { name: "Context used" });
    expect(popover).toHaveTextContent(
      "This provider reports no usage, so there is no context meter.",
    );
    expect(popover).not.toHaveTextContent("No model has reported a context size");
  });

  it.each([undefined, 0])(
    "distinguishes absent usage from a reported zero (%s)",
    async (tokens) => {
      const user = userEvent.setup();
      render(
        <ComposerContextMeterProvider
          fallback={{
            ...(tokens === undefined ? {} : { inputTokens: tokens, outputTokens: tokens }),
            limits: [{ window: "five_hour", status: "warning", utilization: 0.91 }],
          }}
          status="not-planned"
          subjectKey="thread.checkout:unused"
        >
          <ComposerContextMeterGate enabled>
            <ComposerContextMeter />
          </ComposerContextMeterGate>
        </ComposerContextMeterProvider>,
      );
      await user.click(
        screen.getByRole("button", {
          name: tokens === undefined ? /Usage not reported/ : /Provider reported usage/,
        }),
      );
      const popover = screen.getByRole("dialog", { name: "Context and usage" });
      expect(popover).toHaveTextContent("5 hours9% left");
      if (tokens === undefined) {
        expect(popover).toHaveTextContent("No usage has been reported for this thread.");
      } else {
        expect(popover).not.toHaveTextContent("No usage has been reported for this thread.");
      }
    },
  );

  it("shows a circular used-versus-available meter with an accessible text label", () => {
    render(<Harness />);
    const button = screen.getByRole("button", { name: /Show context usage for Fixture thread/i });
    expect(button).toBeVisible();
    expect(button).toHaveAccessibleName(/104 \/ 1K \(10%\)/);
    expect(button).toHaveAccessibleName(/Next turn: Healthy/);
    expect(button.querySelector(".composer-context-meter__ring")).not.toBeNull();
    // The arc is measured on a path length of 100, so its dash is the share.
    expect(button.querySelector(".composer-context-meter__used")).toHaveAttribute(
      "stroke-dasharray",
      "10.4 100",
    );
    expect(document.querySelector(".composer-context-meter")).not.toHaveAttribute("data-fill");
    expect(
      screen.getByText(/Fixture thread\. Last sent 104 \/ 1K \(10%\)\. Provider reported\./),
    ).toBeInTheDocument();
  });

  it("shows the fill without a fraction, share, or full ring when no window was named", async () => {
    const fixture = contextFixture();
    if (fixture.latestUsage === undefined) throw new Error("Fixture has no usage");
    const user = userEvent.setup();
    render(
      <Harness
        snapshot={{
          ...fixture,
          modelLimits: {
            ...fixture.modelLimits,
            contextWindow: 4_096,
            source: "conservative-fallback",
            confidence: "low",
          },
          latestUsage: { ...fixture.latestUsage, actualInputTokens: 34_300, contextTokens: 34_300 },
        }}
      />,
    );
    const button = screen.getByRole("button", { name: /Show context usage/i });
    expect(button).toHaveAccessibleName(/34\.3K used, context window maximum unavailable/);
    expect(button).not.toHaveAccessibleName(/4\.1K|%\)/);
    // An empty ring says nothing about a window; a red one would say it is full.
    expect(button.querySelector(".composer-context-meter__used")).toBeNull();
    expect(document.querySelector(".composer-context-meter")).not.toHaveAttribute("data-fill");

    await user.click(button);
    const popover = screen.getByRole("dialog", { name: "Context used" });
    expect(popover).toHaveTextContent("Context used34.3K");
    expect(popover).toHaveTextContent("nothing to show");
    expect(popover).not.toHaveTextContent("4.1K");
    expect(within(popover).queryByRole("meter", { name: /Context window/ })).toBeNull();
  });

  it("shows only the figure while no window size or account reading has arrived", async () => {
    const fixture = contextFixture();
    if (fixture.latestUsage === undefined) throw new Error("Fixture has no usage");
    const user = userEvent.setup();
    render(
      <Harness
        snapshot={{
          ...fixture,
          modelLimits: {
            ...fixture.modelLimits,
            contextWindow: 4_096,
            source: "conservative-fallback",
            confidence: "low",
          },
          latestUsage: { ...fixture.latestUsage, actualInputTokens: 34_300, contextTokens: 34_300 },
          serviceLimits: {
            ...fixture.serviceLimits,
            requests: { status: "unavailable" },
            tokens: { status: "unavailable" },
            concurrency: { status: "unavailable" },
            rateLimitWindows: [],
            quota: "unavailable",
          },
        }}
      />,
    );
    await user.click(screen.getByRole("button", { name: /Show context usage/i }));
    const popover = screen.getByRole("dialog", { name: "Context used" });
    expect(popover).toHaveTextContent("Context used34.3K");
    expect(popover).not.toHaveTextContent("nothing to show");
    expect(within(popover).queryByRole("region", { name: "Provider account limits" })).toBeNull();
    expect(within(popover).getByRole("button", { name: "Inspect context" })).toBeEnabled();
  });

  it("summarizes missing account readings once and keeps inspection available", async () => {
    const user = userEvent.setup();
    const fixture = contextFixture();
    render(
      <Harness
        snapshot={{
          ...fixture,
          serviceLimits: {
            ...fixture.serviceLimits,
            concurrency: { status: "unavailable" },
            quota: "unavailable",
          },
        }}
      />,
    );
    await user.click(screen.getByRole("button", { name: /Show context usage/i }));
    const limits = screen.getByRole("region", { name: "Provider account limits" });
    expect(limits).toHaveTextContent("No account limits reported.");
    expect(limits).not.toHaveTextContent("Concurrent turns");
    expect(screen.getByRole("button", { name: "Inspect context" })).toBeEnabled();
  });

  it("opens the popover from pointer, Enter, and Space without a further inspect call", async () => {
    const inspect = vi.fn();
    const user = userEvent.setup();
    render(<Harness inspect={inspect} />);
    const button = screen.getByRole("button", { name: /Show context usage/i });

    await user.click(button);
    const popover = screen.getByRole("dialog", { name: "Context window" });
    // Used, maximum and percentage are the heading, and free space is one of the
    // meter's own segments. Repeating all four as a separate list above the
    // meter said the same numbers twice before the reader reached the picture.
    expect(popover).toHaveTextContent("Context window104 / 1K (10%)");
    expect(
      within(popover).getByRole("meter", { name: /Context window composition/ }),
    ).toHaveAttribute("aria-valuenow", "10");
    expect(popover).toHaveTextContent("Provider account limits");
    expect(popover).toHaveTextContent("Concurrent turns");
    expect(popover).toHaveTextContent("Requests");
    expect(popover).toHaveTextContent("Tokens");
    expect(popover).toHaveTextContent("Unavailable");
    expect(popover).toHaveTextContent("Quota");
    expect(popover).toHaveTextContent("Unknown");
    expect(inspect).not.toHaveBeenCalled();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Context window" })).not.toBeInTheDocument();
    expect(button).toHaveFocus();

    await user.keyboard("{Enter}");
    expect(screen.getByRole("dialog", { name: "Context window" })).toBeVisible();
    await user.keyboard("{Escape}");

    await user.keyboard(" ");
    expect(screen.getByRole("dialog", { name: "Context window" })).toBeVisible();
    await user.keyboard("{Escape}");

    await user.click(screen.getByRole("button", { name: "Shortcut" }));
    expect(screen.getByRole("dialog", { name: "Context window" })).toBeVisible();
    expect(inspect).not.toHaveBeenCalled();
  });

  it.each(["octant-sheet__popup", "settings-layer"])(
    "opens from its chord only after %s uncovers the workspace",
    async (cover) => {
      render(
        <Harness>
          <ComposerContextMeterShortcut />
        </Harness>,
      );
      const chord = { key: "u", code: "KeyU", ctrlKey: true, shiftKey: true };
      const sheet = document.createElement("div");
      sheet.className = cover;
      document.body.append(sheet);
      try {
        fireEvent.keyDown(window, chord);
        expect(screen.queryByRole("dialog", { name: "Context window" })).toBeNull();
      } finally {
        sheet.remove();
      }

      fireEvent.keyDown(window, chord);
      expect(await screen.findByRole("dialog", { name: "Context window" })).toBeVisible();
    },
  );

  it("says so when a category is unknown and restores focus after Escape", async () => {
    const user = userEvent.setup();
    render(<Harness snapshot={contextFixture({ unknownTokens: true })} />);
    const button = screen.getByRole("button", { name: /plus unknown/i });
    await user.click(button);
    await user.click(screen.getByRole("button", { name: "Context breakdown" }));
    expect(screen.getByRole("dialog", { name: "Context window" })).toHaveTextContent(
      "Octant toolsUnknown",
    );
    expect(screen.getByRole("dialog", { name: "Context window" })).toHaveTextContent(
      "Free spaceUnknown",
    );
    await user.keyboard("{Escape}");
    expect(button).toHaveFocus();
  });

  it("keeps rate limits and reset windows explicit", async () => {
    const user = userEvent.setup();
    render(<Harness snapshot={contextFixture({ health: "rate-limited" })} />);
    await user.click(screen.getByRole("button", { name: /Show context usage/i }));
    const popover = screen.getByRole("dialog", { name: "Context window" });
    expect(popover).toHaveTextContent("Quota");
    expect(popover).toHaveTextContent("Unknown");
    expect(popover).toHaveTextContent("Retry");
    expect(popover).toHaveTextContent("Rate limited until");
    expect(popover).toHaveTextContent("Resets");
  });

  it("closes on an outside pointer press", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: /Show context usage/i }));
    expect(screen.getByRole("dialog", { name: "Context window" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Unrelated" }));
    expect(screen.queryByRole("dialog", { name: "Context window" })).not.toBeInTheDocument();
  });

  it("closes a popover that belonged to the previous pane when the subject changes", async () => {
    const user = userEvent.setup();
    function Switching() {
      const [subjectKey, setSubjectKey] = useState("thread.text:a");
      return (
        <Harness subjectKey={subjectKey}>
          <button onClick={() => setSubjectKey("thread.text:b")} type="button">
            Switch pane
          </button>
        </Harness>
      );
    }
    render(<Switching />);
    await user.click(screen.getByRole("button", { name: /Show context usage/i }));
    expect(screen.getByRole("dialog", { name: "Context window" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Switch pane" }));
    expect(screen.queryByRole("dialog", { name: "Context window" })).not.toBeInTheDocument();
  });

  it("does not render on a composer the active pane does not own", () => {
    render(<Harness visible={false} />);
    expect(screen.queryByRole("button", { name: /context usage/i })).not.toBeInTheDocument();
  });

  describe("in a message box", () => {
    const box = (fallback: ComposerContextUsageFallback) => (
      <ComposerContextMeterProvider fallback={fallback} status="ready" subjectKey="thread.text:a">
        <ComposerContextMeterGate enabled>
          <ThreadComposer
            input={<textarea aria-label="Message" className="composer-input" />}
            presentation="follow-up"
            row={{
              access: <button type="button">Access: Ask first</button>,
              actions: { kind: "send", send: { ariaLabel: "Send", onSend: vi.fn() } },
            }}
          />
          <ShortcutTrigger />
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>
    );
    const holding = (contextTokens: number): ComposerContextUsageFallback => ({
      limits: [],
      contextTokens,
      contextWindow: 200_000,
    });
    const ring = () => screen.queryByRole("button", { name: /context usage/i });

    it("stands from 60% used, and before that waits in the plus menu with its figure", async () => {
      const user = userEvent.setup();
      const { rerender } = render(box(holding(64_000)));
      await user.click(await screen.findByRole("button", { name: "Thread actions" }));
      expect(await screen.findByRole("menuitem", { name: /^Context and usage/ })).toHaveTextContent(
        "32% used, 64K of 200K",
      );
      expect(ring()).toBeNull();
      await user.keyboard("{Escape}");

      rerender(box(holding(120_000)));
      expect(await screen.findByRole("button", { name: /Show context usage/i })).toBeVisible();
      // One way to it at a time.
      expect(screen.queryByRole("button", { name: "Thread actions" })).toBeNull();
    });

    it("opens the same panel from the menu, and gives the keyboard back to the plus as the ring leaves", async () => {
      const user = userEvent.setup();
      render(box(holding(64_000)));
      await user.click(await screen.findByRole("button", { name: "Thread actions" }));
      await user.click(await screen.findByRole("menuitem", { name: /^Context and usage/ }));
      expect(await screen.findByRole("dialog", { name: "Context window" })).toBeVisible();
      expect(ring()).not.toBeNull();
      await user.keyboard("{Escape}");
      await waitFor(() => expect(ring()).toBeNull());
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Thread actions" })).toHaveFocus(),
      );
    });

    it("stands at a limit, whatever the window holds", async () => {
      const limits = [{ window: "five_hour", status: "warning", utilization: 0.9 }] as const;
      render(box({ ...holding(2_000), limits }));
      expect(await screen.findByRole("button", { name: /Show context usage/i })).toBeVisible();
    });
  });

  it("opens the context inspector from the usage popover so pin, exclude, and rebuild stay reachable", async () => {
    const user = userEvent.setup();
    const onRebuild = vi.fn();
    const onSetExcluded = vi.fn();
    const onSetPinned = vi.fn();
    render(
      <Harness onRebuild={onRebuild} onSetExcluded={onSetExcluded} onSetPinned={onSetPinned} />,
    );
    await user.click(screen.getByRole("button", { name: /Show context usage/i }));
    await user.click(screen.getByRole("button", { name: "Inspect context" }));
    expect(screen.queryByRole("dialog", { name: "Context window" })).not.toBeInTheDocument();
    const inspector = await screen.findByRole("dialog", { name: "Context inspector" });
    expect(inspector).toBeVisible();
    await user.click(
      within(inspector).getByRole("button", { name: "Pin Repository search next turn" }),
    );
    expect(onSetPinned).toHaveBeenCalledWith("50000000-0000-4000-8000-000000000002", true);
    await user.click(
      within(inspector).getByRole("button", { name: "Exclude Repository search next turn" }),
    );
    expect(onSetExcluded).toHaveBeenCalledWith("50000000-0000-4000-8000-000000000002", true);
    await user.click(within(inspector).getByRole("button", { name: "Rebuild context plan" }));
    expect(onRebuild).toHaveBeenCalledOnce();
  });

  it("closes the context inspector when the subject changes", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<Harness subjectKey="thread.text:a" />);
    await user.click(screen.getByRole("button", { name: /Show context usage/i }));
    await user.click(screen.getByRole("button", { name: "Inspect context" }));
    expect(await screen.findByRole("dialog", { name: "Context inspector" })).toBeVisible();
    rerender(<Harness subjectKey="thread.text:b" />);
    expect(screen.queryByRole("dialog", { name: "Context inspector" })).not.toBeInTheDocument();
  });

  it("draws no ring until there is a figure, and says so when asked for by the shortcut", async () => {
    const user = userEvent.setup();
    const meter = (fallback: ComposerContextUsageFallback | undefined, subjectKey: string) => (
      <ComposerContextMeterProvider
        {...(fallback === undefined ? {} : { fallback })}
        status="not-planned"
        subjectKey={subjectKey}
      >
        <ComposerContextMeterGate enabled>
          <ComposerContextMeter />
          <ShortcutTrigger />
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>
    );
    const ring = () => document.querySelector(".composer-context-meter__ring");
    const { rerender } = render(meter(undefined, "thread.text:a"));
    expect(ring()).toBeNull();
    rerender(meter({ limits: [], contextTokens: 0, contextWindow: 1_000 }, "thread.text:a"));
    expect(ring()).toBeNull();
    rerender(meter({ limits: [], contextTokens: 10, contextWindow: 1_000 }, "thread.text:a"));
    expect(ring()).not.toBeNull();

    rerender(meter(undefined, "thread.text:b"));
    expect(ring()).toBeNull();
    await user.click(screen.getByRole("button", { name: "Shortcut" }));
    expect(screen.getByRole("dialog", { name: "Context usage" })).toHaveTextContent(
      "No context plan yet.",
    );
    expect(ring()).not.toBeNull();
    // Closed, the empty ring leaves the row again and the person is where they were.
    await user.keyboard("{Escape}");
    await waitFor(() => expect(ring()).toBeNull());
    await waitFor(() => expect(screen.getByRole("button", { name: "Shortcut" })).toHaveFocus());
  });

  it("fills the ring from the window the provider itself reported when no context plan exists", async () => {
    const user = userEvent.setup();
    render(
      <ComposerContextMeterProvider
        fallback={{
          inputTokens: 25_500,
          outputTokens: 38,
          contextWindow: 200_000,
          contextTokens: 50_000,
          limits: [],
        }}
        status="not-planned"
        subjectKey="thread.checkout:a"
      >
        <ComposerContextMeterGate enabled>
          <ComposerContextMeter />
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>,
    );

    const button = screen.getByRole("button", { name: /Context window 50K of 200K \(25%\)/i });
    await user.click(button);
    const popover = screen.getByRole("dialog", { name: "Context window" });
    expect(popover).toHaveTextContent("Context window50K / 200K (25%)");
    expect(within(popover).getByRole("meter", { name: /Context window used/ })).toHaveAttribute(
      "aria-valuenow",
      "25",
    );
    // Provenance is detail: it waits in the breakdown, while the trigger's
    // accessible name always carries it.
    expect(popover).not.toHaveTextContent("Reported by the provider with its last turn.");
    await user.click(within(popover).getByRole("button", { name: "Context breakdown" }));
    expect(popover).toHaveTextContent("Reported by the provider with its last turn.");
  });

  it("says how much room is left before the runtime compacts the session by itself", async () => {
    const user = userEvent.setup();
    render(
      <ComposerContextMeterProvider
        fallback={{
          inputTokens: 25_500,
          outputTokens: 38,
          contextWindow: 200_000,
          contextTokens: 120_000,
          autoCompactThreshold: 167_000,
          limits: [],
        }}
        status="not-planned"
        subjectKey="thread.checkout:a"
      >
        <ComposerContextMeterGate enabled>
          <ComposerContextMeter />
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>,
    );

    await user.click(screen.getByRole("button", { name: /Context window 120K of 200K/i }));
    const popover = screen.getByRole("dialog", { name: "Context window" });
    expect(popover).toHaveTextContent("47K until auto-compact");
  });

  describe("a provider-run thread's breakdown", () => {
    async function openBreakdown(fallback: ComposerContextUsageFallback) {
      const user = userEvent.setup();
      render(
        <ComposerContextMeterProvider
          fallback={fallback}
          status="not-planned"
          subjectKey="thread.checkout:a"
        >
          <ComposerContextMeterGate enabled>
            <ComposerContextMeter />
          </ComposerContextMeterGate>
        </ComposerContextMeterProvider>,
      );
      await user.click(screen.getByRole("button", { name: /Context window/i }));
      const popover = screen.getByRole("dialog", { name: "Context window" });
      await user.click(within(popover).getByRole("button", { name: "Context breakdown" }));
      return popover;
    }

    function rowOf(popover: HTMLElement, label: string) {
      const row = within(popover).getByRole("row", { name: new RegExp(`^${label}`) });
      return row;
    }

    it("lists what the runtime reported, with coloured parts and a neutral Free space and Reserved", async () => {
      const popover = await openBreakdown({
        contextWindow: 1_000_000,
        contextTokens: 38_000,
        limits: [],
        contextBreakdown: {
          parts: [
            { kind: "system-prompt", tokens: 142, accuracy: "provider-reported" },
            { kind: "system-tools", tokens: 17_946, accuracy: "provider-reported" },
            { kind: "memory-files", tokens: 16_270, accuracy: "provider-reported", count: 4 },
            { kind: "messages", tokens: 10, accuracy: "provider-reported" },
            { kind: "reserved", tokens: 33_000, accuracy: "provider-reported" },
          ],
          deferred: [{ kind: "mcp-tools", count: 30 }],
        },
      });

      for (const label of ["System prompt", "System tools", "Memory files", "Messages"]) {
        expect(rowOf(popover, label)).toHaveAttribute("data-tone");
      }
      expect(rowOf(popover, "Other \\(provider\\)")).toHaveAttribute("data-tone");
      expect(rowOf(popover, "Reserved by the agent")).not.toHaveAttribute("data-tone");
      expect(rowOf(popover, "Free space")).not.toHaveAttribute("data-tone");
      expect(rowOf(popover, "System tools")).toHaveTextContent("17.9K");
      expect(popover).toHaveTextContent("Reported by the provider with its last turn.");
      expect(popover).not.toHaveTextContent("Estimated");
      // Counts sit in the harness breakdown's row style; deferred tools are
      // counted and take no share.
      expect(popover).toHaveTextContent("Memory files4 loaded");
      expect(popover).toHaveTextContent("MCP30 when needed");
      expect(
        within(popover)
          .getAllByRole("row")
          .map((row) => row.textContent)
          .join(" "),
      ).not.toContain("deferred");
      // Each painted segment is a part; free space is the unpainted track.
      const meter = within(popover).getByRole("meter");
      expect(meter.querySelectorAll("[data-kind='free']")).toHaveLength(0);
      // Four reported parts and the remainder carry a tone; reserved room does not.
      expect(meter.querySelectorAll("[data-tone]")).toHaveLength(5);
      expect(meter.querySelector("[data-kind='reserved']")).not.toHaveAttribute("data-tone");
    });

    it("marks what Octant counted as an estimate, says how, and keeps the rest as Other (provider)", async () => {
      const popover = await openBreakdown({
        contextWindow: 200_000,
        contextTokens: 20_000,
        limits: [],
        contextBreakdown: {
          parts: [
            { kind: "octant-tools", tokens: 1_200, accuracy: "conservative-heuristic", count: 9 },
          ],
        },
      });

      const tools = rowOf(popover, "Octant tools");
      expect(tools).toHaveTextContent("Estimated");
      expect(within(tools).getByText("Estimated")).toHaveAttribute(
        "title",
        "Conservative estimate",
      );
      expect(rowOf(popover, "Other \\(provider\\)")).toHaveTextContent("Estimated");
      expect(rowOf(popover, "Other \\(provider\\)")).toHaveTextContent("18.8K");
      expect(popover).toHaveTextContent(
        "Parts marked Estimated are Octant's own count (conservative estimate). The provider reported the total, and Other (provider) is the rest of it.",
      );
      expect(popover).not.toHaveTextContent("Reported by the provider with its last turn.");
      expect(popover).toHaveTextContent("Tools9 loaded");
    });

    it("says why what Octant sent stays in Other (provider) after the runtime compacted", async () => {
      const popover = await openBreakdown({
        contextWindow: 272_000,
        contextTokens: 40_000,
        limits: [],
        contextBreakdown: {
          parts: [
            { kind: "octant-tools", tokens: 1_200, accuracy: "conservative-heuristic", count: 9 },
          ],
          sentContext: { status: "uncounted", reason: "compacted" },
        },
      });

      expect(popover).toHaveTextContent(
        "The runtime compacted this session and kept a share of earlier turns that Octant cannot measure",
      );
      expect(within(popover).queryByText("Octant instructions")).toBeNull();
    });

    it("raises the ring and the figure to what the parts add up to when they outrun the occupancy", async () => {
      render(
        <ComposerContextMeterProvider
          fallback={{
            contextWindow: 100_000,
            contextTokens: 4_800,
            limits: [],
            contextBreakdown: {
              parts: [{ kind: "messages", tokens: 5_000, accuracy: "provider-reported" }],
            },
          }}
          status="not-planned"
          subjectKey="thread.checkout:a"
        >
          <ComposerContextMeterGate enabled>
            <ComposerContextMeter />
          </ComposerContextMeterGate>
        </ComposerContextMeterProvider>,
      );

      const button = screen.getByRole("button", { name: /Context window 5K of 100K \(5%\)/i });
      expect(button.querySelector(".composer-context-meter__used")).toHaveAttribute(
        "stroke-dasharray",
        "5 100",
      );
    });

    it("keeps the single Used segment for a runtime that reports no parts", async () => {
      const popover = await openBreakdown({
        contextWindow: 200_000,
        contextTokens: 12_000,
        limits: [],
      });

      expect(rowOf(popover, "Used")).toHaveAttribute("data-tone", "1");
      expect(rowOf(popover, "Free space")).not.toHaveAttribute("data-tone");
    });
  });

  it("says the session is at the compaction point rather than a negative room", async () => {
    const user = userEvent.setup();
    render(
      <ComposerContextMeterProvider
        fallback={{
          contextWindow: 200_000,
          contextTokens: 170_000,
          autoCompactThreshold: 167_000,
          limits: [],
        }}
        status="not-planned"
        subjectKey="thread.checkout:a"
      >
        <ComposerContextMeterGate enabled>
          <ComposerContextMeter />
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>,
    );

    await user.click(screen.getByRole("button", { name: /Context window 170K of 200K/i }));
    expect(screen.getByRole("dialog", { name: "Context window" })).toHaveTextContent(
      "At the auto-compact threshold",
    );
  });

  it("shows no compaction line when the provider reported no threshold", async () => {
    const user = userEvent.setup();
    render(
      <ComposerContextMeterProvider
        fallback={{ contextWindow: 200_000, contextTokens: 120_000, limits: [] }}
        status="not-planned"
        subjectKey="thread.checkout:a"
      >
        <ComposerContextMeterGate enabled>
          <ComposerContextMeter />
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>,
    );

    await user.click(screen.getByRole("button", { name: /Context window 120K of 200K/i }));
    expect(screen.getByRole("dialog", { name: "Context window" })).not.toHaveTextContent(
      /auto-compact/i,
    );
  });

  it("fills the ring from the model's declared limit when the provider reported occupancy without a window", async () => {
    const user = userEvent.setup();
    render(
      <ComposerContextMeterProvider
        fallback={{
          inputTokens: 25_500,
          outputTokens: 38,
          modelContextWindow: 400_000,
          contextTokens: 100_000,
          limits: [],
        }}
        status="not-planned"
        subjectKey="thread.checkout:a"
      >
        <ComposerContextMeterGate enabled>
          <ComposerContextMeter />
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>,
    );

    const button = screen.getByRole("button", {
      name: /Context window 100K of 400K \(25%\)/i,
    });
    await user.click(button);
    const popover = screen.getByRole("dialog", { name: "Context window" });
    expect(popover).toHaveTextContent("context limit declared for the selected model");
  });

  it("fills the ring from the fullest account limit when no window is known at all", async () => {
    render(
      <ComposerContextMeterProvider
        fallback={{
          inputTokens: 25_500,
          outputTokens: 38,
          limits: [
            {
              window: "five_hour",
              status: "warning",
              utilization: 0.91,
              resetsAt: "2026-08-24T01:00:00.000Z" as never,
            },
          ],
        }}
        status="not-planned"
        subjectKey="thread.checkout:a"
      >
        <ComposerContextMeterGate enabled>
          <ComposerContextMeter />
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>,
    );

    // The label names the account's quota, but the ring draws no arc for it:
    // without a window it is the full faint track, which never reads as a
    // spinner or as a window filling.
    screen.getByRole("button", { name: /ring shows 91% of the 5-hour limit used/i });
    expect(document.querySelector(".composer-context-meter__used")).toBeNull();
    expect(document.querySelector(".composer-context-meter__track")).not.toBeNull();
  });

  it("leaves out the account limits section when the provider reports no limit", async () => {
    const user = userEvent.setup();
    render(
      <ComposerContextMeterProvider
        fallback={{ inputTokens: 165_600, outputTokens: 5_580, limits: [] }}
        status="not-planned"
        subjectKey="thread.checkout:a"
      >
        <ComposerContextMeterGate enabled>
          <ComposerContextMeter />
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>,
    );

    await user.click(screen.getByRole("button", { name: /Provider reported/i }));
    const popover = screen.getByRole("dialog", { name: "Context and usage" });
    expect(popover).toHaveTextContent("Context and usage");
    expect(within(popover).queryByRole("region", { name: "Provider account limits" })).toBeNull();
    expect(popover).not.toHaveTextContent("Usage windows");
  });

  it.each([undefined, 200_000])(
    "masks only the provider cost in the open popover with context window %s",
    async (contextWindow) => {
      const user = userEvent.setup();
      const client = {
        load: vi.fn().mockResolvedValue({
          summary: {
            totals: { totalInputTokens: 55_200, totalOutputTokens: 1_900, totalRequests: 12 },
            requestsWithUnavailableUsage: 0,
          },
        }),
      };
      const fallback: ComposerContextUsageFallback = {
        inputTokens: 25_500,
        outputTokens: 38,
        contextTokens: 50_000,
        ...(contextWindow === undefined ? {} : { contextWindow }),
        costUsd: 12.3456,
        limits: [{ window: "five_hour", status: "warning", utilization: 0.91 }],
      };
      const meter = (enabled: boolean) => (
        <SettingsDisplayMaskContext value={{ enabled }}>
          <ThreadUsageClientProvider value={client}>
            <ComposerContextMeterProvider
              fallback={fallback}
              status="not-planned"
              subjectKey="thread.checkout:a"
            >
              <ComposerContextMeterGate enabled>
                <ComposerContextMeter />
              </ComposerContextMeterGate>
            </ComposerContextMeterProvider>
          </ThreadUsageClientProvider>
        </SettingsDisplayMaskContext>
      );
      const { rerender } = render(meter(false));
      const trigger = screen.getByRole("button", { name: /Show context usage/ });
      await user.click(trigger);
      const popover = screen.getByRole("dialog");
      if (contextWindow !== undefined) {
        await user.click(within(popover).getByRole("button", { name: "Context breakdown" }));
      }
      await within(popover).findByText("Used by this thread");
      expect(popover).toHaveTextContent("Cost$12.3456");

      rerender(meter(true));
      // Include the portaled popover, the ring's accessible name and the live region.
      expect(document.body.innerHTML).not.toMatch(/\$|12\.3456/);
      expect(popover).toHaveTextContent("Cost••••");
      expect(popover).toHaveTextContent("Used by this thread57.1K tokens55.2K in · 1.9K out");
      expect(popover).toHaveTextContent("5 hours9% left · Low");
      expect(popover).toHaveTextContent(
        contextWindow === undefined ? "In context now50K" : "50K / 200K (25%)",
      );
      const reading = contextWindow === undefined ? /Provider reported usage/ : /50K of 200K/;
      expect(trigger).toHaveAccessibleName(reading);
      expect(document.querySelector(".composer-context-said")).toHaveTextContent(reading);

      rerender(meter(false));
      expect(popover).toHaveTextContent("Cost$12.3456");
      expect(client.load).toHaveBeenCalledOnce();
    },
  );

  it("keeps provider usage and account limits useful when no context plan exists", async () => {
    const user = userEvent.setup();
    render(
      <ComposerContextMeterProvider
        fallback={{
          inputTokens: 25_500,
          outputTokens: 38,
          limits: [
            {
              window: "five_hour",
              status: "warning",
              utilization: 0.91,
              resetsAt: "2026-08-24T01:00:00.000Z" as never,
            },
          ],
        }}
        status="not-planned"
        subjectKey="thread.checkout:a"
      >
        <ComposerContextMeterGate enabled>
          <ComposerContextMeter />
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>,
    );

    const button = screen.getByRole("button", {
      name: /Provider reported usage/i,
    });
    await user.click(button);
    const popover = screen.getByRole("dialog", { name: "Context and usage" });
    // Headed for what the ring is; the provider's own sum of its turns is not
    // a second figure beside the thread's.
    expect(popover).toHaveTextContent("Context and usage");
    expect(popover).not.toHaveTextContent("Provider usage");
    expect(popover).not.toHaveTextContent("all turns");
    // The panel must not imply a share of a window when the provider never
    // reported one; it says so in words rather than as an "Unavailable" row.
    expect(popover).toHaveTextContent("doesn't report a context window");
    expect(popover).not.toHaveTextContent("Context maximum");
    expect(popover).toHaveTextContent("Provider account limits");
    // The reset time has passed, so it belongs to an old reading and is not shown.
    expect(popover).toHaveTextContent(/5 hours9% left/);
  });

  it("moves the ring to its new share instead of snapping between renders", () => {
    const styles = readFileSync(resolve(process.cwd(), "src/context/context.css"), "utf8");

    // The ring is the only place a reader watches the window fill, and a value
    // that jumps reads as a redraw rather than as consumption.
    expect(styles).toMatch(/\.composer-context-meter__used \{[^}]*transition:\s*stroke-dasharray/);
    // Motion is a preference, not a fact about the data.
    expect(styles).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{\s*\.composer-context-meter__used \{\s*transition: none;/,
    );
  });

  it("ranks provider windows with a bar rather than percentages to compare in the head", async () => {
    const user = userEvent.setup();
    render(
      <ComposerContextMeterProvider
        fallback={{
          inputTokens: 25_500,
          outputTokens: 38,
          limits: [
            {
              window: "five_hour",
              status: "warning",
              utilization: 0.91,
              resetsAt: "2026-08-24T01:00:00.000Z" as never,
            },
          ],
        }}
        status="not-planned"
        subjectKey="thread.checkout:a"
      >
        <ComposerContextMeterGate enabled>
          <ComposerContextMeter />
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>,
    );

    await user.click(screen.getByRole("button", { name: /Provider reported usage/i }));
    const meter = screen.getByRole("meter", { name: "5-hour limit left" });
    expect(meter).toHaveAttribute("aria-valuetext", "9% left, running low");
    expect(meter.style.getPropertyValue("--dot-meter-share")).toBe("0.09");
    // Near its cap is a fact on the row, not only the warning ink on the bar.
    expect(meter.closest(".context-window-popover__limit")).toHaveAttribute("data-level", "near");
  });

  it("marks the ring with a red dot when a provider limit runs low or is spent", () => {
    render(
      <ComposerContextMeterProvider
        fallback={{
          inputTokens: 25_500,
          limits: [
            {
              window: "five_hour",
              status: "exhausted",
              utilization: 1,
              resetsAt: "2026-08-24T01:00:00.000Z" as never,
            },
          ],
        }}
        status="not-planned"
        subjectKey="thread.checkout:a"
      >
        <ComposerContextMeterGate enabled>
          <ComposerContextMeter />
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>,
    );

    // The status line that used to spell the limit out moved into the meter's
    // panel, so the at-a-glance warning is a dot on the ring itself.
    const alert = document.querySelector(".composer-context-meter__alert");
    expect(alert).not.toBeNull();
    expect(
      document.querySelector(".composer-context-meter")?.getAttribute("data-limit-alert"),
    ).toBe("exhausted");
    expect(
      screen.getByRole("button", { name: /A provider limit is exhausted\.?$/i }),
    ).toBeVisible();
  });

  it("turns the ring's dot from warning red to exhausted red as a limit spends out", () => {
    const { rerender } = render(
      <ComposerContextMeterProvider
        fallback={{
          limits: [{ window: "seven_day", status: "warning", utilization: 0.87 }],
        }}
        status="not-planned"
        subjectKey="thread.checkout:a"
      >
        <ComposerContextMeterGate enabled>
          <ComposerContextMeter />
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>,
    );

    expect(
      document.querySelector(".composer-context-meter")?.getAttribute("data-limit-alert"),
    ).toBe("warning");
    screen.getByRole("button", { name: /A provider limit is running low\.?$/i });

    rerender(
      <ComposerContextMeterProvider
        fallback={{
          limits: [{ window: "seven_day", status: "exhausted", utilization: 1 }],
        }}
        status="not-planned"
        subjectKey="thread.checkout:a"
      >
        <ComposerContextMeterGate enabled>
          <ComposerContextMeter />
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>,
    );

    expect(
      document.querySelector(".composer-context-meter")?.getAttribute("data-limit-alert"),
    ).toBe("exhausted");
  });

  it("marks the ring as exhausted when the context snapshot's service quota is spent", () => {
    const base = contextFixture();
    const snapshot = {
      ...base,
      serviceLimits: { ...base.serviceLimits, quota: "exhausted" as never },
    };
    render(<Harness snapshot={snapshot} />);

    expect(
      document.querySelector(".composer-context-meter")?.getAttribute("data-limit-alert"),
    ).toBe("exhausted");
    expect(screen.getByRole("button", { name: /A provider limit is exhausted.?$/i })).toBeVisible();
  });

  it("draws no alert dot while every provider limit is allowed", () => {
    render(
      <ComposerContextMeterProvider
        fallback={{
          limits: [{ window: "seven_day", status: "allowed", utilization: 0.12 }],
        }}
        status="not-planned"
        subjectKey="thread.checkout:a"
      >
        <ComposerContextMeterGate enabled>
          <ComposerContextMeter />
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>,
    );

    expect(document.querySelector(".composer-context-meter__alert")).toBeNull();
  });

  it("folds the breakdown until asked and then lists every attributed category with its share", async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(screen.getByRole("button", { name: /Show context usage/i }));
    const popover = screen.getByRole("dialog", { name: "Context window" });
    const toggle = within(popover).getByRole("button", { name: "Context breakdown" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    // The chevron carries no visible label, so a pointer user needs the
    // native tooltip the design system requires on every icon-only button.
    expect(toggle).toHaveAttribute("title", "Context breakdown");
    expect(within(popover).queryByRole("table")).not.toBeInTheDocument();

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const rows = within(within(popover).getByRole("table")).getAllByRole("row").slice(1);
    expect(rows.map((row) => row.textContent)).toEqual([
      "Current request424%",
      "Octant toolsEstimated586%",
      "Observed overhead40.4%",
      "Reserved for the reply10010%",
      "Free space79680%",
    ]);
    expect(popover).toHaveTextContent("Last sent · Model A · Provider reported");
    expect(popover).toHaveTextContent(/Tools2 loaded · 6 when needed/);
    expect(popover).toHaveTextContent(/MCP0 loaded · 3 when needed/);
  });

  it("breaks a provider-reported window into only what the provider reported", async () => {
    const user = userEvent.setup();
    render(
      <ComposerContextMeterProvider
        fallback={{
          inputTokens: 25_500,
          outputTokens: 38,
          contextWindow: 200_000,
          contextTokens: 50_000,
          limits: [],
        }}
        status="not-planned"
        subjectKey="thread.checkout:a"
      >
        <ComposerContextMeterGate enabled>
          <ComposerContextMeter />
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>,
    );
    await user.click(screen.getByRole("button", { name: /Context window 50K of 200K/i }));
    const popover = screen.getByRole("dialog", { name: "Context window" });
    await user.click(within(popover).getByRole("button", { name: "Context breakdown" }));
    // The thread's use is a sum over requests, not a part of the window's
    // occupancy, so it is not a category of it.
    const rows = within(within(popover).getByRole("table")).getAllByRole("row").slice(1);
    expect(rows.map((row) => row.textContent)).toEqual(["Used50K25%", "Free space150K75%"]);
    expect(popover).not.toHaveTextContent("25.5K");
  });

  it("turns the ring to the warning ink once most of the window is used", () => {
    render(
      <ComposerContextMeterProvider
        fallback={{ contextWindow: 200_000, contextTokens: 170_000, limits: [] }}
        status="not-planned"
        subjectKey="thread.checkout:a"
      >
        <ComposerContextMeterGate enabled>
          <ComposerContextMeter />
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>,
    );
    expect(document.querySelector(".composer-context-meter")).toHaveAttribute("data-fill", "high");
    expect(document.querySelector(".composer-context-meter__used")).toHaveAttribute(
      "stroke-dasharray",
      "85 100",
    );
  });

  it("names provider windows by their length and says when they reset", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-08-23T22:42:00.000Z"));
    try {
      const user = userEvent.setup();
      render(
        <ComposerContextMeterProvider
          fallback={{
            limits: [
              {
                window: "plan-a:primary_5h",
                status: "allowed",
                utilization: 0.4,
                resetsAt: "2026-08-24T01:00:00.000Z" as never,
              },
              {
                window: "plan-b:secondary_7d",
                status: "exhausted",
                utilization: 1,
              },
            ],
          }}
          status="not-planned"
          subjectKey="thread.checkout:a"
        >
          <ComposerContextMeterGate enabled>
            <ComposerContextMeter />
          </ComposerContextMeterGate>
        </ComposerContextMeterProvider>,
      );
      await user.click(screen.getByRole("button", { name: /Show context usage/i }));
      const popover = screen.getByRole("dialog", { name: "Context and usage" });
      // Two scopes are present, so each window keeps the provider's scope name.
      expect(popover).toHaveTextContent("5 hoursplan-aResets in 2h 18m60% left");
      // At its limit is a status, not a figure, so a reader relying on the
      // visible text alone (not the row's warning ink) sees it in words.
      expect(popover).toHaveTextContent("Weekplan-bLimit reached");
      expect(popover).not.toHaveTextContent("primary");
      expect(screen.getByRole("meter", { name: "7-day limit left" })).toHaveAttribute(
        "aria-valuetext",
        "0% left, spent",
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a provider's running-low status visible next to its measured share", async () => {
    const user = userEvent.setup();
    render(
      <ComposerContextMeterProvider
        fallback={{
          limits: [{ window: "five_hour", status: "warning", utilization: 0.91 }],
        }}
        status="not-planned"
        subjectKey="thread.checkout:a"
      >
        <ComposerContextMeterGate enabled>
          <ComposerContextMeter />
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>,
    );
    await user.click(screen.getByRole("button", { name: /Show context usage/i }));
    const popover = screen.getByRole("dialog", { name: "Context and usage" });
    // The provider reports both a percentage and a "running low" status; the
    // percentage must not push the status word off the row.
    expect(popover).toHaveTextContent("5 hours9% left · Low");
  });

  it("shows the plan reading the account menu shows, in its words, over what the thread last reported", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-26T12:00:00.000Z"));
    try {
      const user = userEvent.setup();
      const account = decodeProviderInstanceId("10000000-0000-4000-8000-000000000001");
      const plan = sharedPlan(account);
      const meter = (broadcast: boolean) => (
        <SettingsDisplayMaskContext value={{ enabled: broadcast }}>
          <PlanUsageProvider
            client={plan.client}
            instances={[{ id: account, displayName: "Claude Max" } as ProviderInstance]}
          >
            <ComposerContextMeterProvider
              fallback={{
                limits: [
                  {
                    window: "seven_day",
                    status: "warning",
                    utilization: 0.64,
                    resetsAt: "2026-12-29T20:14:00.000Z" as never,
                  },
                ],
              }}
              providerInstanceId={String(account)}
              status="not-planned"
              subjectKey="thread.checkout:a"
            >
              <ComposerContextMeterGate enabled>
                <ComposerContextMeter />
              </ComposerContextMeterGate>
            </ComposerContextMeterProvider>
          </PlanUsageProvider>
        </SettingsDisplayMaskContext>
      );
      const { rerender } = render(meter(false));
      await act(async () => {
        await Promise.resolve();
      });
      await user.click(screen.getByRole("button", { name: /Show context usage/i }));
      const limits = screen.getByRole("region", { name: "Claude Max limits" });
      expect(plan.lines).toEqual(["Week · 82% left · resets in 6d 10h"]);
      expect(limits).toHaveTextContent("WeekResets in 6d 10h82% left");
      expect(limits).not.toHaveTextContent("36%");
      // The thread's stale warning lights no dot over a plan with room.
      expect(document.querySelector("[data-limit-alert]")).toBeNull();
      // Broadcast shows the figures and hides whose account they are.
      rerender(meter(true));
      expect(screen.getByRole("region", { name: "Provider account limits" })).toHaveTextContent(
        "82% left",
      );
      expect(document.body).not.toHaveTextContent("Claude Max");
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    { thread: "exhausted", week: "allowed", quota: "Available", alert: undefined },
    { thread: "available", week: "exhausted", quota: "Exhausted", alert: "exhausted" },
  ] as const)(
    "takes the quota status from the shared reading: $week over a thread that says $thread",
    async ({ thread, week, quota, alert }) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-26T12:00:00.000Z"));
      try {
        const user = userEvent.setup();
        const account = decodeProviderInstanceId("10000000-0000-4000-8000-000000000001");
        const base = contextFixture();
        render(
          <PlanUsageProvider client={sharedPlan(account, week).client}>
            <ComposerContextMeterProvider
              providerInstanceId={String(account)}
              snapshot={{ ...base, serviceLimits: { ...base.serviceLimits, quota: thread } }}
              status="ready"
              subjectKey="thread.checkout:a"
            >
              <ComposerContextMeterGate enabled>
                <ComposerContextMeter />
              </ComposerContextMeterGate>
            </ComposerContextMeterProvider>
          </PlanUsageProvider>,
        );
        await act(async () => {
          await Promise.resolve();
        });
        expect(
          document.querySelector<HTMLElement>(".composer-context-meter")?.dataset.limitAlert,
        ).toBe(alert);
        await user.click(screen.getByRole("button", { name: /Show context usage/i }));
        const limits = screen.getByRole("region", { name: "Provider account limits" });
        expect(limits).toHaveTextContent(`Quota${quota}`);
        expect(limits).toHaveTextContent(alert === undefined ? "82% left" : "Limit reached");
      } finally {
        vi.useRealTimers();
      }
    },
  );

  it("keeps the thread's own report where the shared reading has nothing for its account", async () => {
    const user = userEvent.setup();
    const account = decodeProviderInstanceId("10000000-0000-4000-8000-000000000001");
    render(
      <PlanUsageProvider client={sharedPlan(account).client}>
        <ComposerContextMeterProvider
          fallback={{ limits: [{ window: "seven_day", status: "allowed", utilization: 0.64 }] }}
          providerInstanceId="10000000-0000-4000-8000-000000000002"
          status="not-planned"
          subjectKey="thread.checkout:a"
        >
          <ComposerContextMeterGate enabled>
            <ComposerContextMeter />
          </ComposerContextMeterGate>
        </ComposerContextMeterProvider>
      </PlanUsageProvider>,
    );
    await act(async () => {
      await Promise.resolve();
    });
    await user.click(screen.getByRole("button", { name: /Show context usage/i }));
    expect(screen.getByRole("region", { name: "Provider account limits" })).toHaveTextContent(
      "Week36% left",
    );
  });

  it("opens the usage surface from a provider-reported panel and closes the panel", async () => {
    const user = userEvent.setup();
    const onOpenUsage = vi.fn();
    render(
      <ComposerContextMeterProvider
        fallback={{ contextWindow: 200_000, contextTokens: 50_000, limits: [] }}
        onOpenUsage={onOpenUsage}
        status="not-planned"
        subjectKey="thread.checkout:a"
      >
        <ComposerContextMeterGate enabled>
          <ComposerContextMeter />
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>,
    );
    await user.click(screen.getByRole("button", { name: /Show context usage/i }));
    await user.click(screen.getByRole("button", { name: "View usage" }));
    expect(onOpenUsage).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog", { name: "Context window" })).not.toBeInTheDocument();
  });
});

describe("Compact session", () => {
  const subject = contextFixture().subject;
  const providerInstanceId = contextFixture().modelLimits.providerInstanceId;
  const compactionId = "60000000-0000-4000-8000-000000000001";
  const runtimeExecutor = {
    kind: "runtime",
    driverKind: "codex",
    providerInstanceId,
    modelId: "gpt-test",
  } as const;
  const names = {
    provider: () => "Codex at home",
    model: () => "GPT Test",
  };

  function controllerFor(
    state: Partial<Record<keyof ContextCompactionState, unknown>>,
    overrides: Partial<SessionCompactionController> = {},
  ): SessionCompactionController {
    return {
      state: compactionStateFixture(subject, state),
      starting: false,
      stateUnknown: false,
      compact: vi.fn(async () => undefined),
      compactFirst: vi.fn(async () => "started" as const),
      ...overrides,
    };
  }

  function CompactionHarness(props: {
    readonly controller: SessionCompactionController;
    readonly names?: typeof names;
    readonly fallback?: ComposerContextUsageFallback;
    readonly children?: ReactNode;
    /** A thread composer brings its own meter. */
    readonly meter?: boolean;
    readonly onOpenUsage?: () => void;
    readonly snapshot?: ContextInspectorSnapshot;
  }) {
    return (
      <ComposerContextMeterProvider
        compaction={{ controller: props.controller, names: props.names ?? names }}
        {...(props.onOpenUsage === undefined ? {} : { onOpenUsage: props.onOpenUsage })}
        {...(props.fallback === undefined
          ? { snapshot: props.snapshot ?? contextFixture() }
          : { fallback: props.fallback })}
        status={props.fallback === undefined ? "ready" : "not-planned"}
        subjectKey="thread.text:a"
      >
        <ComposerContextMeterGate enabled>
          {props.meter === false ? null : <ComposerContextMeter />}
          {props.children}
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>
    );
  }

  async function openPopover(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole("button", { name: /Show context usage/i }));
  }

  it("confirms before compacting in two sentences, naming where the conversation goes", async () => {
    const user = userEvent.setup();
    const controller = controllerFor({
      compaction: { status: "available" },
      executor: runtimeExecutor,
    });
    render(<CompactionHarness controller={controller} />);
    await openPopover(user);

    await user.click(screen.getByRole("button", { name: /^Compact session/ }));

    expect(screen.queryByRole("dialog", { name: "Context window" })).not.toBeInTheDocument();
    const confirm = screen.getByRole("dialog", { name: "Compact this session?" });
    expect(confirm).toHaveTextContent(
      "From the next message the model sees a summary and the latest messages; the full history stays in this thread. Compacting sends the conversation to GPT Test and uses tokens.",
    );
    expect(controller.compact).not.toHaveBeenCalled();
    await user.click(within(confirm).getByRole("button", { name: /^Compact session/ }));
    expect(controller.compact).toHaveBeenCalledOnce();
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Compact this session?" }),
      ).not.toBeInTheDocument(),
    );
  });

  it("does not mention a hidden summary when the host writes it", async () => {
    const user = userEvent.setup();
    render(
      <CompactionHarness
        controller={controllerFor({
          compaction: { status: "available" },
          executor: { kind: "host", providerInstanceId, modelId: "gpt-test" },
        })}
      />,
    );
    await openPopover(user);
    await user.click(screen.getByRole("button", { name: /^Compact session/ }));

    const confirm = screen.getByRole("dialog", { name: "Compact this session?" });
    expect(confirm).toHaveTextContent("to GPT Test and uses tokens.");
    expect(confirm).not.toHaveTextContent("not shown here");
    await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Compact this session?" })).not.toBeInTheDocument();
  });

  it("keeps the button for a refusal the person can wait out, disabled with the host's reason", async () => {
    const user = userEvent.setup();
    const controller = controllerFor({ compaction: { status: "refused", reason: "turn-running" } });
    render(<CompactionHarness controller={controller} />);
    await openPopover(user);

    const button = screen.getByRole("button", { name: /^Compact session/ });
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveAttribute("title", "A reply is running.");
    expect(button).toHaveAccessibleDescription("A reply is running.");
    await user.click(button);
    expect(screen.queryByRole("dialog", { name: "Compact this session?" })).not.toBeInTheDocument();
  });

  it.each(["runtime-cannot-compact", "runtime-version-unsupported", "remote-client"] as const)(
    "leaves the button out when the host will never compact for this window (%s)",
    async (reason) => {
      const user = userEvent.setup();
      render(
        <CompactionHarness
          controller={controllerFor({ compaction: { status: "refused", reason } })}
        />,
      );
      await openPopover(user);

      expect(screen.getByRole("button", { name: "Inspect context" })).toBeVisible();
      expect(screen.queryByRole("button", { name: /^Compact session/ })).not.toBeInTheDocument();
    },
  );

  it("says a runtime that keeps its own history cannot be compacted, instead of leaving it unexplained", async () => {
    const user = userEvent.setup();
    render(
      <CompactionHarness
        controller={controllerFor({
          compaction: { status: "refused", reason: "runtime-cannot-compact" },
        })}
      />,
    );
    await openPopover(user);

    expect(
      screen.getByText(
        "This runtime keeps its own history and Octant has no compaction request for it, so this session can't be compacted.",
      ),
    ).toBeVisible();
  });

  it("says nothing about compaction to a paired device the host refuses outright", async () => {
    const user = userEvent.setup();
    render(
      <CompactionHarness
        controller={controllerFor({ compaction: { status: "refused", reason: "remote-client" } })}
      />,
    );
    await openPopover(user);

    expect(screen.queryByText(/can't compact/)).not.toBeInTheDocument();
  });

  it("reads Compacting… while the host compacts, and holds the composer's send", async () => {
    const user = userEvent.setup();
    render(
      <CompactionHarness
        controller={controllerFor({
          compaction: { status: "refused", reason: "compaction-running" },
          latestCompaction: {
            status: "running",
            compactionId,
            executor: runtimeExecutor,
            requestedAt: "2026-07-18T20:00:00.000Z",
          },
        })}
        meter={false}
      >
        <ThreadComposer
          presentation="follow-up"
          input={<textarea aria-label="Message" className="composer-input" />}
          row={{
            model: <span>Model A</span>,
            actions: { kind: "send", send: { ariaLabel: "Send", onSend: vi.fn() } },
          }}
        />
      </CompactionHarness>,
    );

    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    expect(await screen.findByText("Compacting session")).toBeVisible();
    await waitFor(() =>
      expect(document.querySelector(".composer-context-said")).toHaveTextContent(
        "Compacting session.",
      ),
    );
    await openPopover(user);
    const popover = screen.getByRole("dialog", { name: "Context window" });
    expect(popover).toHaveTextContent("Compacting…");
    expect(within(popover).getByRole("button", { name: /^Compact session/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });

  it("hides prices in compaction status, announcements and the confirmation destination", async () => {
    const user = userEvent.setup();
    const executor = { kind: "host", providerInstanceId, modelId: "gpt-test" };
    const controller = controllerFor(
      {
        compaction: { status: "available" },
        executor,
        latestCompaction: {
          status: "completed",
          receipt: {
            ...receipt(41_200),
            executor,
            summary: {
              visibility: "stored",
              summaryId: "70000000-0000-4000-8000-000000000001",
              summaryTokens: { kind: "known", tokens: 80, accuracy: "provider-reported" },
              throughTurnId: "turn-3",
            },
          },
        },
      },
      { settledId: compactionId },
    );
    const priced = { provider: () => "Plan $54.32", model: () => "Model $42.50" };
    const view = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <CompactionHarness controller={controller} names={priced} />
      </SettingsDisplayMaskContext>
    );
    const { rerender } = render(view(false));
    await openPopover(user);
    expect(screen.getByRole("dialog", { name: "Context window" })).toHaveTextContent("Plan $54.32");
    rerender(view(true));
    expect(document.body.innerHTML).not.toContain("54.32");
    expect(document.querySelector(".composer-context-said")).toHaveTextContent("41.2K freed");
    await user.click(screen.getByRole("button", { name: /^Compact session/ }));
    const confirm = screen.getByRole("dialog", { name: "Compact this session?" });
    expect(confirm).not.toHaveTextContent("42.50");
    rerender(view(false));
    expect(confirm).toHaveTextContent("42.50");
    expect(controller.compact).not.toHaveBeenCalled();
  });

  it("says how much a completed compaction freed and who wrote the summary", async () => {
    const user = userEvent.setup();
    render(
      <CompactionHarness
        controller={controllerFor(
          {
            compaction: { status: "available" },
            executor: runtimeExecutor,
            latestCompaction: { status: "completed", receipt: receipt(41_200) },
          },
          { settledId: compactionId },
        )}
      />,
    );
    await openPopover(user);

    expect(screen.getByRole("dialog", { name: "Context window" })).toHaveTextContent(
      "Compacted · 41.2K freed · summary by Codex",
    );
    // This window watched it end, so the result is announced.
    expect(document.querySelector(".composer-context-said")).toHaveTextContent(
      "Compacted · 41.2K freed · summary by Codex",
    );
  });

  it.each([
    [
      "the amount it reported",
      {
        tokensAfter: { kind: "known", tokens: 1_000, accuracy: "provider-reported" },
        tokensFreed: { kind: "measured", tokens: 41_200, accuracy: "provider-reported" },
      },
      "Compacted automatically by Codex · 41.2K freed",
    ],
    [
      "no amount it never reported",
      {
        tokensAfter: { kind: "pending" },
        tokensFreed: { kind: "unknown", reason: "awaiting-next-report" },
      },
      "Compacted automatically by Codex",
    ],
  ] as const)("says the runtime compacted by itself, with %s", async (_, figures, line) => {
    const user = userEvent.setup();
    render(
      <CompactionHarness
        controller={controllerFor({
          compaction: { status: "available" },
          executor: runtimeExecutor,
          latestCompaction: {
            status: "completed",
            receipt: { ...receipt(41_200), trigger: "automatic", ...figures },
          },
        })}
      />,
    );
    await openPopover(user);

    const popover = screen.getByRole("dialog", { name: "Context window" });
    expect(popover).toHaveTextContent(line);
    expect(popover).not.toHaveTextContent("after the next reply");
    expect(popover).not.toHaveTextContent("summary by");
  });

  it("says a failure may have changed the session when the runtime cannot vouch for it", async () => {
    const user = userEvent.setup();
    render(
      <CompactionHarness
        controller={controllerFor({
          compaction: { status: "available" },
          executor: runtimeExecutor,
          latestCompaction: {
            status: "failed",
            compactionId,
            executor: runtimeExecutor,
            reason: "runtime-failed",
            sessionMayHaveChanged: true,
            failedAt: "2026-07-18T20:00:00.000Z",
          },
        })}
      />,
    );
    await openPopover(user);

    expect(screen.getByRole("dialog", { name: "Context window" })).toHaveTextContent(
      "Couldn't compact: Codex reported a failure. The session may have changed; the next reply shows what it holds.",
    );
    // An outcome that was already there when the thread opened is shown, not announced.
    expect(document.querySelector(".composer-context-said")).not.toHaveTextContent(
      "Couldn't compact",
    );
  });

  it("says why the host refused the person's request", async () => {
    const user = userEvent.setup();
    render(
      <CompactionHarness
        controller={controllerFor(
          { compaction: { status: "refused", reason: "turn-running" } },
          { refusal: "turn-running" },
        )}
      />,
    );
    await openPopover(user);

    expect(screen.getByRole("dialog", { name: "Context window" })).toHaveTextContent(
      "Couldn't compact: a reply is running.",
    );
  });

  describe("when the person returns after the prompt cache expired", () => {
    const claudeExecutor = {
      kind: "runtime",
      driverKind: "claude",
      providerInstanceId,
      modelId: "claude-test",
    } as const;
    const expired = { cacheExpiresAt: "2026-07-18T19:00:00.000Z" };

    /** A thread composer whose send asks the offer first, as each workspace's does. */
    function ReturnComposer(props: { readonly routes: Array<string> }) {
      const offer = useComposerReturnCompaction();
      return (
        <ThreadComposer
          presentation="follow-up"
          input={<textarea aria-label="Message" className="composer-input" />}
          row={{
            actions: {
              kind: "send",
              send: {
                ariaLabel: "Send",
                onSend: () => {
                  void offer.beforeSend(true).then((route) => props.routes.push(route));
                },
              },
            },
          }}
        />
      );
    }

    it("offers to compact first when the person returns to a large thread whose cache has expired", async () => {
      const user = userEvent.setup();
      const routes: Array<string> = [];
      const controller = controllerFor({
        compaction: { status: "available" },
        executor: claudeExecutor,
        returnOffer: expired,
      });
      render(
        <CompactionHarness controller={controller} meter={false}>
          <ReturnComposer routes={routes} />
        </CompactionHarness>,
      );

      // Compacting is what Send will do; the one button is the other choice.
      expect(screen.getByRole("status", { name: "Cache expired" })).toHaveTextContent(
        "Cache expired. Your next message compacts the thread first, which makes it and the ones after it cheaper.",
      );
      expect(screen.getByRole("button", { name: "Keep full history" })).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Send" }));
      // The message waits in the queue behind the compaction it started.
      await waitFor(() => expect(routes).toEqual(["compacting"]));
      expect(controller.compactFirst).toHaveBeenCalledOnce();
    });

    it("says nothing while the cache is still warm", () => {
      render(
        <CompactionHarness
          controller={controllerFor({
            compaction: { status: "available" },
            executor: claudeExecutor,
            returnOffer: { cacheExpiresAt: new Date(Date.now() + 60 * 60_000).toISOString() },
          })}
          meter={false}
        >
          <ReturnComposer routes={[]} />
        </CompactionHarness>,
      );
      expect(screen.queryByText(/Cache expired/)).not.toBeInTheDocument();
    });

    it("keeps the full history for one send when the person chooses Keep, and switches back before sending", async () => {
      const user = userEvent.setup();
      const routes: Array<string> = [];
      const controller = controllerFor({
        compaction: { status: "available" },
        executor: claudeExecutor,
        returnOffer: expired,
      });
      render(
        <CompactionHarness controller={controller} meter={false}>
          <ReturnComposer routes={routes} />
        </CompactionHarness>,
      );
      const offer = () => screen.getByRole("status", { name: "Cache expired" });

      await user.click(screen.getByRole("button", { name: "Keep full history" }));
      expect(offer()).toHaveTextContent("Your next message is sent with the full history.");
      await user.click(screen.getByRole("button", { name: "Compact first" }));
      expect(offer()).toHaveTextContent("Your next message compacts the thread first");
      await user.click(screen.getByRole("button", { name: "Keep full history" }));
      await user.click(screen.getByRole("button", { name: "Send" }));

      await waitFor(() => expect(routes).toEqual(["send"]));
      expect(controller.compactFirst).not.toHaveBeenCalled();
      // The choice was for that send; the next one starts at Compact first.
      await waitFor(() =>
        expect(offer()).toHaveTextContent("Your next message compacts the thread first"),
      );
    });

    it("sends the message anyway, and says why, when the compaction it chose is refused", async () => {
      const user = userEvent.setup();
      const routes: Array<string> = [];
      const controller = controllerFor(
        { compaction: { status: "available" }, executor: claudeExecutor, returnOffer: expired },
        {
          compactFirst: vi.fn(async () => "spend-ceiling-reached" as const),
        },
      );
      render(
        <CompactionHarness controller={controller} meter={false}>
          <ReturnComposer routes={routes} />
        </CompactionHarness>,
      );
      await user.click(screen.getByRole("button", { name: "Send" }));

      await waitFor(() => expect(routes).toEqual(["send"]));
      expect(
        await screen.findByText(
          /Couldn't compact: a spend ceiling has been reached\. Your message was sent with the full history\./,
        ),
      ).toBeInTheDocument();
    });
  });

  it("says the state is unknown once the window stops following a compaction", async () => {
    const user = userEvent.setup();
    const controller: SessionCompactionController = {
      starting: false,
      stateUnknown: true,
      compact: vi.fn(async () => undefined),
      compactFirst: vi.fn(async () => "started" as const),
    };
    render(
      <CompactionHarness controller={controller} meter={false}>
        <ThreadComposer
          presentation="follow-up"
          input={<textarea aria-label="Message" className="composer-input" />}
          row={{
            model: <span>Model A</span>,
            actions: { kind: "send", send: { ariaLabel: "Send", onSend: vi.fn() } },
          }}
        />
      </CompactionHarness>,
    );

    // Send is no longer held on the window's account; the host still refuses
    // a turn while it compacts.
    expect(screen.getByRole("button", { name: "Send" })).toBeEnabled();
    await screen.findByRole("button", { name: /Show context usage/i });
    await openPopover(user);
    expect(screen.getByRole("dialog", { name: "Context window" })).toHaveTextContent(
      "This computer stopped answering, so compaction status is unknown.",
    );
    expect(screen.queryByRole("button", { name: /^Compact session/ })).not.toBeInTheDocument();
  });

  it("offers compaction on a thread the host never plans, beside View usage", async () => {
    const user = userEvent.setup();
    render(
      <CompactionHarness
        controller={controllerFor({
          compaction: { status: "available" },
          executor: runtimeExecutor,
        })}
        fallback={{ contextWindow: 200_000, contextTokens: 50_000, limits: [] }}
        onOpenUsage={vi.fn()}
      />,
    );
    await openPopover(user);

    const popover = screen.getByRole("dialog", { name: "Context window" });
    const footer = popover.querySelector(".context-window-popover__footer");
    expect(footer).toContainElement(
      within(popover).getByRole("button", { name: /^Compact session/ }),
    );
    expect(footer).toContainElement(within(popover).getByRole("button", { name: "View usage" }));
  });

  it("runs the same command from the inspector, beside Rebuild and as the compact remedy", async () => {
    const user = userEvent.setup();
    const controller = controllerFor({
      compaction: { status: "available" },
      executor: runtimeExecutor,
    });
    const fixture = contextFixture();
    const snapshot = {
      ...fixture,
      next: {
        ...fixture.next,
        plan: { ...fixture.next.plan, remedies: [{ kind: "compact-range" as const }] },
      },
    };
    render(<CompactionHarness controller={controller} snapshot={snapshot} />);
    await openPopover(user);
    await user.click(screen.getByRole("button", { name: "Inspect context" }));

    const inspector = screen.getByRole("complementary", { name: "Context inspector" });
    const foot = inspector.querySelector(".octant-dialog__actions");
    const [remedy, beside] = within(inspector).getAllByRole("button", { name: /^Compact session/ });
    if (beside === undefined || remedy === undefined) throw new Error("Both controls are offered");
    expect(foot).toContainElement(beside);
    const rebuild = within(inspector).getByRole("button", { name: "Rebuild context plan" });
    expect(foot).toContainElement(rebuild);
    // The keyboard starts at what the dialog offers, not at the first part of the list.
    await waitFor(() => expect(rebuild).toHaveFocus());
    expect(inspector.querySelector(".context-inspector__section ul")).toContainElement(remedy);
    await user.click(remedy);
    const confirm = screen.getByRole("dialog", { name: "Compact this session?" });
    await user.click(within(confirm).getByRole("button", { name: /^Compact session/ }));
    expect(controller.compact).toHaveBeenCalledOnce();
  });

  function receipt(freed: number) {
    return {
      compactionId,
      subject,
      executor: runtimeExecutor,
      trigger: "requested",
      tokensBefore: { kind: "known", tokens: freed + 1_000, accuracy: "provider-reported" },
      tokensAfter: { kind: "known", tokens: 1_000, accuracy: "provider-reported" },
      tokensFreed: { kind: "measured", tokens: freed, accuracy: "provider-reported" },
      summary: { visibility: "runtime-only" },
      usage: { kind: "unreported" },
      completedAt: "2026-07-18T20:00:00.000Z",
    };
  }
});
