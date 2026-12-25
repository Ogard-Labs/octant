import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { ComposerContextMeter } from "../context/ComposerContextMeter";
import {
  ComposerContextMeterGate,
  ComposerContextMeterProvider,
  type ComposerContextUsageFallback,
} from "../context/composerContextMeterScope";
import { compactTokenCount } from "../context/contextInspectorModel";
import { EnvironmentContextSection } from "./EnvironmentContextSection";

function Context(props: {
  readonly fallback?: ComposerContextUsageFallback;
  readonly children?: ReactNode;
}) {
  return (
    <ComposerContextMeterProvider
      {...(props.fallback === undefined ? {} : { fallback: props.fallback })}
      status="ready"
      subjectKey="code-thread:a"
    >
      <ComposerContextMeterGate enabled>
        <EnvironmentContextSection />
        {props.children}
      </ComposerContextMeterGate>
    </ComposerContextMeterProvider>
  );
}

describe("the Context group", () => {
  it("shows the share, the figures and a meter when the provider names a maximum", () => {
    render(<Context fallback={{ limits: [], contextTokens: 68_000, contextWindow: 200_000 }} />);
    expect(screen.getByText("Current context")).toBeVisible();
    expect(screen.getByText("34% used")).toBeVisible();
    expect(screen.getByText("68K of 200K tokens")).toBeVisible();
    expect(screen.getByRole("meter")).toHaveAttribute("aria-valuenow", "34");
    expect(screen.queryByRole("button", { name: "Context" })).toBeNull();
  });

  it("reveals category tokens and shares on demand without hiding the session total", async () => {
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
    const details = screen.getByRole("button", { name: "Context details" });
    expect(details).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("listitem")).toBeNull();
    await user.click(details);
    expect(details).toHaveAttribute("aria-expanded", "true");
    const rows = screen.getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent(/System tools\s*8K\s*8%/);
    expect(rows[1]).toHaveTextContent(/Messages\s*4K\s*4%/);
    await user.click(details);
    expect(screen.queryByRole("listitem")).toBeNull();
    expect(screen.getByText("12K of 100K tokens")).toBeVisible();
  });

  it("claims no current context when the provider names no maximum", () => {
    render(<Context fallback={{ limits: [], contextTokens: 5_000 }} />);
    expect(screen.queryByText("Current context")).toBeNull();
    expect(screen.queryByText("5K used")).toBeNull();
    expect(screen.queryByText(/%/)).toBeNull();
    expect(screen.queryByRole("meter")).toBeNull();
  });

  it("says once that nothing is reported, with no meter and no zero, and blames no provider it has not confirmed", () => {
    render(<Context fallback={{ limits: [] }} />);
    const row = screen.getByTitle("No context use reported.");
    expect(row).toBeVisible();
    expect(row).toHaveTextContent(/^Current context\s*Not reported$/);
    expect(screen.queryByText(/does not report/)).toBeNull();
    expect(screen.queryByRole("meter")).toBeNull();
    expect(screen.queryByText(/0%/)).toBeNull();
  });

  it("shows the same figure as the composer's context control", () => {
    render(
      <Context fallback={{ limits: [], contextTokens: 68_000, contextWindow: 200_000 }}>
        <ComposerContextMeter />
      </Context>,
    );
    const figure = `${compactTokenCount(68_000)} of ${compactTokenCount(200_000)} (34%)`;
    expect(screen.getByRole("button", { name: (name) => name.includes(figure) })).toBeVisible();
    expect(screen.getByText("34% used")).toBeVisible();
    expect(screen.getByText("68K of 200K tokens")).toBeVisible();
  });

  it("reads the same beside Git as beside the thread, and never another thread's", () => {
    const fallback = { limits: [], contextTokens: 68_000, contextWindow: 200_000 };
    const { unmount } = render(
      <ComposerContextMeterProvider fallback={fallback} status="ready" subjectKey="code-thread:a">
        <ComposerContextMeterGate enabled={false}>
          <EnvironmentContextSection subjectKey="code-thread:a" />
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>,
    );
    expect(screen.getByText("34% used")).toBeVisible();
    unmount();
    render(
      <ComposerContextMeterProvider fallback={fallback} status="ready" subjectKey="code-thread:a">
        <ComposerContextMeterGate enabled={false}>
          <EnvironmentContextSection subjectKey="code-thread:b" />
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>,
    );
    expect(screen.queryByText("34% used")).toBeNull();
  });
});
