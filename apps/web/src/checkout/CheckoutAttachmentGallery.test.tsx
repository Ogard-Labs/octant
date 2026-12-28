import {
  decodeCheckoutAttachmentId,
  decodeThreadId,
  type CheckoutAttachmentReference,
} from "@octant/contracts";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { CheckoutAttachmentGallery } from "./CheckoutAttachmentGallery";

afterEach(() => vi.restoreAllMocks());

const threadId = decodeThreadId("40000000-0000-4000-8000-0000000000a1");

function reference(
  id: string,
  displayName: string,
  mediaType: string,
): CheckoutAttachmentReference {
  return {
    attachmentId: decodeCheckoutAttachmentId(id),
    displayName,
    mediaType,
    byteLength: 4,
    digest: "d".repeat(64),
  } as CheckoutAttachmentReference;
}

it("opens a sent Code message's picture in the viewer and its text file in the text preview", async () => {
  const user = userEvent.setup();
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:sent");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  const attachment = vi.fn(async (_thread: unknown, sent: CheckoutAttachmentReference) => ({
    bytes: new TextEncoder().encode(sent.displayName === "notes.txt" ? "sent notes" : "png"),
    mediaType: sent.mediaType,
  }));
  render(
    <CheckoutAttachmentGallery
      attachments={[
        reference("40000000-0000-4000-8000-0000000000b1", "mockup.png", "image/png"),
        reference("40000000-0000-4000-8000-0000000000b2", "notes.txt", "text/plain"),
      ]}
      client={{ attachment }}
      threadId={threadId}
    />,
  );

  const picture = screen.getByRole("button", { name: "Open mockup.png" });
  await waitFor(() => expect(picture.querySelector("img")).toHaveAttribute("src", "blob:sent"));
  await user.click(picture);
  expect(await screen.findByRole("dialog", { name: "Preview mockup.png" })).toBeVisible();
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

  await user.click(screen.getByRole("button", { name: "Open notes.txt" }));
  const preview = await screen.findByRole("dialog", { name: "notes.txt" }, { timeout: 10_000 });
  expect(await within(preview).findByTestId("preview-viewer-text")).toHaveTextContent("sent notes");
});
