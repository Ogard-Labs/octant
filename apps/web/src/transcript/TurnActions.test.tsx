import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { PickerGroup } from "@octant/domain";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { TurnActions } from "./TurnActions";
import { turnTimeTitle } from "./TurnHeader";

const at = "2026-01-02T03:04:05.000Z";
const ACCOUNT = {
  instance: { id: "account-1", driverKind: "codex", displayName: "Work account" },
  sections: [{ models: [{ model: { id: "model-1", displayName: "Model one" } }] }],
} as unknown as PickerGroup;

describe("TurnActions", () => {
  it("shows the time and forks from the latest reply at rest", () => {
    const onFork = vi.fn();
    const { container } = render(
      <TurnActions at={at} copyValue="Answer" latest onFork={onFork} outcome="completed" />,
    );
    expect(container.querySelector(".turn-actions")).toHaveAttribute("data-latest", "true");
    expect(
      screen.getAllByTitle(turnTimeTitle(at) ?? "").some((element) => element.tagName === "TIME"),
    ).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Fork from here" }));
    expect(onFork).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Copy message" })).toBeInTheDocument();
  });

  it("names who answered, when and for how long, in one line before the actions", () => {
    const { container } = render(
      <TurnActions
        answeredBy={{ providerInstanceId: "account-1", modelId: "model-1" }}
        at={at}
        copyValue="Answer"
        latest={false}
        outcome="completed"
        providerGroups={[ACCOUNT]}
        workedFor="Worked for 1m 5s"
      />,
    );
    const facts = container.querySelector(".turn-actions__facts");
    expect([...(facts?.children ?? [])].map((part) => part.className)).toEqual([
      "turn-actions__model",
      "turn-time",
      "turn-actions__worked-for",
    ]);
    const model = screen.getByTitle("Work account — Model one");
    expect(model).toHaveTextContent("Model one");
    expect(model.querySelector(".provider-glyph")).toBeInTheDocument();
    expect(facts?.nextElementSibling).toContainElement(
      screen.getByRole("button", { name: "Copy message" }),
    );
  });

  it("names a model its endpoint only gives an id for as the composer does", () => {
    const gateway = {
      ...ACCOUNT,
      sections: [
        { models: [{ model: { id: "claude-opus-5-5", displayName: "claude-opus-5-5" } }] },
      ],
    } as unknown as PickerGroup;
    const line = (groups: ReadonlyArray<PickerGroup>) =>
      render(
        <TurnActions
          answeredBy={{ providerInstanceId: "account-1", modelId: "claude-opus-5-5" }}
          latest
          outcome="completed"
          providerGroups={groups}
        />,
      ).container.querySelector(".turn-actions__model");
    expect(line([gateway])).toHaveTextContent(/^Claude Opus 5\.5$/);
    // Also once the picker no longer lists it.
    expect(line([])).toHaveTextContent(/^Claude Opus 5\.5$/);
  });

  it("names the model a Default entry stands for, as the composer does", () => {
    const standing = {
      ...ACCOUNT,
      sections: [{ models: [{ model: { id: "default", displayName: "Default (Model one)" } }] }],
    } as unknown as PickerGroup;
    const { container } = render(
      <TurnActions
        answeredBy={{ providerInstanceId: "account-1", modelId: "default" }}
        at={at}
        latest
        outcome="completed"
        providerGroups={[standing]}
      />,
    );
    expect(container.querySelector(".turn-actions__model")?.textContent).toBe("Model one");
  });

  it("leaves out what the turn did not record", () => {
    const { container } = render(<TurnActions latest outcome="completed" />);
    expect(container.querySelector(".turn-actions__facts")).toBeEmptyDOMElement();
  });

  it("shows the time of a failed reply", () => {
    render(<TurnActions at={at} latest outcome="failed" />);
    expect(document.querySelector("time")).not.toBeNull();
  });

  it("keeps an older reply's words at rest, and its actions in place until hover", () => {
    const { container } = render(
      <TurnActions at={at} copyValue="Answer" latest={false} outcome="completed" />,
    );
    expect(container.querySelector(".turn-actions")).toHaveAttribute("data-latest", "false");
    expect(container.querySelector("time")).toBeInTheDocument();
    const css = readFileSync(resolve(import.meta.dirname, "../styles/components.css"), "utf8");
    // The line itself never fades; only its buttons do, and they keep their room.
    expect(css.match(/^\.turn-actions \{[^}]*\}/m)?.[0]).toMatch(/min-height: 28px/);
    expect(css.match(/^\.turn-actions \{[^}]*\}/m)?.[0]).not.toMatch(/opacity|display: none/);
    expect(css.match(/^\.turn-actions__buttons \{[^}]*\}/m)?.[0]).toMatch(/opacity: 0;/);
  });

  it("draws no row while the reply is still working", () => {
    const { container } = render(<TurnActions at={at} latest outcome="running" />);
    expect(container.querySelector(".turn-actions")).toBeNull();
  });

  it("offers to run the reply again where the host supports it", () => {
    const onRegenerate = vi.fn();
    render(<TurnActions latest onRegenerate={onRegenerate} outcome="completed" />);
    fireEvent.click(screen.getByRole("button", { name: "Regenerate response" }));
    expect(onRegenerate).toHaveBeenCalledOnce();
  });
});
