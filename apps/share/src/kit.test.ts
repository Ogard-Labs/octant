import { describe, expect, test } from "bun:test";
import { loadShareKit, shareRunBlocker } from "./kit.ts";

describe("the share service's library kit", () => {
  test("writes nothing for a design that names no library", () => {
    expect(loadShareKit(undefined, () => undefined)).toEqual({
      status: "ready",
      scripts: [],
      styles: [],
    });
  });

  test("writes reveal.js from this service's install, with its stylesheet", () => {
    const loaded = loadShareKit(["reveal"]);
    if (loaded.status !== "ready") throw new Error(`${loaded.library}: ${loaded.reason}`);
    expect(loaded.scripts).toHaveLength(1);
    expect(loaded.scripts[0]).toContain("reveal.js 6.0.2, from Octant's library kit");
    // Its file bundles fitty, whose licence the kit keeps rather than reads.
    expect(loaded.scripts[0]).toContain("fitty (MIT, bundled in reveal.js):");
    expect(loaded.scripts[0]).toContain("Rik Schennink");
    expect(loaded.styles).toHaveLength(1);
    expect(loaded.styles[0]).toContain(".reveal-viewport{");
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
    // JSX that came with the plain script the host made of it runs.
    expect(
      shareRunBlocker({
        frames: [
          {
            html: '<script type="text/jsx">render(<p />);</script>',
            runningHtml: '<script>render(React.createElement("p"));</script>',
          },
        ],
      }),
    ).toBeUndefined();
    expect(shareRunBlocker({ frames: [{ html: "<script>go();</script>" }] })).toBeUndefined();
  });
});
