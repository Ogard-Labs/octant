import { describe, expect, it } from "vitest";
import {
  browserSurfaceReachNote,
  browserSurfaceStatusNote,
  conversationComposerAccess,
  listMobileThreadSurfaces,
} from "./threadSurfacePresentation";

describe("the surfaces a thread offers on the phone", () => {
  it("labels every conversation Thread and keeps the host's surface restrictions", () => {
    const full = { session: { actsAsHostPerson: false, accessLevel: "full" as const } };
    expect(listMobileThreadSurfaces({ mode: "work", ...full })).toEqual([
      { id: "conversation", label: "Thread", reach: "interactive" },
      { id: "browser", label: "Browser", reach: "interactive" },
      { id: "desktop", label: "Desktop", reach: "interactive" },
    ]);
    expect(
      listMobileThreadSurfaces({ mode: "chat", ...full }).map((surface) => surface.id),
    ).toEqual(["conversation", "browser"]);
    expect(listMobileThreadSurfaces({ mode: "chat", ...full })[0]?.label).toBe("Thread");
    // Standing unread or unreadable fails closed to read-only observable surfaces only.
    expect(listMobileThreadSurfaces({ mode: "code" })).toEqual([
      { id: "conversation", label: "Thread", reach: "read-only" },
      { id: "browser", label: "Browser", reach: "read-only" },
      { id: "simulator", label: "Simulator", reach: "read-only" },
    ]);
  });

  it("offers the Simulator only for a checkout thread the session can reach", () => {
    const person = { session: { actsAsHostPerson: true, accessLevel: "full" as const } };
    expect(listMobileThreadSurfaces({ mode: "code", ...person })).toContainEqual({
      id: "simulator",
      label: "Simulator",
      // The catalog lets the person drive it; whether this input may be sent
      // now is the thread's own access, decided in the view.
      reach: "interactive",
    });
    expect(listMobileThreadSurfaces({ mode: "code", ...person })).toContainEqual({
      id: "android",
      label: "Android",
      reach: "interactive",
    });
    const watching = { session: { actsAsHostPerson: false, accessLevel: "read-only" as const } };
    expect(listMobileThreadSurfaces({ mode: "code", ...watching })).toContainEqual({
      id: "simulator",
      label: "Simulator",
      reach: "read-only",
    });
    // Android discovery/snapshot and Desktop frames require operate permissions
    // unavailable to read-only pairings, so both stay hidden from watching sessions.
    expect(
      listMobileThreadSurfaces({ mode: "code", ...watching }).map((surface) => surface.id),
    ).not.toContain("android");
    expect(
      listMobileThreadSurfaces({ mode: "code", ...watching }).map((surface) => surface.id),
    ).not.toContain("desktop");
    expect(
      listMobileThreadSurfaces({ mode: "work", ...watching }).map((surface) => surface.id),
    ).not.toContain("desktop");
    for (const mode of ["chat", "work"] as const) {
      expect(
        listMobileThreadSurfaces({ mode, ...person }).map((surface) => surface.id),
      ).not.toContain("simulator");
      expect(
        listMobileThreadSurfaces({ mode, ...person }).map((surface) => surface.id),
      ).not.toContain("android");
    }
  });

  it("disables the composer with a reason when the pairing only lets the device watch", () => {
    const watching = listMobileThreadSurfaces({
      mode: "chat",
      session: { actsAsHostPerson: false, accessLevel: "read-only" },
    });
    expect(watching.find((surface) => surface.id === "conversation")?.reach).toBe("read-only");
    const access = conversationComposerAccess(watching);
    expect(access.editable).toBe(false);
    expect(access.reason).toContain("Watching only");

    expect(
      conversationComposerAccess(
        listMobileThreadSurfaces({
          mode: "chat",
          session: { actsAsHostPerson: false, accessLevel: "full" },
        }),
      ).editable,
    ).toBe(true);
  });

  it("offers nothing this device cannot draw, however far the host would let it reach", () => {
    // Terminal, canvas, and preview are settled in the shared matrix but have
    // no view on the phone yet, so they are absent rather than shown as tabs
    // that open onto nothing.
    expect(listMobileThreadSurfaces({ mode: "code" }).map((surface) => surface.id)).not.toContain(
      "terminal",
    );
  });

  it("says what a tap does and what stays on the computer", () => {
    expect(browserSurfaceReachNote("interactive")).toContain("Tap to click");
    expect(browserSurfaceReachNote("interactive")).toContain("stay on the computer");
    expect(browserSurfaceReachNote("read-only")).toContain("Watching only");
    expect(browserSurfaceReachNote("unavailable")).toContain("does not share");
  });

  it("describes the picture rather than guessing at it", () => {
    expect(
      browserSurfaceStatusNote({ status: "showing", stale: false, url: "https://example.com/" }),
    ).toBe("https://example.com/");
    expect(
      browserSurfaceStatusNote({ status: "showing", stale: true, url: "https://example.com/" }),
    ).toContain("moved on");
    expect(browserSurfaceStatusNote({ status: "idle", stale: true })).toContain("No browser");
    expect(browserSurfaceStatusNote({ status: "waiting", stale: true })).toContain("Waiting");
    expect(browserSurfaceStatusNote({ status: "unavailable", stale: true })).toContain(
      "does not share",
    );
  });
});
