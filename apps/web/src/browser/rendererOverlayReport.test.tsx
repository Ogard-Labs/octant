import { afterEach, describe, expect, it } from "vitest";
import { hasReportableRendererOverlay, RENDERER_OVERLAY_SELECTOR } from "./rendererOverlaySelector";

afterEach(() => {
  document.body.replaceChildren();
});

function toastIn(lasting: boolean): void {
  document.body.innerHTML = `<div class="toast-stack"><div class="toast"${
    lasting ? ' data-lasting="true"' : ""
  }></div></div>`;
}

describe("the window-wide renderer overlay report", () => {
  it("counts a passing notice but not one that lasts as long as a lost connection does", () => {
    toastIn(false);
    expect(hasReportableRendererOverlay(RENDERER_OVERLAY_SELECTOR)).toBe(true);
    toastIn(true);
    expect(document.querySelector(RENDERER_OVERLAY_SELECTOR)).not.toBeNull();
    expect(hasReportableRendererOverlay(RENDERER_OVERLAY_SELECTOR)).toBe(false);
  });
});
