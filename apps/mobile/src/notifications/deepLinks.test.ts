import { describe, expect, it } from "vitest";
import {
  buildMobileMovesDeepLink,
  buildMobileThreadDeepLink,
  MOBILE_SHARE_DEEP_LINK,
  parseMobileMovesDeepLink,
  parseMobileNewDevicesDeepLink,
  parseMobileQuickActionDeepLink,
  parseMobileShareDeepLink,
  parseMobileThreadDeepLink,
} from "./deepLinks";

describe("mobile deep links", () => {
  it("round-trips host/thread and mode-qualified links", () => {
    const plain = {
      hostId: "11111111-1111-4111-8111-111111111111",
      threadId: "00000000-0000-4000-8000-000000000001",
    };
    expect(parseMobileThreadDeepLink(buildMobileThreadDeepLink(plain))).toEqual(plain);
    const withMode = { ...plain, mode: "code" as const };
    expect(parseMobileThreadDeepLink(buildMobileThreadDeepLink(withMode))).toEqual(withMode);
  });

  it("rejects foreign schemes and malformed paths", () => {
    expect(parseMobileThreadDeepLink("https://example.com/x")).toBeUndefined();
    expect(parseMobileThreadDeepLink("octant://hosts/only")).toBeUndefined();
  });

  it("round-trips the link a held-move notification opens, and keeps it apart from thread links", () => {
    const hostId = "11111111-1111-4111-8111-111111111111";
    expect(parseMobileMovesDeepLink(buildMobileMovesDeepLink(hostId))).toEqual({ hostId });
    expect(parseMobileMovesDeepLink(`octant:///hosts/${hostId}/moves`)).toEqual({ hostId });
    expect(parseMobileThreadDeepLink(buildMobileMovesDeepLink(hostId))).toBeUndefined();
    expect(parseMobileMovesDeepLink(`octant://hosts/${hostId}/moves/extra`)).toBeUndefined();
    expect(parseMobileMovesDeepLink(`https://hosts/${hostId}/moves`)).toBeUndefined();
    expect(
      parseMobileMovesDeepLink(`octant://hosts/${hostId}/threads/chat/thread-1`),
    ).toBeUndefined();
  });

  it("reads the link a new-device notification opens, and keeps it apart from thread and move links", () => {
    const hostId = "11111111-1111-4111-8111-111111111111";
    expect(parseMobileNewDevicesDeepLink(`octant://hosts/${hostId}/new-devices`)).toEqual({
      hostId,
    });
    expect(parseMobileThreadDeepLink(`octant://hosts/${hostId}/new-devices`)).toBeUndefined();
    expect(parseMobileMovesDeepLink(`octant://hosts/${hostId}/new-devices`)).toBeUndefined();
    expect(
      parseMobileNewDevicesDeepLink(`octant://hosts/${hostId}/new-devices/extra`),
    ).toBeUndefined();
    expect(parseMobileNewDevicesDeepLink(`https://hosts/${hostId}/new-devices`)).toBeUndefined();
  });

  it("parses New chat and Inbox quick action links and rejects queries or extra paths", () => {
    expect(parseMobileQuickActionDeepLink("octant://new-chat")).toBe("new-chat");
    expect(parseMobileQuickActionDeepLink("octant://inbox")).toBe("inbox");
    expect(parseMobileQuickActionDeepLink("octant://new-chat?prompt=auto-send")).toBeUndefined();
    expect(parseMobileQuickActionDeepLink("octant://inbox/extra")).toBeUndefined();
    expect(parseMobileQuickActionDeepLink("https://new-chat")).toBeUndefined();
    expect(parseMobileQuickActionDeepLink("octant://approve")).toBeUndefined();
  });

  it("accepts only bare octant://share for Android share handoff and rejects any parameter", () => {
    expect(parseMobileShareDeepLink(MOBILE_SHARE_DEEP_LINK)).toBe(true);
    expect(parseMobileShareDeepLink("octant://share?path=/tmp/x")).toBe(false);
    expect(parseMobileShareDeepLink("octant://share/extra")).toBe(false);
    expect(parseMobileShareDeepLink("octant://share#frag")).toBe(false);
    expect(parseMobileThreadDeepLink(MOBILE_SHARE_DEEP_LINK)).toBeUndefined();
  });
});
