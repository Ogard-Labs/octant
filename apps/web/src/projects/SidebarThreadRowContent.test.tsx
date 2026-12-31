import { DEFAULT_SIDEBAR_ROW_LAYOUTS } from "@octant/contracts/shell";
import { restingSidebarRowLayout } from "@octant/domain";
import { render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { SidebarThreadRowState } from "./SidebarThreadRowContent";
import { ProjectIconContext } from "./ProjectIcon";
import { iconSourceFor } from "./projectIcon.test-support";
import { threadRowState, threadRowTime } from "./threadRowState";
import {
  middleTruncate,
  SidebarThreadRowContent,
  sidebarThreadRowLabel,
  similarTitles,
} from "./SidebarThreadRowContent";

const working: SidebarThreadRowState = {
  status: "working",
  text: "Working 14m",
  word: "Working",
  tone: "progress",
  glyph: "spinner",
};
const permission: SidebarThreadRowState = {
  status: "attention",
  text: "Needs you: permission",
  word: "Needs you",
  tone: "held",
  glyph: "needs-you",
};
const input: SidebarThreadRowState = {
  status: "attention",
  text: "Needs you: input",
  word: "Needs you",
  tone: "held",
  glyph: "needs-you",
};
const ready: SidebarThreadRowState = {
  status: "unread",
  text: "Finished",
  word: "Finished",
  tone: "positive",
  glyph: "check-circle",
};

const pullRequest = {
  identity: { number: 1205 },
  state: "open",
} as never;

describe("SidebarThreadRowContent Project icon", () => {
  const projectId = "20000000-0000-4000-8000-0000000000aa";

  function rows(source: ReturnType<typeof iconSourceFor>["source"], ids: ReadonlyArray<string>) {
    return render(
      <ProjectIconContext.Provider value={source}>
        {ids.map((id, index) => (
          <div key={index}>
            <SidebarThreadRowContent
              projectId={id}
              projectName="Harbor"
              title={`Thread ${String(index)}`}
            />
          </div>
        ))}
      </ProjectIconContext.Provider>,
    );
  }

  it("draws the Project's image in the chip when the host has an icon", async () => {
    const { source } = iconSourceFor([projectId]);
    const { container } = rows(source, [projectId]);
    await waitFor(() => expect(container.querySelector("img.project-icon")).not.toBeNull());
  });

  it("keeps the Project's own mark when the host has no icon", async () => {
    const { fetcher, source } = iconSourceFor([]);
    const { container } = rows(source, [projectId]);
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(1));
    expect(container.querySelector("img.project-icon")).toBeNull();
    expect(container.querySelector(".project-mark")).toHaveAttribute("data-scene");
  });

  it("asks for nothing on a thread with no Project", () => {
    const { fetcher, source } = iconSourceFor([projectId]);
    const { container } = rows(source, [undefined as never]);
    expect(fetcher).not.toHaveBeenCalled();
    expect(container.querySelector("svg.octant-icon-folder")).not.toBeNull();
  });

  it("makes one icon request for many thread rows in the same Project", async () => {
    const { fetcher, source } = iconSourceFor([projectId]);
    const { container } = rows(
      source,
      Array.from({ length: 25 }, () => projectId),
    );
    await waitFor(() => expect(container.querySelectorAll("img.project-icon")).toHaveLength(25));
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe("SidebarThreadRowContent", () => {
  it("puts the title first with its age at the end, and the Project, branch and pull request on a quiet line beneath", () => {
    const { container } = render(
      <SidebarThreadRowContent
        age={{ label: "3h", title: "3 hours ago" }}
        checkout={{ checkoutKind: "managed-worktree", label: "fix-full-access" }}
        projectName="octant"
        pullRequest={pullRequest}
        title="Approvals in side chat"
      />,
    );

    const lines = container.querySelector(".sidebar-navigation__thread-copy")?.children;
    expect(lines?.[0]).toHaveClass("sidebar-navigation__thread-main");
    expect(lines?.[1]).toHaveClass("sidebar-navigation__thread-context");
    expect(lines).toHaveLength(2);
    expect(container.querySelector(".sidebar-navigation__thread-title")).toHaveTextContent(
      /^Approvals in side chat$/,
    );
    expect(container.querySelector(".sidebar-navigation__thread-main")).toHaveTextContent(
      /^Approvals in side chat3h$/,
    );
    const quiet = container.querySelector(".sidebar-navigation__thread-context");
    expect(quiet).toHaveTextContent("octant");
    expect(quiet).toHaveTextContent("fix-full-access");
    expect(quiet).toHaveTextContent("#1205");
    expect(quiet).not.toHaveTextContent("3h");
  });

  it.each([
    {
      name: "Working",
      state: working,
      activity: "working",
      glyph: ".octant-spinner",
    },
    { name: "Needs you", state: permission, activity: "attention", glyph: "svg" },
    { name: "Needs you", state: input, activity: "attention", glyph: "svg" },
    { name: "Finished", state: ready, activity: "unread", glyph: "svg" },
    {
      name: "Snooze ended",
      state: {
        status: "woke",
        text: "Snooze ended",
        word: "Snooze ended",
        tone: "neutral",
        glyph: "clock",
      },
      activity: "woke",
      glyph: "svg",
    },
    {
      name: "Limited",
      state: {
        status: "limited",
        text: "Limited 2h",
        word: "Limited",
        tone: "held",
        glyph: "alert",
      },
      activity: "limited",
      glyph: "svg",
    },
  ] as const)(
    "puts $name and its glyph at the end of the second line, in the state's colour, and only the time and the title on the first",
    ({ name, state, activity, glyph }) => {
      const { container } = render(
        <SidebarThreadRowContent
          age={{ label: "14m" }}
          projectName="octant"
          state={state}
          title="Fix the editor return key"
        />,
      );
      const main = container.querySelector(".sidebar-navigation__thread-main");
      expect(main).toHaveTextContent(/^Fix the editor return key14m$/);
      expect(main?.querySelector("svg, .octant-spinner")).toBeNull();
      const word = container.querySelector(".sidebar-navigation__thread-context")?.lastElementChild;
      expect(word).toHaveClass("sidebar-navigation__thread-word");
      expect(word).toHaveTextContent(new RegExp(`^${name}$`));
      expect(word).toHaveAttribute("data-activity", activity);
      expect(word).toHaveAttribute("title", state.text);
      expect(word?.querySelector(glyph)).not.toBeNull();
    },
  );

  it("draws no word for a row with no state", () => {
    const { container } = render(
      <SidebarThreadRowContent age={{ label: "3h" }} projectName="octant" title="Fix it" />,
    );
    expect(container.querySelector(".sidebar-navigation__thread-word")).toBeNull();
    expect(container.querySelector(".sidebar-navigation__thread-main")).toHaveTextContent(
      /^Fix it3h$/,
    );
  });

  it("opens no second line for a row that names no place and carries no marks", () => {
    const { container } = render(
      <SidebarThreadRowContent age={{ label: "2m" }} title="Fix the editor return key" />,
    );
    expect(container.querySelector(".sidebar-navigation__thread-context")).toBeNull();
    expect(container.querySelector(".sidebar-navigation__thread-main")).toHaveTextContent("2m");
    expect(container.querySelector(".sidebar-navigation__thread-detail")).toBeNull();
  });

  it("puts the provider at the end of the quiet line, or of the title line when the row has none", () => {
    const provider = { displayName: "Codex", driverKind: "codex" } as never;
    const { container, rerender } = render(
      <SidebarThreadRowContent provider={provider} title="Fix the editor return key" />,
    );
    expect(container.querySelector(".sidebar-navigation__thread-context")).toBeNull();
    expect(
      container.querySelector(
        ".sidebar-navigation__thread-main > .sidebar-navigation__thread-provider",
      ),
    ).toHaveAttribute("title", "Codex");

    rerender(
      <SidebarThreadRowContent
        checkout={{ checkoutKind: "managed-worktree", label: "fix-return" }}
        provider={provider}
        pullRequest={pullRequest}
        title="Fix the editor return key"
      />,
    );
    expect(
      container.querySelector(
        ".sidebar-navigation__thread-context > .sidebar-navigation__thread-provider:last-child",
      ),
    ).toHaveAttribute("title", "Codex");
    expect(
      container.querySelector(
        ".sidebar-navigation__thread-main .sidebar-navigation__thread-provider",
      ),
    ).toBeNull();
    expect(container.querySelector(".sidebar-navigation__thread-detail")).toBeNull();
  });

  it("says what a running turn is doing on its own line, and on which server", () => {
    const { container, rerender } = render(
      <SidebarThreadRowContent
        activity="Running bench.ts"
        host="studio-linux"
        projectName="octant"
        state={{ ...working, text: "Working 9m" }}
        title="Journal replay benchmark"
      />,
    );
    const lines = container.querySelector(".sidebar-navigation__thread-copy")?.children;
    expect(lines).toHaveLength(3);
    expect(lines?.[2]).toHaveClass("sidebar-navigation__thread-detail");
    expect(lines?.[2]).toHaveTextContent(/^Running bench\.tsstudio-linux$/);
    expect(screen.getByTitle("On studio-linux")).toBeInTheDocument();

    rerender(
      <SidebarThreadRowContent
        activity="Editing composerThreadDraft.ts"
        projectName="octant"
        state={{ ...working, text: "Working 4m" }}
        title="Composer draft restore"
      />,
    );
    expect(container.querySelector(".sidebar-navigation__thread-detail")).toHaveTextContent(
      /^Editing composerThreadDraft\.ts$/,
    );
    expect(container.querySelector(".sidebar-navigation__thread-host")).toBeNull();
  });

  it("names a worker's coordinator on a third line and marks a coordinator in place of its provider", () => {
    const { container, rerender } = render(
      <SidebarThreadRowContent
        coordinatorName="Backlog"
        projectName="octant"
        provider={{ displayName: "Claude", driverKind: "claude" }}
        title="Fix the flaky test"
      />,
    );
    const lines = container.querySelector(".sidebar-navigation__thread-copy")?.children;
    expect(lines?.[2]).toHaveClass("sidebar-navigation__thread-detail");
    expect(lines?.[2]).toHaveTextContent("Backlog");
    expect(lines?.[1]).not.toHaveTextContent("Backlog");

    rerender(
      <SidebarThreadRowContent
        coordinator
        provider={{ displayName: "Claude", driverKind: "claude" }}
        title="Backlog"
      />,
    );
    expect(screen.getByRole("img", { name: "Coordinator" })).toBeInTheDocument();
    expect(container.querySelector(".sidebar-navigation__thread-provider")).toHaveAttribute(
      "title",
      "Coordinator",
    );
  });

  it("ends a one-line row with its state's word after the time", () => {
    const { container } = render(
      <SidebarThreadRowContent age={{ label: "5m" }} state={ready} title="Fix it" />,
    );
    expect(container.querySelector(".sidebar-navigation__thread-main")).toHaveTextContent(
      /^Fix it5mFinished$/,
    );
    expect(container.querySelector(".sidebar-navigation__thread-unread-dot")).toBeNull();
  });
});

describe("SidebarThreadRowContent counted marks", () => {
  it("reads a row with 22 pull requests as one mark counted +21 in the open colour", () => {
    render(
      <SidebarThreadRowContent morePullRequests={21} pullRequest={pullRequest} title="Phone app" />,
    );
    const mark = screen.getByRole("img", {
      name: "pull request #1205 open and 21 more pull requests",
    });
    expect(mark).toHaveAttribute("data-pr-state", "open");
    expect(mark).toHaveTextContent(/^#1205\+21$/);
    expect(mark).toHaveAttribute("title", "Pull request #1205 · open and 21 more pull requests");
  });

  it("says a pull request's checks in the pull request list's words in its tooltip", () => {
    for (const [checks, words] of [
      ["passing", "checks passing"],
      ["failing", "checks failing"],
      ["pending", "checks pending"],
    ] as const) {
      const { unmount } = render(
        <SidebarThreadRowContent
          pullRequest={{ identity: { number: 1205 }, state: "open", checks } as never}
          title="Phone app"
        />,
      );
      expect(screen.getByRole("img", { name: "pull request #1205 open" })).toHaveAttribute(
        "title",
        `Pull request #1205 · open · ${words}`,
      );
      unmount();
    }
  });

  it("shows a thread's touched issues as a count, and folds the key of the issue it belongs to into the same chip", () => {
    const { rerender } = render(<SidebarThreadRowContent issueCount={25} title="Phone app" />);
    expect(screen.getByRole("img", { name: "25 issues" })).toHaveTextContent(/^25$/);
    expect(screen.getByRole("img", { name: "25 issues" })).toHaveAttribute(
      "title",
      "Wrote to 25 issues",
    );

    rerender(
      <SidebarThreadRowContent
        issueCount={3}
        issueKey={{ reference: "OCT-1001", name: "Linear issue OCT-1001, Phone app, In Progress" }}
        title="Phone app"
      />,
    );
    // One ticket, the key, then the others counted, as the pull request reads.
    const chip = screen.getByRole("img", { name: "issue OCT-1001 and 3 issues" });
    expect(chip).toHaveTextContent(/^OCT-1001\+3$/);
    expect(chip.querySelectorAll("svg")).toHaveLength(1);
    // The key and the count are one part, so a row too narrow for both keeps
    // the ticket and never a key without its count.
    expect(chip.children).toHaveLength(2);
    expect(chip.lastElementChild).toHaveTextContent(/^OCT-1001\+3$/);
    expect(chip).toHaveAttribute(
      "title",
      "Linear issue OCT-1001, Phone app, In Progress · Wrote to 3 issues besides OCT-1001",
    );
    expect(screen.queryByRole("img", { name: "and 3 issues" })).toBeNull();

    rerender(
      <SidebarThreadRowContent
        issueKey={{ reference: "OCT-1001", name: "Linear issue OCT-1001, Phone app, In Progress" }}
        title="Phone app"
      />,
    );
    const key = screen.getByRole("img", { name: "issue OCT-1001" });
    expect(key).toHaveTextContent(/^OCT-1001$/);
    expect(key).toHaveAttribute("title", "Linear issue OCT-1001, Phone app, In Progress");
  });

  it("shows how many layers a stacked pull request's stack has", () => {
    render(
      <SidebarThreadRowContent
        pullRequest={pullRequest}
        stack={{ position: 2, size: 3, parent: 1204 }}
        title="Stacked"
      />,
    );
    const stack = screen.getByRole("img", { name: "in a stack of 3" });
    expect(stack).toHaveTextContent(/^3$/);
    expect(stack).toHaveAttribute("title", "Layer 2 of 3 of a stack, on #1204");
  });

  it("opens no second line for a thread with no pull requests, stack or issues", () => {
    const { container } = render(<SidebarThreadRowContent issueCount={0} title="Quiet" />);
    expect(container.querySelector(".sidebar-navigation__thread-context")).toBeNull();
    expect(container.querySelector(".sidebar-navigation__thread-detail")).toBeNull();
  });
});

describe("sidebarThreadRowLabel", () => {
  it("reads the title, the Project, the branch, the pull request and then the state", () => {
    expect(
      sidebarThreadRowLabel({
        title: "Fix the editor return key",
        projectName: "octant",
        branch: "fix-return",
        pullRequest,
        state: "Working 14m",
        age: "3h",
      }),
    ).toBe("Fix the editor return key, octant, fix-return, pull request #1205 open, Working 14m");
  });

  it("names every counted mark in the row's one name, after the pull request", () => {
    expect(
      sidebarThreadRowLabel({
        title: "Phone app",
        pullRequest,
        morePullRequests: 21,
        stack: { position: 1, size: 2 },
        issueKey: { reference: "OCT-1001" },
        issueCount: 24,
        age: "3h",
      }),
    ).toBe(
      "Phone app, pull request #1205 open and 21 more pull requests, in a stack of 2, issue OCT-1001 and 24 issues, 3h",
    );
  });

  it("reads a working row's activity and then its server after the state", () => {
    expect(
      sidebarThreadRowLabel({
        title: "Journal replay benchmark",
        projectName: "octant",
        host: "studio-linux",
        state: "Working",
        activity: "Running bench.ts",
      }),
    ).toBe("Journal replay benchmark, octant, Working, Running bench.ts, on studio-linux");
  });

  it("falls back to the time when the thread has no state, and leaves out what a view hides", () => {
    expect(sidebarThreadRowLabel({ title: "Fix it", age: "2d" })).toBe("Fix it, 2d");
    expect(sidebarThreadRowLabel({ title: "Fix it" })).toBe("Fix it");
  });
});

describe("middleTruncate", () => {
  it("keeps a branch's start and end and folds the middle away", () => {
    expect(middleTruncate("fix-it")).toBe("fix-it");
    const folded = middleTruncate("feature/a-very-long-branch-name-with-detail-end");
    expect([...folded]).toHaveLength(22);
    expect(folded.startsWith("feature/a-")).toBe(true);
    expect(folded.endsWith("detail-end")).toBe(true);
    expect(folded).toContain("…");
  });
});

describe("SidebarThreadRowContent default layout", () => {
  const defaultRow = (overrides: Partial<Parameters<typeof SidebarThreadRowContent>[0]>) =>
    render(
      <SidebarThreadRowContent
        age={{ label: "3h" }}
        layout={DEFAULT_SIDEBAR_ROW_LAYOUTS.activity}
        projectName="Harbor"
        provider={{ displayName: "Claude", driverKind: "claude" }}
        title="Tighten the sidebar"
        {...overrides}
      />,
    );

  it("reads the Project and how the thread stands, then the title, then where it runs and what it carries", () => {
    const { container } = defaultRow({
      age: { label: "14m" },
      checkout: { checkoutKind: "managed-worktree", label: "feature/rows" },
      environment: { label: "Build box", kind: "remote" },
      issueKey: { reference: "ABC-12", name: "Tidy rows", state: "open" },
      pullRequest,
      runningSubagentCount: 2,
      state: working,
    });
    const line = (key: string) => container.querySelector(`[data-line="${key}"]`);
    expect(line("top")).toHaveTextContent(/^Harbor ?Working 14m$/);
    const state = line("top")?.querySelector(".sidebar-navigation__thread-state");
    expect(state?.parentElement).toHaveClass("sidebar-navigation__thread-end");
    expect(state).toHaveTextContent(/^Working 14m$/);
    expect(line("middle")).toHaveTextContent(/^Tighten the sidebar$/);
    const carries = line("bottom");
    expect(carries).toHaveTextContent(/^Build box/);
    expect(carries?.querySelector('[data-count="subagents"]')).toHaveTextContent("2");
    expect(carries?.querySelector(".sidebar-navigation__thread-pr")).toHaveTextContent("#1205");
    expect(carries?.querySelector('[data-count="issue-key"]')).toHaveTextContent("ABC-12");
    expect(carries?.lastElementChild).toHaveAttribute("title", "Claude");
    expect(container).not.toHaveTextContent("feature/rows");
  });

  it("keeps the issue's key and its number apart, and stands the stack's size after them", () => {
    const { container } = defaultRow({
      issueCount: 1,
      issueKey: { reference: "PLATFORM-12345", name: "New SDK", state: "open" },
      pullRequest,
      stack: { position: 2, size: 4 },
    });
    const run = container.querySelector(".sidebar-navigation__thread-issue-run");
    expect(run).toHaveTextContent(/^PLATFORM-12345 ?\+1 ?4$/);
    expect(run?.querySelector(".sidebar-navigation__thread-issue-prefix")).toHaveTextContent(
      /^PLATFORM-$/,
    );
    expect(container.querySelectorAll('[data-count="stack"]')).toHaveLength(1);
  });

  it.each([
    ["this computer", { environment: { kind: "local", label: "Studio" } }, /^Studio$/],
    ["another computer", { environment: { kind: "remote", label: "Build box" } }, /^Build box$/],
    ["working agents", { runningSubagentCount: 2 }, /^2$/],
    ["linked issues", { issueCount: 1 }, /^1$/],
  ] as const)("draws three lines for a row that carries %s", (_, facts, carried) => {
    const { container } = defaultRow(facts);
    const lines = [...container.querySelectorAll("[data-line]")];
    expect(lines.map((line) => line.getAttribute("data-line"))).toEqual([
      "top",
      "middle",
      "bottom",
    ]);
    expect(lines[0]).toHaveTextContent(/^Harbor ?3h$/);
    expect(lines[1]).toHaveTextContent(/^Tighten the sidebar$/);
    expect(lines[2]).toHaveTextContent(carried);
    expect(lines[2]?.querySelector(".sidebar-navigation__thread-provider")).toHaveAttribute(
      "title",
      "Claude",
    );
  });

  it("ends the title's line in the provider's mark when a row carries nothing else", () => {
    const { container } = defaultRow({});
    const lines = [...container.querySelectorAll("[data-line]")];
    expect(lines.map((line) => line.getAttribute("data-line"))).toEqual(["top", "middle"]);
    expect(lines[1]?.querySelector(".sidebar-navigation__thread-provider")).toHaveAttribute(
      "title",
      "Claude",
    );
  });

  it("keeps one height for a row whatever its state", () => {
    const { container, rerender } = defaultRow({});
    for (const state of [working, permission, ready, undefined]) {
      rerender(
        <SidebarThreadRowContent
          age={{ label: "5h" }}
          environment={{ kind: "local", label: "Studio" }}
          layout={DEFAULT_SIDEBAR_ROW_LAYOUTS.activity}
          projectName="Harbor"
          provider={{ displayName: "Claude", driverKind: "claude" }}
          title="Keep the sidebar steady while switching modes"
          {...(state === undefined ? {} : { state })}
        />,
      );
      expect(container.querySelectorAll("[data-line]")).toHaveLength(3);
    }
  });

  it("counts the pull requests beyond the newest beside its mark, with its number in the tooltip", () => {
    const { container } = render(
      <SidebarThreadRowContent
        layout={{ ...DEFAULT_SIDEBAR_ROW_LAYOUTS.activity, activityFeed: true }}
        morePullRequests={15}
        projectName="Harbor"
        pullRequest={pullRequest}
        title="Tighten the sidebar"
      />,
    );
    const mark = container.querySelector(".sidebar-navigation__thread-pr");
    expect(mark).toHaveTextContent(/^\+15$/);
    expect(mark).toHaveAttribute("title", expect.stringContaining("#1205"));
    expect(mark).toHaveAccessibleName(expect.stringContaining("#1205"));
  });

  it("keeps the distinguishing end of similar one-line titles", () => {
    for (const ending of ["desktop", "mobile"]) {
      const title = `Tidy the release notes for ${ending}`;
      const { container, unmount } = defaultRow({ similarTitle: true, title });
      const line = container.querySelector('[data-line="middle"]');
      expect(line?.querySelector(".sidebar-navigation__thread-title")?.textContent).toBe(title);
      expect(line?.querySelector(".middle-truncated-text__tail")).toHaveTextContent(ending);
      unmount();
    }
  });

  it("keeps only the last word of a one-line title when the last two would not fit its end", () => {
    const { container } = defaultRow({
      similarTitle: true,
      title: "Keep the sidebar scroll position when switching modes.",
    });
    expect(container.querySelector(".middle-truncated-text__tail")?.textContent).toBe(" modes.");
  });

  it("cuts a long title with no look-alike at the end of its line, with no width of its own", () => {
    const observed = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {
          observed();
        }
        disconnect() {}
      },
    );
    try {
      const { container } = defaultRow({
        title: "Keep the sidebar scroll position when switching modes.",
      });
      const title = container.querySelector<HTMLElement>(".sidebar-navigation__thread-title");
      if (title === null) throw new Error("Missing the title");
      expect(title.querySelector(".middle-truncated-text__tail")).toBeNull();
      // The line's own end cut runs the title up to the gap before its age:
      // nothing narrows it to a whole word.
      expect(observed).not.toHaveBeenCalled();
      expect(title.style.maxWidth).toBe("");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("counts titles as look-alikes when another, different one starts with the same two words", () => {
    const similar = similarTitles([
      "Cart prototype (phone size)",
      "cart  prototype (document size)",
      "Keep the sidebar scroll position when switching modes.",
      "Keep a long list in place when rows arrive",
      "Search flow",
      "Search flow",
      "Tidy the release notes",
      "Tidy the release notes",
    ]);
    expect([...similar]).toEqual([
      "Cart prototype (phone size)",
      "cart  prototype (document size)",
    ]);
  });

  it("keeps a bracketed ending whole, so two titles that differ inside it stay apart", () => {
    for (const ending of ["(phone size)", "(document size)"]) {
      const { container, unmount } = defaultRow({
        similarTitle: true,
        title: `Cart prototype ${ending}`,
      });
      expect(container.querySelector(".middle-truncated-text__tail")?.textContent).toBe(
        ` ${ending}`,
      );
      unmount();
    }
  });

  it.each([
    // The start's room in pixels beside its ending (eight a character),
    // whether the ending gives way, and the start's width: its last whole
    // letters that fit, never a space before its ellipsis, three at least.
    ["Cart prototype (phone size)", 200, false, ""],
    ["Cart prototype (phone size)", 111.7, false, ""],
    ["Cart prototype (document size)", 40, false, "32px"],
    ["Cart prototype (phone size)", 28, false, "24px"],
    ["Cart prototype (phone size)", 20, true, ""],
    ["Cart prototype (document size)", 0, true, ""],
    ["Keep the sidebar scroll position when switching modes.", 20, true, ""],
  ])(
    "keeps the start of %j, three letters at least, beside its ending in %ipx, or cuts it at its end",
    (name, room, gone, width) => {
      const resizes: Array<() => void> = [];
      vi.stubGlobal(
        "ResizeObserver",
        class {
          constructor(callback: () => void) {
            resizes.push(callback);
          }
          observe() {}
          disconnect() {}
        },
      );
      // Eight pixels a character; with no canvas here the ellipsis measures 0.
      const measure = Object.getOwnPropertyDescriptor(Range.prototype, "getBoundingClientRect");
      Object.defineProperty(Range.prototype, "getBoundingClientRect", {
        configurable: true,
        value(this: Range) {
          return new DOMRect(0, 0, (this.endOffset - this.startOffset) * 8, 16);
        },
      });
      vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
      try {
        const { container } = defaultRow({ similarTitle: true, title: name });
        const head = container.querySelector<HTMLElement>(".middle-truncated-text__head");
        const title = head?.parentElement;
        if (!head || !title) throw new Error("Missing the title's start");
        head.getBoundingClientRect = () => new DOMRect(0, 0, room, 16);
        Object.defineProperty(title, "clientWidth", { value: 160 });
        for (const resize of resizes) resize();
        expect(title.hasAttribute("data-ending-gone")).toBe(gone);
        expect(head.style.maxWidth).toBe(width);
        // Half a pixel short is drawn whole, not cut by the line's own "…".
        expect(head.style.flexShrink).toBe(room % 1 === 0 ? "" : "0");
      } finally {
        if (measure === undefined) Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
        else Object.defineProperty(Range.prototype, "getBoundingClientRect", measure);
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
      }
    },
  );

  it("keeps the provider's empty place for a provider with no drawn logo", () => {
    const { container } = render(
      <SidebarThreadRowContent
        age={{ label: "1d" }}
        provider={{ displayName: "Atlas", driverKind: "atlas-stand-in" }}
        title="Why does the sidebar jump"
      />,
    );
    const mark = container.querySelector(".sidebar-navigation__thread-provider");
    expect(mark).not.toBeNull();
    expect(mark).toBeEmptyDOMElement();
    expect(mark).not.toHaveAttribute("title");
  });

  it("cuts a title that was stored cut short at its end, once", () => {
    const title = "Why does the sidebar jump when a new search result arrive…";
    const { container } = defaultRow({ similarTitle: true, title });
    expect(container.querySelector(".sidebar-navigation__thread-title")?.textContent).toBe(title);
    expect(container.querySelector(".middle-truncated-text__tail")).toBeNull();
  });

  it("shows the age alone for a row with no state", () => {
    const { container } = defaultRow({});
    expect(container.querySelector(".sidebar-navigation__thread-age")).toHaveTextContent("3h");
    expect(container.querySelector(".sidebar-navigation__thread-state")).toBeNull();
    expect(container.querySelector(".sidebar-navigation__thread-word")).toBeNull();
  });

  it("says a row's state once, as one mark, one word and one time, whatever the state", () => {
    for (const [state, word] of [
      [working, "Working"],
      [permission, "Needs you"],
      [input, "Needs you"],
      [ready, "Finished"],
    ] as const) {
      const { container, unmount } = defaultRow({ state });
      const marks = container.querySelectorAll(".sidebar-navigation__thread-state");
      expect(marks).toHaveLength(1);
      expect(container.querySelectorAll(".sidebar-navigation__thread-word")).toHaveLength(0);
      expect(marks[0]?.querySelectorAll(".status-mark")).toHaveLength(1);
      expect(marks[0]?.querySelector(".status-mark")).toHaveAttribute("data-tone", state.tone);
      // The word and its time close the line together: "Working 3h".
      expect(marks[0]).toHaveTextContent(new RegExp(`^${word} 3h$`));
      expect(container.querySelector(".sidebar-navigation__thread-age")).toBeNull();
      unmount();
    }
  });
});

describe("SidebarThreadRowContent at rest", () => {
  const layout = {
    ...restingSidebarRowLayout(DEFAULT_SIDEBAR_ROW_LAYOUTS.activity, "activity"),
    resting: true,
  };
  const issueKey = { reference: "OCT-1001", name: "Linear issue OCT-1001, Phone app" };

  it("ends its one line in the time, after its state's mark with the word in the tooltip, and no provider's mark", () => {
    const row = {
      age: { label: "13h" },
      layout,
      projectId: "20000000-0000-4000-8000-0000000000aa",
      projectName: "Octant",
      provider: { displayName: "Codex", driverKind: "codex" },
      title: "Search flow",
    };
    const { container, rerender } = render(<SidebarThreadRowContent {...row} />);
    for (const stands of [{}, { state: ready }]) {
      rerender(<SidebarThreadRowContent {...row} {...stands} />);
      expect(container.querySelectorAll("[data-line]")).toHaveLength(1);
      expect(container).toHaveTextContent(/^Search flow13h$/);
      expect(container.querySelector(".sidebar-navigation__thread-provider")).toBeNull();
    }
    expect(screen.getByTitle("Finished").querySelector("svg")).not.toBeNull();
  });

  it("draws its linked work as one short mark and names it whole in the tooltip", () => {
    const row = { age: { label: "4h" }, layout, projectName: "Octant", title: "Phone app" };
    const { rerender } = render(<SidebarThreadRowContent {...row} pullRequest={pullRequest} />);
    const mark = (name: string) => screen.getByRole("img", { name });
    expect(mark("pull request #1205 open")).toHaveTextContent(/^$/);
    expect(mark("pull request #1205 open")).toHaveAttribute("title", "Pull request #1205 · open");

    rerender(<SidebarThreadRowContent {...row} morePullRequests={2} pullRequest={pullRequest} />);
    expect(mark("pull request #1205 open and 2 more pull requests")).toHaveTextContent(/^\+2$/);

    rerender(<SidebarThreadRowContent {...row} issueKey={issueKey} />);
    expect(mark("issue OCT-1001")).toHaveTextContent(/^$/);
    expect(mark("issue OCT-1001")).toHaveAttribute("title", issueKey.name);

    rerender(<SidebarThreadRowContent {...row} issueCount={3} issueKey={issueKey} />);
    expect(mark("issue OCT-1001 and 3 issues")).toHaveTextContent(/^\+3$/);

    rerender(<SidebarThreadRowContent {...row} issueCount={25} />);
    expect(mark("25 issues")).toHaveTextContent(/^25$/);
  });
});

describe("SidebarThreadRowContent custom layouts", () => {
  it.each([
    { top: ["project-icon", "title"], marked: true },
    { top: ["title", "project-icon"], marked: false },
    { top: ["title"], marked: false },
  ])("starts the line under $top at the title only after a mark", ({ top, marked }) => {
    const { container } = render(
      <SidebarThreadRowContent
        environment={{ label: "Studio Mac", kind: "local" }}
        layout={
          {
            lines: {
              top: top.map((field) => ({ kind: "field", field })),
              middle: [{ kind: "field", field: "environment", display: "icon-and-name" }],
              bottom: [],
            },
            rowHeight: "fit",
          } as never
        }
        projectId="p1"
        projectName="Storefront"
        title="Round the totals"
      />,
    );
    expect(container.querySelectorAll('[data-title-after-mark="true"]')).toHaveLength(
      marked ? 1 : 0,
    );
  });

  it("renders running terminal and subagent counts, icon-only environment, two-line titles, and uniform row height", () => {
    const { container } = render(
      <SidebarThreadRowContent
        environment={{ label: "Studio Mac", kind: "local" }}
        layout={{
          lines: {
            top: [{ kind: "field", field: "title", display: "two-lines" }],
            middle: [
              { kind: "field", field: "environment", display: "icon-only" },
              { kind: "spacer" },
              { kind: "field", field: "running-terminals" },
              { kind: "field", field: "running-subagents" },
            ],
            bottom: [{ kind: "field", field: "branch", display: "icon-and-name" }],
          },
          rowHeight: "uniform",
        }}
        runningSubagentCount={2}
        runningTerminalCount={1}
        state={working}
        title="Add dynamic sidebar thread row layout"
      />,
    );

    expect(container.querySelector('[data-title-lines="two-lines"]')).toBeInTheDocument();
    expect(container.querySelector('[data-row-height="uniform"]')).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Studio Mac" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "1 running terminal" })).toHaveTextContent("1");
    expect(screen.getByRole("img", { name: "2 working agents" })).toHaveTextContent("2");
    // The layout draws no time, so none is drawn; the state's word still ends
    // the second line.
    expect(container.querySelector(".sidebar-navigation__thread-pinned-status")).toBeNull();
    expect(screen.getByText("Working").closest("[data-line]")).toHaveAttribute(
      "data-line",
      "middle",
    );
    expect(
      container.querySelector('.sidebar-navigation__thread-detail[data-empty="true"]'),
    ).toBeInTheDocument();
  });

  it("renders labelled status text and pull request icon-only or with-checks variants", () => {
    const pullRequest = {
      identity: {
        projectId: "10000000-0000-4000-8000-000000000001" as never,
        repositoryOwner: "octant",
        repositoryName: "app",
        number: 412,
      },
      title: "Pull request #412",
      state: "open" as const,
      checks: "failing" as const,
      review: "none" as const,
      mergeability: "mergeable" as const,
      freshness: "fresh" as const,
      readyToMerge: false,
    };

    const { container, rerender } = render(
      <SidebarThreadRowContent
        layout={{
          lines: {
            top: [
              { kind: "field", field: "title", display: "one-line" },
              { kind: "spacer" },
              { kind: "field", field: "time-and-status", display: "with-label" },
            ],
            middle: [{ kind: "field", field: "pull-request", display: "with-checks" }],
            bottom: [],
          },
          rowHeight: "fit",
        }}
        age={{ label: "4m" }}
        pullRequest={pullRequest}
        state={{ ...working, text: "Working 4m" }}
        title="Ship checks badge"
      />,
    );

    // The field says the state itself, so the row adds no second word.
    expect(container.querySelector(".sidebar-navigation__thread-state")).toHaveTextContent(/^4m$/);
    expect(
      container.querySelector(".sidebar-navigation__thread-state .status-mark"),
    ).not.toBeNull();
    expect(container.querySelector(".sidebar-navigation__thread-word")).toBeNull();
    expect(screen.getByRole("img", { name: "pull request #412 open" })).toHaveTextContent("#412");
    expect(
      container.querySelector('.sidebar-navigation__thread-pr-checks[data-checks="failing"]'),
    ).toBeInTheDocument();

    rerender(
      <SidebarThreadRowContent
        layout={{
          lines: {
            top: [{ kind: "field", field: "title", display: "one-line" }],
            middle: [{ kind: "field", field: "pull-request", display: "icon-only" }],
            bottom: [],
          },
          rowHeight: "fit",
        }}
        pullRequest={pullRequest}
        title="Ship checks badge"
      />,
    );

    const iconOnlyPr = screen.getByRole("img", { name: "pull request #412 open" });
    expect(iconOnlyPr).toHaveAttribute("data-display", "icon-only");
    expect(iconOnlyPr.textContent).toBe("");
  });

  it("says Finished alone where a layout names the state beside the title, with its time in the tooltip", () => {
    const { container } = render(
      <SidebarThreadRowContent
        age={{ label: "12m" }}
        layout={{
          lines: {
            top: [
              { kind: "field", field: "title", display: "one-line" },
              { kind: "spacer" },
              { kind: "field", field: "time-and-status", display: "with-label" },
            ],
            middle: [],
            bottom: [],
          },
          rowHeight: "fit",
        }}
        state={ready}
        title="Tidy the release notes"
      />,
    );

    const state = container.querySelector(".sidebar-navigation__thread-state");
    expect(state).toHaveTextContent(/^Finished$/);
    expect(state).toHaveAttribute("title", ready.text);
  });

  describe("opens the second line with the state's mark and word, and closes it with the time", () => {
    const NOW = Date.parse("2026-08-18T09:00:00.000Z");
    const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
    const cases = [
      {
        name: "Working, for as long as the turn has run",
        facts: { activity: "working", startedAt: minutesAgo(9) },
        shown: "Working",
        time: "9m",
        spoken: "Working, 9 minutes",
      },
      {
        name: "Permission, for as long as the thread has waited",
        facts: { activity: "attention", awaitingKind: "approval", updatedAt: minutesAgo(3) },
        shown: "Needs you",
        time: "3m",
        spoken: "Needs you: permission, 3 minutes",
      },
      {
        name: "Input, for as long as the thread has waited",
        facts: { activity: "attention", awaitingKind: "user-input", updatedAt: minutesAgo(6) },
        shown: "Needs you",
        time: "6m",
        spoken: "Needs you: input, 6 minutes",
      },
      {
        name: "Waiting, for as long as it has waited",
        facts: { activity: "idle", waitingSince: minutesAgo(5) },
        shown: "Waiting",
        time: "5m",
        spoken: "Waiting, 5 minutes",
      },
      {
        name: "Limited, for the time until the reset",
        facts: {
          activity: "idle",
          limited: { resetsAt: new Date(NOW + 2 * 3_600_000).toISOString() as never },
        },
        shown: "Limited",
        time: "2h",
        spoken: "Limited, resets in 2 hours",
      },
      {
        name: "Finished, for how long ago it moved",
        facts: { activity: "idle", unread: true },
        shown: "Finished",
        time: "12m",
        spoken: "Finished",
      },
      {
        name: "Snooze ended, with no time",
        facts: { activity: "idle", woke: true },
        shown: "Snooze ended",
        time: "",
        spoken: "Snooze ended",
      },
    ] as const;

    it.each(cases)("$name", ({ facts, shown, time: closing, spoken }) => {
      const reading = threadRowState({ unread: false, woke: false, now: NOW, ...facts });
      const time = threadRowTime(reading.state, { label: "12m" }, true);
      const { container } = render(
        <SidebarThreadRowContent
          {...(time === undefined ? {} : { age: time })}
          checkout={{ checkoutKind: "managed-worktree", label: "feature/rows" }}
          layout={DEFAULT_SIDEBAR_ROW_LAYOUTS.projects}
          {...(reading.state === undefined ? {} : { state: reading.state })}
          title="Release cleanup"
        />,
      );
      const line = container.querySelector('[data-line="middle"]');
      const state = line?.querySelector(".sidebar-navigation__thread-context")?.firstElementChild;
      expect(state).toHaveTextContent(new RegExp(`^${shown}$`));
      expect(state?.querySelector("[data-activity] > .status-mark")).not.toBeNull();
      expect(line?.querySelector(".sidebar-navigation__thread-end")).toHaveTextContent(
        new RegExp(`^${closing}$`),
      );
      // The row's one accessible phrase says the same time in words.
      expect(reading.label).toBe(spoken);
    });
  });

  it("keeps a snoozed row's wake time apart from Finished where a layout names the state", () => {
    render(
      <SidebarThreadRowContent
        age={{ label: "3h", title: "Wakes at noon", wakes: true }}
        layout={{
          lines: {
            top: [
              { kind: "field", field: "title", display: "one-line" },
              { kind: "spacer" },
              { kind: "field", field: "time-and-status", display: "with-label" },
            ],
            middle: [],
            bottom: [],
          },
          rowHeight: "fit",
        }}
        state={ready}
        title="Tidy the release notes"
      />,
    );

    // "Finished 3h" would read as three hours since the turn finished.
    expect(screen.queryByText("Finished 3h")).toBeNull();
    expect(screen.getByText("Finished")).toBeInTheDocument();
    expect(screen.getByText("3h")).toHaveAttribute("title", "Wakes at noon");
    expect(screen.getByText("3h").querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("keeps the state's word and a snooze's wake time visible when live-step and time-and-status are hidden", () => {
    const compactNoTimeLayout = {
      lines: {
        top: [{ kind: "field" as const, field: "title" as const, display: "one-line" as const }],
        middle: [],
        bottom: [],
      },
      rowHeight: "fit" as const,
    };

    const { container, rerender } = render(
      <SidebarThreadRowContent
        layout={compactNoTimeLayout}
        state={permission}
        title="Release cleanup"
      />,
    );

    // With no second line in the layout the word ends the first, and no line
    // is added for it.
    expect(screen.getByTitle("Needs you: permission").closest("[data-line]")).toHaveAttribute(
      "data-line",
      "top",
    );
    expect(container.querySelectorAll("[data-line]")).toHaveLength(1);

    rerender(
      <SidebarThreadRowContent
        age={{ label: "in 2h", title: "Wakes later" }}
        layout={compactNoTimeLayout}
        state={ready}
        title="Snoozed review"
      />,
    );

    expect(screen.getByText("in 2h")).toBeInTheDocument();
    expect(screen.getByText("Finished")).toBeInTheDocument();
  });

  it("ends a waiting thread's second line with what it waits for, in place of the provider's mark, and adds no line", () => {
    const { container } = render(
      <SidebarThreadRowContent
        age={{ label: "2m" }}
        projectName="Octant"
        provider={{ displayName: "Codex", driverKind: "codex" }}
        state={permission}
        title="Release cleanup"
      />,
    );
    const context = container.querySelector(".sidebar-navigation__thread-context");
    expect(context?.lastElementChild).toHaveTextContent(/^Needs you$/);
    expect(context?.lastElementChild?.querySelector("svg")).not.toBeNull();
    expect(context?.lastElementChild).toHaveAttribute("title", "Needs you: permission");
    expect(container.querySelector(".sidebar-navigation__thread-provider")).toBeNull();
    expect(container.querySelector(".sidebar-navigation__thread-detail")).toBeNull();
  });

  it("keeps the provider mark's empty place on a row whose thread has no provider, so its age ends where every row's does", () => {
    const { container } = render(
      <SidebarThreadRowContent age={{ label: "1d" }} title="Search flow" />,
    );
    const main = container.querySelector(".sidebar-navigation__thread-main");
    const place = main?.lastElementChild;
    expect(place).toHaveClass("sidebar-navigation__thread-provider");
    expect(place).toHaveAttribute("aria-hidden", "true");
    expect(place).not.toHaveAttribute("title");
    expect(place).toBeEmptyDOMElement();
    expect(place?.previousElementSibling).toHaveClass("sidebar-navigation__thread-when");
  });

  it("keeps a one-line row one line when its thread starts waiting, with the word where the provider's mark was", () => {
    const quiet = {
      provider: { displayName: "Codex", driverKind: "codex" },
      title: "Release cleanup",
    };
    const { container, rerender } = render(<SidebarThreadRowContent {...quiet} />);
    const lines = () =>
      container.querySelectorAll(
        ".sidebar-navigation__thread-main, .sidebar-navigation__thread-context",
      );
    expect(lines()).toHaveLength(1);

    rerender(<SidebarThreadRowContent {...quiet} state={input} />);
    expect(lines()).toHaveLength(1);
    expect(
      within(container.querySelector(".sidebar-navigation__thread-main") as HTMLElement).getByText(
        "Needs you",
      ),
    ).toBeInTheDocument();
    expect(container.querySelector(".sidebar-navigation__thread-provider")).toBeNull();
  });

  it("keeps a row's lines when its thread goes from idle to Working to Finished", () => {
    const quiet = {
      projectName: "Octant",
      provider: { displayName: "Codex", driverKind: "codex" },
      title: "Release cleanup",
    };
    const { container, rerender } = render(<SidebarThreadRowContent {...quiet} />);
    const lines = () => container.querySelector(".sidebar-navigation__thread-copy")?.children;
    expect(lines()).toHaveLength(2);
    for (const state of [working, ready]) {
      rerender(<SidebarThreadRowContent {...quiet} state={state} />);
      expect(lines()).toHaveLength(2);
      expect(lines()?.[1]).toHaveClass("sidebar-navigation__thread-context");
    }
  });

  it("keeps a custom layout's line count when its thread starts waiting, even when its middle line holds nothing for this thread", () => {
    const layout = {
      lines: {
        top: [{ kind: "field" as const, field: "title" as const, display: "one-line" as const }],
        middle: [{ kind: "field" as const, field: "provider" as const }],
        bottom: [],
      },
      rowHeight: "fit" as const,
    };
    const quiet = { layout, title: "Release cleanup" };
    const { container, rerender } = render(<SidebarThreadRowContent {...quiet} />);
    expect(container.querySelectorAll("[data-line]")).toHaveLength(1);

    rerender(<SidebarThreadRowContent {...quiet} state={permission} />);
    expect(container.querySelectorAll("[data-line]")).toHaveLength(1);
    expect(screen.getByTitle("Needs you: permission").closest("[data-line]")).toHaveAttribute(
      "data-line",
      "top",
    );

    // A provider that folds onto the first line gives way to the word.
    rerender(
      <SidebarThreadRowContent
        {...quiet}
        provider={{ displayName: "Codex", driverKind: "codex" }}
        state={permission}
      />,
    );
    expect(container.querySelectorAll("[data-line]")).toHaveLength(1);
    expect(container.querySelector(".sidebar-navigation__thread-provider")).toBeNull();
  });

  it("puts the state's word on the second line of a custom layout whose second line holds something for the thread", () => {
    render(
      <SidebarThreadRowContent
        layout={{
          lines: {
            top: [{ kind: "field", field: "title", display: "one-line" }],
            middle: [{ kind: "field", field: "project-name" }],
            bottom: [],
          },
          rowHeight: "fit",
        }}
        projectName="Octant"
        state={input}
        title="Release cleanup"
      />,
    );
    expect(screen.getByTitle("Needs you: input").closest("[data-line]")).toHaveAttribute(
      "data-line",
      "middle",
    );
  });

  it("renders distinct accessible role marks for Project conversation, named coordinator, worker, and regular thread even alongside state indicators and custom layouts", () => {
    const noProviderLayout = {
      lines: {
        top: [{ kind: "field" as const, field: "title" as const, display: "one-line" as const }],
        middle: [],
        bottom: [],
      },
      rowHeight: "fit" as const,
    };

    const { container, rerender } = render(
      <SidebarThreadRowContent
        layout={noProviderLayout}
        projectConversation
        state={working}
        title="Project conversation"
      />,
    );
    expect(screen.getByRole("img", { name: "Project conversation" })).toBeVisible();
    expect(container.querySelector('[data-role-mark="true"]')).not.toBeNull();

    rerender(
      <SidebarThreadRowContent
        coordinator
        layout={noProviderLayout}
        state={permission}
        title="Release coordinator"
      />,
    );
    expect(screen.getByRole("img", { name: "Coordinator" })).toBeVisible();
    expect(container.querySelector('[data-role-mark="true"]')).not.toBeNull();

    rerender(
      <SidebarThreadRowContent
        isWorker
        layout={DEFAULT_SIDEBAR_ROW_LAYOUTS.activity}
        projectName="Website"
        coordinatorName="Release coordinator"
        workerOf="Release coordinator"
        state={input}
        title="Approve migration"
      />,
    );
    expect(screen.getByRole("img", { name: "Worker of Release coordinator" })).toBeVisible();
    expect(container.querySelector('[data-worker-owner="true"]')).toHaveTextContent(
      "Release coordinator",
    );

    rerender(
      <SidebarThreadRowContent
        layout={DEFAULT_SIDEBAR_ROW_LAYOUTS.projects}
        provider={{ displayName: "Codex", driverKind: "codex" }}
        title="Ordinary thread"
      />,
    );
    expect(container.querySelector('[data-role-mark="true"]')).toBeNull();
    expect(screen.getByTitle("Codex")).toBeVisible();
  });

  it("keeps the role mark when the state leads the top line and the layout lists no provider", () => {
    const stateLeads = {
      lines: {
        top: [
          {
            kind: "field" as const,
            field: "time-and-status" as const,
            display: "with-label" as const,
          },
        ],
        middle: [{ kind: "field" as const, field: "title" as const, display: "one-line" as const }],
        bottom: [],
      },
      rowHeight: "fit" as const,
    };
    const { container } = render(
      <SidebarThreadRowContent
        layout={stateLeads}
        projectConversation
        state={working}
        title="Project conversation"
      />,
    );
    expect(container.querySelector('[data-role-mark="true"]')).not.toBeNull();
  });

  it("renders multi-Project coordinator scope and cross-Project worker destination cleanly and includes them in accessible row labels", () => {
    const { container, rerender } = render(
      <SidebarThreadRowContent
        coordinator
        coordinatorScope="Alpha, Beta"
        layout={DEFAULT_SIDEBAR_ROW_LAYOUTS.activity}
        projectName="Alpha"
        title="Cross-repo release"
      />,
    );
    expect(container.querySelector('[data-coordinator-scope="true"]')).toHaveTextContent(
      "Alpha, Beta",
    );

    rerender(
      <SidebarThreadRowContent
        destinationProjectId="proj-b"
        destinationProjectName="Beta"
        isWorker
        layout={DEFAULT_SIDEBAR_ROW_LAYOUTS.projects}
        title="Sync Beta"
        workerOf="Cross-repo release"
      />,
    );
    expect(container.querySelector('[data-worker-destination="true"]')).toHaveTextContent("Beta");

    expect(
      sidebarThreadRowLabel({
        title: "Sync Beta",
        coordinatorScope: "Alpha, Beta",
        destinationProjectName: "Beta",
        coordinatorName: "Cross-repo release",
      }),
    ).toBe("Sync Beta, Alpha, Beta, Beta, Coordinator: Cross-repo release");
  });
});
