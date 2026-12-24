import { DockBarTestHost } from "../shell/dockBarHost.test-support";
import type { CodeCheckoutId, CodeFileListingResult, CodeThreadId } from "@octant/contracts";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CodeFileExplorerPanel } from "./CodeFileExplorerPanel";

const threadId = "00000000-0000-4000-8000-000000000901" as CodeThreadId;
const checkoutId = "00000000-0000-4000-8000-000000000902" as CodeCheckoutId;
const fileId = "00000000-0000-4000-8000-000000000903";

function listing(entries: ReadonlyArray<unknown>, truncated = false): CodeFileListingResult {
  return {
    status: "listed",
    listing: {
      kind: "code-file-listing",
      threadId,
      checkoutId,
      entries,
      truncated,
      observedAt: "2026-08-14T08:00:00.000Z",
    },
  } as unknown as CodeFileListingResult;
}

function client(result: CodeFileListingResult | (() => Promise<never>)) {
  return {
    list: vi.fn(typeof result === "function" ? result : async () => result),
    // A host that reports nothing is the quiet case every other test wants.
    watch: vi.fn(async function* () {}),
  } as never;
}

/**
 * A client whose watch hands out the given notices one at a time, so a test
 * drives the explorer exactly as the host would when the agent edits a file.
 */
function watchingClient(notices: ReadonlyArray<unknown>) {
  const listings: CodeFileListingResult[] = [
    listing([
      {
        kind: "file",
        fileId,
        path: "src/main.ts",
        byteLength: 12,
        availability: { status: "available" },
      },
    ]),
    listing([
      {
        kind: "file",
        fileId,
        path: "src/main.ts",
        byteLength: 12,
        availability: { status: "available" },
      },
      {
        kind: "file",
        fileId,
        path: "src/added.ts",
        byteLength: 4,
        availability: { status: "available" },
      },
    ]),
  ];
  let call = 0;
  return {
    list: vi.fn(async () => listings[Math.min(call++, listings.length - 1)]!),
    watch: vi.fn(async function* () {
      for (const notice of notices) yield notice;
      // Staying open is what the host does; ending here would only make the
      // hook reconnect on a timer the test does not need.
      await new Promise(() => undefined);
    }),
  } as never;
}

describe("CodeFileExplorerPanel", () => {
  it("does not claim that files are missing while the listing is still loading", async () => {
    render(
      <CodeFileExplorerPanel
        threadId={threadId}
        checkoutId={checkoutId}
        client={client(() => new Promise(() => undefined))}
        onOpenFile={vi.fn()}
      />,
    );
    expect(await screen.findByText("Loading files")).toBeVisible();
    expect(screen.queryByText(/No files match/)).not.toBeInTheDocument();
    expect(screen.getByRole("searchbox", { name: "Filter files" })).toBeVisible();
  });

  it("says the files are unavailable once, not three ways at once", async () => {
    render(
      <CodeFileExplorerPanel
        threadId={threadId}
        checkoutId={checkoutId}
        client={client(async () => {
          throw new Error("Code checkout is unavailable.");
        })}
        onOpenFile={vi.fn()}
      />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Octant can't reach the thread's checkout right now.",
    );
    // A live filter field and "No files match" under an explanation that
    // there are no files to match is the same absence said three times.
    expect(screen.queryByRole("searchbox", { name: "Filter files" })).not.toBeInTheDocument();
    expect(screen.queryByText(/No files match/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  it("lists again when the person asks after a failure", async () => {
    const user = userEvent.setup();
    const list = vi.fn(async () => {
      throw new Error("Code checkout is unavailable.");
    });
    render(
      <CodeFileExplorerPanel
        checkoutId={checkoutId}
        client={{ list, watch: vi.fn(async function* () {}) } as never}
        onOpenFile={vi.fn()}
        threadId={threadId}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Try again" }));
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("names an empty checkout instead of an empty filter result", async () => {
    render(
      <CodeFileExplorerPanel
        checkoutId={checkoutId}
        client={client(listing([]))}
        onOpenFile={vi.fn()}
        threadId={threadId}
      />,
    );

    expect(await screen.findByText("This checkout has no files to list.")).toBeVisible();
    expect(screen.queryByText(/No files match/)).not.toBeInTheDocument();
  });

  it("relists the repository when the host reports that files changed", async () => {
    render(
      <CodeFileExplorerPanel
        checkoutId={checkoutId}
        client={watchingClient([
          {
            kind: "code-file-change",
            threadId,
            checkoutId,
            paths: ["src/added.ts"],
            truncated: false,
            observedAt: "2026-08-14T08:00:01.000Z",
          },
        ])}
        onOpenFile={vi.fn()}
        threadId={threadId}
      />,
    );

    expect(await screen.findByRole("treeitem", { name: /src\/added\.ts/ })).toBeVisible();
  });

  it("relists the repository when the host cannot name every changed path", async () => {
    render(
      <CodeFileExplorerPanel
        checkoutId={checkoutId}
        client={watchingClient([
          {
            kind: "code-file-change",
            threadId,
            checkoutId,
            paths: [],
            truncated: true,
            observedAt: "2026-08-14T08:00:01.000Z",
          },
        ])}
        onOpenFile={vi.fn()}
        threadId={threadId}
      />,
    );

    expect(await screen.findByRole("treeitem", { name: /src\/added\.ts/ })).toBeVisible();
  });

  it("renders the host's listing as a repository tree", async () => {
    render(
      <CodeFileExplorerPanel
        checkoutId={checkoutId}
        client={client(
          listing([
            { kind: "directory", path: "src" },
            {
              kind: "file",
              fileId,
              path: "src/main.ts",
              byteLength: 12,
              availability: { status: "available" },
            },
          ]),
        )}
        onOpenFile={vi.fn()}
        threadId={threadId}
      />,
    );

    const sourceDirectory = await screen.findByRole("treeitem", { name: "src" });
    expect(sourceDirectory).toHaveAttribute("aria-expanded", "false");

    await userEvent.click(sourceDirectory);

    expect(screen.getByRole("treeitem", { name: /src\/main\.ts/ })).toBeVisible();
    expect(sourceDirectory).toHaveAttribute("aria-expanded", "true");
  });

  it("keeps the host's read-only classification instead of re-deriving it", async () => {
    render(
      <CodeFileExplorerPanel
        checkoutId={checkoutId}
        client={client(
          listing([
            {
              kind: "file",
              fileId,
              path: "logs/large.log",
              byteLength: 9_000_000,
              availability: { status: "read-only", reason: "oversized" },
            },
          ]),
        )}
        onOpenFile={vi.fn()}
        threadId={threadId}
      />,
    );

    expect(await screen.findByRole("treeitem", { name: /Oversized · read-only/ })).toBeVisible();
  });

  it("opens a file through the caller's handler", async () => {
    const onOpenFile = vi.fn();
    render(
      <CodeFileExplorerPanel
        checkoutId={checkoutId}
        client={client(
          listing([
            {
              kind: "file",
              fileId,
              path: "src/main.ts",
              byteLength: 12,
              availability: { status: "available" },
            },
          ]),
        )}
        onOpenFile={onOpenFile}
        threadId={threadId}
      />,
    );

    (await screen.findByRole("treeitem", { name: /src\/main\.ts/ })).click();
    await waitFor(() => expect(onOpenFile).toHaveBeenCalledTimes(1));
    expect(onOpenFile.mock.calls[0]?.[0]).toMatchObject({ path: "src/main.ts" });
  });

  it("shows no note when the host truncated the walk", async () => {
    render(
      <CodeFileExplorerPanel
        checkoutId={checkoutId}
        client={client(
          listing(
            [
              {
                kind: "file",
                fileId,
                path: "a.ts",
                byteLength: 1,
                availability: { status: "available" },
              },
            ],
            true,
          ),
        )}
        onOpenFile={vi.fn()}
        threadId={threadId}
      />,
    );

    await screen.findByRole("tree");
    expect(screen.queryByText(/file tree is incomplete/)).toBeNull();
  });

  it("states the host's failure rather than an empty repository", async () => {
    render(
      <CodeFileExplorerPanel
        checkoutId={checkoutId}
        client={client({
          status: "failed",
          failure: { category: "unavailable", message: "Code file listing is unavailable." },
        } as unknown as CodeFileListingResult)}
        onOpenFile={vi.fn()}
        threadId={threadId}
      />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("Code file listing is unavailable.");
  });

  it("explains an unbound thread instead of showing an empty tree", () => {
    render(<CodeFileExplorerPanel onOpenFile={vi.fn()} />);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Files can't open hereThis thread has no checkout, so there are no repository files to list.",
    );
  });
});

describe("CodeFileExplorerPanel extra folders", () => {
  it("lists each extra folder below the checkout and opens its files by that folder's path", async () => {
    const user = userEvent.setup();
    const onOpenFile = vi.fn();
    const file = (path: string) => ({
      kind: "file",
      fileId,
      path,
      byteLength: 4,
      availability: { status: "available" },
    });
    const list = vi.fn(async (request: { readonly directory?: string }) =>
      request.directory === "/Users/me/notes"
        ? listing([file("plan.md")])
        : listing([file("a.ts")]),
    );
    render(
      <CodeFileExplorerPanel
        checkoutId={checkoutId}
        client={{ list, watch: vi.fn(async function* () {}) } as never}
        extraFolders={["/Users/me/notes"]}
        onOpenFile={onOpenFile}
        threadId={threadId}
      />,
    );

    const folder = await screen.findByRole("region", { name: "notes (extra folder)" });
    await user.click(await within(folder).findByRole("treeitem", { name: /plan\.md/ }));

    expect(list.mock.calls.map(([request]) => request.directory)).toContain("/Users/me/notes");
    expect(onOpenFile).toHaveBeenCalledWith(
      expect.objectContaining({ path: "/Users/me/notes/plan.md" }),
    );
    expect(await screen.findByRole("treeitem", { name: /a\.ts/ })).toBeVisible();
  });

  it("relists an extra folder when the host reports that a file in it changed", async () => {
    const file = (path: string) => ({
      kind: "file",
      fileId,
      path,
      byteLength: 4,
      availability: { status: "available" },
    });
    const folderListings = [listing([file("plan.md")]), listing([file("plan.md"), file("new.md")])];
    let folderCalls = 0;
    const list = vi.fn(async (request: { readonly directory?: string }) =>
      request.directory === "/Users/me/notes"
        ? folderListings[Math.min(folderCalls++, 1)]!
        : listing([file("a.ts")]),
    );
    const watch = vi.fn(async function* (query: { readonly folder?: string }) {
      if (query.folder === "/Users/me/notes") {
        yield {
          kind: "code-file-change",
          threadId,
          checkoutId,
          paths: ["new.md"],
          truncated: false,
          observedAt: "2026-08-14T08:00:01.000Z",
        };
      }
      await new Promise(() => undefined);
    });
    render(
      <CodeFileExplorerPanel
        checkoutId={checkoutId}
        client={{ list, watch } as never}
        extraFolders={["/Users/me/notes"]}
        onOpenFile={vi.fn()}
        threadId={threadId}
      />,
    );

    const folder = await screen.findByRole("region", { name: "notes (extra folder)" });
    expect(await within(folder).findByRole("treeitem", { name: /new\.md/ })).toBeVisible();
    expect(watch).toHaveBeenCalledWith(
      expect.objectContaining({ folder: "/Users/me/notes" }),
      expect.anything(),
    );
  });

  it.each([2, 3])(
    "gives a tile's bar one Refresh for the checkout's tree beside %i trees and leaves each extra folder its own",
    async (count) => {
      const user = userEvent.setup();
      const list = vi.fn(async (_request: { readonly directory?: string }) => listing([]));
      const folders = ["a", "b"].slice(0, count - 1).map((name) => `/Users/me/${name}`);
      render(
        <DockBarTestHost placement="side" toolLabel="Files">
          <CodeFileExplorerPanel
            checkoutId={checkoutId}
            client={{ list, watch: vi.fn(async function* () {}) } as never}
            extraFolders={folders}
            onOpenFile={vi.fn()}
            threadId={threadId}
          />
        </DockBarTestHost>,
      );
      await screen.findByRole("region", { name: "a (extra folder)" });
      const bar = within(screen.getByTestId("bar"));
      expect(bar.getAllByRole("button", { name: "Refresh files" })).toHaveLength(1);
      const folder = screen.getByRole("region", { name: "a (extra folder)" });
      expect(within(folder).getAllByRole("button", { name: "Refresh files" })).toHaveLength(1);
      const before = list.mock.calls.length;
      await user.click(bar.getByRole("button", { name: "Refresh files" }));
      await vi.waitFor(() => expect(list.mock.calls.length).toBeGreaterThan(before));
      const refreshed = list.mock.calls.slice(before).map(([request]) => request.directory);
      expect(refreshed).toEqual([undefined]);
    },
  );

  it("keeps the bar's Refresh for the checkout when an extra folder's listing fails and its tree goes", async () => {
    const list = vi.fn(async (request: { readonly directory?: string }) => {
      if (request.directory === "/Users/me/b") throw new Error("This folder is gone.");
      return listing([]);
    });
    render(
      <DockBarTestHost placement="bottom" toolLabel="Files">
        <CodeFileExplorerPanel
          checkoutId={checkoutId}
          client={{ list, watch: vi.fn(async function* () {}) } as never}
          extraFolders={["/Users/me/a", "/Users/me/b"]}
          onOpenFile={vi.fn()}
          threadId={threadId}
        />
      </DockBarTestHost>,
    );
    const folder = await screen.findByRole("region", { name: "b (extra folder)" });
    expect(await within(folder).findByText(/gone|unavailable/i)).toBeVisible();
    expect(
      within(screen.getByTestId("bar")).getAllByRole("button", { name: "Refresh files" }),
    ).toHaveLength(1);
  });

  it("follows every visible extra folder through the bounded shared connection", async () => {
    const list = vi.fn(async () => listing([]));
    const watch = vi.fn(async function* (_query: { readonly folder?: string }) {
      await new Promise(() => undefined);
    });
    const folders = ["a", "b", "c", "d"].map((name) => `/Users/me/${name}`);
    render(
      <CodeFileExplorerPanel
        checkoutId={checkoutId}
        client={{ list, watch } as never}
        extraFolders={folders}
        onOpenFile={vi.fn()}
        threadId={threadId}
      />,
    );

    await screen.findByRole("region", { name: "d (extra folder)" });
    const watched = watch.mock.calls.map(([query]) => query.folder);
    expect(watched).toContain("/Users/me/a");
    expect(watched).toContain("/Users/me/b");
    expect(watched).toContain("/Users/me/c");
    expect(watched).toContain("/Users/me/d");
  });

  it("shows an extra folder whose name the file-path schema refuses as unavailable and keeps the checkout's tree", async () => {
    const list = vi.fn(async () =>
      listing([
        {
          kind: "file",
          fileId,
          path: "a.ts",
          byteLength: 4,
          availability: { status: "available" },
        },
      ]),
    );
    render(
      <CodeFileExplorerPanel
        checkoutId={checkoutId}
        client={{ list, watch: vi.fn(async function* () {}) } as never}
        extraFolders={["/Users/me/odd\\name"]}
        onOpenFile={vi.fn()}
        threadId={threadId}
      />,
    );

    expect(await screen.findByText(/cannot list this folder/)).toBeVisible();
    expect(await screen.findByRole("treeitem", { name: /a\.ts/ })).toBeVisible();
    expect(list).toHaveBeenCalledTimes(1);
  });
});
