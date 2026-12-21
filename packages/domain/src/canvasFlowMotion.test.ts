import { describe, expect, it } from "vitest";
import {
  canvasEntranceCaption,
  canvasEntranceStyles,
  canvasEntranceWrap,
  canvasFlowScreenEntrances,
  designFrameEntranceLinks,
  designFrameEntrances,
} from "./canvasFlowMotion";
import { canvasFlowEdgeCaption, canvasFlowTransitionName } from "./canvasFlowLayout";

describe("flow transitions' motion", () => {
  it("knows each motion a transition moves into a screen with, once, in edge order", () => {
    const entrances = canvasFlowScreenEntrances([
      { toScreenId: "cart" },
      { toScreenId: "cart", transition: "push" },
      { toScreenId: "cart", transition: "fade" },
      { toScreenId: "cart", transition: "push" },
      { toScreenId: "done", transition: "fade" },
    ]);
    expect([...entrances]).toEqual([
      ["cart", ["push", "fade"]],
      ["done", ["fade"]],
    ]);
  });

  it("knows each motion a link moves into a frame with, in frame order", () => {
    const entrances = designFrameEntrances([
      {
        frameId: "home",
        html: '<a data-octant-id="buy" href="#cart" data-octant-transition="push">Buy</a><a data-octant-id="help" href="#help">Help</a>',
      },
      {
        frameId: "cart",
        html: '<a data-octant-id="back" href="#home" data-octant-transition="fade">Back</a><a data-octant-id="again" href="#cart" data-octant-transition="fade">Again</a>',
      },
      // A motion Octant does not draw, and a frame the design does not hold,
      // enter nothing.
      {
        frameId: "help",
        html: '<a data-octant-id="spin" href="#home" data-octant-transition="spin">Spin</a><a data-octant-id="gone" href="#gone" data-octant-transition="push">Gone</a>',
      },
    ]);
    expect([...entrances]).toEqual([
      ["cart", ["push", "fade"]],
      ["home", ["fade"]],
    ]);
    expect(canvasEntranceCaption(["push"])).toBe("Push in");
    expect(canvasEntranceCaption(["push", "fade"])).toBe("Push or fade in");
    expect(canvasEntranceCaption([])).toBeUndefined();
  });

  it("moves each link the way it was set, so two links into one frame can move differently", () => {
    const frames = [
      {
        frameId: "home",
        html: `<a data-octant-id="buy" href="#cart" data-octant-transition="push">Buy</a><a data-octant-id="peek" title="a > b" data-octant-transition='fade' href='#cart'>Peek</a><a data-octant-id="plain" href="#cart">Plain</a>`,
      },
      { frameId: "cart", html: "<h1>Cart</h1>" },
    ];
    const entrances = designFrameEntrances(frames);
    const home = designFrameEntranceLinks(frames[0]!.html, entrances);
    expect(home).toContain('href="#cart~push"');
    expect(home).toContain("href='#cart~fade'");
    // A link without motion still names the frame, and so cuts.
    expect(home).toContain('data-octant-id="plain" href="#cart"');
    // The frame holds one wrapper per motion, the first outermost, each
    // holding the whole content.
    expect(canvasEntranceWrap("cart", entrances.get("cart"), "<h1>Cart</h1>")).toBe(
      '<div class="octant-entrance" id="cart~push"><div class="octant-entrance" id="cart~fade"><h1>Cart</h1></div></div>',
    );
    expect(canvasEntranceWrap("home", entrances.get("home"), "<p>Home</p>")).toBe("<p>Home</p>");
    const styles = canvasEntranceStyles(".octant-frame", entrances);
    expect(styles).toContain('.octant-entrance[id="cart~push"]:target{animation:oct-enter-push');
    expect(styles).toContain('.octant-entrance[id="cart~fade"]:target{animation:oct-enter-fade');
    // A link whose frame has no wrapper for its motion is left to cut.
    expect(
      designFrameEntranceLinks(
        '<a href="#cart" data-octant-transition="push">Buy</a>',
        new Map([["cart", ["fade"]]] as const),
      ),
    ).toBe('<a href="#cart" data-octant-transition="push">Buy</a>');
  });

  it("writes no rules for a page without motion, and guards every entrance by Reduce motion", () => {
    expect(canvasEntranceStyles(".octant-frame", new Map())).toBe("");
    const styles = canvasEntranceStyles(
      ".octant-frame",
      new Map([
        ["cart", ["push"]],
        ['x"]{}body{', ["fade"]],
      ] as const),
    );
    expect(styles).toContain("@media (prefers-reduced-motion: no-preference){");
    expect(styles).toContain(
      ':root:not([data-octant-reduced-motion="true"]) .octant-entrance[id="cart~push"]:target{animation:oct-enter-push',
    );
    expect(styles).toContain("@keyframes oct-enter-push");
    // A pushed frame clips across the page, so it never widens what scrolls.
    expect(styles).toContain("body{overflow-x:clip}");
    // An id that could end its selector is never written.
    expect(styles).not.toContain('x"]');
    expect(styles).not.toContain("{}body{");
    expect(canvasEntranceWrap('x"]{}body{', ["fade"], "<p>x</p>")).toBe("<p>x</p>");
  });

  it("clips a flow site's own section for a push, and nothing for a fade", () => {
    expect(
      canvasEntranceStyles(".oct-flow-screen", new Map([["s2", ["push"]]] as const)),
    ).toContain(".oct-flow-site{overflow-x:clip}");
    const fade = canvasEntranceStyles(".oct-flow-screen", new Map([["s2", ["fade"]]] as const));
    expect(fade).toContain('.octant-entrance[id="s2~fade"]:target{animation:oct-enter-fade');
    expect(fade).not.toContain("overflow-x");
  });

  it("names a transition on its edge after the edge's label", () => {
    expect(canvasFlowTransitionName("push")).toBe("Push");
    expect(canvasFlowEdgeCaption({ label: "Pay", transition: "fade" })).toBe("Pay · Fade");
    expect(canvasFlowEdgeCaption({ transition: "push" })).toBe("Push");
    expect(canvasFlowEdgeCaption({ label: "Pay" })).toBe("Pay");
    expect(canvasFlowEdgeCaption({})).toBeUndefined();
  });
});
