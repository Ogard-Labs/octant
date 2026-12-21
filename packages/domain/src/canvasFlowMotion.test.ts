import { describe, expect, it } from "vitest";
import {
  canvasEntranceStyles,
  canvasFlowScreenEntrances,
  designFrameEntrances,
} from "./canvasFlowMotion";
import { canvasFlowEdgeCaption, canvasFlowTransitionName } from "./canvasFlowLayout";

describe("flow transitions' motion", () => {
  it("enters a screen the way the first transition with motion into it moves", () => {
    const entrances = canvasFlowScreenEntrances([
      { toScreenId: "cart" },
      { toScreenId: "cart", transition: "push" },
      { toScreenId: "cart", transition: "fade" },
      { toScreenId: "done", transition: "fade" },
    ]);
    expect([...entrances]).toEqual([
      ["cart", "push"],
      ["done", "fade"],
    ]);
  });

  it("enters a frame the way the first link to it with motion moves, in frame order", () => {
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
      ["cart", "push"],
      ["home", "fade"],
    ]);
  });

  it("writes no rules for a page without motion, and guards every entrance by Reduce motion", () => {
    expect(canvasEntranceStyles(".octant-frame", new Map())).toBe("");
    const styles = canvasEntranceStyles(
      ".octant-frame",
      new Map([
        ["cart", "push"],
        ['x"]{}body{', "fade"],
      ] as const),
    );
    expect(styles).toContain("@media (prefers-reduced-motion: no-preference){");
    expect(styles).toContain(
      ':root:not([data-octant-reduced-motion="true"]) .octant-frame[id="cart"]:target{animation:oct-enter-push',
    );
    expect(styles).toContain("@keyframes oct-enter-push");
    // A pushed frame clips across the page, so it never widens what scrolls.
    expect(styles).toContain("body{overflow-x:clip}");
    // An id that could end its selector is never written.
    expect(styles).not.toContain('x"]');
    expect(styles).not.toContain("{}body{");
  });

  it("clips a flow site's own section for a push, and nothing for a fade", () => {
    expect(canvasEntranceStyles(".oct-flow-screen", new Map([["s2", "push"]] as const))).toContain(
      ".oct-flow-site{overflow-x:clip}",
    );
    const fade = canvasEntranceStyles(".oct-flow-screen", new Map([["s2", "fade"]] as const));
    expect(fade).toContain('.oct-flow-screen[id="s2"]:target{animation:oct-enter-fade');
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
