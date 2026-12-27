// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { MobileAttachmentHold, MobileRemoteTransport } from "@octant/client-runtime";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createSelectedThreadGuard } from "./selectedThreadGuard";
import { useThreadAttachments } from "./useThreadAttachments";

const hold = vi.hoisted(() => vi.fn<() => Promise<MobileAttachmentHold>>());

vi.mock("@octant/client-runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@octant/client-runtime")>()),
  holdMobileThreadAttachment: hold,
}));
vi.mock("./pickAttachment", () => ({
  discardPickedCopy: vi.fn(),
  pasteClipboardImage: vi.fn(),
  pickAttachment: vi.fn(),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const transport: MobileRemoteTransport = { hostId: "host", authenticatedFetch: vi.fn() };
const setError = vi.fn<(message: string | undefined) => void>();
const ui = { setBusy: () => undefined, setError, setLoadError: () => undefined };
const AGAIN_MS = 5_000;

/** A composer holding one file that waited on the phone, now that its computer is back. */
async function waitingFile() {
  const guard = createSelectedThreadGuard();
  guard.select("host:chat-1");
  const latest: { current: ReturnType<typeof useThreadAttachments> | undefined } = {
    current: undefined,
  };
  const target = { identity: "host:chat-1", hostId: "host", threadId: "chat-1", mode: "chat" };
  function Harness() {
    latest.current = useThreadAttachments("chat", {
      transport,
      target: target as Parameters<typeof useThreadAttachments>[1]["target"],
      guard,
      ui,
      gate: { allowProductMutations: true, message: "" },
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Harness)));
  await act(async () =>
    latest.current?.receiveStaged([
      {
        id: "one",
        displayName: "Plan.png",
        mediaType: "image/png",
        copy: { bytes: new Uint8Array([1]) },
        onPhone: "waits",
      },
    ]),
  );
  return {
    state: () => latest.current?.pending.map((file) => file.onPhone ?? "on the computer"),
    later: () => act(async () => vi.advanceTimersByTimeAsync(AGAIN_MS)),
    close: () => act(async () => root.unmount()),
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  hold.mockReset();
  setError.mockReset();
});
afterEach(() => vi.useRealTimers());

it("keeps trying while the computer cannot be reached, then uploads", async () => {
  hold.mockResolvedValue({ status: "unreachable" });
  const file = await waitingFile();
  for (let i = 0; i < 5; i += 1) await file.later();
  expect(file.state()).toEqual(["waits"]);

  hold.mockResolvedValue({ status: "held" });
  await file.later();
  expect(file.state()).toEqual(["on the computer"]);
  await file.close();
});

it("lets the message settle a file whose answer stays unclear", async () => {
  hold.mockResolvedValue({ status: "unclear" });
  const file = await waitingFile();
  await file.later();
  expect(file.state()).toEqual(["waits"]);
  await file.later();
  expect(file.state()).toEqual(["on the computer"]);
  expect(hold).toHaveBeenCalledTimes(3);
  await file.close();
});

it("stops at a refusal and says why", async () => {
  hold.mockResolvedValue({ status: "refused", message: "That type is not taken." });
  const file = await waitingFile();
  await file.later();
  expect(file.state()).toEqual(["refused"]);
  expect(hold).toHaveBeenCalledTimes(1);
  expect(setError).toHaveBeenLastCalledWith("Plan.png: That type is not taken. Remove it to send.");
  await file.close();
});
