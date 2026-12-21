import { describe, expect, it, vi } from "vitest";
import {
  appWindowDisplayMediaHandler,
  decideAppWindowDisplayMedia,
  type AppWindowDisplayMediaFrame,
  type AppWindowDisplayMediaRequest,
} from "./appWindowDisplayMedia";

const APP_PAGE = "file:///Applications/Octant.app/Contents/Resources/web/index.html";

const page: AppWindowDisplayMediaFrame = { parent: null, url: APP_PAGE };
const isAppWindowPage = (frame: AppWindowDisplayMediaFrame) => frame.url === APP_PAGE;

function ask(
  overrides: Partial<AppWindowDisplayMediaRequest<AppWindowDisplayMediaFrame>> = {},
): AppWindowDisplayMediaRequest<AppWindowDisplayMediaFrame> {
  return {
    frame: page,
    videoRequested: true,
    audioRequested: false,
    userGesture: true,
    ...overrides,
  };
}

describe("the app window's display-media handler", () => {
  it("grants the asking window's own page, as video, on the person's press", () => {
    expect(decideAppWindowDisplayMedia(ask(), isAppWindowPage)).toEqual({
      kind: "grant",
      frame: page,
    });
  });

  it("refuses an ask made without a press", () => {
    expect(decideAppWindowDisplayMedia(ask({ userGesture: false }), isAppWindowPage)).toEqual({
      kind: "refuse",
      reason: "no-press",
    });
  });

  it("refuses an ask for sound, even beside video", () => {
    expect(decideAppWindowDisplayMedia(ask({ audioRequested: true }), isAppWindowPage)).toEqual({
      kind: "refuse",
      reason: "sound",
    });
  });

  it("refuses an ask that wants no video", () => {
    expect(decideAppWindowDisplayMedia(ask({ videoRequested: false }), isAppWindowPage)).toEqual({
      kind: "refuse",
      reason: "no-video",
    });
  });

  it("refuses a frame that has gone, a frame inside the page, and a page that is not the app's", () => {
    expect(decideAppWindowDisplayMedia(ask({ frame: null }), isAppWindowPage)).toEqual({
      kind: "refuse",
      reason: "gone",
    });
    // A design's own frame, or any frame the page holds, never captures.
    expect(
      decideAppWindowDisplayMedia(ask({ frame: { parent: page, url: APP_PAGE } }), isAppWindowPage),
    ).toEqual({ kind: "refuse", reason: "inner-frame" });
    // Present's audience window is a blank page, not the app's own.
    expect(
      decideAppWindowDisplayMedia(
        ask({ frame: { parent: null, url: "about:blank" } }),
        isAppWindowPage,
      ),
    ).toEqual({ kind: "refuse", reason: "not-an-app-window" });
  });

  it("answers a refused ask with no stream at all, and a granted one with the frame alone", () => {
    const handler = appWindowDisplayMediaHandler(isAppWindowPage);
    const refused = vi.fn();
    handler(ask({ audioRequested: true }), refused);
    expect(refused).toHaveBeenCalledWith({});
    const granted = vi.fn();
    handler(ask(), granted);
    expect(granted).toHaveBeenCalledWith({ video: page });
  });
});
