import { describe, expect, it } from "vitest";
import {
  WINDOW_START_REFUSED,
  createWindowStartupGate,
  refusesHeldRendererRequest,
} from "./windowStartupGate";

describe("window startup gate", () => {
  it("answers a held window only once its authority is registered, with the host address", async () => {
    const gate = createWindowStartupGate();
    gate.hold(7);
    let answered = false;
    const answer = gate
      .answer(7, () => {
        throw new Error("a held window is not asked about its registration");
      })
      .then((value) => {
        answered = true;
        return value;
      });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(answered).toBe(false);

    gate.release(7, "http://127.0.0.1:13773/");
    await expect(answer).resolves.toEqual({ serverUrl: "http://127.0.0.1:13773/" });
    expect(gate.holds(7)).toBe(false);
  });

  it("refuses a held window whose host never starts, also when it asks afterwards", async () => {
    const gate = createWindowStartupGate();
    gate.hold(7);
    const early = gate.answer(7, () => undefined);
    gate.refuse(7);
    await expect(early).rejects.toThrow(WINDOW_START_REFUSED);
    // Released from the hold, the window now answers only by its registration,
    // which a refused window never has.
    await expect(
      gate.answer(7, () => {
        throw new Error("no registered window");
      }),
    ).rejects.toThrow(WINDOW_START_REFUSED);
  });

  it("answers a window registered before it loaded without naming an address", async () => {
    const gate = createWindowStartupGate();
    await expect(gate.answer(9, () => undefined)).resolves.toEqual({});
  });

  it("answers a launch window whose opening ended without reporting a failed start", async () => {
    // A launch window closed, or whose page was killed, while its host starts
    // ends quietly. A rejected answer would be logged by Electron as "Octant
    // could not start." although nothing failed.
    const gate = createWindowStartupGate();
    gate.hold(7);
    const answer = gate.answer(7, () => undefined);
    gate.end(7);
    await expect(answer).resolves.toBeNull();
    expect(gate.holds(7)).toBe(false);
  });

  it("cancels every network request a held renderer starts, except its own development page", () => {
    const gate = createWindowStartupGate();
    gate.hold(7);
    const refuses = (url: string, developmentOrigin?: string, webContentsId = 7) =>
      refusesHeldRendererRequest({
        gate,
        webContentsId,
        url,
        ...(developmentOrigin === undefined ? {} : { developmentOrigin }),
      });

    expect(refuses("http://127.0.0.1:13773/api/shell/bootstrap")).toBe(true);
    expect(refuses("ws://127.0.0.1:13773/ws")).toBe(true);
    expect(refuses("https://example.com/")).toBe(true);
    expect(refuses("not a url")).toBe(true);
    expect(refuses("wss://127.0.0.1:13773/ws")).toBe(true);
    expect(refuses("file:///Applications/Octant.app/index.html")).toBe(false);
    expect(refuses("data:text/plain,a")).toBe(false);
    expect(refuses("http://localhost:5173/src/main.tsx", "http://localhost:5173")).toBe(false);
    expect(refuses("ws://localhost:5173/", "http://localhost:5173")).toBe(false);
    expect(refuses("http://127.0.0.1:13773/api/shell", "http://localhost:5173")).toBe(true);
    expect(refuses("http://127.0.0.1:13773/api/shell", undefined, 8)).toBe(false);

    gate.release(7, "http://127.0.0.1:13773/");
    expect(refuses("http://127.0.0.1:13773/api/shell/bootstrap")).toBe(false);
  });
});

it("does not give a replacement the old window's startup answer or a development origin exemption", async () => {
  const gate = createWindowStartupGate();
  gate.hold(9);
  expect(
    refusesHeldRendererRequest({
      gate,
      webContentsId: 9,
      url: "http://127.0.0.1:13774/api/shell/bootstrap",
    }),
  ).toBe(true);
  const old = gate.answer(9, () => undefined);
  gate.end(9);
  await expect(old).resolves.toBeNull();
  await expect(
    gate.answer(10, () => {
      throw new Error("not registered");
    }),
  ).rejects.toThrow(WINDOW_START_REFUSED);
  await expect(gate.answer(10, () => undefined)).resolves.toEqual({});
});
