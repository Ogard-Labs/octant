import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type {
  ZenAppearance,
  ZenBackground,
  ZenBackgroundAssetId,
  ZenScene,
} from "@octant/contracts/zen";
import { ABSTRACT_PICTURES, FIELDS, PHOTOGRAPHS, SCENERIES } from "../theme/groundChoices";
import { ZenAppearancePanel, type ZenAppearancePanelProps } from "./ZenAppearancePanel";

const DIALS = { dimming: 10, elementOpacity: 1 };
const LOFOTEN = {
  kind: "builtin",
  presetId: "lofoten-night",
  overlay: 20,
  fill: "cover",
} as const satisfies ZenBackground;
const OWN_PICTURE = {
  kind: "image",
  assetId: "00000000-0000-4000-8000-000000000a11" as ZenBackgroundAssetId,
  overlay: 20,
  fill: "cover",
} as const satisfies ZenBackground;

const drawn = (scene: ZenScene, more: { dots?: "coarse"; still?: true } = {}) =>
  ({ kind: "scene", scene, dots: "medium", still: false, ...more }) as const;

/** The panel over a space whose background stays what it is, whatever is chosen. */
function show(
  background: ZenBackground,
  props: Partial<Omit<ZenAppearancePanelProps, "appearance" | "onUpdateAppearance">> = {},
  dials: Partial<ZenAppearance> = {},
) {
  const onUpdateAppearance = vi.fn();
  const panel = (next: ZenBackground, now: typeof props = {}) => (
    <ZenAppearancePanel
      {...props}
      {...now}
      appearance={{
        ...DIALS,
        reducedMotion: false,
        reducedTransparency: false,
        increasedContrast: false,
        ...dials,
        background: next,
      }}
      onUpdateAppearance={onUpdateAppearance}
    />
  );
  const { rerender } = render(panel(background));
  return {
    onUpdateAppearance,
    user: userEvent.setup(),
    /** The same panel once the space has saved another background. */
    as: (next: ZenBackground, now?: typeof props) => rerender(panel(next, now)),
  };
}

const kind = (name: string) => screen.getByRole("tab", { name });
const tile = (name: string) => screen.getByRole("radio", { name });
const choice = (row: string, name: string) =>
  within(screen.getByRole("group", { name: row })).getByRole("button", { name });

describe("the Zen appearance panel", () => {
  it("shows what every background Octant has looks like, not just its name", async () => {
    const { user } = show({ kind: "theme" });
    for (const [name, expected] of [
      ["Scenery", SCENERIES.map(({ label }) => label)],
      [
        "Abstract",
        [...ABSTRACT_PICTURES.map(({ title }) => title), ...FIELDS.map(({ label }) => label)],
      ],
      ["Photo", PHOTOGRAPHS.map(({ title }) => title)],
    ] as const) {
      await user.click(kind(name));
      const tiles = within(screen.getByRole("radiogroup", { name })).getAllByRole("radio");
      expect(tiles.map((each) => each.getAttribute("aria-label"))).toEqual(expected);
      for (const each of tiles) expect(each.querySelector("img, .app-backdrop")).not.toBeNull();
    }
  });

  it("changes nothing while a person looks through the kinds, and opens the one the space stands on", async () => {
    const view = show(drawn("aurora"));
    expect(tile("Aurora")).toBeChecked();
    for (const name of ["Abstract", "Photo", "Color", "Scenery"]) await view.user.click(kind(name));
    expect(view.onUpdateAppearance).not.toHaveBeenCalled();

    view.as(LOFOTEN);
    expect(kind("Photo")).toHaveAttribute("aria-selected", "true");
    expect(tile("Lofoten night")).toBeChecked();
    view.as({ kind: "solid", color: "#1a1a2e" });
    expect(kind("Color")).toHaveAttribute("aria-selected", "true");
  });

  it("puts a scenery behind the space, and takes its dots along to the next one", async () => {
    const view = show({ kind: "theme" });
    await view.user.click(tile("Fjord"));
    expect(view.onUpdateAppearance).toHaveBeenLastCalledWith({
      ...DIALS,
      background: drawn("fjord"),
    });

    view.as(drawn("fjord"));
    await view.user.click(choice("Zen dots", "Coarse"));
    expect(view.onUpdateAppearance).toHaveBeenLastCalledWith({
      ...DIALS,
      background: drawn("fjord", { dots: "coarse" }),
    });

    view.as(drawn("fjord", { dots: "coarse" }));
    await view.user.click(tile("Pines"));
    expect(view.onUpdateAppearance).toHaveBeenLastCalledWith({
      ...DIALS,
      background: drawn("pines", { dots: "coarse" }),
    });
  });

  it("lets what moves be held still, and asks nothing about what does not", async () => {
    const view = show(drawn("burst"));
    expect(choice("Zen motion", "Wave")).toHaveAttribute("aria-pressed", "true");
    await view.user.click(choice("Zen motion", "Still"));
    expect(view.onUpdateAppearance).toHaveBeenLastCalledWith({
      ...DIALS,
      background: drawn("burst", { still: true }),
    });

    // Flowing moves as well, and has no dots to size.
    view.as(drawn("flowing", { still: true }));
    expect(choice("Zen motion", "Still")).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByRole("group", { name: "Zen dots" })).toBeNull();

    // A landscape stands still behind a desk people work on.
    view.as(drawn("orbit"));
    expect(screen.queryByRole("group", { name: "Zen motion" })).toBeNull();
    expect(screen.getByRole("group", { name: "Zen dots" })).toBeInTheDocument();
  });

  it("stands on the application's own background until another is chosen, as dark as the last", async () => {
    const view = show(LOFOTEN);
    const app = screen.getByRole("button", { name: "Same as app" });
    expect(app).toHaveAttribute("aria-pressed", "false");
    await view.user.click(app);
    expect(view.onUpdateAppearance).toHaveBeenLastCalledWith({
      ...DIALS,
      dimming: 20,
      background: { kind: "theme" },
    });

    view.as({ kind: "theme" });
    expect(app).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/Settings › Appearance/)).toBeVisible();
    for (const radio of screen.getAllByRole("radio")) expect(radio).not.toBeChecked();
  });

  it("keeps a picture's own rows when another picture takes its place", async () => {
    const view = show({ ...LOFOTEN, fill: "tile" });
    await view.user.click(tile("Spruce wall"));
    expect(view.onUpdateAppearance).toHaveBeenLastCalledWith({
      ...DIALS,
      dimming: 20,
      background: { ...LOFOTEN, presetId: "spruce-wall-dusk", fill: "tile" },
    });
  });

  it("shows the picture a space was given among the photos, and reads another from a file", async () => {
    const onUploadBackground = vi.fn();
    const view = show(OWN_PICTURE, { ownPictureUrl: "blob:octant/own", onUploadBackground });
    expect(tile("Your picture")).toBeChecked();
    expect(tile("Your picture").querySelector("img")).toHaveAttribute("src", "blob:octant/own");

    const input = screen.getByLabelText("Choose a photo to upload");
    expect(input).toHaveAttribute("accept", "image/png,image/jpeg,image/webp,image/gif");
    const file = new File([new Uint8Array([1, 2, 3])], "custom.gif", { type: "image/gif" });
    await view.user.upload(input, file);
    expect(onUploadBackground).toHaveBeenCalledExactlyOnceWith(file);

    // Nothing here remembers it, so there is none to go back to.
    view.as(LOFOTEN);
    expect(screen.queryByRole("radio", { name: "Your picture" })).toBeNull();

    // Once it has one again, Tab lands on that.
    view.as(OWN_PICTURE);
    expect(tile("Your picture")).toHaveAttribute("tabindex", "0");
  });

  it("keeps the way back to the picture a space was given while another background is in use", async () => {
    const own = { ...OWN_PICTURE, fill: "contain" } as const;
    const view = show(own, { ownPicture: own, ownPictureUrl: "blob:octant/own" });
    view.as(drawn("pines"));
    await view.user.click(kind("Photo"));
    expect(tile("Your picture")).not.toBeChecked();
    expect(tile("Your picture").querySelector("img")).toHaveAttribute("src", "blob:octant/own");

    // As it was left, and as dark as the dial says now.
    await view.user.click(tile("Your picture"));
    expect(view.onUpdateAppearance).toHaveBeenLastCalledWith({
      ...DIALS,
      background: { ...own, overlay: 10 },
    });

    // In place of another picture it takes that one's fill, as every picture does.
    view.as(LOFOTEN);
    await view.user.click(tile("Your picture"));
    expect(view.onUpdateAppearance).toHaveBeenLastCalledWith({
      ...DIALS,
      dimming: 20,
      background: { ...own, overlay: 20, fill: "cover" },
    });
  });

  it("leads on to adding a picture when the one that was pressed is gone", async () => {
    const onUploadBackground = vi.fn();
    const view = show(drawn("pines"), { ownPicture: OWN_PICTURE, onUploadBackground });
    await view.user.click(kind("Photo"));
    await view.user.click(tile("Your picture"));
    view.as(OWN_PICTURE);

    view.as(drawn("pines"), { ownPicture: undefined });
    expect(screen.queryByRole("radio", { name: "Your picture" })).toBeNull();
    expect(screen.getByRole("button", { name: "Add your own" })).toHaveFocus();
  });

  it("offers no upload where the space cannot take one", () => {
    show(LOFOTEN);
    expect(screen.getByRole("button", { name: "Add your own" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.getByLabelText("Choose a photo to upload")).toBeDisabled();
  });

  it("keeps a person's own colors in a kind of their own, and applies them when asked", async () => {
    const view = show({ kind: "theme" });
    expect(screen.queryByLabelText("Solid color")).toBeNull();
    await view.user.click(kind("Color"));
    fireEvent.change(screen.getByLabelText("Solid color"), { target: { value: "#334455" } });
    expect(view.onUpdateAppearance).not.toHaveBeenCalled();
    await view.user.click(screen.getByRole("button", { name: "Apply solid color" }));
    expect(view.onUpdateAppearance).toHaveBeenLastCalledWith({
      ...DIALS,
      background: { kind: "solid", color: "#334455" },
    });
  });

  it("prints a picture through the chosen effect, keeping its dials", async () => {
    const view = show(LOFOTEN);
    await view.user.click(choice("Zen ground effect", "Dither"));
    expect(view.onUpdateAppearance).toHaveBeenLastCalledWith({
      ...DIALS,
      groundEffect: { kind: "dither", cell: 3, levels: 8 },
    });
  });

  it.each([
    ["the application's background", { kind: "theme" }],
    ["a scenery, which has dots of its own", drawn("dunes")],
    ["a color", { kind: "solid", color: "#1a1a2e" }],
  ] as const)("offers a picture's rows for a picture alone, not for %s", (_, background) => {
    show(background, {}, { groundEffect: { kind: "dither", cell: 3, levels: 8 } });
    expect(screen.queryByRole("group", { name: "Zen ground effect" })).toBeNull();
    expect(screen.queryByRole("slider", { name: "Zen effect pixel size" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Zen image fill" })).toBeNull();
  });

  it("darkens a picture with one dial that writes both the dimming and the overlay", () => {
    const view = show(LOFOTEN);
    const dim = screen.getByRole("slider", { name: "Dim background" });
    expect(dim).toHaveValue("20");
    fireEvent.change(dim, { target: { value: "45" } });
    expect(view.onUpdateAppearance).toHaveBeenLastCalledWith({
      ...DIALS,
      dimming: 45,
      background: { ...LOFOTEN, overlay: 45 },
    });
  });

  it("names the two dials by what they do and says their value in percent", () => {
    show({ kind: "theme" }, {}, { dimming: 20, elementOpacity: 0.35 });
    // What is seen and what is heard are the same name.
    for (const [name, value] of [
      ["Dim background", "20%"],
      ["Window opacity", "35%"],
    ] as const) {
      expect(screen.getByText(name)).toBeInTheDocument();
      expect(screen.getByText(value)).toBeInTheDocument();
      expect(screen.getByRole("slider", { name })).toHaveAttribute("aria-valuetext", value);
    }
    expect(screen.queryByText("Windows")).toBeNull();
  });
});
