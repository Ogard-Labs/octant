import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { ComposerContextMeter } from "../context/ComposerContextMeter";
import {
  ComposerContextMeterGate,
  ComposerContextMeterProvider,
  type ComposerContextUsageFallback,
} from "../context/composerContextMeterScope";
import { compactionStateFixture, contextFixture } from "../context/contextFixtures";
import { compactTokenCount } from "../context/contextInspectorModel";
import type { SessionCompactionController } from "../context/useSessionCompaction";
import { EnvironmentContextSection } from "./EnvironmentContextSection";

type ProviderProps = ComponentProps<typeof ComposerContextMeterProvider>;

function Context(
  props: Partial<Omit<ProviderProps, "children" | "fallback">> & {
    readonly fallback?: ComposerContextUsageFallback;
    /** What the row opens to besides the tokens. */
    readonly folded?: ReactNode;
    readonly children?: ReactNode;
  },
) {
  const { fallback, folded, children, ...provider } = props;
  return (
    <ComposerContextMeterProvider
      {...(fallback === undefined ? {} : { fallback })}
      status="ready"
      subjectKey="thread.checkout:a"
      {...provider}
    >
      <ComposerContextMeterGate enabled>
        <EnvironmentContextSection>{folded}</EnvironmentContextSection>
        {children}
      </ComposerContextMeterGate>
    </ComposerContextMeterProvider>
  );
}

const THIRD = { limits: [], contextTokens: 68_000, contextWindow: 200_000 };
const MOST = { limits: [], contextTokens: 120_000, contextWindow: 200_000 };

describe("the Context row", () => {
  it("shows the share with a bar, says it aloud and opens to the tokens", async () => {
    const user = userEvent.setup();
    render(<Context fallback={THIRD} />);
    const row = screen.getByRole("button", { name: "Context, 34 percent used" });
    expect(row).toHaveTextContent("34%");
    expect(row).toHaveAttribute("title", "34% of the context window used");
    expect(
      row.querySelector<HTMLElement>(".dot-meter")?.style.getPropertyValue("--dot-meter-share"),
    ).toBe("0.34");
    expect(row).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("68K of 200K tokens")).toBeNull();
    await user.click(row);
    expect(row).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("68K of 200K tokens")).toBeVisible();
  });

  it("names what fills the window, with its tokens and share, inside the opened row", async () => {
    const user = userEvent.setup();
    render(
      <Context
        fallback={{
          limits: [],
          contextTokens: 12_000,
          contextWindow: 100_000,
          contextBreakdown: {
            parts: [
              { kind: "system-tools", tokens: 8_000, accuracy: "provider-reported" },
              { kind: "messages", tokens: 4_000, accuracy: "provider-reported" },
            ],
          },
        }}
      />,
    );
    const row = screen.getByRole("button", { name: "Context, 12 percent used" });
    expect(screen.queryByRole("listitem")).toBeNull();
    await user.click(row);
    expect(screen.getByRole("meter")).toHaveAttribute("aria-valuenow", "12");
    const parts = screen.getAllByRole("listitem");
    expect(parts[0]).toHaveTextContent(/System tools\s*8K\s*8%/);
    expect(parts[1]).toHaveTextContent(/Messages\s*4K\s*4%/);
    await user.click(row);
    expect(screen.queryByRole("listitem")).toBeNull();
  });

  it("claims no share and draws no bar when the provider names no maximum", () => {
    render(<Context fallback={{ limits: [], contextTokens: 5_000 }} />);
    const row = screen.getByTitle("This provider does not report a context window.");
    expect(row).toHaveTextContent(/^Context\s*Not reported$/);
    expect(row.querySelector(".dot-meter")).toBeNull();
    expect(screen.queryByText("5K used")).toBeNull();
    expect(screen.queryByText(/%/)).toBeNull();
  });

  it.each([
    ["Reading", "Reading context use.", { status: "loading" as const }],
    [
      "None yet",
      "No context use reported yet.",
      { status: "ready" as const, usageReporting: "reported" as const },
    ],
    [
      "Not reported",
      "This provider does not report context use.",
      { status: "ready" as const, usageReporting: "not-reported" as const },
    ],
    // A provider the host has not confirmed is not blamed for the silence.
    ["Not reported", "No context use reported.", { status: "ready" as const }],
  ])("says %s, and why, with no bar and no zero (%s)", (value, why, state) => {
    render(<Context fallback={{ limits: [] }} {...state} />);
    const row = screen.getByTitle(why);
    expect(row).toBeVisible();
    expect(row).toHaveTextContent(`Context${value}`);
    expect(row.querySelector(".dot-meter")).toBeNull();
    expect(screen.queryByText(/0%/)).toBeNull();
  });

  it("opens to what the thread has used, and stands aside for it where there is no context to tell", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<Context fallback={THIRD} folded={<p>Used by this thread</p>} />);
    expect(screen.queryByText("Used by this thread")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Context, 34 percent used" }));
    expect(screen.getByText("Used by this thread")).toBeVisible();
    unmount();

    render(
      <EnvironmentContextSection>
        <p>Used by this thread</p>
      </EnvironmentContextSection>,
    );
    expect(screen.queryByText("Context")).toBeNull();
    expect(screen.getByText("Used by this thread")).toBeVisible();
  });

  it("shows the same figure as the composer's context control", async () => {
    render(
      <Context fallback={THIRD}>
        <ComposerContextMeter />
      </Context>,
    );
    const figure = `${compactTokenCount(68_000)} of ${compactTokenCount(200_000)} (34%)`;
    expect(screen.getByRole("button", { name: (name) => name.includes(figure) })).toBeVisible();
    expect(screen.getByRole("button", { name: "Context, 34 percent used" })).toBeVisible();
  });

  it("reads the same beside Git as beside the thread, and never another thread's", () => {
    const beside = (subjectKey: string) => (
      <ComposerContextMeterProvider fallback={THIRD} status="ready" subjectKey="thread.checkout:a">
        <ComposerContextMeterGate enabled={false}>
          <EnvironmentContextSection subjectKey={subjectKey} />
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>
    );
    const { unmount } = render(beside("thread.checkout:a"));
    expect(screen.getByRole("button", { name: "Context, 34 percent used" })).toBeVisible();
    unmount();
    render(beside("thread.checkout:b"));
    expect(screen.queryByRole("button", { name: /^Context/ })).toBeNull();
  });
});

describe("Compact session in the Context row", () => {
  const { subject, modelLimits } = contextFixture();
  const names = { provider: () => "Codex at home", model: () => "GPT Test" };

  function controllerFor(
    state: Parameters<typeof compactionStateFixture>[1],
  ): SessionCompactionController {
    return {
      state: compactionStateFixture(subject, state),
      starting: false,
      stateUnknown: false,
      compact: vi.fn(async () => undefined),
      compactFirst: vi.fn(async () => "started" as const),
    };
  }

  const available = {
    compaction: { status: "available" },
    executor: {
      kind: "host",
      providerInstanceId: modelLimits.providerInstanceId,
      modelId: "gpt-test",
    },
  } as const;

  it("asks through the composer's own confirmation before compacting", async () => {
    const user = userEvent.setup();
    const controller = controllerFor(available);
    render(<Context compaction={{ controller, names }} fallback={MOST} />);
    const compact = screen.getByRole("button", { name: "Compact session…" });
    expect(compact.closest(".environment-item")).toContainElement(
      screen.getByRole("button", { name: "Context, 60 percent used" }),
    );
    await user.click(compact);
    const confirm = screen.getByRole("dialog", { name: "Compact this session?" });
    expect(controller.compact).not.toHaveBeenCalled();
    await user.click(within(confirm).getByRole("button", { name: "Compact session" }));
    expect(controller.compact).toHaveBeenCalledOnce();
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Compact this session?" })).toBeNull(),
    );
  });

  it("keeps the button for a refusal the person can wait out, with the host's reason", async () => {
    const user = userEvent.setup();
    const controller = controllerFor({ compaction: { status: "refused", reason: "turn-running" } });
    render(<Context compaction={{ controller, names }} fallback={MOST} />);
    const compact = screen.getByRole("button", { name: "Compact session…" });
    expect(compact).toHaveAttribute("aria-disabled", "true");
    expect(compact).toHaveAccessibleDescription("A reply is running.");
    await user.click(compact);
    expect(screen.queryByRole("dialog", { name: "Compact this session?" })).toBeNull();
  });

  it("waits inside the opened row while most of the context is free", async () => {
    const user = userEvent.setup();
    const controller = controllerFor(available);
    render(<Context compaction={{ controller, names }} fallback={THIRD} />);
    const row = screen.getByRole("button", { name: "Context, 34 percent used" });
    expect(screen.queryByRole("button", { name: "Compact session…" })).toBeNull();
    await user.click(row);
    await user.click(screen.getByRole("button", { name: "Compact session…" }));
    expect(screen.getByRole("dialog", { name: "Compact this session?" })).toBeVisible();
  });

  it("stands on the row where the host cannot say how full the context is", () => {
    const controller = controllerFor(available);
    render(
      <Context
        compaction={{ controller, names }}
        fallback={{ limits: [], contextTokens: 68_000 }}
      />,
    );
    expect(screen.getByRole("button", { name: "Compact session…" })).toBeVisible();
  });
});
