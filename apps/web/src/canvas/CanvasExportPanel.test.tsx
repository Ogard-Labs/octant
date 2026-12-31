import {
  decodeCanvasExportApprovalCard,
  decodeCanvasExportDecideResult,
  decodeCanvasExportOfferList,
  decodeCanvasExportHistory,
  decodeCanvasExportPrepareResult,
  type CanvasExportOfferList,
} from "@octant/contracts/canvas-export";
import { decodeCanvasExportFolderView } from "@octant/contracts/canvas-export-folder";
import { decodeFolderBrowseResult } from "@octant/contracts/folder-browse";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CanvasExportPanel, type CanvasExportPanelProps } from "./CanvasExportPanel";
import { CanvasSaveCopyPanel } from "./CanvasSaveCopyPanel";
import { folderCopyFixture } from "./folderCopyFixture";

const canvasId = "11111111-1111-4111-8111-111111111111";
const versionId = "22222222-2222-4222-8222-222222222222";
const approvalId = "44444444-4444-4444-8444-444444444444";

function offers(): CanvasExportOfferList {
  return {
    schemaVersion: 1,
    kind: "canvas-export-offers",
    canvasId: canvasId as CanvasExportOfferList["canvasId"],
    versionId: versionId as CanvasExportOfferList["versionId"],
    sequence: 1,
    targets: [
      {
        targetId: "reading-copy" as CanvasExportOfferList["targets"][number]["targetId"],
        label: "Reading copy",
        formats: ["markdown"],
        status: "ready",
      },
      {
        targetId: "archive-copy" as CanvasExportOfferList["targets"][number]["targetId"],
        label: "Archive copy",
        formats: ["markdown"],
        status: "not-connected",
        message: "This destination is not connected.",
      },
    ],
  };
}

function offerFor(targetId: string, format: string) {
  return decodeCanvasExportOfferList({
    ...offers(),
    targets: [{ targetId, label: "Export destination", formats: [format], status: "ready" }],
  });
}

/** Takes the first destination that can be used: only a ready folder is chosen beforehand. */
async function chooseDestination(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("combobox", { name: "Destination" }));
  const ready = (await screen.findAllByRole("option")).find(
    (option) => option.getAttribute("aria-disabled") !== "true",
  );
  if (ready === undefined) throw new Error("Expected a destination that can be used.");
  await user.click(ready);
}

describe("CanvasExportPanel", () => {
  it("names each choice, says once why a destination cannot be used, and offers Cancel", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <CanvasExportPanel
        offers={offers()}
        onClose={onClose}
        onDecide={vi.fn() as never}
        onPrepare={vi.fn() as never}
      />,
    );
    // A label a person can see over each select, not only a spoken name.
    expect(screen.getByText("Destination", { selector: "label" })).toBeVisible();
    // Nothing outside this computer is chosen for the person, so no format is
    // asked for and nothing can be reviewed until they pick a place.
    expect(screen.queryByText("Format", { selector: "label" })).toBeNull();
    expect(screen.getByRole("button", { name: "Review export" })).toBeDisabled();
    // The name and why it cannot be used, said once.
    const row = screen
      .getByText("Archive copy", { selector: ".artifact-line__title" })
      .closest("li");
    expect(row).toHaveTextContent("Archive copyThis destination is not connected.");
    // The ready ones are named in the menu alone.
    expect(row?.parentElement?.children).toHaveLength(1);
    // The answers stand together: the way out first, the one that acts last.
    const answers = screen.getByRole("button", { name: "Review export" }).parentElement;
    expect(answers).toHaveClass("octant-dialog__actions");
    expect(
      Array.from(answers?.querySelectorAll("button") ?? [], (button) => button.textContent),
    ).toEqual(["Cancel", "Review export"]);
    await chooseDestination(user);
    expect(screen.getByText("Format", { selector: "label" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("offers no Cancel where nothing closes the panel", () => {
    render(
      <CanvasExportPanel
        offers={offers()}
        onDecide={vi.fn() as never}
        onPrepare={vi.fn() as never}
      />,
    );
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(screen.getByRole("button", { name: "Review export" })).toBeVisible();
  });

  it("shows the rendered payload and the destination before anything is sent", async () => {
    const user = userEvent.setup();
    const onPrepare = vi.fn(async () => ({
      kind: "approval" as const,
      card: {
        schemaVersion: 1 as const,
        kind: "canvas-export-approval" as const,
        approvalId: approvalId as CanvasExportOfferList["canvasId"],
        canvasId: canvasId as CanvasExportOfferList["canvasId"],
        versionId: versionId as CanvasExportOfferList["versionId"],
        sequence: 1,
        targetId: "reading-copy" as CanvasExportOfferList["targets"][number]["targetId"],
        destinationLabel: "Reading copy",
        format: "markdown" as const,
        title: "Launch plan",
        payload: "# Launch plan\n",
        payloadDigest:
          "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef" as CanvasExportOfferList["targets"][number]["targetId"],
        byteLength: 15,
      },
    }));
    const onDecide = vi.fn();
    render(
      <CanvasExportPanel
        offers={offers()}
        onDecide={onDecide as never}
        onPrepare={onPrepare as never}
      />,
    );

    expect(screen.getByText("This destination is not connected.")).toBeInTheDocument();
    await chooseDestination(user);
    await user.click(screen.getByRole("button", { name: "Review export" }));

    expect(onDecide).not.toHaveBeenCalled();
    expect(await screen.findByText("Export to Reading copy")).toBeInTheDocument();
    expect(screen.getByTestId("canvas-export-payload")).toHaveTextContent("# Launch plan");
    // The question is the dialog's own title, and the answers stand on its
    // foot: the way out first, the answer that sends last. Neither has the
    // focus of the button that asked for the review.
    expect(screen.getByRole("group", { name: "Approve export" })).toBeInTheDocument();
    const answers = screen.getByRole("button", { name: "Approve export" }).parentElement;
    expect(answers).toHaveClass("octant-dialog__actions");
    expect(
      Array.from(answers?.querySelectorAll("button") ?? [], (button) => [
        button.textContent,
        button.getAttribute("data-variant"),
      ]),
    ).toEqual([
      ["Don't export", "secondary"],
      ["Approve export", "default"],
    ]);
    expect(answers).not.toContainElement(document.activeElement as HTMLElement);
    // Review export stood here: a double click on it has read no question.
    for (const name of ["Don't export", "Approve export"])
      fireEvent.click(screen.getByRole("button", { name }), { detail: 2 });
    expect(onDecide).not.toHaveBeenCalled();
  });

  it("shows each image a share document sends beside its text before anything is sent", async () => {
    const user = userEvent.setup();
    const image = {
      imageRef: "image-1",
      mediaType: "image/png" as const,
      byteLength: 2048,
      sha256: "d".repeat(64),
      data: "iVBORw0KGgo=",
    };
    const onPrepare = vi.fn(async () => ({
      kind: "approval" as const,
      card: {
        schemaVersion: 1 as const,
        kind: "canvas-export-approval" as const,
        approvalId,
        canvasId,
        versionId,
        sequence: 1,
        targetId: "reading-copy",
        destinationLabel: "Reading copy",
        format: "share-document" as const,
        title: "Launch plan",
        payload: '{ "imageRef": "image-1" }',
        images: [image],
        payloadDigest: "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        byteLength: 25,
      },
    }));
    render(
      <CanvasExportPanel
        offers={{
          ...offers(),
          targets: [{ ...offers().targets[0]!, formats: ["share-document"] }],
        }}
        onDecide={vi.fn() as never}
        onPrepare={onPrepare as never}
      />,
    );

    await chooseDestination(user);
    await user.click(screen.getByRole("button", { name: "Review export" }));
    const images = await screen.findByTestId("canvas-export-images");
    expect(images).toHaveTextContent("Sends this image with the document:");
    expect(images).toHaveTextContent("image-1");
    expect(screen.getByRole("img", { name: "image-1, sent with the document" })).toHaveAttribute(
      "src",
      `data:image/png;base64,${image.data}`,
    );
  });

  it("says a delivered export could not be recorded instead of reporting a failure", async () => {
    const user = userEvent.setup();
    const onPrepare = vi.fn(async () => ({
      kind: "approval" as const,
      card: {
        schemaVersion: 1 as const,
        kind: "canvas-export-approval" as const,
        approvalId,
        canvasId,
        versionId,
        sequence: 1,
        targetId: "reading-copy",
        destinationLabel: "Reading copy",
        format: "markdown" as const,
        title: "Launch plan",
        payload: "# Launch plan\n",
        payloadDigest: "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        byteLength: 15,
      },
    }));
    const onDecide = vi.fn(async () => ({
      kind: "unrecorded" as const,
      outcome: {
        kind: "receipt" as const,
        receipt: { kind: "remote-id" as const, remoteId: "copy-1" },
      },
      message: "The export was delivered, but this host could not record it.",
    }));
    render(
      <CanvasExportPanel
        offers={offers()}
        onDecide={onDecide as never}
        onPrepare={onPrepare as never}
      />,
    );

    await chooseDestination(user);
    await user.click(screen.getByRole("button", { name: "Review export" }));
    await user.click(await screen.findByRole("button", { name: "Approve export" }));

    expect(await screen.findByText(/Exported\. copy-1/)).toHaveTextContent(
      "Exported. copy-1 Octant could not record the export result.",
    );
  });

  it("says when no destination is ready", () => {
    render(
      <CanvasExportPanel
        offers={{ ...offers(), targets: [] }}
        onDecide={vi.fn()}
        onPrepare={vi.fn()}
      />,
    );

    expect(screen.getByTestId("canvas-export-empty")).toHaveTextContent(
      "No export destination is installed yet.",
    );
  });

  it("says an export a restart cut off was not confirmed and asks the person to check", () => {
    type Notice = NonNullable<CanvasExportOfferList["unconfirmed"]>[number];
    render(
      <CanvasExportPanel
        offers={{
          ...offers(),
          unconfirmed: [
            {
              exportId: "33333333-3333-4333-8333-333333333333" as Notice["exportId"],
              targetId: "reading-copy" as Notice["targetId"],
              destinationLabel: "Reading copy",
              format: "markdown",
              sequence: 1,
            },
          ],
        }}
        onDecide={vi.fn()}
        onPrepare={vi.fn()}
      />,
    );

    expect(screen.getByTestId("canvas-export-unconfirmed")).toHaveTextContent(
      "Export to Reading copy not confirmed.",
    );
  });

  it("drops a destination's not-confirmed notice once an export to it is recorded", async () => {
    type Notice = NonNullable<CanvasExportOfferList["unconfirmed"]>[number];
    const user = userEvent.setup();
    const exportId = "33333333-3333-4333-8333-333333333333";
    const onPrepare = vi.fn(async () => ({
      kind: "approval" as const,
      card: {
        schemaVersion: 1 as const,
        kind: "canvas-export-approval" as const,
        approvalId,
        canvasId,
        versionId,
        sequence: 1,
        targetId: "reading-copy",
        destinationLabel: "Reading copy",
        format: "markdown" as const,
        title: "Launch plan",
        payload: "# Launch plan\n",
        payloadDigest: "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        byteLength: 15,
      },
    }));
    const onDecide = vi.fn(async () => ({
      kind: "exported" as const,
      record: {
        schemaVersion: 1 as const,
        kind: "canvas-export" as const,
        exportId: "55555555-5555-4555-8555-555555555555",
        canvasId,
        versionId,
        sequence: 1,
        targetId: "reading-copy",
        destinationLabel: "Reading copy",
        format: "markdown" as const,
        payloadDigest: "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        approvalId,
        outcome: {
          kind: "receipt" as const,
          receipt: { kind: "remote-id" as const, remoteId: "copy-2" },
        },
      },
    }));
    render(
      <CanvasExportPanel
        offers={{
          ...offers(),
          unconfirmed: [
            {
              exportId: exportId as Notice["exportId"],
              targetId: "reading-copy" as Notice["targetId"],
              destinationLabel: "Reading copy",
              format: "markdown",
              sequence: 1,
            },
          ],
        }}
        onDecide={onDecide as never}
        onDismissNotice={vi.fn()}
        onPrepare={onPrepare as never}
      />,
    );
    expect(screen.getByTestId("canvas-export-unconfirmed")).toBeInTheDocument();

    await chooseDestination(user);
    await user.click(screen.getByRole("button", { name: "Review export" }));
    await user.click(await screen.findByRole("button", { name: "Approve export" }));

    expect(await screen.findByText(/Exported\. copy-2/)).toBeInTheDocument();
    expect(screen.queryByTestId("canvas-export-unconfirmed")).toBeNull();
  });

  it("dismisses an unconfirmed notice through the host without exporting again", async () => {
    type Notice = NonNullable<CanvasExportOfferList["unconfirmed"]>[number];
    const user = userEvent.setup();
    const exportId = "33333333-3333-4333-8333-333333333333" as Notice["exportId"];
    const onDismissNotice = vi.fn(async () => ({ kind: "dismissed" as const, exportId }));
    const onDecide = vi.fn();
    render(
      <CanvasExportPanel
        offers={{
          ...offers(),
          unconfirmed: [
            {
              exportId,
              targetId: "reading-copy" as Notice["targetId"],
              destinationLabel: "Reading copy",
              format: "markdown",
              sequence: 1,
            },
          ],
        }}
        onDecide={onDecide}
        onDismissNotice={onDismissNotice}
        onPrepare={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Dismiss" }));

    expect(onDismissNotice).toHaveBeenCalledWith({
      schemaVersion: 1,
      kind: "canvas-export-notice-dismiss",
      canvasId,
      exportId,
    });
    expect(screen.queryByTestId("canvas-export-unconfirmed")).toBeNull();
    expect(onDecide).not.toHaveBeenCalled();
  });

  it("names the file the export will write, and says when it replaces one", async () => {
    const user = userEvent.setup();
    const onPrepare = vi.fn(async () => ({
      kind: "approval" as const,
      card: {
        schemaVersion: 1 as const,
        kind: "canvas-export-approval" as const,
        approvalId,
        canvasId,
        versionId,
        sequence: 1,
        targetId: "folder-on-this-mac",
        destinationLabel: "A folder on this computer",
        format: "markdown" as const,
        title: "Launch plan",
        destinationPath: "/Users/henrik/Documents/Exports/Launch plan.md",
        replacesExisting: true,
        payload: "# Launch plan\n",
        payloadDigest: "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        byteLength: 15,
      },
    }));
    render(
      <CanvasExportPanel
        offers={offerFor("folder-on-this-mac", "markdown")}
        onDecide={vi.fn()}
        onPrepare={onPrepare as never}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Review export" }));

    expect(await screen.findByTestId("canvas-export-destination")).toHaveTextContent(
      "Replaces /Users/henrik/Documents/Exports/Launch plan.md",
    );
  });

  it("says on the card when the export writes design markup as written, and not otherwise", async () => {
    const user = userEvent.setup();
    const card = (writesDesignMarkup: boolean) => ({
      kind: "approval" as const,
      card: {
        schemaVersion: 1 as const,
        kind: "canvas-export-approval" as const,
        approvalId,
        canvasId,
        versionId,
        sequence: 1,
        targetId: "folder-on-this-mac",
        destinationLabel: "A folder on this computer",
        format: "html" as const,
        title: "Cart",
        ...(writesDesignMarkup ? { writesDesignMarkup: true as const } : {}),
        payload: "<!DOCTYPE html><html></html>\n",
        payloadDigest: "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        byteLength: 29,
      },
    });
    const withMarkup = render(
      <CanvasExportPanel
        offers={offerFor("folder-on-this-mac", "html")}
        onDecide={vi.fn()}
        onPrepare={vi.fn(async () => card(true)) as never}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Review export" }));
    expect(await screen.findByTestId("canvas-export-design-markup")).toHaveTextContent(
      "This artifact's design markup leaves as written.",
    );
    withMarkup.unmount();

    render(
      <CanvasExportPanel
        offers={offerFor("folder-on-this-mac", "html")}
        onDecide={vi.fn()}
        onPrepare={vi.fn(async () => card(false)) as never}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Review export" }));
    expect(await screen.findByRole("button", { name: "Approve export" })).toBeVisible();
    expect(screen.queryByTestId("canvas-export-design-markup")).toBeNull();
  });

  it("exports chosen frames as PNGs or one PDF, to a destination that takes pictures", async () => {
    const user = userEvent.setup();
    const frameOffers: CanvasExportOfferList = {
      ...offers(),
      targets: [
        {
          targetId: "reading-copy" as CanvasExportOfferList["targets"][number]["targetId"],
          label: "Reading copy",
          formats: ["markdown"],
          status: "ready",
        },
        {
          targetId: "folder-on-this-mac" as CanvasExportOfferList["targets"][number]["targetId"],
          label: "A folder on this computer",
          formats: ["markdown", "html", "png", "pdf"],
          status: "ready",
        },
      ],
    };
    const frames = {
      blockId: "site",
      frameIds: ["home", "pricing"],
      label: "Home and Pricing from Site",
    } as never;
    const onPrepare = vi.fn(async () => ({
      kind: "refused" as const,
      code: "unavailable" as const,
      message: "Not now.",
    }));
    render(
      <CanvasExportPanel
        frames={frames}
        offers={frameOffers}
        onDecide={vi.fn()}
        onPrepare={onPrepare as never}
      />,
    );

    expect(screen.getByTestId("canvas-export-frames")).toHaveTextContent(
      "Exports only Home and Pricing from Site, as PNGs or one PDF.",
    );
    // The text-only destination is shown but not chosen; the folder is.
    expect(screen.getByRole("combobox", { name: "Destination" })).toHaveTextContent(
      "A folder on this computer",
    );
    await user.click(screen.getByRole("combobox", { name: "Format" }));
    expect(await screen.findByRole("option", { name: "PNG images" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Markdown" })).toBeNull();
    expect(screen.queryByRole("option", { name: "HTML" })).toBeNull();
    await user.click(screen.getByRole("option", { name: "PDF" }));
    await user.click(screen.getByRole("button", { name: "Review export" }));
    expect(onPrepare).toHaveBeenCalledWith(
      expect.objectContaining({
        format: "pdf",
        frames: { blockId: "site", frameIds: ["home", "pricing"] },
      }),
    );
  });

  it("says a PowerPoint file holds slide pictures whose text cannot be edited", async () => {
    const user = userEvent.setup();
    const deckOffers: CanvasExportOfferList = {
      ...offers(),
      targets: [
        {
          targetId: "folder-on-this-mac" as CanvasExportOfferList["targets"][number]["targetId"],
          label: "A folder on this computer",
          formats: ["pdf", "pptx"],
          status: "ready",
        },
      ],
    };
    const onPrepare = vi.fn(async () => ({
      kind: "approval" as const,
      card: {
        schemaVersion: 1 as const,
        kind: "canvas-export-approval" as const,
        approvalId,
        canvasId,
        versionId,
        sequence: 1,
        targetId: "folder-on-this-mac",
        destinationLabel: "A folder on this computer",
        format: "pptx" as const,
        title: "Launch review",
        files: [{ name: "Launch review.pptx", byteLength: 204_800 }],
        payloadDigest: "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        byteLength: 204_800,
      },
    }));
    render(
      <CanvasExportPanel offers={deckOffers} onDecide={vi.fn()} onPrepare={onPrepare as never} />,
    );

    await user.click(screen.getByRole("combobox", { name: "Format" }));
    await user.click(
      await screen.findByRole("option", { name: "PowerPoint (slide pictures, not editable)" }),
    );
    await user.click(screen.getByRole("button", { name: "Review export" }));
    expect(onPrepare).toHaveBeenCalledWith(expect.objectContaining({ format: "pptx" }));

    expect(await screen.findByTestId("canvas-export-pptx-pictures")).toHaveTextContent(
      "Each slide is a picture of the deck. Its text cannot be edited in PowerPoint.",
    );
    expect(screen.getByTestId("canvas-export-files")).toHaveTextContent(
      "Launch review.pptx — 200 KB",
    );
  });

  it("says how many images the pictures draw as placeholders to stay within their budget", async () => {
    const user = userEvent.setup();
    const onPrepare = vi.fn(async () => ({
      kind: "approval" as const,
      card: {
        schemaVersion: 1 as const,
        kind: "canvas-export-approval" as const,
        approvalId,
        canvasId,
        versionId,
        sequence: 1,
        targetId: "folder-on-this-mac",
        destinationLabel: "A folder on this computer",
        format: "pdf" as const,
        title: "Launch review",
        files: [{ name: "Launch review.pdf", byteLength: 204_800 }],
        pages: 3,
        drawsDesignFrames: true as const,
        imagesLeftOut: 2,
        payloadDigest: "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        byteLength: 204_800,
      },
    }));
    render(
      <CanvasExportPanel
        offers={offerFor("folder-on-this-mac", "pdf")}
        onDecide={vi.fn()}
        onPrepare={onPrepare as never}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Review export" }));
    expect(await screen.findByTestId("canvas-export-images-left-out")).toHaveTextContent(
      "2 images were left out to keep the pictures within their image budget; their places show a placeholder.",
    );
  });

  it("binds a local copy to the selected version and shows the actual path only after success", async () => {
    const user = userEvent.setup();
    const folder = "/Users/me/Custom mount/Work/Delivery";
    const path = folder + "/Launch plan (2).md";
    const targetId = "folder-on-this-mac";
    const onPrepare = vi.fn().mockResolvedValue({
      kind: "approval",
      card: {
        schemaVersion: 1,
        kind: "canvas-export-approval",
        approvalId,
        canvasId,
        versionId,
        sequence: 1,
        targetId,
        destinationLabel: "A folder on this computer",
        format: "markdown",
        title: "Launch plan",
        payload: "# First draft",
        destinationPath: path,
        byteLength: 13,
      },
    });
    const onDecide = vi.fn().mockResolvedValue({
      kind: "exported",
      record: {
        canvasId,
        versionId,
        approvalId,
        format: "markdown",
        targetId,
        sequence: 1,
        outcome: { kind: "receipt", receipt: { kind: "path", path } },
      },
    });
    render(
      <CanvasExportPanel
        folderOnly
        offers={decodeCanvasExportOfferList({
          ...offers(),
          targets: [
            ...offers().targets,
            {
              targetId,
              label: "A folder on this computer",
              formats: ["markdown"],
              status: "ready",
            },
          ],
        })}
        folder={{
          view: decodeCanvasExportFolderView({
            kind: "canvas-export-folder-view",
            settings: {
              kind: "canvas-export-folder-settings",
              overrides: [],
              version: 1,
              updatedAt: "2026-08-01T21:00:00.000Z",
            },
            folder,
            scope: "project",
            hostId: "local",
            mode: "work",
          }),
          busy: false,
          message: undefined,
          browse: vi.fn(),
          choose: vi.fn(),
        }}
        onDecide={onDecide}
        onPrepare={onPrepare}
      />,
    );
    expect(screen.getByTestId("canvas-export-folder")).toHaveTextContent(folder);
    expect(screen.queryByText(/Reading copy/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Review copy" }));
    expect(onPrepare).toHaveBeenCalledWith(
      expect.objectContaining({
        canvasId,
        versionId,
        expectedSequence: 1,
        targetId,
        format: "markdown",
      }),
    );
    expect(await screen.findByTestId("canvas-export-destination")).toHaveTextContent(path);
    expect(screen.getByTestId("canvas-export-payload")).toHaveTextContent("First draft");
    expect(screen.getByText(/Version 1.*Markdown.*13 bytes/)).toBeVisible();
    expect(screen.getByText(/already have access/i)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Choose folder…" })).toBeNull();
    expect(screen.queryByText(/Saved locally/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save a copy" }));
    expect(onDecide).toHaveBeenCalledWith({
      schemaVersion: 1,
      kind: "canvas-export-decision",
      canvasId,
      approvalId,
      decision: "approved",
    });
    expect(await screen.findByRole("status")).toHaveTextContent("Saved locally");
    expect(screen.getByRole("status")).toHaveTextContent(path);
    expect(screen.queryByRole("button", { name: "Review copy" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Copy path" }));
    expect(await navigator.clipboard.readText()).toBe(path);
  });

  it.each(["lost response", "unrecorded refusal"])(
    "avoids claiming success on failure (%s)",
    async (failure) => {
      const user = userEvent.setup();
      const targetId = "folder-on-this-mac";
      const onDecide =
        failure === "lost response"
          ? vi.fn().mockRejectedValue(new Error("Disconnected"))
          : vi.fn().mockResolvedValue({
              kind: "unrecorded",
              outcome: {
                kind: "refused",
                code: "refused",
                message: "Only some files were saved. Check the folder before trying again.",
              },
              // An older host used the same warning for every unrecorded outcome.
              message: "The export was delivered, but this host could not record it.",
            });
      render(
        <CanvasExportPanel
          folderOnly
          offers={decodeCanvasExportOfferList({
            ...offers(),
            targets: [
              {
                targetId,
                label: "A folder on this computer",
                formats: ["markdown"],
                status: "ready",
              },
            ],
          })}
          onDecide={onDecide}
          onPrepare={vi.fn().mockResolvedValue({
            kind: "approval",
            card: {
              canvasId,
              versionId,
              sequence: 1,
              targetId,
              approvalId,
              format: "markdown",
              title: "Report",
              destinationPath: "/Users/me/Report.md",
              byteLength: 10,
              payload: "# Report",
            },
          })}
        />,
      );
      await user.click(screen.getByRole("button", { name: "Review copy" }));
      await user.click(await screen.findByRole("button", { name: "Save a copy" }));
      expect(await screen.findByRole("status")).toHaveTextContent("Check the folder");
      if (failure === "unrecorded refusal") {
        expect(screen.getByRole("status")).toHaveTextContent("Only some files were saved.");
        expect(screen.getByRole("status")).toHaveTextContent(
          "Octant could not record the export result.",
        );
      }
      expect(screen.queryByText(/Saved locally|was delivered/)).toBeNull();
      expect(screen.queryByRole("button", { name: "Save a copy" })).toBeNull();
      expect(onDecide).toHaveBeenCalledTimes(1);
    },
  );

  const folderTarget = "folder-on-this-mac";
  const folderLabel = "A folder on this computer";
  const savedPath = "/Users/me/Delivery/Report (2).md";
  const folderOffers = decodeCanvasExportOfferList({
    ...offers(),
    targets: [
      { targetId: folderTarget, label: folderLabel, formats: ["markdown"], status: "ready" },
    ],
  });
  const nextFolderOffers = decodeCanvasExportOfferList({
    ...folderOffers,
    versionId: "77777777-7777-4777-8777-777777777777",
    sequence: 2,
  });
  const reviewedCopy = {
    canvasId,
    versionId,
    sequence: 1,
    targetId: folderTarget,
    destinationLabel: folderLabel,
    approvalId,
    format: "markdown",
    title: "Report",
    destinationPath: savedPath,
    byteLength: 8,
    payload: "# Report",
  };
  const recorded = {
    exportId: "33333333-3333-4333-8333-333333333333",
    approvalId,
    versionId,
    sequence: 1,
    targetId: folderTarget,
    destinationLabel: folderLabel,
    format: "markdown",
    recordedAt: "2026-08-01T21:00:00.000Z",
    outcome: { kind: "saved", path: savedPath },
  };
  const history = (...entries: readonly unknown[]) =>
    decodeCanvasExportHistory({
      schemaVersion: 1,
      kind: "canvas-export-history",
      canvasId,
      scope: "folder",
      currentSequence: 3,
      entries,
    });

  describe("picture export confirmation", () => {
    type Selection = { readonly blockId: string; readonly frameIds: readonly string[] };
    const selection: Selection = { blockId: "site", frameIds: ["home", "pricing"] };
    const path = "/Users/me/Delivery/Report.pdf";
    const whole = { ...recorded, format: "pdf", outcome: { kind: "saved", path } };
    const entry = { ...whole, frameCount: 2 };
    const identity = {
      schemaVersion: 1,
      canvasId,
      versionId,
      sequence: 1,
      targetId: folderTarget,
      destinationLabel: folderLabel,
      approvalId,
      format: "pdf",
      payloadDigest: "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    };
    function receipt(frames: Selection | undefined, sequence = identity.sequence) {
      return decodeCanvasExportDecideResult({
        kind: "exported",
        record: {
          ...identity,
          sequence,
          kind: "canvas-export",
          exportId: entry.exportId,
          frames,
          outcome: { kind: "receipt", receipt: { kind: "path", path } },
        },
      });
    }

    function pdfCard(frames: Selection | undefined) {
      return decodeCanvasExportApprovalCard({
        ...identity,
        kind: "canvas-export-approval",
        title: "Report",
        destinationPath: path,
        files: [{ name: "Report.pdf", byteLength: 80 }],
        byteLength: 80,
        expiresAt: "2026-08-01T21:10:00.000Z",
        drawsDesignFrames: true,
        frames,
      });
    }

    async function approvePdf(
      frames: Selection | undefined,
      onDecide: CanvasExportPanelProps["onDecide"],
      loadHistory: NonNullable<CanvasExportPanelProps["loadHistory"]>,
    ) {
      const user = userEvent.setup();
      const card = pdfCard(frames);
      const onPrepare = vi.fn().mockResolvedValue({ kind: "approval", card });
      render(
        <CanvasExportPanel
          offers={offerFor(folderTarget, "pdf")}
          {...(card.frames === undefined
            ? {}
            : { frames: { ...card.frames, label: "Home and Pricing" } })}
          onPrepare={onPrepare}
          onDecide={onDecide}
          loadHistory={loadHistory}
        />,
      );
      await user.click(screen.getByRole("button", { name: "Review export" }));
      await user.click(await screen.findByRole("button", { name: "Save a copy" }));
      return { user, onPrepare };
    }

    const allHistory = (...entries: readonly unknown[]) => ({
      ...history(...entries),
      scope: "all" as const,
    });

    it("discards a pending review for another design with the same frame IDs", async () => {
      const preparation = Promise.withResolvers<unknown>();
      const props = {
        offers: offerFor(folderTarget, "pdf"),
        onDecide: vi.fn(),
        onPrepare: vi.fn().mockReturnValue(preparation.promise),
      };
      const panel = (blockId: string) => {
        const { frames } = pdfCard({ ...selection, blockId });
        if (frames === undefined) throw new Error("Missing test selection");
        return <CanvasExportPanel {...props} frames={{ ...frames, label: blockId }} />;
      };
      const user = userEvent.setup();
      const { rerender } = render(panel("site"));
      await user.click(screen.getByRole("button", { name: "Review export" }));
      expect(props.onPrepare).toHaveBeenCalledOnce();
      rerender(panel("other"));
      await act(async () => preparation.resolve({ kind: "approval", card: pdfCard(selection) }));
      expect(screen.getByTestId("canvas-export-frames")).toHaveTextContent("other");
      expect(screen.queryByRole("button", { name: "Save a copy" })).toBeNull();
      expect(screen.getByRole("button", { name: "Review export" })).toBeEnabled();
      expect(props.onDecide).not.toHaveBeenCalled();
    });

    it("confirms a recorded copy of the exact ordered selection", async () => {
      const loadHistory = vi.fn().mockResolvedValue(allHistory());
      const onDecide = vi.fn().mockResolvedValue(receipt(selection));
      const { onPrepare } = await approvePdf(selection, onDecide, loadHistory);
      expect(screen.getByRole("status")).toHaveTextContent(
        `Saved locally. Version 1 · PDF · ${path}`,
      );
      expect(screen.getByRole("button", { name: "Copy path" })).toBeVisible();
      expect(loadHistory).toHaveBeenCalledOnce();
      expect(onPrepare).toHaveBeenCalledOnce();
      expect(onDecide).toHaveBeenCalledOnce();
    });

    it.each([
      ["another block", selection, { ...selection, blockId: "other" }],
      ["another frame", selection, { ...selection, frameIds: ["home", "about"] }],
      ["reordered frames", selection, { ...selection, frameIds: ["pricing", "home"] }],
      [
        "reordered frames and wrong sequence",
        selection,
        { ...selection, frameIds: ["pricing", "home"] },
        2,
      ],
      ["fewer frames", selection, { ...selection, frameIds: ["home"] }],
      ["missing selection", selection, undefined],
      ["unexpected selection", undefined, selection],
    ] as const)(
      "never confirms a contradictory record from its count alone (%s)",
      async (_, reviewed, returned, sequence?: number) => {
        const onDecide = vi.fn().mockResolvedValue(receipt(returned, sequence));
        const loadHistory = vi
          .fn()
          .mockResolvedValueOnce(allHistory())
          .mockResolvedValue(allHistory(entry));
        const { onPrepare } = await approvePdf(reviewed, onDecide, loadHistory);
        expect(screen.getByRole("status")).toHaveTextContent("Check the folder");
        expect(screen.queryByText(/Saved locally/)).toBeNull();
        expect(
          screen.queryByRole("button", {
            name: /Copy path|Review export|Save a copy|Check history/,
          }),
        ).toBeNull();
        expect(loadHistory).toHaveBeenCalledOnce();
        expect(onPrepare).toHaveBeenCalledOnce();
        expect(onDecide).toHaveBeenCalledOnce();
      },
    );

    it("checks the selected frame count and approval details after a lost reply without resending", async () => {
      const onDecide = vi.fn().mockRejectedValue(new Error("Disconnected"));
      const otherId = "66666666-6666-4666-8666-666666666666";
      const mismatches = [
        allHistory(whole),
        allHistory({ ...entry, frameCount: 1 }),
        allHistory({ ...entry, versionId: nextFolderOffers.versionId }),
        allHistory({ ...entry, sequence: 2 }),
        allHistory({ ...entry, targetId: "other" }),
        allHistory({ ...entry, format: "png" }),
        allHistory({ ...entry, approvalId: otherId }),
        allHistory({ ...entry, outcome: { kind: "saved", path: "/Users/me/Other.pdf" } }),
        { ...allHistory(entry), canvasId: otherId },
        history(entry),
      ];
      const loadHistory = vi.fn().mockResolvedValueOnce(allHistory());
      for (const mismatch of mismatches) loadHistory.mockResolvedValueOnce(mismatch);
      loadHistory.mockResolvedValueOnce(allHistory(entry));
      const { user, onPrepare } = await approvePdf(selection, onDecide, loadHistory);
      for (let check = 0; check < mismatches.length; check++) {
        // The uncertain status also appears during the read. Wait until it
        // has settled before checking that this particular row was rejected.
        const retry = await screen.findByRole("button", { name: "Check history" });
        expect(screen.getByRole("status")).toHaveTextContent(
          /couldn’t confirm.*PDF · 2 selected frames/,
        );
        expect(
          screen.queryByRole("button", { name: /Copy path|Review export|Save a copy/ }),
        ).toBeNull();
        await user.click(retry);
      }
      expect(await screen.findByRole("button", { name: "Copy path" })).toBeVisible();
      expect(screen.getByRole("status")).toHaveTextContent(
        `Saved locally · Version 1 · PDF · 2 selected frames · ${path}`,
      );
      expect(loadHistory).toHaveBeenCalledTimes(mismatches.length + 2);
      expect(loadHistory).toHaveBeenLastCalledWith(canvasId, "all");
      expect(onPrepare).toHaveBeenCalledOnce();
      expect(onDecide).toHaveBeenCalledOnce();
    });

    it("recovers a whole PDF only from history without a selection", async () => {
      const onDecide = vi.fn().mockRejectedValue(new Error("Disconnected"));
      const loadHistory = vi
        .fn()
        .mockResolvedValueOnce(allHistory())
        .mockResolvedValueOnce(allHistory(entry))
        .mockResolvedValueOnce(allHistory(whole));
      const { user, onPrepare } = await approvePdf(undefined, onDecide, loadHistory);
      const retry = await screen.findByRole("button", { name: "Check history" });
      expect(screen.getByRole("status")).toHaveTextContent("Check the folder");
      await user.click(retry);
      expect(await screen.findByRole("button", { name: "Copy path" })).toBeVisible();
      expect(screen.getByRole("status")).toHaveTextContent(
        `Saved locally · Version 1 · PDF · ${path}`,
      );
      expect(onPrepare).toHaveBeenCalledOnce();
      expect(onDecide).toHaveBeenCalledOnce();
    });
  });

  const unsupported =
    "Slide 2 cannot be made editable. Use Print / Save PDF for a fixed copy of this artifact.";
  const editableOffers = decodeCanvasExportOfferList({
    ...folderOffers,
    targets: [
      {
        ...folderOffers.targets[0],
        formats: ["markdown", "pdf", "pptx"],
        editableDecks: [
          { blockId: "mixed", title: "Review", unavailable: unsupported },
          { blockId: "review", title: "Review" },
        ],
      },
    ],
  });
  const editablePath = "/Users/me/Delivery/Report (2).pptx";
  const editableCard = {
    ...reviewedCopy,
    schemaVersion: 1,
    kind: "canvas-export-approval",
    format: "pptx",
    destinationPath: editablePath,
    payload: undefined,
    files: [{ name: "Report (2).pptx", byteLength: 8 }],
    payloadDigest: "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    expiresAt: "2026-08-01T21:10:00.000Z",
    editableDeck: {
      blockId: "review",
      title: "Review",
      slideCount: 2,
      preview: "Sales\n[redacted]\n\nGrowth\n45%",
    },
  };

  it("keeps the selected deck while checking a new folder and prepares it only after refresh", async () => {
    const user = userEvent.setup();
    const fixture = folderCopyFixture();
    const refresh = Promise.withResolvers<CanvasExportOfferList>();
    const loadOffers = vi
      .fn()
      .mockResolvedValueOnce(editableOffers)
      .mockReturnValueOnce(refresh.promise);
    const onPrepare = vi.fn().mockResolvedValue({ kind: "refused", message: "Unavailable" });
    const onDecide = vi.fn();
    render(
      <CanvasSaveCopyPanel
        canvasId={editableOffers.canvasId}
        versionId={editableOffers.versionId}
        sequence={editableOffers.sequence}
        folder={{
          view: await fixture.exportFolder(),
          browse: fixture.browseFolders,
          choose: async () => true,
          busy: false,
          message: undefined,
        }}
        loadOffers={loadOffers}
        onPrepare={onPrepare}
        onDecide={onDecide}
      />,
    );
    await user.click(await screen.findByRole("combobox", { name: "Format" }));
    await user.click(await screen.findByRole("option", { name: "PowerPoint (editable)" }));
    await user.click(screen.getByRole("combobox", { name: "Deck" }));
    await user.click(await screen.findByRole("option", { name: "2. Review" }));
    await user.click(screen.getByRole("button", { name: "Choose folder…" }));
    await user.click(await screen.findByRole("button", { name: "Select" }));
    expect(loadOffers).toHaveBeenCalledTimes(2);
    const review = screen.getByRole("button", { name: "Review copy" });
    expect(review).toBeDisabled();
    const form = (review as HTMLButtonElement).form;
    if (!form) throw new Error("Missing copy form");
    fireEvent.submit(form);
    expect(onPrepare).not.toHaveBeenCalled();
    await act(async () => refresh.resolve(editableOffers));
    expect(screen.getByRole("combobox", { name: "Format" })).toHaveTextContent(
      "PowerPoint (editable)",
    );
    expect(screen.getByRole("combobox", { name: "Deck" })).toHaveTextContent("2. Review");
    await user.click(review);
    expect(onPrepare).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        versionId,
        format: "pptx",
        editableDeck: { blockId: "review" },
      }),
    );
    expect(onDecide).not.toHaveBeenCalled();
  });

  it("prepares the original block ID even when it matches the picker's empty value", async () => {
    const user = userEvent.setup();
    const blockId = "octant-select:empty";
    const offers = decodeCanvasExportOfferList({
      ...editableOffers,
      targets: [
        {
          ...editableOffers.targets[0],
          editableDecks: [
            { blockId: "first", title: "First" },
            { blockId, title: "Second" },
          ],
        },
      ],
    });
    const onPrepare = vi.fn().mockResolvedValue({ kind: "refused", message: "Unavailable" });
    render(
      <CanvasExportPanel folderOnly offers={offers} onPrepare={onPrepare} onDecide={vi.fn()} />,
    );
    await user.click(screen.getByRole("combobox", { name: "Format" }));
    await user.click(await screen.findByRole("option", { name: "PowerPoint (editable)" }));
    await user.click(screen.getByRole("combobox", { name: "Deck" }));
    await user.click(await screen.findByRole("option", { name: "2. Second" }));
    expect(screen.getByRole("combobox", { name: "Deck" })).toHaveTextContent("2. Second");
    await user.click(screen.getByRole("button", { name: "Review copy" }));
    expect(onPrepare).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ format: "pptx", editableDeck: { blockId } }),
    );
  });

  it("requires a new choice if a refreshed folder drops the shown deck or editable format", async () => {
    const user = userEvent.setup();
    const props = { folderOnly: true, onPrepare: vi.fn(), onDecide: vi.fn() };
    const { rerender } = render(<CanvasExportPanel {...props} offers={editableOffers} />);
    await user.click(screen.getByRole("combobox", { name: "Format" }));
    await user.click(await screen.findByRole("option", { name: "PowerPoint (editable)" }));
    expect(screen.getByRole("combobox", { name: "Deck" })).toHaveTextContent("1. Review");
    const remaining = decodeCanvasExportOfferList({
      ...editableOffers,
      targets: [
        { ...editableOffers.targets[0], editableDecks: [{ blockId: "review", title: "Review" }] },
      ],
    });
    rerender(<CanvasExportPanel {...props} offers={remaining} />);
    expect(screen.getByText("Choose a deck from this version.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Review copy" })).toBeDisabled();
    rerender(<CanvasExportPanel {...props} offers={folderOffers} />);
    expect(screen.getByRole("button", { name: "Review copy" })).toBeDisabled();
    await user.click(screen.getByRole("combobox", { name: "Format" }));
    await user.click(await screen.findByRole("option", { name: "Markdown" }));
    expect(screen.getByRole("button", { name: "Review copy" })).toBeEnabled();
    expect(props.onPrepare).not.toHaveBeenCalled();
    expect(props.onDecide).not.toHaveBeenCalled();
  });

  it("requires a supported deck, previews only the selected editable copy and confirms its path", async () => {
    const user = userEvent.setup();
    const onPrepare = vi.fn(async () =>
      decodeCanvasExportPrepareResult({ kind: "approval", card: editableCard }),
    );
    const onDecide = vi.fn().mockResolvedValue({
      kind: "exported",
      record: {
        ...recorded,
        format: "pptx",
        canvasId,
        outcome: { kind: "receipt", receipt: { kind: "path", path: editablePath } },
      },
    });
    render(
      <CanvasExportPanel
        folderOnly
        offers={editableOffers}
        onPrepare={onPrepare}
        onDecide={onDecide}
      />,
    );
    await user.click(screen.getByRole("combobox", { name: "Format" }));
    expect(await screen.findByRole("option", { name: "PDF" })).toBeVisible();
    expect(
      screen.getByRole("option", { name: "PowerPoint (slide pictures, not editable)" }),
    ).toBeVisible();
    await user.click(screen.getByRole("option", { name: "PowerPoint (editable)" }));
    expect(screen.getByText(unsupported)).toBeVisible();
    expect(screen.getByRole("button", { name: "Review copy" })).toBeDisabled();
    expect(onPrepare).not.toHaveBeenCalled();
    const deck = screen.getByRole("combobox", { name: "Deck" });
    expect(deck).toHaveTextContent("1. Review");
    deck.focus();
    await user.keyboard("{Enter}");
    const last = await screen.findByRole("option", { name: "2. Review" });
    // The list takes the keys once it has marked the deck in use.
    await waitFor(() =>
      expect(screen.getByRole("option", { name: "1. Review" })).toHaveAttribute("data-highlighted"),
    );
    await user.keyboard("{End}");
    await waitFor(() => expect(last).toHaveAttribute("data-highlighted"));
    await user.keyboard("{Enter}");
    expect(deck).toHaveTextContent("2. Review");
    expect(screen.queryByText(unsupported)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Review copy" }));
    expect(onPrepare).toHaveBeenCalledWith(
      expect.objectContaining({
        targetId: folderTarget,
        versionId,
        expectedSequence: 1,
        format: "pptx",
        editableDeck: { blockId: "review" },
      }),
    );
    expect(await screen.findByRole("region", { name: "PowerPoint preview" })).toHaveTextContent(
      "Sales [redacted] Growth 45%",
    );
    expect(screen.getByText("Review · 2 editable slides")).toBeVisible();
    expect(screen.queryByTestId("canvas-export-pptx-pictures")).toBeNull();
    expect(screen.getByTestId("canvas-export-destination")).toHaveTextContent(editablePath);
    expect(onDecide).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Save a copy" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      `Saved locally. Version 1 · PowerPoint (editable) · ${editablePath}`,
    );
    expect(onDecide).toHaveBeenCalledOnce();
  });

  it.each([
    ["PDF", "pdf"],
    ["PowerPoint (slide pictures, not editable)", "pptx"],
  ])("clears the editable selection when the person chooses %s", async (label, format) => {
    const user = userEvent.setup();
    const onPrepare = vi
      .fn()
      .mockResolvedValue({ kind: "refused", code: "unavailable", message: "Unavailable" });
    const loadHistory = vi.fn().mockResolvedValue(
      history({
        ...recorded,
        format: "pptx",
        outcome: { kind: "saved", path: editablePath },
      }),
    );
    render(
      <CanvasExportPanel
        folderOnly
        offers={editableOffers}
        loadHistory={loadHistory}
        onPrepare={onPrepare}
        onDecide={vi.fn()}
      />,
    );
    expect(await screen.findByText(/Last saved locally/)).toHaveTextContent("PowerPoint (.pptx)");
    const picker = screen.getByRole("combobox", { name: "Format" });
    await user.click(picker);
    await user.click(await screen.findByRole("option", { name: "PowerPoint (editable)" }));
    expect(screen.getByRole("button", { name: "Review copy" })).toBeDisabled();
    await user.click(picker);
    await user.click(await screen.findByRole("option", { name: label }));
    expect(screen.queryByRole("combobox", { name: "Deck" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Review copy" }));
    expect(onPrepare).toHaveBeenCalledExactlyOnceWith({
      schemaVersion: 1,
      kind: "canvas-export-prepare",
      canvasId,
      versionId,
      expectedSequence: 1,
      targetId: folderTarget,
      format,
    });
  });

  it.each([undefined, { ...editableCard.editableDeck, blockId: "other" }])(
    "rejects a substituted deck or picture approval even without a picture renderer (%j)",
    async (editableDeck) => {
      const user = userEvent.setup();
      const onPrepare = vi.fn(async () =>
        decodeCanvasExportPrepareResult({
          kind: "approval",
          card: { ...editableCard, editableDeck },
        }),
      );
      const onDecide = vi.fn();
      const offered = decodeCanvasExportOfferList({
        ...folderOffers,
        targets: [
          { ...folderOffers.targets[0], editableDecks: [{ blockId: "review", title: "Review" }] },
        ],
      });
      render(
        <CanvasExportPanel folderOnly offers={offered} onPrepare={onPrepare} onDecide={onDecide} />,
      );
      await user.click(screen.getByRole("combobox", { name: "Format" }));
      const option = await screen.findByRole("option", { name: "PowerPoint (editable)" });
      expect(screen.queryByRole("option", { name: /slide pictures/ })).toBeNull();
      await user.click(option);
      await user.click(screen.getByRole("button", { name: "Review copy" }));
      expect(await screen.findByRole("status")).toHaveTextContent("Review the copy again");
      expect(screen.queryByRole("button", { name: "Save a copy" })).toBeNull();
      expect(onDecide).not.toHaveBeenCalled();
    },
  );

  it.each(["confirmed", "lost"])(
    "keeps the original copy receipt when the version changes during a save (%s reply)",
    async (reply) => {
      const user = userEvent.setup();
      const decision = Promise.withResolvers<unknown>();
      const onDecide = vi.fn().mockReturnValue(decision.promise);
      const onPrepare = vi.fn().mockResolvedValue({ kind: "approval", card: reviewedCopy });
      const loadHistory = vi.fn().mockResolvedValue({ ...history(), scope: "all" });
      const props = { onPrepare, onDecide, loadHistory };
      const { rerender } = render(<CanvasExportPanel {...props} offers={folderOffers} />);
      await user.click(screen.getByRole("button", { name: "Review export" }));
      await user.click(await screen.findByRole("button", { name: "Save a copy" }));
      expect(onDecide).toHaveBeenCalledWith(
        expect.objectContaining({ approvalId, decision: "approved" }),
      );

      rerender(<CanvasExportPanel {...props} offers={nextFolderOffers} />);
      await act(async () => {
        if (reply === "lost") {
          loadHistory.mockResolvedValue({ ...history(recorded), scope: "all" });
          decision.reject(new Error("Lost reply"));
        } else {
          decision.resolve({
            kind: "exported",
            record: {
              ...recorded,
              canvasId,
              outcome: { kind: "receipt", receipt: { kind: "path", path: savedPath } },
            },
          });
        }
      });
      expect(await screen.findByRole("status")).toHaveTextContent(
        /Saved locally.*Version 1.*Markdown/,
      );
      expect(screen.getByRole("status")).toHaveTextContent(savedPath);
      await user.click(screen.getByRole("button", { name: "Copy path" }));
      expect(await navigator.clipboard.readText()).toBe(savedPath);
      expect(onPrepare).toHaveBeenCalledOnce();
      expect(onDecide).toHaveBeenCalledOnce();
    },
  );

  it("discards an unapproved copy prepared after the version changed", async () => {
    const user = userEvent.setup();
    const preparation = Promise.withResolvers<unknown>();
    const props = { onPrepare: vi.fn().mockReturnValue(preparation.promise), onDecide: vi.fn() };
    const { rerender } = render(<CanvasExportPanel {...props} offers={folderOffers} />);
    await user.click(screen.getByRole("button", { name: "Review export" }));
    expect(props.onPrepare).toHaveBeenCalledOnce();

    rerender(<CanvasExportPanel {...props} offers={nextFolderOffers} />);
    await act(async () => preparation.resolve({ kind: "approval", card: reviewedCopy }));
    expect(screen.queryByRole("group", { name: "Approve export" })).toBeNull();
    expect(screen.getByRole("button", { name: "Review export" })).toBeEnabled();
    expect(props.onDecide).not.toHaveBeenCalled();
  });

  it("keeps the folder picker in its open directory across a version change", async () => {
    const user = userEvent.setup();
    const fixture = folderCopyFixture();
    const choose = vi.fn(async () => true);
    const folder = {
      view: await fixture.exportFolder(),
      browse: fixture.browseFolders,
      busy: false,
      message: undefined,
      choose,
    };
    const props = { folder, onPrepare: vi.fn(), onDecide: vi.fn() };
    const { rerender } = render(<CanvasExportPanel {...props} offers={folderOffers} />);
    await user.click(screen.getByRole("button", { name: "Choose folder…" }));
    await user.click(await screen.findByRole("button", { name: "Studio sync" }));
    expect(await screen.findByRole("button", { name: "Reports" })).toBeVisible();

    rerender(<CanvasExportPanel {...props} offers={nextFolderOffers} />);
    expect(screen.getByRole("button", { name: "Reports" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Select" }));
    expect(choose).toHaveBeenCalledWith("77777777-7777-4777-8777-777777777777");
  });

  it("asks for a new folder choice if the host prepared a different directory", async () => {
    const user = userEvent.setup();
    const onDecide = vi.fn();
    render(
      <CanvasExportPanel
        folderOnly
        folder={{
          view: decodeCanvasExportFolderView({
            kind: "canvas-export-folder-view",
            settings: {
              kind: "canvas-export-folder-settings",
              overrides: [],
              version: 1,
              updatedAt: recorded.recordedAt,
            },
            folder: "/Users/me/Delivery",
            scope: "project",
            hostId: "local",
            mode: "work",
          }),
          busy: false,
          message: undefined,
          browse: vi.fn(),
          choose: vi.fn(),
        }}
        offers={folderOffers}
        onDecide={onDecide}
        onPrepare={vi.fn().mockResolvedValue({
          kind: "approval",
          card: { ...reviewedCopy, destinationPath: "/Users/me/Delivery/Other/Report.md" },
        })}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Review copy" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Choose the folder again");
    expect(screen.getByRole("button", { name: "Review copy" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save a copy" })).toBeNull();
    expect(onDecide).not.toHaveBeenCalled();
  });

  it.each([
    { kind: "receipt", receipt: { kind: "remote-id", remoteId: "remote-copy" } },
    { kind: "receipt", receipt: { kind: "path", path: "/Users/me/Personal/Report.md" } },
    { kind: "unconfirmed", message: "Delivery interrupted." },
  ])("checks history for a folder result without the reviewed path (%j)", async (outcome) => {
    const user = userEvent.setup();
    const onDecide = vi.fn().mockResolvedValue({
      kind: "exported",
      record: { ...recorded, canvasId, outcome },
    });
    render(
      <CanvasExportPanel
        folderOnly
        offers={folderOffers}
        loadHistory={async () => history()}
        onPrepare={vi.fn().mockResolvedValue({ kind: "approval", card: reviewedCopy })}
        onDecide={onDecide}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Review copy" }));
    await user.click(await screen.findByRole("button", { name: "Save a copy" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Check the folder");
    expect(screen.queryByText(/remote-copy|Personal|Saved locally/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Review copy" })).toBeNull();
    expect(onDecide).toHaveBeenCalledOnce();
  });

  it("distinguishes the last confirmed copy from a newer uncertain attempt and the selected older version", async () => {
    const user = userEvent.setup();
    const loadHistory = vi.fn().mockResolvedValue(
      history(
        {
          ...recorded,
          exportId: "55555555-5555-4555-8555-555555555555",
          approvalId: "66666666-6666-4666-8666-666666666666",
          sequence: 2,
          versionId: "77777777-7777-4777-8777-777777777777",
          format: "pdf",
          outcome: { kind: "unconfirmed" },
        },
        recorded,
      ),
    );
    render(
      <CanvasExportPanel
        folderOnly
        offers={folderOffers}
        loadHistory={loadHistory}
        onDecide={vi.fn()}
        onPrepare={vi.fn()}
      />,
    );
    expect(await screen.findByText(/Last saved locally.*Version 1.*Markdown/)).toBeVisible();
    expect(loadHistory).toHaveBeenCalledWith(canvasId, "folder");
    expect(screen.getByText(/Version 3 is newer/)).toBeVisible();
    expect(screen.getByText(/Save version 1/)).toBeVisible();
    expect(screen.getByText(/Version 2.*PDF.*not confirmed/i, { selector: "p" })).toBeVisible();
    await user.click(screen.getByText("Export history"));
    expect(screen.getByText(savedPath)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Copy path" }));
    expect(await navigator.clipboard.readText()).toBe(savedPath);
  });

  it("refreshes the newest version without changing the copy being reviewed", async () => {
    const loadHistory = vi
      .fn()
      .mockResolvedValueOnce(history(recorded))
      .mockResolvedValueOnce({
        ...history(recorded),
        currentSequence: 4,
      });
    const props = {
      folderOnly: true,
      offers: folderOffers,
      loadHistory,
      onDecide: vi.fn(),
      onPrepare: vi.fn(),
    };
    const { rerender } = render(<CanvasExportPanel {...props} headVersionId="first" />);
    expect(await screen.findByText(/Version 3 is newer/)).toBeVisible();
    rerender(<CanvasExportPanel {...props} headVersionId="second" />);
    expect(await screen.findByText(/Version 4 is newer/)).toBeVisible();
    expect(screen.getByText(/Save version 1/)).toBeVisible();
    expect(props.onPrepare).not.toHaveBeenCalled();
  });

  it("identifies each Copy path button by the path it copies", async () => {
    const user = userEvent.setup();
    const otherPath = "/Users/me/Delivery/Report.md";
    const loadHistory = vi.fn().mockResolvedValue(
      history(recorded, {
        ...recorded,
        exportId: "55555555-5555-4555-8555-555555555555",
        approvalId: "66666666-6666-4666-8666-666666666666",
        outcome: { kind: "saved", path: otherPath },
      }),
    );
    render(
      <CanvasExportPanel
        folderOnly
        offers={folderOffers}
        loadHistory={loadHistory}
        onDecide={vi.fn()}
        onPrepare={vi.fn()}
      />,
    );
    await user.click(await screen.findByText("Export history"));
    for (const path of [savedPath, otherPath]) {
      await user.click(screen.getByRole("button", { name: "Copy path", description: path }));
      expect(await navigator.clipboard.readText()).toBe(path);
    }
  });

  it("checks the exact lost approval and never redelivers or mistakes another copy for this one", async () => {
    const user = userEvent.setup();
    const onPrepare = vi.fn().mockResolvedValue({
      kind: "approval",
      card: reviewedCopy,
    });
    const onDecide = vi.fn().mockRejectedValue(new Error("Disconnected"));
    const loadHistory = vi
      .fn()
      .mockResolvedValueOnce(history())
      .mockResolvedValueOnce(
        history({ ...recorded, approvalId: "66666666-6666-4666-8666-666666666666" }),
      )
      .mockResolvedValueOnce(history({ ...recorded, outcome: { kind: "unconfirmed" } }))
      .mockResolvedValueOnce(
        history({ ...recorded, outcome: { kind: "saved", path: "/Users/me/Delivery/Other.md" } }),
      )
      .mockRejectedValueOnce(new Error("Offline"))
      .mockResolvedValueOnce(history(recorded));
    render(
      <CanvasExportPanel
        folderOnly
        offers={folderOffers}
        loadHistory={loadHistory}
        onDecide={onDecide}
        onPrepare={onPrepare}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Review copy" }));
    await user.click(await screen.findByRole("button", { name: "Save a copy" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Check the folder");
    expect(screen.queryByRole("button", { name: "Review copy" })).toBeNull();
    expect(screen.queryByText(/Saved locally/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Check history" }));
    expect(screen.queryByRole("button", { name: "Copy path" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Check history" }));
    expect(screen.queryByRole("button", { name: "Copy path" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Check history" }));
    expect(await screen.findByText("Export history is unavailable.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Check history" }));
    expect(await screen.findByRole("button", { name: "Copy path" })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(/Saved locally.*Version 1.*Markdown/);
    expect(screen.getByRole("status")).toHaveTextContent(savedPath);
    expect(screen.getByRole("status")).toHaveFocus();
    expect(onDecide).toHaveBeenCalledOnce();
    expect(onPrepare).toHaveBeenCalledOnce();
  });

  it("offers no invented formats when no destination takes the chosen frames", () => {
    render(
      <CanvasExportPanel
        frames={{ blockId: "site", frameIds: ["home"], label: "Home" } as never}
        offers={offers()}
        onDecide={vi.fn()}
        onPrepare={vi.fn()}
      />,
    );
    expect(screen.queryByRole("combobox", { name: "Format" })).toBeNull();
    expect(screen.getByText(/No destination can export these frames/)).toBeVisible();
    expect(screen.getByTestId("canvas-export-frames")).not.toHaveTextContent(/PNGs|PDF/);
    expect(screen.getByRole("button", { name: "Review export" })).toBeDisabled();
  });

  it("names only PDF for a PDF-only frame target and rejects a review missing the selection", async () => {
    const user = userEvent.setup();
    const onPrepare = vi.fn().mockResolvedValue({
      kind: "approval",
      card: { ...recorded, canvasId, format: "pdf", destinationPath: "/Users/me/Report.pdf" },
    });
    render(
      <CanvasExportPanel
        offers={offerFor(folderTarget, "pdf")}
        frames={{ blockId: "site", frameIds: ["home"], label: "Home" } as never}
        onDecide={vi.fn()}
        onPrepare={onPrepare}
      />,
    );
    expect(screen.getByTestId("canvas-export-frames")).toHaveTextContent(
      "Exports only Home, as one PDF.",
    );
    await user.click(screen.getByRole("button", { name: "Review export" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Review the copy again.");
    expect(screen.queryByRole("group", { name: "Approve export" })).toBeNull();
  });

  it("never falls through to a ready publisher when the chosen folder is unavailable", () => {
    render(
      <CanvasExportPanel
        folderOnly
        offers={decodeCanvasExportOfferList({
          ...offers(),
          targets: [
            ...offers().targets,
            {
              targetId: "folder-on-this-mac",
              label: "A folder on this computer",
              formats: ["markdown"],
              status: "refused",
              message: "Choose the folder again.",
            },
          ],
        })}
        onDecide={vi.fn()}
        onPrepare={vi.fn()}
      />,
    );
    expect(screen.getByText("Choose the folder again.")).toBeVisible();
    expect(screen.queryByRole("combobox", { name: "Format" })).toBeNull();
    expect(screen.getByRole("button", { name: "Review copy" })).toBeDisabled();
    expect(screen.queryByText(/Reading copy/)).toBeNull();
  });

  it("requires another choice after a refused pick even when a publisher is ready", async () => {
    const user = userEvent.setup();
    const candidateId = "88888888-8888-4888-8888-888888888888";
    const choose = vi.fn(async () => true).mockResolvedValueOnce(false);
    const onExportFolderChosen = vi.fn();
    render(
      <CanvasExportPanel
        folder={{
          view: decodeCanvasExportFolderView({
            kind: "canvas-export-folder-view",
            settings: {
              kind: "canvas-export-folder-settings",
              overrides: [],
              version: 0,
              updatedAt: "2026-08-01T21:00:00.000Z",
            },
            scope: "project",
            hostId: "local",
            mode: "work",
          }),
          busy: false,
          message: undefined,
          browse: async () =>
            decodeFolderBrowseResult({
              candidates: [
                {
                  candidateId,
                  displayName: "Exports",
                  isGitRepository: false,
                  isSelectable: true,
                },
              ],
              breadcrumbs: [{ label: "henrik" }],
              hasMore: false,
              browsedAt: "2026-08-01T21:00:00.000Z",
            }),
          choose,
        }}
        offers={{ ...offers(), targets: [...offers().targets, ...folderOffers.targets] }}
        onDecide={vi.fn()}
        onExportFolderChosen={onExportFolderChosen}
        onPrepare={vi.fn()}
      />,
    );

    expect(screen.getByTestId("canvas-export-folder")).toHaveTextContent("No folder chosen yet");

    await user.click(screen.getByRole("button", { name: "Choose folder…" }));
    for (const label of [
      "Google Drive",
      "OneDrive",
      "kDrive",
      "Jottacloud Sync",
      "Dropbox",
      "Nextcloud",
      "iCloud Drive",
    ]) {
      expect(await screen.findByRole("dialog")).toHaveTextContent(label);
    }
    await user.click(await screen.findByRole("button", { name: "Select" }));

    expect(choose).toHaveBeenCalledWith(candidateId);
    expect(onExportFolderChosen).not.toHaveBeenCalled();
    expect(await screen.findByRole("button", { name: "Review export" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Choose folder…" }));
    await user.click(await screen.findByRole("button", { name: "Select" }));
    expect(onExportFolderChosen).toHaveBeenCalledOnce();
  });

  it("shows the account and the public note, and sends the audience the person chose", async () => {
    const user = userEvent.setup();
    const onPrepare = vi.fn(async () => ({
      kind: "approval" as const,
      card: {
        schemaVersion: 1 as const,
        kind: "canvas-export-approval" as const,
        approvalId,
        canvasId,
        versionId,
        sequence: 1,
        targetId: "github-gist",
        destinationLabel: "GitHub Gist",
        format: "markdown" as const,
        title: "Launch plan",
        destinationAccount: "octocat",
        destinationVisibility: "secret" as const,
        destinationNote: "A public gist is visible to anyone on the internet.",
        payload: "# Launch plan\n",
        payloadDigest: "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        byteLength: 15,
      },
    }));
    const onDecide = vi.fn(async () => ({
      kind: "denied" as const,
      message: "Export was not approved.",
    }));
    render(
      <CanvasExportPanel
        offers={offerFor("github-gist", "markdown")}
        onDecide={onDecide as never}
        onPrepare={onPrepare as never}
      />,
    );

    await chooseDestination(user);
    await user.click(screen.getByRole("button", { name: "Review export" }));

    expect(await screen.findByTestId("canvas-export-account")).toHaveTextContent(
      "Posts as octocat",
    );
    expect(screen.getByTestId("canvas-export-note")).toHaveTextContent("visible to anyone");

    await user.click(screen.getByRole("combobox", { name: "Who can see this export" }));
    // A secret gist is unlisted, not private: anyone holding its URL can read it.
    expect(
      await screen.findByRole("option", { name: "Secret — anyone with the link" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("option", { name: "Public — visible to anyone" }));
    await user.click(screen.getByRole("button", { name: "Approve export" }));

    expect(onDecide).toHaveBeenCalledWith(expect.objectContaining({ visibility: "public" }));
  });

  describe("a public link destination", () => {
    const linkOffers = (): CanvasExportOfferList => ({
      ...offers(),
      targets: [
        {
          targetId: "public-link" as CanvasExportOfferList["targets"][number]["targetId"],
          label: "Public link",
          formats: ["share-document"],
          status: "ready",
        },
      ],
    });
    const linkCard = (terms: Record<string, unknown>, beside: Record<string, unknown> = {}) =>
      decodeCanvasExportPrepareResult({
        ...beside,
        kind: "approval" as const,
        card: {
          schemaVersion: 1 as const,
          kind: "canvas-export-approval" as const,
          approvalId,
          canvasId,
          versionId,
          sequence: 1,
          targetId: "public-link",
          destinationLabel: "Public link",
          destinationAccount: "canvas.octant.sh",
          format: "share-document" as const,
          title: "Launch plan",
          destinationLinkTerms: terms,
          payload: "{}",
          payloadDigest: "sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
          byteLength: 2,
          expiresAt: "2026-08-01T21:10:00.000Z",
        },
      });
    const refused = async () => ({ kind: "refused" as const, message: "Not sent." });

    it("shows the link terms with the default expiry chosen and never expiring left unchosen", async () => {
      const user = userEvent.setup();
      render(
        <CanvasExportPanel
          offers={linkOffers()}
          onDecide={vi.fn()}
          onPrepare={vi.fn(async () =>
            linkCard({
              defaultExpiryDays: 30,
              allowsPassword: true,
              updatesLink: "https://canvas.octant.sh/s/abc",
              hasPassword: true,
            }),
          )}
        />,
      );
      await chooseDestination(user);
      await user.click(screen.getByRole("button", { name: "Review export" }));

      expect(await screen.findByText("The link opens for anyone who has it.")).toBeVisible();
      expect(screen.getByTestId("canvas-export-updates-link")).toHaveTextContent(
        "Updates https://canvas.octant.sh/s/abc",
      );
      expect(screen.getByRole("combobox", { name: "Link expires" })).toHaveTextContent("30 days");
      expect(screen.getByText(/keeps it unless you enter a new one/)).toBeVisible();
      expect(screen.getByTestId("canvas-export-link-password")).toHaveAttribute("type", "password");
    });

    it("sends the chosen expiry and password when the person approves", async () => {
      const user = userEvent.setup();
      const onDecide = vi.fn(refused);
      render(
        <CanvasExportPanel
          offers={linkOffers()}
          onDecide={onDecide as never}
          onPrepare={vi.fn(async () => linkCard({ defaultExpiryDays: 30, allowsPassword: true }))}
        />,
      );
      await chooseDestination(user);
      await user.click(screen.getByRole("button", { name: "Review export" }));
      await user.click(await screen.findByRole("combobox", { name: "Link expires" }));
      await user.click(await screen.findByRole("option", { name: "7 days" }));
      await user.type(screen.getByTestId("canvas-export-link-password"), "correct horse");
      await user.click(screen.getByRole("button", { name: "Approve export" }));

      expect(onDecide).toHaveBeenCalledWith(
        expect.objectContaining({
          decision: "approved",
          link: { expiry: { kind: "days", days: 7 }, password: "correct horse" },
        }),
      );
    });

    it("offers no more days than the account's links may last, and not that one never expires", async () => {
      const user = userEvent.setup();
      const optionsOf = async (beside: Record<string, unknown>) => {
        const { unmount } = render(
          <CanvasExportPanel
            offers={linkOffers()}
            onDecide={vi.fn()}
            onPrepare={vi.fn(async () =>
              linkCard({ defaultExpiryDays: 30, allowsPassword: true }, beside),
            )}
          />,
        );
        await chooseDestination(user);
        await user.click(screen.getByRole("button", { name: "Review export" }));
        await user.click(await screen.findByRole("combobox", { name: "Link expires" }));
        const options = await screen.findAllByRole("option");
        const said = options.map((option) => option.textContent);
        unmount();
        return said;
      };
      expect(await optionsOf({ mostLinkDays: 60 })).toEqual([
        "1 day",
        "7 days",
        "30 days",
        "60 days",
      ]);
      expect(await optionsOf({})).toEqual([
        "1 day",
        "7 days",
        "30 days",
        "90 days",
        "365 days",
        "Never expires",
      ]);
    });

    it("sends the destination's default expiry and no password when the person changes nothing", async () => {
      const user = userEvent.setup();
      const onDecide = vi.fn(refused);
      render(
        <CanvasExportPanel
          offers={linkOffers()}
          onDecide={onDecide as never}
          onPrepare={vi.fn(async () => linkCard({ defaultExpiryDays: 30, allowsPassword: true }))}
        />,
      );
      await chooseDestination(user);
      await user.click(screen.getByRole("button", { name: "Review export" }));
      await user.click(await screen.findByRole("button", { name: "Approve export" }));

      expect(onDecide).toHaveBeenCalledWith(
        expect.objectContaining({ link: { expiry: { kind: "days", days: 30 } } }),
      );
    });

    it("refuses a password that is too short before anything is sent", async () => {
      const user = userEvent.setup();
      const onDecide = vi.fn(refused);
      render(
        <CanvasExportPanel
          offers={linkOffers()}
          onDecide={onDecide as never}
          onPrepare={vi.fn(async () => linkCard({ defaultExpiryDays: 30, allowsPassword: true }))}
        />,
      );
      await chooseDestination(user);
      await user.click(screen.getByRole("button", { name: "Review export" }));
      await user.type(await screen.findByTestId("canvas-export-link-password"), "short");
      await user.click(screen.getByRole("button", { name: "Approve export" }));

      expect(onDecide).not.toHaveBeenCalled();
      expect(screen.getByRole("status")).toHaveTextContent("at least 8 characters");
    });

    const updateLink = "https://canvas.octant.sh/s/abc";
    it.each([{}, { updatesLink: "https://canvas.octant.sh/s/other" }])(
      "withholds approval if Update would create a link or replace another address (%o)",
      async (terms) => {
        const user = userEvent.setup();
        const onDecide = vi.fn();
        render(
          <CanvasExportPanel
            updateLink={updateLink}
            offers={linkOffers()}
            onDecide={onDecide}
            onPrepare={vi.fn(async () =>
              linkCard({ defaultExpiryDays: 30, allowsPassword: true, ...terms }),
            )}
          />,
        );
        await user.click(screen.getByRole("button", { name: "Review export" }));
        expect(await screen.findByRole("status")).toHaveTextContent("Reopen Share");
        expect(screen.queryByRole("button", { name: "Approve export" })).toBeNull();
        expect(onDecide).not.toHaveBeenCalled();
      },
    );

    it("keeps Update on the chosen link and drops the review if the destination goes away", async () => {
      const user = userEvent.setup();
      const props = {
        updateLink,
        onDecide: vi.fn(),
        onPrepare: vi.fn(async () =>
          linkCard({ defaultExpiryDays: 30, allowsPassword: true, updatesLink: updateLink }),
        ),
      };
      const { rerender } = render(
        <CanvasExportPanel
          {...props}
          offers={{ ...offers(), targets: [...offers().targets, ...linkOffers().targets] }}
        />,
      );
      expect(screen.getByRole("combobox", { name: "Destination" })).toHaveTextContent(
        "Public link",
      );
      await user.click(screen.getByRole("button", { name: "Review export" }));
      expect(await screen.findByTestId("canvas-export-updates-link")).toHaveTextContent(updateLink);
      expect(screen.getByRole("button", { name: "Approve export" })).toBeEnabled();
      rerender(<CanvasExportPanel {...props} offers={linkOffers()} refreshing />);
      expect(screen.getByRole("button", { name: "Approve export" })).toBeDisabled();
      expect(screen.getByRole("button", { name: "Don't export" })).toBeEnabled();
      rerender(<CanvasExportPanel {...props} offers={linkOffers()} />);
      expect(screen.getByRole("button", { name: "Approve export" })).toBeEnabled();
      rerender(<CanvasExportPanel {...props} offers={offers()} />);
      expect(screen.queryByRole("button", { name: "Approve export" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Review export" })).toBeNull();
      expect(screen.getByText(/Public link updates are unavailable/)).toBeVisible();
      expect(props.onDecide).not.toHaveBeenCalled();
    });
  });
});
