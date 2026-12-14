import { describe, expect, it } from "vitest";
import {
  buildMobilePromptDeepLink,
  buildMobileThreadDeepLink,
  parseMobilePromptDeepLink,
} from "../notifications/deepLinks";
import { DEEP_LINK_HOST_NOT_PAIRED, computersLinkOpening } from "./deepLinkNavigation";
import { createThreadEntryFocus } from "../notifications/threadEntryFocus";
import {
  captureMobileDeepLink,
  consumeMobileDeepLink,
  consumeMobileShareSignal,
  noteThreadFocusFromLink,
} from "./mobileDeepLinkCaptureState";

describe("mobile deep-link capture", () => {
  it("retains a warm link until the unlocked navigator consumes it", () => {
    const url = buildMobileThreadDeepLink({
      hostId: "11111111-1111-4111-8111-111111111111",
      threadId: "00000000-0000-4000-8000-000000000001",
      mode: "code",
    });

    const captured = captureMobileDeepLink({}, url);

    expect(captured.pendingDeepLinkRow).toMatchObject({ mode: "code" });
    expect(consumeMobileDeepLink(captured)).toEqual({});
  });

  it("does not replace a pending link with an unrelated URL", () => {
    const state = captureMobileDeepLink(
      {},
      buildMobileThreadDeepLink({
        hostId: "11111111-1111-4111-8111-111111111111",
        threadId: "00000000-0000-4000-8000-000000000001",
      }),
    );

    expect(captureMobileDeepLink(state, "https://example.com")).toBe(state);
  });

  it("opens the Computers screen for a tapped new-device notification, letting the latest tap win", () => {
    const hostId = "11111111-1111-4111-8111-111111111111";
    const waitingThread = captureMobileDeepLink(
      {},
      buildMobileThreadDeepLink({
        hostId,
        threadId: "00000000-0000-4000-8000-000000000001",
        mode: "chat",
      }),
    );

    const captured = captureMobileDeepLink(waitingThread, `octant://hosts/${hostId}/new-devices`);

    expect(captured).toEqual({ pendingComputersLink: { hostId } });
    const link = captured.pendingComputersLink;
    if (link === undefined) throw new Error("The new-devices link was not kept.");
    expect(computersLinkOpening(link, [hostId])).toEqual({ route: "hosts", entryMode: "manage" });
    expect(computersLinkOpening(link, ["someone-else"])).toEqual({
      route: "hosts",
      entryMode: "manage",
      notice: DEEP_LINK_HOST_NOT_PAIRED,
    });
    expect(consumeMobileDeepLink(captured)).toEqual({});
  });

  it("captures New chat and Inbox quick actions behind the unlock gate without mutating", () => {
    expect(captureMobileDeepLink({}, "octant://new-chat")).toEqual({
      pendingQuickAction: "new-chat",
    });
    expect(captureMobileDeepLink({}, "octant://inbox")).toEqual({
      pendingQuickAction: "inbox",
    });
    expect(consumeMobileDeepLink({ pendingQuickAction: "inbox" })).toEqual({});
  });

  it("captures bare octant://share without dropping an unrelated link and ignores parameterized share links", () => {
    const captured = captureMobileDeepLink({}, "octant://share");
    expect(captured).toEqual({ pendingShareSignal: 1 });
    expect(captureMobileDeepLink(captured, "octant://share?file=/etc/passwd")).toBe(captured);
    expect(consumeMobileShareSignal(captured)).toEqual({});
  });

  it("captures octant:// and octant-nightly:// prompt links and cleans hidden characters", () => {
    const dirty = `octant-nightly://code/new?prompt=${encodeURIComponent("Run\u200B tests\u202E")}&repo=acme%2Fapp&model=gpt-5`;
    const captured = captureMobileDeepLink({}, dirty);
    expect(captured.pendingPromptLink).toEqual({
      mode: "code",
      prompt: "Run tests",
      removedHiddenChars: 2,
      repo: "acme/app",
      model: "gpt-5",
    });
    expect(consumeMobileDeepLink(captured)).toEqual({});

    const projectId = "11111111-1111-4111-8111-111111111111";
    const built = buildMobilePromptDeepLink({
      mode: "work",
      prompt: "Draft summary",
      projectId,
    });
    expect(parseMobilePromptDeepLink(built)).toEqual({
      mode: "work",
      prompt: "Draft summary",
      removedHiddenChars: 0,
      projectId,
    });
  });
});

describe("a notification action's focus on the thread it opens", () => {
  const key = {
    hostId: "11111111-1111-4111-8111-111111111111",
    threadId: "00000000-0000-4000-8000-000000000001",
  };

  it("hands the thread its card or composer request, and nothing for a plain tap", () => {
    const entry = createThreadEntryFocus(() => 0);
    noteThreadFocusFromLink(
      buildMobileThreadDeepLink({ ...key, mode: "work", focus: "card" }),
      entry,
    );
    const seen: string[] = [];
    entry.subscribe(key, (focus) => seen.push(focus));
    expect(seen).toEqual(["card"]);

    const plain = createThreadEntryFocus(() => 0);
    noteThreadFocusFromLink(buildMobileThreadDeepLink({ ...key, mode: "work" }), plain);
    plain.subscribe(key, (focus) => seen.push(focus));
    expect(seen).toEqual(["card"]);
  });
});
