// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import {
  drawableProjectIcon,
  drawnProjectIconTypes,
  forgetProjectIcons,
  useProjectIcon,
} from "./projectIcons";

const read = vi.hoisted(() => vi.fn());
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("@octant/client-runtime", () => ({ readMobileProjectIcon: read }));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const ico = new Uint8Array([0x00, 0x00, 0x01, 0x00, 1, 2, 3]);
const found = (mediaType: "image/png" | "image/x-icon" | "image/svg+xml", bytes: Uint8Array) =>
  ({ status: "found", mediaType, bytes }) as const;

describe("which Project icons a phone draws", () => {
  it("draws a PNG on every platform", () => {
    for (const platform of ["ios", "android", "web"])
      expect(drawableProjectIcon(found("image/png", png), platform)).toMatch(
        /^data:image\/png;base64,iVBORw0KGgo/,
      );
  });

  it("draws an ICO only where the system reads one", () => {
    expect(drawableProjectIcon(found("image/x-icon", ico), "ios")).toMatch(
      /^data:image\/x-icon;base64,/,
    );
    expect(drawableProjectIcon(found("image/x-icon", ico), "android")).toBeUndefined();
  });

  it("names PNG everywhere and ICO only where the system reads one", () => {
    expect(drawnProjectIconTypes("ios")).toEqual(["image/png", "image/x-icon"]);
    expect(drawnProjectIconTypes("android")).toEqual(["image/png"]);
  });

  it("never draws an SVG, which is markup from a repository", () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
    expect(drawableProjectIcon(found("image/svg+xml", svg), "ios")).toBeUndefined();
  });

  it("draws nothing whose bytes are not the type they are named", () => {
    expect(drawableProjectIcon(found("image/png", ico), "ios")).toBeUndefined();
    expect(drawableProjectIcon(found("image/x-icon", png), "ios")).toBeUndefined();
  });
});

const transport: MobileRemoteTransport = {
  hostId: "11111111-1111-4111-8111-111111111111",
  authenticatedFetch: vi.fn(),
};

describe("when a Project's icon is asked for", () => {
  let drawn: string | undefined;
  function Row() {
    drawn = useProjectIcon(transport, "project-1");
    return null;
  }
  let root: ReturnType<typeof createRoot>;
  beforeEach(() => {
    vi.useFakeTimers();
    root = createRoot(document.createElement("div"));
  });
  afterEach(() => {
    act(() => root.unmount());
    forgetProjectIcons();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("asks a computer that could not be reached again after a minute, and then draws the icon", async () => {
    read.mockResolvedValueOnce({ status: "unavailable" });
    await act(async () => root.render(createElement(Row)));
    expect(read).toHaveBeenCalledTimes(1);
    expect(drawn).toBeUndefined();

    // Not sooner: a computer that is away is not asked on every list refresh.
    await act(async () => vi.advanceTimersByTimeAsync(59_000));
    expect(read).toHaveBeenCalledTimes(1);

    read.mockResolvedValueOnce({ status: "found", mediaType: "image/png", bytes: png });
    await act(async () => vi.advanceTimersByTimeAsync(1_000));
    expect(read).toHaveBeenCalledTimes(2);
    expect(drawn).toMatch(/^data:image\/png;base64,/);
  });

  it("asks for the types this phone draws, so an SVG's neighbour comes in its place", async () => {
    read.mockResolvedValueOnce({ status: "found", mediaType: "image/png", bytes: png });
    await act(async () => root.render(createElement(Row)));
    expect(read).toHaveBeenCalledWith(transport, "project-1", ["image/png", "image/x-icon"]);
    expect(drawn).toMatch(/^data:image\/png;base64,/);
  });

  it("does not ask again for a Project that has no icon", async () => {
    read.mockResolvedValueOnce({ status: "none" });
    await act(async () => root.render(createElement(Row)));
    await act(async () => vi.advanceTimersByTimeAsync(180_000));
    expect(read).toHaveBeenCalledTimes(1);
  });
});
