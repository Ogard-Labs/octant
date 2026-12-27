import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { threadRowState } from "../projects/threadRowState";
import {
  projectMarks,
  projectNameMatches,
  SidebarSearchResultsList,
} from "./SidebarSearchResultsList";

const NOW = Date.parse("2026-08-18T09:00:00.000Z");
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

afterEach(cleanup);

describe("a search result's state", () => {
  const drawn = (state: Partial<Parameters<typeof threadRowState>[0]>) => {
    const row = {
      key: "code:thread",
      mode: "code" as const,
      threadId: "thread",
      title: "Fix composer focus",
      titleMatches: [],
      folderLabel: "Octant",
      archived: false,
      lines: [],
      moreMatches: 0,
      opens: {} as never,
    };
    render(
      <SidebarSearchResultsList
        cursor={{ activeKey: undefined, setActiveKey: vi.fn() }}
        results={{ live: [row], archived: [], threadCount: 1, matchCount: 1, truncated: false }}
        search={{
          query: "focus",
          onQueryChange: vi.fn(),
          contentStatus: "idle",
          onOpen: vi.fn(),
          onShowAll: vi.fn(),
          stateOf: () =>
            threadRowState({ activity: "idle", unread: false, woke: false, now: NOW, ...state })
              .state,
        }}
      />,
    );
  };

  it("draws the row's own word and keeps the longer words in its name and tooltip", () => {
    drawn({ activity: "attention", awaitingKind: "approval", updatedAt: minutesAgo(5) });
    expect(screen.getByText("Needs you").closest("[aria-hidden='true']")).not.toBeNull();
    expect(screen.getByTitle("Needs you: permission")).toBeVisible();
    expect(screen.getByTitle("Needs you: permission").querySelector("svg")).not.toBeNull();
    expect(screen.getByRole("option", { name: /Needs you: permission/ })).toBeVisible();
  });

  it("puts the state under the title, before the Project, and the time at that line's end", () => {
    drawn({ activity: "working", startedAt: minutesAgo(9) });
    const place = screen.getByTitle("Working 9m").parentElement;
    expect(place?.firstElementChild).toBe(screen.getByTitle("Working 9m"));
    expect(place).toHaveTextContent(/Octant9m$/);
    expect(screen.getByText("Fix composer focus").parentElement).toHaveTextContent(
      /^Fix composer focus$/,
    );
  });
});

describe("a search result's Project name", () => {
  it("marks where each word searched for stands in it, whatever its case", () => {
    expect(projectNameMatches("Artifact fixtures", "canvas")).toEqual([{ start: 0, end: 6 }]);
    expect(projectNameMatches("Artifact fixtures", "fix can")).toEqual([
      { start: 0, end: 3 },
      { start: 7, end: 10 },
    ]);
  });

  it("marks nothing in a name the words do not reach", () => {
    expect(projectNameMatches("Artifact fixtures", "deck")).toEqual([]);
    expect(projectNameMatches("Artifact fixtures", "  ")).toEqual([]);
  });

  it("is marked only on a row that matched nothing else, so a mark says why the row is listed", () => {
    const row = { folderLabel: "Artifact fixtures", titleMatches: [], lines: [] };
    expect(projectMarks(row, "canvas")).toEqual([{ start: 0, end: 6 }]);
    expect(projectMarks({ ...row, titleMatches: [{ start: 0, end: 6 }] }, "canvas")).toEqual([]);
    expect(
      projectMarks(
        { ...row, lines: [{ text: "an artifact beside", matchRanges: [{ start: 2, end: 8 }] }] },
        "canvas",
      ),
    ).toEqual([]);
  });
});
