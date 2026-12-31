import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { liesUnderHome, readContentColumns } from "../theme/appBackdropColumn";
import { HomeColumns } from "./HomeColumns";
import { watchHomeGround } from "./homeGround";

function Home(props: {
  readonly quiet: boolean;
  readonly side: boolean;
  readonly landscape?: boolean;
}) {
  return (
    <div className="shell-frame">
      {props.landscape ? (
        <div className="scenery scenery--home" hidden />
      ) : (
        <div className="app-backdrop" data-placement="welcome">
          <canvas />
        </div>
      )}
      <div className="home-page">
        <HomeColumns
          empty={
            <div className="surface-empty">
              <p>Nothing new right now</p>
            </div>
          }
          main={[]}
          side={props.side ? [<section key="limits">Plan limits</section>] : []}
          watchGround={props.quiet ? watchHomeGround : undefined}
        />
      </div>
    </div>
  );
}

const box = (left: number, top: number, width: number, height: number) =>
  new DOMRect(left, top, width, height);

/** Boxes for the page's parts: jsdom lays nothing out. */
function layOut() {
  return vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
    this: Element,
  ) {
    if (this.matches(".app-backdrop, canvas")) return box(280, 0, 1160, 900);
    // The columns fill the page, however little stands in them.
    if (this.matches(".home-columns")) return box(480, 160, 760, 740);
    if (this.matches(".home-columns > :not(.surface-empty)")) return box(480, 160, 760, 200);
    if (this.matches(".surface-empty")) return box(480, 160, 760, 280);
    if (this.matches(".surface-empty > p")) return box(760, 400, 200, 40);
    if (this.matches(".home-page")) return box(280, 40, 1160, 860);
    return box(0, 0, 0, 0);
  });
}

describe("the background behind a quiet Home", () => {
  it("is told where the page's words are, and lets go of them when the page has work to list", () => {
    const rects = layOut();
    try {
      const { container, rerender } = render(<Home quiet side />);
      const ground = container.querySelector<HTMLElement>(".app-backdrop")!;
      const at = (name: string) => ground.style.getPropertyValue(`--oct-home-${name}`);
      expect(ground.dataset["over"]).toBe("home");
      // 24px clear of the words at each side, and to the foot of the last section.
      expect([at("left"), at("right"), at("end")]).toEqual(["176px", "984px", "360px"]);
      expect(at("note-x")).toBe("");

      rerender(<Home quiet side={false} />);
      expect(ground.dataset["over"]).toBe("home-note");
      expect([at("note-x"), at("note-y"), at("note-w"), at("note-h")]).toEqual([
        "580px",
        "420px",
        "100px",
        "20px",
      ]);

      rerender(<Home quiet={false} side />);
      expect(ground.dataset["over"]).toBeUndefined();
      expect(at("left") + at("note-x")).toBe("");
    } finally {
      rects.mockRestore();
    }
  });

  it("is a landscape under the page's last words, and none while the page has work to list", () => {
    const rects = layOut();
    try {
      const { container, rerender, unmount } = render(<Home landscape quiet side />);
      const picture = container.querySelector<HTMLElement>(".scenery--home")!;
      const end = () => picture.style.getPropertyValue("--oct-home-end");
      expect([picture.hidden, end()]).toEqual([false, "320px"]);

      // An empty Home's last words are the sentence in its middle.
      rerender(<Home landscape quiet side={false} />);
      expect([picture.hidden, end()]).toEqual([false, "400px"]);

      rerender(<Home landscape quiet={false} side />);
      expect(picture.hidden).toBe(true);
      rerender(<Home landscape quiet side />);
      expect(picture.hidden).toBe(false);
      unmount();
      expect(picture.hidden).toBe(true);
    } finally {
      rects.mockRestore();
    }
  });

  it("follows the parts of the page as they grow, and the background's own edge, which Glass moves", () => {
    const watched = new Set<Element>();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe(element: Element) {
          watched.add(element);
        }
        unobserve(element: Element) {
          watched.delete(element);
        }
        disconnect() {
          watched.clear();
        }
      },
    );
    try {
      const { container, unmount } = render(<Home quiet side />);
      expect(watched.has(container.querySelector(".app-backdrop")!)).toBe(true);
      // A part that grows does not change the columns' own size.
      expect(watched.has(container.querySelector(".home-columns > *")!)).toBe(true);
      unmount();
      expect(watched.size).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("dims no column down a page that has no box in its middle", () => {
    const { container, rerender } = render(<Home quiet side />);
    const canvas = container.querySelector("canvas")!;
    expect(liesUnderHome(canvas)).toBe(true);
    expect(readContentColumns(canvas, 1160)).toEqual([]);

    rerender(<Home quiet={false} side />);
    expect(liesUnderHome(canvas)).toBe(false);
    expect(readContentColumns(canvas, 1160)).not.toEqual([]);
  });
});
