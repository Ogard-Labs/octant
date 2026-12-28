import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { FolderComposerImages } from "./useFolderComposerImages";
import { WorkImageAttachmentChips } from "./WorkImageAttachmentChips";

function imagesOf(
  names: ReadonlyArray<string>,
  others: ReadonlyArray<File> = [],
): FolderComposerImages {
  return {
    staged: [
      ...names.map((name, index) => ({
        id: `image-${index}`,
        file: new File([new Uint8Array(2048)], name, { type: "image/png" }),
        displayName: name,
        previewUrl: `blob:${name}`,
      })),
      ...others.map((file, index) => ({
        id: `file-${index}`,
        file,
        displayName: file.name,
        previewUrl: "",
      })),
    ],
    message: undefined,
    remove: vi.fn(),
  } as unknown as FolderComposerImages;
}

describe("WorkImageAttachmentChips", () => {
  it("opens a staged image large with its name and size and steps between images with the arrow keys", async () => {
    const user = userEvent.setup();
    render(<WorkImageAttachmentChips images={imagesOf(["first.png", "second.png"])} />);

    await user.click(screen.getByRole("button", { name: "Open first.png" }));
    const dialog = await screen.findByRole("dialog", { name: "Preview first.png" });
    expect(dialog).toHaveTextContent("first.png");
    expect(dialog).toHaveTextContent("2.0 KB · 1 of 2");

    await user.keyboard("{ArrowRight}");
    expect(await screen.findByRole("dialog", { name: "Preview second.png" })).toHaveTextContent(
      "2 of 2",
    );

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens a staged text file in the text preview, and names its remove control", async () => {
    const user = userEvent.setup();
    const images = imagesOf(
      [],
      [new File(["line one\nline two"], "notes.txt", { type: "text/plain" })],
    );
    render(<WorkImageAttachmentChips images={images} />);

    expect(screen.getByRole("button", { name: "Remove notes.txt" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Open notes.txt" }));
    const dialog = await screen.findByRole("dialog", { name: "notes.txt" }, { timeout: 10_000 });
    expect(await within(dialog).findByTestId("preview-viewer-text")).toHaveTextContent(
      "line one line two",
    );
  });
});
