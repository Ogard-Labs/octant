import { describe, expect, it } from "vitest";
import {
  addressWidth,
  BROWSER_ADDRESS_MIN_WIDTH,
  BROWSER_BUTTON_WIDTH,
  BROWSER_COUNTED_BUTTON_WIDTH,
  foldedTrailing,
  type BrowserToolbarTrailing,
  type BrowserToolbarTrailingItem,
} from "./browserToolbarFold";

const item = (
  id: BrowserToolbarTrailing,
  width = BROWSER_BUTTON_WIDTH,
): BrowserToolbarTrailingItem => ({
  id,
  width,
});
const all = [item("status"), item("hold"), item("extensions"), item("profile")];

describe("which trailing icons the Browser toolbar folds into More", () => {
  it("folds nothing when three icons fit with room for the address", () => {
    expect([
      ...foldedTrailing({
        rowWidth: 800,
        visible: [item("hold"), item("profile")],
        moreHasItems: true,
      }),
    ]).toEqual([]);
  });

  it("folds the left-most icon first when four would trail the address", () => {
    expect([...foldedTrailing({ rowWidth: 1200, visible: all, moreHasItems: true })]).toEqual([
      "status",
    ]);
  });

  it("folds from the left until the address keeps its floor", () => {
    const folded = foldedTrailing({ rowWidth: 306, visible: all, moreHasItems: true });
    expect([...folded]).toEqual(["status", "hold", "extensions"]);
    const drawn = all.filter((each) => !folded.has(each.id)).map((each) => each.width);
    expect(addressWidth(306, [...drawn, BROWSER_BUTTON_WIDTH])).toBe(BROWSER_ADDRESS_MIN_WIDTH);
    expect(foldedTrailing({ rowWidth: 305, visible: all, moreHasItems: true }).has("profile")).toBe(
      true,
    );
  });

  it("counts the extensions button's count so the address still keeps its floor", () => {
    const counted = [item("extensions", BROWSER_COUNTED_BUTTON_WIDTH), item("profile")];
    // The count makes the button 16px wider, so it folds at a width where a bare one fits.
    const bare = [item("extensions"), item("profile")];
    expect(foldedTrailing({ rowWidth: 354, visible: bare, moreHasItems: true }).size).toBe(0);
    expect(
      foldedTrailing({ rowWidth: 354, visible: counted, moreHasItems: true }).has("extensions"),
    ).toBe(true);
  });

  it("keeps the address at its floor at the narrowest page-open dock by folding the profile into More", () => {
    const folded = foldedTrailing({
      rowWidth: 280,
      visible: [item("profile")],
      moreHasItems: true,
    });
    expect([...folded]).toEqual(["profile"]);
    expect(addressWidth(280, [BROWSER_BUTTON_WIDTH])).toBeGreaterThanOrEqual(
      BROWSER_ADDRESS_MIN_WIDTH,
    );
  });

  it("draws the profile alone, with no More menu, at the narrowest dock with no page", () => {
    expect([
      ...foldedTrailing({ rowWidth: 280, visible: [item("profile")], moreHasItems: false }),
    ]).toEqual([]);
  });

  it("does not fold other icons because a signed-in profile has a name", () => {
    // The name shrinks first, so the profile counts as its icon.
    const named = [item("hold"), item("profile", 106)];
    expect(foldedTrailing({ rowWidth: 354, visible: named, moreHasItems: true }).size).toBe(0);
  });

  it("applies only the count limit while the width is unknown", () => {
    expect([...foldedTrailing({ rowWidth: undefined, visible: all, moreHasItems: false })]).toEqual(
      ["status"],
    );
  });

  it("does not count New page among the three icons", () => {
    const visible = [item("status"), item("hold"), item("new-page"), item("profile")];
    expect([...foldedTrailing({ rowWidth: 1200, visible, moreHasItems: true })]).toEqual([]);
    expect([...foldedTrailing({ rowWidth: undefined, visible, moreHasItems: true })]).toEqual([]);
  });

  it("gives New page its width and folds it after the extensions, before the profile", () => {
    const visible = [item("hold"), item("extensions"), item("new-page"), item("profile")];
    const folded = (rowWidth: number) => [
      ...foldedTrailing({ rowWidth, visible, moreHasItems: true }),
    ];
    // Four icons and More beside a 120px address take 434px.
    expect(folded(434)).toEqual([]);
    expect(folded(433)).toEqual(["hold"]);
    expect(folded(393)).toEqual(["hold", "extensions"]);
    expect(folded(353)).toEqual(["hold", "extensions", "new-page"]);
    expect(folded(313)).toEqual(["hold", "extensions", "new-page", "profile"]);
  });
});
