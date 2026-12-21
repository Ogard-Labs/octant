import { describe, expect, test } from "bun:test";
import { loadShareKit, shareRunBlocker } from "./kit.ts";

describe("the share service's library kit", () => {
  test("writes nothing for a design that names no library", () => {
    expect(loadShareKit(undefined, () => undefined)).toEqual({ status: "ready", scripts: [] });
  });

  test("refuses a library this service does not hold, rather than drawing the page without it", () => {
    expect(loadShareKit(["d3"], () => undefined)).toEqual({
      status: "refused",
      library: "D3",
      reason: "D3 is not installed on this service.",
    });
  });

  test("refuses a library whose bytes differ from its pin", () => {
    const loaded = loadShareKit(["anime"], () =>
      new TextEncoder().encode("globalThis.anime = {};"),
    );
    expect(loaded).toEqual({
      status: "refused",
      library: "anime.js",
      reason: "anime.js on this service is not the version Octant admits (5.1.0).",
    });
  });

  test("names what keeps a running design from running here", () => {
    expect(
      shareRunBlocker({
        data: [{ name: "sales" }],
        frames: [{ html: "<p>0</p>" }],
      }),
    ).toEqual({ kind: "data" });
    expect(
      shareRunBlocker({
        frames: [{ html: '<script type="text/jsx">render(<p />);</script>' }],
      }),
    ).toEqual({ kind: "jsx" });
    expect(shareRunBlocker({ frames: [{ html: "<script>go();</script>" }] })).toBeUndefined();
  });
});
