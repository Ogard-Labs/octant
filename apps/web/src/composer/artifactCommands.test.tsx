import { renderHook } from "@testing-library/react";
import {
  composerTextWasTyped,
  forgetTypedComposerText,
  noteTypedComposerText,
} from "@octant/client-runtime/typed-composer-text";
import { decodeProjectId, decodeWorkThreadId } from "@octant/contracts";
import { decodeCanvasId } from "@octant/contracts/canvas";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ComposerArtifactHostContext,
  useArtifactCommandRequest,
  useArtifactCommandStep,
  useComposerArtifactCommands,
  type ComposerArtifactHost,
} from "./artifactCommands";

const thread = {
  mode: "work" as const,
  threadId: decodeWorkThreadId("33333333-3333-4333-8333-333333333333"),
  projectId: decodeProjectId("77777777-7777-4777-8777-777777777777"),
};
const scope = "work:33333333-3333-4333-8333-333333333333";
const boardReview = {
  canvasId: decodeCanvasId("55555555-5555-4555-8555-555555555555"),
  title: "Board review",
};

function withHost(host: ComposerArtifactHost | undefined) {
  return ({ children }: { readonly children: ReactNode }) => (
    <ComposerArtifactHostContext value={host}>{children}</ComposerArtifactHostContext>
  );
}

function hostWith(newest: ComposerArtifactHost["newest"]) {
  return { newest: vi.fn(newest), open: vi.fn<ComposerArtifactHost["open"]>() };
}

afterEach(() => forgetTypedComposerText());

describe("Octant's artifact commands in a composer", () => {
  it("offers /doc, /sheet, /deck and /design only where the shell lends a host", () => {
    const without = renderHook(() => useComposerArtifactCommands(), {
      wrapper: withHost(undefined),
    });
    expect(without.result.current).toEqual([]);
    const host = hostWith(async () => undefined);
    const offered = renderHook(() => useComposerArtifactCommands(), { wrapper: withHost(host) });
    expect(offered.result.current.map((command) => command.title)).toEqual([
      "/doc",
      "/sheet",
      "/deck",
      "/design",
    ]);
    expect(offered.result.current[2]).toMatchObject({
      group: "Artifacts",
      action: { kind: "address", reference: "/deck " },
    });
  });

  it("opens the thread's newest deck beside the conversation and sends nothing", async () => {
    const host = hostWith(async () => boardReview);
    const { result } = renderHook(() => useArtifactCommandStep(thread, scope), {
      wrapper: withHost(host),
    });
    expect(await result.current("/deck")).toEqual({ kind: "opened" });
    expect(host.newest).toHaveBeenCalledWith(thread, "deck");
    expect(host.open).toHaveBeenCalledWith(thread, boardReview);
  });

  it("asks the agent for one when the thread has none, or when words follow", async () => {
    const host = hostWith(async () => undefined);
    const { result } = renderHook(() => useArtifactCommandStep(thread, scope), {
      wrapper: withHost(host),
    });
    expect(await result.current("/sheet")).toEqual({
      kind: "send",
      text: "Make a sheet in a new Canvas.",
    });
    expect(await result.current("/deck launch review for the board")).toEqual({
      kind: "send",
      text: "Make a slide deck in a new Canvas: launch review for the board",
    });
    // Words after the command always ask; the thread is read only for a bare one.
    expect(host.newest).toHaveBeenCalledTimes(1);
    expect(host.open).not.toHaveBeenCalled();
  });

  it("asks the agent when the host cannot answer", async () => {
    const host = hostWith(async () => {
      throw new Error("offline");
    });
    const { result } = renderHook(() => useArtifactCommandStep(thread, scope), {
      wrapper: withHost(host),
    });
    expect(await result.current("/design")).toEqual({
      kind: "send",
      text: "Make a design in a new Canvas.",
    });
  });

  it("sends any other draft, and every draft without a host, as written", async () => {
    const host = hostWith(async () => boardReview);
    const step = renderHook(() => useArtifactCommandStep(thread, scope), {
      wrapper: withHost(host),
    });
    expect(await step.result.current("/review the deck")).toEqual({
      kind: "send",
      text: "/review the deck",
    });
    const bare = renderHook(() => useArtifactCommandStep(thread, scope), {
      wrapper: withHost(undefined),
    });
    expect(await bare.result.current("/deck")).toEqual({ kind: "send", text: "/deck" });
    expect(host.newest).not.toHaveBeenCalled();
  });

  it("carries the person's claim to have typed the command over to the request", () => {
    const host = hostWith(async () => undefined);
    const { result } = renderHook(() => useArtifactCommandRequest(scope), {
      wrapper: withHost(host),
    });
    noteTypedComposerText(scope, "/doc meeting notes");
    expect(result.current("/doc meeting notes")).toBe(
      "Make a document in a new Canvas: meeting notes",
    );
    expect(composerTextWasTyped(scope, "Make a document in a new Canvas: meeting notes")).toBe(
      true,
    );

    // A draft a button wrote claims nothing, and its request claims nothing either.
    forgetTypedComposerText(scope);
    expect(result.current("/doc agenda")).toBe("Make a document in a new Canvas: agenda");
    expect(composerTextWasTyped(scope, "Make a document in a new Canvas: agenda")).toBe(false);
  });
});
