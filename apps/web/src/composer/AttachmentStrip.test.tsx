import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AttachmentStrip } from "./AttachmentStrip";
import { attachmentOpenKind } from "./attachmentOpenKind";

afterEach(() => vi.restoreAllMocks());

describe("attachment strip", () => {
  it("says it cannot open a PDF or an unknown file here, and offers the file itself where it can be read", async () => {
    const user = userEvent.setup();
    const read = vi.fn(async () => new Blob(["%PDF"], { type: "application/pdf" }));
    render(
      <AttachmentStrip
        attachments={[
          { id: "a", name: "spec.pdf", mediaType: "application/pdf", read },
          { id: "b", name: "build.bin", mediaType: "application/octet-stream" },
        ]}
        label="Attached files"
        placement="message"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Open spec.pdf" }));
    // The first open loads the preview's chunk, Markdown included.
    const pdf = await screen.findByRole("dialog", { name: "spec.pdf" }, { timeout: 10_000 });
    expect(pdf).toHaveTextContent("Octant can't show a PDF attachment here.");
    expect(within(pdf).getByRole("button", { name: "Download" })).toBeEnabled();
    expect(within(pdf).getByRole("button", { name: "Close" })).toHaveAttribute(
      "data-variant",
      "outline",
    );
    await user.click(within(pdf).getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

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
