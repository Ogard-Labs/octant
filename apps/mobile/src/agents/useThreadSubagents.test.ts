// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { useThreadSubagents, type ThreadSubagents } from "./useThreadSubagents";

vi.mock("react-native", () => vi.importActual("react-native-web"));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const threadId = "00000000-0000-4000-8000-000000000020";
let root: Root | undefined;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  act(() => root?.unmount());
  vi.useRealTimers();
});

/** Reads one Chat thread's subagents from a computer that answers with `answer`. */
async function read(answer: () => Promise<Response>) {
  const seen: { current?: ThreadSubagents } = {};
  const computer = { answer };
  const transport: MobileRemoteTransport = {
    hostId: "host-1",
    authenticatedFetch: () => computer.answer(),
  };
  const Reader = (props: { readonly threadId: string }) => {
    seen.current = useThreadSubagents({
      transport,
      threadId: props.threadId,
      mode: "chat",
      turnLive: false,
    });
    return null;
  };
  root = createRoot(document.createElement("div"));
  const show = (id: string) =>
    act(async () => root?.render(createElement(Reader, { threadId: id })));
  await show(threadId);
  const now = () => {
    if (seen.current === undefined) throw new Error("Expected the subagents.");
    return seen.current;
  };
  return { computer, now, show };
}

const never = () => new Promise<Response>(() => undefined);
const failing = async () => new Response(null, { status: 503 });
const empty = async () => Response.json({ entries: [] });

describe("reading a thread's subagents", () => {
  it("tells an empty answer apart from no answer yet and from a failed read", async () => {
    const { computer, now, show } = await read(never);
    expect(now().unanswered).toBe("reading");
    const waiting = now().subagents;

    // The next read is due and this one never answered.
    computer.answer = failing;
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(now().unanswered).toBe("failed");

    computer.answer = empty;
    await act(async () => now().refresh());
    expect(now().unanswered).toBeUndefined();
    expect(now().subagents).toEqual([]);
    // What follows the list alone hears of the first answer too.
    expect(now().subagents).not.toBe(waiting);

    computer.answer = failing;
    await act(async () => now().refresh());
    expect(now().unanswered).toBeUndefined();

    computer.answer = never;
    await show("00000000-0000-4000-8000-000000000021");
    expect(now().unanswered).toBe("reading");
  });

  it("counts a refusal as an answer", async () => {
    const { now } = await read(async () => new Response(null, { status: 403 }));
    expect(now()).toMatchObject({ refused: true, unanswered: undefined, subagents: [] });
  });
});
