import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { modelFetch } from "./modelFetch";

let server: Server | undefined;

afterEach(async () => {
  vi.unstubAllGlobals();
  const running = server;
  server = undefined;
  if (running === undefined) return;
  running.closeAllConnections();
  await new Promise((resolve) => running.close(resolve));
});

async function serving(answer: string): Promise<string> {
  const running = createServer((_request, response) => response.end(answer));
  server = running;
  await new Promise<void>((resolve) => running.listen(0, "127.0.0.1", resolve));
  const address = running.address();
  if (address === null || typeof address === "string") throw new Error("No port was given.");
  return `http://127.0.0.1:${address.port}/`;
}

describe("modelFetch", () => {
  it("reads an answer from a real server", async () => {
    const response = await modelFetch(await serving("ready"), { redirect: "manual" });

    await expect(response.text()).resolves.toBe("ready");
  });

  it("turns off the runtime's own limits on a silent response", async () => {
    const sent: object[] = [];
    const symbol = Symbol.for("undici.globalDispatcher.1");
    const runtime: unknown = Reflect.get(globalThis, symbol);
    const url = await serving("ready");
    Reflect.set(globalThis, symbol, {
      dispatch: (options: object, handler: unknown) => {
        sent.push(options);
        return (runtime as { dispatch(options: object, handler: unknown): boolean }).dispatch(
          options,
          handler,
        );
      },
    });
    try {
      await (await modelFetch(url)).text();
    } finally {
      Reflect.set(globalThis, symbol, runtime);
    }

    expect(sent).toEqual([expect.objectContaining({ headersTimeout: 0, bodyTimeout: 0 })]);
  });

  it("asks for the same where the runtime has an option of its own for it", async () => {
    const fetch = vi.fn(async (_input: unknown, _init?: RequestInit) => new Response());
    vi.stubGlobal("fetch", fetch);

    await modelFetch("http://127.0.0.1:1/", { method: "POST" });

    expect(fetch).toHaveBeenCalledWith(
      "http://127.0.0.1:1/",
      expect.objectContaining({ method: "POST", timeout: false }),
    );
  });
});
