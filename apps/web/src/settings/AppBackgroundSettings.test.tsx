import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import {
  AppBackgroundLandscape,
  decodeAppBackground,
  type AppBackground,
  DEFAULT_APP_BACKGROUND,
  DEFAULT_THEME_SETTINGS,
  decodeThemeSettings,
  type SidebarBackgroundMetadata,
} from "@octant/contracts/theme";
import { resolveAppBackground } from "@octant/domain/theme-policy";
import { ABSTRACT_PICTURES, FIELDS, PHOTOGRAPHS, SCENERIES } from "../theme/groundChoices";
import { AppBackgroundSettings } from "./AppBackgroundSettings";
import type { BackgroundImageLibrary } from "./PhotoTiles";

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset["octantThemeMode"];
});

const PHOTO_ID = "00000000-0000-4000-8000-000000000b01";
const UPLOADED_ID = "00000000-0000-4000-8000-000000000b02";
const THIRD_ID = "00000000-0000-4000-8000-000000000b03";
const dials = {
  patternEnabled: DEFAULT_APP_BACKGROUND.patternEnabled,
  patternOpacity: DEFAULT_APP_BACKGROUND.patternOpacity,
  patternSpeed: DEFAULT_APP_BACKGROUND.patternSpeed,
  patternIntensity: DEFAULT_APP_BACKGROUND.patternIntensity,
  photoDithered: DEFAULT_APP_BACKGROUND.photoDithered,
  photoOpacity: DEFAULT_APP_BACKGROUND.photoOpacity,
  scope: DEFAULT_APP_BACKGROUND.scope,
  coversSidebar: DEFAULT_APP_BACKGROUND.coversSidebar,
  effectCell: DEFAULT_APP_BACKGROUND.effectCell,
  effectTones: DEFAULT_APP_BACKGROUND.effectTones,
  ...(DEFAULT_APP_BACKGROUND.scene === undefined ? {} : { scene: DEFAULT_APP_BACKGROUND.scene }),
};
/** What a row keeps of the pixel ground a fresh install opens on, once another takes its place. */
const leftPixels = {
  remembered: {
    pixels: { print: { effectCell: dials.effectCell, effectTones: dials.effectTones } },
  },
};
const PHOTO_IN_USE = {
  ...DEFAULT_APP_BACKGROUND,
  kind: "photo" as const,
  backgroundId: PHOTO_ID as never,
};

function photo(id: string, displayName: string): SidebarBackgroundMetadata {
  return {
    id,
    displayName,
    mediaType: "image/png",
    byteLength: 4,
    width: 2,
    height: 2,
    uploadedAt: "2026-09-06T10:00:00.000Z",
  } as SidebarBackgroundMetadata;
}

function library(overrides: Partial<BackgroundImageLibrary> = {}): BackgroundImageLibrary {
  return {
    list: vi.fn(async () => [photo(PHOTO_ID, "harbour.png")]),
    upload: vi.fn(async (file: File) => photo(UPLOADED_ID, file.name)),
    fetch: vi.fn(async () => new Blob([new Uint8Array([0x89, 0x50])], { type: "image/png" })),
    ...overrides,
  };
}

/** A library with a photo more, so one of the two is not in use. */
const twoPhotos = (overrides: Partial<BackgroundImageLibrary> = {}) =>
  library({
    list: vi.fn(async () => [photo(PHOTO_ID, "harbour.png"), photo(UPLOADED_ID, "sunrise.png")]),
    ...overrides,
  });

/** Presses a photo's cross and answers what Octant asks. */
async function askedToRemove(user: User, name: string, answer: "Cancel" | "Remove photo") {
  await user.click(cross(name));
  const question = await screen.findByRole("dialog", { name: `Remove ${name}?` });
  await user.click(within(question).getByRole("button", { name: answer }));
}

const picked = (name: string) =>
  new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], name, { type: "image/png" });

type User = ReturnType<typeof userEvent.setup>;
type Kind = "Scenery" | "Abstract" | "Photo";

/** Where a person finds a background. Whatever has a name of its own is a photo. */
function kindOf(name: string): Kind {
  if (SCENERIES.some(({ label }) => label === name)) return "Scenery";
  return ABSTRACT_PICTURES.some(({ title }) => title === name) ||
    FIELDS.some(({ label }) => label === name)
    ? "Abstract"
    : "Photo";
}

/** Looks at the backgrounds of one kind. */
async function look(user: User, kind: Kind) {
  const tab = screen.getByRole("tab", { name: kind });
  if (tab.getAttribute("aria-selected") !== "true") await user.click(tab);
}

const tile = (name: string) => screen.getByRole("radio", { name });
const cross = (name: string) => screen.getByRole("button", { name: `Remove ${name}` });
const addYourOwn = () => screen.getByRole("button", { name: "Add your own" });
const noPicture = () => screen.getByRole("button", { name: "None" });
const names = (kind: Kind) =>
  within(screen.getByRole("radiogroup", { name: kind }))
    .getAllByRole("radio")
    .map((radio) => radio.getAttribute("aria-label") ?? "");

/** Chooses a background as a person does, among the others of its kind. */
async function choose(user: User, name: string) {
  if (name === "None") {
    await user.click(noPicture());
    return;
  }
  await look(user, kindOf(name));
  await user.click(await screen.findByRole("radio", { name }));
}

/** The rows that draw the background in use, by the end of their setting's name. */
function rows(): ReadonlyArray<string> {
  return [...document.querySelectorAll<HTMLElement>(".setrow[data-setting-id]")]
    .map((row) => row.dataset["settingId"] ?? "")
    .filter((id) => id.startsWith("app-background-"))
    .map((id) => id.slice("app-background-".length));
}

/** The section over a background that stays what it is, whatever is chosen. */
function show(background: AppBackground, photos = library()) {
  const onChange = vi.fn<(next: AppBackground) => void>();
  const section = (next: AppBackground) => (
    <AppBackgroundSettings
      background={next}
      latest={() => next}
      library={photos}
      onChange={onChange}
    />
  );
  const { rerender } = render(section(background));
  return {
    onChange,
    user: userEvent.setup(),
    /** The same section once the window has saved another background. */
    as: (next: AppBackground) => rerender(section(next)),
  };
}

describe("AppBackgroundSettings", () => {
  it("offers every scenery as a tile the renderer draws", () => {
    show(DEFAULT_APP_BACKGROUND);
    expect(names("Scenery")).toEqual([
      "Ridges",
      "Dunes",
      "Aurora",
      "Fjord",
      "Lighthouse",
      "Undersea",
      "Pines",
      "Snowfall",
      "Clouds",
      "Orbit",
      "Skyline",
      "Signal",
    ]);
    const drawn = within(screen.getByRole("radiogroup", { name: "Scenery" }))
      .getAllByRole("radio")
      .map((radio) => radio.querySelector<HTMLElement>(".app-backdrop")?.dataset["scene"]);
    expect(drawn).toEqual(SCENERIES.map(({ id }) => id));
    expect(drawn.toSorted()).toEqual([...AppBackgroundLandscape.literals].toSorted());
    expect(tile("Ridges")).toBeChecked();
  });

  it("offers the abstract ones as pictures, and what is drawn in the theme's ink on one still frame", async () => {
    const view = show(DEFAULT_APP_BACKGROUND);
    await look(view.user, "Abstract");
    expect(names("Abstract")).toEqual([
      "Signal",
      "Tide",
      "Relief",
      "Helix",
      "Halo",
      "Bloom",
      "Soft glow",
      "Graphite",
      "Sunset",
      "Flowing",
      "Burst",
      "Drift",
    ]);
    for (const { src, title } of ABSTRACT_PICTURES)
      expect(tile(title).querySelector("img")).toHaveAttribute("src", src);
    for (const name of ["Flowing", "Burst", "Drift"]) {
      const layers = tile(name).querySelectorAll(".app-backdrop > *");
      expect(layers.length).toBeGreaterThan(0);
      for (const layer of layers) expect(layer).toHaveAttribute("data-animated", "false");
    }
  });

  it("offers a photo of one's own first, then those already added, then the ones Octant comes with", async () => {
    const view = show(DEFAULT_APP_BACKGROUND);
    await look(view.user, "Photo");

    const harbour = await screen.findByRole("radio", { name: "harbour" });
    expect(names("Photo")).toEqual(["harbour", ...PHOTOGRAPHS.map(({ title }) => title)]);
    expect(PHOTOGRAPHS).toHaveLength(8);
    expect(within(screen.getByRole("tabpanel")).getAllByRole("button")[0]).toHaveAccessibleName(
      "Add your own",
    );
    await waitFor(() =>
      expect(harbour.querySelector("img.ground-tile__picture")).toBeInTheDocument(),
    );
    // The name under it is its file's without the ending, and the whole one is a hover away.
    expect(harbour.closest("[title]")).toHaveAttribute("title", "harbour.png");
  });

  it("shows a picture's light print in a light window", () => {
    document.documentElement.dataset["octantThemeMode"] = "light";
    show({ ...DEFAULT_APP_BACKGROUND, kind: "builtin", presetId: "tide" });
    expect(tile("Tide").querySelector("img")).toHaveAttribute(
      "src",
      "zen-backgrounds/tide-light.jpg",
    );
  });

  it("changes nothing while a person looks through the kinds, and opens the one the background is of", async () => {
    const view = show(DEFAULT_APP_BACKGROUND);
    for (const kind of ["Abstract", "Photo", "Scenery", "Abstract"] as const) {
      await look(view.user, kind);
      expect(screen.getByRole("radiogroup", { name: kind })).toBeInTheDocument();
    }
    expect(view.onChange).not.toHaveBeenCalled();

    // Undo, or another window, can choose one of a kind that is not open.
    view.as({ ...DEFAULT_APP_BACKGROUND, kind: "builtin", presetId: "warm-walnut-planks" });
    expect(screen.getByRole("tab", { name: "Photo" })).toHaveAttribute("aria-selected", "true");
    expect(tile("Warm walnut")).toBeChecked();
    view.as({ ...DEFAULT_APP_BACKGROUND, scene: "burst" });
    expect(screen.getByRole("tab", { name: "Abstract" })).toHaveAttribute("aria-selected", "true");
    expect(tile("Burst")).toBeChecked();
  });

  it("leaves a person among the tiles where they pressed one the host then refused", async () => {
    const view = show(DEFAULT_APP_BACKGROUND);
    await choose(view.user, "Tide");
    view.as({ ...DEFAULT_APP_BACKGROUND, kind: "builtin", presetId: "tide" });
    expect(tile("Tide")).toBeChecked();

    view.as(DEFAULT_APP_BACKGROUND);
    expect(tile("Tide")).not.toBeChecked();
    expect(tile("Tide")).toHaveFocus();

    // Once they have left the tiles, one chosen elsewhere opens its own kind again.
    await view.user.tab();
    view.as({ ...DEFAULT_APP_BACKGROUND, kind: "builtin", presetId: "warm-walnut-planks" });
    expect(screen.getByRole("tab", { name: "Photo" })).toHaveAttribute("aria-selected", "true");
  });

  it.each([
    ["a landscape", { kind: "pixels", scene: "fjord" }, ["dots", "strength", "motion", "scope"]],
    [
      "a landscape behind everything",
      { kind: "pixels", scene: "fjord", scope: "everywhere" },
      ["dots", "strength", "motion", "scope"],
    ],
    [
      "a photo",
      { kind: "photo", backgroundId: PHOTO_ID, effect: "none" },
      ["strength", "scope", "effect"],
    ],
    [
      "a scene in the theme's ink",
      { kind: "pixels", scene: "burst" },
      ["motion", "scope", "effect", "effect-cell", "effect-tones"],
    ],
    [
      "a photo in two tones",
      { kind: "pixels", scene: "picture", backgroundId: PHOTO_ID },
      ["scope", "effect", "effect-cell", "effect-tones"],
    ],
    ["flowing color", { kind: "flowing" }, ["motion", "scope"]],
    ["a picture", { kind: "builtin", presetId: "soft-glow" }, ["scope", "effect"]],
    ["none", { kind: "none" }, []],
  ])("offers %s only the rows that change how it is drawn", (_, background, offered) => {
    show(decodeAppBackground(background));
    expect(rows()).toEqual(offered);
  });

  it("draws a landscape in fine, medium or coarse dots, as strongly as a person likes", async () => {
    const { onChange, user } = show({ ...DEFAULT_APP_BACKGROUND, scene: "aurora" });
    const dots = within(screen.getByRole("group", { name: "Dots" }));
    expect(dots.getByRole("button", { name: "Medium" })).toHaveAttribute("aria-pressed", "true");
    await user.click(dots.getByRole("button", { name: "Coarse" }));
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ scene: "aurora", effectCell: 5 }),
    );

    const strength = screen.getByRole("slider", { name: "Strength" });
    expect(strength).toHaveValue("100");
    // None is the way to have nothing, so the slider ends before a smudge.
    expect(strength).toHaveAttribute("min", "30");
    fireEvent.change(strength, { target: { value: "40" } });
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ scene: "aurora", strength: 40, photoOpacity: dials.photoOpacity }),
    );
  });

  it("keeps the place of a strength saved fainter than the slider goes now", () => {
    show({ ...DEFAULT_APP_BACKGROUND, strength: 15 as never });
    expect(screen.getByRole("slider", { name: "Strength" })).toHaveValue("15");
  });

  it.each([
    [
      { scene: "ridges", scope: "welcome" },
      /behind the message box and your start screens\. Its light comes on/,
      "Message box",
    ],
    [
      { scene: "ridges", scope: "everywhere" },
      /behind the whole window\. Its light comes on/,
      "Everything",
    ],
    [{ scene: "signal", scope: "everywhere" }, /behind the whole window\.$/, "Everything"],
    [{ scene: "burst", scope: "everywhere" }, /behind everything in the window/, "Everything"],
    [{ scene: "burst", scope: "welcome" }, /behind your start screens/, "Start screens"],
  ] as const)("says where the background stands: %o", (background, sentence, pressed) => {
    show({ ...DEFAULT_APP_BACKGROUND, ...background });
    expect(screen.getByText(sentence)).toBeVisible();
    const where = within(screen.getByRole("radiogroup", { name: "Where the background shows" }));
    expect(where.getByRole("radio", { name: pressed })).toBeChecked();
    // The whole window stands first.
    expect(where.getAllByRole("radio")[0]).toHaveAccessibleName("Everything");
  });

  it("saves the plain page as soon as it is chosen, keeping the dials", async () => {
    const view = show({ ...DEFAULT_APP_BACKGROUND, patternSpeed: 80 });
    expect(noPicture()).toHaveAttribute("aria-pressed", "false");

    await view.user.click(noPicture());
    // It says which ground it replaced, so choosing that source brings it back.
    expect(view.onChange).toHaveBeenCalledExactlyOnceWith({
      ...dials,
      kind: "none",
      previous: { kind: "pixels" },
      patternSpeed: 80,
    });

    view.as(decodeAppBackground({ kind: "none" }));
    expect(noPicture()).toHaveAttribute("aria-pressed", "true");
    await view.user.click(noPicture());
    expect(view.onChange).toHaveBeenCalledOnce();
  });

  it("only saves a photo once one is picked from the host's library", async () => {
    const photos = library();
    const { onChange, user } = show(DEFAULT_APP_BACKGROUND, photos);

    await look(user, "Photo");
    expect(onChange).not.toHaveBeenCalled();
    expect(photos.list).toHaveBeenCalled();
    await user.click(await screen.findByRole("radio", { name: "harbour" }));

    // A first photo starts as a picture of ours does: whole, with no print over it.
    expect(onChange).toHaveBeenLastCalledWith({
      ...dials,
      ...leftPixels,
      kind: "photo",
      backgroundId: PHOTO_ID,
      effect: "none",
      photoOpacity: 100,
    });
  });

  it("saves a picture as soon as it is chosen, and shows the one in use as chosen", async () => {
    const view = show(DEFAULT_APP_BACKGROUND);
    await choose(view.user, "Tide");
    expect(view.onChange).toHaveBeenLastCalledWith({
      ...dials,
      ...leftPixels,
      kind: "builtin",
      presetId: "tide",
    });

    view.as({ ...DEFAULT_APP_BACKGROUND, kind: "builtin", presetId: "tide" });
    expect(tile("Tide")).toBeChecked();
    await choose(view.user, "Lofoten night");
    expect(view.onChange).toHaveBeenLastCalledWith({
      ...dials,
      kind: "builtin",
      presetId: "lofoten-night",
    });
  });

  it("shows Signal for a picture Octant no longer has", () => {
    show({ ...DEFAULT_APP_BACKGROUND, kind: "builtin", presetId: "waving-dot-field-animated" });
    expect(screen.getByRole("radiogroup", { name: "Abstract" })).toContainElement(tile("Signal"));
    expect(tile("Signal")).toBeChecked();
  });

  it("saves a scene in the theme's ink at the shades it is drawn for, then its print and motion", async () => {
    const view = show(DEFAULT_APP_BACKGROUND);
    await choose(view.user, "Burst");
    // The eight a landscape was saved with were never a choice.
    expect(view.onChange).toHaveBeenLastCalledWith({
      ...dials,
      kind: "pixels",
      scene: "burst",
      effectTones: 4,
    });

    const { scene: _scene, ...withoutScene } = DEFAULT_APP_BACKGROUND;
    view.as({ ...withoutScene, kind: "pixels" });
    // A row saved before scenes existed shows Drift.
    expect(tile("Drift")).toBeChecked();
    // The field is always printed: no "Off", and it dithers until told otherwise.
    const effect = within(screen.getByRole("group", { name: "Background effect" }));
    expect(effect.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Pixelate",
      "Dither",
    ]);
    expect(effect.getByRole("button", { name: "Dither" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("slider", { name: "Pixel size" })).toBeInTheDocument();
    expect(screen.getByRole("slider", { name: "Colors" })).toBeInTheDocument();
    const motion = within(screen.getByRole("group", { name: "Background motion" }));
    expect(motion.getByRole("button", { name: "Wave" })).toHaveAttribute("aria-pressed", "true");
    await view.user.click(motion.getByRole("button", { name: "Still" }));
    expect(view.onChange).toHaveBeenLastCalledWith(expect.objectContaining({ motion: "still" }));
  });

  it("saves flowing color as the ground in one choice, then stills the field", async () => {
    const view = show(DEFAULT_APP_BACKGROUND);
    await choose(view.user, "Flowing");
    expect(view.onChange).toHaveBeenLastCalledWith({ ...dials, ...leftPixels, kind: "flowing" });

    view.as({ ...DEFAULT_APP_BACKGROUND, kind: "flowing" });
    expect(screen.queryByRole("group", { name: "Background effect" })).toBeNull();
    const motion = within(screen.getByRole("group", { name: "Background motion" }));
    expect(motion.getByRole("button", { name: "Wave" })).toHaveAttribute("aria-pressed", "true");
    await view.user.click(motion.getByRole("button", { name: "Still" }));
    expect(view.onChange).toHaveBeenLastCalledWith(expect.objectContaining({ motion: "still" }));
  });

  it("uploads a photo through the host and makes it the ground", async () => {
    const photos = library();
    const { onChange, user } = show(PHOTO_IN_USE, photos);
    const file = picked("sunrise.png");
    await user.upload(screen.getByLabelText("Choose a photo to upload"), file);

    await waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith({
        ...dials,
        kind: "photo",
        backgroundId: UPLOADED_ID,
      }),
    );
    expect(photos.upload).toHaveBeenCalledWith(file);
  });

  it("says the photo was added and shows it among the others", async () => {
    const { user } = show(PHOTO_IN_USE);
    await user.upload(screen.getByLabelText("Choose a photo to upload"), picked("sunrise.png"));

    expect(await screen.findByText("Photo added.")).toBeInTheDocument();
    expect(tile("sunrise")).toBeInTheDocument();
    expect(tile("harbour")).toBeChecked();
  });

  it("has the newest photo first, in whatever order the computer lists them", async () => {
    const at = (day: number, listed: SidebarBackgroundMetadata) =>
      ({ ...listed, uploadedAt: `2026-09-0${String(day)}T10:00:00.000Z` }) as typeof listed;
    const list = vi.fn(async () => [
      at(2, photo(PHOTO_ID, "harbour.png")),
      at(3, photo(UPLOADED_ID, "sunrise.png")),
      at(1, photo(THIRD_ID, "meadow.png")),
    ]);
    show(PHOTO_IN_USE, library({ list }));

    expect(await screen.findByRole("radio", { name: "harbour" })).toBeInTheDocument();
    expect(names("Photo").slice(0, 3)).toEqual(["sunrise", "harbour", "meadow"]);
  });

  it("keeps a photo uploaded while the library list was still in flight", async () => {
    let settleList: (photos: ReadonlyArray<SidebarBackgroundMetadata>) => void = () => undefined;
    const list = vi.fn(
      () =>
        new Promise<ReadonlyArray<SidebarBackgroundMetadata>>((resolve) => {
          settleList = resolve;
        }),
    );
    const { onChange, user } = show(PHOTO_IN_USE, library({ list }));

    await user.upload(screen.getByLabelText("Choose a photo to upload"), picked("sunrise.png"));
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    // The list answers late and knows nothing of the upload.
    settleList([photo(PHOTO_ID, "harbour.png")]);

    expect(await screen.findByRole("radio", { name: "harbour" })).toBeInTheDocument();
    expect(tile("sunrise")).toBeInTheDocument();
  });

  it("reports a refused upload in the row instead of pretending it worked", async () => {
    const upload = vi.fn(async () => {
      throw new Error("That photo is too large. It can be up to 8 MB.");
    });
    const { onChange, user } = show(PHOTO_IN_USE, library({ upload }));

    await user.upload(screen.getByLabelText("Choose a photo to upload"), picked("huge.png"));

    expect(await screen.findByText(/too large/)).toHaveAttribute("role", "status");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("says why a photo was refused whatever a person looks at by then, and takes one at a time", async () => {
    let refuse: (reason: Error) => void = () => undefined;
    const upload = vi.fn(
      () =>
        new Promise<SidebarBackgroundMetadata>((_, reject) => {
          refuse = reject;
        }),
    );
    const { user } = show(PHOTO_IN_USE, library({ upload }));
    await user.upload(screen.getByLabelText("Choose a photo to upload"), picked("huge.png"));

    await look(user, "Scenery");
    await look(user, "Photo");
    // Another photo waits its turn, on a button that keeps the focus it has.
    expect(screen.getByLabelText("Choose a photo to upload")).toBeDisabled();
    expect(addYourOwn()).toHaveAttribute("aria-disabled", "true");
    expect(addYourOwn()).not.toBeDisabled();

    await look(user, "Scenery");
    await act(async () => refuse(new Error("That photo is too large. It can be up to 8 MB.")));
    expect(screen.getByRole("status")).toHaveTextContent(
      "That photo is too large. It can be up to 8 MB.",
    );

    // It is still there for a person who goes to see what became of the photo,
    // and is over with once they have been there.
    await look(user, "Photo");
    expect(screen.getByRole("status")).toHaveTextContent(
      "That photo is too large. It can be up to 8 MB.",
    );
    await look(user, "Scenery");
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("dials a photo's strength", () => {
    const { onChange } = show(PHOTO_IN_USE);
    fireEvent.change(screen.getByRole("slider", { name: "Strength" }), {
      target: { value: "75" },
    });
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ photoOpacity: 75 }));
    expect(onChange.mock.lastCall?.[0]).not.toHaveProperty("strength");
  });

  it("prints a picture as it is, pixelated, or dithered, and offers a still picture no motion", async () => {
    const walnut = {
      ...DEFAULT_APP_BACKGROUND,
      kind: "builtin" as const,
      presetId: "warm-walnut-planks" as const,
      scope: "welcome" as const,
    };
    const view = show(walnut);
    expect(screen.queryByRole("group", { name: "Background motion" })).toBeNull();
    const effect = within(screen.getByRole("group", { name: "Background effect" }));
    // Two tones are for a person's own photo.
    expect(effect.getAllByRole("button").map((button) => button.textContent)).toEqual([
      "Off",
      "Pixelate",
      "Dither",
    ]);
    await view.user.click(effect.getByRole("button", { name: "Pixelate" }));
    expect(view.onChange).toHaveBeenLastCalledWith(expect.objectContaining({ effect: "pixelate" }));

    view.as({ ...walnut, effect: "pixelate" });
    expect(screen.getByRole("slider", { name: "Pixel size" })).toBeInTheDocument();
    expect(screen.queryByRole("slider", { name: "Colors" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Background motion" })).toBeNull();

    view.as({ ...walnut, effect: "dither" });
    fireEvent.change(screen.getByRole("slider", { name: "Colors" }), { target: { value: "5" } });
    expect(view.onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ effect: "dither", effectTones: 5 }),
    );
  });

  it("reads a photo saved before the effect choice as dithered", () => {
    show(PHOTO_IN_USE);
    expect(screen.getByRole("button", { name: "Dither" })).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps an older dithered photo's other print value when one slider moves", () => {
    const { onChange } = show({ ...PHOTO_IN_USE, photoDithered: true });
    fireEvent.change(screen.getByRole("slider", { name: "Pixel size" }), {
      target: { value: "5" },
    });
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ effect: "dither", effectCell: 5, effectTones: 4 }),
    );
    fireEvent.change(screen.getByRole("slider", { name: "Colors" }), {
      target: { value: "6" },
    });
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ effect: "dither", effectCell: 2, effectTones: 6 }),
    );
  });

  it("starts a fresh install on Ridges, whole and behind everything", () => {
    const { onChange } = show(DEFAULT_APP_BACKGROUND);

    expect(tile("Ridges")).toBeChecked();
    const dots = within(screen.getByRole("group", { name: "Dots" }));
    expect(dots.getByRole("button", { name: "Medium" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("radio", { name: "Everything" })).toBeChecked();
    expect(screen.getByRole("slider", { name: "Strength" })).toHaveValue("100");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("shows a ground saved as the retired dot pattern as None, with nothing to tune", () => {
    show(decodeAppBackground({ kind: "theme" }));
    expect(noPicture()).toHaveAttribute("aria-pressed", "true");
    for (const radio of screen.getAllByRole("radio")) expect(radio).not.toBeChecked();
    expect(rows()).toEqual([]);
  });

  it("covers the sidebar too once the ground is behind everything, without a switch for it", async () => {
    const walnut = {
      ...DEFAULT_APP_BACKGROUND,
      kind: "builtin" as const,
      presetId: "warm-walnut-planks" as const,
      scope: "welcome" as const,
    };
    const view = show(walnut);
    await view.user.click(screen.getByRole("radio", { name: "Everything" }));
    expect(view.onChange).toHaveBeenLastCalledWith({ ...walnut, scope: "everywhere" });

    view.as({ ...walnut, scope: "everywhere" });
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
  });

  it("marks the photo in use and uses another one when it is clicked", async () => {
    const { onChange, user } = show(PHOTO_IN_USE, twoPhotos());
    expect(await screen.findByRole("radio", { name: "harbour" })).toBeChecked();
    await user.click(tile("sunrise"));

    expect(onChange).toHaveBeenLastCalledWith({
      ...dials,
      kind: "photo",
      backgroundId: UPLOADED_ID,
    });
  });

  it("removes a photo only after the person confirms, and never offers it for the photo in use", async () => {
    const remove = vi.fn(async () => undefined);
    const { user } = show(PHOTO_IN_USE, twoPhotos({ remove }));

    await screen.findByRole("radio", { name: "sunrise" });
    expect(screen.queryByRole("button", { name: "Remove harbour.png" })).not.toBeInTheDocument();
    await askedToRemove(user, "sunrise.png", "Cancel");
    await waitFor(() => expect(cross("sunrise.png")).toHaveFocus());
    expect(remove).not.toHaveBeenCalled();

    await askedToRemove(user, "sunrise.png", "Remove photo");
    expect(remove).toHaveBeenCalledExactlyOnceWith(UPLOADED_ID);
    await waitFor(() =>
      expect(screen.queryByRole("radio", { name: "sunrise" })).not.toBeInTheDocument(),
    );
    expect(screen.getByText("Photo removed.")).toBeInTheDocument();
  });

  it("leads the keyboard to the photo beside one that was removed, and to Add your own after the last", async () => {
    const list = vi.fn(async () => [
      photo(UPLOADED_ID, "sunrise.png"),
      photo(PHOTO_ID, "harbour.png"),
      photo(THIRD_ID, "garden.png"),
    ]);
    const remove = vi.fn(async () => undefined);
    const { user } = show(PHOTO_IN_USE, library({ list, remove }));
    await screen.findByRole("radio", { name: "sunrise" });

    await askedToRemove(user, "sunrise.png", "Remove photo");
    await waitFor(() => expect(cross("garden.png")).toHaveFocus());
    await askedToRemove(user, "garden.png", "Remove photo");
    await waitFor(() => expect(addYourOwn()).toHaveFocus());
    expect(names("Photo").slice(0, 2)).toEqual(["harbour", PHOTOGRAPHS[0]?.title]);
  });

  it("keeps the remaining selected photo tabbable after deleting an earlier photo", async () => {
    const remove = vi.fn(async () => undefined);
    const { user } = show(
      { ...PHOTO_IN_USE, backgroundId: UPLOADED_ID as never },
      twoPhotos({ remove }),
    );

    const before = await screen.findByRole("radio", { name: "sunrise" });
    expect(before).toBeChecked();
    expect(before).toHaveAttribute("tabindex", "0");

    await askedToRemove(user, "harbour.png", "Remove photo");
    await waitFor(() =>
      expect(screen.queryByRole("radio", { name: "harbour" })).not.toBeInTheDocument(),
    );
    await waitFor(() => expect(addYourOwn()).toHaveFocus());
    const after = tile("sunrise");
    expect(after).toHaveAttribute("tabindex", "0");

    await user.tab();
    expect(after).toHaveFocus();
  });

  it("keeps a photo the host refuses to remove and says why", async () => {
    const remove = vi.fn(async () => {
      throw new Error("The sidebar is showing this photo, so it cannot be deleted.");
    });
    const { user } = show(PHOTO_IN_USE, twoPhotos({ remove }));

    await screen.findByRole("radio", { name: "sunrise" });
    await askedToRemove(user, "sunrise.png", "Remove photo");

    expect(await screen.findByText(/cannot be deleted/)).toBeInTheDocument();
    await waitFor(() => expect(cross("sunrise.png")).toHaveFocus());
  });

  it("marks the tile of a photo that can no longer be read", async () => {
    const unreadable = vi.fn(async () => Promise.reject(new Error("gone")));
    show(PHOTO_IN_USE, library({ fetch: unreadable }));
    const harbour = await screen.findByRole("radio", { name: "harbour" });
    await waitFor(() => expect(harbour.querySelector("svg")).toBeInTheDocument());
  });

  it("shows a ground saved as the field of characters as the landscape it is drawn as, and saves that", async () => {
    const { onChange, user } = show(
      decodeAppBackground({ kind: "characters", scope: "everywhere" }),
    );
    expect(tile("Ridges")).toBeChecked();
    expect(screen.queryByRole("textbox", { name: "Characters" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Fine" }));
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        kind: "pixels",
        scene: "ridges",
        scope: "everywhere",
        effectCell: 2,
      }),
    );
  });

  describe("bringing back the ground a person left", () => {
    /** The rows over a background they can really change, as the window holds it. */
    function openBackground(
      background: Parameters<typeof decodeAppBackground>[0],
      photos = library(),
    ) {
      const saved: Array<AppBackground> = [];
      const first = decodeAppBackground(background);
      const latest = () => saved.at(-1) ?? first;
      function Rows() {
        const [current, setCurrent] = useState(latest);
        return (
          <AppBackgroundSettings
            background={current}
            latest={latest}
            library={photos}
            onChange={(next) => {
              // The host and its journal hand back what the contract reads, so a
              // choice the contract would drop is lost here as after a restart.
              const stored = decodeThemeSettings(
                JSON.parse(JSON.stringify({ ...DEFAULT_THEME_SETTINGS, appBackground: next })),
              ).appBackground;
              saved.push(stored);
              setCurrent(stored);
            }}
          />
        );
      }
      const user = userEvent.setup();
      let { unmount } = render(<Rows />);
      return {
        leave: () => unmount(),
        /** Opens the page again, over what is in use by now. */
        comeBack: () => {
          ({ unmount } = render(<Rows />));
        },
        saved,
        user,
        /** Chooses a background and waits until it is in use. */
        bring: async (name: string) => {
          const before = saved.length;
          await choose(user, name);
          await waitFor(() => expect(saved.length).toBeGreaterThan(before));
        },
        /** Changes how the ground in use is drawn, as a person does to try it. */
        tune: async (group: string, choice: string) => {
          const options = within(screen.getByRole("group", { name: group }));
          await user.click(options.getByRole("button", { name: choice }));
        },
      };
    }

    /** What a row draws. Only a photo is drawn at the photo's strength. */
    function drawn(background: unknown) {
      const { photoOpacity, ...ground } = resolveAppBackground({
        ...DEFAULT_THEME_SETTINGS,
        appBackground: decodeAppBackground(background),
      });
      return ground.kind === "photo" ? { ...ground, photoOpacity } : ground;
    }

    /** A photo from before the effects existed: 42%, under a dither no row names. */
    const oldPhoto = { kind: "photo", backgroundId: PHOTO_ID };
    const tunedPhoto = {
      ...oldPhoto,
      photoOpacity: 71,
      effect: "pixelate",
      effectCell: 6,
      effectTones: 5,
      motion: "wave",
    };
    const twoTone = { kind: "pixels", scene: "picture", backgroundId: PHOTO_ID, effectTones: 6 };
    /** A setting to change on each ground, unlike the photos' own. */
    const trying = {
      "Lofoten night": ["Background effect", "Pixelate"],
      Burst: ["Background effect", "Dither"],
      Fjord: ["Dots", "Coarse"],
      Flowing: ["Background motion", "Still"],
    } as const;
    const others = Object.keys(trying) as ReadonlyArray<keyof typeof trying>;

    it.each([
      [
        "a photo",
        "harbour",
        { ...tunedPhoto, effect: "dither", scope: "everywhere", coversSidebar: true },
      ],
      ["a photo in two tones", "harbour", twoTone],
      ["a picture", "Soft glow", { kind: "builtin", presetId: "soft-glow", photoOpacity: 30 }],
      ["a landscape", "Fjord", { kind: "pixels", scene: "fjord", effectCell: 5, strength: 60 }],
      ["the flowing field", "Flowing", { kind: "flowing", motion: "still" }],
    ])("brings %s back with its tuning after None", async (_, name, background) => {
      const view = openBackground(background);

      await view.bring("None");
      const plain = view.saved.at(-1);
      expect(plain).toMatchObject({ kind: "none" });
      // The page is plain in every way but what it remembers.
      expect(plain).not.toHaveProperty("backgroundId");
      expect(plain).not.toHaveProperty("presetId");

      await view.bring(name);
      expect(view.saved).toHaveLength(2);
      expect(view.saved.at(-1)).toEqual(decodeAppBackground(background));
    });

    it.each(
      others.flatMap((other) => [
        ["from before the effects", other, oldPhoto] as const,
        ["a person has tuned", other, tunedPhoto] as const,
      ]),
    )("draws a photo %s as it was after %s, whatever was set there", async (_, other, ground) => {
      const view = openBackground(ground);
      const [group, option] = trying[other];

      await view.bring(other);
      await view.tune(group, option);
      await view.bring("harbour");

      expect(drawn(view.saved.at(-1))).toEqual(drawn(ground));
    });

    it("knows the photo and its print again once Settings has been closed", async () => {
      const view = openBackground(tunedPhoto);
      await view.bring("Lofoten night");
      view.leave();

      const again = openBackground(view.saved.at(-1));
      await again.bring("harbour");

      expect(drawn(again.saved.at(-1))).toEqual(drawn(tunedPhoto));
    });

    it("starts a first photo whole and with no effect, and leaves the ground before it its own", async () => {
      const field = { kind: "pixels", scene: "burst", effect: "pixelate", effectTones: 6 };
      const view = openBackground(field);

      await view.bring("harbour");
      expect(drawn(view.saved.at(-1))).toMatchObject({
        kind: "photo",
        photoOpacity: 1,
        effect: { kind: "none" },
      });

      await view.bring("Burst");
      expect(drawn(view.saved.at(-1))).toEqual(drawn(field));
    });

    it("starts a first photo whole after a landscape a person made faint", async () => {
      const faint = { kind: "pixels", scene: "dunes", strength: 25 };
      const view = openBackground(faint);

      await view.bring("harbour");
      expect(drawn(view.saved.at(-1))).toMatchObject({ kind: "photo", photoOpacity: 1 });
      expect(view.saved.at(-1)).not.toHaveProperty("strength");

      await view.bring("Dunes");
      expect(drawn(view.saved.at(-1))).toEqual(drawn(faint));
    });

    it.each([
      ["a picture", "Lofoten night", { kind: "builtin", presetId: "lofoten-night" }, "Burst"],
      ["the landscape of a fresh install", "Ridges", DEFAULT_APP_BACKGROUND, "Lofoten night"],
      [
        "a pixel ground from before scenes",
        "Drift",
        { kind: "pixels", motion: "still" },
        "Lofoten night",
      ],
      ["a photo in two tones", "harbour", twoTone, "Lofoten night"],
    ])(
      "draws %s as it was after an effect was tried on another ground",
      async (_, name, ground, other) => {
        const view = openBackground(ground);

        await view.bring(other);
        await view.tune("Background effect", "Pixelate");
        view.leave();
        const again = openBackground(view.saved.at(-1));
        await again.bring(name);

        expect(drawn(again.saved.at(-1))).toEqual(drawn(ground));
      },
    );

    it.each([
      ["a fresh install", DEFAULT_APP_BACKGROUND],
      ["an old photo", oldPhoto],
      [
        "a picture once printed as ASCII",
        { kind: "builtin", presetId: "lofoten-night", effect: "ascii" },
      ],
      ["a photo None put aside", { kind: "none", previous: oldPhoto }],
      ["a photo in two tones", twoTone],
    ])("draws on every tile what choosing it brings, from %s", async (_, ground) => {
      const drawing = (name: string) => {
        const backdrop = tile(name).querySelector<HTMLElement>(".app-backdrop");
        const layer = backdrop?.querySelector<HTMLElement>(":scope > *");
        return {
          ground: backdrop?.dataset["octantAppBackdrop"],
          scene: backdrop?.dataset["scene"],
          effect: layer?.dataset["effect"],
          strength: layer?.style.opacity,
        };
      };
      for (const name of ["Aurora", "Burst", "Flowing"]) {
        const view = openBackground(ground);
        await look(view.user, kindOf(name));
        const before = drawing(name);
        expect(before.ground).toBeDefined();
        await view.bring(name);
        expect(drawing(name)).toEqual(before);
        view.leave();
      }
    });

    it.each([
      [
        "a picture",
        { kind: "builtin", presetId: "lofoten-night", effect: "dither", effectCell: 4 },
      ],
      ["an old photo", oldPhoto],
    ])(
      "brings the print of %s back once another or no effect has been tried on it",
      async (_, ground) => {
        const view = openBackground(ground);
        for (const tried of ["Pixelate", "Off"]) {
          await view.tune("Background effect", tried);
          expect(drawn(view.saved.at(-1))).not.toEqual(drawn(ground));
          await view.tune("Background effect", "Dither");
          expect(drawn(view.saved.at(-1))).toEqual(drawn(ground));
        }
      },
    );

    it("prints a person's photo in two tones of the theme's ink, and gives it back as it was", async () => {
      const view = openBackground(oldPhoto);
      const harbour = await screen.findByRole("radio", { name: "harbour" });

      await view.tune("Background effect", "Two tones");
      expect(drawn(view.saved.at(-1))).toMatchObject({
        kind: "pixels",
        scene: "picture",
        backgroundId: PHOTO_ID,
      });
      expect(harbour).toBeChecked();
      expect(screen.getByRole("button", { name: "Two tones" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );

      await view.tune("Background effect", "Dither");
      expect(drawn(view.saved.at(-1))).toEqual(drawn(oldPhoto));
    });

    it("prints the next photo in two tones while the one in use has them", async () => {
      const view = openBackground(twoTone, twoPhotos());
      await view.bring("sunrise");
      expect(drawn(view.saved.at(-1))).toEqual(drawn({ ...twoTone, backgroundId: UPLOADED_ID }));
    });

    it("brings a photo back as it was last seen, in two tones or not", async () => {
      const view = openBackground(twoTone);
      await view.bring("Flowing");
      await view.bring("harbour");
      expect(drawn(view.saved.at(-1))).toEqual(drawn(twoTone));

      await view.tune("Background effect", "Off");
      await view.bring("Flowing");
      await view.bring("harbour");
      expect(drawn(view.saved.at(-1))).toMatchObject({ kind: "photo", effect: { kind: "none" } });
    });

    it("shows a photo in two tones that has no photo as Drift, which is what it draws", () => {
      const without = { kind: "pixels", scene: "picture" };
      openBackground(without);
      expect(tile("Drift")).toBeChecked();
      expect(drawn(without)).toMatchObject({ scene: "drift" });
    });

    it("starts another source from its own defaults, not from what None put aside", async () => {
      const view = openBackground({ kind: "builtin", presetId: "soft-glow" });
      await view.bring("None");
      await view.bring("Dunes");

      expect(view.saved.at(-1)).toMatchObject({ kind: "pixels", scene: "dunes" });
      expect(view.saved.at(-1)).not.toHaveProperty("presetId");
    });

    it("has no tile for a photo that has left the library, and leaves the background as it is", async () => {
      const list = vi.fn(async () => []);
      const view = openBackground(oldPhoto, library({ list }));
      await waitFor(() => expect(list).toHaveBeenCalled());

      expect(names("Photo")).toEqual(PHOTOGRAPHS.map(({ title }) => title));
      for (const radio of within(screen.getByRole("radiogroup", { name: "Photo" })).getAllByRole(
        "radio",
      ))
        expect(radio).not.toBeChecked();
      expect(view.saved).toHaveLength(0);
    });

    it.each([
      ["a photo", oldPhoto],
      ["a photo in two tones", twoTone],
    ])(
      "says when the library cannot be read, and still has a tile for %s that None or a scenery replaced",
      async (_, background) => {
        const list = vi.fn(async () => Promise.reject(new Error("offline")));
        const remove = vi.fn(async () => undefined);
        const view = openBackground(background, library({ list, remove }));
        for (const other of ["None", "Dunes"]) {
          await view.bring(other);
          await look(view.user, "Photo");
          expect(
            await screen.findByText("Octant could not list the photos on this computer."),
          ).toBeInTheDocument();
          expect(tile("Your photo")).not.toBeChecked();
          // Octant does not know what it would be asking about.
          expect(screen.queryByRole("button", { name: /^Remove/ })).not.toBeInTheDocument();

          await view.user.click(tile("Your photo"));
          expect(drawn(view.saved.at(-1))).toEqual(drawn(background));
          expect(tile("Your photo")).toBeChecked();
        }
      },
    );

    /** Adds a photo that is on its way until `arrive` is called. */
    async function addSlowly() {
      let added: (metadata: SidebarBackgroundMetadata) => void = () => undefined;
      const upload = () =>
        new Promise<SidebarBackgroundMetadata>((resolve) => {
          added = resolve;
        });
      const view = openBackground(tunedPhoto, library({ upload }));
      await view.user.upload(
        screen.getByLabelText("Choose a photo to upload"),
        picked("sunrise.png"),
      );
      const arrive = () => act(async () => added(photo(UPLOADED_ID, "sunrise.png")));
      return { view, arrive };
    }

    it("keeps a setting changed while a photo is being added", async () => {
      const { view, arrive } = await addSlowly();
      await view.user.click(screen.getByRole("radio", { name: "Start screens" }));
      await arrive();

      await waitFor(() =>
        expect(view.saved.at(-1)).toMatchObject({
          kind: "photo",
          backgroundId: UPLOADED_ID,
          scope: "welcome",
          effect: "pixelate",
        }),
      );
    });

    it("keeps a background chosen while a photo is being added, and has a tile for the photo", async () => {
      const { view, arrive } = await addSlowly();
      await view.bring("Dunes");
      await arrive();

      expect(await screen.findByText("Photo added.")).toBeInTheDocument();
      expect(tile("Dunes")).toBeChecked();
      expect(view.saved).toHaveLength(1);

      await view.bring("sunrise");
      expect(view.saved.at(-1)).toMatchObject({ kind: "photo", backgroundId: UPLOADED_ID });
    });

    it("keeps the background a person went back to while a photo is being added", async () => {
      const { view, arrive } = await addSlowly();
      await view.bring("Dunes");
      await view.bring("harbour");
      await arrive();

      expect(await screen.findByText("Photo added.")).toBeInTheDocument();
      expect(tile("harbour")).toBeChecked();
      expect(view.saved).toHaveLength(2);
    });

    it("shows a photo added after the page was left, unless another background was chosen since", async () => {
      const first = await addSlowly();
      first.view.leave();
      await first.arrive();
      await waitFor(() =>
        expect(first.view.saved.at(-1)).toMatchObject({ kind: "photo", backgroundId: UPLOADED_ID }),
      );

      const second = await addSlowly();
      second.view.leave();
      second.view.comeBack();
      await second.view.bring("Dunes");
      await second.view.bring("harbour");
      await second.arrive();
      expect(second.view.saved).toHaveLength(2);
      expect(tile("harbour")).toBeChecked();
    });

    it("lands on a photo with Tab as soon as it has been added", async () => {
      const view = openBackground(tunedPhoto);
      expect(await screen.findByRole("radio", { name: "harbour" })).toHaveAttribute(
        "tabindex",
        "0",
      );

      await view.user.upload(
        screen.getByLabelText("Choose a photo to upload"),
        picked("sunrise.png"),
      );
      await waitFor(() => expect(tile("sunrise")).toBeChecked());
      expect(tile("sunrise")).toHaveAttribute("tabindex", "0");
      expect(tile("harbour")).toHaveAttribute("tabindex", "-1");
    });
  });
});
