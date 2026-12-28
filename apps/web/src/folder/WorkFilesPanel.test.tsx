import { decodeProjectId, decodeThreadId } from "@octant/contracts";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { FileDisplayMaskContext } from "../privacy/displayMask";
import { WorkFilesPanel } from "./WorkFilesPanel";

const projectId = decodeProjectId("00000000-0000-4000-8000-0000000009b1");
const threadId = decodeThreadId("00000000-0000-4000-8000-0000000007b1");

function listing(
  entries: ReadonlyArray<Record<string, unknown>>,
  truncated = false,
): Record<string, unknown> {
  return {
    status: "listed",
    listing: {
      kind: "work-file-listing",
      threadId,
      projectId,
      entries,
      truncated,
      observedAt: "2026-09-04T10:00:00.000Z",
    },
  };
}

function client(result: unknown) {
  return { list: vi.fn(async () => result) } as never;
}

describe("WorkFilesPanel", () => {
  it("masks the structured server location while keeping the file list read-only", async () => {
    const list = vi.fn().mockResolvedValue(listing([]));
    const preview = (enabled: boolean) => (
      <FileDisplayMaskContext value={{ enabled }}>
        <WorkFilesPanel
          client={{ list }}
          projectId={projectId}
          threadId={threadId}
          serverLocation="notes:/srv/work"
        />
      </FileDisplayMaskContext>
    );
    const mounted = render(preview(true));
    expect(await screen.findByText("This folder is empty.")).toBeVisible();
    expect(screen.getByText(/Names and sizes only/)).toHaveTextContent("Files on ••••.");
    mounted.rerender(preview(false));
    expect(screen.getByText(/Names and sizes only/)).toHaveTextContent("Files on notes:/srv/work.");
  });

  it("refreshes server names and sizes without offering file actions", async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce(
        listing(
          [{ kind: "file", path: "server-only.md", byteLength: 12, origin: "untouched" }],
          true,
        ),
      )
      .mockResolvedValueOnce(listing([]));
    const onOpenFile = vi.fn();
    const user = userEvent.setup();
    render(
      <WorkFilesPanel
        client={{ list }}
        projectId={projectId}
        threadId={threadId}
        serverLocation="notes:/srv/work"
        onOpenFile={onOpenFile}
      />,
    );
    expect(await screen.findByTitle("server-only.md")).toBeVisible();
    expect(screen.getByText(/Names and sizes only/)).toBeVisible();
    expect(screen.getByText("12 B")).toBeVisible();
    expect(screen.queryByRole("button", { name: /server-only.md/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Refresh files" }));
    expect(await screen.findByText("This folder is empty.")).toBeVisible();
    expect(screen.queryByTitle("server-only.md")).toBeNull();
    expect(onOpenFile).not.toHaveBeenCalled();
    expect(list).toHaveBeenCalledTimes(2);
  });
  it("puts Refresh on the first heading's row instead of a row of its own", async () => {
    render(
      <WorkFilesPanel
        client={client(
          listing([{ kind: "file", path: "notes.txt", byteLength: 12, origin: "untouched" }]),
        )}
        projectId={projectId}
        threadId={threadId}
      />,
    );

    const heading = await screen.findByRole("heading", { name: "In this folder" });
    const refresh = screen.getByRole("button", { name: "Refresh files" });
    expect(refresh.parentElement).toContainElement(heading);
  });
  it("names what the work produced above the rest of the folder", async () => {
    render(
      <WorkFilesPanel
        client={client(
          listing([
            {
              kind: "file",
              path: "summary.docx",
              byteLength: 2048,
              origin: "authored",
              artifact: {
                artifactId: "00000000-0000-4000-8000-0000000005b1",
                format: "docx",
                sequence: 3,
              },
            },
            { kind: "file", path: "notes.txt", byteLength: 12, origin: "untouched" },
            { kind: "directory", path: "research" },
          ]),
        )}
        projectId={projectId}
        threadId={threadId}
      />,
    );

    const made = await screen.findByRole("region", { name: "Made here" });
    const authored = within(made).getByTitle("summary.docx");
    expect(authored).toHaveTextContent("summary.docx");
    // Format and version come from the host's artifact record, never a guess
    // at the extension.
    expect(within(made).getByText("Word · v3 · 2 KB")).toBeVisible();

    const folder = screen.getByRole("region", { name: "In this folder" });
    expect(within(folder).getByTitle("notes.txt")).toHaveTextContent("notes.txt");
    expect(within(folder).getByText("research")).toBeVisible();
    expect(within(folder).getByText("Folder")).toBeVisible();
  });

  it("ignores a delayed Work citation after selecting another file", async () => {
    const citation = Promise.withResolvers<unknown>();
    const onOpenDocument = vi.fn();
    const user = userEvent.setup();
    const client = {
      list: vi.fn().mockResolvedValue({
        status: "listed",
        listing: {
          threadId,
          projectId,
          previewHostId: "host",
          entries: [
            {
              kind: "file",
              path: "new.pdf",
              byteLength: 5,
              origin: "untouched",
              preview: { targetId: "new", opaqueRef: "new-ref" },
            },
          ],
        },
      }),
      openCitedFile: vi.fn().mockReturnValue(citation.promise),
    };
    render(
      <WorkFilesPanel
        client={client}
        projectId={projectId}
        threadId={threadId}
        requestedFile={{ file: { path: "old.pdf" } }}
        onOpenFile={vi.fn()}
        onOpenDocument={onOpenDocument}
      />,
    );
    await user.click(await screen.findByRole("button", { name: /new.pdf/ }));
    await act(async () =>
      citation.resolve({
        status: "project-file",
        path: "old.pdf",
        previewHostId: "host",
        preview: { targetId: "old", opaqueRef: "old-ref" },
      }),
    );
    expect(onOpenDocument).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ targetId: "new" }),
      "Main folder",
    );
  });

  it("opens same-named local documents beside the thread with the chosen host reference", async () => {
    const onOpenFile = vi.fn();
    const onOpenDocument = vi.fn();
    const user = userEvent.setup();
    const entries = ["drafts/plan.docx", "/extra/finals/plan.docx"].map((path, index) => ({
      kind: "file",
      byteLength: 5,
      origin: "untouched",
      path,
      preview: { targetId: "target-" + index, opaqueRef: "ref-" + index },
    }));
    const client = {
      list: vi.fn().mockResolvedValue({
        status: "listed",
        listing: { entries, projectId, threadId, previewHostId: "host" },
      }),
    };
    render(<WorkFilesPanel {...{ client, projectId, threadId, onOpenDocument, onOpenFile }} />);
    await user.click((await screen.findAllByRole("button", { name: /plan.docx/ }))[1]!);
    expect(onOpenDocument).toHaveBeenCalledWith(
      {
        kind: "file",
        targetId: "target-1",
        opaqueRef: "ref-1",
        projectId,
        hostId: "host",
        displayName: "plan.docx",
      },
      "finals",
    );
    expect(onOpenFile).not.toHaveBeenCalled();
  });

  it("opens a listed file through the target the host minted for it", async () => {
    const onOpenFile = vi.fn();
    const user = userEvent.setup();
    render(
      <WorkFilesPanel
        client={client({
          status: "listed",
          listing: {
            kind: "work-file-listing",
            threadId,
            projectId,
            entries: [
              {
                kind: "file",
                path: "summary.md",
                byteLength: 10,
                origin: "authored",
                preview: {
                  targetId: "00000000-0000-4000-8000-0000000004a1",
                  opaqueRef: "00000000-0000-4000-8000-0000000004a2",
                },
              },
            ],
            previewHostId: "00000000-0000-4000-8000-0000000004a3",
            truncated: false,
            observedAt: "2026-09-04T10:00:00.000Z",
          },
        })}
        onOpenFile={onOpenFile}
        projectId={projectId}
        threadId={threadId}
      />,
    );

    await user.click(await screen.findByRole("button", { name: /summary\.md/ }));

    // Every value comes from the host: the renderer never assembles a target of
    // its own, and never names a path.
    expect(onOpenFile).toHaveBeenCalledWith({
      targetId: "00000000-0000-4000-8000-0000000004a1",
      opaqueRef: "00000000-0000-4000-8000-0000000004a2",
      hostId: "00000000-0000-4000-8000-0000000004a3",
      projectId,
      displayName: "summary.md",
    });
  });

  it("shows a file in an extra folder by its own name and opens it with a path-free name", async () => {
    const onOpenFile = vi.fn();
    const user = userEvent.setup();
    render(
      <WorkFilesPanel
        client={client({
          status: "listed",
          listing: {
            kind: "work-file-listing",
            threadId,
            projectId,
            entries: [
              { kind: "directory", path: "/Users/me/Notes" },
              {
                kind: "file",
                path: "/Users/me/Notes/ideas.md",
                byteLength: 10,
                origin: "untouched",
                preview: {
                  targetId: "00000000-0000-4000-8000-0000000004b1",
                  opaqueRef: "00000000-0000-4000-8000-0000000004b2",
                },
              },
            ],
            previewHostId: "00000000-0000-4000-8000-0000000004b3",
            truncated: false,
            observedAt: "2026-09-04T10:00:00.000Z",
          },
        })}
        onOpenFile={onOpenFile}
        projectId={projectId}
        threadId={threadId}
      />,
    );

    await user.click(await screen.findByRole("button", { name: /ideas\.md/ }));

    expect(onOpenFile).toHaveBeenCalledWith(expect.objectContaining({ displayName: "ideas.md" }));
  });

  it("leaves a file the host gave no target inert rather than looking clickable", async () => {
    const onOpenFile = vi.fn();
    render(
      <WorkFilesPanel
        client={client(
          listing([{ kind: "file", path: "notes.txt", byteLength: 4, origin: "untouched" }]),
        )}
        onOpenFile={onOpenFile}
        projectId={projectId}
        threadId={threadId}
      />,
    );

    const row = await screen.findByTitle("notes.txt");
    expect(row).toHaveTextContent("notes.txt");
    expect(screen.queryByRole("button", { name: /notes\.txt/ })).not.toBeInTheDocument();
  });

  it("shows a nested folder's own name with its parent beside it", async () => {
    render(
      <WorkFilesPanel
        client={client(listing([{ kind: "directory", path: "research/sources" }]))}
        projectId={projectId}
        threadId={threadId}
      />,
    );

    const row = await screen.findByTitle("research/sources");
    expect(row).toHaveTextContent("sources");
    expect(within(row).getByText("research · Folder")).toBeVisible();
  });

  it("states no format for a file the folder already held", async () => {
    render(
      <WorkFilesPanel
        client={client(
          listing([{ kind: "file", path: "brief.pdf", byteLength: 900, origin: "untouched" }]),
        )}
        projectId={projectId}
        threadId={threadId}
      />,
    );

    const folder = await screen.findByRole("region", { name: "In this folder" });
    expect(within(folder).getByText("900 B")).toBeVisible();
    expect(screen.queryByText(/PDF/)).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Made here" })).not.toBeInTheDocument();
  });

  it("says the list is incomplete when the host truncated the walk", async () => {
    render(
      <WorkFilesPanel
        client={client(
          listing([{ kind: "file", path: "a.txt", byteLength: 1, origin: "untouched" }], true),
        )}
        projectId={projectId}
        threadId={threadId}
      />,
    );

    expect(
      await screen.findByText("Octant listed part of this folder. The list is incomplete."),
    ).toBeVisible();
  });

  it("surfaces the host's own refusal rather than an empty folder", async () => {
    render(
      <WorkFilesPanel
        client={client({
          status: "failed",
          failure: {
            category: "not-found",
            message: "That folder is not inside this Project's folder.",
          },
        })}
        projectId={projectId}
        threadId={threadId}
      />,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That folder is not inside this Project's folder.",
    );
  });

  it("reports unavailable rather than listing when the thread has no Project", async () => {
    const listClient = client(listing([]));
    render(<WorkFilesPanel client={listClient} threadId={threadId} />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Project files are unavailable in this window.",
    );
  });

  it("opens a cited file inside the folder Project through its host-minted opaque preview reference", async () => {
    const onOpenFile = vi.fn();
    const openCitedFile = vi.fn(async () => ({
      status: "project-file" as const,
      path: "notes/plan.md",
      previewHostId: "00000000-0000-4000-8000-0000000004c3" as never,
      preview: {
        targetId: "00000000-0000-4000-8000-0000000004c1" as never,
        opaqueRef: "00000000-0000-4000-8000-0000000004c2" as never,
      },
    }));
    render(
      <WorkFilesPanel
        client={{ list: vi.fn(async () => listing([]) as never), openCitedFile }}
        onOpenFile={onOpenFile}
        projectId={projectId}
        requestedFile={{ file: { path: "notes/plan.md" } }}
        threadId={threadId}
      />,
    );

    await screen.findByText("This folder is empty.");
    expect(openCitedFile).toHaveBeenCalledWith(projectId, threadId, "notes/plan.md");
    expect(onOpenFile).toHaveBeenCalledWith({
      targetId: "00000000-0000-4000-8000-0000000004c1",
      opaqueRef: "00000000-0000-4000-8000-0000000004c2",
      hostId: "00000000-0000-4000-8000-0000000004c3",
      projectId,
      displayName: "plan.md",
    });
  });

  it("shows a cited file outside the folder Project read-only with rendered preview and surfaces host refusals", async () => {
    const user = userEvent.setup();
    const contentId = "00000000-0000-4000-8000-0000000004d1";
    const openCitedFile = vi.fn(async (_project, _thread, path: string) => {
      if (path.endsWith(".html")) {
        return {
          status: "host-file" as const,
          path: "/private/tmp/demo.html",
          content: { contentId: contentId as never, digest: "a".repeat(64), byteLength: 16 },
        };
      }
      return {
        status: "refused" as const,
        reason: "strict" as const,
        message: "Strict is on, and this file is outside the thread's folders.",
      };
    });
    const citedContent = vi.fn(async () => new TextEncoder().encode("<h2>Demo</h2>"));
    const folderArchiveClient = {
      list: vi.fn(
        async () =>
          listing([
            { kind: "file", path: "notes.txt", byteLength: 10, origin: "untouched" },
          ]) as never,
      ),
      openCitedFile,
      citedContent,
    };

    const view = render(
      <WorkFilesPanel
        client={folderArchiveClient}
        projectId={projectId}
        requestedFile={{ file: { path: "/private/tmp/demo.html" } }}
        threadId={threadId}
      />,
    );

    const frame = await screen.findByTitle("HTML preview of demo.html");
    expect(frame.tagName).toBe("IFRAME");
    expect(frame.getAttribute("sandbox")).toBe("");
    expect(screen.getByText("Outside this Project · read only")).toBeVisible();

    // Switching to the Folder tab shows the Project's folder list again.
    await user.click(screen.getByRole("tab", { name: "Folder" }));
    expect(await screen.findByTitle("notes.txt")).toBeVisible();

    // A refused citation shows the host's refusal cleanly without crashing.
    view.rerender(
      <WorkFilesPanel
        client={folderArchiveClient}
        projectId={projectId}
        requestedFile={{ file: { path: "/private/tmp/blocked.md" } }}
        threadId={threadId}
      />,
    );
    expect(
      await screen.findByText(
        "/private/tmp/blocked.md: Strict is on, and this file is outside the thread's folders.",
      ),
    ).toBeVisible();
  });
});
