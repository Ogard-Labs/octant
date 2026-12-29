import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ZenThreadElement } from "./ZenThreadElement";
import { entry } from "./ZenThreadPicker.test-fixture";

describe("ZenThreadElement", () => {
  it("keeps exact source identity visible without leaving Zen", () => {
    render(<ZenThreadElement entry={entry} sourceContext={entry.sourceContext} />);

    expect(screen.getByText("This Mac · AuroraDocs")).toBeInTheDocument();
    // The card's head names the thread and the model that answers.
    expect(screen.queryByText("Release blocker")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Continue Release blocker/i }),
    ).not.toBeInTheDocument();
  });

  it("shows immutable raw identity when the source becomes unavailable", () => {
    render(<ZenThreadElement sourceContext={entry.sourceContext} />);

    expect(screen.getByText("Source unavailable")).toBeInTheDocument();
    expect(screen.getByText(new RegExp(String(entry.threadId)))).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Continue/ })).not.toBeInTheDocument();
  });

  it("hosts the thread's own conversation in the card without leaving the space", () => {
    render(
      <ZenThreadElement
        entry={entry}
        live={{ status: "streaming", surface: <p>Live transcript for Release blocker</p> }}
        sourceContext={entry.sourceContext}
      />,
    );

    expect(screen.getByText("Live transcript for Release blocker")).toBeInTheDocument();
    expect(screen.getByText(/This Mac · AuroraDocs/i)).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Continue Release blocker/i }),
    ).not.toBeInTheDocument();
  });

  it("says a card stopped streaming rather than presenting stale text as live", () => {
    render(
      <ZenThreadElement
        entry={entry}
        live={{ status: "paused", reason: "budget" }}
        sourceContext={entry.sourceContext}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(/paused/i);
    expect(screen.getByRole("status")).toHaveTextContent(/other cards/i);
  });

  it("explains a card paused by being panned out of sight", () => {
    render(
      <ZenThreadElement
        entry={entry}
        live={{ status: "paused", reason: "off-screen" }}
        sourceContext={entry.sourceContext}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(/out of view/i);
  });

  it("says that its thread waits, and not why the card is paused, and opens the thread", () => {
    const onOpenThread = vi.fn();
    const card = (asks?: "approval" | "user-input") => (
      <ZenThreadElement
        asks={asks}
        entry={entry}
        live={{ status: "paused", reason: "budget" }}
        onOpenThread={onOpenThread}
        sourceContext={entry.sourceContext}
      />
    );
    const { rerender } = render(card());
    const said = screen.getByRole("status");
    expect(said).toHaveTextContent(/^Paused while other cards are streaming/);

    rerender(card("user-input"));
    // The same region, so the change is read aloud.
    expect(screen.getByRole("status")).toBe(said);
    expect(said).toHaveTextContent(/^This thread is waiting for your answer\.\s*Open thread$/);
    const line = screen.getByRole("button", {
      name: "This thread is waiting for your answer. Open thread",
    });
    // The card with the focus is live, and would draw its thread in the line's
    // place: before the press was done, or as Tab reached the line.
    expect(fireEvent.mouseDown(line)).toBe(false);
    expect(line).toHaveAttribute("tabindex", "-1");
    fireEvent.click(line);
    expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(entry);

    rerender(card());
    expect(said).toHaveTextContent(/^Paused while other cards are streaming/);
  });

  it("says that its thread waits where the window can open no thread", () => {
    render(
      <ZenThreadElement
        asks="approval"
        entry={entry}
        live={{ status: "paused", reason: "off-screen" }}
        sourceContext={entry.sourceContext}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      /^This thread is waiting for your answer\.$/,
    );
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("styles its own lines and none of the thread's inside it", () => {
    // Any `p` under the card took the reply's paragraphs with it: 13px and quiet
    // over lists at the reading size.
    const zen = readFileSync(resolve(process.cwd(), "src/styles/zen.css"), "utf8");
    expect(zen).not.toMatch(/\.zen-thread-element(?:__surface)? (?:p|code)\b/);
    expect(zen).toMatch(/\.zen-thread-element > p,/);
  });
});
