import { render, screen } from "@testing-library/react";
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
    expect(screen.getByText("34% used")).toBeVisible();
    expect(screen.getByText("68K / 200K")).toBeVisible();
    expect(screen.getByRole("meter")).toHaveAttribute("aria-valuenow", "34");
    expect(screen.queryByRole("button", { name: "Context" })).toBeNull();
  });

  it("shows each category's tokens and share of the window without a hover", () => {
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
    const rows = screen.getAllByRole("listitem");
    expect(rows[0]).toHaveTextContent(/System tools\s*8K\s*8%/);
    expect(rows[1]).toHaveTextContent(/Messages\s*4K\s*4%/);
  });

  it("shows the used figure and no share or meter when the provider names no maximum", () => {
    render(<Context fallback={{ limits: [], contextTokens: 5_000 }} />);
    expect(screen.getByText("5K used")).toBeVisible();
    expect(screen.queryByText(/%/)).toBeNull();
    expect(screen.queryByRole("meter")).toBeNull();
  });

  it("says once that nothing is reported, with no meter and no zero, and blames no provider it has not confirmed", () => {
    render(<Context fallback={{ limits: [] }} />);
    expect(screen.getByText("No context use reported.")).toBeVisible();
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
    expect(screen.getByText("68K / 200K")).toBeVisible();
  });
});
