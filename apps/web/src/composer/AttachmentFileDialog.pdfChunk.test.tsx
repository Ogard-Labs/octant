import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import AttachmentFileDialog from "./AttachmentFileDialog";

// The viewer's chunk the build no longer serves, as after an update.
vi.mock("./PdfAttachmentViewer", () => {
  throw new Error("Failed to fetch dynamically imported module");
});

describe("PDF viewer chunk that fails to load", () => {
  it("says the PDF can't be shown here and keeps Download", async () => {
    render(
      <AttachmentFileDialog
        kind="pdf"
        name="spec.pdf"
        onClose={() => undefined}
        read={async () => new Blob(["%PDF"])}
      />,
    );
    expect(
      await screen.findByText("Octant can't show this PDF here. Reload Octant to try again."),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Download" })).toBeEnabled();
  });
});
