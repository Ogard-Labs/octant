import { afterEach, describe, expect, it } from "vitest";
import { CANVAS_DECK_PRINT_SLIDE_SELECTOR, readSlidesPrintAsDrawn } from "./canvasDeckPrint";

/**
 * Just enough of a page for the in-page check to read: elements with computed
 * styles, and frames with a document of their own.
 */
interface FakeStyle {
  readonly boxShadow?: string;
  readonly textShadow?: string;
  readonly filter?: string;
  readonly backdrop?: string;
  readonly exact?: boolean;
  readonly before?: FakeStyle;
}

interface FakeElement {
  readonly tagName: string;
  readonly ownerDocument: { readonly defaultView: FakeView };
  readonly style: FakeStyle;
  readonly children: FakeElement[];
  readonly attributes: Readonly<Record<string, string>>;
  readonly contentDocument?: { readonly documentElement: FakeElement } | null;
  querySelectorAll(selector: string): FakeElement[];
  getAttribute(name: string): string | null;
}

interface FakeView {
  getComputedStyle(element: FakeElement, pseudo?: string): unknown;
}

const view: FakeView = {
  getComputedStyle: (element, pseudo) => {
    const style =
      pseudo === "::before"
        ? (element.style.before ?? {})
        : pseudo === undefined
          ? element.style
          : {};
    return {
      boxShadow: style.boxShadow ?? "none",
      textShadow: style.textShadow ?? "none",
      filter: style.filter ?? "none",
      getPropertyValue: (name: string) =>
        name === "backdrop-filter"
          ? (style.backdrop ?? "none")
          : name === "print-color-adjust"
            ? style.exact === false
              ? "economy"
              : "exact"
            : "",
    };
  },
};

function element(
  tagName: string,
  style: FakeStyle = {},
  children: FakeElement[] = [],
  extras: Partial<Pick<FakeElement, "attributes" | "contentDocument">> = {},
): FakeElement {
  const self: FakeElement = {
    tagName,
    ownerDocument: { defaultView: view },
    style,
    children,
    attributes: extras.attributes ?? {},
    ...(extras.contentDocument === undefined ? {} : { contentDocument: extras.contentDocument }),
    querySelectorAll: () => children.flatMap((child) => [child, ...child.querySelectorAll("*")]),
    getAttribute: (name) => self.attributes[name] ?? null,
  };
  return self;
}

function frame(sandbox: string | undefined, page: FakeElement | null): FakeElement {
  return element("IFRAME", {}, [], {
    attributes: sandbox === undefined ? {} : { sandbox },
    contentDocument: page === null ? null : { documentElement: page },
  });
}

function readSlides(slides: ReadonlyArray<FakeElement>): ReadonlyArray<boolean> {
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      querySelectorAll: (selector: string) => {
        expect(selector).toBe(CANVAS_DECK_PRINT_SLIDE_SELECTOR);
        return slides;
      },
    },
  });
  return readSlidesPrintAsDrawn(CANVAS_DECK_PRINT_SLIDE_SELECTOR);
}

const previousDocument = globalThis.document;
afterEach(() => {
  Object.defineProperty(globalThis, "document", { configurable: true, value: previousDocument });
});

describe("readSlidesPrintAsDrawn", () => {
  it("keeps a typed slide and a same-origin design slide printed with exact colour as drawn", () => {
    const typed = element("SECTION", {}, [element("H2"), element("svg", { filter: "blur(8px)" })]);
    const page = element("HTML", {}, [element("H1"), element("DIV", { filter: "blur(40px)" })]);
    const design = element("SECTION", {}, [frame("allow-same-origin", page)]);
    expect(readSlides([typed, design])).toEqual([true, true]);
  });

  it("prints a slide as its picture when anything in it casts a shadow or blurs behind it", () => {
    expect(
      readSlides([
        element("SECTION", {}, [
          element("DIV", { boxShadow: "rgba(0, 0, 0, 0.3) 0px 40px 96px 0px" }),
        ]),
        element("SECTION", {}, [element("H1", { textShadow: "rgb(0, 0, 0) 0px 2px 8px" })]),
        element("SECTION", {}, [
          element("DIV", { filter: "drop-shadow(rgb(0, 0, 0) 0px 4px 8px)" }),
        ]),
        element("SECTION", {}, [element("DIV", { backdrop: "blur(12px)" })]),
        element("SECTION", {}, [element("P", { before: { boxShadow: "black 0px 0px 4px 0px" } })]),
      ]),
    ).toEqual([false, false, false, false, false]);
  });

  it("looks inside a design slide's frame for what print loses", () => {
    const shadowed = element("HTML", {}, [element("DIV", { boxShadow: "black 0px 8px 24px 0px" })]);
    expect(readSlides([element("SECTION", {}, [frame("allow-same-origin", shadowed)])])).toEqual([
      false,
    ]);
  });

  it("prints a frame as its picture unless it is same-origin, runs nothing, and keeps exact colour", () => {
    const page = element("HTML");
    expect(
      readSlides([
        element("SECTION", {}, [frame("", page)]),
        element("SECTION", {}, [frame("allow-scripts", page)]),
        element("SECTION", {}, [frame("allow-same-origin allow-scripts", page)]),
        element("SECTION", {}, [frame(undefined, page)]),
        element("SECTION", {}, [frame("allow-same-origin", null)]),
        element("SECTION", {}, [frame("allow-same-origin", element("HTML", { exact: false }))]),
        element("SECTION", { exact: false }, [element("H2")]),
      ]),
    ).toEqual([false, false, false, false, false, false, false]);
  });
});
