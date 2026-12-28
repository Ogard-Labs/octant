import { decodeThreadId, decodeCodeEvidenceContentId } from "@octant/contracts";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { FolderlessCitedFilesViewer } from "./FolderlessCitedFilesViewer";

vi.mock("../checkout/MonacoEditorAdapter", () => ({
  MonacoEditorAdapter: (props: { ariaLabel: string; value: string; readOnly?: boolean }) => (
    <pre aria-label={props.ariaLabel} data-read-only={props.readOnly ? "true" : "false"}>
      {props.value}
    </pre>
  ),
}));

const threadId = decodeThreadId("00000000-0000-4000-8000-000000000c01");
const mdId = decodeCodeEvidenceContentId("00000000-0000-4000-8000-000000000c02");
const htmlId = decodeCodeEvidenceContentId("00000000-0000-4000-8000-000000000c03");
const pngId = decodeCodeEvidenceContentId("00000000-0000-4000-8000-000000000c04");
const svgId = decodeCodeEvidenceContentId("00000000-0000-4000-8000-000000000c05");

const pngBytes = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

describe("FolderlessCitedFilesViewer", () => {
  it("opens cited Markdown, strictly sandboxed HTML, SVG, and PNG read-only with Preview/Source toggle", async () => {
    const user = userEvent.setup();
    const openCitedFile = vi.fn(async (_thread, path: string) => {
      if (path.endsWith(".md")) {
        return {
          status: "host-file" as const,
          path: "/Users/me/notes.md",
          content: { contentId: mdId, digest: "a".repeat(64), byteLength: 24 },
        };
      }
      if (path.endsWith(".html")) {
        return {
          status: "host-file" as const,
          path: "/Users/me/report.html",
          content: { contentId: htmlId, digest: "b".repeat(64), byteLength: 42 },
        };
      }
      if (path.endsWith(".svg")) {
        return {
          status: "host-file" as const,
          path: "/Users/me/icon.svg",
          content: { contentId: svgId, digest: "c".repeat(64), byteLength: 50 },
        };
      }
      return {
        status: "host-image" as const,
        path: "/Users/me/shot.png",
        mediaType: "image/png" as const,
        content: { contentId: pngId, digest: "d".repeat(64), byteLength: pngBytes.byteLength },
      };
    });
    const citedFileContent = vi.fn(async (id: string) => {
      if (id === String(mdId)) return new TextEncoder().encode("# Overview\n\nHello from Chat.");
      if (id === String(htmlId)) {
        return new TextEncoder().encode("<h1>Report</h1><script>alert(1)</script>");
      }
      if (id === String(svgId)) {
        return new TextEncoder().encode(
          '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
        );
      }
      return pngBytes;
    });
    const folderlessThreadClient = { openCitedFile, citedFileContent };

    const view = render(
      <FolderlessCitedFilesViewer
        folderlessThreadClient={folderlessThreadClient}
        requestedFile={{ file: { path: "~/notes.md" } }}
        threadId={threadId}
      />,
    );

    expect(await screen.findByRole("heading", { name: "Overview" })).toBeVisible();
    expect(screen.getByText("Read only")).toBeVisible();
    expect(screen.queryByRole("button", { name: /save/i })).toBeNull();

    // Toggle Markdown from Preview to Source.
    await user.click(screen.getByRole("button", { name: "Source" }));
    const source = await screen.findByLabelText("Editor for /Users/me/notes.md, read only");
    expect(source).toHaveAttribute("data-read-only", "true");
    expect(source).toHaveTextContent("# Overview");

    // Open HTML citation -> strictly sandboxed iframe (sandbox="", no scripts/same-origin).
    view.rerender(
      <FolderlessCitedFilesViewer
        folderlessThreadClient={folderlessThreadClient}
        requestedFile={{ file: { path: "/Users/me/report.html" } }}
        threadId={threadId}
      />,
    );
    const frame = await screen.findByTitle("HTML preview of report.html");
    expect(frame.tagName).toBe("IFRAME");
    expect(frame.getAttribute("sandbox")).toBe("");
    expect(frame.getAttribute("srcdoc")).toContain("<h1>Report</h1>");

    // Open SVG citation -> rendered via <img>, never inline SVG DOM.
    view.rerender(
      <FolderlessCitedFilesViewer
        folderlessThreadClient={folderlessThreadClient}
        requestedFile={{ file: { path: "/Users/me/icon.svg" } }}
        threadId={threadId}
      />,
    );
    const svgImg = await screen.findByRole("img", { name: "icon.svg" });
    expect(svgImg.getAttribute("src")).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(view.container.querySelector("script")).toBeNull();

    // Open PNG citation -> rendered via <img>.
    view.rerender(
      <FolderlessCitedFilesViewer
        folderlessThreadClient={folderlessThreadClient}
        requestedFile={{ file: { path: "/Users/me/shot.png" } }}
        threadId={threadId}
      />,
    );
    const pngImg = await screen.findByRole("img", { name: "shot.png" });
    expect(pngImg.getAttribute("src")).toMatch(/^data:image\/png;base64,/);
  });

  it("displays the host refusal message cleanly when Strict or protected-files refuses a citation", async () => {
    const openCitedFile = vi.fn(async () => ({
      status: "refused" as const,
      reason: "strict" as const,
      message: "Strict is on, and Chat threads have no bound folders.",
    }));

    render(
      <FolderlessCitedFilesViewer
        folderlessThreadClient={{ openCitedFile, citedFileContent: vi.fn() }}
        requestedFile={{ file: { path: "/Users/me/notes.md" } }}
        threadId={threadId}
      />,
    );

    expect(
      await screen.findByText(
        "/Users/me/notes.md: Strict is on, and Chat threads have no bound folders.",
      ),
    ).toBeVisible();
  });
});
