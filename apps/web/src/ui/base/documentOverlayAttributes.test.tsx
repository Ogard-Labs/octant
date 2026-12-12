import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { type DocumentOverlayFlag, useDocumentOverlayFlag } from "./documentOverlayAttributes";

function OverlayFlagProbe(props: { readonly flag: DocumentOverlayFlag; readonly active: boolean }) {
  useDocumentOverlayFlag(props.flag, props.active);
  return null;
}

describe("documentOverlayAttributes", () => {
  it("keeps a root overlay attribute active while stacked callers overlap and clears it when the last one leaves", () => {
    const first = render(<OverlayFlagProbe active flag="octantDialogOpen" />);
    expect(document.documentElement.dataset["octantDialogOpen"]).toBe("true");

    const second = render(<OverlayFlagProbe active flag="octantDialogOpen" />);
    expect(document.documentElement.dataset["octantDialogOpen"]).toBe("true");

    // Closing the nested dialog must not clear the flag while the first stays open.
    second.rerender(<OverlayFlagProbe active={false} flag="octantDialogOpen" />);
    expect(document.documentElement.dataset["octantDialogOpen"]).toBe("true");

    // Closing the final caller removes the attribute from the document root.
    first.unmount();
    expect(document.documentElement.dataset["octantDialogOpen"]).toBeUndefined();
    second.unmount();
  });
});
