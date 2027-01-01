import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SurfaceLoading } from "../surface/SurfaceLoading";
import { BehindSettings } from "../shell/SettingsStage";
import { HomeColumns } from "./HomeColumns";
import { watchHomeGround } from "./homeGround";

describe("HomeColumns", () => {
  it.each([
    ["nothing to list", []],
    ["a place of its own to show", [<section key="pull-requests">Pull requests</section>]],
  ])("opens a quiet Home with %s to the background, and not under Settings", (_, side) => {
    const page = (settingsOpen: boolean) => (
      <BehindSettings covered={settingsOpen}>
        <HomeColumns
          empty="Nothing new right now"
          main={[]}
          side={side}
          watchGround={watchHomeGround}
        />
      </BehindSettings>
    );
    const { container, rerender } = render(page(false));
    const quiet = () => container.querySelector(".home-columns")?.hasAttribute("data-quiet");
    expect(quiet()).toBe(true);

    // Settings lays its own veil over the background, and a page left open to it
    // underneath would draw a start screen's instead.
    rerender(page(true));
    expect(quiet()).toBe(false);

    rerender(page(false));
    expect(quiet()).toBe(true);
  });

  it("draws the outline's sections at the widths the page gives them, in the same order", () => {
    const sections = [
      { id: "needs-you", rows: 1, width: "half" },
      { id: "finished", rows: 1, width: "quarter" },
    ] as const;
    const parts = (drawn: HTMLElement) =>
      [...drawn.querySelectorAll<HTMLElement>(".home-columns__main > *")].map((part) => [
        part.querySelector<HTMLElement>("[data-widget]")?.dataset.widget,
        part.dataset.width,
      ]);
    const outline = render(
      <SurfaceLoading
        counts={{ needYou: 1, working: 0, finished: 1 }}
        requests={1}
        sections={sections}
        variant="home"
      />,
    );
    const page = render(
      <HomeColumns
        main={sections.map(({ id, width }) => ({
          id,
          width,
          node: <section data-widget={id} />,
        }))}
        side={[]}
      />,
    );
    expect(parts(outline.container)).toEqual([
      ["needs-you", "half"],
      ["finished", "quarter"],
    ]);
    expect(parts(page.container)).toEqual(parts(outline.container));
  });
});
