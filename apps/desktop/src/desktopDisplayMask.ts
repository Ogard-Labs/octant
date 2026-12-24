import type { DisplayMaskOptions } from "@octant/domain/display-masking-policy";

export type DesktopDisplayMask = Pick<DisplayMaskOptions, "enabled" | "identities">;

// Native presentation is local to this process. Nothing in a renderer
// request, remote page or fleet record can enable or override this choice.
export const desktopDisplayMask: DesktopDisplayMask = Object.freeze({ enabled: false });

export function remotePageWindowTitle(name: string, mask = desktopDisplayMask): string {
  return mask.enabled ? "Octant" : name;
}

// Keep the original product title, including when Chromium synthesizes a
// title from a URL. This does not replace the document's own title.
export function protectWindowTitle(
  window: {
    on(event: "page-title-updated", listener: (event: { preventDefault(): void }) => void): void;
  },
  mask = desktopDisplayMask,
): void {
  if (mask.enabled) window.on("page-title-updated", (event) => event.preventDefault());
}
