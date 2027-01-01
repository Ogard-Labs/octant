import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodeGitHistoryQuery, decodeGitHistoryResult } from "@octant/contracts/git-history";
import { GitHistoryPanel } from "./GitHistoryPanel";
import { DiffDisplayMaskContext } from "../checkout/diffDisplayMask";
import { chooseReviewView } from "../checkout/reviewMenuTestHelpers";
import { DockBarTestHost } from "../shell/dockBarHost.test-support";

vi.mock("../checkout/MonacoDiffAdapter", () => ({
  MonacoDiffAdapter: (props: {
    readonly modelUriBase: string;
    readonly original: string;
    readonly modified: string;
  }) => {
    if (new URL(props.modelUriBase).protocol !== "octant-code:")
      throw new Error("Monaco refuses non-Octant model identities");
    return (
      <section aria-label="Historical comparison">
        <pre>{props.original}</pre>
        <pre>{props.modified}</pre>
      </section>
    );
  },
}));

const scope = decodeGitHistoryQuery({
  kind: "history",
  threadId: "11111111-1111-4111-8111-111111111111",
  checkoutId: "22222222-2222-4222-8222-222222222222",
});
const commit = {
  oid: "a".repeat(40),
  parents: [],
  subject: "Save the first note",
  author: "Octant Test",
  authoredAt: "2026-09-09T12:00:00Z",
};
const page = decodeGitHistoryResult({
  status: "history",
  threadId: scope.threadId,
  checkoutId: scope.checkoutId,
  commits: [commit],
  refs: [],
  head: commit.oid,
  branch: "main",
  shallow: false,
  refsTruncated: false,
  nextCursor: null,
});
const opened = decodeGitHistoryResult({
  status: "commit",
  threadId: scope.threadId,
  checkoutId: scope.checkoutId,
  commit,
  message: commit.subject,
  parent: null,
  files: 1,
  insertions: 1,
  deletions: 0,
  truncated: false,
  diff: "diff --git a/note.txt b/note.txt\nnew file mode 100644\n--- /dev/null\n+++ b/note.txt\n@@ -0,0 +1 @@\n+Hello\n",
});
const answer = async (query: { kind: string }) => (query.kind === "history" ? page : opened);

/** Gives the pane a width, as the side panel does, and a way to change it. */
function paneWidth(first: number): (width: number) => void {
  let width = first;
  const watchers = new Set<() => void>();
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() =>
    DOMRect.fromRect({ width, height: 480 }),
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      readonly #changed: () => void;
      constructor(changed: ResizeObserverCallback) {
        this.#changed = () => changed([], this as unknown as ResizeObserver);
      }
      observe() {
        watchers.add(this.#changed);
      }
      unobserve() {}
      disconnect() {
        watchers.delete(this.#changed);
      }
    },
  );
  return (next) => {
    width = next;
    act(() => {
      for (const changed of watchers) changed();
    });
  };
}

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(480);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(640);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(480);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Git history panel", () => {
  it("opens an exact commit and returns to the loaded history", async () => {
    const read = vi.fn(answer);
    const user = userEvent.setup();
    const reader = { read };
    const history = (enabled: boolean) => (
      <DiffDisplayMaskContext value={{ enabled, identities: ["note.txt", "Hello"] }}>
        <GitHistoryPanel reader={reader} threadId={scope.threadId} checkoutId={scope.checkoutId} />
      </DiffDisplayMaskContext>
    );
    const { container, rerender } = render(history(false));
    await user.click(await screen.findByRole("button", { name: /Save the first note/ }));
    expect(await screen.findByText("Hello")).toBeVisible();
    // The list stays beside the commit, and says which one is open.
    expect(screen.getByRole("button", { name: /Save the first note/ })).toHaveAttribute(
      "aria-current",
      "true",
    );
    expect(read).toHaveBeenLastCalledWith(
      expect.objectContaining({ kind: "commit", oid: commit.oid, parent: 0 }),
      expect.any(AbortSignal),
    );
    rerender(history(true));
    expect(container.innerHTML).not.toMatch(/note\.txt|Hello/);
    await user.click(screen.getByRole("button", { name: "Side by side" }));
    expect(await screen.findByRole("region", { name: "Historical comparison" })).toHaveTextContent(
      "••••",
    );
    expect(container.innerHTML).not.toMatch(/note\.txt|Hello/);
    rerender(history(false));
    expect(await screen.findByRole("region", { name: "Historical comparison" })).toHaveTextContent(
      "Hello",
    );
    await user.click(screen.getByRole("button", { name: "Close commit" }));
    expect(screen.getByRole("button", { name: /Save the first note/ })).not.toHaveAttribute(
      "aria-current",
    );
    expect(read).toHaveBeenCalledTimes(2);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Save the first note/ })).toHaveFocus(),
    );
  });

  it("discards an old checkout response after the selected thread changes", async () => {
    let resolve: ((value: typeof page) => void) | undefined;
    const reader = {
      read: vi.fn(
        () =>
          new Promise<typeof page>((done) => {
            resolve = done;
          }),
      ),
    };
    const view = render(
      <GitHistoryPanel reader={reader} threadId={scope.threadId} checkoutId={scope.checkoutId} />,
    );
    const old = resolve;
    view.rerender(
      <GitHistoryPanel
        reader={reader}
        threadId={scope.threadId}
        checkoutId={"33333333-3333-4333-8333-333333333333" as typeof scope.checkoutId}
      />,
    );
    old?.(page);
    await waitFor(() => expect(reader.read).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("button", { name: /Save the first note/ })).toBeNull();
  });
});

describe("an open commit and its list", () => {
  const panel = (read: typeof answer) => (
    <GitHistoryPanel reader={{ read }} threadId={scope.threadId} checkoutId={scope.checkoutId} />
  );

  it("gives a commit the whole of a narrow pane, and Back restores the list", async () => {
    paneWidth(640);
    const user = userEvent.setup();
    render(panel(answer));
    await user.click(await screen.findByRole("button", { name: /Save the first note/ }));

    expect(screen.getByRole("heading", { name: "Save the first note" })).toBeVisible();
    expect(screen.queryByRole("table", { name: "Commits" })).toBeNull();
    const back = screen.getByRole("button", { name: "Back to history" });
    expect(back).toHaveFocus();
    await user.click(back);

    expect(screen.getByRole("table", { name: "Commits" })).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Save the first note/ })).toHaveFocus(),
    );
  });

  it("keeps the keyboard on the way out while the pane is made wider and narrower", async () => {
    const resize = paneWidth(640);
    const user = userEvent.setup();
    render(panel(answer));
    await user.click(await screen.findByRole("button", { name: /Save the first note/ }));
    expect(screen.getByRole("button", { name: "Back to history" })).toHaveFocus();

    resize(1200);
    expect(screen.getByRole("table", { name: "Commits" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Close commit" })).toHaveFocus();

    resize(640);
    expect(screen.queryByRole("table", { name: "Commits" })).toBeNull();
    expect(screen.getByRole("button", { name: "Back to history" })).toHaveFocus();
  });

  it("puts what acts on the view on screen in the pane's bar, and nothing else", async () => {
    const resize = paneWidth(640);
    const user = userEvent.setup();
    const read = vi.fn(answer);
    render(<DockBarTestHost placement="side">{panel(read)}</DockBarTestHost>);
    const bar = within(screen.getByTestId("bar"));
    const names = () => bar.getAllByRole("button").map((each) => each.getAttribute("aria-label"));
    await screen.findByRole("button", { name: /Save the first note/ });
    expect(names()).toEqual(["Refresh history"]);
    await user.click(bar.getByRole("button", { name: "Refresh history" }));
    expect(read).toHaveBeenCalledTimes(2);

    await user.click(await screen.findByRole("button", { name: /Save the first note/ }));
    // The list is out of sight, and reading it again would close the commit.
    expect(names()).toEqual(["More review actions"]);
    expect(screen.queryByRole("checkbox", { name: "Ignore whitespace" })).toBeNull();
    await chooseReviewView("Ignore whitespace");
    await waitFor(() =>
      expect(read).toHaveBeenLastCalledWith(
        expect.objectContaining({ kind: "commit", ignoreWhitespace: true }),
        expect.any(AbortSignal),
      ),
    );
    await chooseReviewView("Side by side");
    expect(await screen.findByRole("region", { name: "Historical comparison" })).toBeVisible();

    resize(1200);
    expect(names()).toEqual(["More review actions", "Refresh history"]);
  });
});

describe("a commit's refs", () => {
  it("lists the person's branches and leaves out the ones Octant makes for itself", async () => {
    const read = vi.fn(async () =>
      decodeGitHistoryResult({
        ...page,
        refs: [
          { name: "refs/heads/main", oid: commit.oid, kind: "branch" },
          { name: "refs/heads/octant/agent-run/3948673bd27", oid: commit.oid, kind: "branch" },
          { name: "refs/heads/octant/search", oid: commit.oid, kind: "branch" },
        ],
      }),
    );
    render(
      <GitHistoryPanel reader={{ read }} threadId={scope.threadId} checkoutId={scope.checkoutId} />,
    );
    const row = await screen.findByRole("button", { name: /Save the first note/ });
    expect(row).toHaveTextContent("main");
    expect(row).toHaveTextContent("octant/search");
    expect(row).not.toHaveTextContent("agent-run");
    expect(row).toHaveTextContent("Octant Test");
  });
});
