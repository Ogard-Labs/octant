// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import { useThreadReplyDetail, type ThreadReplyDetail } from "./useThreadReplyDetail";

vi.hoisted(() => {
  Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true });
});
vi.mock("react-native", () => vi.importActual("react-native-web"));

type FetchInput = Parameters<MobileRemoteTransport["authenticatedFetch"]>[0];

const threadId = "77000000-0000-4000-8000-0000000000aa";

/** A host that keeps its shell settings, and refuses a change while `refuses` is set. */
function host() {
  const state = {
    refuses: false,
    settings: { ...defaultShellSettings(), replyDetail: "medium" as const },
    version: 1,
  };
  const authenticatedFetch = vi.fn(async (request: FetchInput) => {
    if (request.path === "/api/reply-detail") {
      const { replyDetail: defaultLevel, threadReplyDetail: threads } = state.settings;
      return Response.json({ defaultLevel, threads });
    }
    if (request.method === "POST") {
      if (state.refuses) return new Response(null, { status: 403 });
      state.settings = JSON.parse(String(request.body)).settings;
      state.version += 1;
    }
    return Response.json({
      kind: "settings-replaced",
      settings: state.settings,
      version: state.version,
    });
  });
  return { state, transport: { hostId: "host", authenticatedFetch } };
}

let root: Root;
let shown: ThreadReplyDetail;
beforeEach(() => {
  root = createRoot(document.createElement("div"));
});
afterEach(() => act(() => root.unmount()));

const open = (transport: MobileRemoteTransport, onScreen = true) => {
  function Thread() {
    shown = useThreadReplyDetail({ transport, mode: "code", threadId, onScreen });
    return null;
  }
  return act(async () => root.render(createElement(Thread)));
};

describe("a thread's Reply detail on the phone", () => {
  it("draws Low until the computer answers, then its default, and changes with the choice", async () => {
    const { state, transport } = host();
    const answered = Promise.withResolvers<Response>();
    transport.authenticatedFetch.mockReturnValueOnce(answered.promise);
    await open(transport);
    expect(shown).toMatchObject({ level: "low", defaultLevel: undefined });
    await act(async () => answered.resolve(Response.json({ defaultLevel: "medium", threads: [] })));
    expect(shown).toMatchObject({ level: "medium", own: undefined, defaultLevel: "medium" });

    await act(async () => expect(await shown.choose("answers")).toBe(true));
    expect(shown).toMatchObject({ level: "answers", own: "answers" });
    expect(state.settings.threadReplyDetail).toEqual([
      { mode: "code", threadId, level: "answers" },
    ]);

    await act(async () => expect(await shown.choose(undefined)).toBe(true));
    expect(shown).toMatchObject({ level: "medium", own: undefined });
  });

  it("goes back to what the computer has when it refuses the choice", async () => {
    const { state, transport } = host();
    await open(transport);
    state.refuses = true;
    await act(async () => expect(await shown.choose("high")).toBe(false));
    expect(shown).toMatchObject({ level: "medium", own: undefined });
  });
});
