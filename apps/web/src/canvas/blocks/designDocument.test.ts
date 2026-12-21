import { CANVAS_SCHEMA_VERSION, decodeCanvasBlock } from "@octant/contracts/canvas";
import { describe, expect, it } from "vitest";
import { designDocument } from "./designDocument";

function design() {
  const block = decodeCanvasBlock({
    blockId: "shop",
    schemaVersion: CANVAS_SCHEMA_VERSION,
    kind: "design",
    title: "Shop",
    size: "phone",
    frames: [
      {
        frameId: "home",
        title: "Home",
        html: '<a data-octant-id="buy" href="#cart" data-octant-transition="push">Buy</a><a data-octant-id="peek" href="#cart" data-octant-transition="fade">Peek</a><a data-octant-id="plain" href="#cart">Plain</a>',
      },
      { frameId: "cart", title: "Cart", html: '<h1 data-octant-id="title">Cart</h1>' },
    ],
  });
  if (block.kind !== "design") throw new Error("Expected a design block.");
  return block;
}

describe("a design's page in Play", () => {
  it("moves each link into a frame the way that link was set, and a plain link cuts", () => {
    const page = designDocument(design());
    expect(page).toContain('href="about:srcdoc#cart~push"');
    expect(page).toContain('href="about:srcdoc#cart~fade"');
    expect(page).toContain('data-octant-id="plain" href="about:srcdoc#cart"');
    // The frame is shown for either address, and only the wrapper the link
    // named moves in.
    expect(page).toContain(
      '<div class="octant-frame" id="cart"><div class="octant-entrance" id="cart~push"><div class="octant-entrance" id="cart~fade"><h1',
    );
    expect(page).toContain('.octant-entrance[id="cart~push"]:target{animation:oct-enter-push');
    expect(page).toContain('.octant-entrance[id="cart~fade"]:target{animation:oct-enter-fade');
  });

  it("leaves every link naming its frame under Reduce motion, so each move is a cut", () => {
    const page = designDocument(design(), { reducedMotion: true });
    expect(page).not.toContain("~push");
    expect(page).not.toContain("octant-entrance");
    expect(page).toContain('data-octant-id="buy" href="about:srcdoc#cart"');
  });
});
