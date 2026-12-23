import { describe, expect, it, vi } from "vitest";
import { protectWindowTitle, remotePageWindowTitle } from "./desktopDisplayMask";

describe("native window titles", () => {
  it("leaves a normal window's page title and initial server name alone", () => {
    const window = { on: vi.fn() };
    protectWindowTitle(window);
    protectWindowTitle(window, { enabled: false });
    expect(window.on).not.toHaveBeenCalled();
    expect(remotePageWindowTitle("devbox")).toBe("devbox");
  });

  it("keeps an opaque server name and later page or file titles out of the window title", () => {
    const mask = { enabled: true };
    const on =
      vi.fn<(name: string, listener: (event: { preventDefault(): void }) => void) => void>();
    expect(remotePageWindowTitle("devbox", mask)).toBe("Octant");
    protectWindowTitle({ on }, mask);
    expect(on).toHaveBeenCalledExactlyOnceWith("page-title-updated", expect.any(Function));
    const preventDefault = vi.fn();
    const listener = on.mock.calls[0]?.[1];
    listener?.({ preventDefault });
    listener?.({ preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(2);
  });
});
