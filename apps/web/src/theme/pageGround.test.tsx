import { act, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pageGround } from "./pageGround";

/** Where each part stands, in the window's pixels: jsdom lays nothing out. */
const at = (left: number, top: number, right: number, bottom: number): string =>
  [left, top, right, bottom].join(" ");

function Box(props: {
  readonly at: string;
  readonly className?: string;
  readonly children?: ReactNode;
  readonly holds?: number;
}) {
  return (
    <div className={props.className} data-at={props.at} data-holds-height={props.holds}>
      {props.children}
    </div>
  );
}

function Window(props: { readonly children: ReactNode; readonly everything?: boolean }) {
  return (
    <div className={`shell-frame${props.everything === false ? "" : " shell--app-backdrop"}`}>
      <Box at={at(0, 0, 1600, 1000)} className="app-backdrop" />
      <Box at={at(300, 0, 1600, 1000)} className="workspace-layer">
        {props.children}
      </Box>
    </div>
  );
}

/** A page's scroller and the column its words stand in. */
function Page(props: {
  readonly column?: string;
  readonly beside?: ReactNode;
  readonly children: ReactNode;
  readonly holds?: number;
}) {
  return (
    <Box
      at={at(300, 40, 1600, 1000)}
      {...(props.holds === undefined ? {} : { holds: props.holds })}
    >
      {props.beside}
      <div data-at={props.column ?? at(300, 40, 1600, 1000)} ref={pageGround}>
        {props.children}
      </div>
    </Box>
  );
}

const rows = (
  <>
    <p data-at={at(320, 80, 700, 100)}>Run the tests every weekday</p>
    {/* A box that fills the page says nothing by itself. */}
    <Box at={at(320, 40, 1580, 1000)}>
      <span data-at={at(320, 280, 700, 300)}>Fix the flaky search test</span>
    </Box>
  </>
);

const stage = () => document.querySelector<HTMLElement>(".workspace-layer")!;
const open = (element = stage()) => element.dataset["groundOpen"] === "true";
const edges = (element = stage()) =>
  Object.fromEntries(
    ["left", "right", "top", "end", "foot"].map((edge) => [
      edge,
      Number.parseInt(element.style.getPropertyValue(`--oct-words-${edge}`), 10),
    ]),
  );
/** Lets the frame that measures the page come and go. */
const frame = () => act(() => new Promise((resolve) => requestAnimationFrame(resolve)));

describe("the sheet a page is read on", () => {
  beforeEach(() => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      const [left = 0, top = 0, right = 0, bottom = 0] = (this.getAttribute("data-at") ?? "")
        .split(" ")
        .map(Number);
      return new DOMRect(left, top, right - left, bottom - top);
    });
    const height = (element: Element) => element.getBoundingClientRect().height;
    for (const [name, read] of [
      ["clientHeight", height],
      [
        "scrollHeight",
        (element: Element) => Number(element.getAttribute("data-holds-height") ?? height(element)),
      ],
    ] as const)
      Object.defineProperty(HTMLElement.prototype, name, {
        configurable: true,
        get(this: HTMLElement) {
          return read(this);
        },
      });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    for (const name of ["clientHeight", "scrollHeight"])
      Reflect.deleteProperty(HTMLElement.prototype, name);
  });

  it("ends a little under the last words of a short page, and is as wide as its column", () => {
    render(
      <Window>
        <Page>{rows}</Page>
      </Window>,
    );
    expect(edges()).toEqual({ left: 0, right: 1300, top: 0, end: 324, foot: 0 });
    // The ground lays the piece under the rail, measured from the window's own corner.
    const ground = document.querySelector<HTMLElement>(".app-backdrop")!;
    expect(edges(ground)).toMatchObject({ left: 300, right: 1600, end: 324 });
  });

  it("runs to the foot of a page that is longer than the window, and is open only beside a column", () => {
    const { unmount } = render(
      <Window>
        <Page holds={2400}>{rows}</Page>
      </Window>,
    );
    expect(open()).toBe(false);
    unmount();
    render(
      <Window>
        <Page column={at(500, 40, 1400, 1000)} holds={2400}>
          {rows}
        </Page>
      </Window>,
    );
    expect(edges()).toMatchObject({ left: 200, right: 1100, end: 1000 });
  });

  it("lies round the one sentence of an empty page", () => {
    render(
      <Window>
        <Page>
          <div className="surface-empty" data-at={at(300, 480, 1600, 600)}>
            <p data-at={at(800, 480, 1100, 500)}>Nothing is waiting</p>
            <button data-at={at(900, 560, 1000, 588)}>Open Projects</button>
          </div>
        </Page>
      </Window>,
    );
    expect(edges()).toMatchObject({ left: 476, right: 824, top: 456, end: 612 });
  });

  it("lies under a line at the page's foot and a list in its margin too", () => {
    render(
      <Window>
        <section className="surface">
          <Page
            beside={<nav data-at={at(1420, 60, 1580, 160)}>On this page</nav>}
            column={at(500, 40, 1400, 1000)}
          >
            {rows}
          </Page>
          <div className="surface__foot" data-at={at(300, 960, 1600, 1000)}>
            Counted for this Project
          </div>
        </section>
      </Window>,
    );
    expect(edges()["foot"]).toBe(40);
    const aside = (edge: string) => stage().style.getPropertyValue(`--oct-words-aside-${edge}`);
    expect(["x", "y", "w", "h"].map(aside)).toEqual(["1200px", "110px", "80px", "50px"]);
  });

  it("lies under a whole column beside the page too, down to the foot", () => {
    render(
      <Window>
        <Box at={at(300, 0, 1600, 1000)}>
          <nav data-at={at(300, 0, 540, 1000)}>Settings and its list of pages</nav>
          <Box at={at(540, 0, 1600, 1000)}>
            <Page column={at(620, 40, 1300, 1000)}>{rows}</Page>
          </Box>
        </Box>
      </Window>,
    );
    expect(edges()).toMatchObject({ left: 0, right: 1000, end: 1000 });
    expect(stage().style.getPropertyValue("--oct-words-aside-x")).toBe("");
  });

  it("follows what is written, and belongs to the page in front", async () => {
    const list = (more: boolean) => (
      <Page>
        {rows}
        {more ? <p data-at={at(320, 500, 700, 520)}>One more</p> : null}
      </Page>
    );
    const settings = <Page column={at(500, 40, 1400, 1000)}>{rows}</Page>;
    const { rerender } = render(<Window>{list(false)}</Window>);
    rerender(<Window>{list(true)}</Window>);
    await frame();
    expect(edges()["end"]).toBe(544);

    // Settings stands over a page that stays.
    const both = (over: boolean) => (
      <Window>
        <div>{list(true)}</div>
        <div>{over ? settings : null}</div>
      </Window>
    );
    rerender(both(false));
    rerender(both(true));
    expect(edges()).toMatchObject({ left: 200, right: 1100, end: 324 });
    rerender(both(false));
    await frame();
    expect(edges()).toMatchObject({ left: 0, right: 1300, end: 544 });
  });

  it("is whole where the picture is not behind the whole window, and is no matter of the tools beside the stage", () => {
    const { rerender } = render(
      <Window everything={false}>
        <Page>{rows}</Page>
      </Window>,
    );
    expect(open()).toBe(false);
    rerender(
      <Window>
        <div className="right-utility-dock">
          <Page>{rows}</Page>
        </div>
      </Window>,
    );
    expect(open()).toBe(false);
  });

  it("is a pane's own where the page stands in one, and is taken back when the page goes", () => {
    const pane = (page: ReactNode) => (
      <Window>
        <Box at={at(300, 40, 1600, 1000)} className="workspace-pane">
          {page}
        </Box>
      </Window>
    );
    const { rerender } = render(pane(<Page>{rows}</Page>));
    const laid = document.querySelector<HTMLElement>(".workspace-pane")!;
    expect([open(laid), open()]).toEqual([true, false]);
    expect(edges(laid)["end"]).toBe(284);
    rerender(pane(null));
    expect(open(laid)).toBe(false);
    expect(laid.style.getPropertyValue("--oct-words-end")).toBe("");
  });
});
