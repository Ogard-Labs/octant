import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AttachmentStrip } from "./AttachmentStrip";
import { attachmentOpenKind } from "./attachmentOpenKind";
import { openPdf, type PdfOpenOutcome } from "./pdfDocument";

// The PDF renderer draws into canvases, which this document has none of; the
// viewer's behaviour around it is what is tested here.
vi.mock("./pdfDocument", () => ({ openPdf: vi.fn() }));

function openedPdf(pageCount: number): PdfOpenOutcome {
  return {
    status: "open",
    pages: {
      pageCount,
      draw: vi.fn(() => ({
        done: Promise.resolve({ status: "drawn" as const, aspect: 0.75 }),
        cancel: vi.fn(),
      })),
      text: vi.fn(async (page: number) => `Words on page ${String(page)}`),
      close: vi.fn(),
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(openPdf).mockReset();
});

describe("attachment strip", () => {
  it("keeps the keyboard on the next file's Remove, and gives it to the prompt after the last", async () => {
    const user = userEvent.setup();
    const send = vi.fn();
    function Composer() {
      const [names, setNames] = useState(["plan.md", "notes.txt", "budget.csv"]);
      return (
        <div className="composer">
          <AttachmentStrip
            attachments={names.map((name) => ({ id: name, name }))}
            label="Files"
            onRemove={(id) => setNames((current) => current.filter((name) => name !== id))}
            placement="composer"
          />
          <textarea
            aria-label="Message"
            className="composer-input"
            onKeyDown={({ key }) => key === "Enter" && send()}
          />
        </div>
      );
    }
    render(<Composer />);
    const remove = (name: string) => screen.getByRole("button", { name: `Remove ${name}` });
    remove("notes.txt").focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(remove("budget.csv")).toHaveFocus());
    await user.keyboard("{Enter}");
    await waitFor(() => expect(remove("plan.md")).toHaveFocus());
    expect(send).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Message" })).toHaveFocus());
    expect(screen.queryByRole("list", { name: "Files" })).toBeNull();
  });

  it("shows the full action and filename on keyboard focus for both controls", async () => {
    const user = userEvent.setup();
    const name = "quarterly-research-observations-final-2026.xlsx";
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(
      function (this: HTMLElement) {
        return this.classList.contains("attachment-chip__name") ? 400 : 0;
      },
    );
    render(
      <AttachmentStrip
        attachments={[{ id: "a", name }]}
        label="Attached files"
        placement="composer"
        onRemove={vi.fn()}
      />,
    );
    const chip = screen.getByRole("button", { name: `Open ${name}` });
    expect(chip.querySelector(".attachment-chip__suffix")).toHaveTextContent("2026.xlsx");
    for (const action of ["Open", "Remove"]) {
      await user.tab();
      expect(screen.getByRole("button", { name: `${action} ${name}` })).toHaveFocus();
      expect(await screen.findByRole("tooltip")).toHaveTextContent(`${action} ${name}`);
    }
  });

  it("opens a PDF's pages in the viewer, each named for its place, with Download beside them", async () => {
    const user = userEvent.setup();
    vi.mocked(openPdf).mockResolvedValue(openedPdf(2));
    const read = vi.fn(async () => new Blob(["%PDF-1.7"], { type: "application/pdf" }));
    render(
      <AttachmentStrip
        attachments={[{ id: "a", name: "spec.pdf", mediaType: "application/pdf", read }]}
        label="Attached files"
        placement="message"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Open spec.pdf" }));
    // The first open loads the dialog's chunk and then the viewer's.
    const pdf = await screen.findByRole("dialog", { name: "spec.pdf" }, { timeout: 10_000 });
    const pages = await within(pdf).findByRole(
      "region",
      { name: "spec.pdf, 2 pages" },
      { timeout: 10_000 },
    );
    expect(pages).toHaveAttribute("tabindex", "0");
    expect(within(pages).getByRole("img", { name: "Page 1 of 2" })).toBeInTheDocument();
    expect(within(pages).getByRole("img", { name: "Page 2 of 2" })).toBeInTheDocument();
    // A screen reader reads each page's words.
    expect(await within(pages).findByText("Words on page 2")).toBeInTheDocument();
    expect(read).toHaveBeenCalledOnce();
    expect([...(vi.mocked(openPdf).mock.calls[0]?.[0] ?? [])]).toEqual([
      ...new TextEncoder().encode("%PDF-1.7"),
    ]);
    expect(within(pdf).getByRole("button", { name: "Download" })).toBeEnabled();
    expect(within(pdf).getByRole("button", { name: "Close" })).toHaveAttribute(
      "data-variant",
      "outline",
    );
  });

  it.each([
    ["damaged", { status: "damaged" } as const, "This PDF is damaged, so Octant can't show it."],
    [
      "password-protected",
      { status: "password" } as const,
      "This PDF is protected by a password, so Octant can't show it.",
    ],
  ])("says a %s PDF can't be shown and still offers it as a download", async (_, outcome, says) => {
    const user = userEvent.setup();
    vi.mocked(openPdf).mockResolvedValue(outcome);
    render(
      <AttachmentStrip
        attachments={[
          {
            id: "a",
            name: "broken.pdf",
            mediaType: "application/pdf",
            read: async () => new Blob(["not a pdf"]),
          },
        ]}
        label="Attached files"
        placement="message"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Open broken.pdf" }));
    const dialog = await screen.findByRole("dialog", { name: "broken.pdf" }, { timeout: 10_000 });
    expect(await within(dialog).findByText(says, {}, { timeout: 10_000 })).toBeVisible();
    expect(within(dialog).queryByRole("region")).toBeNull();
    expect(within(dialog).getByRole("button", { name: "Download" })).toBeEnabled();
  });

  it("says a PDF past the preview limit is too large without reading it", async () => {
    const user = userEvent.setup();
    const read = vi.fn(async () => new Blob(["%PDF"]));
    render(
      <AttachmentStrip
        attachments={[
          { id: "a", name: "big.pdf", mediaType: "application/pdf", bytes: 9 * 1024 * 1024, read },
        ]}
        label="Attached files"
        placement="message"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Open big.pdf" }));
    const dialog = await screen.findByRole("dialog", { name: "big.pdf" }, { timeout: 10_000 });
    expect(
      await within(dialog).findByText("This PDF is too large to preview.", {}, { timeout: 10_000 }),
    ).toBeVisible();
    expect(read).not.toHaveBeenCalled();
    expect(openPdf).not.toHaveBeenCalled();
    expect(within(dialog).getByRole("button", { name: "Download" })).toBeEnabled();
  });

  it("says it cannot open an unknown file here, and offers no download where it cannot be read", async () => {
    const user = userEvent.setup();
    render(
      <AttachmentStrip
        attachments={[{ id: "b", name: "build.bin", mediaType: "application/octet-stream" }]}
        label="Attached files"
        placement="message"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Open build.bin" }));
    const other = await screen.findByRole("dialog", { name: "build.bin" });
    expect(other).toHaveTextContent("Octant can't open this kind of file here.");
    expect(other).toHaveTextContent("This window can't read the file.");
    expect(within(other).queryByRole("button", { name: "Download" })).toBeNull();
  });

  it("says a text file past the preview limit is too large without reading it, and offers it as a download", async () => {
    const user = userEvent.setup();
    const read = vi.fn(async () => new Blob(["huge"]));
    render(
      <AttachmentStrip
        attachments={[
          { id: "a", name: "huge.log", mediaType: "text/plain", bytes: 6 * 1024 * 1024, read },
        ]}
        label="Attached files"
        placement="message"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Open huge.log" }));
    const dialog = await screen.findByRole("dialog", { name: "huge.log" }, { timeout: 10_000 });
    expect(dialog).toHaveTextContent("This file is too large to preview.");
    expect(within(dialog).getByRole("button", { name: "Download" })).toBeEnabled();
    expect(read).not.toHaveBeenCalled();
  });

  it("reads a sent picture from the host when it is opened and shows it in the viewer", async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:read");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const read = vi.fn(async () => new Blob([new Uint8Array(4)], { type: "image/png" }));
    render(
      <AttachmentStrip
        attachments={[{ id: "a", name: "screen.png", mediaType: "image/png", read }]}
        label="Attached files"
        placement="message"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Open screen.png" }));
    const viewer = await screen.findByRole("dialog", { name: "Preview screen.png" });
    expect(within(viewer).getByRole("img", { name: "screen.png" })).toHaveAttribute(
      "src",
      "blob:read",
    );
    expect(read).toHaveBeenCalledOnce();
  });

  it("reads the strip's other pictures with the one that opens, so the viewer steps to them", async () => {
    const user = userEvent.setup();
    let made = 0;
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:read-${(made += 1)}`);
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const read = vi.fn(async () => new Blob([new Uint8Array(4)], { type: "image/png" }));
    const film = vi.fn(async () => new Blob([new Uint8Array(4)], { type: "video/mp4" }));
    render(
      <AttachmentStrip
        attachments={[
          { id: "a", name: "first.png", mediaType: "image/png", read },
          { id: "b", name: "second.png", mediaType: "image/png", read },
          { id: "c", name: "clip.mp4", mediaType: "video/mp4", read: film },
        ]}
        label="Attached files"
        placement="message"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Open first.png" }));
    expect(await screen.findByRole("dialog", { name: "Preview first.png" })).toBeVisible();
    expect(read).toHaveBeenCalledTimes(2);
    // A video is read when it is the one opened, not with its neighbours.
    expect(film).not.toHaveBeenCalled();
    await user.keyboard("{ArrowRight}");
    expect(await screen.findByRole("dialog", { name: "Preview second.png" })).toBeVisible();
  });

  it("says the host no longer has a file, on its chip and when it opens, and nothing about its kind", async () => {
    const user = userEvent.setup();
    const read = vi.fn(async () => new Blob(["gone"]));
    render(
      <AttachmentStrip
        attachments={[
          { id: "a", name: "screen.png", mediaType: "image/png", read, unavailable: "gone" },
        ]}
        label="Attached files"
        placement="message"
      />,
    );

    const chip = screen.getByRole("button", { name: "Open screen.png (unavailable)" });
    expect(chip).toHaveTextContent("screen.png (unavailable)");
    await user.click(chip);
    const dialog = await screen.findByRole("dialog", { name: "screen.png" }, { timeout: 10_000 });
    expect(dialog).toHaveTextContent("Octant no longer has this file.");
    expect(dialog).not.toHaveTextContent("kind of file");
    expect(dialog).not.toHaveTextContent("This window");
    expect(within(dialog).queryByRole("button", { name: "Download" })).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it("says a picture could not be read when its read fails, and that a download failed", async () => {
    const user = userEvent.setup();
    const refused = vi.fn(async (): Promise<Blob> => {
      throw new Error("503");
    });
    render(
      <AttachmentStrip
        attachments={[
          { id: "a", name: "screen.png", mediaType: "image/png", read: refused },
          { id: "b", name: "build.bin", mediaType: "application/octet-stream", read: refused },
        ]}
        label="Attached files"
        placement="message"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Open screen.png" }));
    const picture = await screen.findByRole("dialog", { name: "screen.png" }, { timeout: 10_000 });
    expect(picture).toHaveTextContent("Octant couldn't read this file.");
    expect(picture).not.toHaveTextContent("kind of file");
    await user.click(within(picture).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(screen.getByRole("button", { name: "Open build.bin" }));
    const file = await screen.findByRole("dialog", { name: "build.bin" });
    await user.click(within(file).getByRole("button", { name: "Download" }));
    await waitFor(() => expect(file).toHaveTextContent("Octant couldn't read this file."));
    expect(within(file).queryByRole("button", { name: "Download" })).toBeNull();
  });

  it("carries a remove control named for the file only in a composer", () => {
    const attachments = [{ id: "a", name: "notes.txt", mediaType: "text/plain" }];
    const { rerender } = render(
      <AttachmentStrip
        attachments={attachments}
        label="Attached files"
        onRemove={vi.fn()}
        placement="composer"
      />,
    );
    expect(screen.getByRole("button", { name: "Remove notes.txt" })).toBeVisible();
    rerender(
      <AttachmentStrip attachments={attachments} label="Attached files" placement="message" />,
    );
    expect(screen.queryByRole("button", { name: "Remove notes.txt" })).toBeNull();
  });
});

describe("how an attachment opens", () => {
  it("opens pictures and videos in the viewer, text and code in the preview, and the rest as files", () => {
    expect(attachmentOpenKind("shot.png", "image/png")).toBe("picture");
    expect(attachmentOpenKind("shot.png", "application/octet-stream")).toBe("picture");
    expect(attachmentOpenKind("photo.heic", "image/heic")).toBe("other");
    expect(attachmentOpenKind("clip.mov", "video/quicktime")).toBe("video");
    expect(attachmentOpenKind("main.ts", "application/octet-stream")).toBe("text");
    expect(attachmentOpenKind("server.log", undefined)).toBe("text");
    expect(attachmentOpenKind("README.md", "text/markdown")).toBe("markdown");
    expect(attachmentOpenKind("spec.pdf", "application/pdf")).toBe("pdf");
    expect(attachmentOpenKind("budget.xlsx", "application/octet-stream")).toBe("other");
  });
});
