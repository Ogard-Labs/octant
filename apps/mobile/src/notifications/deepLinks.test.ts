import { describe, expect, it } from "vitest";
import {
  buildMobilePromptDeepLink,
  buildMobileThreadDeepLink,
  MOBILE_SHARE_DEEP_LINK,
  parseMobileNewDevicesDeepLink,
  parseMobilePromptDeepLink,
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

  it("opens the thread at its waiting card when Review is chosen, and with the composer focused when Reply is", () => {
    const base = {
      hostId: "11111111-1111-4111-8111-111111111111",
      threadId: "00000000-0000-4000-8000-000000000001",
      mode: "code" as const,
    };
    expect(parseMobileThreadDeepLink(`${buildMobileThreadDeepLink(base)}?focus=card`)).toEqual({
      ...base,
      focus: "card",
    });
    expect(parseMobileThreadDeepLink(`${buildMobileThreadDeepLink(base)}?focus=composer`)).toEqual({
      ...base,
      focus: "composer",
    });
    expect(buildMobileThreadDeepLink({ ...base, focus: "card" })).toBe(
      `${buildMobileThreadDeepLink(base)}?focus=card`,
    );
    // Anything else in the query is ignored: a link can ask to look, never to act.
    expect(parseMobileThreadDeepLink(`${buildMobileThreadDeepLink(base)}?focus=approve`)).toEqual(
      base,
    );
    expect(
      parseMobileThreadDeepLink(`${buildMobileThreadDeepLink(base)}?focus=card&approve=1`),
    ).toEqual({ ...base, focus: "card" });
  });

  it("rejects foreign schemes and malformed paths", () => {
    expect(parseMobileThreadDeepLink("https://example.com/x")).toBeUndefined();
    expect(parseMobileThreadDeepLink("octant://hosts/only")).toBeUndefined();
  });

  it("reads the link a new-device notification opens, and keeps it apart from thread links", () => {
    const hostId = "11111111-1111-4111-8111-111111111111";
    expect(parseMobileNewDevicesDeepLink(`octant://hosts/${hostId}/new-devices`)).toEqual({
      hostId,
    });
    expect(parseMobileThreadDeepLink(`octant://hosts/${hostId}/new-devices`)).toBeUndefined();
    expect(
      parseMobileNewDevicesDeepLink(`octant://hosts/${hostId}/new-devices/extra`),
    ).toBeUndefined();
    expect(parseMobileNewDevicesDeepLink(`https://hosts/${hostId}/new-devices`)).toBeUndefined();
  });

  it("parses New thread and Inbox quick action links and rejects queries or extra paths", () => {
    for (const link of ["octant://new-thread", "octant://new-chat"]) {
      expect(parseMobileQuickActionDeepLink(link)).toBe("new-thread");
      expect(parseMobileQuickActionDeepLink(`${link}?prompt=auto-send`)).toBeUndefined();
      expect(parseMobileQuickActionDeepLink(`${link}/extra`)).toBeUndefined();
    }
    expect(parseMobileQuickActionDeepLink("octant://inbox")).toBe("inbox");
    expect(parseMobileQuickActionDeepLink("octant://usage")).toBe("usage");
    expect(parseMobileQuickActionDeepLink("octant://threads")).toBe("threads");
    expect(parseMobileQuickActionDeepLink("octant://notifications")).toBe("notifications");
    expect(parseMobileQuickActionDeepLink("octant://notifications?on=1")).toBeUndefined();
    expect(parseMobileQuickActionDeepLink("octant://usage?refresh=1")).toBeUndefined();
    expect(parseMobileQuickActionDeepLink("octant://inbox/extra")).toBeUndefined();
    expect(parseMobileQuickActionDeepLink("https://new-thread")).toBeUndefined();
    expect(parseMobileQuickActionDeepLink("octant://approve")).toBeUndefined();
  });

  it("accepts only bare octant://share for Android share handoff and rejects any parameter", () => {
    expect(parseMobileShareDeepLink(MOBILE_SHARE_DEEP_LINK)).toBe(true);
    expect(parseMobileShareDeepLink("octant://share?path=/tmp/x")).toBe(false);
    expect(parseMobileShareDeepLink("octant://share/extra")).toBe(false);
    expect(parseMobileShareDeepLink("octant://share#frag")).toBe(false);
    expect(parseMobileThreadDeepLink(MOBILE_SHARE_DEEP_LINK)).toBeUndefined();
  });

  it("validates octant://{mode}/new prompt links against total length, closed keys, repeated/empty keys, and hidden-only prompts", () => {
    const projectId = "11111111-1111-4111-8111-111111111111";
    const built = buildMobilePromptDeepLink({
      mode: "code",
      prompt: "Investigate test flake",
      projectId,
      branch: "release/v2",
      provider: "codex",
      model: "gpt-5",
    });
    expect(parseMobilePromptDeepLink(built)).toEqual({
      mode: "code",
      prompt: "Investigate test flake",
      removedHiddenChars: 0,
      projectId,
      branch: "release/v2",
      provider: "codex",
      model: "gpt-5",
    });

    // Cleans hidden characters and counts them.
    expect(parseMobilePromptDeepLink("octant://chat/new?prompt=Fix%E2%80%8Bit%E2%80%AE")).toEqual({
      mode: "chat",
      prompt: "Fixit",
      removedHiddenChars: 2,
    });

    // Accepts nightly scheme and valid repo/branch in Code mode.
    expect(
      parseMobilePromptDeepLink(
        "octant-nightly://code/new?repo=Ogard-Labs/octant&branch=main&prompt=Check+CI",
      ),
    ).toEqual({
      mode: "code",
      repo: "Ogard-Labs/octant",
      branch: "main",
      prompt: "Check CI",
      removedHiddenChars: 0,
    });

    // Rejects unknown keys, repeated keys, empty values, mutually exclusive repo+projectId,
    // fragments, non-Code repo/branch, invalid UUID/provider, hidden-only prompt, and over-bound URLs.
    const invalid = [
      "octant://code/new?prompt=Hi&level=full",
      "octant://code/new?prompt=First&prompt=Second",
      "octant://code/new?prompt=",
      "octant://code/new?repo=&prompt=Hi",
      `octant://code/new?projectId=${projectId}&repo=Ogard-Labs/octant&prompt=Hi`,
      "octant://code/new?projectId=not-a-uuid&prompt=Hi",
      "octant://chat/new?repo=Ogard-Labs/octant&prompt=Hi",
      "octant://work/new?branch=main&prompt=Hi",
      "octant://code/new?provider=INVALID!&prompt=Hi",
      "octant://code/new?prompt=Hi#fragment",
      "octant://code%5cnew?prompt=Hi",
      "octant://chat/new?prompt=%E2%80%8B%E2%80%AE",
      `octant://code/new?prompt=${"a".repeat(16_384)}`,
    ];
    for (const url of invalid) {
      expect(parseMobilePromptDeepLink(url), url).toBeUndefined();
    }

    // Total URL length at exactly 16,384 characters is accepted.
    const prefix = "octant://code/new?prompt=";
    const exact = `${prefix}${"a".repeat(16_384 - prefix.length)}`;
    expect(exact.length).toBe(16_384);
    expect(parseMobilePromptDeepLink(exact)?.prompt.length).toBe(16_384 - prefix.length);
  });
});
