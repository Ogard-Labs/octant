import { renderHook } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useStagedFileAttachments } from "./useStagedFileAttachments";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a composer's staged files", () => {
  it("keeps a staged picture's address usable when React replays the effect that owns it", () => {
    let made = 0;
    const revoked = new Set<string>();
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:staged-${String((made += 1))}`);
    vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => {
      revoked.add(url);
    });
    const staged = [
      {
        id: "a",
        name: "screen.png",
        file: new File([new Uint8Array(4)], "screen.png", { type: "image/png" }),
      },
      {
        id: "b",
        name: "notes.txt",
        file: new File(["notes"], "notes.txt", { type: "text/plain" }),
      },
    ];

    const { result, unmount } = renderHook(() => useStagedFileAttachments(staged), {
      wrapper: StrictMode,
    });

    const [picture, text] = result.current;
    expect(picture?.url).toMatch(/^blob:staged-/);
    expect(revoked.has(picture?.url ?? "")).toBe(false);
    // Only what the strip draws gets an address.
    expect(text?.url).toBeUndefined();

    unmount();
    expect(revoked.has(picture?.url ?? "")).toBe(true);
  });
});
