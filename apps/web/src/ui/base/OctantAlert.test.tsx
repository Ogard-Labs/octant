import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { OctantButton } from "./OctantButton";
import { OctantAlert } from "./OctantAlert";

describe("OctantAlert", () => {
  it("announces a warning with a title and keeps its action keyboard accessible", async () => {
    const retry = vi.fn();
    render(
      <OctantAlert
        action={
          <OctantButton onClick={retry} type="button">
            Retry
          </OctantButton>
        }
        title="Projections unavailable"
        tone="warning"
      >
        <p>Could not read the board.</p>
      </OctantAlert>,
    );

    expect(screen.getByRole("alert")).toHaveAttribute("data-tone", "warning");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Projections unavailableCould not read the board.Retry",
    );
    screen.getByRole("button", { name: "Retry" }).focus();
    await userEvent.setup().keyboard("{Enter}");
    expect(retry).toHaveBeenCalledOnce();
  });

  it("draws the standard Retry, first of its actions, and holds it while a retry runs", async () => {
    const user = userEvent.setup();
    const retry = vi.fn();
    const alert = (busy: boolean) => (
      <OctantAlert
        action={<OctantButton type="button">Open Settings</OctantButton>}
        onRetry={retry}
        retryDisabled={busy}
        tone="danger"
      >
        Couldn't load the board.
      </OctantAlert>
    );
    const { rerender } = render(alert(false));
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Retry",
      "Open Settings",
    ]);
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledExactlyOnceWith();
    rerender(alert(true));
    expect(screen.getByRole("button", { name: "Retry" })).toBeDisabled();
  });

  it("announces successful information without urgent alert semantics", () => {
    render(
      <OctantAlert tone="success">
        <p>Export is ready.</p>
      </OctantAlert>,
    );
    expect(screen.getByRole("status")).toHaveAttribute("data-tone", "success");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("draws a neutral alert's icon in the quiet ink, a warning's in the strong ink and never amber, and a failure's in red", () => {
    const system = readFileSync(join(process.cwd(), "src/styles/octant.css"), "utf8");
    const tone = (selector: string) =>
      new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\="]/g, "\\$&")} \\{([^}]*)\\}`).exec(
        system,
      )?.[1] ?? "";
    // The tone is one property the icon and its dot read; nothing else on the
    // card changes colour, so no tone tints the fill or the edge.
    expect(tone(".callout")).toContain("--callout-tone: var(--oct-meta);");
    expect(tone('.callout[data-tone="warning"]')).toContain(
      "--callout-tone: var(--oct-fg-strong);",
    );
    expect(tone('.callout[data-tone="danger"]')).toContain("--callout-tone: var(--oct-danger-fg);");
    expect(tone(".callout > svg")).toContain("color: var(--callout-tone);");
    expect(tone('.callout[data-tone="warning"]')).not.toMatch(/background|border/);
    render(<OctantAlert>Plain.</OctantAlert>);
    expect(screen.getByRole("status")).toHaveAttribute("data-tone", "neutral");
  });
});
